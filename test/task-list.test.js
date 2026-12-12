import test from "node:test";
import assert from "node:assert/strict";
import { projectOverview } from "../src/queries.js";
import { taskList, taskReferences } from "../web/task-list.js";

const taskNode = (id, status, stale = false) => ({
  id,
  type: "image",
  data: {
    title: "场景 " + id,
    status,
    stale,
    generation: {
      id: "gen-" + id,
      startedAt: "2026-01-02T12:00:00Z",
      prompt: "private prompt",
      tool: "ImageGen",
      error: status === "failed" ? "error" : undefined,
    },
  },
});
const projects = [
  {
    id: "a",
    name: "站台",
    ...projectOverview({
      revision: 17,
      edges: [],
      nodes: [
        taskNode("first", "ready"),
        taskNode("second", "ready", true),
        taskNode("third", "running", true),
        taskNode("fourth", "failed", true),
      ],
    }),
  },
  { id: "b", name: "外景", tasks: [{ title: "old", status: "unknown" }] },
  { id: "c", name: "未打开", error: "offline" },
];

test("task filters separate stale results, active runs and failures without losing unknown statuses", () => {
  const all = taskList(projects, "", "", "all");
  assert.deepEqual(all.counts, {
    all: 5,
    running: 1,
    failed: 1,
    ready: 1,
    stale: 1,
  });
  assert.equal(all.rows[0].task.nodeId, "third");
  assert.equal(taskList(projects, "a", " imagegen ", "ready").rows.length, 1);
  assert.equal(taskList(projects, "a", "外景", "all").rows.length, 0);
  assert.equal(
    taskList(projects, "", "GEN-FOURTH", "failed").rows[0].task.error,
    "error",
  );
  assert.ok(!JSON.stringify(projects).includes("private prompt"));
});

test("batch references contain the filtered node and generation identities only", () => {
  const { rows } = taskList(projects, "", "站台", "stale");
  assert.deepEqual(JSON.parse(taskReferences(rows)), {
    kind: "drama-canvas-tasks",
    tasks: [
      {
        projectId: "a",
        revision: 17,
        nodeId: "second",
        generationId: "gen-second",
        status: "stale",
      },
    ],
  });
});
