import React, { useEffect, useLayoutEffect, useRef } from "react";
import { Copy, History, Scan, GitFork, Trash2, X } from "lucide-react";

export function NodeContextMenu({
  menu,
  node,
  onClose,
  onFocus,
  onRelated,
  onVersions,
  onCopy,
  onDelete,
}) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    el.style.left =
      Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 6)) + "px";
    el.style.top =
      Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 6)) + "px";
    el.querySelector("button").focus({ preventScroll: true });
  }, [menu]);
  useEffect(() => {
    const outside = (e) => {
      if (!ref.current?.contains(e.target)) onClose();
    };
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    document.addEventListener("wheel", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
      document.removeEventListener("wheel", outside, true);
    };
  }, [onClose]);
  return (
    <div
      className="node-menu-options node-context"
      ref={ref}
      role="group"
      aria-label="节点操作"
      onContextMenu={(e) => e.preventDefault()}
    >
      <strong>{node.data.title || node.id}</strong>
      {[
        [Scan, "聚焦节点", onFocus],
        [GitFork, "查看关联节点", onRelated],
        [Copy, "复制选择引用", onCopy],
        [History, "素材版本", onVersions],
        [Trash2, "删除节点", onDelete],
      ].map(
        ([Icon, label, action]) =>
          action && (
            <button
              key={label}
              type="button"
              onClick={() => {
                onClose();
                action();
              }}
            >
              <Icon size={15} />
              {label}
            </button>
          ),
      )}
    </div>
  );
}

const keys = [
  ["选择工具", "V"],
  ["平移工具", "H"],
  ["临时平移", "空格 + 拖动"],
  ["聚焦选中或查看全部", "F"],
  ["查看关联节点", "R"],
  ["搜索节点", "/"],
  ["小地图", "M"],
  ["沉浸模式", "Shift + F"],
  ["退出沉浸模式", "Esc"],
  ["撤销", "Ctrl / ⌘ + Z"],
  ["重做", "Ctrl / ⌘ + Shift + Z"],
  ["删除选中", "Delete"],
  ["快捷键", "?"],
];
export function ShortcutDialog({ onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.showModal();
  }, []);
  return (
    <dialog
      className="canvas-shortcuts"
      ref={ref}
      aria-label="画布快捷键"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current.close();
      }}
    >
      <section>
        <header>
          画布快捷键
          <button
            type="button"
            aria-label="关闭快捷键"
            onClick={() => ref.current.close()}
          >
            <X size={17} />
          </button>
        </header>
        {keys.map(([label, key]) => (
          <div key={key}>
            {label}
            <kbd>{key}</kbd>
          </div>
        ))}
      </section>
    </dialog>
  );
}
