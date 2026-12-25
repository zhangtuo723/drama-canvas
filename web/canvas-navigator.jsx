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

const states = {
  running: "生成中",
  failed: "失败",
  stale: "输入已变化",
  pending: "待生成",
  ready: "已完成",
};
function stateOf({ data }) {
  if (["running", "failed"].includes(data.status)) return data.status;
  if (data.stale) return "stale";
  if (data.status === "waiting") return "pending";
  return data.status || (data.asset ? "ready" : "");
}

export function CanvasNavigator({
  nodes,
  searchInput,
  edges,
  selectedIds,
  onFocus,
  onClose,
  panel,
  onPanel,
  onVersions,
}) {
  const tasks = panel === "tasks";
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [groupId, setGroupId] = useState("");
  const namedGroups = new Map(
    nodes
      .filter((n) => n.data.group)
      .map((n) => [n.data.group.id, n.data.group.title]),
  );
  const filtered = Boolean(kind || status || groupId);
  const active =
    selectedIds.length === 1 && nodes.find((n) => n.id === selectedIds[0]);
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState(new Set());
  useEffect(() => {
    setCollapsed(new Set());
  }, [kind, status, groupId]);
  const list = useRef(null);
  const panelRef = useRef(null);
  useEffect(() => {
    if (!panelRef.current?.contains(document.activeElement))
      panelRef.current?.focus({ preventScroll: true });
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
          (!tasks ||
            node.data.generation ||
            ["running", "failed", "pending", "stale"].includes(
              stateOf(node),
            )) &&
          (!kind || node.type === kind) &&
          (!status || stateOf(node) === status) &&
          (!groupId || node.data.group?.id === groupId) &&
          (!query ||
            [
              node.data.title,
              node.data.generation?.tool,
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
    if (event.nativeEvent.isComposing || event.target.tagName === "SELECT")
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (search) {
        updateSearch("");
        searchInput.current.focus();
      } else onClose();
      return;
    }
    if (event.key === "Enter" && event.target === searchInput.current) {
      event.preventDefault();
      const first = list.current.querySelector("ul:not([hidden]) .cn-node");
      first?.focus();
      first?.click();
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
      ref={panelRef}
      tabIndex={-1}
      className="canvas-navigator"
      aria-labelledby={prefix + "-title"}
      onKeyDown={navigate}
    >
      <div className="cn-heading">
        <div className="cn-tabs" id={prefix + "-title"}>
          <button
            type="button"
            aria-pressed={!tasks}
            onClick={() => onPanel("nodes")}
          >
            节点导航
          </button>
          <button
            type="button"
            aria-pressed={tasks}
            onClick={() => onPanel("tasks")}
          >
            本工程任务
          </button>
        </div>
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
      <div className="cn-filters">
        <select
          aria-label="筛选类型"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">全部类型</option>
          {groups.map((g) => (
            <option key={g.type} value={g.type}>
              {g.label}
            </option>
          ))}
        </select>
        <select
          aria-label="筛选状态"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">全部状态</option>
          {Object.entries(states).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {(namedGroups.size > 0 || groupId) && (
          <select
            aria-label="筛选分组"
            value={groupId}
            onChange={(e) => setGroupId(e.target.value)}
          >
            <option value="">全部分组</option>
            {[...namedGroups].map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
            {groupId && !namedGroups.has(groupId) && (
              <option value={groupId}>分组已移除</option>
            )}
          </select>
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
                      aria-label={title}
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
                      {(tasks ||
                        ["running", "failed", "stale"].includes(
                          stateOf(node),
                        )) && (
                        <small className={"cn-status is-" + stateOf(node)}>
                          {states[stateOf(node)]}
                        </small>
                      )}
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
            <p>
              {query || filtered
                ? "没有匹配的节点"
                : tasks
                  ? "本工程暂无生成任务"
                  : "画布中还没有节点"}
            </p>
          </div>
        )}
      </div>
      {active &&
        (!tasks ||
          sections.some((section) => section.items.includes(active))) && (
          <section key={active.id} className="cn-inspector">
            <strong>{active.data.title || active.id}</strong>
            {active.data.asset && (
              <p>
                {[
                  active.data.asset.width && active.data.asset.height
                    ? active.data.asset.width + " × " + active.data.asset.height
                    : "",
                  Number.isFinite(active.data.asset.duration)
                    ? active.data.asset.duration.toFixed(1) + " 秒"
                    : "",
                  active.data.asset.name,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
            {active.data.generation?.tool && (
              <p>生成工具　{active.data.generation.tool}</p>
            )}
            {active.data.generation?.error && (
              <p className="is-failed">{active.data.generation.error}</p>
            )}
            {!tasks && (
              <RelatedNodes
                nodes={nodes}
                edges={edges}
                id={active.id}
                onFocus={onFocus}
              />
            )}
            {active.data.generation?.prompt && (
              <>
                <h3>提示词</h3>
                <p>{active.data.generation.prompt}</p>
              </>
            )}
            {["image", "video", "audio"].includes(active.type) && (
              <button type="button" onClick={() => onVersions(active.id)}>
                查看素材版本
              </button>
            )}
          </section>
        )}
    </nav>
  );
}

function RelatedNodes({ nodes, edges, id, onFocus }) {
  const inputs = new Set();
  const outputs = new Set();
  for (const edge of edges) {
    if (edge.target === id) inputs.add(edge.source);
    if (edge.source === id) outputs.add(edge.target);
  }
  return [
    ["直接输入", inputs],
    ["直接输出", outputs],
  ].map(
    ([label, ids]) =>
      ids.size > 0 && (
        <div key={label} className="cn-relations">
          <h3>
            {label} · {ids.size}
          </h3>
          {nodes
            .filter((node) => ids.has(node.id))
            .map((node) => (
              <button
                type="button"
                key={node.id}
                onClick={() => onFocus(node.id)}
                title={node.data.title || node.id}
              >
                <Crosshair size={13} />
                <span>{node.data.title || node.id}</span>
              </button>
            ))}
        </div>
      ),
  );
}
