import assert from "node:assert/strict";
import test from "node:test";
import {
  applyGroupPositions,
  collectGroups,
  groupPatches,
  groupPositions,
  selectGroup,
} from "../web/group-model.js";

function fixture() {
  const group = { id: "scene-1", title: "站台" };
  return [
    {
      id: "a",
      data: { group },
      position: { x: -120, y: 50 },
      style: { width: 440, height: 180 },
      selected: true,
    },
    {
      id: "b",
      data: { group: { ...group } },
      position: { x: 450, y: -50 },
      style: { width: 400, height: 210 },
      measured: { width: 310, height: 160 },
    },
    { id: "c", data: {}, position: { x: 100, y: 0 } },
    {
      id: "d",
      data: { group: { id: "scene-2", title: "站台" } },
      position: { x: 1000, y: 0 },
      selected: true,
    },
  ];
}

test("group frames use actual member bounds and distinguish identical names", () => {
  const nodes = fixture();
  const [first, second] = collectGroups(nodes);
  assert.deepEqual(first.members, nodes.slice(0, 2));
  assert.equal(first.selected, 1);
  assert.deepEqual(
    [first.left, first.top, first.right, first.bottom],
    [-120, -50, 760, 230],
  );
  assert.deepEqual(second.members, [nodes[3]]);
  const next = selectGroup(nodes, first.id);
  assert.deepEqual(
    next.filter((n) => n.selected).map((n) => n.id),
    ["a", "b"],
  );
  assert.equal(next[0], nodes[0]);
  assert.equal(next[2], nodes[2]);
  assert.equal(collectGroups(next)[0].selected, 2);
});

test("group dragging uses the starting positions and preserves concurrent node metadata", () => {
  const nodes = fixture();
  const [{ members }] = collectGroups(nodes);
  const moved = applyGroupPositions(nodes, groupPositions(members, 100, 40));
  moved[0] = { ...moved[0], data: { ...moved[0].data, title: "新图" } };
  const final = applyGroupPositions(moved, groupPositions(members, -20, 7.5));
  assert.deepEqual(final[0].position, { x: -140, y: 57.5 });
  assert.deepEqual(final[1].position, { x: 430, y: -42.5 });
  assert.equal(final[0].data.title, "新图");
  assert.equal(final[2], nodes[2]);
  const restored = applyGroupPositions(final, groupPositions(members, 0, 0));
  assert.deepEqual(
    restored.map((n) => n.position),
    nodes.map((n) => n.position),
  );
});

test("group edits are a single batch of membership-only patches", () => {
  const group = { id: "scene-1", title: "第二场" };
  for (const metadata of [group, null]) {
    assert.deepEqual(groupPatches(["b", "a"], metadata), [
      { op: "node.patch", id: "b", patch: { group: metadata } },
      { op: "node.patch", id: "a", patch: { group: metadata } },
    ]);
  }
});
