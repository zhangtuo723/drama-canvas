import React from "react";
import { useReactFlow, useStore } from "@xyflow/react";
import {
  Copy,
  Hand,
  Maximize,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  Undo2,
} from "lucide-react";

function Ruler({ vertical = false }) {
  const zoom = useStore((state) => state.transform[2]);
  const offset = useStore((state) => state.transform[vertical ? 1 : 0]);
  const length = useStore((state) => (vertical ? state.height : state.width));
  const unit = 100 * 2 ** Math.round(Math.log2(1 / zoom));
  const pitch = unit * zoom;
  const first = Math.ceil((20 - offset) / pitch);
  const last = Math.floor((length - offset) / pitch);
  const ticks = [];
  for (let i = first; i <= last; i++) {
    ticks.push(
      <span key={i} style={{ [vertical ? "top" : "left"]: offset + i * pitch }}>
        {i * unit}
      </span>,
    );
  }
  return (
    <div
      aria-hidden="true"
      className={vertical ? "ruler ruler-y" : "ruler ruler-x"}
      style={{
        "--minor-pitch": pitch / 5 + "px",
        "--ruler-offset": offset + "px",
      }}
    >
      {ticks}
    </div>
  );
}

export function CanvasRulers() {
  return (
    <>
      <Ruler />
      <Ruler vertical />
      <span aria-hidden="true" className="ruler-corner" />
    </>
  );
}

function Tool({ icon: Icon, label, shortcut, ...props }) {
  return (
    <button
      type="button"
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-keyshortcuts={shortcut}
      {...props}
    >
      <Icon size={17} strokeWidth={1.7} />
    </button>
  );
}

export function CanvasTools({
  mode,
  onMode,
  history,
  saving,
  onHistory,
  canCopy,
  onCopy,
  hasNodes,
}) {
  const flow = useReactFlow();
  const zoom = useStore((state) => state.transform[2]);
  return (
    <>
      <div
        className="canvas-dock tools-dock"
        role="group"
        aria-label="画布工具"
      >
        <Tool
          icon={MousePointer2}
          label="选择工具"
          shortcut="V"
          aria-pressed={mode === "select"}
          onClick={() => onMode("select")}
        />
        <Tool
          icon={Hand}
          label="平移工具"
          shortcut="H"
          aria-pressed={mode === "pan"}
          onClick={() => onMode("pan")}
        />
        <i className="dock-divider" />
        <Tool
          icon={Undo2}
          label="撤销"
          shortcut="Control+Z"
          disabled={saving || !history.canUndo}
          onClick={() => onHistory("undo")}
        />
        <Tool
          icon={Redo2}
          label="重做"
          shortcut="Control+Shift+Z"
          disabled={saving || !history.canRedo}
          onClick={() => onHistory("redo")}
        />
        <i className="dock-divider" />
        <Tool
          icon={Copy}
          label="复制选择引用"
          disabled={!canCopy}
          onClick={onCopy}
        />
      </div>
      <div className="canvas-dock zoom-dock" role="group" aria-label="画布视图">
        <Tool
          icon={Minus}
          label="缩小"
          disabled={zoom <= 0.05}
          onClick={() => flow.zoomOut({ duration: 180 })}
        />
        <button
          type="button"
          className="zoom-value"
          title="恢复到 100%"
          aria-label="恢复到 100%"
          onClick={() => flow.zoomTo(1, { duration: 180 })}
        >
          {Math.round(zoom * 100)}%
        </button>
        <Tool
          icon={Plus}
          label="放大"
          disabled={zoom >= 8}
          onClick={() => flow.zoomIn({ duration: 180 })}
        />
        <i className="dock-divider" />
        <Tool
          icon={Maximize}
          label="查看全部"
          disabled={!hasNodes}
          onClick={() =>
            flow.fitView({ padding: 0.22, duration: 280, maxZoom: 1.25 })
          }
        />
      </div>
    </>
  );
}
