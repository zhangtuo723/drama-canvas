import React, {
  useEffect,
  useState,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { createRoot } from "react-dom/client";
import {
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  Background,
  Controls,
  ControlButton,
  Handle,
  Position,
  MarkerType,
  useReactFlow,
  useStore,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./style.css";
import {
  commitHistory,
  commitOperations,
  imageSource,
  openCanvasEvents,
  requestJson,
} from "./canvas-client.js";
import { createCanvasSync } from "./sync-client.js";

import {
  createSelectionPublisher,
  selectionReference,
} from "./selection-client.js";

function MediaImage({ asset, title, width, height }) {
  const preferredSource = useStore(
    useCallback(
      (state) =>
        imageSource(asset, {
          width,
          height,
          zoom: state.transform[2],
          pixelRatio: window.devicePixelRatio || 1,
        }),
      [asset, width, height],
    ),
  );
  const [originalLoaded, setOriginalLoaded] = useState(false);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const src = originalLoaded || thumbnailFailed ? asset.url : preferredSource;
  return (
    <img
      src={src}
      alt={title}
      draggable={false}
      loading="lazy"
      decoding="async"
      onLoad={() => {
        if (src === asset.url) setOriginalLoaded(true);
      }}
      onError={() => {
        if (src !== asset.url) setThumbnailFailed(true);
      }}
    />
  );
}

function MediaNode({ id, data, type, width, height }) {
  const { deleteElements } = useReactFlow();
  const [mediaReloadCount, setMediaReloadCount] = useState(0);
  const mediaLabel = type === "audio" ? "音频" : "视频";
  const badges = [];
  if (data.status === "running") badges.push(["running", "生成中"]);
  else if (data.status === "failed") badges.push(["failed", "失败"]);
  else if (["waiting", "pending"].includes(data.status))
    badges.push(["waiting", "待生成"]);
  if (data.stale) badges.push(["stale", "输入已变化"]);
  const details = [
    data.title,
    data.provenanceUnknown ? "此素材尚未记录生成时使用的输入版本" : "",
    data.generation?.tool ? `生成工具：${data.generation.tool}` : "",
    data.generation?.prompt ? `提示词：${data.generation.prompt}` : "",
    data.generation?.error ? `生成失败：${data.generation.error}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <div className={`card ${type}`}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div className="node-label">
        <span className="node-title" title={details}>
          {data.title}
        </span>
        {badges.map(([kind, label]) => (
          <small
            key={kind}
            className={`node-status ${kind}`}
            title={
              kind === "failed"
                ? data.generation?.error
                : kind === "stale"
                  ? "输入素材或依赖已变化，可让 Codex 重新生成"
                  : label
            }
          >
            {label}
          </small>
        ))}
        {["video", "audio"].includes(type) && data.asset && (
          <button
            className="node-reload nodrag nopan"
            type="button"
            aria-label={`重新加载${mediaLabel} ${data.title}`}
            title={`重新加载${mediaLabel}`}
            onClick={(event) => {
              event.stopPropagation();
              setMediaReloadCount((count) => count + 1);
            }}
          >
            ↻
          </button>
        )}
        <button
          className="node-delete nodrag nopan"
          type="button"
          aria-label={`删除 ${data.title}`}
          title="删除节点"
          onClick={(event) => {
            event.stopPropagation();
            deleteElements({ nodes: [{ id }] });
          }}
        >
          ×
        </button>
      </div>
      {type === "image" &&
        (data.asset ? (
          <div className="image-content">
            <MediaImage
              key={data.asset.id}
              asset={data.asset}
              title={data.title}
              width={width || 300}
              height={Math.max(1, (height || 240) - 40)}
            />
          </div>
        ) : (
          <div className="placeholder">等待图片</div>
        ))}
      {type === "video" &&
        (data.asset ? (
          <video
            key={`${data.asset.id}:${mediaReloadCount}`}
            className="nodrag nopan nowheel"
            src={data.asset.url}
            controls
            preload="metadata"
          />
        ) : (
          <div className="placeholder">等待视频</div>
        ))}
      {type === "audio" &&
        (data.asset ? (
          <div className="audio-content">
            <div className="audio-details">
              音频
              {Number.isFinite(data.asset.duration) &&
                ` · ${data.asset.duration.toFixed(1)} 秒`}
            </div>
            <audio
              key={`${data.asset.id}:${mediaReloadCount}`}
              className="nodrag nopan nowheel"
              aria-label={`播放音频 ${data.title}`}
              src={data.asset.url}
              controls
              preload="metadata"
            />
          </div>
        ) : (
          <div className="placeholder">等待音频</div>
        ))}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}
const nodeTypes = {
  image: MediaNode,
  video: MediaNode,
  audio: MediaNode,
};
function App() {
  const [state, setState] = useState({
    nodes: [],
    edges: [],
    assets: [],
    name: "画布",
  });
  const [nodes, setNodes] = useState([]);
  const [status, setStatus] = useState("连接中");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(0);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const flow = useReactFlow();
  const mounted = useRef(false);
  const sequence = useRef(0);
  const revision = useRef(-1);
  const confirmed = useRef(null);
  const writes = useRef(Promise.resolve());
  const dragging = useRef(new Set());
  const pendingMoves = useRef(new Map());
  const pendingDeletes = useRef(new Set());
  const viewSequence = useRef(0);
  const [selectionPublisher] = useState(() => createSelectionPublisher());
  const [selectionStatus, setSelectionStatus] = useState("");
  const selectedIds = nodes
    .filter((node) => node.selected)
    .map((node) => node.id)
    .sort();
  const selectionKey = JSON.stringify(selectedIds);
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
      await navigator.clipboard.writeText(selectionReference(published));
      setSelectionStatus("选择引用已复制");
    } catch (e) {
      setSelectionStatus("复制失败：" + e.message);
    }
  };
  const showState = useCallback((data) => {
    confirmed.current = data;
    revision.current = data.revision;
    setState(data);
    setNodes((old) => {
      const previousNodes = new Map(old.map((node) => [node.id, node]));
      const assets = new Map(data.assets.map((asset) => [asset.id, asset]));
      return data.nodes
        .filter(
          (n) =>
            ["image", "video", "audio"].includes(n.type) &&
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
            padding: 0.2,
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
    mounted.current = true;
    let syncError = "";
    const events = openCanvasEvents();
    const sync = createCanvasSync({
      events,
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
        setStatus("工程已关闭");
        setError("此工程已关闭。请通过 CLI 重新打开工程后刷新页面。");
      },
    });
    const resume = () => {
      if (!document.hidden) void sync.read();
    };
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    events.addEventListener("view", (event) => {
      try {
        followView(JSON.parse(event.data)).catch((e) => {
          if (mounted.current) setError(e.message);
        });
      } catch {
        // Ignore malformed events without interrupting state synchronization.
      }
    });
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
  const save = (operations, release) =>
    queueWrite(() => commitOperations(operations), release);
  const changeHistory = useCallback(
    (direction) => {
      if (dragging.current.size) return;
      queueWrite(
        () => commitHistory(direction, revision.current),
        undefined,
        direction === "undo" ? "撤销失败：" : "重做失败：",
      );
    },
    [queueWrite],
  );
  useEffect(() => {
    const onKeyDown = (event) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.key.toLowerCase() !== "z" ||
        event.repeat
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          'input, textarea, select, video, audio, [contenteditable]:not([contenteditable="false"])',
        )
      )
        return;
      event.preventDefault();
      const direction = event.shiftKey ? "redo" : "undo";
      if (!saving && history[direction === "undo" ? "canUndo" : "canRedo"])
        changeHistory(direction);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [changeHistory, history, saving]);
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
  const deleteNodes = (removed) => {
    const ids = removed.map((n) => n.id);
    ids.forEach((id) => pendingDeletes.current.add(id));
    save(
      ids.map((id) => ({ op: "node.delete", id })),
      () => ids.forEach((id) => pendingDeletes.current.delete(id)),
    );
  };
  const edges = useMemo(() => {
    const visibleIds = new Set(nodes.map((node) => node.id));
    return state.edges
      .filter(
        (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target),
      )
      .map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
      }));
  }, [nodes, state.edges]);
  return (
    <main className="viewer">
      <header>
        <strong>{state.name}</strong>
        <span className="connection">
          <i className={!saving && status === "已同步" ? "live" : ""} />
          {saving ? "保存中" : status}
        </span>
      </header>
      <ReactFlow
        nodes={nodes}
        onNodesChange={(changes) => {
          for (const change of changes) {
            if (
              (change.type === "position" && change.dragging === false) ||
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
        onNodesDelete={deleteNodes}
        edges={edges}
        nodeTypes={nodeTypes}
        nodesDraggable={true}
        nodesConnectable={false}
        elementsSelectable={true}
        edgesReconnectable={false}
        nodesFocusable={true}
        disableKeyboardA11y={true}
        edgesFocusable={false}
        deleteKeyCode={["Backspace", "Delete"]}
        zoomOnDoubleClick={false}
        minZoom={0.05}
        maxZoom={8}
        fitView
        defaultEdgeOptions={{
          type: "default",
          selectable: false,
          deletable: false,
          markerEnd: { type: MarkerType.ArrowClosed, color: "#a0aa9a" },
          style: { stroke: "#a0aa9a" },
        }}
      >
        <Background color="#d8dcd5" gap={24} size={1} />
        <Controls showInteractive={false}>
          <ControlButton
            title="撤销（Ctrl / ⌘ Z）"
            aria-label="撤销"
            disabled={saving > 0 || !history.canUndo}
            onClick={() => changeHistory("undo")}
          >
            <span className="history-icon" aria-hidden="true">
              ↶
            </span>
          </ControlButton>
          <ControlButton
            title="重做（Ctrl / ⌘ Shift Z）"
            aria-label="重做"
            disabled={saving > 0 || !history.canRedo}
            onClick={() => changeHistory("redo")}
          >
            <span className="history-icon" aria-hidden="true">
              ↷
            </span>
          </ControlButton>
        </Controls>
      </ReactFlow>
      {!nodes.length && (
        <div className="empty">
          <h1>把想法放到画布上</h1>
          <p>告诉 Codex：「添加一个图片节点」</p>
          <small>图片、视频和音频会在这里显示</small>
        </div>
      )}
      <div className="view-tools">
        <span>{nodes.length} 个节点</span>
        <span role="status" className="selection-status">
          {selectionStatus}
        </span>
        <button
          disabled={!selectedIds.length || status !== "已同步"}
          onClick={copySelection}
          title={`标签页 ${selectionPublisher.sessionId}；复制给 Codex 可明确指定当前选择`}
        >
          复制选择引用
        </button>
        <button onClick={() => flow.fitView({ padding: 0.2, duration: 300 })}>
          查看全部 ↗
        </button>
      </div>
      <div className="hint">拖动节点移动 · 滚轮缩放 · 右上角 × 删除</div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")).render(
  <ReactFlowProvider>
    <App />
  </ReactFlowProvider>,
);
