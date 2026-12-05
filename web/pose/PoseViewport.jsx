import React, {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPoseStage } from "./pose-stage";
import "./pose-viewport.css";

const PoseViewport = forwardRef(function PoseViewport(props, ref) {
  const host = useRef(null),
    frame = useRef(null),
    canvas = useRef(null),
    stage = useRef(null);
  const latest = useRef(props);
  const [status, setStatus] = useState("loading");
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    latest.current = props;
  });
  useLayoutEffect(() => {
    const report = (message) => {
      setError(message);
      setStatus("error");
      latest.current.onError?.(message);
    };
    try {
      stage.current = createPoseStage(
        host.current,
        frame.current,
        canvas.current,
        {
          props: () => latest.current,
          change: (next) => latest.current.onChange(next),
          select: (id) => latest.current.onSelectJoint(id),
          ready: () => setStatus("ready"),
          error: report,
        },
      );
    } catch (cause) {
      report(
        "无法启动 3D 视口，请确认浏览器已启用 WebGL 2。" +
          (cause.message || ""),
      );
    }
    return () => {
      stage.current?.dispose();
      stage.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    stage.current?.setProps(props);
  }, [props]);
  useImperativeHandle(
    ref,
    () => ({
      flush: () => stage.current?.flush(),
      frameActor: () => stage.current?.frameActor(),
      async capture(options) {
        if (!stage.current) throw new Error("3D 视口不可用");
        return stage.current.capture(options);
      },
    }),
    [],
  );
  return (
    <div
      ref={host}
      className="pose-viewport"
      data-state={status}
      onClick={(event) => {
        if (
          event.target === event.currentTarget &&
          status === "ready" &&
          !props.disabled
        )
          props.onSelectJoint(null);
      }}
    >
      <div ref={frame} className="pose-camera-frame">
        <canvas ref={canvas} aria-label="人物姿态三维视口" />
      </div>
      {status === "loading" && <span role="status">正在载入人物模型…</span>}
      {status === "error" && <span role="alert">{error}</span>}
    </div>
  );
});

export default PoseViewport;
