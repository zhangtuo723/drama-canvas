// The SSE transport being open does not mean the database could be read.
// Coalesce notifications and retry reads only; writes have separate semantics.
export function createCanvasSync({
  openEvents,
  refresh,
  onStatus,
  onReadError,
  onRecovered,
  onClosed,
  onView,
}) {
  let stopped = false,
    unavailable = false,
    connected = false,
    reading = false,
    openedDuringRead = false,
    queued = false;
  let retry,
    failures = 0,
    epoch = 0,
    events;
  const clearRetry = () => {
    clearTimeout(retry);
    retry = undefined;
  };
  const close = () => {
    if (stopped) return;
    stopped = true;
    epoch++;
    clearRetry();
    events?.close();
    events = undefined;
  };
  const retryRead = (minimum = 1000) => {
    clearRetry();
    retry = setTimeout(
      read,
      Math.min(30000, minimum * 2 ** Math.min(failures++, 5)),
    );
  };
  const projectClosed = () => {
    if (stopped) return;
    if (!unavailable) {
      unavailable = true;
      connected = false;
      queued = false;
      epoch++;
      events?.close();
      events = undefined;
      failures = 0;
      onStatus("工程已关闭");
      onClosed();
    }
    // Probe only the same project's read endpoint. Never open it through a POST.
    retryRead(5000);
  };
  const connect = () => {
    const stream = openEvents();
    events = stream;
    const current = () => !stopped && events === stream;
    stream.onmessage = () => {
      if (current()) void read();
    };
    stream.onopen = () => {
      if (!current()) return;
      connected = true;
      onStatus("同步中");
      // A write between taking the snapshot and subscribing is not in the SSE
      // stream. Only a read started after the handshake can close that gap.
      if (reading) openedDuringRead = true;
      else void read();
    };
    stream.onerror = () => {
      if (!current()) return;
      connected = false;
      onStatus("正在重连");
      if (!reading) void read();
    };
    stream.addEventListener("project-closed", () => {
      if (current()) projectClosed();
    });
    stream.addEventListener("view", (event) => {
      if (current()) onView?.(event);
    });
  };
  const read = async () => {
    if (stopped) return;
    if (reading) {
      queued = true;
      return;
    }
    clearRetry();
    reading = true;
    openedDuringRead = false;
    const ticket = epoch;
    try {
      const applied = await refresh();
      if (stopped || ticket !== epoch) return;
      if (applied === false) {
        // Another refresh superseded this response; wait for a fresh snapshot.
        retry = setTimeout(read, 1000);
        return;
      }
      failures = 0;
      unavailable = false;
      if (!events) connect();
      if (openedDuringRead || queued) {
        queued = true;
        return;
      }
      onStatus(connected ? "已同步" : "正在重连");
      onRecovered();
    } catch (error) {
      if (stopped || ticket !== epoch) return;
      if (["PROJECT_NOT_OPEN", "PROJECT_CLOSED"].includes(error.code)) {
        projectClosed();
        return;
      }
      onStatus("读取失败，正在重试");
      onReadError(error);
      retryRead(unavailable ? 5000 : 1000);
    } finally {
      reading = false;
      if (queued && !stopped && !unavailable) {
        queued = false;
        void read();
      }
    }
  };
  connect();
  void read();
  return { close, read };
}
