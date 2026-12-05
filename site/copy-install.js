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
