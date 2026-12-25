const installLink = document.getElementById("install-guide");
const copyButton = document.getElementById("copy-install");
const copyStatus = document.getElementById("install-copy-status");

if (navigator.clipboard?.writeText) {
  copyButton.hidden = false;
  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(installLink.href);
      copyStatus.textContent = "已复制，可发送给你的 Agent。";
    } catch {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(installLink);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      copyStatus.textContent = "请复制上面的安装链接。";
    }
  });
}
const modes = document.querySelector(".switch");
const preview = document.querySelector(".compare");
if (modes && preview) {
  modes.hidden = false;
  modes.addEventListener("click", (event) => {
    const mode = event.target.closest("button")?.dataset.mode;
    if (!mode) return;
    for (const button of modes.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    }
    for (const image of preview.querySelectorAll("img")) {
      image.hidden = image.dataset.mode !== mode;
      if (!image.hidden) preview.href = image.src;
    }
  });
}
