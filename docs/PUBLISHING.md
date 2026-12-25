# 发布 CLI 和 Codex 插件

CLI 与插件共用版本，目前是 `0.7.5`。[源码仓库](https://github.com/zhangtuo723/drama-canvas)

## 安装或升级 CLI

需要 Node.js 22.12+ 和 npm。运行 `npm view drama-canvas version` 可以查看 registry 当前版本。

```bash
npm install --prefix "$HOME/.local/share/drama-canvas-cli" drama-canvas@latest
"$HOME/.local/share/drama-canvas-cli/node_modules/.bin/drama-canvas" --version
```

上述为 macOS/Linux 的用户目录安装方式，后续用该绝对路径调用即可，不需要改 PATH。如果希望使用全局命令：

```bash
npm install -g drama-canvas@latest
drama-canvas --version
```

共享服务需要 CLI **0.3.0 或更高版本**，3D 导演台需要 **0.4.0 或更高版本**，姿态节点和生成任务设置页需要 **0.5.0 或更高版本**。插件与 CLI 独立安装和更新。刷新插件后，运行 `drama-canvas --version` 核对实际调用的 CLI。

### 直接从 GitHub 安装

用户或 agent 也可以从公开 GitHub 仓库安装，不需要 npm 登录：

```bash
npm install --prefix "$HOME/.local/share/drama-canvas-cli" 'git+https://github.com/zhangtuo723/drama-canvas.git#main'
"$HOME/.local/share/drama-canvas-cli/node_modules/.bin/drama-canvas" --version
```

这种方式还需要 Git。`prepare` 会在 Git 安装时构建画布前端；请允许 npm 执行生命周期脚本。需要固定版本时，把 `#main` 替换为完整提交 SHA。npm 支持的 Git 安装行为见 [官方安装说明](https://docs.npmjs.com/cli/v10/commands/npm-install/)。

也可在独立工具目录中运行 `npm install 'git+https://github.com/zhangtuo723/drama-canvas.git#main'`，再调用 `node_modules/.bin/drama-canvas`。当前 npm 10 的直接 Git 全局安装可能在准备阶段发生冲突，因此 Git 安装优先使用非全局方式。

若需要从 GitHub 安装为全局命令，先打包 Git 源，再全局安装构建好的 tgz（第二行文件名以 npm pack 输出为准）：

```bash
npm pack 'git+https://github.com/zhangtuo723/drama-canvas.git#main'
npm install -g ./drama-canvas-0.7.5.tgz
```

## 从 GitHub 源码开发

需要 Node.js 22.12 或更高版本：

```bash
git clone https://github.com/zhangtuo723/drama-canvas.git
cd drama-canvas
npm ci
npm run build
npm link
drama-canvas --version
```

`dist/` 不提交 Git；`npm ci` 会通过 `prepare` 自动构建，改动前端后可再次运行 `npm run build`。

## 共享服务升级与验证

共享服务版本把运行状态放到用户级 `~/.local/state/drama-canvas/`，工程数据库和媒体仍留在各自目录。升级 CLI 后，对已有工程执行 `drama-canvas --project /绝对/工程路径 start`，会通过认证接口正常关闭旧版单工程服务并迁移；打开命令返回的 `/p/<工程ID>/` URL。多个工程的 `start` 应返回同一个服务端口。

分组、素材版本和新版步态需要 0.6.0 或更新版本。动作关键帧、跳跃、运镜曲线面板和控制素材导出需要 0.7.0 或更新版本。界面主题切换需要 0.7.2 或更新版本。升级后如果旧版共享服务仍在运行，先保存所有工程，再用新版 CLI 执行 `drama-canvas server restart` 并刷新页面。仅重开单个工程会复用旧进程。旧版写入工程可能丢失分组，0.4.x 还可能移除姿态数据。需要回退时，请使用升级前的工程备份。

发布前的手动联调应使用独立的绝对路径 `DRAMA_CANVAS_RUNTIME_DIR`，避免影响用户正在查看的工程。检查两个工程能共享一个进程、各自读写及页面同步互不混淆、关闭一个工程不影响另一个，以及全局重启后恢复已打开工程。所有使用该测试服务的命令都须携带同一个环境变量。

`drama-canvas --project <目录> stop` 仅关闭该工程；`drama-canvas server stop` 会停止这套 runtime 中所有工程的服务。不要用全局停止命令清理仍供用户使用的共享服务。运行状态、访问令牌和日志不属于发布包，也不需要随工程备份。

## 发布 CLI 到 npm

1. 确认已获得发布授权，再核对 npm 账户、包名归属及希望采用的许可证；当前未添加开源许可证。
2. 在本机登录 npm，按提示完成身份及双因素验证。发布前先查询官方 registry 的包信息，避免覆盖错误的包或复用已发布版本。
3. 构建、测试并检查即将上传的包，再发布。
4. 发布后再次查询官方 registry，核对版本与 tarball，并从 registry 安装验证；只有验证成功才宣布发布完成。

```bash
npm login --registry=https://registry.npmjs.org
npm whoami --registry=https://registry.npmjs.org
npm view drama-canvas name version --registry=https://registry.npmjs.org
npm run build
npm test
npm pack --dry-run
npm publish --access public --registry=https://registry.npmjs.org
# 将 0.7.5 替换为本次发布的实际版本
npm view drama-canvas@0.7.5 version dist.tarball --registry=https://registry.npmjs.org
```

`npm view` 返回 404 表示当时查不到该包，并不保证发布时名称一定可用。若名称已被占用，使用自己拥有的 npm scope，并同步修改 package.json、lockfile 与安装说明。发布成功后，用户才可运行 `npm install -g drama-canvas`。

项目已配置 `prepublishOnly`，发布前自动执行构建及测试。不要上传 demo、个人照片、数据库和令牌。CLI 的 `files` 白名单包含运行代码、构建产物、插件、README、示例场景和第三方许可。

也可以运行 `npm pack`，把 `drama-canvas-0.7.5.tgz` 作为 GitHub Release 附件分发。接收者执行 `npm install -g ./drama-canvas-0.7.5.tgz`，原生依赖会按平台安装。视频探测使用 FFprobe，目前其安装包不覆盖 Windows ARM64。

npm 账户及发布认证要求以 [npm 官方发布文档](https://docs.npmjs.com/creating-and-publishing-unscoped-public-packages/) 为准。后续自动发布可使用 [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)，此仓库 CI 目前只测试，不会自动发布。

## 通过 GitHub 安装 Codex 插件

仓库的 `.agents/plugins/marketplace.json` 已指向 `./plugin`。在支持这些命令的 Codex CLI 中执行：

```bash
codex plugin marketplace add zhangtuo723/drama-canvas --ref main
codex plugin add drama-canvas@drama-canvas-plugins
```

命令参数已依据本机 `codex plugin --help` 核对。也可以在桌面端插件目录中选择 **Drama Canvas** 来源进行安装。客户端版本可能影响具体入口；必要时重启客户端。

此插件提供 Skill，让 Codex 调用本地 `drama-canvas`，不内置生图模型。可以先手动安装 CLI，也可以让 agent 在首次执行画布任务时按 Skill 指引检查并安装。

更新仓库后，可以刷新 marketplace：

```bash
codex plugin marketplace upgrade drama-canvas-plugins
codex plugin add drama-canvas@drama-canvas-plugins
codex plugin list --marketplace drama-canvas-plugins --json
```

目录结构和 marketplace 分发方式参见 [OpenAI 插件打包文档](https://developers.openai.com/plugins/build/plugins)。

## 上架官方插件目录

GitHub marketplace 分发与官方目录审核是两个流程。当前插件是本地 CLI 的 Skill 包，需在提交说明中明确本地执行和单独安装 CLI 的要求。

在仓库根目录制作 ZIP，让 manifest 和 skills 位于压缩包根目录：

```bash
mkdir -p release
(cd plugin && zip -r ../release/drama-canvas-plugin-0.7.5.zip plugin.json .codex-plugin skills)
```

使用已验证的开发者身份，在 OpenAI Plugins 页面上传 ZIP，处理自动检查结果后提交审核，获批后再发布。提交资格与审核结果尚未在本项目上验证，不能保证通过。[官方提交说明](https://developers.openai.com/plugins/deploy/submission)

## 配置 Telegram 交流群

建群后，为公开渠道创建一条专用的群邀请链接。建议开启管理员审批。只有准备公开的链接才应写入仓库，链接会随网页和 npm 包一起分发。

将邀请链接填入 [site/_data/community.json](../site/_data/community.json) 的 `telegram` 字段。支持 `https://t.me/` 下的群用户名、以加号开头的邀请链接和旧版 `joinchat/` 链接。同时更新 README「帮助与反馈」里的群邀请，确保 GitHub 和 npm 的项目介绍与画布使用同一条链接。运行 `npm test` 校验配置，重新构建画布并部署官网。已安装的 CLI 需要更新版本才会显示新链接。若需停用，请先在 Telegram 撤销该邀请，再清空配置并移除 README 中的邀请。

## 后续版本

同步更新 `package.json`、`package-lock.json`、`plugin/plugin.json` 与 `plugin/.codex-plugin/plugin.json` 的版本，运行构建和测试，提交代码，再按所需渠道发布。npm 已发布的版本需通过新版本号更新。

`.github/workflows/ci.yml` 在 main 提交和 PR 上执行 Linux 构建、测试和打包检查。demo、数据库、运行日志、访问令牌和本地产物保留在工作目录，已由 `.gitignore` 排除。README 的截图放在 `docs/images/`，运镜动图与导出原片放在 `docs/media/`，这些预览素材通过仓库和项目网站提供。CLI 安装包保留 `docs/examples/` 下的可编辑场景和 `docs/third-party/` 下的第三方许可。
