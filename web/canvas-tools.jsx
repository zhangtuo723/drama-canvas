import React from "react";
import { Background, useReactFlow, useStore } from "@xyflow/react";
import {
  Copy,
  Hand,
  Map,
  Keyboard,
  Scan,
  Minimize,
  Maximize,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  Undo2,
} from "lucide-react";

export const MIN_CANVAS_ZOOM = 0.5;

// Reserve space for the floating controls without changing project coordinates.
export function canvasPadding(desk) {
  if (!desk || desk.closest(".is-immersive")) return 0.16;
  const { clientHeight: height, clientWidth: width } = desk;
  const map = desk.querySelector(".react-flow__minimap");
  return {
    top:
      Math.min(
        Math.round(height * 0.18),
        desk.querySelector(".canvas-group-tools") ? 138 : 80,
      ) + "px",
    bottom: Math.min(Math.round(height * 0.3), map ? 190 : 90) + "px",
    x: Math.min(0.2, 0.13 + 22 / Math.max(width, 1)),
  };
}

export function CanvasGrid() {
  const zoom = useStore((state) => state.transform[2]);
  // Keep dots legible in screen pixels. Doubling the grid step preserves
  // every other point when zooming out instead of shifting the grid origin.
  const gap = 18 * 2 ** Math.ceil(Math.log2(16 / (18 * zoom)));
  const size = 1.9 / zoom;
  return (
    <Background
      color="var(--canvas-dot)"
      gap={gap}
      size={size}
      offset={(size - gap) / 2}
    />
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
  miniMap,
  toggleMap,
  immersive,
  toggleImmersive,
  onShortcuts,
  onFit,
}) {
  const flow = useReactFlow();
  const zoom = useStore((state) => state.transform[2]);
  if (immersive)
    return (
      <div className="canvas-dock zoom-dock">
        <Tool
          icon={Minimize}
          label="退出沉浸模式"
          shortcut="Escape"
          onClick={toggleImmersive}
        />
      </div>
    );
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
        <Tool
          icon={Keyboard}
          label="画布快捷键"
          shortcut="?"
          onClick={onShortcuts}
        />
      </div>
      <div className="canvas-dock zoom-dock" role="group" aria-label="画布视图">
        <Tool
          icon={Map}
          label="小地图"
          shortcut="M"
          aria-pressed={miniMap}
          disabled={!hasNodes}
          onClick={toggleMap}
        />
        <Tool
          icon={Scan}
          label="沉浸模式"
          shortcut="Shift+F"
          onClick={toggleImmersive}
        />
        <i className="dock-divider" />
        <Tool
          icon={Minus}
          label="缩小"
          disabled={zoom <= MIN_CANVAS_ZOOM}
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
          onClick={() => onFit()}
        />
      </div>
    </>
  );
}
