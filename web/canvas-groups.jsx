import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useReactFlow, useStore, ViewportPortal } from "@xyflow/react";
import { Check, GripVertical, Group, Pencil, Ungroup, X } from "lucide-react";
import { randomId } from "./canvas-client.js";
import {
  applyGroupPositions,
  collectGroups,
  groupPatches,
  groupPositions,
} from "./group-model.js";
import "./canvas-groups.css";

function GroupFrame({
  group,
  setNodes,
  onSelect,
  dragging,
  onDragStop,
  disabled,
}) {
  const flow = useReactFlow();
  const gesture = useRef(null);
  const select = () => onSelect(group.id);
  const point = (event) =>
    flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });

  function start(event) {
    if (event.button !== 0 || !event.isPrimary || disabled || gesture.current)
      return;
    event.currentTarget.setPointerCapture(event.pointerId);
    select();
    gesture.current = {
      pointerId: event.pointerId,
      origin: point(event),
      members: group.members,
      moving: false,
    };
  }

  function move(event) {
    const drag = gesture.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const here = point(event);
    const dx = here.x - drag.origin.x;
    const dy = here.y - drag.origin.y;
    if (!drag.moving) {
      if (Math.hypot(dx, dy) * flow.getZoom() < 3) return;
      drag.moving = true;
      drag.members.forEach(({ id }) => dragging.current.add(id));
    }
    const positions = groupPositions(drag.members, dx, dy);
    setNodes((nodes) => applyGroupPositions(nodes, positions));
    return positions;
  }

  function finish(event) {
    const drag = gesture.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const positions = move(event);
    gesture.current = null;
    if (!positions) return;
    const moved = applyGroupPositions(drag.members, positions);
    onDragStop(event, moved[0], moved);
  }

  const cancel = useCallback(() => {
    const drag = gesture.current;
    gesture.current = null;
    if (!drag?.moving) return;
    drag.members.forEach(({ id }) => dragging.current.delete(id));
    const positions = groupPositions(drag.members, 0, 0);
    setNodes((nodes) => applyGroupPositions(nodes, positions));
  }, [dragging, setNodes]);
  useEffect(() => cancel, [cancel]);

  const { left, top, right, bottom, members, title } = group;
  return (
    <div
      className="canvas-group-frame"
      data-selected={group.selected === members.length}
      style={{
        left: left - 18,
        top: `calc(${top - 18}px - var(--group-header))`,
        width: right - left + 36,
        height: `calc(${bottom - top + 36}px + var(--group-header))`,
      }}
    >
      <button
        type="button"
        className="canvas-group-label nodrag nopan nokey"
        title={title + " · 点击选中整组，拖动移动分组"}
        aria-label={"选中分组 " + title}
        disabled={disabled}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onLostPointerCapture={cancel}
        onPointerCancel={cancel}
        onClick={(event) => {
          if (!event.detail) select();
        }}
      >
        <GripVertical size={15} />
        <strong>{title}</strong>
        <span>{members.length}</span>
      </button>
    </div>
  );
}

function GroupTools({ groups, ids, onSelect, onCommit, disabled }) {
  const [name, setName] = useState(null);
  const containing = groups.find((group) => group.selected === ids.length);
  const whole = containing?.members.length === ids.length ? containing : null;
  if (ids.length === 1 && !containing) return null;
  if (ids.length > 1000)
    return (
      <div className="canvas-group-tools" role="status">
        一次最多可分组 1000 个节点
      </div>
    );

  function submit(event) {
    event.preventDefault();
    const title = name.trim();
    if (disabled || !title) return;
    if (whole?.title !== title)
      onCommit(
        groupPatches(ids, { id: whole?.id || "group-" + randomId(), title }),
      );
    setName(null);
  }

  if (name !== null)
    return (
      <form
        className="canvas-group-tools nodrag nopan nokey"
        onSubmit={submit}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape" && !event.nativeEvent.isComposing)
            setName(null);
        }}
      >
        <input
          aria-label="分组名称"
          placeholder="分组名称"
          maxLength={60}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onFocus={(event) => event.target.select()}
          autoFocus
        />
        <button type="submit" disabled={disabled || !name.trim()}>
          <Check size={14} />
          {whole ? "保存" : "创建"}
        </button>
        <button type="button" aria-label="取消" onClick={() => setName(null)}>
          <X size={14} />
        </button>
      </form>
    );

  return (
    <div
      className="canvas-group-tools nodrag nopan nokey"
      role="group"
      aria-label="分组操作"
    >
      {whole ? (
        <>
          <span title={whole.title}>{whole.title}</span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setName(whole.title)}
          >
            <Pencil size={14} />
            重命名
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onCommit(groupPatches(ids, null))}
          >
            <Ungroup size={15} />
            解散分组
          </button>
        </>
      ) : (
        <>
          {containing && (
            <button
              type="button"
              title={containing.title}
              onClick={() => onSelect(containing.id)}
            >
              <Group size={15} />
              选中整组
            </button>
          )}
          {ids.length > 1 && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setName("分组 " + (groups.length + 1))}
            >
              <Group size={15} />
              {groups.some((group) => group.selected) ? "重新分组" : "创建分组"}
            </button>
          )}
        </>
      )}
    </div>
  );
}

export function CanvasGroups({
  nodes,
  selectedIds,
  setNodes,
  onSelect,
  dragging,
  onDragStop,
  onCommit,
  disabled,
  mode,
}) {
  const groups = useMemo(() => collectGroups(nodes), [nodes]);
  const selecting = useStore((state) => state.userSelectionActive);
  return (
    <>
      <ViewportPortal>
        {groups.map((group) => (
          <GroupFrame
            key={group.id}
            group={group}
            setNodes={setNodes}
            onSelect={onSelect}
            dragging={dragging}
            onDragStop={onDragStop}
            disabled={
              disabled || mode !== "select" || group.members.length > 1000
            }
          />
        ))}
      </ViewportPortal>
      {mode === "select" && !selecting && selectedIds.length > 0 && (
        <GroupTools
          key={JSON.stringify(selectedIds)}
          groups={groups}
          ids={selectedIds}
          onSelect={onSelect}
          onCommit={onCommit}
          disabled={disabled}
        />
      )}
    </>
  );
}
