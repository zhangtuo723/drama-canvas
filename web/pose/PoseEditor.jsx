import React, { Component, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bone,
  Check,
  ChevronDown,
  CircleAlert,
  Focus,
  ImagePlus,
  LoaderCircle,
  MousePointer2,
  PersonStanding,
  RotateCcw,
  Save,
  SlidersHorizontal,
  X,
} from "lucide-react";
import PoseViewport from "./PoseViewport.jsx";
import { usePoseScene } from "./use-pose-scene.js";
import { ExportSuccess } from "../help-menu.jsx";
import "./pose-editor.css";
import { ThemeSwitcher } from "../theme-switcher.jsx";

const groups = [
  [
    "躯干",
    [
      ["pelvis", "骨盆"],
      ["torso", "胸椎"],
      ["neck", "颈部"],
      ["head", "头部"],
    ],
  ],
  ...[
    ["left", "左"],
    ["right", "右"],
  ].flatMap(([id, side]) => [
    [
      side + "臂",
      [
        ["Clavicle", "锁骨"],
        ["Arm", "肩关节"],
        ["Forearm", "肘关节"],
        ["Hand", "手腕"],
      ].map(([part, label]) => [id + part, side + label]),
    ],
    [
      side + "腿",
      [
        ["Thigh", "髋关节"],
        ["Calf", "膝关节"],
        ["Foot", "脚踝"],
      ].map(([part, label]) => [id + part, side + label]),
    ],
  ]),
];
const axes = ["x", "y", "z"];
const neutral = [0, 0, 0];
const rounded = (n) => Math.round(n * 10) / 10;

function AngleRow({ axis, value, onChange }) {
  const [typed, setTyped] = useState(null);
  const label = axis.toUpperCase();
  return (
    <div className={"pose-angle-row axis-" + axis}>
      <span className="pose-axis" aria-hidden="true">
        {label}
      </span>
      <input
        type="range"
        min="-180"
        max="180"
        step="1"
        value={value}
        aria-label={label + " 轴滑杆"}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <label className="pose-degrees">
        <input
          type="number"
          min="-180"
          max="180"
          step="1"
          aria-label={label + " 轴角度"}
          value={typed ?? rounded(value)}
          onChange={(e) => {
            const s = e.target.value;
            setTyped(s);
            if (
              s !== "" &&
              Number.isFinite(Number(s)) &&
              Math.abs(Number(s)) <= 180
            )
              onChange(Number(s));
          }}
          onBlur={() => {
            if (
              typed !== null &&
              typed !== "" &&
              Number.isFinite(Number(typed))
            )
              onChange(Math.min(180, Math.max(-180, Number(typed))));
            setTyped(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        <span>°</span>
      </label>
    </div>
  );
}

function downloadDraft(data, title) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = (title || "姿态").replace(/[\\/:*?"<>|]/g, "_") + "-草稿.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

class ViewportBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error) {
    this.props.onError(error.message);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="pose-view-failure" role="alert">
        <CircleAlert size={25} />
        <h2>3D 视图未能启动</h2>
        <p>请检查浏览器的 WebGL 2 支持或硬件加速设置。</p>
        <button onClick={this.props.onRetry}>重新加载视图</button>
      </div>
    );
  }
}

export default function PoseEditor({
  nodeId,
  projectTitle,
  sceneRevision,
  onClose,
}) {
  const noteExport = React.useContext(ExportSuccess);
  const controller = usePoseScene(nodeId, sceneRevision);
  const { scene, busy, dirty, problem } = controller;
  const [selectedJoint, setJoint] = useState(null);
  const [mode, setMode] = useState("mannequin");
  const [message, setMessage] = useState("");
  const [receipt, setReceipt] = useState(null);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState("");
  const [viewError, setViewError] = useState("");
  const [viewKey, setViewKey] = useState(0);
  const viewport = useRef(null);
  const container = useRef(null);
  const actions = useRef({});

  function edit(doc) {
    controller.edit(doc);
    setMessage("");
    setReceipt(null);
    setError("");
  }

  function setAngle(index, value) {
    const doc = controller.live.current.document;
    const rotation = [...(doc.rotations[selectedJoint] ?? neutral)];
    if (rotation[index] === value) return;
    rotation[index] = value;
    const rotations = { ...doc.rotations, [selectedJoint]: rotation };
    if (!rotation.some(Boolean)) delete rotations[selectedJoint];
    edit({ ...doc, rotations });
  }

  function resetJoint() {
    const doc = controller.live.current.document;
    const rotations = { ...doc.rotations };
    delete rotations[selectedJoint];
    edit({ ...doc, rotations });
  }

  function task(label, fn) {
    viewport.current?.flush?.();
    setMessage("");
    setReceipt(null);
    setError("");
    controller
      .run(label, fn)
      .catch((err) => setError(err.message || "操作失败，请重试。"));
  }

  function save(close = false, replaceIncoming = false) {
    task("saving", async () => {
      await controller.save(replaceIncoming);
      setConfirm("");
      if (close) onClose();
      else setMessage("姿态已保存");
    });
  }

  function output() {
    task("exporting", async () => {
      const saved = await controller.save();
      const result = await controller.output(saved, mode, () => {
        if (!viewport.current) throw new Error("3D 视图尚未就绪");
        return viewport.current.capture({ mode, transparent: true });
      });
      setMessage(
        "已添加图片节点「" + (result.node.data.title || result.node.id) + "」",
      );
      setReceipt(result);
      noteExport?.();
    });
  }

  function requestClose() {
    if (busy) return;
    if (scene && dirty) setConfirm("leave");
    else onClose();
  }
  actions.current = { busy, dirty, confirm, requestClose, save };
  useEffect(() => {
    const editor = container.current;
    editor?.focus();
    const keydown = (e) => {
      const current = actions.current;
      if (e.key === "Tab") {
        const stops = [
          ...editor.querySelectorAll(
            "button:not(:disabled), select:not(:disabled), input:not(:disabled), a[href]",
          ),
        ].filter((el) => !el.closest("[inert]") && el.getClientRects().length);
        const first = stops[0],
          last = stops.at(-1);
        if (e.shiftKey && (e.target === first || e.target === editor)) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && e.target === last) {
          e.preventDefault();
          first?.focus();
        }
      } else if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        if (!current.busy) {
          if (current.confirm) setConfirm("");
          else current.requestClose();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        e.stopPropagation();
        if (!current.busy && current.dirty && !current.confirm) current.save();
      }
    };
    editor?.addEventListener("keydown", keydown);
    return () => editor?.removeEventListener("keydown", keydown);
  }, []);
  useEffect(() => {
    if (!dirty && !busy) return;
    const beforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty, busy]);

  const alert = scene?.incoming
    ? "画布中有更新版本，你的修改仍保存在此标签页。"
    : error;
  const currentAngles = scene?.document.rotations[selectedJoint] ?? neutral;
  const hasPose =
    scene &&
    Object.values(scene.document.rotations).some((r) => r.some(Boolean));
  const status =
    busy === "saving"
      ? "正在保存"
      : busy === "exporting"
        ? "正在生成图片"
        : dirty
          ? "未保存"
          : "已保存";
  return (
    <section
      className="pose-editor"
      role="dialog"
      aria-modal="true"
      aria-label="姿态编辑器"
      tabIndex="-1"
      ref={container}
    >
      <header className="pose-header" inert={confirm ? true : undefined}>
        <div className="pose-emblem" aria-hidden="true">
          <PersonStanding size={23} strokeWidth={2.2} />
        </div>
        <h1>姿态编辑器</h1>
        <span className="pose-title" title={projectTitle}>
          {projectTitle}
        </span>
        <div className="pose-header-actions">
          {scene && !problem && (
            <span className="pose-status" data-dirty={dirty || undefined}>
              {busy ? (
                <LoaderCircle className="pose-spin" />
              ) : dirty ? (
                <span className="pose-dot" />
              ) : (
                <Check />
              )}
              {status}
            </span>
          )}
          <ThemeSwitcher />
          <button
            className="pose-back"
            disabled={!!busy}
            onClick={scene && !problem ? () => save(true) : requestClose}
          >
            <ArrowLeft size={15} />
            {scene && !problem ? "保存并返回" : "返回画布"}
          </button>
        </div>
      </header>
      {!scene || problem ? (
        <div
          className="pose-wait"
          role={problem ? "alert" : "status"}
          inert={confirm ? true : undefined}
        >
          {problem ? <CircleAlert /> : <LoaderCircle className="pose-spin" />}
          <h2>{problem ? "姿态节点不可用" : "正在读取姿态"}</h2>
          {problem && (
            <>
              <p>{problem}</p>
              <div className="pose-actions">
                <button onClick={controller.reload}>重新读取</button>
                {dirty && (
                  <button
                    onClick={() => downloadDraft(scene.document, projectTitle)}
                  >
                    下载本地草稿
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="pose-workspace" inert={confirm ? true : undefined}>
          <section className="pose-stage" aria-label="姿态工作视图">
            <div className="pose-stage-bar">
              <h2>
                <MousePointer2 size={15} />
                工作视图
              </h2>
              <div className="pose-view-tools">
                <div className="pose-mode" role="group" aria-label="显示模式">
                  <button
                    aria-pressed={mode === "mannequin"}
                    disabled={!!busy}
                    onClick={() => {
                      setMode("mannequin");
                      setMessage("");
                    }}
                  >
                    <PersonStanding />
                    人物
                  </button>
                  <button
                    aria-pressed={mode === "skeleton"}
                    disabled={!!busy}
                    onClick={() => {
                      setMode("skeleton");
                      setMessage("");
                    }}
                  >
                    <Bone />
                    骨架
                  </button>
                </div>
                <button
                  className="pose-fit"
                  title="恢复默认取景"
                  aria-label="恢复默认取景"
                  disabled={!!busy || !!viewError}
                  onClick={() => viewport.current?.frameActor()}
                >
                  <Focus />
                </button>
              </div>
            </div>
            <div className="pose-canvas" inert={busy ? true : undefined}>
              <ViewportBoundary
                key={viewKey}
                onError={setViewError}
                onRetry={() => {
                  setViewError("");
                  setViewKey((n) => n + 1);
                }}
              >
                <PoseViewport
                  ref={viewport}
                  document={scene.document}
                  selectedJoint={selectedJoint}
                  onSelectJoint={setJoint}
                  onChange={edit}
                  mode={mode}
                  showSkeleton
                  disabled={!!busy}
                  onError={setViewError}
                />
              </ViewportBoundary>
            </div>
            <footer className="pose-view-hint">
              <span>拖动空白处环绕</span>
              <i />
              滚轮缩放<span className="pose-aspect">16:9</span>
            </footer>
          </section>
          <aside className="pose-inspector" aria-label="姿态控制">
            <div className="pose-inspector-scroll">
              <h2>
                <SlidersHorizontal size={17} />
                关节控制
              </h2>
              <p className="pose-description">
                {selectedJoint
                  ? "拖动 X、Y、Z 对应颜色的旋转环，点击空白处取消选择。"
                  : "点击人物身上的关节，或从下方列表选择。"}
              </p>
              <fieldset disabled={!!busy}>
                <label htmlFor="pose-joint" className="pose-field-title">
                  当前关节
                </label>
                <div className="pose-select">
                  <select
                    id="pose-joint"
                    aria-label="选择关节"
                    value={selectedJoint ?? ""}
                    onChange={(e) => setJoint(e.target.value || null)}
                  >
                    <option value="">未选中关节</option>
                    {groups.map(([label, joints]) => (
                      <optgroup key={label} label={label}>
                        {joints.map(([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <ChevronDown size={14} />
                </div>
                {selectedJoint && (
                  <>
                    <div className="pose-rotation-title">
                      <h3>局部旋转</h3>
                      <span>角度</span>
                    </div>
                    {axes.map((a, index) => (
                      <AngleRow
                        key={selectedJoint + a}
                        axis={a}
                        value={currentAngles[index]}
                        onChange={(value) => setAngle(index, value)}
                      />
                    ))}
                  </>
                )}
                <div className="pose-reset-group">
                  {selectedJoint && (
                    <button
                      onClick={resetJoint}
                      disabled={!currentAngles.some(Boolean)}
                    >
                      <RotateCcw />
                      重置关节
                    </button>
                  )}
                  <button
                    onClick={() => setConfirm("reset")}
                    disabled={!hasPose}
                  >
                    重置全身
                  </button>
                </div>
              </fieldset>
            </div>
            <div className="pose-output">
              {alert && (
                <div className="pose-alert" role="alert">
                  <CircleAlert size={16} />
                  <div>
                    <p>{alert}</p>
                    {scene.incoming && (
                      <div className="pose-resolution">
                        <button
                          disabled={!!busy}
                          onClick={() => {
                            controller.acceptRemote();
                            setError("");
                            setMessage("已载入画布中的姿态");
                          }}
                        >
                          舍弃草稿并载入
                        </button>
                        <button
                          disabled={!!busy}
                          onClick={() => save(false, true)}
                        >
                          保留我的姿态并保存
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {alert && dirty && (
                <button
                  className="pose-leave"
                  disabled={!!busy}
                  onClick={() => setConfirm("leave")}
                >
                  退出编辑…
                </button>
              )}
              {(message || scene.recovered) && !alert && (
                <p className="pose-note" role="status">
                  <Check size={15} />
                  {message || "已恢复此标签页的未保存姿态"}
                  {receipt?.asset?.url && (
                    <a
                      href={receipt.asset.url}
                      download={
                        (receipt.node.data.title || "人物姿态") + ".png"
                      }
                    >
                      下载 PNG
                    </a>
                  )}
                </p>
              )}
              <div className="pose-output-detail">
                <strong>导出{mode === "skeleton" ? "骨架" : "人物"}</strong>
                <span>透明 PNG</span>
              </div>
              <div className="pose-export-actions">
                <button
                  className="pose-save"
                  disabled={!!busy || !dirty || !!scene.incoming}
                  onClick={() => save()}
                  title="保存姿态"
                  aria-label="保存姿态"
                >
                  <Save size={17} />
                </button>
                <button
                  className="pose-export"
                  disabled={!!busy || !!viewError || !!scene.incoming}
                  onClick={output}
                >
                  {busy === "exporting" ? (
                    <LoaderCircle className="pose-spin" />
                  ) : (
                    <ImagePlus />
                  )}
                  {busy === "exporting" ? "正在生成…" : "生成图片节点"}
                </button>
              </div>
              {viewError && !alert && (
                <div className="pose-error-text" role="alert">
                  <p>{viewError}</p>
                  <button
                    className="pose-leave"
                    onClick={() => {
                      setViewError("");
                      setViewKey((n) => n + 1);
                    }}
                  >
                    重新加载视图
                  </button>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
      {confirm && (
        <div className="pose-confirm-cover">
          <section
            className="pose-confirm"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="pose-confirm-title"
          >
            <button
              className="pose-dismiss"
              aria-label="继续编辑"
              onClick={() => setConfirm("")}
            >
              <X size={16} />
            </button>
            <h2 id="pose-confirm-title">
              {confirm === "reset" ? "重置全身姿态？" : "保存本次修改？"}
            </h2>
            <p>
              {confirm === "reset"
                ? "全部关节将恢复自然站姿，当前取景会保留。"
                : "可以保存姿态后返回画布，也可以放弃这次修改。"}
            </p>
            <div className="pose-actions">
              <button autoFocus onClick={() => setConfirm("")}>
                继续编辑
              </button>
              {confirm === "reset" ? (
                <button
                  className="pose-primary"
                  onClick={() => {
                    edit({ ...scene.document, rotations: {} });
                    setConfirm("");
                  }}
                >
                  重置全身姿态
                </button>
              ) : (
                <>
                  <button
                    onClick={() => {
                      controller.discard();
                      onClose();
                    }}
                  >
                    放弃修改并返回
                  </button>
                  {!problem && !scene.incoming && (
                    <button
                      className="pose-primary"
                      onClick={() => {
                        setConfirm("");
                        save(true);
                      }}
                    >
                      保存并返回
                    </button>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
