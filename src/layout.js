const bounds = (n) => ({
  x: n.position.x,
  y: n.position.y,
  width: n.style?.width || 320,
  height: n.style?.height || 260,
});
export function freePosition(
  nodes,
  width = 320,
  height = 260,
  origin = { x: 0, y: 0 },
  columns = 4,
) {
  const boxes = nodes.map(bounds);
  for (let i = 0; i < nodes.length * 16 + 32; i++) {
    const candidate = {
      x: origin.x + (i % columns) * (width + 100),
      y: origin.y + Math.floor(i / columns) * (height + 100),
      width,
      height,
    };
    if (
      !boxes.some(
        (b) =>
          candidate.x < b.x + b.width + 40 &&
          candidate.x + width + 40 > b.x &&
          candidate.y < b.y + b.height + 40 &&
          candidate.y + height + 40 > b.y,
      )
    )
      return { x: candidate.x, y: candidate.y };
  }
  return {
    x: Math.max(origin.x, ...boxes.map((b) => b.x + b.width)) + 100,
    y: origin.y,
  };
}
export function arrange(
  nodes,
  edges,
  { mode = "grid", columns = 3, gap = 100, x, y } = {},
) {
  if (!nodes.length) return [];
  if (
    !Number.isInteger(columns) ||
    columns < 1 ||
    !Number.isFinite(gap) ||
    gap < 0
  )
    throw new Error("列数须为正整数，间距不能为负");
  x ??= Math.min(...nodes.map((n) => n.position.x));
  y ??= Math.min(...nodes.map((n) => n.position.y));
  if (![x, y].every(Number.isFinite)) throw new Error("布局坐标无效");
  let groups;
  if (mode === "dependencies") {
    // Topological depth in one pass. Keep the initial ordering within columns.
    const graph = new Map(
      nodes.map(({ id }) => [id, { incoming: 0, next: [], depth: 0 }]),
    );
    for (const { source, target } of edges) {
      const from = graph.get(source),
        to = graph.get(target);
      if (!from || !to) continue;
      from.next.push(to);
      to.incoming++;
    }
    const queue = [...graph.values()].filter((v) => !v.incoming);
    for (let i = 0; i < queue.length; i++) {
      const vertex = queue[i];
      for (const child of vertex.next) {
        child.depth = Math.max(child.depth, vertex.depth + 1);
        if (--child.incoming === 0) queue.push(child);
      }
    }
    if (queue.length !== nodes.length)
      throw new Error("依赖存在环路，无法排列");
    groups = [];
    for (const node of nodes)
      (groups[graph.get(node.id).depth] ??= []).push(node);
  } else if (mode === "grid") {
    groups = Array.from({ length: Math.ceil(nodes.length / columns) }, (_, i) =>
      nodes.slice(i * columns, (i + 1) * columns),
    );
  } else throw new Error("布局模式应为 grid 或 dependencies");
  const result = [];
  let outer = mode === "grid" ? y : x;
  for (const group of groups) {
    let inner = mode === "grid" ? x : y;
    for (const n of group) {
      result.push({
        op: "node.move",
        id: n.id,
        position:
          mode === "grid" ? { x: inner, y: outer } : { x: outer, y: inner },
      });
      inner += (mode === "grid" ? bounds(n).width : bounds(n).height) + gap;
    }
    outer +=
      Math.max(
        ...group.map((n) =>
          mode === "grid" ? bounds(n).height : bounds(n).width,
        ),
      ) + gap;
  }
  return result;
}
