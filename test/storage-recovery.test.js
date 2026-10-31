import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../src/store.js";

function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "canvas-recovery-"));
  const store = new Store(path.join(dir, "project"));
  store.apply({
    requestId: "initial",
    operations: [
      {
        op: "node.create",
        node: {
          id: "kept",
          type: "image",
          position: { x: 5, y: 9 },
          data: { title: "preserve me" },
        },
      },
    ],
  });
  t.mock.method(console, "info", () => {});
  t.mock.method(console, "error", () => {});
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, store };
}
const ioError = (code = "SQLITE_IOERR_READ") =>
  Object.assign(new Error("disk I/O error"), { code });

for (const code of ["SQLITE_IOERR_READ", "SQLITE_IOERR_FSTAT"])
  for (const method of ["get", "assets", "history"])
    test(`${method} recovers ${code} without changing state, history or requests`, (t) => {
      const { store } = fixture(t);
      const state = store.get(),
        history = store.history(),
        assets = store.assets();
      const requests = store.db.prepare("SELECT * FROM requests").all();
      const old = store.db;
      t.mock.method(old, "prepare", () => {
        throw ioError(code);
      });
      const expected = { get: state, history, assets };
      assert.deepEqual(store[method](), expected[method]);
      assert.notEqual(store.db, old);
      assert.equal(old.open, false);
      assert.deepEqual(store.get(), state);
      assert.deepEqual(store.history(), history);
      assert.deepEqual(
        store.db.prepare("SELECT * FROM requests").all(),
        requests,
      );
    });

test("missing database recovery never recreates a directory or blank canvas and is throttled", (t) => {
  const { dir, store } = fixture(t);
  const old = store.db;
  store.dir = path.join(dir, "missing");
  t.mock.method(old, "prepare", () => {
    throw ioError();
  });
  for (let i = 0; i < 2; i++)
    assert.throws(
      () => store.get(),
      (e) => e.code === "SQLITE_IOERR_READ" && e.status === 503,
    );
  assert.equal(existsSync(store.dir), false);
  assert.equal(store.db, old);
  assert.equal(old.open, true);
  assert.equal(console.error.mock.calls.length, 1);
});

for (const content of ["", "not a sqlite database"])
  test(`recovery refuses an ${content ? "invalid" : "empty"} replacement without modifying it`, (t) => {
    const { dir, store } = fixture(t);
    const old = store.db;
    store.dir = path.join(dir, "replacement");
    mkdirSync(store.dir);
    const file = path.join(store.dir, "canvas.sqlite");
    writeFileSync(file, content);
    t.mock.method(old, "prepare", () => {
      throw ioError();
    });
    assert.throws(
      () => store.get(),
      (e) => e.code === "SQLITE_IOERR_READ",
    );
    assert.equal(store.db, old);
    assert.equal(old.open, true);
    assert.equal(readFileSync(file, "utf8"), content);
  });

test("read failure inside a write transaction rolls back without reconnecting or replaying", (t) => {
  const { store } = fixture(t);
  const old = store.db,
    state = store.get(),
    history = store.history();
  const prepare = old.prepare;
  const injected = t.mock.method(old, "prepare", function (sql) {
    if (sql === "SELECT value FROM assets") throw ioError();
    return prepare.call(this, sql);
  });
  assert.throws(
    () =>
      store.apply({
        requestId: "failed",
        operations: [
          { op: "node.patch", id: "kept", patch: { title: "must roll back" } },
        ],
      }),
    (e) => e.code === "SQLITE_IOERR_READ",
  );
  assert.equal(store.db, old);
  injected.mock.restore();
  assert.deepEqual(store.get(), state);
  assert.deepEqual(store.history(), history);
  assert.equal(
    old.prepare("SELECT COUNT(*) AS n FROM requests WHERE id='failed'").get().n,
    0,
  );
});

test("busy and corrupt database errors do not trigger connection replacement", (t) => {
  const { store } = fixture(t);
  const old = store.db;
  for (const code of ["SQLITE_BUSY", "SQLITE_CORRUPT", "SQLITE_IOERR_WRITE"]) {
    const injected = t.mock.method(old, "prepare", () => {
      throw ioError(code);
    });
    assert.throws(
      () => store.get(),
      (e) => e.code === code,
    );
    assert.equal(store.db, old);
    injected.mock.restore();
  }
});
