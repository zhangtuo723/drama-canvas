import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useMemo,
} from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ListChecks,
  RefreshCw,
  Search,
  Copy,
} from "lucide-react";
import { CanvasBrand } from "./canvas-brand.jsx";
import { requestJson, copyText } from "./canvas-client.js";
import { filters, taskList, taskReferences } from "./task-list.js";
import { nodeLabels } from "./node-menu.jsx";
import "./settings-page.css";
import { ThemeSwitcher } from "./theme-switcher.jsx";

const fromProject = new URLSearchParams(window.location.search).get("from");
const projectPath = (id) => "/p/" + encodeURIComponent(id) + "/";
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function TaskRow({ project, task, status }) {
  const media = [nodeLabels[task.type], task.tool].filter(Boolean).join(" · ");
  return (
    <li className="settings-task">
      <div className="settings-task-info">
        <div className="task-label">
          <span className="task-badge" data-status={status}>
            {filters[status] || "未标记"}
          </span>
          <strong>{task.title || task.nodeId}</strong>
        </div>
        <div className="settings-task-meta">
          <span>{project.name}</span>
          {media && <span>{media}</span>}
          <span>{task.nodeId}</span>
        </div>
        {task.error && <p className="task-explanation">{task.error}</p>}
        {task.stale && (
          <p className="task-explanation">
            输入已变化，请在画布中核对上游素材。
          </p>
        )}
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
  const [filter, setFilter] = useState("all");
  const [projectId, setProjectId] = useState("");
  const [search, setSearch] = useState("");
  const [copied, setCopied] = useState("");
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
    document.title = "任务中心 · 幕间";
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
  const activeProject = projects?.some((p) => p.id === projectId)
    ? projectId
    : "";
  const { counts, rows } = useMemo(
    () => taskList(projects ?? [], activeProject, search, filter),
    [projects, activeProject, search, filter],
  );
  useEffect(() => setCopied(""), [filter, activeProject, search, projects]);
  async function copyRows() {
    try {
      await copyText(taskReferences(rows));
      setCopied("已复制 " + rows.length + " 项任务引用");
    } catch (error) {
      setCopied("复制失败，" + error.message);
    }
  }

  return (
    <div className="settings-page">
      <header className="canvas-header">
        <CanvasBrand />
        <a className="settings-link" href="/settings" aria-current="page">
          <ListChecks size={15} aria-hidden="true" /> 任务中心
        </a>
        <ThemeSwitcher />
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
          <h1 id="settings-tasks-title">任务中心</h1>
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
        <p className="task-caption">
          每个节点显示最近一次生成记录。筛选后可复制任务引用，交给 Agent
          批量处理。
        </p>
        <div className="task-controls">
          <label>
            <Search size={15} />
            <input
              type="search"
              aria-label="搜索任务"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索名称、节点 ID 或生成工具"
            />
          </label>
          <select
            aria-label="筛选工程"
            value={activeProject}
            onChange={(e) => setProjectId(e.target.value)}
          >
            <option value="">全部工程</option>
            {projects?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            className="settings-button"
            type="button"
            disabled={!rows.length || Boolean(syncError)}
            onClick={copyRows}
          >
            <Copy size={14} /> 复制清单
          </button>
        </div>
        {copied && (
          <p className="task-caption" role="status">
            {copied}
          </p>
        )}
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
          <div className="task-tabs" role="group" aria-label="筛选任务状态">
            {Object.entries(filters).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
                <span>{counts[key]}</span>
              </button>
            ))}
          </div>
          {rows.length > 0 ? (
            <ul className="settings-task-list" aria-label="生成任务列表">
              {rows.map(({ project, task, status }) => (
                <TaskRow
                  key={JSON.stringify([project.id, task.nodeId])}
                  project={project}
                  task={task}
                  status={status}
                />
              ))}
            </ul>
          ) : (
            <p className="settings-empty">
              {projects
                ? search || filter !== "all" || activeProject
                  ? "没有符合筛选条件的任务。"
                  : "当前打开的工程还没有生成记录。"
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
