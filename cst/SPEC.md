# Lab 课件设计、数据契约与图表规范

> 版本：3.2.1（统一 CST 三真源：`cst/CONTENT.md`、`cst/SPEC.md`、`cst/TEMPLATE.html`）  
> 唯一骨架：`cst/TEMPLATE.html` ｜ 唯一任务状态：`runs/<task-id>/live.json`

---

## 1 文件契约与单一真源

| 产物 | 负责 | 不负责 |
| --- | --- | --- |
| `live.json.deck` | 元数据、学习目标、逐屏数据、交互实例、来源与页面级 CSS | 脚本、最终 DOM |
| `cst/SPEC.md` | 设计规则、交互/图表规范与验收门禁 | 具体课程文案 |
| `cst/CONTENT.md` | 逐屏数据契约、屏型槽位与双语结构 | 样式实现 |
| `cst/TEMPLATE.html` | 舞台、Lab 主题、8 种屏型、组件与运行时 | 课程数据与报告 |
| `content_<slug>.md` | 页面矩阵、交互索引、来源与验收摘要 | 重新定义正文 |
| `<slug>.html` | 最终离线双语交互单页产物 | 规范真源 |

基本原则：
1. Builder 只填槽，不临时发明新结构；主题固定为 `lab`。
2. 不允许远程字体、CDN 或在线运行时。
3. 全局通用样式内联于 `cst/TEMPLATE.html`；页面专属 CSS 写入 `live.json.deck.style_overrides`（字符串数组，禁止 `</style>`，选择器限定到当前页）。所有样式保持单一扁平结构，禁止重复注入同一规则块，禁止使用 `!important` 补丁式覆盖。
4. **双分册按需装配**：当交互案例 ≥ 10 个时，采用主概念讲义（`split-main-mode`）+ 独立交互索引（`companion-index-mode`）双文件模式；两份 HTML 各自仅打包本分册用到的样式与运行时，禁止跨文件残留未用 CSS/JS。
5. 已有原件通过 `cli.mjs init --source-html <path>` 登记为 `copy-on-write`，原文件只读，扩展模块（侧栏、面板、运行时）以独立模块装配，不直接修改源 HTML。

---

## 2 页面、字体与样式规范

- **标准舞台与容器查询矢量缩放**：页面采用 `body.split-main-mode`（或索引页 `body.companion-index-mode`）与 `.courseware-viewport`（`aspect-ratio: 16 / 9; container-type: size; container-name: courseware; --u: clamp(0.56px, min(calc(100cqw / 1920), calc(100cqh / 1080)), 1.65px)`）进行零 `transform: scale()` 等比矢量缩放；三行流式舞台（`grid-template-rows: auto minmax(0, 1fr) auto`）确保顶底栏不遮挡正文；宽屏下（`min-width: 1021px and min-height: 580px`）视觉主导页（封面/流程图/趋势图/实验台）经 `:has(...)` 自动撑满 100% 高度；窄屏断点 `1020px` / `760px` 自动重排为双列/单列，打印态 `@media print` 还原 `1920×1080` 分页；严禁老式 `.stage` `width: var(--w)` / `transform-origin` / JS `transform: scale()` 位图缩放与 `.slide` `transform: scale(.995)`；每屏为一个不嵌套的 `section.slide`。
- **顶栏、底栏与双分册伴生导航**：
  - 顶栏 `.topbar`：包含 `#sceneLabel`（章节/屏数指示）、`Aa` 字号滑块（`#fontSize`，`85%–130%`，联动 `--font-scale`，持久化键名使用跨学科通用名 `courseware-font-scale`）与 `#langBtn`（中/英切换）；双分册主讲义顶栏附带圆形 `#indexBtn` + Tooltip 跳转独立交互索引。
  - 底栏 `.bottombar`：包含 `#sceneName`（当前屏双语标题）、`#pageFoot`（`01 / NN`）、`#progressBar` 进度条与 `#prevSlide` / `#nextSlide` 翻页按钮。
  - 独立交互索引侧栏（`companion-index-mode`）：配备 `248px` 悬浮圆角侧边栏，支持 `S` 快捷键与左缘 `10px` 悬停唤出，内含实时双语搜索、可配置学科分类手风琴折叠、当前页高亮与 `CONTENT` 原生锚点返回主讲义。
- **双语页眉、正文与 SVG 同步**：非封面屏统一使用块级 `.header-zh` / `.header-en`（内含 `.eyebrow`、`h1`、`p.lead`），行内双语统一使用 `.inline-zh` / `.inline-en`，SVG 文本与动态标签使用原生 `[data-lang-zh][data-lang-en]` 并可通过 `window.CW.onLangChange(fn)` 订阅语言切换（废弃 `.zh` / `.en` 与 `.intro-merged`）。**双语纯净红线**：中文模式下严禁残留未翻译英文界面/硬件标签，英文模式下严禁残留中文字符。
- **字体令牌与 `--font-scale: 1.08`**：
  - `--serif: "Noto Serif SC", "Songti SC", serif`（封面与页标题）
  - `--sans: "MiSans", "Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`（正文）
  - `--mono: "Cascadia Mono", "SFMono-Regular", Consolas, monospace`（数据与控制）
- **全局字号联动**：所有文本、标签、控件与面板必须使用 `calc(... * var(--u) * var(--font-scale))` 或 `calc(... * var(--font-scale))`，容器禁止写死固定 `px` 高度（统一 `height: auto`），防止 `130%` 缩放下裁剪。
- **零内联样式**：禁止在 HTML 模板及 JS 模板字符串中拼接 `style="..."` 属性；动态分组、连通分量或状态着色统一使用预定义 CSS 类（如 `.st-c0`–`.st-c5`）。
- **经典 Lab 统一配色与主题适配 M2 精密仪器实验台**：
  - 全套课件采用统一的 Lab 浅绿玉色系：背景 `#dfe9e3`，`--ink: #10251f`、`--accent: #066B5B`（交互强调）、`--mint: #087A63`（正确）、`--coral: #a74430`（风险/信号脉冲）、`--cyan: #176e8f`（对照）、`--violet: #6654a4`（分类）。
  - 五区实验台（`.lab`）采用 **Lab 主题适配版 M2 精密仪器语言（柔和发丝描边版）**：外框 `10px–12px` / 控件 `6px–8px` 柔和圆角、`0.75px` 发丝细描边（`--inst-bw: 0.75px`，`--inst-line: rgba(16,37,31,.08)` / `--inst-line2: .14`）、冷润浅玉底板（`--inst-bg: #eef4f1`）、极浅玉白模块卡（`--inst-surface: #f7fbf9`）与深松墨绿嵌入式 LCD 读数槽（`--inst-lcd-bg: #10251f`，薄荷绿 `#5ee6b8` 就绪 / 荧光黄绿 `#e8ff6b` 活跃 / 珊瑚橙 `#f08a6c` 预警），兼顾精密仪器质感与外围绿玉阅读层的视觉统一。
  - **清晰度红线**：含文字的 Lab 面板（`.toolbar` / `.lab-view` / `.footer-card` / `.content-panel` / 侧栏）**禁用 `backdrop-filter`**，避免高 DPI 缩放下文字重采样发虚。
- **页面填充与信息密度规范**：
  - **画面填充比例**：概念阅读页四周保持约 5% 屏宽的呼吸留白；交互实验台极限压缩顶栏（28px 统一控件高）、页眉（两行，标题与单行导语同行对齐）与边距，将 **70% 以上**画面面积让给主演示画布。
  - **非实验台页面自然留白与双栏图表铺满**：除五区实验台（`.lab`）外，概念/双栏/流程图/总结页禁止强制 100% 纵向拉伸，交互框与文本框须贴合内容容量并保留约 25%–30%（即约 70% 页面自然填充）的呼吸留白；双栏对照页（`screen-split`）中的直角坐标系或对比 SVG 宜采用宽幅 `viewBox`（如 `760×335`）并避免过严的 `max-height` 限制，使图表铺满白色图框、消除图表框与底部指标卡之间的空白带。
  - **单屏信息上限**：一屏只表达 1 个核心判断；封面左文右图（2×2 指标格 + 主题图，英文标题自动收紧防撑破）；批注式概念页固定 3 栏（约 `1 : 2.5 : 1.7`，左 4 条路标 + 中 1 主判断/2 要点/1 迁移带 + 右 2 辅助卡，荧光笔 ≤2 处）；交互对照表控制在 **5–8 行、3–5 列**（单元格仅放关键词，详情在右栏按需展示）；问题分析链固定 5 步，案例拆解与索引分类固定 4 列，总结页固定 5 卡 + 1 收束句。
  - **防拥挤与防溢出**：实验台代码追踪、流程图与背景简介默认折叠在右侧抽屉，画布外仅常驻 3 个关键指标与 1 句单步解释；英文模式下自动收紧标题、正文与栏间距；窄屏自动减列（5→2→1），绝不硬挤裁字。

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
- 文字入场动效统一使用纯 `opacity` 淡入（`cwTextFadeIn`），彻底废弃垂直位移动画（如 `titleRise`），防止与上方标题/控件遮挡。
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
- 内置双 Tab 测验（`[data-quiz-tabs]`）与场景决策选择器（`[data-scenario-picker]`），支持跨学科概念检验与方案权衡。
- **实验台五区紧凑装配（`.lab`）**：
  1. **两行紧凑页眉**：`eyebrow` 占首行，`h1` 与单行 `lead` 基线对齐。
  2. **三段式 `.toolbar`**：控制按钮 + `1×–30×` 速度滑块 + 三等分单行 `.metric-strip`（超长值中间省略并附 `title` 完整提示）。
  3. **主画布 + 框内拉出抽屉**：右侧抽屉默认收起，通过 `.drawer-pull`（`C` / `Esc` 快捷键）拉出，提供 `STATE / Python 3 / UML`（或其他学科自定义三标签）切换，代码标签按 `#@0..#@4` 锚点实时行号高亮。
  4. **底部 `STEP EXPLANATION`**：单步文字解释条（含追踪 HUD 状态读数）。
  5. **`footer-card`**：不变量总结 + 10 关键帧摘要 + 可点击来源外链。
- **表格交互**：只保留一层 `.ix-table-wrap` 外框；`.table-scroll` 与 `.ix-detail` 为内部双区（`gap: 0`），详情区不绘制独立边框、圆角、背景模糊或阴影。
- **终端/滚动面板**：外层 `data-terminal-pane`（`min-height:0; max-height:100%; overflow:hidden`），滚动区 `data-terminal-scroll`（`overflow-y:auto`），底部固定区 `data-terminal-fixed`（不随输出推出视口）。

### 4.3 高阶可视化防混淆、3D 视口与打乱约束
- **增长曲线与对比图**：支持线性 / `log₂` 双刻度切换，所有曲线共用同一原点，右侧/曲线标签防重叠布局，超量程曲线在顶部明确标注截断值。
- **排序追踪与克制动效**：元素需带 `#00` 初始编号、重复值下标（如 `2a/2b`）、同列净移位指示（`+k→ / ←k / ±0`）与顶部 `origin-strip-bar` 对照带；平移动画仅在单击“下一步”（含 `210ms` 防抖）或 `≤3×` 自动播放时触发，高速播放直切状态不拖影。
- **3D 视口防遮挡**：在 `position: absolute; inset: 0` 的 3D 视口（`.algo-voxel-viewport`）上方放置流内交互控件时，外层 `.drawer-dock` 设 `position: relative; z-index: 30; pointer-events: none`，按钮 `.drawer-pull` 设 `position: relative; z-index: 31; pointer-events: auto`。
- **3D 关系网络（`workflow-network`）**：使用 `MeshBasicMaterial` 平涂且不加灯光；支持拖拽旋转、滚轮缩放、方向键、复位与可暂停自动环绕；分层网络可用 `data-network-orbit-range` 限制环绕角度，标签放在画布外固定 HTML 标签带。
- **3D 迷宫与生命游戏**：3D 迷宫打乱必须保证起点到终点可解；3D 生命游戏保持约 `70%` 初始容量密度（如 `88/125` 体素）与 `S5-10/B6-8` 演化规则。
- **图算法打乱**：仅随机边权或起点，禁止打乱 10 节点无交叉平面拓扑坐标。

### 4.4 双语纯净度、初学者解说与实验台标准件
- **双语纯净度**：中文模式下页眉、按钮、SVG 面板、抽屉不得残留英文标签（专有缩写如 CPU/LIFO 除外）；英文模式下交互画布与抽屉不得残留中文。SVG `<text>`、`<pre>` 与 JS 动态内容必须使用 `data-lang-zh` + `data-lang-en` 成对属性，或通过 `window.CW.onLangChange(fn)` 在切换时重绘；仅有其一视为错误。
- **显隐权重**：作者样式不得以 `display` 覆盖 `.inline-zh/.inline-en/.header-*`；需要块级布局时对外层容器设置，不要对双语 `span` 本身设 `display`。
- **初学者三段式解说**：实验台 `.step-explanation` 默认按「① 发生了什么 → ② 为什么这样做 → ③ 一句话记住」书写，面向零基础读者用日常类比而非术语堆叠。
- **实验台标准件**：画布头尾与容器用 `.lab-canvas-head` / `.lab-svg-wrap` / `.lab-canvas-foot`，抽屉容器用 `.lab-drawer-card`，参数/寄存器用 `.state-grid > .state-cell`（2×2），步骤代码用 `ol.code-steps > li.is-active`，状态用 `.status-badge[data-state="ok|warn"]`；多题组自测用 `[data-quiz-tabs]`，场景选型用 `[data-scenario-picker]`；优先使用这些内置件，减少 `style_overrides`。
- **浏览器验收防假阳性**：断言必须同时校验目标元素存在与有效状态变化（如数值 > 0 或文本确由 A 变 B），禁止仅用 `!== 初始值`；建议追加中英互扫（中文模式扫英文残留、英文模式扫中文残留）。

---

## 5 图形、架构图与文字概念页

### 5.1 交互 SVG 与图/矩阵绘制
- 教材类交互 SVG 默认声明 `data-flow-highlight="single-fill"`：任一时刻仅一个 `[data-flow-node]` 为 `.is-on`，填充固定为 `#EFFF54`（文字保持深色），同步更新 `[data-flow-title]` 与 `[data-flow-detail]`；节点无论是否选中均无轮廓描边，不得使用 `<title>`（改用 `aria-label` + `<desc>`）或透明热区；时间线里程碑使用带填充几何图形。
- **图与矩阵绘制规范**：
  - **10 节点无交叉平面拓扑**：禁用易产生跨行折返斜线的矩形网格，采用预布局的无交叉平面拓扑。
  - **有向/无向严格区分**：无向图不画箭头；有向图箭头精确止于节点外缘，带权边常驻可读权值胶囊。
  - **因果显性化**：Kruskal 等最小生成树支持连通分量包络与闭环路径描红；Floyd 等最短路径支持图与距离矩阵双联动。

### 5.2 架构与神经网络图选型
- 先判读者任务（理解原理 / 调试实现 / 论文展示 / 比较结构 / 数值趋势），再选图表。
- 主模块通常 5–7 个，复杂图用“总览 → 选择模块 → 局部展开”，不混用模块/层/算子/神经元粒度，避免全连接“毛线球”；每层标明角色与关键张量 shape，2D 默认，提示词遵循“主体 → 顺序 → 标注 → 风格与方向”四段式。

### 5.3 文字概念页（批注式讲义）、封面视觉与荧光笔
- 封面 `screen-cover` 右侧使用 `.cover-visual`（2×2 指标格 `<div><b>...</b><span>...</span></div>` + 全宽 `<svg>` 主题结构图）。
- 文字概念页使用 `.concept-annotated` + `.concept-layout-b` 五段书写结构：**左栏** `.concept-margin-index`（4 条 `KEY + 短语` 页边索引）+ **中栏** `.concept-main-copy`（1 句主判断 `h2` + 2 个要点 `.concept-point` + 底部 `.concept-transfer-band` 迁移带）+ **右栏** `.concept-example-rail`（主卡 `EXAMPLE` + 次卡 `MISCONCEPTION`），不回退为五等分卡片；英文模式（`html[data-lang="en"]`）须独立收紧列宽与字号防溢出。
- 案例/实验选项卡使用 `.ethics-lab`（`.ethics-tabs` `[data-case-id]` + `[data-case-panel]`），测验使用 `.quiz-panel`（`.quiz-option[data-answer="true|false"][data-explain][data-explain-en]` + `.quiz-answer`）。
- 重点句荧光笔 `.hl-mark`（最多两处、每处中文约 ≤22 字）：使用 `display:inline-block; white-space:nowrap`，`background-image` 从 `#DDFF50` 到 `#AEE037` 沿 `marker-sweep`（`0.82s`）扫入，中英文模式下均须保证单行不拆块（`getClientRects().length === 1`）。

---

## 6 交付与验收门禁

- **交付目录**：`courseware/<slug>/` 下输出 `content_<slug>.md`、`content_<slug>.json`、` <slug>.html`。
- **双分册与去品牌化**：扩缩案例同步更新主课件统计、跳转偏移与交互索引返回锚点；面向用户的文案与元数据去除第三方品牌及版权表述。
- **状态闭环**：交付前同步刷新 `live.json`、`memory.json`、交付 JSON 与 SHA-256 校验，并从会话日志 `transcript.jsonl` 汇总写入真实 `input / cache_read / output` Token 数据。
- **验收清单**：静态检查（无重复 ID、无残留标记、无未闭合 HTML 标签、无 `style=`、内联 `<script>` 通过 `vm.Script` 语法校验、禁止非法 `stroke-dasharray="true|false"`、无个人隐私/本机绝对路径、离线零远程依赖）+ 通过 `chrome-devtools` MCP 验证真实浏览器渲染、双语切换、溢出与交互状态（必须包含非平凡断言：实际点击控件并校验 DOM 文本/寄存器/SVG 状态确有变化），并经 `cli.mjs verify` 写入 `live.preview.checks.browser`（禁止 `skipped: true` 绕过）后方可进入 `review` 与 `deliver`。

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
