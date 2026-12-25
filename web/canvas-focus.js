// Walk each direction separately so a common source won't highlight sibling shots.
export function dependencyFocus(edges, id) {
  if (!id) return null;
  const incoming = new Map(),
    outgoing = new Map();
  for (const edge of edges) {
    if (!incoming.has(edge.target)) incoming.set(edge.target, []);
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, []);
    incoming.get(edge.target).push(edge);
    outgoing.get(edge.source).push(edge);
  }
  const links = new Set();
  function trace(index, next) {
    const seen = new Set([id]);
    for (const current of seen) {
      for (const edge of index.get(current) || []) {
        links.add(edge.id);
        seen.add(edge[next]);
      }
    }
    seen.delete(id);
    return seen;
  }
  const inputs = trace(incoming, "source");
  const outputs = trace(outgoing, "target");
  if (!links.size) return null;
  return {
    inputs,
    outputs,
    links,
    nodes: new Set([id, ...inputs, ...outputs]),
  };
}
