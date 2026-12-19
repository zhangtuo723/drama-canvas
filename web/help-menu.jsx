import React, { createContext, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  Bug,
  CircleHelp,
  History,
  Lightbulb,
  MessageCircle,
  Send,
  Star,
  X,
} from "lucide-react";
import { version } from "../package.json";
import community from "../site/_data/community.json";
import { helpLinks, telegramGroup } from "./help-links.js";
import "./help-menu.css";

const telegram = telegramGroup(community.telegram);
const starKey = "drama-canvas:star-prompt";
const external = { target: "_blank", rel: "noopener noreferrer" };

// Only a successful interactive export signals the canvas that opened it.
// Headless CLI renders have no provider, and other tabs receive no prompt.
export const ExportSuccess = createContext(null);

function rememberStarPrompt() {
  try {
    localStorage.setItem(starKey, "seen");
  } catch {
    // The canvas still works with browser storage disabled.
  }
}

export function HelpMenu({ exported, canvasVisible }) {
  const [open, setOpen] = useState(false);
  const [tip, setTip] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const offered = useRef(false);

  useEffect(() => {
    if (!canvasVisible) {
      setOpen(false);
      setTip(false);
      return;
    }
    if (!exported || offered.current) return;
    offered.current = true;
    try {
      if (localStorage.getItem(starKey)) return;
    } catch {
      // Fall back to once for this tab.
    }
    rememberStarPrompt();
    setTip(true);
  }, [exported, canvasVisible]);

  useEffect(() => {
    if (!tip) return;
    const timeout = setTimeout(() => setTip(false), 15000);
    return () => clearTimeout(timeout);
  }, [tip]);

  useEffect(() => {
    if (!open && !tip) return;
    const outside = (event) => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event) => {
      if (event.key !== "Escape") return;
      if (root.current?.contains(document.activeElement))
        trigger.current?.focus();
      setOpen(false);
      setTip(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open, tip]);

  const star = () => {
    offered.current = true;
    rememberStarPrompt();
    setTip(false);
    setOpen(false);
  };
  const link = (Icon, label, href) => (
    <a {...external} href={href} onClick={() => setOpen(false)}>
      <Icon size={16} aria-hidden="true" />
      {label}
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  );

  return (
    <div ref={root} className="canvas-help">
      <button
        type="button"
        className="help-trigger"
        title="帮助与反馈"
        aria-label="帮助与反馈"
        aria-expanded={open}
        aria-controls={open ? "help-panel" : undefined}
        ref={trigger}
        onClick={() => {
          setTip(false);
          setOpen(!open);
        }}
      >
        <CircleHelp size={16} aria-hidden="true" />
        <span>帮助与反馈</span>
      </button>
      {open && (
        <nav id="help-panel" className="help-panel" aria-label="帮助与反馈">
          <div className="help-heading">
            幕间 Drama Canvas <span>v{version}</span>
          </div>
          {link(BookOpen, "使用教程", helpLinks.guide)}
          {link(History, "更新日志", helpLinks.changes)}
          <div className="help-divider" />
          {link(Bug, "报告问题", helpLinks.bug)}
          {link(Lightbulb, "提出功能建议", helpLinks.feature)}
          {link(MessageCircle, "你是怎么发现幕间的？", helpLinks.discovery)}
          <p>反馈和问卷在 GitHub 公开提交。请隐去私人素材、密钥和本地路径。</p>
          {telegram && link(Send, "加入 Telegram 交流群", telegram)}
          <a
            {...external}
            className="help-star"
            href={helpLinks.star}
            onClick={star}
          >
            <Star size={16} aria-hidden="true" />去 GitHub 点 Star
            <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </nav>
      )}
      {tip && (
        <aside className="help-tip" aria-label="支持幕间">
          <div role="status">导出成功，作品已放回画布。</div>
          <button
            type="button"
            title="关闭，不再提示"
            aria-label="关闭，不再提示"
            onClick={() => setTip(false)}
          >
            <X size={15} aria-hidden="true" />
          </button>
          <a {...external} href={helpLinks.star} onClick={star}>
            <Star size={15} aria-hidden="true" />
            喜欢幕间？去 GitHub 点 Star
          </a>
        </aside>
      )}
    </div>
  );
}
