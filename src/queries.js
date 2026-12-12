import path from "node:path";
import { nodeTypes } from "./node-types.js";

const invalid = (message, code = "INVALID_ARGUMENT", status = 400) =>
  Object.assign(new Error(message), { code, status });

// Each media node retains its latest generation. Keep prompts, input snapshots
// and asset paths out of the cross-project settings response.
export function projectOverview(state) {
  const tasks = [];
  let running = 0;
  for (const { id, type, data } of state.nodes) {
    if (data.status === "running") running++;
    const generation = data.generation;
    if (!generation?.id) continue;
    tasks.push({
      nodeId: id,
      type,
      title: data.title,
      generationId: generation.id,
      ...(data.stale ? { stale: true } : {}),
      status:
        data.status ??
        (generation.failedAt
          ? "failed"
          : generation.completedAt
            ? "ready"
            : "unknown"),
      tool: generation.tool,
      startedAt: generation.startedAt,
      completedAt: generation.completedAt,
      failedAt: generation.failedAt,
      error: generation.error,
    });
  }
  const lastActivity = (task) =>
    Date.parse(task.failedAt || task.completedAt || task.startedAt) || 0;
  tasks.sort(
    (a, b) =>
      Number(b.status === "running") - Number(a.status === "running") ||
      lastActivity(b) - lastActivity(a),
  );
  return {
    revision: state.revision,
    nodes: state.nodes.length,
    edges: state.edges.length,
    running,
    tasks,
  };
}

// Share the indices for all nodes in a selection. Never cache across revisions.
export function createNodeQuery(state, assets, dir) {
  const nodes = new Map(state.nodes.map((n) => [n.id, n]));
  const media = new Map(
    assets.map((a) => [a.id, { ...a, path: path.join(dir, "assets", a.file) }]),
  );
  const inputs = new Map(),
    outputs = new Map();
  for (const { source, target } of state.edges) {
    if (!inputs.has(target)) inputs.set(target, []);
    if (!outputs.has(source)) outputs.set(source, []);
    inputs.get(target).push(source);
    outputs.get(source).push(target);
  }
  return (id) => {
    const node = nodes.get(id);
    if (!node) throw invalid("节点不存在: " + id, "NODE_NOT_FOUND", 404);
    return {
      revision: state.revision,
      node,
      asset: media.get(node.data.assetId) || null,
      inputs: (inputs.get(id) ?? []).map((source) => {
        const input = nodes.get(source);
        return {
          nodeId: source,
          title: input?.data.title,
          type: input?.type,
          status: input?.data.status,
          stale: input?.data.stale,
          asset: media.get(input?.data.assetId) || null,
        };
      }),
      outputs: outputs.get(id) ?? [],
      generationInputs: (node.data.generation?.inputs || []).map((i) => ({
        ...i,
        asset: media.get(i.assetId) || null,
      })),
    };
  };
}

export function queryState(state, assets, dir, query = {}) {
  if (query.node) return createNodeQuery(state, assets, dir)(query.node);
  if (query.summary)
    return {
      name: state.name,
      revision: state.revision,
      nodes: state.nodes.length,
      edges: state.edges.length,
      assets: assets.length,
      stale: state.nodes.filter((n) => n.data.stale).length,
      running: state.nodes.filter((n) => n.data.status === "running").length,
    };
  if (
    query.type !== undefined ||
    query.limit !== undefined ||
    query.offset !== undefined
  ) {
    if (query.type && !nodeTypes.includes(query.type))
      throw invalid("type应为image、video、audio、director或pose");
    const offset = Number(query.offset ?? 0),
      limit = Number(query.limit ?? 50);
    if (
      !Number.isInteger(offset) ||
      offset < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 1000
    )
      throw invalid("limit须1–1000，offset须非负整数");
    const nodes = state.nodes.filter(
      (n) => !query.type || n.type === query.type,
    );
    return {
      revision: state.revision,
      total: nodes.length,
      offset,
      nodes: nodes.slice(offset, offset + limit),
    };
  }
  return { ...state, assets };
}
