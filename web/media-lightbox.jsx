import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Image as ImageIcon, ImageOff, X } from "lucide-react";
import "./media-lightbox.css";

const stopPropagation = (event) => event.stopPropagation();
const preventDrop = (event) => {
  event.preventDefault();
  event.stopPropagation();
};

export function ImagePreview({ node, onClose }) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const [loaded, setLoaded] = useState(null);
  const { title, asset } = node.data;
  const src = asset?.url;
  const image = loaded?.src === src ? loaded : null;
  const width = asset?.width || image?.width;
  const height = asset?.height || image?.height;
  const format = asset?.mime?.split("/")[1]?.toUpperCase();
  const unavailable = !src || image?.failed;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      // The canvas can still be inert during React's layout cleanup.
      queueMicrotask(() => {
        if (document.querySelector("dialog:modal")) return;
        if (
          trigger instanceof HTMLElement &&
          trigger !== document.body &&
          trigger.isConnected &&
          !trigger.closest("[inert]")
        ) {
          trigger.focus({ preventScroll: true });
        } else {
          document
            .querySelector(
              `.react-flow__node[data-id="${CSS.escape(node.id)}"]`,
            )
            ?.focus({ preventScroll: true });
        }
      });
    };
  }, [node.id]);

  return createPortal(
    <dialog
      ref={dialogRef}
      className="image-lightbox"
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={stopPropagation}
      onKeyUp={stopPropagation}
      onPointerDown={stopPropagation}
      onPointerUp={stopPropagation}
      onClick={stopPropagation}
      onDoubleClick={stopPropagation}
      onDragStart={preventDrop}
      onDragOver={preventDrop}
      onDrop={preventDrop}
      onWheel={stopPropagation}
    >
      <header className="image-lightbox-bar">
        <span className="image-lightbox-mark" aria-hidden="true">
          <ImageIcon size={19} />
        </span>
        <div className="image-lightbox-heading">
          <h2 id={titleId} title={title}>
            {title || "图片原图"}
          </h2>
          <p>
            原图{format && <span> · {format}</span>}
            {!!width && !!height && (
              <span>
                {" "}
                · {width} × {height}
              </span>
            )}
          </p>
        </div>
        <button
          className="image-lightbox-close"
          aria-label="关闭原图预览"
          title="关闭原图预览 (Esc)"
          type="button"
          onClick={onClose}
          autoFocus
        >
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <div
        className="image-lightbox-stage"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        {unavailable ? (
          <p className="image-lightbox-error" role="alert">
            <ImageOff size={24} aria-hidden="true" />
            原图加载失败
          </p>
        ) : (
          <img
            src={src}
            alt={title || "图片原图"}
            draggable={false}
            decoding="async"
            onLoad={(event) =>
              setLoaded({
                src,
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
            }
            onError={() => setLoaded({ src, failed: true })}
          />
        )}
      </div>
    </dialog>,
    document.body,
  );
}
