import { useCallback, useEffect, useRef, useState } from "react";
import { randomId, requestJson } from "../canvas-client.js";
import { poseSceneSchema } from "../../src/pose-scene.js";

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function readDraft(key) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key));
    if (
      Number.isSafeInteger(draft?.revision) &&
      poseSceneSchema.safeParse(draft.document).success
    )
      return draft;
  } catch {
    /* Session storage can be disabled. */
  }
  return null;
}

function keepDraft(key, revision, document) {
  try {
    if (document)
      sessionStorage.setItem(key, JSON.stringify({ revision, document }));
    else sessionStorage.removeItem(key);
  } catch {
    /* The scene can still be saved to the project. */
  }
}

async function write(path, options) {
  // Reopened projects and restarted daemons issue a new project token.
  const { token } = await requestJson("/api/session");
  return requestJson(path, {
    ...options,
    headers: { ...options.headers, "X-Canvas-Token": token },
  });
}

export function usePoseScene(nodeId, sceneRevision) {
  const base = "/api/nodes/" + encodeURIComponent(nodeId) + "/pose";
  const live = useRef(null);
  const [scene, setScene] = useState(null);
  const [problem, setProblem] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [busy, setBusy] = useState("");
  const working = useRef(false);
  const alive = useRef(false);
  const refreshId = useRef(0);
  const uncertainOutput = useRef(null);
  const update = useCallback((next) => {
    live.current = next;
    setScene(next);
  }, []);

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setProblem("");
    Promise.all([
      requestJson(base + "/scene", options),
      requestJson("/api/health", options),
    ])
      .then(([saved, health]) => {
        if (controller.signal.aborted) return;
        if (!health.project) throw new Error("当前地址未连接到画布工程");
        const key =
          "drama-canvas:pose:" + JSON.stringify([health.project, nodeId]);
        const draft = readDraft(key);
        const recover = draft && !equal(draft.document, saved.document);
        if (!recover) keepDraft(key, saved.revision, null);
        update({
          key,
          revision: recover ? draft.revision : saved.revision,
          saved: saved.document,
          document: recover ? draft.document : saved.document,
          incoming: recover && draft.revision !== saved.revision ? saved : null,
          recovered: Boolean(recover),
        });
      })
      .catch((err) => {
        if (!controller.signal.aborted) setProblem(err.message);
      });
    return () => {
      alive.current = false;
      controller.abort();
    };
  }, [base, nodeId, loadAttempt, update]);

  const refresh = useCallback(async () => {
    const original = live.current;
    if (!original) return;
    const id = ++refreshId.current;
    const remote = await requestJson(base + "/scene");
    const current = live.current;
    if (
      !alive.current ||
      !current ||
      id !== refreshId.current ||
      current.revision !== original.revision
    )
      return;
    if (remote.revision === current.revision) {
      if (current.incoming)
        update({ ...current, saved: remote.document, incoming: null });
      return;
    }
    if (
      equal(remote.document, current.document) ||
      (!current.incoming && equal(current.document, current.saved))
    ) {
      keepDraft(current.key, remote.revision, null);
      update({
        ...current,
        revision: remote.revision,
        saved: remote.document,
        document: remote.document,
        incoming: null,
        recovered: false,
      });
    } else if (current.incoming?.revision !== remote.revision) {
      update({ ...current, incoming: remote });
    }
  }, [base, update]);

  const revision = scene?.revision;
  useEffect(() => {
    if (revision === undefined) return;
    const check = () => {
      if (working.current) return;
      refresh().catch((err) => {
        if (
          alive.current &&
          ["NODE_NOT_FOUND", "NOT_POSE_NODE", "PROJECT_NOT_OPEN"].includes(
            err.code,
          )
        )
          setProblem(err.message);
      });
    };
    if (sceneRevision !== revision) check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [sceneRevision, revision, refresh, busy]);

  const edit = useCallback(
    (document) => {
      const current = live.current;
      if (!current || working.current || equal(document, current.document))
        return;
      keepDraft(
        current.key,
        current.revision,
        equal(document, current.saved) && !current.incoming ? null : document,
      );
      update({ ...current, document, recovered: false });
    },
    [update],
  );

  function acceptRemote() {
    const current = live.current;
    if (!current?.incoming || working.current) return;
    const remote = current.incoming;
    keepDraft(current.key, remote.revision, null);
    update({
      ...current,
      revision: remote.revision,
      saved: remote.document,
      document: remote.document,
      incoming: null,
      recovered: false,
    });
  }

  async function save(replaceIncoming = false) {
    const current = live.current;
    if (current.incoming && !replaceIncoming)
      throw new Error("工程已有更新，请先选择要保留的姿态。");
    if (!current.incoming && equal(current.document, current.saved))
      return current;
    const expected = replaceIncoming
      ? (current.incoming?.revision ?? current.revision)
      : current.revision;
    const saved = await write(base + "/scene", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: expected, document: current.document }),
    });
    if (!alive.current) throw new Error("姿态编辑器已关闭");
    ++refreshId.current;
    keepDraft(current.key, saved.revision, null);
    const next = {
      ...current,
      revision: saved.revision,
      saved: saved.document,
      document: saved.document,
      incoming: null,
      recovered: false,
    };
    update(next);
    return next;
  }

  async function output(saved, mode, capture) {
    let pending = uncertainOutput.current;
    if (
      !pending ||
      pending.revision !== saved.revision ||
      pending.mode !== mode
    ) {
      const png = await capture();
      if (!(png instanceof Blob) || png.type !== "image/png" || !png.size)
        throw new Error("未能捕获 PNG 图片，请重新导出。");
      pending = { revision: saved.revision, mode, png, id: randomId() };
      uncertainOutput.current = pending;
    }
    const params = new URLSearchParams({
      revision: String(pending.revision),
      mode,
    });
    const result = await write(base + "/outputs?" + params, {
      method: "POST",
      headers: {
        "Content-Type": "image/png",
        "X-Request-Id": pending.id,
      },
      body: pending.png,
    });
    uncertainOutput.current = null;
    return result;
  }

  async function run(label, fn) {
    if (working.current) return;
    working.current = true;
    ++refreshId.current;
    setBusy(label);
    try {
      await fn();
    } catch (err) {
      if (alive.current && err.status === 409) {
        await refresh().catch(() => {});
      } else if (
        alive.current &&
        ["NODE_NOT_FOUND", "NOT_POSE_NODE", "PROJECT_NOT_OPEN"].includes(
          err.code,
        )
      ) {
        setProblem(err.message);
      }
      throw err;
    } finally {
      working.current = false;
      if (alive.current) setBusy("");
    }
  }
  function discard() {
    const current = live.current;
    if (current) keepDraft(current.key, current.revision, null);
  }
  return {
    scene,
    problem,
    busy,
    live,
    edit,
    save,
    output,
    run,
    discard,
    acceptRemote,
    reload: () => {
      ++refreshId.current;
      update(null);
      setProblem("");
      setLoadAttempt((n) => n + 1);
    },
    dirty:
      scene && (Boolean(scene.incoming) || !equal(scene.document, scene.saved)),
  };
}
