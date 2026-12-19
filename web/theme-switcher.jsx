import React, { useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

const themes = [
  { value: "light", label: "浅色模式", Icon: Sun },
  { value: "dark", label: "深色模式", Icon: Moon },
  { value: "system", label: "跟随系统", Icon: Monitor },
];
const key = "drama-canvas:theme";
const systemLight = window.matchMedia("(prefers-color-scheme: light)");
const listeners = new Set();
let preference = "dark";

function applyTheme() {
  const light =
    preference === "light" || (preference === "system" && systemLight.matches);
  document.documentElement.dataset.theme = light ? "light" : "dark";
}

function update(value) {
  preference = themes.some((item) => item.value === value) ? value : "dark";
  applyTheme();
  listeners.forEach((listener) => listener());
}

function choose(value) {
  update(value);
  try {
    localStorage.setItem(key, value);
  } catch {
    // Keep the selection for this page when browser storage is disabled.
  }
}

function readPreference() {
  try {
    update(localStorage.getItem(key));
  } catch {
    applyTheme();
  }
}

function onStorage(event) {
  if (event.key === key || event.key === null) readPreference();
}

function subscribe(listener) {
  if (!listeners.size) {
    window.addEventListener("storage", onStorage);
    systemLight.addEventListener("change", applyTheme);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener("storage", onStorage);
      systemLight.removeEventListener("change", applyTheme);
    }
  };
}

readPreference();

export function ThemeSwitcher() {
  const current = useSyncExternalStore(subscribe, () => preference);
  const { Icon: CurrentIcon, label } = themes.find(
    (item) => item.value === current,
  );
  return (
    <div className="theme-switcher">
      <div className="theme-options" role="group" aria-label="界面主题">
        {themes.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={current === value}
            onClick={() => choose(value)}
          >
            <Icon size={15} aria-hidden="true" />
          </button>
        ))}
      </div>
      <label className="theme-compact" title={"界面主题 · " + label}>
        <CurrentIcon size={16} aria-hidden="true" />
        <select
          aria-label="界面主题"
          value={current}
          onChange={(event) => choose(event.target.value)}
        >
          {themes.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
