import React, { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Box,
  ChevronDown,
  Film,
  Image,
  PersonStanding,
  Plus,
  Upload,
} from "lucide-react";

export const nodeLabels = {
  image: "图片",
  video: "视频",
  audio: "音频",
  director: "3D 预演台",
  pose: "姿态控制",
};

export const mediaExtensions = {
  image: [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"],
  video: [".mp4", ".mov", ".webm"],
  audio: [".mp3", ".wav", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".flac"],
};
export const mediaAccept = Object.values(mediaExtensions).flat().join(",");
const icons = {
  director: Box,
  pose: PersonStanding,
  image: Image,
  video: Film,
  audio: AudioLines,
};

export function NodeMenu({ disabled, onAdd, onChooseFile }) {
  const [open, setOpen] = useState(false);
  const menu = useRef(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event) => {
      if (!menu.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event) => {
      if (event.key === "Escape") {
        setOpen(false);
        menu.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div className="node-menu" ref={menu}>
      <button
        className="node-menu-trigger"
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-controls="canvas-node-options"
        onClick={() => setOpen(!open)}
      >
        <Plus size={16} strokeWidth={2.3} /> 添加节点 <ChevronDown size={13} />
      </button>
      {open && (
        <div
          className="node-menu-options"
          id="canvas-node-options"
          aria-label="节点类型"
        >
          {Object.entries(icons).map(([type, Icon]) => {
            return (
              <button
                key={type}
                type="button"
                onClick={() => {
                  setOpen(false);
                  onAdd(type);
                }}
              >
                <Icon className={`menu-icon menu-icon-${type}`} size={17} />{" "}
                {nodeLabels[type]}
              </button>
            );
          })}
          <button
            type="button"
            className="import-file"
            onClick={() => {
              setOpen(false);
              onChooseFile();
            }}
          >
            <Upload size={16} /> 从本机导入素材…
          </button>
        </div>
      )}
    </div>
  );
}
