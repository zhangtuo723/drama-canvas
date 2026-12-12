// Membership is stored on real nodes. The frame is derived, so moving an
// individual node or restoring history never leaves stale frame coordinates.
export function collectGroups(nodes) {
  const groups = new Map();
  for (const node of nodes) {
    const group = node.data.group;
    if (!group) continue;
    let frame = groups.get(group.id);
    if (!frame) {
      frame = {
        ...group,
        members: [],
        selected: 0,
        left: Infinity,
        top: Infinity,
        right: -Infinity,
        bottom: -Infinity,
      };
      groups.set(group.id, frame);
    }
    frame.members.push(node);
    if (node.selected) frame.selected++;
    const { x, y } = node.position;
    const width = node.measured?.width || node.style?.width || 300;
    const height = node.measured?.height || node.style?.height || 260;
    frame.left = Math.min(frame.left, x);
    frame.top = Math.min(frame.top, y);
    frame.right = Math.max(frame.right, x + width);
    frame.bottom = Math.max(frame.bottom, y + height);
  }
  return Array.from(groups.values());
}

export function groupPatches(ids, group) {
  return ids.map((id) => ({ op: "node.patch", id, patch: { group } }));
}

export function selectGroup(nodes, id) {
  return nodes.map((node) => {
    const selected = node.data.group?.id === id;
    return !!node.selected === selected ? node : { ...node, selected };
  });
}

// Always use the original positions, even if a drag crosses several zoom levels.
export function groupPositions(members, dx, dy) {
  return new Map(
    members.map(({ id, position }) => [
      id,
      { x: position.x + dx, y: position.y + dy },
    ]),
  );
}

export function applyGroupPositions(nodes, positions) {
  return nodes.map((node) =>
    positions.has(node.id)
      ? { ...node, position: positions.get(node.id) }
      : node,
  );
}
