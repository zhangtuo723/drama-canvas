import React, {
  useEffect,
  useState,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { createRoot } from "react-dom/client";
import {
  Box,
  ChevronRight,
  Folder,
  LayoutGrid,
  GitFork,
  Layers2,
  PanelRight,
  PersonStanding,
  ListChecks,
  Unlink,
  Upload,
  X,
} from "lucide-react";
import "@fontsource/barlow-condensed/latin-600.css";
import {
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  BaseEdge,
  getBezierPath,
  applyEdgeChanges,
  MarkerType,
  MiniMap,
  useStore,
  useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./theme.css";
import "./style.css";
import { ThemeSwitcher } from "./theme-switcher.jsx";
import {
  commitHistory,
  commitOperations,
  copyText,
  openCanvasEvents,
  randomId,
  requestJson,
  uploadMedia,
} from "./canvas-client.js";
import { createCanvasSync } from "./sync-client.js";
import { arrange, freePosition } from "../src/layout.js";
import { NodeMenu, nodeLabels, mediaAccept } from "./node-menu.jsx";
import {
  SceneEditorContext,
  MediaNodeActionsContext,
  nodeTypes,
} from "./media-node.jsx";
import { ImagePreview } from "./media-lightbox.jsx";
import { MediaVersions } from "./media-versions.jsx";
import { CanvasGroups } from "./canvas-groups.jsx";
import { selectGroup } from "./group-model.js";
import { CanvasNavigator } from "./canvas-navigator.jsx";
import {
  CanvasGrid,
  CanvasTools,
  canvasPadding,
  MIN_CANVAS_ZOOM,
} from "./canvas-tools.jsx";
import { dependencyFocus } from "./canvas-focus.js";
import { wireObstacles, wirePath } from "./wire-path.js";
import { NodeContextMenu, ShortcutDialog } from "./canvas-popups.jsx";
import { ExportSuccess, HelpMenu } from "./help-menu.jsx";

import {
  createSelectionPublisher,
  selectionReference,
} from "./selection-client.js";

const LocalDirector = React.lazy(() => import("./director/LocalDirector.jsx"));
const PoseEditor = React.lazy(() => import("./pose/PoseEditor.jsx"));
const SettingsPage = React.lazy(() => import("./settings-page.jsx"));
const sceneEditors = { director: LocalDirector, pose: PoseEditor };
const initialFitView = { padding: 0.24, maxZoom: 1.25 };

function CanvasWire(props) {
  const path =
    props.targetX <= props.sourceX
      ? getBezierPath(props)[0]
      : wirePath(props, props.data.obstacles);
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        markerEnd={props.markerEnd}
        style={props.style}
      />
      {props.data.incoming && (
        <g className="wire-beam" aria-hidden="true">
          <path className="wire-trail" d={path} pathLength="100" />
          <path className="wire-glow" d={path} pathLength="100" />
          <path className="wire-core" d={path} pathLength="100" />
        </g>
      )}
    </>
  );
}
const edgeTypes = { default: CanvasWire };

const currentProject = window.location.pathname.match(/^\/p\/([^/]+)\/?$/)?.[1];
const linkedNode = new URLSearchParams(window.location.search).get("node");

function EditorNotice({ title = "3D 导演台", error, onClose }) {
  return (
    <main className="director-notice">
      <p role={error ? "alert" : "status"}>
        {error
          ? `${title}打开失败：${error.message}。请检查浏览器的 WebGL 支持，或刷新页面后重试。`
          : `正在加载${title}…`}
      </p>
      <button type="button" onClick={onClose}>
        返回画布
      </button>
    </main>
  );
}

class EditorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error) {
    this.props.onError?.(error.message);
  }
  render() {
    return this.state.error ? (
      <EditorNotice
        title={this.props.title}
        error={this.state.error}
        onClose={this.props.onClose}
      />
    ) : (
      this.props.children
    );
  }
}

function App() {
  const [panel, setPanel] = useState(null);
  const [taskRequest, setTaskRequest] = useState(0);
  const navigatorOpen = Boolean(panel);
  const [miniMap, setMiniMap] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [menu, setMenu] = useState(null);
  const density = useStore(({ transform: [, , zoom] }) =>
    zoom <= MIN_CANVAS_ZOOM ? "overview" : zoom < 0.9 ? "compact" : "detail",
  );
  // Only update at scale steps, not on every frame of a zoom gesture.
  const wireScale = useStore(({ transform: [, , zoom] }) =>
    zoom > 1 ? 4 / Math.round(4 * zoom) : Math.round(4 / zoom) / 4,
  );
  const searchInput = useRef(null);
  const [toolMode, setToolMode] = useState("select");
  const desk = useRef(null);
  const filePicker = useRef(null);
  const navToggle = useRef(null);
  const [editing, setEditing] = useState(null);
  const [exported, setExported] = useState(false);
  const noteExport = useCallback(() => setExported(true), []);
  const Editor = editing && sceneEditors[editing.type];
  const editorLabel = editing && nodeLabels[editing.type];
  const previousFocus = useRef(null);
  const openEditor = useCallback((id, type) => {
    previousFocus.current = document.activeElement;
    setEditing({ id, type });
  }, []);
  const closeEditor = useCallback(() => {
    setEditing(null);
    requestAnimationFrame(() => previousFocus.current?.focus());
  }, []);
  const [state, setState] = useState({
    nodes: [],
    edges: [],
    assets: [],
    name: "画布",
  });
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const selectedEdges = useMemo(() => edges.filter((e) => e.selected), [edges]);
  const [versionsId, setVersionsId] = useState(null);
  const versionsNode =
    versionsId &&
    nodes.find((n) => n.id === versionsId && !sceneEditors[n.type]);
  const editingNode = editing && nodes.find(({ id }) => id === editing.id);
  const [imagePreviewId, setImagePreviewId] = useState(null);
  const previewNode =
    imagePreviewId &&
    nodes.find(
      (node) =>
        node.id === imagePreviewId &&
        node.type === "image" &&
        node.data.asset?.url,
    );
  const overlayOpen = Boolean(
    Editor || previewNode || versionsNode || shortcuts,
  );
  useEffect(() => {
    if (versionsId && !versionsNode) setVersionsId(null);
  }, [versionsId, versionsNode]);
  const closeImagePreview = useCallback(() => setImagePreviewId(null), []);
  useEffect(() => {
    if (imagePreviewId && !previewNode) setImagePreviewId(null);
  }, [imagePreviewId, previewNode]);
  const [status, setStatus] = useState("连接中");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(0);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const flow = useReactFlow();
  const fitNodes = useCallback(
    (ids) => {
      const targets = ids?.length ? ids.map((id) => ({ id })) : undefined;
      return flow.fitView({
        nodes: targets,
        padding: canvasPadding(desk.current),
        duration: 260,
        maxZoom: 1.25,
      });
    },
    [flow],
  );
  const mounted = useRef(false);
  const sequence = useRef(0);
  const revision = useRef(-1);
  const confirmed = useRef(null);
  const writes = useRef(Promise.resolve());
  const dragging = useRef(new Set());
  const pendingMoves = useRef(new Map());
  const pendingDeletes = useRef(new Set());
  const viewSequence = useRef(0);
  const followedLink = useRef(false);
  const [selectionPublisher] = useState(() => createSelectionPublisher());
  const [selectionStatus, setSelectionStatus] = useState("");
  const selectedIds = nodes
    .filter((node) => node.selected)
    .map((node) => node.id)
    .sort();
  const selectionKey = JSON.stringify(selectedIds);
  const activeId = selectedIds.length === 1 ? selectedIds[0] : null;
  const focus = useMemo(
    () => dependencyFocus(edges, activeId),
    [edges, activeId],
  );
  const displayEdges = useMemo(() => {
    const obstacles = wireObstacles(nodes);
    return edges.map((edge) => ({
      ...edge,
      data: { ...edge.data, obstacles, incoming: edge.target === activeId },
      className: !focus
        ? undefined
        : focus.links.has(edge.id)
          ? "path-active"
          : "path-muted",
    }));
  }, [nodes, edges, focus, activeId]);
  const menuNode = menu && nodes.find((node) => node.id === menu.id);
  useEffect(() => {
    if (menu && !menuNode) setMenu(null);
  }, [menu, menuNode]);
  const running = state.nodes.filter(
    (node) => node.data.status === "running",
  ).length;
  const failed = state.nodes.filter(
    (node) => node.data.status === "failed",
  ).length;
  const selectionSnapshot = useRef(null);
  selectionSnapshot.current = { ids: selectedIds, revision: state.revision };
  const publishSelection = useCallback(
    async (options) => {
      const snapshot = selectionSnapshot.current;
      if (!Number.isSafeInteger(snapshot.revision)) return;
      return selectionPublisher.publish(
        snapshot.ids,
        snapshot.revision,
        options,
      );
    },
    [selectionPublisher],
  );
  useEffect(() => {
    if (status !== "已同步" || !Number.isSafeInteger(state.revision)) return;
    let current = true;
    setSelectionStatus("选择同步中");
    const publish = () =>
      publishSelection()
        .then(() => {
          if (current)
            setSelectionStatus(
              selectedIds.length ? `已选 ${selectedIds.length} 个` : "",
            );
        })
        .catch((e) => {
          if (current) setSelectionStatus("选择未同步：" + e.message);
        });
    publish();
    const timer = setInterval(publish, 15000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [selectionKey, state.revision, status, publishSelection]);
  useEffect(() => {
    const close = () => {
      publishSelection({ closed: true, keepalive: true }).catch(() => {});
    };
    const resume = () => {
      publishSelection().catch(() => {});
    };
    window.addEventListener("pagehide", close);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("pagehide", close);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
      close();
    };
  }, [publishSelection]);
  const copySelection = async () => {
    try {
      const published = await publishSelection();
      if (!published?.selectedIds.length) throw new Error("请先选择节点");
      await copyText(selectionReference(published));
      setSelectionStatus("选择引用已复制");
    } catch (e) {
      setSelectionStatus("复制失败：" + e.message);
    }
  };
  const showState = useCallback((data) => {
    confirmed.current = data;
    revision.current = data.revision;
    setState(data);
    setEdges((old) => {
      const selected = new Set(old.filter((e) => e.selected).map((e) => e.id));
      return data.edges
        .filter(
          (e) =>
            !pendingDeletes.current.has(e.source) &&
            !pendingDeletes.current.has(e.target),
        )
        .map((e) => ({ ...e, selected: selected.has(e.id) }));
    });
    setNodes((old) => {
      const previousNodes = new Map(old.map((node) => [node.id, node]));
      const assets = new Map(data.assets.map((asset) => [asset.id, asset]));
      const previews = new Map();
      const outputLinks = new Set(
        data.edges.map((edge) => JSON.stringify([edge.source, edge.target])),
      );
      for (const node of data.nodes) {
        const source = (node.data.directorOutput ?? node.data.poseOutput)
          ?.sourceId;
        if (
          node.type === "image" &&
          source &&
          outputLinks.has(JSON.stringify([source, node.id]))
        ) {
          const asset = assets.get(node.data.assetId);
          if (asset) previews.set(source, asset.thumbnailUrl || asset.url);
        }
      }
      return data.nodes
        .filter(
          (n) =>
            Object.hasOwn(nodeLabels, n.type) &&
            !pendingDeletes.current.has(n.id),
        )
        .map((n) => {
          const previous = previousNodes.get(n.id);
          return {
            ...n,
            selected: previous?.selected || false,
            measured: previous?.measured,
            position:
              (dragging.current.has(n.id)
                ? previous?.position
                : pendingMoves.current.get(n.id)?.position) || n.position,
            data: {
              ...n.data,
              asset: assets.get(n.data.assetId),
              preview: previews.get(n.id),
            },
          };
        });
    });
  }, []);
  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    const [data, nextHistory] = await Promise.all([
      requestJson("/api/state"),
      requestJson("/api/history?limit=1").catch(() => null),
    ]);
    if (!mounted.current || current !== sequence.current) return false;
    if (data.revision < revision.current)
      throw new Error("画布数据版本已回退，请刷新页面确认当前工程数据");
    showState(data);
    if (nextHistory) setHistory(nextHistory);
    return true;
  }, [showState]);
  const attachFile = useCallback(
    async (target, file) => {
      setSaving((count) => count + 1);
      try {
        const result = await uploadMedia(file, target);
        try {
          await refresh();
        } catch (error) {
          if (mounted.current)
            setError("素材已保存，刷新失败：" + error.message);
        }
        return result;
      } finally {
        if (mounted.current) setSaving((count) => count - 1);
      }
    },
    [refresh],
  );
  const mediaActions = useMemo(
    () => ({
      attachFile,
      previewImage: setImagePreviewId,
      showVersions: setVersionsId,
      focus,
      showTasks: (id) => {
        setImmersive(false);
        setTaskRequest((value) => value + 1);
        selectOnlyNodes((current) =>
          current.map((node) => ({ ...node, selected: node.id === id })),
        );
        setPanel("tasks");
      },
    }),
    [attachFile, focus],
  );
  const followView = useCallback(
    async (request) => {
      if (
        !request ||
        !["fit", "focus"].includes(request.action) ||
        typeof request.requestId !== "string"
      )
        return;
      const ids =
        Array.isArray(request.ids) && request.ids.length
          ? [...new Set(request.ids.filter((id) => typeof id === "string"))]
          : undefined;
      if (request.action === "focus" && !ids?.length) return;
      const ticket = ++viewSequence.current;
      await refresh();
      // SSE can arrive before React has committed/measured the newly added nodes.
      // Read the live Flow store after frames, and retry only for this view request.
      for (let attempt = 0; attempt < 120; attempt++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        if (!mounted.current || ticket !== viewSequence.current) return;
        const allNodes = flow.getNodes();
        const targets = ids
          ? allNodes.filter((node) => ids.includes(node.id))
          : allNodes;
        if (
          (!ids || targets.length === ids.length) &&
          targets.length &&
          targets.every(
            (node) => node.measured?.width > 0 && node.measured?.height > 0,
          )
        ) {
          await flow.fitView({
            padding: canvasPadding(desk.current),
            duration: 300,
            ...(ids ? { nodes: ids.map((id) => ({ id })) } : {}),
          });
          return;
        }
        if (attempt > 0 && attempt % 30 === 0) await refresh();
      }
      if (mounted.current && ticket === viewSequence.current && ids)
        setError("定位的节点尚未就绪，请重试定位命令");
    },
    [flow, refresh],
  );
  useEffect(() => {
    if (followedLink.current || !linkedNode || !state.nodes.length) return;
    followedLink.current = true;
    const target = state.nodes.some(({ id }) => id === linkedNode);
    followView({
      action: target ? "focus" : "fit",
      ids: target ? [linkedNode] : undefined,
      requestId: "link",
    }).catch((error) => {
      if (mounted.current) setError("定位失败：" + error.message);
    });
  }, [followView, state.nodes]);
  useEffect(() => {
    mounted.current = true;
    let syncError = "";
    const sync = createCanvasSync({
      openEvents: openCanvasEvents,
      refresh,
      onStatus: setStatus,
      onReadError: (error) => {
        syncError = error.code?.startsWith("SQLITE_")
          ? `数据库暂时不可读，正在重试（${error.code}）`
          : error.message;
        setError(syncError);
      },
      onRecovered: () => {
        const previous = syncError;
        setError((current) => (current === previous ? "" : current));
        syncError = "";
      },
      onClosed: () => {
        syncError =
          "此工程已关闭，正在等待重新打开；重新打开后页面会自动恢复。";
        setError(syncError);
      },
      onView: (event) => {
        try {
          followView(JSON.parse(event.data)).catch((e) => {
            if (mounted.current) setError(e.message);
          });
        } catch {
          // Ignore malformed events without interrupting state synchronization.
        }
      },
    });
    const resume = () => {
      if (!document.hidden) void sync.read();
    };
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      mounted.current = false;
      viewSequence.current++;
      sync.close();
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [refresh, followView]);
  const queueWrite = useCallback(
    (
      commit,
      release = () => {},
      failureLabel = "保存未确认，请恢复连接后核对画布：",
    ) => {
      setSaving((count) => count + 1);
      const run = writes.current.then(async () => {
        let failed = false;
        try {
          const result = await commit();
          const saved = result.state || result;
          if (mounted.current) {
            if (saved.revision >= revision.current)
              showState({ ...saved, assets: confirmed.current?.assets || [] });
            setError("");
          }
        } catch (e) {
          failed = true;
          if (mounted.current)
            setError(
              e.status === 409
                ? "画布已有新修改，请同步后重试此操作"
                : failureLabel + e.message,
            );
        } finally {
          release();
          // Restore immediately even if the server is unreachable. Later queued
          // edits and active drags are preserved by showState's overlays.
          if (mounted.current && confirmed.current)
            showState(confirmed.current);
          try {
            await refresh();
          } catch (e) {
            if (mounted.current && !failed)
              setError("已保存，刷新失败：" + e.message);
          }
          if (mounted.current) setSaving((count) => count - 1);
        }
      });
      writes.current = run.catch(() => {});
    },
    [refresh, showState],
  );
  const save = (operations, release) => {
    const observed = state.revision;
    queueWrite(
      () => commitOperations(operations, observed, state.nodes),
      release,
    );
  };
  const arrangeSelection = () => {
    const ids = new Set(selectedIds);
    const selected = state.nodes.filter((n) => ids.has(n.id));
    const hasLinks = state.edges.some(
      (e) => ids.has(e.source) && ids.has(e.target),
    );
    const operations = arrange(selected, state.edges, {
      mode: hasLinks ? "dependencies" : "grid",
      columns: Math.ceil(Math.sqrt(selected.length)),
    });
    const observed = state.revision;
    queueWrite(() => commitOperations(operations, observed, state.nodes));
  };
  const revealNode = (node) => {
    flow.setCenter(
      node.position.x + node.style.width / 2,
      node.position.y + node.style.height / 2,
      { zoom: Math.min(flow.getZoom(), 1), duration: 240 },
    );
  };
  // Navigation and group actions replace the whole selection. Delete also
  // acts on selected edges, including ones outside the new viewport.
  const selectOnlyNodes = (select) => {
    setNodes(select);
    setEdges((current) =>
      current.map((edge) =>
        edge.selected ? { ...edge, selected: false } : edge,
      ),
    );
  };
  const focusNode = (id) => {
    const target = nodes.find((node) => node.id === id);
    if (!target) return;
    selectOnlyNodes((current) =>
      current.map((node) => ({ ...node, selected: node.id === id })),
    );
    if (window.innerWidth < 960) setPanel(null);
    fitNodes([id]);
  };
  const closeNavigator = () => {
    setPanel(null);
    navToggle.current?.focus();
  };
  const addNode = (type) => {
    const width = 320,
      height = type === "audio" ? 136 : sceneEditors[type] ? 210 : 260;
    const rect = desk.current.getBoundingClientRect();
    const center = flow.screenToFlowPosition({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    });
    const node = {
      id: type + "-" + randomId(),
      type,
      data: { title: nodeLabels[type] },
      style: { width, height },
      position: freePosition(nodes, width, height, {
        x: center.x - width / 2,
        y: center.y - height / 2,
      }),
    };
    queueWrite(async () => {
      const saved = await commitOperations([{ op: "node.create", node }]);
      revealNode(node);
      return saved;
    });
  };
  const importFile = (file) =>
    queueWrite(
      async () => {
        const { node } = await uploadMedia(file);
        revealNode(node);
        return requestJson("/api/state");
      },
      undefined,
      "导入素材失败：",
    );
  const changeHistory = useCallback(
    (direction) => {
      if (dragging.current.size) return;
      const observed = revision.current;
      queueWrite(
        () => commitHistory(direction, observed),
        undefined,
        direction === "undo" ? "撤销失败：" : "重做失败：",
      );
    },
    [queueWrite],
  );
  useEffect(() => {
    if (overlayOpen || menu) return;
    const onKeyDown = (event) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.altKey ||
        event.target.closest?.(
          'input, textarea, select, video, audio, [contenteditable]:not([contenteditable="false"])',
        )
      )
        return;
      const key = event.key.toLowerCase();
      if (!event.ctrlKey && !event.metaKey) {
        if (
          key === "?" ||
          key === "？" ||
          (event.shiftKey && event.code === "Slash")
        )
          setShortcuts(true);
        if (key === "escape") setImmersive(false);
        if (event.shiftKey) {
          if (key === "f") setImmersive((value) => !value);
          return;
        }
        if (key === "m") setMiniMap((value) => !value);
        if (key === "/") {
          event.preventDefault();
          setImmersive(false);
          setPanel("nodes");
          requestAnimationFrame(() => {
            searchInput.current?.focus();
            searchInput.current?.select();
          });
        }
        if (key === "r" && focus) fitNodes([...focus.nodes]);
        if (key === "v" || key === "h")
          setToolMode(key === "v" ? "select" : "pan");
        if (key === "f") {
          fitNodes(selectionSnapshot.current.ids);
        }
        return;
      }
      if (key !== "z") return;
      event.preventDefault();
      const direction = event.shiftKey ? "redo" : "undo";
      if (!saving && history[direction === "undo" ? "canUndo" : "canRedo"])
        changeHistory(direction);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [changeHistory, history, saving, overlayOpen, menu, fitNodes, focus]);
  const finishDrag = (_, node, moved) => {
    const entries = (moved?.length ? moved : [node]).map((n) => {
      dragging.current.delete(n.id);
      const move = { position: { ...n.position } };
      pendingMoves.current.set(n.id, move);
      return [n.id, move];
    });
    save(
      entries.map(([id, move]) => ({
        op: "node.move",
        id,
        position: move.position,
      })),
      () => {
        for (const [id, move] of entries)
          if (pendingMoves.current.get(id) === move)
            pendingMoves.current.delete(id);
      },
    );
  };
  const deleteElements = ({ nodes: removed, edges: links }) => {
    const ids = new Set(removed.map((n) => n.id));
    ids.forEach((id) => pendingDeletes.current.add(id));
    // Node removal already unlinks incident dependencies in the same write.
    save(
      [
        ...Array.from(ids, (id) => ({ op: "node.delete", id })),
        ...links
          .filter((e) => !ids.has(e.source) && !ids.has(e.target))
          .map((e) => ({ op: "edge.delete", id: e.id })),
      ],
      () => ids.forEach((id) => pendingDeletes.current.delete(id)),
    );
  };
  const connect = ({ source, target }, previous) => {
    if (source === previous?.source && target === previous?.target) return;
    if (source === target) return setError("节点不能连接自身");
    if (edges.some((edge) => edge.source === source && edge.target === target))
      return setError("这两个节点已经建立了相同的依赖");
    const operations = previous ? [{ op: "edge.delete", id: previous.id }] : [];
    operations.push({ op: "edge.put", edge: { source, target } });
    const observed = state.revision;
    queueWrite(
      () => commitOperations(operations, observed),
      undefined,
      "连线失败：",
    );
  };
  const canConnect = toolMode === "select" && !saving && !overlayOpen;
  return (
    <SceneEditorContext.Provider value={openEditor}>
      <MediaNodeActionsContext.Provider value={mediaActions}>
        <main
          className={
            Editor
              ? "viewer viewer-inactive"
              : immersive
                ? "viewer is-immersive"
                : "viewer"
          }
          inert={overlayOpen}
        >
          <header className="canvas-header">
            <div className="project-crumb">
              <Folder size={16} />
              <span>工程</span>
              <ChevronRight size={12} />
              <h1 title={state.name}>{state.name}</h1>
            </div>
            {currentProject && (
              <a
                className="settings-link"
                aria-label="任务中心"
                href={
                  saving
                    ? undefined
                    : `/settings?from=${encodeURIComponent(currentProject)}`
                }
                aria-disabled={saving ? true : undefined}
                title={saving ? "保存完成后可打开任务中心" : "任务中心"}
              >
                <ListChecks size={15} aria-hidden="true" />
                <span className="task-link-label">任务中心</span>
              </a>
            )}
            {(running > 0 || failed > 0) && (
              <button
                type="button"
                className="task-summary"
                title="查看本工程任务"
                aria-expanded={panel === "tasks"}
                onClick={() => setPanel(panel === "tasks" ? null : "tasks")}
              >
                {running > 0 && <span>生成中 {running}</span>}
                {failed > 0 && (
                  <span className="summary-failed">失败 {failed}</span>
                )}
              </button>
            )}
            <div className="header-actions">
              <span className="connection" title={saving ? "保存中" : status}>
                <i className={!saving && status === "已同步" ? "live" : ""} />
                <span>{saving ? "保存中" : status}</span>
              </span>
              <ThemeSwitcher />
              <HelpMenu exported={exported} canvasVisible={!overlayOpen} />
              <button
                type="button"
                className="nav-toggle nav-trigger"
                ref={navToggle}
                aria-label="切换节点导航"
                aria-keyshortcuts="/"
                aria-expanded={navigatorOpen}
                aria-controls={navigatorOpen ? "canvas-navigator" : undefined}
                title={navigatorOpen ? "收起节点导航" : "节点导航 · 按 / 搜索"}
                onClick={() => setPanel(navigatorOpen ? null : "nodes")}
              >
                <PanelRight size={16} aria-hidden="true" />
                <span>节点导航</span>
              </button>
              <NodeMenu
                disabled={saving > 0 || !Number.isSafeInteger(state.revision)}
                onAdd={addNode}
                onChooseFile={() => filePicker.current?.click()}
              />
            </div>
            <input
              ref={filePicker}
              type="file"
              accept={mediaAccept}
              hidden
              aria-label="导入本机素材"
              onChange={(event) => {
                const file = event.target.files[0];
                event.target.value = "";
                if (file) importFile(file);
              }}
            />
          </header>
          <div className="canvas-workspace">
            <section className="work-area" aria-label="节点画布">
              <div className="work-bar">
                {selectedIds.length >= 2 && selectedIds.length <= 1000 && (
                  <button
                    type="button"
                    className="nav-toggle arrange-action"
                    title="只排列选中的节点，有连线按依赖分列，否则排成网格"
                    disabled={!canConnect}
                    onClick={arrangeSelection}
                  >
                    <LayoutGrid size={14} />
                    排列选中
                  </button>
                )}
                {selectedEdges.length > 0 && (
                  <button
                    type="button"
                    className="nav-toggle unlink-action"
                    disabled={!canConnect}
                    onClick={() =>
                      deleteElements({ nodes: [], edges: selectedEdges })
                    }
                  >
                    <Unlink size={14} />
                    断开连线（{selectedEdges.length}）
                  </button>
                )}
              </div>
              <div
                className={`flow-desk ${toolMode === "pan" ? "pan-tool" : "select-tool"}`}
                ref={desk}
                data-density={density}
                style={{
                  "--label-scale": Math.max(1, wireScale),
                  "--wire-scale": wireScale,
                }}
              >
                <ReactFlow
                  nodes={nodes}
                  onNodesChange={(changes) => {
                    for (const change of changes) {
                      if (
                        (change.type === "position" &&
                          change.dragging === false) ||
                        change.type === "remove"
                      )
                        dragging.current.delete(change.id);
                    }
                    setNodes((ns) => applyNodeChanges(changes, ns));
                  }}
                  onNodeDragStart={(_, node, moved) =>
                    (moved?.length ? moved : [node]).forEach((n) =>
                      dragging.current.add(n.id),
                    )
                  }
                  onNodeDragStop={finishDrag}
                  onNodeContextMenu={(event, node) => {
                    if (
                      toolMode !== "select" ||
                      event.target.closest("video,audio")
                    )
                      return;
                    event.preventDefault();
                    selectOnlyNodes((current) =>
                      current.map((n) =>
                        n.selected === (n.id === node.id)
                          ? n
                          : { ...n, selected: n.id === node.id },
                      ),
                    );
                    setMenu({
                      id: node.id,
                      x: event.clientX,
                      y: event.clientY,
                    });
                  }}
                  onNodeDoubleClick={(_, node) => {
                    if (sceneEditors[node.type]) openEditor(node.id, node.type);
                  }}
                  onDelete={deleteElements}
                  edges={displayEdges}
                  edgeTypes={edgeTypes}
                  onEdgesChange={(changes) =>
                    setEdges((current) => applyEdgeChanges(changes, current))
                  }
                  onConnect={(connection) => connect(connection)}
                  onReconnect={(oldEdge, connection) =>
                    connect(connection, oldEdge)
                  }
                  connectionLineStyle={{
                    stroke: "var(--canvas-focus)",
                    strokeWidth: "calc(1px * var(--wire-scale))",
                  }}
                  nodeTypes={nodeTypes}
                  nodesDraggable={toolMode === "select"}
                  panOnDrag={toolMode === "pan" ? true : [1, 2]}
                  selectionOnDrag={toolMode === "select"}
                  nodesConnectable={canConnect}
                  elementsSelectable={true}
                  edgesReconnectable={canConnect}
                  nodesFocusable={true}
                  disableKeyboardA11y={true}
                  edgesFocusable={true}
                  deleteKeyCode={
                    overlayOpen || menu ? null : ["Backspace", "Delete"]
                  }
                  zoomOnDoubleClick={false}
                  minZoom={MIN_CANVAS_ZOOM}
                  maxZoom={8}
                  fitView={!linkedNode}
                  fitViewOptions={linkedNode ? undefined : initialFitView}
                  defaultMarkerColor="var(--canvas-arrow, var(--canvas-edge))"
                  defaultEdgeOptions={{
                    type: "default",
                    selectable: true,
                    deletable: true,
                    markerEnd: {
                      type: MarkerType.ArrowClosed,
                      width: 12,
                      height: 12,
                    },
                    style: { stroke: "var(--canvas-edge)" },
                  }}
                >
                  <CanvasGrid />
                  {miniMap && nodes.length > 0 && !immersive && (
                    <MiniMap
                      style={{ width: 154, height: 94 }}
                      pannable
                      zoomable
                      ariaLabel="画布小地图"
                      nodeColor={(node) =>
                        node.selected
                          ? "var(--canvas-focus)"
                          : "var(--canvas-" +
                            (node.type === "director" ? "amber" : node.type) +
                            ")"
                      }
                      maskColor="color-mix(in srgb, var(--canvas-recess) 72%, transparent)"
                      maskStrokeColor="var(--canvas-focus)"
                      maskStrokeWidth={1.5}
                    />
                  )}
                  <CanvasGroups
                    nodes={nodes}
                    setNodes={setNodes}
                    onSelect={(id) =>
                      selectOnlyNodes((current) => selectGroup(current, id))
                    }
                    selectedIds={selectedIds}
                    onCommit={save}
                    disabled={
                      saving > 0 ||
                      overlayOpen ||
                      !Number.isSafeInteger(state.revision)
                    }
                    mode={toolMode}
                    dragging={dragging}
                    onDragStop={finishDrag}
                  />
                </ReactFlow>
                {!nodes.length && Number.isSafeInteger(state.revision) && (
                  <div className="empty-workspace">
                    <div className="empty-art" aria-hidden="true" />
                    <h2>创建第一个节点</h2>
                    <p>编排镜头、设计人物姿态，或导入已有的影像和声音。</p>
                    <div className="empty-actions">
                      <button
                        type="button"
                        disabled={saving > 0}
                        className="empty-director"
                        onClick={() => addNode("director")}
                      >
                        <Box size={16} />
                        新建预演台
                      </button>
                      <button
                        type="button"
                        disabled={saving > 0}
                        onClick={() => addNode("pose")}
                      >
                        <PersonStanding size={16} />
                        新建姿态控制
                      </button>
                      <button
                        type="button"
                        disabled={saving > 0}
                        onClick={() => filePicker.current?.click()}
                      >
                        <Upload size={16} />
                        导入素材
                      </button>
                    </div>
                  </div>
                )}
                <CanvasTools
                  onFit={fitNodes}
                  mode={toolMode}
                  onMode={setToolMode}
                  history={history}
                  saving={saving > 0}
                  onHistory={changeHistory}
                  canCopy={selectedIds.length > 0 && status === "已同步"}
                  onCopy={copySelection}
                  hasNodes={nodes.length > 0}
                  miniMap={miniMap}
                  toggleMap={() => setMiniMap(!miniMap)}
                  immersive={immersive}
                  toggleImmersive={() => setImmersive(!immersive)}
                  onShortcuts={() => setShortcuts(true)}
                />
                {error && (
                  <div className="canvas-error" role="alert">
                    <span>{error}</span>
                    <button
                      type="button"
                      aria-label="关闭提示"
                      onClick={() => setError("")}
                    >
                      <X size={15} />
                    </button>
                  </div>
                )}
              </div>
            </section>
            {navigatorOpen && !immersive && (
              <>
                <button
                  type="button"
                  className="navigator-backdrop"
                  aria-label="关闭节点导航"
                  onClick={closeNavigator}
                  tabIndex={-1}
                />
                <CanvasNavigator
                  searchInput={searchInput}
                  key={panel + taskRequest}
                  edges={edges}
                  panel={panel}
                  onPanel={setPanel}
                  onVersions={setVersionsId}
                  nodes={nodes}
                  selectedIds={selectedIds}
                  onFocus={focusNode}
                  onClose={closeNavigator}
                />
              </>
            )}
          </div>
          <footer className="canvas-statusbar">
            <span>
              <Layers2 size={13} />
              {nodes.length} 个节点
            </span>
            <span>
              <GitFork size={13} />
              {edges.length} 条连线
            </span>
            <span className="workspace-context" role="status">
              {selectionStatus}
              {focus &&
                "　上游 " + focus.inputs.size + " · 下游 " + focus.outputs.size}
            </span>
            <span className="interaction-hint">
              {toolMode === "pan"
                ? "拖动画布平移"
                : "拖动端口连线 · 框选后可分组"}
              <i />
              空格拖动平移
              <i />
              滚轮缩放
            </span>
          </footer>
          {menuNode && !overlayOpen && (
            <NodeContextMenu
              menu={menu}
              node={menuNode}
              onClose={() => setMenu(null)}
              onFocus={() => focusNode(menu.id)}
              onRelated={focus ? () => fitNodes([...focus.nodes]) : null}
              onVersions={
                sceneEditors[menuNode.type]
                  ? null
                  : () => setVersionsId(menu.id)
              }
              onCopy={status === "已同步" ? copySelection : null}
              onDelete={
                canConnect
                  ? () => flow.deleteElements({ nodes: [{ id: menu.id }] })
                  : null
              }
            />
          )}
        </main>
        {shortcuts && <ShortcutDialog onClose={() => setShortcuts(false)} />}
        {previewNode && (
          <ImagePreview node={previewNode} onClose={closeImagePreview} />
        )}
        {versionsNode && (
          <MediaVersions
            key={versionsId}
            node={versionsNode}
            revision={state.revision}
            onClose={() => setVersionsId(null)}
            onSaved={(result) => {
              setVersionsId(null);
              if (result.revision >= revision.current)
                showState({ ...result, assets: confirmed.current.assets });
              refresh().catch((e) =>
                setError("版本已切换，刷新失败：" + e.message),
              );
            }}
          />
        )}
      </MediaNodeActionsContext.Provider>
      {Editor && (
        <EditorBoundary
          key={editing.id}
          title={editorLabel}
          onClose={closeEditor}
        >
          <React.Suspense
            fallback={
              <EditorNotice title={editorLabel} onClose={closeEditor} />
            }
          >
            <ExportSuccess.Provider value={noteExport}>
              <Editor
                nodeId={editing.id}
                projectTitle={editingNode?.data.title || editorLabel}
                sceneRevision={editingNode?.data.sceneRevision ?? null}
                onClose={closeEditor}
              />
            </ExportSuccess.Provider>
          </React.Suspense>
        </EditorBoundary>
      )}
    </SceneEditorContext.Provider>
  );
}
const renderRequest = window.dramaDirectorRender;
createRoot(document.getElementById("root")).render(
  renderRequest ? (
    <EditorBoundary
      onError={renderRequest.onError}
      onClose={() => renderRequest.onError("渲染已中止")}
    >
      <React.Suspense fallback={null}>
        <LocalDirector
          nodeId={renderRequest.nodeId}
          projectTitle="3D 预演台"
          renderRequest={renderRequest}
          onClose={() => renderRequest.onError("渲染已中止")}
        />
      </React.Suspense>
    </EditorBoundary>
  ) : /^\/settings\/?$/.test(window.location.pathname) ? (
    <React.Suspense fallback={<p role="status">正在读取生成任务…</p>}>
      <SettingsPage />
    </React.Suspense>
  ) : (
    <ReactFlowProvider>
      <App />
    </ReactFlowProvider>
  ),
);
