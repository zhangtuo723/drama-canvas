// Work in canvas coordinates. Zooming must not change which side of a shot
// a wire follows. Only index the card itself, not its group or floating tools.
export function wireObstacles(nodes) {
  return nodes.map(({ id, position, measured, style }) => ({
    id,
    left: position.x,
    top: position.y,
    right: position.x + (measured?.width || style?.width || 320),
    bottom: position.y + (measured?.height || style?.height || 260),
  }));
}

// A cubic with horizontal tangents at both ports. For x(t) with control
// points at 1/3 and 2/3 the parameter is exactly the horizontal fraction.
function bend(x, y, endX, endY, startSlope = 0, endSlope = 0) {
  const dx = (endX - x) / 3;
  return `C${x + dx},${y + startSlope * dx} ${endX - dx},${endY - endSlope * dx} ${endX},${endY}`;
}

function intersects(box, x, y, endX, endY, startSlope = 0, endSlope = 0) {
  if (box.right <= x || box.left >= endX) return false;
  function heightAt(position) {
    const t = Math.min(1, Math.max(0, (position - x) / (endX - x)));
    const tangent =
      (endX - x) * t * (1 - t) * ((1 - t) * startSlope - t * endSlope);
    return y + (endY - y) * t * t * (3 - 2 * t) + tangent;
  }
  const a = heightAt(box.left);
  const b = heightAt(box.right);
  return Math.min(a, b) < box.bottom + 12 && Math.max(a, b) > box.top - 12;
}

export function wirePath(
  { sourceX: x, sourceY: y, targetX: tx, targetY: ty, source, target },
  boxes,
) {
  const start = `M${x},${y}`;
  const direct = start + bend(x, y, tx, ty);
  if (tx - x < 100) return direct;
  const between = boxes.filter(
    (b) => b.id !== source && b.id !== target && b.right > x && b.left < tx,
  );
  const blocked = between.filter((b) => intersects(b, x, y, tx, ty));
  if (!blocked.length) return direct;

  // Try the shorter of the two clear lanes first.
  const left = Math.min(...blocked.map((b) => b.left)) - 12;
  const right = Math.max(...blocked.map((b) => b.right)) + 12;
  if (left < x + 24 || right > tx - 24) return direct;
  const lanes = [
    { height: Math.min(...blocked.map((b) => b.top)) - 28, side: -1 },
    { height: Math.max(...blocked.map((b) => b.bottom)) + 28, side: 1 },
  ];
  const cost = ({ height: h }) => Math.abs(y - h) + Math.abs(ty - h);
  for (const { height: h, side } of lanes.sort((a, b) => cost(a) - cost(b))) {
    const from = (y - h) * side >= 0 ? right : left;
    const exit = (ty - h) * side >= 0 ? left : right;
    // At a single waypoint, the harmonic mean gives both curves the same
    // tangent without overshooting. A horizontal lane has zero slope.
    const before = (h - y) / (from - x);
    const after = (ty - h) / (tx - exit);
    const slope =
      from === exit && before * after > 0
        ? (2 * before * after) / (before + after)
        : 0;
    if (
      between.some(
        (b) =>
          intersects(b, x, y, from, h, 0, slope) ||
          (from < exit && intersects(b, from, h, exit, h)) ||
          intersects(b, exit, h, tx, ty, slope),
      )
    )
      continue;
    return (
      start +
      bend(x, y, from, h, 0, slope) +
      (from < exit ? `H${exit}` : "") +
      bend(exit, h, tx, ty, slope)
    );
  }
  return direct;
}
