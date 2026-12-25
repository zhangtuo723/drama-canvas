# 幕间 · Drama Canvas

幕间（Drama Canvas）是为短剧和 MV 创作者设计的本地无限分镜画布。把角色、场景、音轨和视频连到对应镜头，就能沿连线查到每一镜用了哪些参考素材。你还可以在 3D 导演台预演走位和运镜，在姿态编辑器调整人物动作，再导出图片或视频。

**支持 Codex、WorkBuddy、豆包工作、DeepSeek Harness、Claude Code 等 Agent。** 能访问本机工程并执行命令的 Agent 可以通过 CLI 导入素材、连接节点、操作导演台，并把生成结果回填画布。

[官网演示](https://zhangtuo723.github.io/drama-canvas/#demo) · [交给 Agent 安装](https://zhangtuo723.github.io/drama-canvas/install.md) · [短剧教程](#short-drama) · [帮助与反馈](#support) · [更新日志](https://github.com/zhangtuo723/drama-canvas/blob/main/CHANGELOG.md)

### 27 秒看懂 Codex 和幕间怎么配合

[![左侧是 Codex 示例对话，右侧是《山上着火了》MV 工程的角色、场景、音轨和分镜](docs/images/canvas-tour.jpg)](https://zhangtuo723.github.io/drama-canvas/#demo)

[在官网播放](https://zhangtuo723.github.io/drama-canvas/#demo) · [下载有声演示（MP4，1080p）](docs/media/canvas-tour.mp4) · [查看 MV 工程全景](docs/images/mv-overview.webp)

在 Codex 里选中已安装的 **drama-canvas** Skill，试试这样的指令。

> 打开《山上着火了》的 MV 画布，查一下第 03 镜用了哪些参考。

这个工程有 **96 个节点、166 条连线**。按 **/** 搜索「衬衫」，按 **Enter** 定位「03 衬衫和眨眼」。沿着流向镜头的三条线，可以找到男主、女主和咖啡馆。视频左侧为 Codex 交互示意，右侧用真实工程的节点和连线演示，结尾将第 03 镜和三张参考图单独排列。

[查看第 03 镜](docs/images/canvas-shot.webp) · [浅色画布](docs/images/mv-light.webp) · [深色画布](docs/images/mv-dark.webp)

<!-- canvas-guide -->

## 画布支持的能力

- **界面主题**。在画布、任务中心、姿态编辑器或 3D 导演台的顶栏选择浅色、深色或跟随系统。窄屏下点主题图标展开选项。首次打开默认深色，同一浏览器会按访问地址记住选择。切换主题不会修改工程、场景灯光或导出画面。
- **素材连线与生成历史**。在无限画布上组织图片、视频和音频，沿连线查看每个结果用过的角色、场景和片段。
- **人物姿态编辑**。点选骨架关节，用 XYZ 三轴调整姿势和取景，导出人物图或透明背景骨架图。
- **生图和视频参考**。把角色设定、场景图、姿态图或预演视频交给生成工具。让 Agent 把成图和视频放回画布，并连到参考素材。
- **3D 预演台**。摆演员和道具、画走位路径、给摄影机打关键帧，再把构图或整段运镜导出为图片或视频。

![短剧《我不需要这份福气》的实际工程画布，左侧是人物和场景参考，中间是分镜片段与成片，右侧是等待回填的视频节点](docs/images/short-drama-production-canvas.png)

上图是短剧《我不需要这份福气》的实际工程，共 24 个节点、53 条连线。沿线从左往右看，可以追到每个分镜用过哪些人物和场景参考，以及哪些片段汇入了成片。

[交给 Agent 安装](#安装并打开画布) · [如何做一个短剧](#short-drama) · [操作素材节点](#操作素材节点) · [编辑人物姿态](#编辑人物姿态) · [看姿态迁移示例](#姿态迁移示例) · [高阶玩法 · 3D 预演台](#previs) · [看五秒运镜示例](#五秒运镜示例) · [CLI 命令参考](#cli-命令参考)

## 安装并打开画布

把下面这条链接丢给你的 **Codex、WorkBuddy、豆包工作、DeepSeek Harness 或 Claude Code**。让能运行本机命令的 Agent 按说明安装、启动和验证，再把画布地址发给你。

> 请按这份说明在本机安装并打开幕间画布。
>
> <https://zhangtuo723.github.io/drama-canvas/install.md>

已安装 Node.js 22.12 或更新版本的用户也可以运行 `npm install -g drama-canvas@latest`，然后用 `drama-canvas --project "工程目录" start` 打开本地工程。安装 CLI 和在 Codex 中添加 Skill 分两步进行，详见 [安装与升级说明](docs/PUBLISHING.md)。

**从旧版升级到 0.7.5** 时，先保存所有工程并关闭旧的编辑器标签页。动作关键帧和跳跃需要前端与服务端均为 0.7.0 或更高版本。安装新版 CLI 后，如果共享服务仍在运行，用新版执行 `drama-canvas server restart`，再刷新画布。旧版写入工程可能丢失分组信息。使用脚本回填生成结果时，请保留并传入启动任务时返回的任务 ID。

<a id="short-drama"></a>

## 如何做一个短剧

拿「两个人在咖啡店见面」做练习。先拆三段：落座、对话、其中一人离开。每段写清景别、动作、对白和大概时长，再把分镜挂到画布上。

1. **准备角色和场景。** 导入人物设定图和咖啡店空景，定好服装、座位和常用机位。为需要精确肢体动作的分镜摆一张人台姿态图。
2. **做分镜和生成参考。** 给每段连接角色、空景与姿态图。让 Agent 把这些参考交给可用的图像或视频生成工具，生成后回填到对应节点。
3. **核对片段。** 逐段播放，检查连续镜头的造型、人物朝向、对白和动作。从画布顶部的 **任务中心** 查看生成进度、失败原因和输入已变化的结果。
4. **剪辑并回填成片。** 把选定片段交给剪辑工具，处理对白衔接和停顿。回填最终视频，并连到成片实际使用的片段。

## 操作素材节点

| 想做什么 | 在画布中怎么操作 |
| --- | --- |
| 添加或导入 | 点右上角 **添加节点**，选择 **图片**、**视频** 或 **音频**。空卡片内的添加按钮可以选文件，也可以直接把文件拖上去。选 **从本机导入素材** 会用所选文件新建节点。 |
| 替换和预览 | 在已有卡片上点 **替换** 或拖入同类型文件，原位置和连线会保留。双击图片或点 **查看原图**，按 Esc 返回。视频和音频可在节点内播放、拖动进度。 |
| 移动和撤销 | 按 **V** 切换到选择工具，拖动节点标题可移动节点。按 **H** 切换到平移工具。误删节点或替换错文件时，点底部 **撤销**。 |
| 编辑依赖 | 在选择模式下，从参考节点右侧端口拖到结果节点左侧端口。拖动已有连线的端点可以改接。选中连线后点 **断开连线** 或按 Delete。循环依赖会被拒绝。 |
| 分组和排列 | 框选多个节点，点 **创建分组** 并输入组名。拖动分组标题可以整体移动，点击标题可以选中整组、重命名或解散。**排列选中** 只移动所选节点，有内部连线时按依赖分列，否则按网格排列。 |
| 对比和切换版本 | 在图片、视频或音频节点标题栏点 **素材版本**，选取历史素材与当前版本对照，点 **使用对比版本** 切换。生成中只能查看。切换会保留节点位置、分组和依赖，支持撤销。 |
| 找到节点 | 按 **/** 或点 **节点导航**，按名称、分组、生成工具或 ID 搜索，也可以按类型、状态和分组筛选。按 **Enter** 定位第一条结果，或用上下键选择后按 **Enter**。 |
| 追踪依赖 | 单选一个有连线的节点，画布会高亮它的上游和下游，底栏显示数量。光束沿直接输入线流向选中的节点。按 **R** 或右键选择 **查看关联节点**，可把这条路径完整放入视野。在 **节点导航** 底部点直接输入或输出可沿线跳转。点空白处取消高亮。 |
| 缩小浏览 | 画布最小缩放为 50%。标题和类型图标位于素材卡片上方，与添加素材按钮一起随卡片等比例缩放。悬停时标题会高亮，移到节点上可查看素材版本、替换或删除。 |
| 查看任务 | 点击顶栏的生成中或失败数量，打开 **本工程任务**。点击节点上的生成状态查看详情。**手动回填** 会用所选文件完成正在生成的任务。 |
| 调整视图 | 按 **F** 聚焦选中节点，未选择时查看全部。按 **M** 切换小地图，按 **Shift + F** 进入沉浸模式，按 **Esc** 退出。按 **?** 查看快捷键。 |
| 让 Codex 处理选中素材 | 选中节点后，点底部工具栏的 **复制选择引用**，粘贴到 Codex 并描述任务。Agent 能据此读取对应节点和本地文件。 |

![单独排列第 03 镜的直接输入，查看两张人物图和咖啡馆场景](docs/images/canvas-shot.webp)

**版本范围。** 素材版本来自当前撤销分支保留的最多 100 份画布快照。同一素材只列一次。移动和编辑节点也会占用快照，旧版本可能移出列表。删除后重建同 ID 节点或改变媒体类型会开启新的版本范围。需要长期保存的备选方案请单独保留节点。版本移出列表不会删除原文件。

**任务中心。** 共享服务中，每个有生成记录的节点显示最近一次任务。可以按工程、名称、节点 ID、生成工具和状态筛选，点 **查看画布** 定位。**复制清单** 会复制当前结果中的工程 ID、修订号、节点 ID 和任务 ID 等引用。把清单和具体需求发给 Agent 后，Agent 应先核对实时状态。复制清单本身不会触发生成。

## 编辑人物姿态

点 **添加节点 → 姿态控制**，再点节点里的 **编辑姿态** 或双击节点。编辑器载入带深色实体关节的分节人台。点击视口里的骨架关节，X、Y、Z 三个旋转环会同时出现。直接拖动对应的红、绿、蓝旋转环，或在右侧输入各轴角度。轻点视口空白处可取消选择，拖动空白处可环绕人物，滚轮调整取景。

![姿态编辑器中分节人台举手示意，选中的右肘显示三色旋转环与 XYZ 角度](docs/images/pose-editor.webp)

保存后可以退出并继续编辑同一姿势。人物图和骨架图都能导出为 1280 × 720 的透明背景 PNG。每次导出会在画布上生成一个图片节点，并连回姿态控制节点。再次修改姿态或取景后，旧的图片节点会标记 **输入已变化**。

### 姿态迁移示例

将姿态编辑器导出的人台图作为 ImageGen 的参考图，在提示词中描述要复现的机位和手脚位置，并指定角色的发型和服装。下面三张古装全身照分别使用对应行的人台图作为参考。

| 动作 | 人台姿态参考 | ImageGen 成图 |
| --- | --- | --- |
| 举手跪姿 | ![白模双膝分开跪下，左手高举，右手横在腹前](docs/images/pose-transfer/raised-reference.webp) | ![青衣女舞者双膝跪地，左手高举，右手横在腹前](docs/images/pose-transfer/raised-result.webp) |
| 侧身前倾 | ![白模侧身前倾，双臂交抱，后脚抬起](docs/images/pose-transfer/side-reference.webp) | ![靛蓝衣旅人朝左侧身前倾，双臂交抱，后脚抬起](docs/images/pose-transfer/side-result.webp) |
| 撑地坐姿 | ![白模双手撑地，一腿斜伸向前，另一腿屈膝后折](docs/images/pose-transfer/seated-reference.webp) | ![赤衣女子双手撑地，一腿斜伸向前，另一腿屈膝后折](docs/images/pose-transfer/seated-result.webp) |

<a id="previs"></a>

## 在导演台排一段戏

**高阶玩法**。当走位、视线或运镜需要提前确认时，在 3D 预演台试拍一遍。导出的图片可用于分镜构图，视频可作为视频生成的动作和运镜参考。

**进入片场。** 在画布上点 **添加节点 → 3D 预演台**，再点节点的 **打开导演台**，或双击节点进入全屏。在 **导演视角** 打开 **素材库**，添加演员和道具。选中物体后，可以移动、旋转或缩放。选中演员还可以在右侧调整体型、身高和动作。

![全屏导演台，左侧是场景清单，中间是三维片场，右侧是属性检查器，下方是时间线与导出按钮](docs/images/director-workspace.webp)

**排走位。** 在 **人物动作** 里选 **迈步行走**，点 **播放预演** 可看原地走步。要让演员走到另一处，在 **人物运动路径** 点 **绘制路径**。按住 Ctrl，用鼠标左键依次点击地面或道具表面，然后点 **完成绘制**。设定开始帧、结束帧和 **行走** 或 **奔跑**，勾选 **朝向路径**，演员就会沿路线转身。拖动时间线可以逐帧检查脚步。

![选中演员后，片场显示走位路线，属性检查器和时间线显示同一条人物路径](docs/images/director-actor-path.webp)

**测试跳跃。** 在 **人物运动路径** 中保留起点和落点两个点，选择 **跳跃**。原地纵跳可以直接点 **绘制路径**，选 **跳跃** 后点 **完成绘制**，保持起点和落点重合。试设第 24 帧起跳、第 38 帧落地，第 31 帧检查最高点。两端各留约 15 帧，方便观察摆臂、蓄力、落地缓冲。腾空超过 24 帧时按一秒的抛物线慢放。栏杆等道具不会自动改变跳跃轨迹。

**直接试拍。** 在仓库根目录执行下面两条命令，将[跑步跟拍](docs/examples/run.json)和[低栏跳跃](docs/examples/jump.json)加入同一画布。分别打开导演台，点 **播放预演**。每个示例有两个机位，跳跃的第二个机位演示原地纵跳。

```bash
drama-canvas --project ./运动练习 node add --type director --id run --title "跑步 · 12 米直道" --scene ./docs/examples/run.json
drama-canvas --project ./运动练习 node add --type director --id jump --title "跳跃 · 越过低栏" --scene ./docs/examples/jump.json
```

**编排动作。** 选中演员，在右侧 **动作关键帧** 选择动作。比如第 0 帧自然站立、第 24 帧挥手、第 48 帧回头。过渡设为 8 帧时，第 16 帧开始抬手，到第 24 帧完成。设为 0 会直接切换。点击紫色动作轨上的片段可跳回该帧修改或删除。每个镜头单独保存动作，首个动作之前沿用人物基础动作。沿路径移动时以走路或跑步为主，可把手势安排在停下后。

**运镜曲线。** 点击镜头列表中的机位，在属性检查器里选择平滑起停、匀速、缓入、缓出或保持。设置作用于当前关键帧到下一关键帧之间的区间，停在两帧之间时修改前一个关键帧的曲线。保持模式会在下一关键帧直接切换。跟随模式下，人物决定机位位置。

**构图。** 在 **导演视角** 找好拍摄角度，点 **新增机位**，画面会自动切到 **机位视角**。在时间线选帧，调整摄影机位置或目标可以设置运镜。镜头的画幅和时长在下方调整。

在可自由移动的机位视角中，用 W/S 前进后退、A/D 左右移动、Space 上升，按住左或右 Ctrl 下降，按住鼠标左键拖动旋转。松开 Ctrl 后保存这次移动。Ctrl+S 和 Ctrl+Z 仍可保存和撤销。

**走路和跑步。** 演员会根据路径长度调整步幅，起步和收步时把脚落在路径两端。转弯时支撑脚留在落脚点，身体转向下一步。跑步时后脚屈膝收起，双脚离地时重心沿弧线运动。加快速度会增大摆臂幅度，手指也会自然收拢。

切换已有机位只改变当前视图。点 **设为默认机位** 可以修改下次打开以及 CLI 未指定镜头时使用的机位。输入时长后按回车或移开焦点提交，按 Esc 取消。缩短时长会影响关键帧或人物轨道时，编辑器会先提示裁剪数量。

9:16 竖屏 PNG 和 WebM 会按目标尺寸重新渲染。CLI 导出尺寸为 720 × 1280。浏览器根据画面像素数在 720 × 1280 到 1080 × 1920 之间选择分辨率，保留取景框构图。

**导出控制素材。** 在 **输出到画布** 旁选择场景、人物遮罩或深度图，再点下方的 PNG 或 WebM 按钮。遮罩将所有可见人物合并为白色，被道具挡住的区域为黑色。深度图沿镜头朝向按 0 到 30 米线性映射，近白远黑，超过 30 米显示黑色。控制素材隐藏网格。输出类型只影响本次选择的导出，不修改镜头。带动作关键帧的工程请使用此版本的前端和服务端打开。

**把结果放回画布。** 停在要保留的一帧，点 **构图生成图片节点** 导出该帧 PNG。点 **预演生成视频节点** 导出当前镜头的 WebM。点 **保存并返回** 后，图片、视频都在独立节点中，并与来源导演台相连。再次修改场景时，之前的输出会标为 **输入已变化**。

![导演台导出的构图图片和预演视频通过连线回到画布，展开右侧导航可以定位这些节点](docs/images/node-workspace.webp)

### 五秒运镜示例

同一个石廊布景、一位演员、三个约 5 秒的一镜到底。左列是导演台导出的白模预演，右列是以对应的**整段白模视频**作为运镜和动作参考，由 MiniMax H3（Pika H3 Flex Ref2VA 6 步）生成的古装成片。点击预览图打开对应的原始视频。

| 镜头 | 导演台白模预演（WebM） | MiniMax H3 成片（MP4） |
| --- | --- | --- |
| **低机位英雄环绕** · 迈克尔·贝式弧线，从左前方掠过正面，落到右前方 | [![白模站定，摄影机以低机位绕向另一侧](docs/media/camera-moves/hero-orbit-previs.gif)](docs/media/camera-moves/hero-orbit-previs.webm) | [![石廊里，低机位镜头环绕古装旅人](docs/media/camera-moves/hero-orbit-h3.gif)](docs/media/camera-moves/hero-orbit-h3.mp4) |
| **正面缓推** · 沿同一轴线前移，从全身收至中景 | [![镜头从白模全身缓慢推近](docs/media/camera-moves/slow-push-previs.gif)](docs/media/camera-moves/slow-push-previs.webm) | [![镜头沿正面缓慢推近古装旅人](docs/media/camera-moves/slow-push-h3.gif)](docs/media/camera-moves/slow-push-h3.mp4) |
| **横向跟拍** · 人物向右行走，摄影机同速平移 | [![白模向右走，镜头平行跟拍](docs/media/camera-moves/side-track-previs.gif)](docs/media/camera-moves/side-track-previs.webm) | [![古装旅人向右穿过石廊，摄影机同步横移](docs/media/camera-moves/side-track-h3.gif)](docs/media/camera-moves/side-track-h3.mp4) |

三个镜头都在同一个[可编辑导演台场景](docs/examples/short-camera-moves.json)里。在仓库根目录把场景载入画布并导出英雄环绕。把第二条命令里的 `hero-orbit` 换成 `slow-push` 或 `side-track`，即可导出另外两个镜头。

```bash
drama-canvas --project ./五秒运镜 node add --type director --id stone-gallery --title "石廊 · 五秒运镜练习" --scene ./docs/examples/short-camera-moves.json
drama-canvas --project ./五秒运镜 director export stone-gallery --format webm --shot hero-orbit
```

### 高级示例：末班站台

镜头从站台对面的全景开始。红色旅客沿站台走来，蓝绿色的同伴向前几步，挥手迎接。摄影机沿弧线横移，再推近到站钟下的双人全身景。整个镜头 7 秒，包含两条演员路径和五个摄影机关键帧。新版分节人台的 WebM 原片由导演台以 1280 × 720、24 fps 导出，下方 GIF 由同一原片转换。

![末班站台的连续运镜与双人调度，动图来自导演台导出的完整视频](docs/media/platform-arrival.gif)

[完整运镜视频（WebM）](docs/media/platform-arrival.webm) · [可编辑的导演台场景（JSON）](docs/examples/platform-arrival.json)

想改拍这个镜头，可以在本仓库的根目录运行下面两行。第一行把布景、演员路径和摄影机关键帧一起载入新画布；第二行按场景中选定的机位导出完整视频。要先调整镜头，可用 `drama-canvas --project ./末班站台 start` 打开画布，双击导演台节点进入时间线。

```bash
drama-canvas --project ./末班站台 node add --type director --id platform --title "末班站台" --scene ./docs/examples/platform-arrival.json
drama-canvas --project ./末班站台 director export platform --format webm
```

## 让 Agent 导出图片和视频

可以直接对 Codex 说：“在这个画布里建一个 3D 预演台，拍一个两秒的侧面镜头，让演员向前走两米。把第 24 帧和整段预演导回画布，给我两个文件的路径。”

下面的命令可在一个新工程中复现这个镜头。`set-01` 是导演台节点，`lead` 是场内演员，`side` 是机位。时间线为 24 fps，帧号从 0 开始。

```bash
drama-canvas --project ./走位练习 node add --type director --id set-01 --title "走位练习"
drama-canvas --project ./走位练习 director add-element set-01 actor --id lead --name "主角" --position 0,0,0
drama-canvas --project ./走位练习 director add-shot set-01 --id side --name "侧面全景" --duration 2 --position 3,1.2,1 --target 0,0.9,1
drama-canvas --project ./走位练习 director path set-01 lead --shot side --points "0,0,0 0,0,2" --motion walk
drama-canvas --project ./走位练习 director export set-01 --shot side --format png --frame 24
drama-canvas --project ./走位练习 director export set-01 --shot side --format webm
```

每次导出返回一份 JSON。`filePath` 是生成文件的绝对路径，`node.id` 是可继续接到下游的画布节点，`asset.id` 是素材记录。把 `--motion walk` 改为 `--motion run` 可以试拍奔跑。使用 `--motion jump --start 24 --end 38` 和两个路径点可预演一次跳跃。`director resources` 可列出可用体型和姿势，`director get set-01` 可读取场景和修订号。自动渲染找不到浏览器时，给 `director export` 加 `--browser` 并传入 Chrome 或 Edge 的可执行文件路径。

![上面命令实际导出的第 24 帧，侧面机位中的演员正在迈步](docs/images/director-cli-frame.png)

### 用预演结果继续创作

可以继续对 Codex 说：“用刚导出的构图作机位参考，结合画布上选中的角色设定图生成分镜，并连接输入素材。”画布保存文件和生成依赖，实际的图像、视频或音频生成由 Codex 调用相应工具完成。

<details markdown="1">
<summary>查看短剧素材与分镜协作示例</summary>

![Codex 对话与短剧画布，包含角色设定、咖啡店场景和分镜参考](docs/images/codex-short-drama-canvas.png)

</details>

导演台移植自 [ForgeKit](https://github.com/zhangtuo723/ForgeKit/tree/73359ea26a7de851c340a87338f959923bbb7d9a/src/components/director)。

## CLI 命令参考

以下命令可由 Codex 或终端执行。示例用 `drama-canvas --project ./demo` 指定工程。使用用户目录安装时，将 `drama-canvas` 换成对应的可执行文件。

### 服务与工程

一个用户共用一个后台服务，多个工程使用同一端口，通过 `/p/<工程ID>/` 区分画布。数据库、原图和提示词保存在各自工程目录。`start` 会启动或复用服务，打开工程并返回实际 URL。首次启动时，首选端口被占用会自动选择空闲端口。

```bash
# 打开画布，自动启动或复用共享服务
drama-canvas --project ./demo start

# 第二个工程复用同一后台进程和端口
drama-canvas --project ./另一个工程 start

# 查看当前工程及所有已打开工程
drama-canvas --project ./demo status
drama-canvas projects
drama-canvas projects --tasks

# 只关闭或重开 demo，其他工程继续运行
drama-canvas --project ./demo stop
drama-canvas --project ./demo restart

# 管理共享后台服务；stop 会关闭所有工程的服务
drama-canvas server status
drama-canvas server stop
drama-canvas server start
drama-canvas server restart
```

添加节点、导入媒体等写操作以及 `view` 命令也会按需启动共享服务并打开目标工程，无需每次先执行 `start`。`inspect`、`node get` 和 `history` 在服务停止时直接读取本地工程，不会仅为查看数据而启动服务。

`status` 检查当前工程是否已打开，未打开时返回 `PROJECT_NOT_OPEN`，并通过 `serverRunning` 说明共享服务是否运行；`server status` 检查共享服务，未运行时返回 `SERVER_NOT_RUNNING`。这两种未运行状态均使用非零退出码。`projects` 列出已打开工程的路径、URL 等信息。工程的 `stop` 会释放该工程的数据库和页面连接，保留全部工程文件，并从待恢复列表中移除它；后续写操作或 `start` 可以再次打开。即使所有工程都关闭，共享进程也会保留，暂未启用空闲自动退出。

`server stop` 停止整个共享服务；已打开工程的列表保存在本机，下次 `server start` 或 `server restart` 会恢复它们。关闭 Codex 或浏览器标签页不会停止后台服务。前台运行可用 `drama-canvas --project ./demo serve`；此时 Ctrl+C 关闭整个共享服务及其所有工程连接。

共享服务的日志、访问令牌和已打开工程列表保存在 `~/.local/state/drama-canvas/`。可用绝对路径环境变量 `DRAMA_CANVAS_RUNTIME_DIR` 隔离测试或另一套服务；同一套服务的后续命令须使用相同变量。工程迁移到共享服务后，请使用 `start` 返回的新 URL。`start` 和 `restart` 会识别该工程的旧版独立服务，通过认证接口正常关闭后迁移，不会终止占用端口的无关进程。

### IPv4 与 IPv6 访问

服务默认监听所有网卡的 IPv6 地址 `::`，同一端口兼容 IPv4；不支持 IPv6 的系统会回退到 IPv4。启动后可通过 `http://127.0.0.1:4317/`、`http://[::1]:4317/` 或 `http://[本机网卡的IPv6地址]:4317/` 访问。已有工程的 `/p/<projectID>/` 路径可以原样附在这些地址后面，实际端口以启动结果为准。

外部设备可以使用画布现有功能，无需新增登录流程；消息推送、媒体播放和页面编辑均使用访问页面时的地址。CLI 的本机管理地址继续使用 `127.0.0.1`，也接受 `::1` 回环地址。跨设备连接还取决于系统防火墙与网络能否到达该端口。

## 添加、查看与更新节点

一条命令导入图片、视频或音频并添加节点，自动分配 ID、识别媒体类型、选择空白位置，图片和视频还会识别比例，返回创建的节点：

```bash
drama-canvas --project ./demo node add --file ./demo/generated/scene.png --title '草原'
drama-canvas --project ./demo node add --file ./demo/generated/voice.mp3 --title '角色配音'
drama-canvas --project ./demo node add --id voice-01 --type audio --title '待生成配音'
drama-canvas --project ./demo node add --id result-01 --type image --title '生成结果'
drama-canvas --project ./demo node update result-01 --file ./demo/generated/result.png
drama-canvas --project ./demo node update result-01 --x 800 --y 200 --width 640 --height 467
drama-canvas --project ./demo node delete result-01
```

`node add` 也支持 `--asset <素材ID>`、手动位置和尺寸。指定同名 ID 默认报错；只有明确使用 `--replace` 才完整替换旧节点。普通编辑使用 `node update`，保留未修改字段。删除节点会清理相关连线，保留媒体文件。

```bash
drama-canvas --project ./demo inspect --summary
drama-canvas --project ./demo inspect --type image --limit 20 --offset 0
drama-canvas --project ./demo node get image-1
drama-canvas --project ./demo inspect --node image-1
drama-canvas --project ./demo node versions image-1
# 用上一步返回的目标 historyId 和画布 revision 替换示例数值
drama-canvas --project ./demo node restore-version image-1 12 --revision 18
```

`node get` 与 `inspect --node` 返回目标节点、当前输入、下游 ID、素材绝对路径，以及生成时记录的输入版本。`inspect` 不带筛选时返回全部节点、依赖线、素材和 revision；服务停止后仍可读取本地工程。

所有命令默认输出 JSON。画布写操作默认只返回成功状态、revision 和本次相关信息；需要完整画布状态时加全局 `--full`。错误包含 `error`、`code` 并以非零状态退出。默认请求超时为 150000 毫秒，可用全局 `--timeout <毫秒>` 调整。

## 读取浏览器当前选择

在画布中选中一个或多个节点后，可以对 Codex 说“修改这个”或“使用选中的素材生成”。Codex 应先读取当前工程的实时选择，不按节点顺序、标题相似度或上一次选择猜测目标：

```bash
drama-canvas --project ./demo selection get
# 有多个浏览器标签页时，先确认用户指的是哪一个
drama-canvas --project ./demo selection sessions
drama-canvas --project ./demo selection get --session <sessionId>
```

`selection get` 返回工程路径、`projectId`、当前 `revision`、`sessionId`、`selectedIds`、`updatedAt`、`expiresAt` 和 `nodes`。`nodes` 中每项与 `node get` 一样，包含节点详情、当前素材绝对路径、当前输入、下游 ID 与 `generationInputs`；应据此检查当前素材、生成状态与输入版本后再操作。`selection sessions` 返回本工程的会话列表，以及各自选中 ID、更新时间、过期时间和 `active`/`expired` 状态。

画布底部工具栏的“复制选择引用”会复制工程、标签页、节点 ID 和时间信息，可粘贴给 Codex 来明确指定标签页。Codex 用该工程与 `--session` 重新读取并核对节点 ID，若实时选择与引用不同，应先确认目标。

页面每 15 秒续期，最后一次成功同步 60 秒后会话过期；关闭页面会尽力立即失效，浏览器崩溃、休眠或网络中断时由超时兜底。时间字段为 Unix 毫秒。`observedRevision` 是页面上报版本，`revision` 和节点详情来自读取时的最新工程版本。选择是短期、按浏览器标签页隔离的会话信息，不写入画布数据库或撤销历史。CLI 读取前核对工程身份；这些命令不会自动启动服务，也没有离线回退。服务未运行时，先显式 `start`，打开返回的工程 URL，再在浏览器中选中节点。

- `SELECTION_AMBIGUOUS`：有多个活跃标签页，即使其中某个没有选中节点也不能自动选另一个。列出会话，让用户确认后指定 `--session`。
- `SELECTION_UNAVAILABLE`、`SELECTION_EMPTY`：没有可用会话或未选中节点，请用户打开正确画布并选择。
- `SELECTION_EXPIRED`、`SELECTION_SESSION_NOT_FOUND`：会话过期或不存在，请返回目标标签页重新选择，再读取实时结果。
- `SELECTION_STALE`：页面版本落后，选择尚未同步；等待画布同步后重新选择，不会回退到之前的选择。
- `SELECTION_NODE_DELETED`：选择引用的节点已删除，请重新选择。不要静默忽略缺失节点或复用之前读到的 ID。

服务重启或工程关闭后，必须重新建立浏览器会话；不要把旧的会话 ID 或选择结果作为下一次“这个”的依据。选择本身不代表用户授权修改或生成，后续动作仍以用户请求为准。

## 生成依赖与任务记录

支持图片、视频和音频节点。音频可作为生成任务的输入，例如为视频提供配音或节奏参考；实际输入能力取决于生成工具。箭头从输入素材指向结果，没有“下一步”等标签。输入去重，并禁止自依赖与循环依赖。

```bash
drama-canvas --project ./demo node inputs result-01 image-1 image-2
drama-canvas --project ./demo edge add --from image-4 --to result-01
```

`node inputs` 替换全部输入，不传来源 ID 则清空；`edge add` 追加单条依赖。新建节点也可以使用 `--inputs image-1 image-2`。

生成前先设置依赖，将提示词保存到工程目录，再记录任务：

```bash
drama-canvas --project ./demo generation start result-01 --tool image_gen --prompt-file ./demo/generated/result.prompt.txt
drama-canvas --project ./demo node get result-01
```

保存 `start` 返回的 `node.data.generation.id`。Codex 读取 `generationInputs` 文件路径，交给实际可用的生成工具。生成得到真实文件后完成任务；下例的 `实际任务ID` 必须替换为本次 start 返回的 ID：

```bash
drama-canvas --project ./demo generation complete result-01 --generation-id 实际任务ID --file ./demo/generated/result.png
# 仅在生成失败时执行这一条：
drama-canvas --project ./demo generation fail result-01 --generation-id 实际任务ID --error '生成工具返回的实际失败原因'
```

任务 ID 防止较早的异步任务误写入后来启动的任务。记录包含提示词、工具名、开始和结束时间、输入节点及素材版本和输出素材。`start` 只记录“生成中”，不会调用模型。`complete` 导入真实输出，`fail` 记录失败。输入节点缺少素材、生成中、失败或已过期时，不能作为新任务的输入。

**旧脚本升级。** `generation complete` 和 `generation fail` 必须传入当次 `start` 返回的 `--generation-id`。用 `node update --file` 回填生成中的节点时也需要这个参数。普通素材替换不受影响。批量操作中完成或标记已有任务失败时需要提供 `generationId`，同一原子批次内刚启动的任务除外。

若已有真实结果，并且可以确认它使用的就是当前输入版本，可补记：

```bash
drama-canvas --project ./demo generation record result-01 --tool image_gen --prompt-file ./demo/generated/result.prompt.txt
```

`record` 使用当前时间和当前输入版本，不用于推测历史来源。旧工程没有生成记录的结果会保留“生成出处未知”，不会伪造当时的提示词或输入版本。

已记录任务的输入素材、依赖或上游生成版本变化后，下游显示“输入已变化”（`stale`），并沿依赖继续传递；不会自动重新生成。Codex 可读取状态，按用户要求重新调用工具。生成期间输入发生变化也不会被完成操作悄悄标记为最新。

## 排列与定位

```bash
drama-canvas --project ./demo layout wedding-1 wedding-2 wedding-3 --mode grid --columns 3
drama-canvas --project ./demo layout image-1 image-2 result-01 --mode dependencies
drama-canvas --project ./demo view focus result-01
drama-canvas --project ./demo view fit
```

`layout` 必须提供节点 ID，或明确加 `--all` 才排列整个画布；支持 `--gap`、`--x`、`--y`。网格排列适合成组图片，`dependencies` 按输入到输出排列。只移动指定节点，未选节点不受影响，但请为整组内容选择足够的空白区域。

`view focus <ID...>` 聚焦节点，`view fit [ID...]` 适配指定节点或全部节点。这些命令通知已连接的查看页面，不改变节点坐标，也不写入工程历史。

## 撤销、重做与恢复

```bash
drama-canvas --project ./demo history --limit 20
drama-canvas --project ./demo undo
drama-canvas --project ./demo redo
drama-canvas --project ./demo restore 12
```

`restore` 的参数是 `history` 返回的历史条目 ID，不是 revision。最多保留 100 个画布快照，包含节点、布局、依赖和生成记录。撤销后再编辑会建立新分支并清除后续重做记录；恢复旧快照也会产生新的画布版本。删除节点、撤销和历史裁剪都不删除原始媒体文件。历史只从此次升级后开始记录，不能还原升级前未保存的操作。

## 媒体导入与旧素材优化

```bash
drama-canvas --project ./demo asset import ./demo/generated/scene.png
drama-canvas --project ./demo asset optimize
drama-canvas --project ./demo asset optimize asset_素材ID
```

导入支持 PNG/JPG/WebP/GIF/AVIF/MP4/WebM/MOV，以及 MP3/WAV/M4A/AAC/OGG/OGA/Opus/FLAC 音频，检查实际格式、解码有效性和扩展名。原文件通过流式复制进入 `assets/`，按内容去重且不覆盖已有素材。图片记录尺寸与方向，生成最大 480px 的 WebP 缩略图；视频记录尺寸和时长；音频记录时长、采样率、声道数和编码。图像最多 1 亿像素，音视频解码校验最多 120 秒。音视频在画布中的播放能力取决于浏览器编码支持。

音频以独立卡片显示标题和时长，支持播放、暂停、拖动进度、调节音量及重新加载。可用 `inspect --type audio` 筛选音频节点；更新、依赖连线、生成记录、移动、删除、撤销和重做与其他媒体节点一致。

`asset optimize` 为旧素材补充元信息和图片缩略图，不传 ID 时处理全部素材；保留原图。动图缩略图使用静态首帧。工程升级不会重新生成媒体，也不会自动补写未知的生成出处。

## 工作目录与批量操作

工程目录包含 `canvas.sqlite`、`assets/`、`thumbnails/`。生成源文件与提示词也应保存在工作目录，例如 `generated/`。共享服务的 `server.json`、`server.lock`、`server.log` 和 `projects.json` 位于用户级 `~/.local/state/drama-canvas/`，无需随工程分发。每个已打开工程仍会写入自己的 `.server.json` 和 `.server.lock`，用于身份识别并防止旧版服务同时打开该工程；工程中的 `.server.log` 可能是旧版遗留日志。共享运行文件及工程运行文件都不应提交版本控制，尤其不要公开其中的访问令牌。完整备份时先用 `--project <目录> stop` 关闭目标工程，再复制整个工程目录，避免遗漏 SQLite WAL 中的数据；其他工程可继续使用。

`apply --file operations.json` 提交一个原子批次。优先使用 `node.create` 新建、`node.patch` 局部更新；`node.put` 是显式完整替换，需要保留所有未打算清除的字段。批次包含读取到的 `revision` 和唯一 `requestId`；冲突后重新读取并协调，结果未知的重试使用同一请求 ID 和相同内容。最近 500 条请求保存幂等记录，同一 ID 不能用于不同操作。完整示例见插件 Skill。

## 数据库读取异常

遇到 `SQLITE_IOERR_READ` 或 `SQLITE_IOERR_FSTAT` 时，状态、素材和历史的只读查询会在事务外尝试更换连接，并检查数据库完整性后重读一次；每个工程的重连尝试至少间隔 5 秒。恢复时要求原数据库存在，不执行建库或迁移，不删除 WAL 文件，也不重放失败的写入。

页面只有在消息连接正常且实际读到画布后才显示“已同步”。读取失败会保留上次显示的节点，按 1、2、4、8、16、30 秒的间隔重试，后续最多每 30 秒一次。工程关闭后会断开 SSE，按 5、10、20、30 秒的间隔只读检查原工程是否重新可用；同一工程重新打开后会自动恢复页面、消息订阅和定位指令，不会通过探测自动打开工程。关闭页面会停止所有重试。一个工程异常不会阻断 `projects` 列表或其他工程访问。日志中的 `database_recovered`、`database_recovery_failed`、`database_request_failed` 会记录工程、操作、错误码及时间。

持续报错时先确认磁盘及工程路径可用，再用 `--project <目录> restart` 重开目标工程。移动、替换或恢复工程文件前应先关闭该工程。写入报错后先核对同步后的实际结果；需要重试批次时使用原 `requestId` 和相同操作内容。

<a id="support"></a>

## 帮助与反馈

画布右上角的 **帮助与反馈** 菜单提供下方入口，窄屏下点击问号即可打开。首次在导演台或姿态编辑器里成功导出并返回画布时，会显示一次可关闭的 Star 提示。提示状态保存在当前浏览器的本地存储中，清除站点数据或更换端口后可能再次出现。

刚开始用幕间？跟着[短剧制作教程](#short-drama)完成一个场景，或直接试试 [3D 运镜预演](#previs)。想看看最近增加了哪些功能，可以查阅[更新日志](https://github.com/zhangtuo723/drama-canvas/blob/main/CHANGELOG.md)。

[加入 Telegram 交流群](https://t.me/+GrDoZ68LCWxmNTNl)，和其他创作者交流画布用法、分享分镜和 3D 预演经验。

GitHub 上提交的反馈会公开显示。请先移除截图和日志里的私人素材、本地路径、账号和密钥。

- [报告问题](https://github.com/zhangtuo723/drama-canvas/issues/new?template=bug_report.yml)　写下操作步骤、预期效果和实际发生的情况。
- [提出功能建议](https://github.com/zhangtuo723/drama-canvas/issues/new?template=feature_request.yml)　说说你在做什么，哪一步最想改进。
- [分享你是怎么发现幕间的](https://github.com/zhangtuo723/drama-canvas/issues/new?template=discovery.yml)　这份问卷完全自愿。

如果幕间帮你完成了创作，欢迎到 [GitHub 仓库](https://github.com/zhangtuo723/drama-canvas) 点一下 **Star**。

## 源码开发

修改 CLI 或画布前端时，在源码仓库目录中执行：

```bash
npm install
node src/cli.js --project ./demo start
```

`npm install` 的 `prepare` 脚本会自动构建前端。后续修改前端代码后再执行 `npm run build`；这属于源码开发流程，普通插件用户无需操作。

```bash
# 运行测试
npm test

# 构建后，用本机 Chrome 或 Edge 验证画布、版本和任务中心。可设置 CHROME_PATH
npm run test:canvas
npm run test:director

# 制作包含 CLI 和前端的安装包，打包时自动构建
npm pack
```

CLI 与插件的发布和更新方式见 [发布说明](docs/PUBLISHING.md)。
