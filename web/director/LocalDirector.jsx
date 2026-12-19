import React, {
  Component,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { directorProjectSchema } from "../../src/director-schema.js";
import { randomId, requestJson } from "../canvas-client.js";
import { DirectorStageDialog } from "./DirectorStageDialog";
import { ExportSuccess } from "../help-menu.jsx";
import "./local-director.css";

function filename(name, extension) {
  return (
    (name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 100) || "镜头") +
    "." +
    extension
  );
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}

function storeDraft(key, revision, document) {
  try {
    if (document)
      localStorage.setItem(key, JSON.stringify({ revision, document }));
    else localStorage.removeItem(key);
  } catch {
    /* The project can still save when browser storage is unavailable. */
  }
}

function discardDraft(draft) {
  try {
    // A tab may have edited this draft since the recovery screen was opened.
    if (localStorage.getItem(draft.key) === draft.raw)
      localStorage.removeItem(draft.key);
  } catch {
    /* Browser storage is optional. */
  }
}

function projectDrafts(prefix, scene) {
  const drafts = [];
  try {
    for (const key of Object.keys(localStorage).filter((key) =>
      key.startsWith(prefix),
    )) {
      try {
        const raw = localStorage.getItem(key);
        const value = JSON.parse(raw);
        if (!Number.isSafeInteger(value?.revision) || value.revision < 0)
          continue;
        const parsed = directorProjectSchema.safeParse(value.document);
        if (!parsed.success) continue;
        const draft = {
          key,
          raw,
          revision: value.revision,
          document: parsed.data,
        };
        if (
          scene.document &&
          JSON.stringify(parsed.data) === JSON.stringify(scene.document)
        )
          discardDraft(draft);
        else drafts.push(draft);
      } catch {
        /* Other drafts are independent. */
      }
    }
  } catch {
    /* Private browsing may disable localStorage. */
  }
  return drafts.sort((a, b) => b.document.updatedAt - a.document.updatedAt);
}

class StageBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError(error) {
    return {
      failed: true,
      message:
        error.code === "UNSUPPORTED_DIRECTOR_SCENE" ? error.message : null,
    };
  }
  componentDidCatch(error) {
    this.props.onError?.(error.message || "3D 场景未能启动");
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="director-load local-director-status" role="alert">
        <h1>3D 场景未能启动</h1>
        <p>
          {this.state.message || "请检查浏览器的 WebGL 支持和硬件加速设置。"}
        </p>
        <button onClick={this.props.onReload}>重新打开导演台</button>
        <button onClick={this.props.onClose}>返回画布</button>
      </div>
    );
  }
}

function SceneEditor({
  session,
  restored,
  projectTitle,
  onClose,
  onReload,
  renderRequest,
  sceneRevision,
}) {
  const noteExport = React.useContext(ExportSuccess);
  const [initial] = useState(() =>
    restored
      ? {
          ...restored.document,
          updatedAt: Math.max(
            Date.now(),
            session.saved.updatedAt + 1,
            restored.document.updatedAt + 1,
          ),
        }
      : session.saved,
  );
  const revision = useRef(session.revision);
  const savedAt = useRef(session.saved.updatedAt);
  const latest = useRef(initial);
  const saving = useRef(false);
  const [lastWrite, setLastWrite] = useState(session.revision);
  const [incoming, setIncoming] = useState(null);
  const [unavailable, setUnavailable] = useState("");
  const refreshTicket = useRef(0);

  useEffect(() => {
    if (renderRequest) return;
    const controller = new AbortController();
    const refresh = async () => {
      const current = ++refreshTicket.current;
      const base = revision.current;
      try {
        const scene = await requestJson(session.baseUrl + "/scene", {
          signal: controller.signal,
        });
        if (
          controller.signal.aborted ||
          current !== refreshTicket.current ||
          base !== revision.current
        )
          return;
        if (scene.revision === base) setIncoming(null);
        else
          setIncoming((pending) =>
            pending?.scene.revision === scene.revision
              ? pending
              : {
                  // Canvas undo can restore an older database revision. The stage uses
                  // a monotonic notification number to apply incoming scenes in order.
                  scene,
                  document: scene.document,
                  revision: current,
                },
          );
      } catch (error) {
        if (
          !controller.signal.aborted &&
          current === refreshTicket.current &&
          ["NODE_NOT_FOUND", "NOT_DIRECTOR_NODE", "PROJECT_NOT_OPEN"].includes(
            error.code,
          )
        ) {
          setUnavailable(error.message);
        }
      }
    };
    // The parent canvas already streams node updates, including undo/redo.
    if (sceneRevision !== revision.current) void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [session, renderRequest, sceneRevision, lastWrite]);

  const remember = useCallback(
    (document) => {
      latest.current = document;
      if (document.updatedAt !== savedAt.current)
        storeDraft(session.key, revision.current, document);
    },
    [session],
  );

  const save = useCallback(
    async (document) => {
      saving.current = true;
      try {
        const scene = await requestJson(session.baseUrl + "/scene", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "X-Canvas-Token": session.token,
          },
          body: JSON.stringify({
            revision: revision.current,
            document,
            supportsActorKeys: true,
          }),
        });
        revision.current = scene.revision;
        savedAt.current = document.updatedAt;
        const newer =
          latest.current.updatedAt > document.updatedAt ? latest.current : null;
        storeDraft(session.key, scene.revision, newer);
        if (restored) discardDraft(restored);
        setIncoming(null);
        // An external write can arrive over SSE before this PUT returns.
        // Reconcile that notification against the newly committed revision.
        setLastWrite(scene.revision);
      } catch (error) {
        if (error.status === 409)
          throw new Error(
            "项目已有更新，当前修改与已保存版本发生冲突。请下载工程备份或重新读取场景。",
          );
        throw error;
      } finally {
        saving.current = false;
      }
    },
    [session, restored],
  );

  async function addOutput(blob, shot, project, frame, pass) {
    if (savedAt.current !== project.updatedAt)
      throw new Error("场景已更新，请重新导出当前镜头");
    const query = new URLSearchParams({
      shotId: shot.id,
      revision: String(revision.current),
    });
    if (pass && pass !== "scene") query.set("pass", pass);
    if (frame !== undefined) query.set("frame", String(frame));
    const result = await requestJson(session.baseUrl + "/outputs?" + query, {
      method: "POST",
      headers: {
        "Content-Type": blob.type,
        "X-Canvas-Token": session.token,
        "X-Request-Id": randomId(),
      },
      body: blob,
    });
    noteExport?.();
    return result;
  }

  async function capture(dataUrl, shot, project, frame, pass) {
    return addOutput(
      await (await fetch(dataUrl)).blob(),
      shot,
      project,
      frame,
      pass,
    );
  }

  async function exportVideo(bytes, shot, project, pass) {
    return addOutput(
      new Blob([bytes], { type: "video/webm" }),
      shot,
      project,
      undefined,
      pass,
    );
  }

  const acceptIncoming = useCallback(
    (nextRevision, document) => {
      if (
        saving.current ||
        nextRevision !== incoming?.revision ||
        latest.current.updatedAt !== savedAt.current
      )
        return false;
      revision.current = incoming.scene.revision;
      savedAt.current = document.updatedAt;
      latest.current = document;
      return true;
    },
    [incoming],
  );

  if (unavailable)
    return (
      <div className="director-load local-director-status" role="alert">
        <h1>导演台节点不可用</h1>
        <p>{unavailable}</p>
        <button
          onClick={() =>
            download(
              new Blob([JSON.stringify(latest.current, null, 2)], {
                type: "application/json",
              }),
              filename(projectTitle + "-草稿", "json"),
            )
          }
        >
          下载当前草稿
        </button>
        <button onClick={onReload}>重新读取</button>
        <button onClick={onClose}>返回画布</button>
      </div>
    );
  return (
    <StageBoundary
      onReload={onReload}
      onClose={onClose}
      onError={renderRequest?.onError}
    >
      <DirectorStageDialog
        project={initial}
        projectTitle={projectTitle}
        savedUpdatedAt={session.saved.updatedAt}
        incomingScene={incoming}
        onIncomingSceneApply={acceptIncoming}
        onDraftChange={remember}
        onChange={save}
        onClose={onClose}
        onReload={onReload}
        onCapture={capture}
        onExportVideo={exportVideo}
        renderRequest={renderRequest}
      />
    </StageBoundary>
  );
}

function DirectorSession({
  nodeId,
  projectTitle,
  onClose,
  onReload,
  renderRequest,
  sceneRevision,
}) {
  const [session, setSession] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [restored, setRestored] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const baseUrl = "/api/nodes/" + encodeURIComponent(nodeId) + "/director";
    (async () => {
      const [health, { token }, scene] = await Promise.all([
        requestJson("/api/health", options),
        requestJson("/api/session", options),
        requestJson(baseUrl + "/scene", options),
      ]);
      if (controller.signal.aborted) return;
      if (!health.project) throw new Error("当前地址未连接到画布项目");
      if (
        renderRequest?.revision !== undefined &&
        renderRequest.revision !== scene.revision
      )
        throw new Error("导演台场景已更新，请重新读取后再导出");
      const prefix =
        "drama-canvas:director-draft:" +
        encodeURIComponent(health.project) +
        ":" +
        encodeURIComponent(nodeId) +
        ":";
      if (!renderRequest) setDrafts(projectDrafts(prefix, scene));
      setSession({
        baseUrl,
        token,
        key: prefix + randomId(),
        revision: scene.revision,
        saved: scene.document,
      });
    })().catch((failure) => {
      if (!controller.signal.aborted) {
        setError(failure.message);
        renderRequest?.onError(failure.message);
      }
    });
    return () => controller.abort();
  }, [nodeId, renderRequest]);

  if (error || !session)
    return (
      <div
        className="director-load local-director-status"
        role={error ? "alert" : "status"}
      >
        {error ? (
          <>
            <h1>无法打开 3D 导演台</h1>
            <p>{error}</p>
            <button onClick={onReload}>重新读取</button>
          </>
        ) : (
          <p>正在读取场景与镜头…</p>
        )}
        <button onClick={onClose}>返回画布</button>
      </div>
    );
  if (drafts.length)
    return (
      <section
        className="director-load local-director-status"
        aria-label="恢复导演台草稿"
      >
        <h1>发现未保存的导演台草稿</h1>
        <div className="local-director-drafts">
          {drafts.map((draft) => (
            <div className="local-director-draft" key={draft.key}>
              <p>
                <time>
                  {new Date(draft.document.updatedAt).toLocaleString()}
                </time>{" "}
                · {draft.document.elements.length} 个元素 ·{" "}
                {draft.document.shots.length} 个镜头
              </p>
              {draft.revision === session.revision ? (
                <button
                  onClick={() => {
                    setRestored(draft);
                    setDrafts([]);
                  }}
                >
                  恢复这个草稿
                </button>
              ) : (
                <p>项目已切换场景版本，可下载保留这个草稿。</p>
              )}
              <button
                onClick={() =>
                  download(
                    new Blob([JSON.stringify(draft.document, null, 2)], {
                      type: "application/json",
                    }),
                    filename(projectTitle + "-草稿", "json"),
                  )
                }
              >
                下载草稿
              </button>
              <button
                onClick={() => {
                  discardDraft(draft);
                  setDrafts((items) => items.filter((item) => item !== draft));
                }}
              >
                删除这个草稿
              </button>
            </div>
          ))}
        </div>
        <button onClick={() => setDrafts([])}>打开项目已保存版本</button>
        <button onClick={onClose}>返回画布</button>
      </section>
    );
  return (
    <SceneEditor
      session={session}
      restored={restored}
      projectTitle={projectTitle}
      onClose={onClose}
      onReload={onReload}
      renderRequest={renderRequest}
      sceneRevision={sceneRevision}
    />
  );
}

export default function LocalDirector({
  nodeId,
  projectTitle,
  onClose,
  renderRequest,
  sceneRevision,
}) {
  const [generation, setGeneration] = useState(0);
  return (
    <DirectorSession
      key={JSON.stringify([nodeId, generation])}
      nodeId={nodeId}
      projectTitle={projectTitle}
      onClose={onClose}
      onReload={() => setGeneration((n) => n + 1)}
      renderRequest={renderRequest}
      sceneRevision={sceneRevision}
    />
  );
}
