import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, RefreshCw, Settings } from "lucide-react";
import { CanvasBrand } from "./canvas-brand.jsx";
import { requestJson } from "./canvas-client.js";
import { nodeLabels } from "./node-menu.jsx";
import "./settings-page.css";

const fromProject = new URLSearchParams(window.location.search).get("from");
const projectPath = (id) => "/p/" + encodeURIComponent(id) + "/";
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const startTime = (task) => Date.parse(task.startedAt) || 0;

function TaskRow({ project, task }) {
  const media = [nodeLabels[task.type], task.tool].filter(Boolean).join(" · ");
  return (
    <li className="settings-task">
      <div className="settings-task-info">
        <strong>{task.title || task.nodeId}</strong>
        <div className="settings-task-meta">
          <span>{project.name}</span>
          {media && <span>{media}</span>}
        </div>
      </div>
      {Number.isFinite(Date.parse(task.startedAt)) && (
        <time className="settings-task-time" dateTime={task.startedAt}>
          {dateFormat.format(new Date(task.startedAt))} 开始
        </time>
      )}
      <a
        className="settings-button settings-view"
        href={
          projectPath(project.id) +
          "?" +
          new URLSearchParams({ node: task.nodeId })
        }
      >
        查看画布 <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </li>
  );
}

export default function SettingsPage() {
  const [projects, setProjects] = useState(null);
  const [syncError, setSyncError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const currentRequest = useRef(null);

  const refresh = useCallback(async () => {
    if (currentRequest.current) return;
    const controller = new AbortController();
    currentRequest.current = controller;
    setRefreshing(true);
    try {
      const overview = await requestJson("/api/projects?overview=1", {
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(12000),
        ]),
      });
      if (controller.signal.aborted) return;
      setProjects(overview.projects);
      setSyncError("");
    } catch (error) {
      if (!controller.signal.aborted) setSyncError(error.message);
    } finally {
      if (currentRequest.current === controller) {
        currentRequest.current = null;
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    document.title = "生成中的任务 · 幕间";
    const sync = () => {
      if (!document.hidden) void refresh();
    };
    void refresh();
    const timer = setInterval(sync, 5000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
      currentRequest.current?.abort();
      currentRequest.current = null;
    };
  }, [refresh]);

  const source = projects?.find(({ id }) => id === fromProject);
  const tasks = (projects ?? [])
    .flatMap((project) =>
      (project.tasks ?? [])
        .filter((task) => task.status === "running")
        .map((task) => ({ project, task })),
    )
    .sort((a, b) => startTime(b.task) - startTime(a.task));

  return (
    <div className="settings-page">
      <header className="canvas-header">
        <CanvasBrand />
        <a className="settings-link" href="/settings" aria-current="page">
          <Settings size={15} aria-hidden="true" /> 设置
        </a>
        {source && (
          <a
            className="settings-button settings-back"
            href={projectPath(source.id)}
          >
            <ArrowLeft size={15} aria-hidden="true" />
            返回画布
          </a>
        )}
      </header>
      <main className="settings-content">
        <div className="settings-page-heading">
          <h1 id="settings-tasks-title">生成中的任务</h1>
          <button
            className="settings-button"
            type="button"
            disabled={refreshing}
            onClick={() => refresh()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            刷新
          </button>
        </div>
        {syncError && (
          <p role="alert" className="settings-feedback">
            读取任务失败：{syncError}
            {projects && "。正在显示上次读取的结果。"}
          </p>
        )}
        {projects?.some(({ error }) => error) && (
          <p className="settings-partial">
            有画布暂时无法读取，任务列表可能不完整。
          </p>
        )}
        <section
          className="settings-panel"
          aria-labelledby="settings-tasks-title"
        >
          {tasks.length > 0 ? (
            <ul className="settings-task-list" aria-label="生成任务列表">
              {tasks.map(({ project, task }) => (
                <TaskRow
                  key={JSON.stringify([project.id, task.nodeId])}
                  project={project}
                  task={task}
                />
              ))}
            </ul>
          ) : (
            <p className="settings-empty">
              {projects
                ? "当前没有生成中的任务。"
                : syncError
                  ? "暂时无法读取任务。"
                  : "正在读取任务…"}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
