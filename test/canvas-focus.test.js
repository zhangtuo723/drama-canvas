import test from "node:test";
import assert from "node:assert/strict";
import { dependencyFocus } from "../web/canvas-focus.js";

function graph(...pairs) {
  return pairs.map(([source, target]) => ({
    source,
    target,
    id: source + "-" + target,
  }));
}

test("focus follows both directions through a shot, excluding siblings and other inputs to its output", () => {
  const edges = graph(
    ["ref", "frame"],
    ["frame", "shot"],
    ["shot", "cut"],
    ["cut", "final"],
    ["ref", "other"],
    ["other", "cut"],
  );
  const focus = dependencyFocus(edges, "shot");
  assert.deepEqual([...focus.inputs], ["frame", "ref"]);
  assert.deepEqual([...focus.outputs], ["cut", "final"]);
  assert.equal(focus.links.size, 4);
  assert.ok(!focus.nodes.has("other"));
  assert.equal(dependencyFocus(edges, null), null);
  assert.equal(dependencyFocus(edges, "isolated"), null);
});
test("a cycle terminates and the selected node is excluded from both counts", () => {
  const focus = dependencyFocus(graph(["a", "b"], ["b", "a"]), "a");
  assert.deepEqual([...focus.inputs], ["b"]);
  assert.deepEqual([...focus.outputs], ["b"]);
  assert.equal(focus.links.size, 2);
});
