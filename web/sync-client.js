// The SSE transport being open does not mean the database could be read.
// Coalesce notifications and retry reads only; writes have separate semantics.
export function createCanvasSync({
  events,
  refresh,
  onStatus,
  onReadError,
  onRecovered,
  onClosed,
}) {
  let stopped = false,
    connected = false,
    reading = false,
    queued = false;
  let retry,
    failures = 0;
  const clearRetry = () => {
    clearTimeout(retry);
    retry = undefined;
  };
  const close = () => {
    stopped = true;
    clearRetry();
    events.close();
  };
  const projectClosed = () => {
    if (stopped) return;
    close();
    onClosed();
  };
  const read = async () => {
    if (stopped) return;
    if (reading) {
      queued = true;
      return;
    }
    clearRetry();
    reading = true;
    try {
      const applied = await refresh();
      if (stopped) return;
      if (applied === false) {
        // Another refresh superseded this response; wait for a fresh snapshot.
        retry = setTimeout(read, 1000);
        return;
      }
      failures = 0;
      onStatus(connected ? "已同步" : "正在重连");
      onRecovered();
    } catch (error) {
      if (stopped) return;
      if (["PROJECT_NOT_OPEN", "PROJECT_CLOSED"].includes(error.code)) {
        projectClosed();
        return;
      }
      onStatus("读取失败，正在重试");
      onReadError(error);
      retry = setTimeout(
        read,
        Math.min(30000, 1000 * 2 ** Math.min(failures++, 5)),
      );
    } finally {
      reading = false;
      if (queued && !stopped) {
        queued = false;
        void read();
      }
    }
  };
  events.onmessage = read;
  events.onopen = () => {
    if (stopped) return;
    connected = true;
    onStatus("同步中");
    if (!reading) void read();
  };
  events.onerror = () => {
    if (stopped) return;
    connected = false;
    onStatus("正在重连");
    if (!reading) void read();
  };
  events.addEventListener("project-closed", projectClosed);
  void read();
  return { close, read };
}
