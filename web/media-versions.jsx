import React, { useEffect, useRef, useState } from "react";
import { ArrowRightLeft, Check, History, RefreshCw, X } from "lucide-react";
import { requestJson, restoreVersion } from "./canvas-client.js";
import "./media-versions.css";

const date = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function Preview({ version, label }) {
  const asset = version?.asset;
  const kind = asset?.mime.split("/")[0];
  return (
    <figure>
      <figcaption>{label}</figcaption>
      <div className="version-stage">
        {!asset ? (
          <span>暂无素材</span>
        ) : kind === "video" ? (
          <video key={asset.id} controls playsInline src={asset.url} />
        ) : kind === "audio" ? (
          <audio key={asset.id} controls src={asset.url} />
        ) : (
          <img src={asset.url} alt={asset.name} />
        )}
      </div>
      {asset && (
        <div className="version-meta">
          <strong title={asset.name}>{asset.name}</strong>
          <span>
            {[
              asset.width && asset.height
                ? asset.width + " × " + asset.height
                : "",
              Number.isFinite(asset.duration)
                ? asset.duration.toFixed(1) + " 秒"
                : "",
              date.format(new Date(version.createdAt)),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
      )}
    </figure>
  );
}

export function MediaVersions({ node, revision, onClose, onSaved }) {
  const dialog = useRef(null);
  const [snapshot, setSnapshot] = useState(null);
  const [selected, setSelected] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setSnapshot(null);
    setError("");
    requestJson("/api/nodes/" + encodeURIComponent(node.id) + "/versions", {
      signal: controller.signal,
    })
      .then((data) => {
        if (controller.signal.aborted) return;
        setSnapshot(data);
        setSelected(data.versions.find((item) => !item.current)?.historyId);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [node.id, reload]);

  const versions = snapshot?.versions ?? [];
  const current = versions.find((v) => v.current);
  const previous = versions.filter((v) => !v.current);
  const candidate = previous.find((v) => v.historyId === selected);
  const running = node.data.status === "running";
  const changed = snapshot && snapshot.revision !== revision;
  async function restore() {
    if (pending || changed || running || !candidate) return;
    setPending(true);
    setError("");
    try {
      const result = await restoreVersion(
        node.id,
        candidate.historyId,
        snapshot.revision,
      );
      onSaved(result);
    } catch (e) {
      setError(e.message);
      setPending(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="media-versions"
      aria-labelledby="versions-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) onClose();
      }}
    >
      <header>
        <History size={18} />
        <h2 id="versions-title">素材版本 · {node.data.title}</h2>
        <button
          type="button"
          disabled={pending}
          onClick={() => setReload((n) => n + 1)}
          aria-label="刷新版本"
        >
          <RefreshCw size={16} />
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={onClose}
          aria-label="关闭版本对比"
        >
          <X size={18} />
        </button>
      </header>
      <p>显示最近 100 份画布快照中的不同素材，切换后可撤销。</p>
      {snapshot ? (
        <>
          <div className="versions-compare">
            <Preview version={current} label="当前版本" />
            {candidate && <Preview version={candidate} label="对比版本" />}
          </div>
          {previous.length ? (
            <div className="versions-strip" role="group" aria-label="历史版本">
              {previous.map((v) => (
                <button
                  type="button"
                  key={v.historyId}
                  disabled={pending}
                  aria-pressed={v.historyId === selected}
                  title={v.asset.name}
                  onClick={() => setSelected(v.historyId)}
                >
                  {v.asset.thumbnailUrl && (
                    <img src={v.asset.thumbnailUrl} alt="" loading="lazy" />
                  )}
                  <span>
                    {v.asset.name}
                    <small>{date.format(new Date(v.createdAt))}</small>
                  </span>
                  {v.historyId === selected && <Check size={15} />}
                </button>
              ))}
            </div>
          ) : (
            <p>还没有其他版本。替换素材后可在这里对比。</p>
          )}
        </>
      ) : (
        !error && <p role="status">正在读取素材版本…</p>
      )}
      <footer>
        <span role="status">
          {error ||
            (pending
              ? "正在切换…"
              : changed
                ? "画布已更新，请刷新版本。"
                : running
                  ? "生成中，暂时只能查看。"
                  : "")}
        </span>
        <button
          type="button"
          className="version-apply"
          disabled={!candidate || running || changed || pending}
          onClick={restore}
        >
          <ArrowRightLeft size={14} /> 使用对比版本
        </button>
      </footer>
    </dialog>
  );
}
