import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { serializeDirectorDocument } from "./director-scene.js";
import { createDefaultDirectorProject } from "./director-default.js";
import { serializePoseDocument } from "./pose-scene.js";
import { isSceneType, nodeTypes } from "./node-types.js";

const idSchema = z.string().min(1).max(120);
const groupSchema = z.object({
  id: idSchema.refine((id) => id.trim().length > 0),
  title: z.string().trim().min(1).max(60),
});
const mediaExpectationSchema = z.object({
  type: z.enum(["image", "video", "audio"]),
  assetId: z.string(),
  generationId: z.string(),
  status: z.enum(["", "pending", "running", "ready", "failed"]),
});
const positionSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});
const styleSchema = z.object({
  width: z.number().positive(),
  height: z.number().positive(),
});
const generationSchema = z.object({
  id: z.string().min(1),
  startedAt: z.string(),
  prompt: z.string(),
  tool: z.string().min(1),
  inputs: z.array(
    z.union([
      z.object({
        nodeId: idSchema,
        assetId: z.string().min(1),
        generationId: z.string().optional(),
      }),
      z.object({
        nodeId: idSchema,
        sceneRevision: z.number().int().positive(),
      }),
    ]),
  ),
  completedAt: z.string().optional(),
  failedAt: z.string().optional(),
  outputAssetId: z.string().optional(),
  error: z.string().optional(),
});
const nodeSchema = z.object({
  id: idSchema,
  type: z.enum(nodeTypes),
  position: positionSchema,
  data: z.object({
    title: z.string().max(500),
    group: groupSchema.optional(),
    assetId: z.string().min(1).optional(),
    sceneRevision: z.number().int().positive().optional(),
    directorOutput: z
      .object({
        sourceId: idSchema,
        sceneRevision: z.number().int().positive(),
        shotId: idSchema,
        pass: z.enum(["mask", "depth"]).optional(),
        frame: z.number().int().nonnegative().optional(),
      })
      .optional(),
    poseOutput: z
      .object({
        sourceId: idSchema,
        sceneRevision: z.number().int().positive(),
        mode: z.enum(["mannequin", "skeleton"]),
      })
      .optional(),
    generation: generationSchema.optional(),
    status: z.enum(["pending", "running", "ready", "failed"]).optional(),
  }),
  style: styleSchema.optional(),
});
const patchSchema = z
  .object({
    title: nodeSchema.shape.data.shape.title.optional(),
    group: groupSchema.nullable().optional(),
    assetId: z.string().min(1).nullable().optional(),
    type: nodeSchema.shape.type.optional(),
    position: positionSchema.partial().optional(),
    style: styleSchema.partial().optional(),
  })
  .strict();
const writeSchema = z.object({
  requestId: z.string().min(1).optional(),
  revision: z.number().int().nonnegative().optional(),
});
const restoreVersionSchema = writeSchema.required({ revision: true }).extend({
  historyId: z.number().int().positive(),
});
const edgeSchema = z.object({
  id: z.string().min(1).optional(),
  source: idSchema,
  target: idSchema,
});
const dependencyId = (source, target) =>
  "dependency:" + JSON.stringify([source, target]);
const fail = (code, message, status = 400) =>
  Object.assign(new Error(message), { code, status });
function initialScene(node) {
  if (node.type === "pose") return { version: 1, rotations: {} };
  return createDefaultDirectorProject(
    node.data.title.trim().slice(0, 120) || "导演台",
  );
}
function guarded(fn) {
  try {
    return fn();
  } catch (e) {
    if (e instanceof z.ZodError) throw fail("VALIDATION_ERROR", e.message);
    throw e;
  }
}
export function parseMediaExpectation(input) {
  return guarded(() => mediaExpectationSchema.parse(input));
}
function completeGeneration(node, assetId) {
  node.data.assetId = assetId;
  node.data.generation.outputAssetId = assetId;
  node.data.generation.completedAt = new Date().toISOString();
  node.data.status = "ready";
  delete node.data.directorOutput;
  delete node.data.poseOutput;
}
// Key order is insignificant; operation order and every supplied semantic field
// remain significant. The envelope deliberately excludes revision/requestId.
function requestFingerprint(operation) {
  const ordered = (value) => {
    if (Array.isArray(value)) return value.map(ordered);
    if (value !== null && typeof value === "object")
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, ordered(value[key])]),
      );
    return value;
  };
  return createHash("sha256")
    .update(JSON.stringify(ordered(operation)))
    .digest("hex");
}
function normalizeEdges(edges) {
  const byPair = new Map();
  for (const edge of edges) {
    const id = dependencyId(edge.source, edge.target);
    if (!byPair.has(id))
      byPair.set(id, { id, source: edge.source, target: edge.target });
  }
  return [...byPair.values()];
}
// Keep scene garbage collection independent of the size of past canvas snapshots.
// A same-batch delete and re-create has no intervening snapshot with a missing ID.
function historyMetadata(state, deleted = []) {
  return JSON.stringify({
    scenes: state.nodes
      .filter((node) => isSceneType(node.type))
      .map((node) => node.data.sceneRevision),
    deleted,
  });
}
// Computed flags never enter persisted snapshots or generation provenance.
function decorate(state) {
  const s = structuredClone(state);
  const nodes = new Map(s.nodes.map((node) => [node.id, node]));
  const incoming = new Map(s.nodes.map((node) => [node.id, []]));
  for (const edge of s.edges) incoming.get(edge.target)?.push(edge.source);
  const memo = new Map(),
    visiting = new Set();
  const isStale = (id) => {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return true;
    const node = nodes.get(id);
    if (!node) return true;
    visiting.add(id);
    const sources = incoming.get(id) || [];
    const generation = node.data.generation;
    let stale = false;
    if (generation) {
      const snapshots = new Map(
        generation.inputs.map((input) => [input.nodeId, input]),
      );
      stale =
        sources.length !== snapshots.size ||
        sources.some((source) => {
          const current = nodes.get(source),
            saved = snapshots.get(source);
          return (
            !current ||
            !saved ||
            current.data.assetId !== saved.assetId ||
            current.data.sceneRevision !== saved.sceneRevision ||
            current.data.generation?.id !== saved.generationId
          );
        });
      if (
        generation.outputAssetId &&
        generation.outputAssetId !== node.data.assetId
      )
        stale = true;
    }
    // Propagate changed upstream input even when this node predates provenance support.
    stale ||= sources.some((source) => isStale(source));
    visiting.delete(id);
    memo.set(id, stale);
    return stale;
  };
  for (const node of s.nodes) {
    delete node.data.stale;
    delete node.data.provenanceUnknown;
    if (node.data.generation || (incoming.get(node.id)?.length ?? 0) > 0) {
      node.data.stale = isStale(node.id);
      if (!node.data.generation) node.data.provenanceUnknown = true;
    }
  }
  return s;
}

export class Store {
  constructor(dir) {
    this.dir = path.resolve(dir);
    this.lastRecoveryAt = -Infinity;
    mkdirSync(path.join(this.dir, "assets"), { recursive: true });
    this.db = new Database(path.join(this.dir, "canvas.sqlite"));
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS director_scenes (
        revision INTEGER PRIMARY KEY AUTOINCREMENT,
        document TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS canvas_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        action TEXT NOT NULL,
        revision INTEGER NOT NULL,
        snapshot TEXT NOT NULL,
        metadata TEXT
      );
      CREATE TABLE IF NOT EXISTS canvas_history_cursor (id INTEGER PRIMARY KEY, history_id INTEGER NOT NULL);
    `);
    this.db.transaction(() => {
      if (
        !this.db
          .pragma("table_info(requests)")
          .some((column) => column.name === "fingerprint")
      )
        this.db.exec("ALTER TABLE requests ADD COLUMN fingerprint TEXT");
      if (
        !this.db
          .pragma("table_info(canvas_history)")
          .some((column) => column.name === "metadata")
      )
        this.db.exec("ALTER TABLE canvas_history ADD COLUMN metadata TEXT");
      // Older snapshots only record operation names, not the deleted node IDs.
      this.db.exec(`
        UPDATE canvas_history SET metadata = json_object('scenes', (
          SELECT json_group_array(node.value ->> '$.data.sceneRevision')
          FROM json_each(canvas_history.snapshot, '$.nodes') AS node
          WHERE node.value ->> '$.type' IN ('director', 'pose')
        )) WHERE metadata IS NULL
      `);
      this.pruneRequests();
      if (!this.db.prepare("SELECT value FROM state WHERE id=1").get())
        this.db.prepare("INSERT INTO state VALUES (1,?)").run(
          JSON.stringify({
            name: path.basename(this.dir),
            revision: 0,
            nodes: [],
            edges: [],
          }),
        );
      // Existing projects retain their current canvas as the first recoverable version.
      const s = this.raw();
      s.edges = normalizeEdges(s.edges);
      this.save(s);
      if (
        !this.db
          .prepare("SELECT history_id FROM canvas_history_cursor WHERE id=1")
          .get()
      ) {
        const row = this.db
          .prepare(
            "INSERT INTO canvas_history(created_at,action,revision,snapshot,metadata) VALUES (?,?,?,?,?)",
          )
          .run(
            new Date().toISOString(),
            "initial",
            s.revision,
            JSON.stringify(s),
            historyMetadata(s),
          );
        this.db
          .prepare("INSERT INTO canvas_history_cursor VALUES (1,?)")
          .run(Number(row.lastInsertRowid));
      }
    })();
  }
  raw() {
    return JSON.parse(
      this.db.prepare("SELECT value FROM state WHERE id=1").get().value,
    );
  }
  // Only replay reads, never an in-flight transaction or a failed commit.
  read(operation, fn) {
    try {
      return fn();
    } catch (error) {
      if (
        !["SQLITE_IOERR_READ", "SQLITE_IOERR_FSTAT"].includes(error.code) ||
        !this.db.open ||
        this.db.inTransaction
      )
        throw error;
      error.status = 503;
      if (Date.now() - this.lastRecoveryAt < 5000) throw error;
      this.lastRecoveryAt = Date.now();
      const previous = this.db;
      let replacement, result;
      try {
        // Do not run the constructor's schema creation/migrations on recovery.
        replacement = new Database(path.join(this.dir, "canvas.sqlite"), {
          fileMustExist: true,
        });
        const check = replacement.pragma("quick_check");
        if (check.length !== 1 || check[0].quick_check !== "ok")
          throw fail("SQLITE_CORRUPT", "数据库完整性检查失败", 503);
        const state = JSON.parse(
          replacement.prepare("SELECT value FROM state WHERE id=1").get()
            ?.value,
        );
        if (
          !Number.isSafeInteger(state.revision) ||
          !Array.isArray(state.nodes) ||
          !Array.isArray(state.edges)
        )
          throw fail("INVALID_CANVAS_STATE", "数据库缺少有效画布状态", 503);
        this.db = replacement;
        result = fn();
      } catch (recoveryError) {
        this.db = previous;
        replacement?.close();
        console.error(
          JSON.stringify({
            event: "database_recovery_failed",
            project: this.dir,
            operation,
            code: error.code,
            recoveryCode: recoveryError.code,
            error: recoveryError.message,
            at: new Date().toISOString(),
          }),
        );
        throw error;
      }
      // A cleanup failure must not discard the successfully verified connection.
      try {
        previous.close();
      } catch (closeError) {
        console.error(
          JSON.stringify({
            event: "database_old_connection_close_failed",
            project: this.dir,
            code: closeError.code,
            error: closeError.message,
          }),
        );
      }
      console.info(
        JSON.stringify({
          event: "database_recovered",
          project: this.dir,
          operation,
          code: error.code,
          at: new Date().toISOString(),
        }),
      );
      return result;
    }
  }
  get() {
    return this.read("state", () => decorate(this.raw()));
  }
  sceneNode(state, id, type) {
    const node = this.node(state, id);
    if (node.type !== type) {
      if (type === "pose")
        throw fail("NOT_POSE_NODE", "此节点不是姿态控制节点");
      throw fail("NOT_DIRECTOR_NODE", "此节点不是导演台");
    }
    return node;
  }
  checkSceneRevision(state, id, type, revision) {
    const node = this.sceneNode(state, id, type);
    if (!Number.isSafeInteger(revision) || revision < 1)
      throw fail("VALIDATION_ERROR", "需要有效的场景修订号");
    if (node.data.sceneRevision !== revision)
      throw fail("REVISION_CONFLICT", "场景已更新，请重新读取", 409);
    return node;
  }
  directorScene(id) {
    return this.scene(id, "director");
  }
  scene(id, type) {
    return this.read(type + "_scene", () =>
      this.db.transaction(() => {
        const { sceneRevision: revision } = this.sceneNode(
          this.raw(),
          id,
          type,
        ).data;
        const row = this.db
          .prepare("SELECT document FROM director_scenes WHERE revision=?")
          .get(revision);
        if (!row) throw fail("SCENE_UNAVAILABLE", "缺少已保存的场景", 503);
        return { revision, document: JSON.parse(row.document) };
      })(),
    );
  }
  insertScene(type, document) {
    const data =
      type === "pose"
        ? serializePoseDocument(document)
        : serializeDirectorDocument(document);
    return Number(
      this.db
        .prepare("INSERT INTO director_scenes(document) VALUES (?)")
        .run(data).lastInsertRowid,
    );
  }
  saveDirectorScene(id, body) {
    return this.saveScene(id, "director", body);
  }
  saveScene(id, type, body) {
    return this.db
      .transaction(() => {
        const state = this.raw();
        const node = this.checkSceneRevision(state, id, type, body?.revision);
        node.data.sceneRevision = this.insertScene(type, body.document);
        state.revision++;
        this.save(state);
        this.remember(state, type + ".save");
        return { revision: node.data.sceneRevision, document: body.document };
      })
      .immediate();
  }
  save(state) {
    this.db
      .prepare("UPDATE state SET value=? WHERE id=1")
      .run(JSON.stringify(state));
  }
  asset(id) {
    return this.read("asset", () => {
      const row = this.db
        .prepare("SELECT value FROM assets WHERE id=?")
        .get(id);
      return row && JSON.parse(row.value);
    });
  }
  assets() {
    return this.read("assets", () =>
      this.db
        .prepare("SELECT value FROM assets")
        .all()
        .map((row) => JSON.parse(row.value)),
    );
  }
  async import(file, name = path.basename(file)) {
    const { importMedia } = await import("./media.js");
    const asset = await importMedia(this.dir, file, name);
    return this.registerAsset(asset);
  }
  registerAsset(asset) {
    return this.db.transaction(() => {
      this.db
        .prepare("INSERT OR IGNORE INTO assets VALUES (?,?)")
        .run(asset.id, JSON.stringify(asset));
      const existing = JSON.parse(
        this.db.prepare("SELECT value FROM assets WHERE id=?").get(asset.id)
          .value,
      );
      if (existing.mime !== asset.mime)
        throw fail(
          "ASSET_METADATA_CONFLICT",
          "已有素材的类型与文件检测结果不一致: " + asset.id,
          409,
        );
      const merged = { ...existing };
      for (const key of [
        "width",
        "height",
        "duration",
        "sampleRate",
        "channels",
        "codec",
        "thumbnail",
        "thumbnailUrl",
      ])
        if (asset[key] !== undefined) merged[key] = asset[key];
      this.db
        .prepare("UPDATE assets SET value=? WHERE id=?")
        .run(JSON.stringify(merged), asset.id);
      return merged;
    })();
  }
  node(state, id) {
    const node = state.nodes.find((entry) => entry.id === id);
    if (!node) throw fail("NODE_NOT_FOUND", "节点不存在: " + id, 404);
    return node;
  }
  validate(state) {
    state.nodes = state.nodes.map((node) => nodeSchema.parse(node));
    const nodes = new Map();
    const assets = new Map(this.assets().map((asset) => [asset.id, asset]));
    for (const node of state.nodes) {
      if (nodes.has(node.id))
        throw fail("NODE_EXISTS", "节点 ID 已存在: " + node.id, 409);
      nodes.set(node.id, node);
      if (
        isSceneType(node.type) &&
        (node.data.assetId || node.data.generation || node.data.status)
      )
        throw fail(
          node.type === "pose" ? "INVALID_POSE_NODE" : "INVALID_DIRECTOR_NODE",
          "场景节点使用独立文档，媒体输出请放在单独的节点中",
        );
      if (node.data.assetId) {
        const asset = assets.get(node.data.assetId);
        if (!asset)
          throw fail(
            "ASSET_NOT_FOUND",
            "素材不存在: " + node.data.assetId,
            404,
          );
        if (!asset.mime.startsWith(node.type + "/"))
          throw fail(
            "ASSET_TYPE_MISMATCH",
            "节点类型与素材类型不匹配: " + node.id,
          );
      }
    }
    state.edges = normalizeEdges(
      state.edges.map((edge) => edgeSchema.parse(edge)),
    );
    const incoming = new Map(state.nodes.map((node) => [node.id, 0]));
    const outgoing = new Map(state.nodes.map((node) => [node.id, []]));
    for (const edge of state.edges) {
      if (!nodes.has(edge.source) || !nodes.has(edge.target))
        throw fail("EDGE_ENDPOINT_NOT_FOUND", "连线端点不存在");
      if (edge.source === edge.target)
        throw fail("SELF_DEPENDENCY", "节点不能依赖自身");
      incoming.set(edge.target, incoming.get(edge.target) + 1);
      outgoing.get(edge.source).push(edge.target);
    }
    const queue = [...incoming.keys()].filter((id) => incoming.get(id) === 0);
    for (let i = 0; i < queue.length; i++) {
      for (const target of outgoing.get(queue[i])) {
        incoming.set(target, incoming.get(target) - 1);
        if (incoming.get(target) === 0) queue.push(target);
      }
    }
    if (queue.length !== nodes.size)
      throw fail("DEPENDENCY_CYCLE", "生成依赖不能形成循环");
  }
  inputSnapshots(state, id) {
    const evaluated = new Map(
      decorate(state).nodes.map((node) => [node.id, node]),
    );
    return normalizeEdges(state.edges)
      .filter((edge) => edge.target === id)
      .map((edge) => {
        const node = this.node(state, edge.source);
        if (!isSceneType(node.type) && !node.data.assetId)
          throw fail("INPUT_NOT_READY", "输入节点尚无素材: " + node.id, 409);
        if (
          ["running", "failed"].includes(node.data.status) ||
          evaluated.get(node.id)?.data.stale
        )
          throw fail(
            "INPUT_NOT_READY",
            "输入节点正在生成、生成失败或结果已过期: " + node.id,
            409,
          );
        if (isSceneType(node.type))
          return { nodeId: node.id, sceneRevision: node.data.sceneRevision };
        return {
          nodeId: node.id,
          assetId: node.data.assetId,
          ...(node.data.generation?.id
            ? { generationId: node.data.generation.id }
            : {}),
        };
      });
  }
  remember(state, action, deleted) {
    const cursor = this.db
      .prepare("SELECT history_id FROM canvas_history_cursor WHERE id=1")
      .get().history_id;
    this.db.prepare("DELETE FROM canvas_history WHERE id>?").run(cursor);
    const row = this.db
      .prepare(
        "INSERT INTO canvas_history(created_at,action,revision,snapshot,metadata) VALUES (?,?,?,?,?)",
      )
      .run(
        new Date().toISOString(),
        action,
        state.revision,
        JSON.stringify(state),
        historyMetadata(state, deleted),
      );
    this.db
      .prepare("UPDATE canvas_history_cursor SET history_id=? WHERE id=1")
      .run(Number(row.lastInsertRowid));
    this.db
      .prepare(
        "DELETE FROM canvas_history WHERE id NOT IN (SELECT id FROM canvas_history ORDER BY id DESC LIMIT 100)",
      )
      .run();
    // Only history snapshots can restore an older scene. Immutable versions keep
    // full documents out of the lightweight canvas state and operation responses.
    this.db
      .prepare(
        `DELETE FROM director_scenes WHERE revision NOT IN (
          SELECT ref.value FROM canvas_history, json_each(metadata, '$.scenes') AS ref
        )`,
      )
      .run();
  }
  pruneRequests() {
    // The latest 500 successful writes form the bounded idempotency window.
    this.db
      .prepare(
        "DELETE FROM requests WHERE rowid NOT IN (SELECT rowid FROM requests ORDER BY rowid DESC LIMIT 500)",
      )
      .run();
  }
  write(input, operation, mutate) {
    return guarded(() =>
      this.db.transaction(() => {
        const body = writeSchema.parse(input);
        const fingerprint = body.requestId
          ? requestFingerprint(operation)
          : undefined;
        if (body.requestId) {
          const old = this.db
            .prepare("SELECT value,fingerprint FROM requests WHERE id=?")
            .get(body.requestId);
          if (old) {
            if (!old.fingerprint)
              throw fail(
                "REQUEST_ID_CONFLICT",
                "旧版请求缺少操作指纹，无法安全重放；请重新读取画布确认结果后使用新的 requestId",
                409,
              );
            if (old.fingerprint !== fingerprint)
              throw fail(
                "REQUEST_ID_CONFLICT",
                "requestId 已用于不同的操作内容，请使用新的 requestId",
                409,
              );
            return JSON.parse(old.value);
          }
        }
        const state = this.raw();
        if (body.revision !== undefined && body.revision !== state.revision)
          throw fail("REVISION_CONFLICT", "画布已更新，请重新读取后重试", 409);
        const history = {};
        const next = mutate(state, history);
        this.validate(next);
        next.revision = state.revision + 1;
        this.save(next);
        if (history.action)
          this.remember(next, history.action, history.deleted);
        const result = decorate(next);
        if (body.requestId) {
          this.db
            .prepare(
              "INSERT INTO requests(id,value,fingerprint) VALUES (?,?,?)",
            )
            .run(body.requestId, JSON.stringify(result), fingerprint);
          this.pruneRequests();
        }
        return result;
      })(),
    );
  }
  apply(input, operation) {
    return this.write(
      input,
      operation ?? { action: "apply", operations: input?.operations },
      (state, history) => {
        const operations = z
          .array(z.record(z.string(), z.unknown()))
          .max(1000)
          .parse(input.operations);
        for (const operation of operations) {
          const o = operation;
          if (o.op === "node.create" || o.op === "node.put") {
            const node = nodeSchema.parse(o.node);
            const index = state.nodes.findIndex(
              (entry) => entry.id === node.id,
            );
            if (o.op === "node.create" && index >= 0)
              throw fail("NODE_EXISTS", "节点 ID 已存在: " + node.id, 409);
            delete node.data.sceneRevision; // Scene references belong to the store.
            if (isSceneType(node.type)) {
              const previous = state.nodes[index];
              if (previous?.type === node.type && o.document !== undefined)
                throw fail(
                  "INVALID_ARGUMENT",
                  "已有场景请使用带修订号的保存接口",
                );
              node.data.sceneRevision =
                previous?.type === node.type
                  ? previous.data.sceneRevision
                  : this.insertScene(
                      node.type,
                      o.document === undefined
                        ? initialScene(node)
                        : o.document,
                    );
            } else if (o.document !== undefined)
              throw fail(
                "NOT_DIRECTOR_NODE",
                "仅导演台和姿态控制节点支持场景文档",
              );
            if (index >= 0) state.nodes[index] = node;
            else state.nodes.push(node);
          } else if (o.op === "node.patch") {
            const node = this.node(state, o.id),
              patch = patchSchema.parse(o.patch);
            if (patch.title !== undefined) node.data.title = patch.title;
            if (patch.group === null) delete node.data.group;
            else if (patch.group !== undefined) node.data.group = patch.group;
            if (
              patch.assetId !== undefined &&
              node.data.assetId !== patch.assetId
            )
              delete node.data.poseOutput;
            if (patch.assetId === null) delete node.data.assetId;
            else if (patch.assetId !== undefined)
              node.data.assetId = patch.assetId;
            if (patch.type !== undefined && node.type !== patch.type) {
              node.type = patch.type;
              if (isSceneType(node.type))
                node.data.sceneRevision = this.insertScene(
                  node.type,
                  initialScene(node),
                );
              else delete node.data.sceneRevision;
            }
            if (patch.position)
              node.position = { ...node.position, ...patch.position };
            if (patch.style)
              node.style = {
                width: 300,
                height: 260,
                ...node.style,
                ...patch.style,
              };
          } else if (o.op === "node.attach-media") {
            const node = this.node(state, o.id);
            const expected = parseMediaExpectation(o.expected);
            const assetId = z.string().min(1).parse(o.assetId);
            if (
              node.type !== expected.type ||
              (node.data.assetId ?? "") !== expected.assetId ||
              (node.data.generation?.id ?? "") !== expected.generationId ||
              (node.data.status ?? "") !== expected.status
            )
              throw fail(
                "MEDIA_CONFLICT",
                "节点素材或生成任务已变更，请重新选择文件",
                409,
              );
            if (node.data.status === "running") {
              if (!node.data.generation)
                throw fail(
                  "GENERATION_CONFLICT",
                  "找不到正在运行的生成任务",
                  409,
                );
              completeGeneration(node, assetId);
            } else {
              // Identical content can retain its provenance. Replacing content or
              // resolving a placeholder does not inherit an older generation.
              if (
                node.data.assetId !== assetId ||
                ["failed", "pending"].includes(node.data.status)
              ) {
                delete node.data.generation;
                delete node.data.directorOutput;
                delete node.data.poseOutput;
              }
              node.data.assetId = assetId;
              node.data.status = "ready";
            }
          } else if (o.op === "director.check" || o.op === "pose.check") {
            this.checkSceneRevision(
              state,
              o.id,
              o.op === "pose.check" ? "pose" : "director",
              o.revision,
            );
          } else if (o.op === "node.inputs") {
            this.node(state, o.id);
            const inputs = z.array(idSchema).parse(o.inputs);
            state.edges = state.edges.filter((edge) => edge.target !== o.id);
            for (const source of new Set(inputs))
              state.edges.push({
                id: dependencyId(source, o.id),
                source,
                target: o.id,
              });
          } else if (o.op === "node.move") {
            this.node(state, o.id).position = positionSchema.parse(o.position);
          } else if (o.op === "node.delete") {
            if (state.nodes.some((node) => node.id === o.id))
              (history.deleted ??= []).push(o.id);
            state.nodes = state.nodes.filter((node) => node.id !== o.id);
            state.edges = state.edges.filter(
              (edge) => edge.source !== o.id && edge.target !== o.id,
            );
          } else if (o.op === "edge.put") {
            const edge = edgeSchema.parse(o.edge);
            state.edges.push({
              ...edge,
              id: dependencyId(edge.source, edge.target),
            });
          } else if (o.op === "edge.delete") {
            state.edges = state.edges.filter((edge) => edge.id !== o.id);
          } else if (
            o.op === "generation.start" ||
            o.op === "generation.record"
          ) {
            const node = this.node(state, o.id);
            if (o.op === "generation.start" && node.data.status === "running")
              throw fail(
                "GENERATION_ALREADY_RUNNING",
                "节点已有进行中的生成任务，请先完成或标记失败",
                409,
              );
            if (o.op === "generation.record" && !node.data.assetId)
              throw fail("OUTPUT_NOT_READY", "节点尚无生成结果", 409);
            const now = new Date().toISOString();
            node.data.generation = generationSchema.parse({
              id: randomUUID(),
              startedAt: now,
              prompt: z.string().parse(o.prompt),
              tool: z.string().min(1).parse(o.tool),
              inputs: this.inputSnapshots(state, o.id),
              ...(o.op === "generation.record"
                ? { completedAt: now, outputAssetId: node.data.assetId }
                : {}),
            });
            node.data.status =
              o.op === "generation.start" ? "running" : "ready";
          } else if (
            o.op === "generation.complete" ||
            o.op === "generation.fail"
          ) {
            const node = this.node(state, o.id);
            if (o.generationId !== undefined) {
              const generationId = z.string().min(1).parse(o.generationId);
              if (
                node.data.status !== "running" ||
                node.data.generation?.id !== generationId
              )
                throw fail(
                  "GENERATION_CONFLICT",
                  "生成任务已变更，不能写入过期任务的结果",
                  409,
                );
            }
            if (!node.data.generation || node.data.status !== "running")
              throw fail(
                "GENERATION_NOT_RUNNING",
                "节点没有进行中的生成任务",
                409,
              );
            if (o.op === "generation.complete") {
              completeGeneration(node, z.string().min(1).parse(o.assetId));
            } else {
              node.data.generation.error = z.string().min(1).parse(o.error);
              node.data.generation.failedAt = new Date().toISOString();
              node.data.status = "failed";
            }
          } else throw fail("UNKNOWN_OPERATION", "未知操作: " + o.op);
        }
        history.action = operations.map((o) => o.op).join(", ") || "apply";
        return state;
      },
    );
  }
  // Only the retained undo branch belongs to this node. Group adjacent snapshots
  // so a move or rename does not change the date of an asset replacement.
  versionEntries(node) {
    if (isSceneType(node.type))
      throw fail("NOT_MEDIA_NODE", "仅媒体节点有素材版本");
    const rows = this.db.prepare(`
      SELECT id, created_at, action, metadata, snapshot FROM canvas_history
      WHERE id <= (SELECT history_id FROM canvas_history_cursor WHERE id=1)
      ORDER BY id DESC LIMIT 100
    `);
    const versions = new Map();
    let span, restoredFrom;
    for (const row of rows.iterate()) {
      // A full canvas restore continues the identity of the restored snapshot.
      if (restoredFrom) {
        if (row.id > restoredFrom) continue;
        if (row.id !== restoredFrom) break;
        restoredFrom = undefined;
      }
      const previous = JSON.parse(row.snapshot).nodes.find(
        (n) => n.id === node.id,
      );
      if (previous?.type !== node.type) break;
      const { data } = previous;
      if (data.assetId !== span?.data.assetId) {
        span = undefined;
        if (data.assetId && !versions.has(data.assetId)) {
          span = { data, current: data.assetId === node.data.assetId };
          versions.set(data.assetId, span);
        }
      }
      if (span) {
        span.historyId = row.id;
        span.createdAt = row.created_at;
        // Starting or failing a new task leaves the preceding file visible.
        // Recover that file's actual completion, never the unfinished task.
        if (["running", "failed", "pending"].includes(span.data.status))
          span.data = data;
      }
      const { deleted } = JSON.parse(row.metadata);
      if (
        deleted
          ? deleted.includes(node.id)
          : row.action.includes("node.delete") &&
            /node\.(create|put)/.test(row.action)
      )
        break;
      if (row.action.startsWith("restore:"))
        restoredFrom = Number(row.action.slice(8));
    }
    return [...versions.values()];
  }
  assetVersions(id) {
    return this.read("asset_versions", () =>
      this.db.transaction(() => {
        const state = this.raw();
        const versions = this.versionEntries(this.node(state, id))
          .map(({ data, ...entry }) => ({
            ...entry,
            asset: this.asset(data.assetId),
          }))
          .filter((entry) => entry.asset);
        return { nodeId: id, revision: state.revision, versions };
      })(),
    );
  }
  restoreAssetVersion(id, input) {
    const body = guarded(() => restoreVersionSchema.parse(input));
    const operation = {
      action: "media.restore",
      id,
      historyId: body.historyId,
    };
    return this.write(body, operation, (state, history) => {
      const node = this.node(state, id);
      if (node.data.status === "running")
        throw fail("GENERATION_ALREADY_RUNNING", "生成中不能切换素材版本", 409);
      const entry = this.versionEntries(node).find(
        (item) => item.historyId === body.historyId,
      );
      if (!entry)
        throw fail("VERSION_NOT_FOUND", "该节点的素材版本不存在或已过期", 404);
      if (entry.current)
        throw fail("MEDIA_ALREADY_CURRENT", "已在使用这个素材版本", 409);
      const { assetId, generation, status } = entry.data;
      node.data.assetId = assetId;
      node.data.status = "ready";
      delete node.data.generation;
      delete node.data.directorOutput;
      delete node.data.poseOutput;
      if (
        generation?.outputAssetId === assetId &&
        !["failed", "running", "pending"].includes(status)
      ) {
        node.data.generation = generation;
        for (const key of ["directorOutput", "poseOutput"]) {
          const output = entry.data[key];
          if (
            output &&
            generation.inputs.some(
              (input) =>
                input.nodeId === output.sourceId &&
                input.sceneRevision === output.sceneRevision,
            )
          )
            node.data[key] = output;
        }
      }
      history.action = "media.restore";
      return state;
    });
  }
  history({ limit = 20, offset = 0 } = {}) {
    return this.read("history", () =>
      guarded(() => {
        const paging = z
          .object({
            limit: z.coerce.number().int().min(1).max(100),
            offset: z.coerce.number().int().nonnegative(),
          })
          .parse({ limit, offset });
        const cursor = this.db
          .prepare("SELECT history_id FROM canvas_history_cursor WHERE id=1")
          .get().history_id;
        const total = this.db
          .prepare("SELECT COUNT(*) AS count FROM canvas_history")
          .get().count;
        const entries = this.db
          .prepare(
            "SELECT * FROM canvas_history ORDER BY id DESC LIMIT ? OFFSET ?",
          )
          .all(paging.limit, paging.offset)
          .map((row) => {
            const s = JSON.parse(row.snapshot);
            return {
              id: row.id,
              createdAt: row.created_at,
              action: row.action,
              revision: row.revision,
              nodeCount: s.nodes.length,
              edgeCount: s.edges.length,
              current: row.id === cursor,
            };
          });
        return {
          entries,
          cursor,
          total,
          ...paging,
          canUndo: !!this.db
            .prepare("SELECT id FROM canvas_history WHERE id<? LIMIT 1")
            .get(cursor),
          canRedo: !!this.db
            .prepare("SELECT id FROM canvas_history WHERE id>? LIMIT 1")
            .get(cursor),
        };
      }),
    );
  }
  travel(direction, input = {}) {
    return this.write(input, { action: direction }, (state) => {
      const cursor = this.db
        .prepare("SELECT history_id FROM canvas_history_cursor WHERE id=1")
        .get().history_id;
      const row =
        direction === "undo"
          ? this.db
              .prepare(
                "SELECT id,snapshot FROM canvas_history WHERE id<? ORDER BY id DESC LIMIT 1",
              )
              .get(cursor)
          : this.db
              .prepare(
                "SELECT id,snapshot FROM canvas_history WHERE id>? ORDER BY id ASC LIMIT 1",
              )
              .get(cursor);
      if (!row)
        throw fail(
          direction === "undo" ? "NOTHING_TO_UNDO" : "NOTHING_TO_REDO",
          direction === "undo" ? "没有可撤销的操作" : "没有可重做的操作",
          409,
        );
      this.db
        .prepare("UPDATE canvas_history_cursor SET history_id=? WHERE id=1")
        .run(row.id);
      return { ...JSON.parse(row.snapshot), revision: state.revision };
    });
  }
  undo(input = {}) {
    return this.travel("undo", input);
  }
  redo(input = {}) {
    return this.travel("redo", input);
  }
  restore(historyId, input = {}) {
    const id = guarded(() =>
      z.coerce.number().int().positive().parse(historyId),
    );
    return this.write(
      input,
      { action: "restore", historyId: id },
      (state, history) => {
        const row = this.db
          .prepare("SELECT snapshot FROM canvas_history WHERE id=?")
          .get(id);
        if (!row) throw fail("HISTORY_NOT_FOUND", "历史版本不存在: " + id, 404);
        const restored = {
          ...JSON.parse(row.snapshot),
          revision: state.revision,
        };
        history.action = "restore:" + id;
        return restored;
      },
    );
  }
  close() {
    this.db.close();
  }
}
