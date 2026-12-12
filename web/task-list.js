export const filters = {
  all: "全部",
  running: "生成中",
  failed: "失败",
  stale: "待重做",
  ready: "已完成",
};

function lastActivity(task) {
  return Date.parse(task.failedAt || task.completedAt || task.startedAt) || 0;
}

// The overview only exposes the latest recorded generation for each node.
export function taskList(projects, projectId, search, filter) {
  const query = search.trim().toLocaleLowerCase();
  const counts = { all: 0, running: 0, failed: 0, stale: 0, ready: 0 };
  const rows = [];
  for (const project of projects) {
    if (projectId && project.id !== projectId) continue;
    for (const task of project.tasks ?? []) {
      if (
        query &&
        ![
          project.name,
          task.nodeId,
          task.title,
          task.tool,
          task.generationId,
        ].some((text) => text?.toLocaleLowerCase().includes(query))
      )
        continue;
      const status =
        task.stale && !["failed", "running"].includes(task.status)
          ? "stale"
          : task.status;
      counts.all++;
      if (status !== "all" && Object.hasOwn(counts, status)) counts[status]++;
      if (filter === "all" || filter === status)
        rows.push({ project, task, status });
    }
  }
  rows.sort(
    (a, b) =>
      Number(b.status === "running") - Number(a.status === "running") ||
      lastActivity(b.task) - lastActivity(a.task),
  );
  return { counts, rows };
}

export function taskReferences(rows) {
  return JSON.stringify(
    {
      kind: "drama-canvas-tasks",
      tasks: rows.map(({ project, task, status }) => ({
        projectId: project.id,
        revision: project.revision,
        nodeId: task.nodeId,
        generationId: task.generationId,
        status,
      })),
    },
    null,
    2,
  );
}
