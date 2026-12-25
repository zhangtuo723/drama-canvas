# 幕间 Drama Canvas · Agent 安装说明

请在用户的本机安装或复用 Drama Canvas CLI，启动指定工程并验证画布可访问。安装工作由能执行本机命令的 Agent 完成，用户只需提供这份说明。Codex、WorkBuddy、豆包工作、DeepSeek Harness 或 Claude Code 都可以按同一套命令操作，前提是当前会话能访问本机文件和终端。

## 1. 检查环境和已有 CLI

- 运行 `node --version`、`npm --version` 和 `drama-canvas --version`。需要 Node.js 22.12 或更高版本。已有 CLI 达到 `0.7.4` 且能启动时可直接复用。使用 3D 预演时，浏览器需支持 WebGL 2，WebM 导出还需要 WebCodecs。
- 如果 Node.js 缺失或版本不足，按当前系统的授权方式从 [Node.js 官网](https://nodejs.org/en/download) 安装或升级，再继续。如果当前会话只有网页访问能力，请说明需要切到可执行本机命令的会话。

## 2. 安装 CLI（仅在需要安装或升级时）

优先用用户可写的目录，从 npm 安装 `drama-canvas@latest`。用户明确要求全局安装时，可执行 `npm install -g drama-canvas@latest`。安装完成后核对实际执行文件，后续调用同一份 CLI。

Windows PowerShell

```powershell
$canvasPrefix = Join-Path $env:LOCALAPPDATA 'drama-canvas-cli'
npm install --prefix $canvasPrefix drama-canvas@latest
$canvasCli = Join-Path $canvasPrefix 'node_modules/.bin/drama-canvas.cmd'
& $canvasCli --version
```

macOS 或 Linux

```sh
canvas_prefix="$HOME/.local/share/drama-canvas-cli"
npm install --prefix "$canvas_prefix" drama-canvas@latest
canvas_cli="$canvas_prefix/node_modules/.bin/drama-canvas"
"$canvas_cli" --version
```

## 3. 启动画布并验收

升级后如果旧版共享服务仍在运行，先保存所有工程，再用新版 CLI 执行 `drama-canvas server restart` 并刷新页面。该操作会短暂断开所有已打开的工程，随后恢复连接。旧版写入工程可能丢失分组信息。

使用用户指定的工程目录。用户没有指定时，在当前可写工作区使用 `我的短剧`。命令里的项目路径应替换为实际绝对路径。

- 全局命令示例：`drama-canvas --project "工程绝对路径" start`。
- 如果安装到了用户目录，Windows 用 `& $canvasCli --project $projectPath start`，macOS 或 Linux 用 `"$canvas_cli" --project "$project_path" start`。先将项目路径变量设为实际目录。
- 读取 `start` 输出的 `url`。用同一个 CLI 和路径执行 `status`，核对工程链接。如果宿主能访问本机服务，打开该 URL 并验证画布可加载。
- 把实际使用的 CLI 版本、工程路径和画布地址发给用户。如果启动或验证失败，回报真实报错和已经完成的步骤。

媒体节点、姿态、导演台和生成回填的命令可查 [Drama Canvas 操作指引](https://raw.githubusercontent.com/zhangtuo723/drama-canvas/main/plugin/skills/drama-canvas/SKILL.md)。更多安装方式和共享服务升级说明见 [CLI 与插件文档](https://github.com/zhangtuo723/drama-canvas/blob/main/docs/PUBLISHING.md)。
