import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { Handle, Position, useReactFlow, useStore } from "@xyflow/react";
import {
  ArrowUpRight,
  CircleAlert,
  AudioLines,
  Box,
  Clapperboard,
  Expand,
  History,
  Image as ImageIcon,
  LoaderCircle,
  PersonStanding,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { imageSource } from "./canvas-client.js";
import { mediaExtensions } from "./node-menu.jsx";
import "./media-node.css";

export const SceneEditorContext = createContext(null);
export const MediaNodeActionsContext = createContext(null);

const mediaTypes = {
  image: { Icon: ImageIcon, label: "图片" },
  video: { Icon: Clapperboard, label: "视频" },
  audio: { Icon: AudioLines, label: "音频" },
  director: { Icon: Box, label: "3D 预演台", editorLabel: "打开导演台" },
  pose: { Icon: PersonStanding, label: "姿态控制", editorLabel: "编辑姿态" },
};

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

function mediaMetadata(asset, frame) {
  if (!asset) return "";
  const format = (asset.file || asset.name || "")
    .match(/\.([a-z0-9]+)$/i)?.[1]
    .toUpperCase();
  const dimensions =
    asset.width && asset.height ? `${asset.width} × ${asset.height}` : "";
  const duration = Number.isFinite(asset.duration)
    ? `${asset.duration.toFixed(1)} 秒`
    : "";
  return [
    format,
    dimensions,
    duration,
    Number.isInteger(frame) ? `第 ${frame} 帧` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function useNodeFileUpload(target, attachFile) {
  const picker = useRef(null);
  const pickerTarget = useRef(null);
  const dragTarget = useRef(null);
  const dragDepth = useRef(0);
  const inFlight = useRef(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  async function attach(files, original) {
    if (inFlight.current) return;
    if (original !== target) return setError("节点已更新，请重新选择素材");
    if (files.length !== 1) return setError("每个节点一次只能添加一个文件");
    const [file] = files;
    const suffix = file.name.match(/\.[^.]+$/)?.[0].toLowerCase();
    const extensions = mediaExtensions[target.type];
    if (!extensions.includes(suffix)) {
      return setError(
        `请选择${mediaTypes[target.type].label}文件（${extensions.join("、")}）`,
      );
    }
    if (!file.size) return setError("文件为空，请重新选择");
    inFlight.current = true;
    setUploading(true);
    setError("");
    try {
      await attachFile(original, file);
    } catch (failure) {
      setError(failure?.message || "素材上传失败，请重试");
    } finally {
      inFlight.current = false;
      setUploading(false);
    }
  }

  const choose = (event) => {
    event.stopPropagation();
    if (inFlight.current) return;
    pickerTarget.current = target;
    picker.current.click();
  };
  const onPicked = (event) => {
    const files = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = "";
    const original = pickerTarget.current || target;
    pickerTarget.current = null;
    if (files.length) void attach(files, original);
  };
  const isFileDrag = (event) =>
    Array.from(event.dataTransfer.types).includes("Files");
  const dropHandlers = {
    onDragEnter(event) {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (dragDepth.current === 0) dragTarget.current = target;
      dragDepth.current += 1;
      setDraggingFile(true);
    },
    onDragOver(event) {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = inFlight.current ? "none" : "copy";
    },
    onDragLeave(event) {
      if (!dragDepth.current) return;
      event.stopPropagation();
      dragDepth.current -= 1;
      if (dragDepth.current === 0) {
        dragTarget.current = null;
        setDraggingFile(false);
      }
    },
    onDrop(event) {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const original = dragTarget.current || target;
      dragDepth.current = 0;
      dragTarget.current = null;
      setDraggingFile(false);
      void attach(Array.from(event.dataTransfer.files), original);
    },
  };
  return {
    picker,
    choose,
    onPicked,
    dropHandlers,
    draggingFile,
    uploading,
    error,
    clearError: () => setError(""),
  };
}

function MediaNode({ id, type, data, width, height, isConnectable }) {
  const { deleteElements } = useReactFlow();
  const openEditor = useContext(SceneEditorContext);
  const actions = useContext(MediaNodeActionsContext);
  const [mediaReloadCount, setMediaReloadCount] = useState(0);
  const { Icon, label, editorLabel } = mediaTypes[type];
  const { asset, title } = data;
  const muted = actions?.focus && !actions.focus.nodes.has(id);
  const running = data.status === "running";
  const failed = data.status === "failed";
  const taskEmpty = !asset && (running || failed);
  const target = useMemo(
    () => ({
      id,
      type,
      expectedAssetId: data.assetId ?? null,
      generationId: data.generation?.id ?? null,
      status: data.status ?? null,
    }),
    [id, type, data.assetId, data.generation?.id, data.status],
  );
  const upload = useNodeFileUpload(target, actions?.attachFile);
  const canAttach = !!mediaExtensions[type] && !!actions?.attachFile;
  const canPreview = type === "image" && !!asset && !!actions?.previewImage;
  function viewOriginal(event) {
    event.stopPropagation();
    actions.previewImage(id);
  }
  const playerKey = asset && `${asset.id}:${mediaReloadCount}`;
  const metadata = mediaMetadata(asset, data.directorOutput?.frame);
  const status = {
    running: "生成中",
    failed: "失败",
    waiting: "待生成",
    pending: "待生成",
  }[data.status];
  const details = [
    title,
    metadata,
    data.provenanceUnknown && "此素材尚未记录生成时使用的输入版本",
    data.generation?.tool && `生成工具：${data.generation.tool}`,
    data.generation?.prompt && `提示词：${data.generation.prompt}`,
    data.generation?.error && `生成失败：${data.generation.error}`,
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <article
      className={`media-node media-node--${type}${muted ? " node-muted" : ""}`}
      {...(canAttach ? upload.dropHandlers : {})}
    >
      <Handle
        className="media-node-port"
        type="target"
        position={Position.Left}
        isConnectable={isConnectable}
        title="输入参考素材"
      />
      <header className="media-node-heading" title={details}>
        <div className="media-node-name">
          <span className="media-node-kind" role="img" aria-label={label}>
            <Icon aria-hidden="true" size={14} />
          </span>
          <strong>{title}</strong>
        </div>
        {Number.isFinite(asset?.duration) && (
          <span className="media-duration">{asset.duration.toFixed(1)}s</span>
        )}
        <div className="media-heading-tools">
          {canAttach && actions?.showVersions && (
            <button
              className="media-node-action nodrag nopan"
              type="button"
              title="素材版本"
              aria-label={`素材版本 ${title}`}
              onClick={(event) => {
                event.stopPropagation();
                actions.showVersions(id);
              }}
            >
              <History size={14} />
            </button>
          )}
          {canPreview && (
            <button
              className="media-node-action nodrag nopan"
              type="button"
              title="查看原图"
              aria-label={`查看原图 ${title}`}
              onClick={viewOriginal}
            >
              <Expand size={14} />
            </button>
          )}
          {asset && canAttach && (
            <button
              className="media-node-replace nodrag nopan"
              type="button"
              disabled={upload.uploading}
              title={running ? "上传文件将完成当前生成任务" : `替换${label}`}
              aria-label={
                running ? `手动回填${label} ${title}` : `替换${label} ${title}`
              }
              onClick={upload.choose}
            >
              <Upload size={13} /> <span>{running ? "手动回填" : "替换"}</span>
            </button>
          )}
          {(type === "video" || type === "audio") && asset && (
            <button
              className="media-node-action nodrag nopan"
              type="button"
              title={`重新加载${label}`}
              aria-label={`重新加载${label} ${title}`}
              onClick={(event) => {
                event.stopPropagation();
                setMediaReloadCount((count) => count + 1);
              }}
            >
              <RotateCcw size={14} />
            </button>
          )}
          <button
            className="media-node-action media-node-delete nodrag nopan"
            type="button"
            title="删除节点"
            aria-label={`删除 ${title}`}
            onClick={(event) => {
              event.stopPropagation();
              deleteElements({ nodes: [{ id }] });
            }}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </header>
      <div
        className="media-node-preview"
        onDoubleClick={canPreview ? viewOriginal : undefined}
        aria-busy={upload.uploading}
      >
        {editorLabel ? (
          <button
            className="stage-node-open nodrag nopan"
            type="button"
            aria-label={`${editorLabel} ${title}`}
            onClick={() => openEditor(id, type)}
          >
            {data.preview ? (
              <img
                className="stage-node-still"
                src={data.preview}
                alt=""
                draggable={false}
              />
            ) : type === "pose" ? (
              <span className="pose-node-silhouette" aria-hidden="true">
                <PersonStanding size={62} strokeWidth={1.35} />
              </span>
            ) : (
              <span className="stage-node-floor" aria-hidden="true" />
            )}
            <span className="stage-node-framing" aria-hidden="true" />
            <span className="stage-node-cta">
              {editorLabel} <ArrowUpRight size={15} />
            </span>
          </button>
        ) : !asset ? (
          <div
            className={`media-node-empty${taskEmpty ? " task-empty is-" + data.status : ""}`}
          >
            {taskEmpty && (
              <button
                type="button"
                className="node-task nodrag nopan"
                title={data.generation?.error || "查看本工程任务"}
                onClick={() => actions.showTasks(id)}
              >
                <span className={running ? "media-node-loading" : ""}>
                  {running ? (
                    <LoaderCircle size={17} />
                  ) : (
                    <CircleAlert size={17} />
                  )}
                  {running ? "生成中" : "生成失败"}
                </span>
                {failed && (
                  <small>{data.generation?.error || "查看任务详情"}</small>
                )}
                {running && <i aria-hidden="true" />}
              </button>
            )}
            <button
              className="media-node-add nodrag nopan"
              type="button"
              disabled={!canAttach || upload.uploading}
              aria-label={
                running ? `手动回填${label} ${title}` : `添加${label} ${title}`
              }
              title={running ? "上传文件将完成当前生成任务" : undefined}
              onClick={upload.choose}
            >
              {running ? (
                "手动回填"
              ) : (
                <>
                  <Plus size={15} /> 添加{label}
                </>
              )}
            </button>
            {!taskEmpty && <span>或拖入本地文件</span>}
          </div>
        ) : type === "image" ? (
          <MediaImage
            key={asset.id}
            asset={asset}
            title={title}
            width={width || 300}
            height={Math.max(1, (height || 240) - 32)}
          />
        ) : type === "video" ? (
          <video
            key={playerKey}
            className="nodrag nopan nowheel"
            src={asset.url}
            aria-label={`播放视频 ${title}`}
            controls
            playsInline
            preload="metadata"
          />
        ) : (
          <div className="media-node-audio">
            <audio
              key={playerKey}
              className="nodrag nopan nowheel"
              aria-label={`播放音频 ${title}`}
              src={asset.url}
              controls
              preload="metadata"
            />
          </div>
        )}
        {(status || data.stale || upload.uploading) && (
          <div className="media-node-statuses" role="status">
            {upload.uploading && (
              <span className="media-node-state media-node-loading">
                <LoaderCircle size={12} />
                正在上传…
              </span>
            )}
            {status && !taskEmpty && (
              <button
                type="button"
                onClick={() => actions.showTasks(id)}
                className={`media-node-state nodrag nopan is-${data.status}`}
                title={data.generation?.error || status}
              >
                {running && (
                  <span className="media-node-loading">
                    <LoaderCircle size={11} />
                  </span>
                )}
                {status}
              </button>
            )}
            {data.stale && (
              <span
                className="media-node-state is-stale"
                title={
                  data.poseOutput
                    ? "姿态或取景已变化，可打开姿态编辑器重新导出"
                    : "输入素材或依赖已变化，可让 Codex 重新生成"
                }
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>输入已变化</span>
              </span>
            )}
          </div>
        )}
        {upload.draggingFile && (
          <div className="media-node-drop" aria-hidden="true">
            <Upload size={20} />
            <span>
              {asset ? "松开替换" : "松开添加"}
              {label}
            </span>
          </div>
        )}
        {upload.error && (
          <div className="media-node-error nodrag nopan" role="alert">
            <span>{upload.error}</span>
            <button
              type="button"
              title="关闭提示"
              aria-label="关闭上传提示"
              onClick={upload.clearError}
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>
      {canAttach && (
        <input
          hidden
          type="file"
          ref={upload.picker}
          accept={mediaExtensions[type].join(",")}
          aria-label={`选择本地${label} ${title}`}
          onChange={upload.onPicked}
        />
      )}
      <Handle
        className="media-node-port"
        type="source"
        position={Position.Right}
        isConnectable={isConnectable}
        title="拖到另一个节点的输入端建立依赖"
      />
    </article>
  );
}

export const nodeTypes = {
  image: MediaNode,
  video: MediaNode,
  audio: MediaNode,
  director: MediaNode,
  pose: MediaNode,
};
