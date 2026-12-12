import React, { useEffect, useId, useRef, useState } from "react";
import {
  AudioLines,
  ChevronDown,
  Clapperboard,
  Crosshair,
  Film,
  Image as ImageIcon,
  Layers,
  PanelRightClose,
  PersonStanding,
  Search,
  X,
} from "lucide-react";
import "./canvas-navigator.css";

const groups = [
  { type: "director", label: "3D 预演台", icon: Clapperboard },
  { type: "pose", label: "姿态控制", icon: PersonStanding },
  { type: "image", label: "图片", icon: ImageIcon },
  { type: "video", label: "视频", icon: Film },
  { type: "audio", label: "音频", icon: AudioLines },
];

export function CanvasNavigator({ nodes, selectedIds, onFocus, onClose }) {
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState(new Set());
  const searchInput = useRef(null);
  const list = useRef(null);
  const panel = useRef(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, []);
  const prefix = useId();
  const selected = new Set(selectedIds);
  const query = search.trim().toLocaleLowerCase();
  const sections = groups
    .map((group) => ({
      ...group,
      items: nodes.filter(
        (node) =>
          node.type === group.type &&
          (!query ||
            [
              node.data.title,
              node.id,
              node.data.group?.title,
              group.label,
              group.type,
            ].some((value) => value?.toLocaleLowerCase().includes(query))),
      ),
    }))
    .filter((group) => group.items.length);

  function updateSearch(value) {
    setSearch(value);
    setCollapsed(new Set());
  }
  function toggleGroup(type) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }
  function navigate(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (search) {
        updateSearch("");
        searchInput.current.focus();
      } else onClose();
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    const rows = Array.from(
      list.current.querySelectorAll("ul:not([hidden]) .cn-node"),
    );
    if (!rows.length) return;
    const index = rows.indexOf(event.target);
    if (index < 0 && event.target !== searchInput.current) return;
    event.preventDefault();
    event.stopPropagation();
    const nextIndex =
      index < 0
        ? event.key === "ArrowDown"
          ? 0
          : rows.length - 1
        : Math.max(
            0,
            Math.min(
              rows.length - 1,
              index + (event.key === "ArrowDown" ? 1 : -1),
            ),
          );
    rows[nextIndex].focus();
  }

  return (
    <nav
      id="canvas-navigator"
      ref={panel}
      tabIndex={-1}
      className="canvas-navigator"
      aria-labelledby={prefix + "-title"}
      onKeyDown={navigate}
    >
      <div className="cn-heading">
        <h2 id={prefix + "-title"}>节点导航</h2>
        <button
          className="cn-icon-button"
          type="button"
          aria-label="收起节点导航"
          title="收起节点导航"
          onClick={onClose}
        >
          <PanelRightClose size={16} />
        </button>
      </div>
      <div className="cn-search">
        <Search size={15} aria-hidden="true" />
        <input
          ref={searchInput}
          type="search"
          aria-label="搜索节点"
          placeholder="搜索节点或分组"
          value={search}
          onChange={(event) => updateSearch(event.target.value)}
          autoComplete="off"
        />
        {search && (
          <button
            type="button"
            className="cn-clear"
            title="清除搜索"
            aria-label="清除搜索"
            onClick={() => {
              updateSearch("");
              searchInput.current.focus();
            }}
          >
            <X size={13} />
          </button>
        )}
      </div>
      <div className="cn-list" ref={list}>
        {sections.map(({ type, label, icon: Icon, items }) => (
          <section className={`cn-group cn-${type}`} key={type}>
            <h3>
              <button
                type="button"
                className="cn-group-toggle"
                onClick={() => toggleGroup(type)}
                aria-expanded={!collapsed.has(type)}
                aria-controls={prefix + "-" + type}
              >
                <ChevronDown
                  size={13}
                  className="cn-chevron"
                  aria-hidden="true"
                />
                <span>{label}</span>
                <span className="cn-count">{items.length}</span>
              </button>
            </h3>
            <ul id={prefix + "-" + type} hidden={collapsed.has(type)}>
              {items.map((node) => {
                const title = node.data.title || node.id;
                const preview =
                  node.data.preview || node.data.asset?.thumbnailUrl;
                return (
                  <li key={node.id}>
                    <button
                      type="button"
                      className="cn-node"
                      aria-pressed={selected.has(node.id)}
                      title={`定位到${label} · ${title}`}
                      onClick={() => onFocus(node.id)}
                    >
                      <span className="cn-node-icon" aria-hidden="true">
                        <Icon size={16} />
                        {preview && (
                          <img
                            src={preview}
                            alt=""
                            loading="lazy"
                            onError={(event) => {
                              event.currentTarget.hidden = true;
                            }}
                            key={preview}
                          />
                        )}
                      </span>
                      <span className="cn-node-title">{title}</span>
                      <Crosshair
                        className="cn-locate"
                        size={13}
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {!sections.length && (
          <div className="cn-empty" role="status">
            {query ? <Search size={21} /> : <Layers size={21} />}
            <p>{query ? "没有匹配的节点" : "画布中还没有节点"}</p>
          </div>
        )}
      </div>
    </nav>
  );
}
