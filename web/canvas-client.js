// Keep every request inside the project selected by this browser tab. The
// standalone viewer (and Node callers without location) still uses root URLs.
export function canvasUrl(
  url,
  pathname = globalThis.location?.pathname || "/",
) {
  const prefix = pathname.match(/^(\/p\/[^/]+)(?:\/|$)/)?.[1] || "";
  return prefix + (url.startsWith("/") ? url : "/" + url);
}

export function openCanvasEvents() {
  return new EventSource(canvasUrl("/api/events"));
}

// randomUUID is restricted to secure contexts; getRandomValues also works on
// ordinary HTTP addresses used by other devices on IPv4/IPv6 networks.
export function randomId() {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function copyText(text) {
  if (navigator.clipboard?.writeText)
    return navigator.clipboard.writeText(text);
  const field = document.createElement("textarea");
  field.value = text;
  field.style.cssText = "position:fixed;left:-9999px;top:0";
  const previous = document.activeElement;
  document.body.append(field);
  try {
    field.select();
    if (!document.execCommand("copy"))
      throw new Error("浏览器未允许复制，请使用本机地址或 HTTPS 访问");
  } finally {
    field.remove();
    previous?.focus();
  }
}

export async function requestJson(url, options = {}) {
  const response = await fetch(canvasUrl(url), {
    cache: "no-store",
    ...options,
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || "请求失败");
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

export async function uploadMedia(file, target) {
  const { token } = await requestJson("/api/session");
  const params = new URLSearchParams({ name: file.name });
  let path = "/api/media/nodes";
  if (target) {
    path = "/api/nodes/" + encodeURIComponent(target.id) + "/media";
    params.set("type", target.type);
    params.set("assetId", target.expectedAssetId ?? "");
    params.set("generationId", target.generationId ?? "");
    params.set("status", target.status ?? "");
  }
  return requestJson(path + "?" + params, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Canvas-Token": token,
      "X-Request-Id": randomId(),
    },
    body: file,
  });
}

// Apply only the changed properties. A concurrent CLI edit must not be replaced
// by an old copy of the node from the browser.
export async function commitOperations(operations) {
  const { token } = await requestJson("/api/session");
  const requestId = randomId();
  for (let attempt = 0; attempt < 3; attempt++) {
    const { revision } = await requestJson("/api/state");
    try {
      return await requestJson("/api/operations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Canvas-Token": token,
        },
        body: JSON.stringify({ requestId, revision, operations }),
      });
    } catch (error) {
      if (error.status !== 409 || attempt === 2) throw error;
    }
  }
}

// History is tied to the revision the user saw. Unlike a property update,
// retrying an undo after a conflict could undo somebody else's newer work.
export async function commitHistory(direction, revision) {
  if (!["undo", "redo"].includes(direction)) throw new Error("无效的历史操作");
  const { token } = await requestJson("/api/session");
  return requestJson(`/api/history/${direction}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Canvas-Token": token,
    },
    body: JSON.stringify({ requestId: randomId(), revision }),
  });
}

// Use the actual on-screen size, including display density and object-fit,
// so zooming in upgrades to the original without loading every full image.
export function imageSource(asset, { width, height, zoom, pixelRatio = 1 }) {
  if (!asset.thumbnailUrl || !asset.width || !asset.height) return asset.url;
  const scale = Math.min(width / asset.width, height / asset.height);
  const screenWidth = asset.width * scale * zoom * pixelRatio;
  const screenHeight = asset.height * scale * zoom * pixelRatio;
  const thumbnailScale = Math.min(1, 480 / Math.max(asset.width, asset.height));
  const thumbnailWidth = asset.thumbnailWidth || asset.width * thumbnailScale;
  const thumbnailHeight =
    asset.thumbnailHeight || asset.height * thumbnailScale;
  return screenWidth <= thumbnailWidth && screenHeight <= thumbnailHeight
    ? asset.thumbnailUrl
    : asset.url;
}
