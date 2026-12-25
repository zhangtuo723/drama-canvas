import test from "node:test";
import assert from "node:assert/strict";
import { wireObstacles, wirePath } from "../web/wire-path.js";

const edge = {
  source: "a",
  target: "b",
  sourceX: 0,
  sourceY: 0,
  targetX: 900,
  targetY: 0,
};
const box = { id: "c", left: 240, right: 540, top: -80, bottom: 120 };

test("a clear wire stays direct and ignores the source and target", () => {
  const direct = wirePath(edge, []);
  assert.equal(direct, "M0,0C300,0 600,0 900,0");
  assert.equal(
    wirePath(edge, [
      { ...box, id: "a" },
      { ...box, id: "b" },
      { ...box, top: 40 },
    ]),
    direct,
  );
});

test("a horizontal wire takes the shorter clear side and respects measured sizes", () => {
  const cards = wireObstacles([
    {
      id: "c",
      position: { x: 240, y: -80 },
      measured: { width: 300, height: 200 },
      style: { width: 400, height: 140 },
    },
  ]);
  assert.deepEqual(cards, [box]);
  assert.match(wirePath(edge, cards), /228,-108H552/);
  const above = { ...box, id: "d", top: -220, bottom: -95 };
  assert.match(wirePath(edge, [...cards, above]), /228,148H552/);
});

test("diagonal wire bends before a shot and keeps a continuous tangent", () => {
  const path = wirePath({ ...edge, targetY: -780 }, [
    { ...box, left: 90, top: -250 },
  ]);
  const [start, first, last] = path.split("C");
  assert.equal(start, "M0,0");
  const [, , cx, cy, x, y] = first.split(/[, ]/).map(Number);
  const [ax, ay] = last.split(/[, ]/).map(Number);
  assert.ok(x < 90 && y < -250 && cy > y && ay < y);
  assert.ok(Math.abs((y - cy) / (x - cx) - (ay - y) / (ax - x)) < 1e-8);
});

test("overlapping cards and narrow gaps fall back to a finite direct path", () => {
  assert.equal(wirePath(edge, [{ ...box, left: -10 }]), wirePath(edge, []));
  const near = { ...edge, targetX: 36, targetY: 180 };
  assert.doesNotMatch(wirePath(near, [box]), /NaN|Infinity/);
});
