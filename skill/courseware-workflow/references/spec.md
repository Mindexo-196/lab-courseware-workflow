# Lab 课件设计、数据契约与图表规范

> 版本：5.0（合并原 `CST/SKILL.md`、`CST/CONTENT.md` 与 `diagram-design.md`）  
> 唯一骨架：`assets/TEMPLATE.html` ｜ 唯一任务状态：`runs/<task-id>/live.json`

---

## 1 文件契约与单一真源

| 产物 | 负责 | 不负责 |
| --- | --- | --- |
| `live.json.deck` | 元数据、学习目标、逐屏数据、交互实例、来源与页面级 CSS | 脚本、最终 DOM |
| `references/spec.md` | 设计规则、数据契约、交互/图表规范与验收门禁 | 具体课程文案 |
| `assets/TEMPLATE.html` | 舞台、Lab 主题、8 种屏型、组件与运行时 | 课程数据与报告 |
| `content_<slug>.md` | 页面矩阵、交互索引、来源与验收摘要 | 重新定义正文 |
| `<slug>.html` | 最终离线双语交互单页产物 | 规范真源 |

基本原则：
1. Builder 只填槽，不临时发明新结构；主题固定为 `lab`。
2. 不允许远程字体、CDN 或在线运行时。
3. 全局通用样式内联于 `assets/TEMPLATE.html`；页面专属 CSS 写入 `live.json.deck.style_overrides`（字符串数组，禁止 `</style>`，选择器限定到当前页）。
4. 已有原件通过 `cli.mjs init --source-html <path>` 登记为 `copy-on-write`，原文件只读，扩展模块（侧栏、面板、运行时）以独立模块装配，不直接修改源 HTML。

---

## 2 页面、字体与样式规范

- **标准舞台与矢量缩放**：页面采用 `body.split-main-mode` 与 `.courseware-viewport`（`aspect-ratio: 16 / 9; container-type: size; --u: clamp(0.42px, min(calc(100cqw / 1920), calc(100cqh / 1080)), 1.6px)`）进行等比矢量缩放，不依赖整页 `transform: scale()`；每屏为一个不嵌套的 `section.slide`。
- **顶栏与底栏骨架**：
  - 顶栏 `.topbar`：包含 `#sceneLabel`（章节/屏数指示）、`Aa` 字号滑块（`#fontSize`，`85%–130%`，联动 `--font-scale`）与 `#langBtn`（中/英切换）。
  - 底栏 `.bottombar`：包含 `#sceneName`（当前屏双语标题）、`#pageFoot`（`01 / NN`）、`#progressBar` 进度条与 `#prevSlide` / `#nextSlide` 翻页按钮。
- **双语页眉与正文切换**：非封面屏统一使用 `.header-zh` 与 `.header-en`（内含 `.eyebrow`、`h1`、`p.lead`），行内双语使用 `.inline-zh` / `.inline-en`（或 `.zh` / `.en`），由 `html[data-lang="en"]` 控制显隐。
- **字体令牌与 `--font-scale: 1.08`**：
  - `--serif: "Noto Serif SC", "Songti SC", serif`（封面与页标题）
  - `--sans: "MiSans", "Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`（正文）
  - `--mono: "Cascadia Mono", "SFMono-Regular", Consolas, monospace`（数据与控制）
- **全局字号联动**：所有文本、标签、控件与面板必须使用 `calc(... * var(--u) * var(--font-scale))` 或 `calc(... * var(--font-scale))`，容器禁止写死固定 `px` 高度（统一 `height: auto`），防止 `130%` 缩放下裁剪。
- **零内联样式**：禁止在 HTML 模板及 JS 模板字符串中拼接 `style="..."` 属性；动态分组、连通分量或状态着色统一使用预定义 CSS 类（如 `.st-c0`–`.st-c5`）。
- **Lab 配色**：背景 `#dfe9e3` 配合浅绿玉毛玻璃面板（`--glass` / `--glass-strong` / `--glass-soft`），`--accent: #066B5B`（交互强调）、`--mint: #087A63`（正确）、`--coral: #a74430`（风险）、`--cyan: #176e8f`（对照）、`--violet: #6654a4`（分类）。禁止用白色背景表示选中态；状态不能只靠颜色表达。

---

## 3 八种屏型与逐屏数据

| 屏型 | 用途 | 必须槽位 |
| --- | --- | --- |
| `screen-cover` | 封面 + 视觉 | `visual_html` |
| `screen-text` | 单栏正文 | `title`、`title_en`、`body_html` |
| `screen-split` | 双栏图文 | `left_html`、`right_html`（两列均有内容） |
| `screen-table` | 表格主导 | `body_html` 内含语义表格 |
| `screen-figure` | 图形或多控件实验台 | `body_html` 或对应交互主体 |
| `screen-widget` | 单个标准交互面板 | `body_html` 与唯一 `widget`（不嵌套同类根） |
| `screen-summary` | 链条、卡片或总结 | `body_html` |
| `screen-quiz` | 练习与自测 | `.quiz-q` 结构与唯一 `widget` |

元数据 `live.json.deck.metadata` 必须包含：`course`/`course_en`、`chapter`/`chapter_en`、`part`/`part_en`、`range`/`range_en`、`deck_title`/`deck_title_en`、`deck_sub`/`deck_sub_en`、`date`、`members`/`members_en`、`deck_version`。可选字段 `discipline`（如 `cs` / `math` / `physics` / `chemistry` / `biology` / `history` / `literature` / `economics` / `general`）用于标识学科领域。

双语规范：中文默认，英文完整切换；标题、眉标、导语、注释、导航及 3D 状态提示/canvas `aria-label` 同步更新；一屏只表达一个主要判断，事实与推断分开标注。适用全学科（数理化生、文史哲、经管、医学与计算机等）。

---

## 4 动效、3D 视口与交互组件

### 4.1 动效与静态降级
- 文字入场动效统一使用纯 `opacity` 淡入（`cwTextFadeIn`），禁用垂直位移动画，防止与上方标题/控件遮挡。
- 所有内容在 1.8s 内完成落位，尊重 `prefers-reduced-motion`；无 JS 时首屏、正文、表格与初值完整可读。

### 4.2 交互组件与跨学科通用原语
- 注册方式：`CW.define(name, build)`；内置组件键：`bits · quiz · slider · table · svg · algo · stepper · three`；组合交互族：`chart · flow · terminal · neural-network · linked-lab`。
- **四大跨学科通用教学原语**：
  1. **文本批注原语**（`.concept-annotated` + `.hl-mark`）：适配人文、历史、法学、外语精读与概念辨析。
  2. **参数实验台原语**（`slider` + `table` + `chart`）：适配物理/化学实验、经济学模型、统计学分布。
  3. **时空与因果图谱原语**（`svg` `single-fill` + 时间轴）：适配历史演进、生物代谢通路、工艺流程与组织架构。
  4. **通用分步推演器（`stepper`）**：通过 `[data-step-item]` 与可配置 `[data-step-tab]` / `[data-step-panel]` 面板，支持数学证明（`推导/公式/几何`）、化学反应（`配平/守恒/机理`）、历史演变（`事件/史料/影响`）或 CS 算法（`STATE/Python/UML`）等多学科步进演示。
- 每个交互根必须有唯一 `data-iw-id`，不得嵌套在另一个 `data-iw` 内，支持键盘操作、静态初值与复位。
- 每个交互屏必须声明 `linked_state` 与至少两项 `linked_components`（及至少 2 个用户可操作控件）；任一输入变化同步更新至少另一个可见表示。
- **表格交互**：只保留一层 `.ix-table-wrap` 外框；`.table-scroll` 与 `.ix-detail` 为内部双区（`gap: 0`），详情区不绘制独立边框、圆角、背景模糊或阴影。
- **终端/滚动面板**：外层 `data-terminal-pane`（`min-height:0; max-height:100%; overflow:hidden`），滚动区 `data-terminal-scroll`（`overflow-y:auto`），底部固定区 `data-terminal-fixed`（不随输出推出视口）。

### 4.3 3D 视口、算法轨迹与打乱约束
- **3D 视口防遮挡**：在 `position: absolute; inset: 0` 的 3D 视口（`.algo-voxel-viewport`）上方放置流内交互控件时，外层 `.drawer-dock` 设 `position: relative; z-index: 30; pointer-events: none`，按钮 `.drawer-pull` 设 `position: relative; z-index: 31; pointer-events: auto`。
- **3D 关系网络（`workflow-network`）**：使用 `MeshBasicMaterial` 平涂且不加灯光；支持拖拽旋转、滚轮缩放、方向键、复位与可暂停自动环绕；分层网络可用 `data-network-orbit-range` 限制环绕角度，标签放在画布外固定 HTML 标签带。
- **3D 迷宫与生命游戏**：3D 迷宫打乱必须保证起点到终点可解；3D 生命游戏保持约 `70%` 容量密度（如 `88/125` 体素）与 `S5-10/B6-8` 演化规则。
- **排序轨迹与抽屉**：排序轨迹需带 `#00` 初始编号、重复下标与同列净移位指示；平移动画仅在单步点击（含 210ms 防抖）或 `≤3×` 自动播放时触发。右栏默认收起，支持 `C`/`Esc` 快捷键；图与矩阵类提供 `STATE / Python / UML` 三标签切换并保持 `Python 3` 实时行号高亮。
- **图算法打乱**：仅随机边权或起点，禁止打乱平面节点坐标。

---

## 5 图形、架构图与文字概念页

### 5.1 交互 SVG 与图/矩阵绘制
- 教材类交互 SVG 默认声明 `data-flow-highlight="single-fill"`：任一时刻仅一个 `[data-flow-node]` 为 `.is-on`，填充固定为 `#EFFF54`（文字保持深色），同步更新 `[data-flow-title]` 与 `[data-flow-detail]`；节点无论是否选中均无轮廓描边，不得使用 `<title>`（改用 `aria-label` + `<desc>`）或透明热区；时间线里程碑使用带填充几何图形。
- **图与矩阵绘制规范**：
  - **拓扑去交叉**：禁用易产生跨行折返斜线的矩形网格，采用无交叉平面拓扑。
  - **有向/无向严格区分**：无向图不画箭头；有向图箭头精确止于节点外缘，带权边常驻可读权值胶囊。
  - **因果显性化**：支持连通分量包络、闭环路径描红以及图与距离矩阵双联动。

### 5.2 架构与神经网络图选型
- 先判读者任务（理解原理 / 调试实现 / 论文展示 / 比较结构 / 数值趋势），再选图表。
- 主模块通常 5–7 个，复杂图用“总览 → 选择模块 → 局部展开”，不混用模块/层/算子/神经元粒度，避免全连接“毛线球”；每层标明角色与关键张量 shape，2D 默认，提示词遵循“主体 → 顺序 → 标注 → 风格与方向”四段式。

### 5.3 文字概念页（批注式讲义）、封面视觉与荧光笔
- 封面 `screen-cover` 右侧使用 `.cover-visual`（2×2 指标格 `<div><b>...</b><span>...</span></div>` + 全宽 `<svg>` 主题结构图）。
- 文字概念页使用 `.concept-annotated` + `.concept-layout-b`（左侧 `.concept-margin-index` 页边索引 + 中央 `.concept-main-copy` 主线正文与 `.concept-callout` + 右侧 `.concept-example-rail` 案例/对照栏），不回退为五等分卡片。
- 案例/实验选项卡使用 `.ethics-lab`（`.ethics-tabs` `[data-case-id]` + `[data-case-panel]`），测验使用 `.quiz-panel`（`.quiz-option[data-answer="true|false"][data-explain][data-explain-en]` + `.quiz-answer`）。
- 重点句荧光笔 `.hl-mark`（最多两处、每处中文约 ≤22 字）：使用 `display:inline-block; white-space:nowrap`，`background-image` 从 `#DDFF50` 到 `#AEE037` 沿 `marker-sweep`（`0.82s`）扫入，中英文模式下均须保证单行不拆块（`getClientRects().length === 1`）。

---

## 6 交付与验收门禁

- **交付目录**：`courseware/<slug>/` 下输出 `content_<slug>.md`、`content_<slug>.json`、` <slug>.html`。
- **双分册与去品牌化**：扩缩案例同步更新主课件统计、跳转偏移与交互索引返回锚点；面向用户的文案与元数据去除第三方品牌及版权表述。
- **状态闭环**：交付前同步刷新 `live.json`、`memory.json`、交付 JSON 与 SHA-256 校验，并从会话日志 `transcript.jsonl` 汇总写入真实 `input / cache_read / output` Token 数据。
- **验收清单**：静态检查（无重复 ID、无残留标记、无 `style=`、无本地绝对路径、离线零远程依赖）+ 通过 `chrome-devtools` MCP 验证真实浏览器渲染、双语切换、溢出与交互状态。

---

## 7 多端导出与 PPTX 双向转换契约

- **高保真原生可编辑导出（`cli.mjs export --format pptx`）**：
  - `1920 × 1080` 舞台等比映射到 `13.333 × 7.5 in` 宽屏画布，配色与结构严格对齐蒸馏版 `split-main-mode`（`#DFE9E3` 底色、胶囊顶栏、进度底栏、封面 2×2+路径图、三栏批注讲义与 `#DDFF50` 荧光高亮、左右交互表格+详情面板、`#EFFF54` 单填充矢量流程图、选项卡与三列总结卡）。
  - **双语分离与换行**：PPT 正文默认剥离 `.inline-en`/`.en` 仅保留纯净中文（英文对照与交互直跳链接写入讲者备注 Notes），并支持 `<br>` 原生换行。
  - **交互全状态展开**：当未提供 `--shots` 截图目录时，对 `.ix-table-wrap`、`.flow-layout`、`.ethics-lab`（含嵌套 `.quiz-panel`）及 `stepper` 自动按状态逐页展开为连续幻灯片，确保所有点击可见内容均可在 PPTX 中直接阅读与演示。
  - **四层动画与转场保留**：
    1. **幻灯片切换动画**：每页注入 `<p:transition spd="med" advClick="1"><p:fade thruBlk="0"/></p:transition>` 平滑淡入过渡。
    2. **单页点击分步动画**：严格遵循 PowerPoint OOXML 规范（`grpId="0"`、`prevCondLst`/`nextCondLst` 与 `<p:bldLst>`），第 1 步主内容自动出现（`nodeType="afterEffect"`），后续分步卡片/解析由鼠标单击触发（`nodeType="clickEffect"`、`delay="indefinite"`），同时保留 `.hl-mark` 荧光擦除（`wipe(right)`）。
    3. **交互步进拆帧**：配合浏览器截图 `<slideId>-step-*.png` 传入 `--shots <dir>`，可嵌入连续截图幻灯片。
    4. **本地锚点直跳**：交互页右上角附带 `交互 HTML ↗`（`<slug>.html#<slideId>`）超链接及双语讲者备注。
  - **视觉验收**：导出后可通过本机 PowerPoint COM（`Presentations.Open` + `Export(..., "PNG", 1920, 1080)`）检查 `SlideShowTransition`、`TimeLine.MainSequence` 触发序列及逐页 PNG 是否有溢出或错位。
- **逆向导入（`cli.mjs import --pptx`）**：
  - 解析 `ppt/slides/slide*.xml`、原生表格、关联图片及 `<p:timing>` 动画节点，自动推断 `screen-*` 屏型并回填 `.enter .d1`–`.d6` 动效类，生成符合 `live.schema.json` 的初始 `live.json`。
