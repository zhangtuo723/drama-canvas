import test from "node:test";
import assert from "node:assert/strict";
import { createCanvasSync } from "../web/sync-client.js";

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
function fixture(t, refresh) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const statuses = [],
    errors = [],
    streams = [],
    views = [];
  let closed = 0,
    recovered = 0;
  const openEvents = () => {
    const listeners = new Map();
    const stream = {
      listeners,
      close() {
        closed++;
      },
      addEventListener(name, fn) {
        listeners.set(name, fn);
      },
    };
    streams.push(stream);
    return stream;
  };
  const sync = createCanvasSync({
    openEvents,
    refresh,
    onStatus: (value) => statuses.push(value),
    onReadError: (error) => errors.push(error),
    onRecovered: () => recovered++,
    onClosed: () => statuses.push("工程已关闭"),
    onView: (event) => views.push(event),
  });
  t.after(() => sync.close());
  return {
    sync,
    get events() {
      return streams.at(-1);
    },
    streams,
    views,
    statuses,
    errors,
    get closed() {
      return closed;
    },
    get recovered() {
      return recovered;
    },
  };
}

test("SSE open during a pending snapshot catches writes from before the handshake", async (t) => {
  let resolve,
    revision = 41,
    displayed;
  const f = fixture(t, async () => {
    const snapshot = revision;
    await new Promise((r) => {
      resolve = r;
    });
    displayed = snapshot;
    return true;
  });
  revision++;
  f.events.onopen();
  assert.equal(f.statuses.at(-1), "同步中");
  assert.equal(f.statuses.includes("已同步"), false);
  resolve(true);
  await flush();
  assert.equal(displayed, 41);
  assert.equal(f.statuses.includes("已同步"), false);
  resolve(true);
  await flush();
  assert.equal(displayed, 42);
  assert.equal(f.statuses.at(-1), "已同步");
});

test("read failures back off, recover without another SSE message, and stop retrying after success", async (t) => {
  let calls = 0;
  const f = fixture(t, async () => {
    if (++calls < 4)
      throw Object.assign(new Error("disk I/O error"), {
        code: "SQLITE_IOERR_READ",
      });
    return true;
  });
  f.events.onopen();
  await flush();
  assert.equal(f.statuses.at(-1), "读取失败，正在重试");
  const before = calls;
  t.mock.timers.tick(999);
  await flush();
  assert.equal(calls, before);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(calls, before + 1);
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(calls, before + 2);
  t.mock.timers.tick(4000);
  await flush();
  assert.equal(f.statuses.at(-1), "已同步");
  const after = calls;
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(calls, after);
  assert.ok(f.errors.length);
  assert.ok(f.recovered);
});

test("successful reads during a disconnected stream are not labelled synchronized", async (t) => {
  const f = fixture(t, async () => true);
  f.events.onopen();
  await flush();
  f.events.onerror();
  await flush();
  assert.equal(f.statuses.at(-1), "正在重连");
});

test("closed projects are probed with backoff without reconnecting SSE or reopening them", async (t) => {
  let calls = 0;
  const f = fixture(t, async () => {
    calls++;
    throw Object.assign(new Error("closed"), { code: "PROJECT_NOT_OPEN" });
  });
  await flush();
  assert.equal(f.statuses.at(-1), "工程已关闭");
  assert.equal(f.closed, 1);
  t.mock.timers.tick(4999);
  await flush();
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(calls, 2);
  t.mock.timers.tick(10000);
  await flush();
  f.events.onopen();
  f.events.onmessage();
  assert.equal(calls, 3);
  assert.equal(f.streams.length, 1);
  assert.equal(f.statuses.at(-1), "工程已关闭");
});

test("reopened projects recreate SSE, clear the error and receive view commands without reloading", async (t) => {
  let open = true,
    calls = 0;
  const f = fixture(t, async () => {
    calls++;
    if (!open)
      throw Object.assign(new Error("closed"), { code: "PROJECT_NOT_OPEN" });
    return true;
  });
  f.events.onopen();
  await flush();
  const old = f.events,
    recovered = f.recovered;
  open = false;
  old.listeners.get("project-closed")();
  assert.equal(f.statuses.at(-1), "工程已关闭");
  open = true;
  t.mock.timers.tick(5000);
  await flush();
  assert.equal(f.streams.length, 2);
  assert.ok(f.recovered > recovered);
  f.events.onopen();
  await flush();
  assert.equal(f.statuses.at(-1), "已同步");
  const view = { data: '{"action":"fit"}' };
  old.onopen();
  old.onerror();
  old.listeners.get("project-closed")();
  old.listeners.get("view")(view);
  assert.equal(f.statuses.at(-1), "已同步");
  assert.equal(f.views.length, 0);
  f.events.listeners.get("view")(view);
  assert.deepEqual(f.views, [view]);
  const before = calls;
  f.events.onmessage();
  await flush();
  assert.equal(calls, before + 1);
});

test("a late snapshot from before project close cannot mark the closed page synchronized", async (t) => {
  let resolve;
  const f = fixture(
    t,
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  f.events.onopen();
  f.events.listeners.get("project-closed")();
  resolve(true);
  await flush();
  assert.equal(f.statuses.at(-1), "工程已关闭");
  assert.equal(f.recovered, 0);
  f.sync.close();
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(f.streams.length, 1);
});

test("unmount cancels retries and ignores a late read response", async (t) => {
  let resolve;
  const f = fixture(
    t,
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  f.events.onopen();
  f.sync.close();
  const statuses = [...f.statuses];
  resolve(true);
  await flush();
  t.mock.timers.tick(60000);
  await flush();
  assert.deepEqual(f.statuses, statuses);
  assert.equal(f.recovered, 0);
});

test("retry delay is capped and closing cancels a scheduled retry", async (t) => {
  let calls = 0;
  const f = fixture(t, async () => {
    calls++;
    throw new Error("offline");
  });
  await flush();
  for (const delay of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
    const before = calls;
    t.mock.timers.tick(delay - 1);
    await flush();
    assert.equal(calls, before);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(calls, before + 1);
  }
  f.sync.close();
  const before = calls;
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(calls, before);
});

test("bursts of SSE changes coalesce without concurrent snapshot reads", async (t) => {
  let calls = 0,
    resolve;
  const f = fixture(t, () => {
    calls++;
    return new Promise((r) => {
      resolve = r;
    });
  });
  f.events.onopen();
  for (let i = 0; i < 10; i++) f.events.onmessage();
  assert.equal(calls, 1);
  resolve(true);
  await flush();
  assert.equal(calls, 2);
  resolve(true);
  await flush();
  assert.equal(calls, 2);
  assert.equal(f.statuses.at(-1), "已同步");
});
