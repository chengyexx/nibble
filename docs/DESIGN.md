# Desktop Pet（代号：Project Companion）系统设计文档

> **文档定位**：长期迭代的轻量级 Windows 智能桌面伴侣工程架构与契约规范。
> **核心路线**：Tauri v2（Rust + React/TS）桌面外壳 + 本地 Python（FastAPI/WebSocket）感知决策后端 + 标准化 WebP 雪碧图动作包管线。
> **目标平台**：Windows 10/11 优先（完整支持多屏与混合 DPI），架构层面保留跨平台扩展能力。

---

## 1. 产品定位与核心设计原则

### 1.1 差异化定位（A + B 组合路线）
通用 2D 桌宠市场已被免费开源软件（VPet、Bongo Cat）充分覆盖。本项目聚焦两条高壁垒组合方向：
- **方向 A（低打扰桌面与 AI 编程伴侣）**：结合「多姿态静息表演」「细腻桌面鼠标物理」「零 Token 的 IDE/Agent 状态钩子」与「按需视觉感知 + 气泡二次交互」，打造真正贴合日常开发与办公节奏的桌面伙伴。
- **方向 B（自动化素材工程管线）**：配套标准化的「AI 视频/绿幕 → 透明 WebP 雪碧图动作包」一键工具链，解决 Q 版跨姿态多动作（如干饭、打瞌睡、敲键盘、被拎起）的风格统一与扩展难题。

### 1.2 架构与合规硬原则
1. **身体与大脑彻底解耦**：桌面表现层（窗口物理、拖拽、60fps 渲染）与 AI 感知层（截屏、VLM 推理、对话记忆）分属独立进程，通过本地 WebSocket 异步通信，大模型延迟绝不阻塞桌宠交互。
2. **零版权与授权雷区**：
   - **规避 Live2D SDK 商业授权陷阱**（特别是其「允许用户导入自定义模型即需逐案签约」的可扩展应用条款），核心默认渲染路线采用自研 WebP 雪碧图引擎，仅保留渲染层抽象接口。
   - **许可证洁癖**：依赖与参考代码严格限定在 **MIT / Apache-2.0** 协议范围内；对 AGPL/GPL 项目（如 `clawd-on-desk`、`DyberPet`、`MiniCPM-Desk-Pet`）仅吸收产品思路，严禁复制代码。
3. **隐私优先与防杀软误报**：
   - **严禁引入全局键盘钩子（`WH_KEYBOARD_LL`）**：避免被安全软件误报为键盘记录器，同时消除输入隐私顾虑。
   - **截图零落盘**：桌面视觉感知截图仅在内存中流转、处理完毕立即销毁。
   - **气泡脱敏**：顶层桌面气泡严禁输出代码片段、本地路径、原始堆栈或敏感窗口标题，仅展示自然语言概括，细节放入用户主动展开的对话抽屉。
4. **常驻低开销预算**：桌面空闲 10 分钟目标 CPU < 1–2%，Tauri 外壳常驻内存目标 < 80MB；全屏游戏/视频或锁屏时自动挂起渲染与轮询。

## 2. 整体架构与技术选型

### 2.1 系统分层拓扑

```text
┌──────────────────────────────────────────────────────────────────────┐
│  Asset Pipeline (tools/asset_packer)                                 │
│  绿幕视频 / 序列帧 ─► 抽帧/抠像去溢色 ─► 联合包围盒锚点对齐 ─► WebP 雪碧图   │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │ 热加载 assets/packs/
┌──────────────────────────────────▼───────────────────────────────────┐
│  Desktop Shell (apps/desktop: Tauri v2 + Rust + React/TS)            │
│  ├─ Window 1 [pet-stage]     : 透明无边框置顶 / WS_EX_NOACTIVATE       │
│  │   ├─ Canvas 2D Renderer   : ImageBitmap 雪碧图 / 60fps / Hitbox    │
│  │   ├─ ActionFSM & Physics  : P0~P3 优先级 / 三段式动作 / 重力与吸附   │
│  │   └─ Interaction UI       : 气泡 / 快捷回复胶囊 / 迷你对话抽屉 / HUD │
│  ├─ Window 2 [control-panel] : 常规窗口（动作勾选权重 / API / 隐私黑名单）│
│  └─ Rust Native Bridge       : 30Hz 穿透轮询 / 多屏DPI / 托盘 / Sidecar │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │ Local WebSocket (Token Auth)
┌──────────────────────────────────▼───────────────────────────────────┐
│  AI Brain (apps/brain: Python 3.12+ / FastAPI / SQLite)              │
│  ├─ L1 元数据层 (1Hz, 零成本) : 前台进程/标题/全屏/黑名单/空闲时长        │
│  ├─ L1.5 Agent Hooks (零成本) : 本地 HTTP/Webhook 接收 IDE/Agent 状态   │
│  ├─ L2 按需视觉层 (事件驱动)   : mss 活动窗截屏 ─► 1024px ─► dHash 去重  │
│  ├─ L3 决策与对话层           : OpenAI 兼容 VLM / 结构化 JSON / 流式对话 │
│  └─ Memory & Guardrails      : SQLite 短期摘要 / 冷却抑制 / 每日额度熔断 │
└──────────────────────────────────────────────────────────────────────┘
```

### 2.2 技术栈选型明细

| 模块层 | 技术栈 | 核心职责 | 选型依据 |
| :--- | :--- | :--- | :--- |
| **桌面外壳 & 系统桥** | **Tauri v2 (Rust)** + `windows` crate (v0.58+) | 双窗口管理、托盘、像素/区域穿透、多屏工作区与混合 DPI 物理、Python 进程保活 | 内存远低于 Electron，Win32 API 调用零开销，打包体积小 |
| **前端渲染 & UI** | **React 19 + TypeScript + Vite + Tailwind CSS + Canvas 2D** | 雪碧图帧动画、三段式状态机、气泡与对话 UI、可视化配置面板 | 聊天气泡动效和设置页开发效率高；Canvas + `ImageBitmap` 控帧精确且零闪烁 |
| **AI 感知与决策后端** | **Python 3.12+ (`uv`) + FastAPI + Uvicorn + WebSocket + Pydantic** | L1/L1.5/L2/L3 感知漏斗、VLM 路由、人设对话管理 | AI/视觉生态完备，统一 OpenAI 兼容接口便于切换云端或本地 Ollama |
| **本地持久化** | **SQLite (`aiosqlite`)** + **JSON 配置** | 动作勾选与权重、视觉上下文摘要、多轮对话、负反馈冷却记录 | 零外部依赖，单文件迁移备份 |
| **素材打包管线** | **Python CLI (`FFmpeg + OpenCV + Pillow`)** | 自动抽帧、绿幕抠像与去溢色、脚底锚点对齐、雪碧图拼装与 `manifest.json` 生成 | 消除素材尺寸不一与切换瞬移问题，新增动作秒级入库 |

### 2.3 双窗口布局策略
- **`pet-stage`（透明舞台窗）**：无边框、透明、去阴影、置顶、不入任务栏。窗口逻辑尺寸预留上方气泡区（如 `420×460`），桌宠本体渲染于底部居中（如 `220×220`）。气泡、快捷按钮与迷你输入框均渲染在同一窗口内，彻底消除多窗口跟随漂移。
- **`control-panel`（设置与资产面板）**：标准桌面窗口，默认隐藏，经由托盘菜单或桌宠右键呼出。负责勾选启用/禁用静息动作、调节随机权重、配置模型与每日预算、管理隐私黑名单与 Agent Hooks 状态。

### 2.4 社区开源标杆参考策略（仅限 MIT / Apache-2.0）
- **`KuroCat`（MIT）**：参考 Rust + Tauri v2 透明窗口、托盘管理与跨平台工程组织。
- **`dsh-pet`（MIT）**：参考「AI 视频 → 透明动画」素材处理管线与参数经验。
- **`OpenPets`（MIT）**：参考插件/事件契约设计与「气泡隐私零泄露」原则。
- **`VPet`（Apache-2.0）**：参考三段式动画结构（入场/循环/退场）及动作包目录规范。

## 3. Monorepo 仓库目录规范

```text
desktop-pet/
├── docs/
│   └── DESIGN.md                       # 本架构与契约文档
├── apps/
│   ├── desktop/                        # Tauri v2 + React + TS 桌面端
│   │   ├── src/
│   │   │   ├── engine/
│   │   │   │   ├── types.ts            # IPetRenderer、Manifest、FSM 与事件类型
│   │   │   │   ├── SpriteRenderer.ts   # Canvas 2D + ImageBitmap 渲染器实现
│   │   │   │   ├── ActionFSM.ts        # P0~P3 优先级抢占 + 三段式状态机
│   │   │   │   └── Physics.ts          # 拖拽阈值、重力下落、多屏夹持与窗口吸附
│   │   │   ├── stage/
│   │   │   │   ├── PetStage.tsx        # 透明舞台主入口（Canvas、Hitbox、拖拽）
│   │   │   │   ├── SpeechBubble.tsx    # 脱敏气泡、快捷回复胶囊、迷你对话抽屉
│   │   │   │   └── DebugHUD.tsx        # Ctrl+Shift+D 调试浮层（帧号/状态/热区线框）
│   │   │   ├── panel/                  # control-panel 独立页面（动作池/模型/隐私配置）
│   │   │   └── services/
│   │   │       ├── tauriBridge.ts      # 类型安全的 Tauri invoke / listen 封装
│   │   │       └── brainClient.ts      # 本地 WebSocket 自动重连客户端
│   │   └── src-tauri/
│   │       ├── capabilities/default.json
│   │       ├── tauri.conf.json
│   │       └── src/
│   │           ├── main.rs / lib.rs
│   │           ├── win_window.rs       # WS_EX_NOACTIVATE、多屏 MonitorFromWindow、DPI 锁宽
│   │           ├── win_passthrough.rs  # 30Hz GetCursorPos 轮询 + 动态穿透切换
│   │           ├── win_docking.rs      # EnumWindows 窗口顶边吸附（M2）
│   │           ├── asset_loader.rs     # 扫描并热加载 assets/packs 资产包
│   │           └── sidecar.rs          # Python 后端拉起、Token 注入与心跳保活（M3）
│   └── brain/                          # Python 本地 AI 感知与决策服务（M3 起）
│       ├── app/
│       │   ├── api/
│       │   │   ├── ws.py               # 与前端的 WebSocket 双向路由
│       │   │   └── hooks.py            # L1.5 本地 HTTP Agent/IDE Webhook 入口
│       │   ├── perception/
│       │   │   ├── window_monitor.py   # L1 进程/标题/全屏/黑名单/空闲检测
│       │   │   └── screen_capture.py   # L2 mss 活动窗截屏 + 1024px 缩放 + dHash 去重
│       │   ├── agent/
│       │   │   ├── vlm_client.py       # OpenAI 兼容多模态模型适配与熔断
│       │   │   ├── persona.py          # 自然对话人设与气泡脱敏约束
│       │   │   └── decision.py         # 结构化 JSON 动作联动决策
│       │   ├── memory/
│       │   │   └── store.py            # SQLite 短期视觉摘要、对话历史与冷却抑制
│       │   └── config.py               # 黑名单、每日预算、模型参数
│       └── pyproject.toml
├── assets/
│   └── packs/                          # 外部可热加载动作包目录
│       ├── dev_dummy/                  # 开发调试用占位动作包
│       └── default_pet/                # 正式角色动作包
└── tools/
    ├── gen_dummy_pack.py               # M1 占位测试雪碧图与 manifest 生成器
    └── asset_packer/                   # M2 绿幕/视频一键打包 CLI 工具
```

## 4. 核心子系统详细设计

### 4.1 Windows 窗口层、鼠标穿透与多屏物理（Rust 侧）

1. **窗口基础配置（`tauri.conf.json` 与 `capabilities/default.json`）**
   - `pet-stage` 必须显式配置：`"transparent": true`、`"decorations": false`、`"shadow": false`（规避 Win11 透明窗灰框）、`"alwaysOnTop": true`、`"skipTaskbar": true`、`"resizable": false`。
   - `capabilities/default.json` 按最小权限显式放行窗口穿透、位置设置、托盘与资产读取权限。
2. **点击不抢焦点（`WS_EX_NOACTIVATE`）**
   - 窗口初始化后在 Rust 层通过 Win32 `SetWindowLongPtrW(GWL_EXSTYLE)` 附加 `WS_EX_NOACTIVATE`，确保平时摸头、点击、拖拽桌宠绝不打断用户当前编辑器或浏览器的输入焦点。
   - 提供 Command `set_focusable(bool)`：仅当用户点击气泡内的迷你输入框准备打字时临时移除 `WS_EX_NOACTIVATE` 并聚焦；失焦或关闭输入框后立即恢复。
3. **动态鼠标穿透（`win_passthrough.rs`）**
   - Tauri v2 的 `set_ignore_cursor_events(true)` 无 Electron 的 `forward` 参数。由 Rust 后台 30Hz 线程调用 `GetCursorPos` 获取物理光标坐标，结合窗口当前 `outer_position()` 和所在屏幕 `scale_factor()` 换算为窗口逻辑坐标。
   - 命中集合 `Arc<Mutex<Vec<LogicalRect>>>` 由前端同步（包含「桌宠本体包围盒 / 64×64 Alpha 掩码」+「可见气泡/按钮/HUD 矩形」）。
   - **仅在命中状态翻转时**调用 `set_ignore_cursor_events`，拖拽进行中强制保持不穿透；全屏遮挡或系统锁屏时自动暂停轮询。
4. **多屏、负坐标与混合 DPI 兼容（`win_window.rs`）**
   - **禁用全局 `SPI_GETWORKAREA`**（仅返回主屏）。统一使用 `MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)` + `GetMonitorInfoW` 动态获取桌宠**当前所在显示器**的 `rcWork`（排除任务栏的工作区）及独立缩放因子。
   - 跨不同 DPI 屏幕移动窗口时，通过 `SetWindowPos` 显式锁定逻辑对应的物理宽高，防止混合缩放下窗口越拖越大。
   - **自定义拖拽替代 `startDragging()`**：原生 `startDragging()` 会吞掉 WebView 的 `mouseup` 事件。按下超过 `150ms` 或位移超过 `5px` 即进入拖拽态，基于屏幕坐标实时更新窗口位置；松手后可靠触发重力下落至当前所在显示器 `rcWork` 底边，并把最终屏幕与坐标持久化防拖丢。

### 4.2 渲染引擎与三段式动作状态机（前端）

1. **渲染抽象接口（`IPetRenderer`）**
   - 定义统一接口 `loadPack / playAction / update(dt) / render / setLookAt / getHitRegion / dispose`。
   - M1–M4 提供 `SpriteCanvasRenderer` 实现：加载时用 `createImageBitmap` 预解码 WebP 雪碧图，按 `devicePixelRatio` 适配高分屏，切帧零闪烁。未来如需兼容 Spine 或其他格式，仅需新增适配器。
2. **动作资产包契约（`manifest.json`）**
   ```json
   {
     "id": "idle_eat_rice",
     "name": "抱碗干饭",
     "category": "idle",
     "fps": 12,
     "frame_size": [256, 256],
     "columns": 8,
     "segments": {
       "enter": [0, 5],
       "loop": [6, 17],
       "exit": [18, 23]
     },
     "loop_count_range": [2, 5],
     "weight": 30,
     "cooldown_sec": 120,
     "enabled": true,
     "interruptible": true,
     "hitboxes": {
       "head": [0.25, 0.15, 0.75, 0.48],
       "body": [0.22, 0.48, 0.78, 0.88]
     }
   }
   ```
   - `category` 支持：`base`（默认待机）、`idle`（可勾选静息动作）、`drag`（拖拽/下落）、`react`（点击/摸头反馈）、`agent`（思考/敲键盘/等待确认/庆祝）、`sleep`（休眠/静音）。
3. **三段式状态机（`ActionFSM`）**
   - **优先级抢占**：`P0 (dragging / falling / landing)` > `P1 (click_react)` > `P2 (ai_proactive / agent_hook)` > `P3 (idle_random / base_stand)`。
   - **平滑过渡**：静息动作从 `category === "idle"`、`enabled === true` 且未处于冷却期的池子按 `weight` 加权抽取；完整播放 `enter -> loop × N -> exit` 后回到 `base_stand`。被高优先级打断时立即切换；用户通过设置面板勾选/取消动作后实时热更新调度池。
4. **内置调试浮层（`DebugHUD`）**
   - 快捷键 `Ctrl+Shift+D` 或托盘菜单切换，实时展示：当前动作 ID、所处段（`enter/loop/exit`）、帧号、FPS、穿透状态（`HIT / PASS`）、所在屏幕 DPI、最近命中热区，并绘制 `head/body` 虚线框与快捷动作开关。

### 4.3 素材生产与自动化入库管线（`tools/asset_packer`）

为保证 Q 版多动作画风统一且透明边缘无锯齿，强制执行以下标准流程：
1. **生成规范**：基于固定角色锚点图生成纯亮绿幕背景（`solid bright green background, no shadow`）的动作首帧；使用支持首尾帧锁定的图生视频模型生成无缝循环片段，要求固定机位（`static camera`）。
2. **弃用 GIF，统一 WebP 雪碧图**：彻底避免 GIF 1-bit 透明导致的发丝白边锯齿，采用完整 8-bit Alpha 通道的 WebP 雪碧图（12–15 fps，单帧 `256×256` 或 `384×384`）。
3. **一键打包 CLI 流程**：
   `视频/序列帧输入` → `FFmpeg 统一抽帧 (12-15fps)` → `绿幕 colorkey + despill 去溢色（非绿幕则走时序一致视频抠图）` → `计算全序列非透明像素的联合外接矩形 (Union Bounding Box)` → `统一缩放并将角色底部中心锁定至画布锚点 (x=0.5, y=0.94)` → `拼接单张 sprite.webp + 自动写入 manifest.json`。

### 4.4 四级桌面感知漏斗与二次交互闭环（Python 大脑）

| 层级 | 触发方式与频率 | 数据源与技术 | 成本与隐私策略 | 典型联动表现 |
| :--- | :--- | :--- | :--- | :--- |
| **L1 轻量元数据** | 1Hz 定时轮询 | `pywin32` + `psutil` + `GetLastInputInfo`（前台进程、标题、全屏、空闲时长） | 零 Token、纯本地 | 全屏游戏/会议自动休眠；命中黑名单跳过感知；久坐 90 分钟触发喝水/伸懒腰动作 |
| **L1.5 Agent Hooks** | 事件推送（零轮询） | 本地 HTTP Webhook（`/hooks/agent`），接入 Cursor / Claude Code / Gemini CLI 等状态 | 零 Token、毫秒响应、无截屏隐私 | Agent 思考 → 托腮；跑工具 → 狂敲键盘；待确认 → 举牌提醒；完成 → 庆祝 |
| **L2 按需视觉感知** | 事件驱动（切换停留 >15s / 同屏停滞 >3min / 用户主动触发） | `mss` 仅截前台活动窗 → 压缩至长边 1024px → `dHash` 汉明距离去重 | **仅存内存零落盘**；画面无显著变化直接丢弃 | 为 L3 提供去重后的低分辨率上下文图像 |
| **L3 视觉决策与二次交互** | 通过 L2 去重且未在冷却/熔断期 | OpenAI 兼容 VLM 接口（支持云端或本地 Ollama）+ SQLite 短期摘要 | 每日调用次数硬上限 + 气泡脱敏约束 | 弹出自然口语吐槽气泡 + 同步切换动作 + 快捷回复按钮 / 点击展开多轮对话 |

**L3 结构化输出契约（VLM JSON Schema）**：
```json
{
  "should_speak": true,
  "mood": "curious",
  "action_id": "agent_think",
  "bubble_text": "这个地方好像卡了一会儿，要不要我帮你顺一下思路？",
  "quick_replies": ["帮我看看", "先别打扰"],
  "context_summary": "用户在 IDE 排查异步连接超时问题"
}
```
- **二次交互闭环**：
  - 点击「帮我看看」或直接点气泡 → 展开迷你对话抽屉，后端携带 `context_summary`（必要时复用内存最新一帧截图）进入流式多轮对话，对话完毕自动收回。
  - 点击「先别打扰」→ 立即关闭气泡、写入 30 分钟全局静默冷却，并在 SQLite 记录该应用/场景的负反馈权重，逐步降低打扰频率。

### 4.5 进程保活与本地 WebSocket 协议

- **防僵尸与鉴权**：Tauri 启动 Python 后端时通过环境变量注入 `PARENT_PID` 与随机一次性 `AUTH_TOKEN`；WS 握手必须校验 Token（防本机恶意网页连接）。Python 每 3 秒检查 `PARENT_PID`，父进程异常退出后 5 秒内自动清理退出。
- **统一消息信封**：`{ "type": string, "req_id": string, "ts": number, "payload": object }`。
  - **Frontend → Brain**：`user_chat`、`quick_reply`、`trigger_look`、`interaction_event`（摸头/拖拽统计）、`config_updated`。
  - **Brain → Frontend**：`proactive_bubble`、`chat_stream_chunk`、`chat_stream_end`、`force_action`、`agent_state_change`、`perception_status`。

## 5. 工程护栏、性能预算与合规清单

### 5.1 性能与成本熔断基线
- **CPU / 内存**：空闲 10 分钟 Shell CPU < 1–2%，Shell 内存 < 80MB；全屏独占应用、锁屏或主动隐藏时暂停 `requestAnimationFrame` 与 30Hz 光标轮询。
- **API 成本硬熔断**：默认配置「每日最大 VLM 视觉调用 50 次」「主动冒泡最小冷却 15 分钟」「连续忽略 2 次自动拉长冷却」，超限后平滑退化为 L1 + L1.5 纯本地模式。

### 5.2 隐私黑名单（默认内置，用户可增删）
- 默认拦截 L2 截屏的进程/标题关键词：密码管理器（1Password/Bitwarden/KeePass）、网银/支付页面、浏览器隐私/无痕模式、微信/飞书/钉钉私聊窗口（用户可按需放开）。

### 5.3 上架与分发前合规检查清单
- [ ] 核对所有 Rust / Node / Python 依赖许可证，确保无 AGPL/GPL 传染风险。
- [ ] 所有随包分发的角色形象、雪碧图与音效均拥有原创版权或明确商用授权。
- [ ] 确认未集成任何未签约的 Live2D SDK 或第三方同人 IP 素材。
- [ ] 隐私说明明确告知本地优先、无全局键盘记录、截图零落盘与可一键关闭屏幕感知。
- [ ] 正式发布版本配置 Windows 代码签名以通过 SmartScreen 与杀毒软件检测。

---

## 6. 分阶段开发路线图与验收标准（DoD）

| 里程碑 | 预计周期 | 核心交付物 | 强制验收标准（Definition of Done） |
| :--- | :--- | :--- | :--- |
| **M1：桌宠骨架与多屏物理（垂直切片）** | 第 1 周 | 1. Tauri v2 透明无阴影窗口 + `WS_EX_NOACTIVATE`<br>2. Rust 30Hz 穿透 + `MonitorFromWindow` 多屏/DPI 工作区<br>3. `SpriteCanvasRenderer` + `ActionFSM` + `DebugHUD`<br>4. `tools/gen_dummy_pack.py` 占位动作包 | 1. 透明区点击精准落到底层软件；点/拖桌宠**绝不抢占当前编辑器焦点**<br>2. 100%/125%/150% 混合双屏（含负坐标副屏）拖拽不跳变、不越界、松手稳落当前屏任务栏上沿<br>3. 占位三段式动作切换零闪烁，HUD 可现场开关 `idle_eat`<br>4. 空闲 10 分钟 Shell CPU < 2%，内存 < 80MB |
| **M2：素材管线与细腻桌面交互** | 第 2 周 | 1. `tools/asset_packer` 绿幕/视频一键入库 CLI<br>2. `control-panel` 窗口（动作勾选、权重滑块、热刷新、开机自启）<br>3. 分区 Hitbox 差异反馈（摸头/戳身/连击生气）<br>4. `win_docking` 窗口顶边吸附（拖至浏览器/IDE 顶边自动坐稳并跟随） | 1. 丢入一段绿幕视频 10 秒内打包为对齐的 WebP 动作包并热加载生效<br>2. 摸头与戳身体反馈清晰；吸附窗口最小化/关闭后桌宠自然掉落回任务栏<br>3. 制作并跑通首批 5+ 个正式 Q 版动作（待机、干饭、打瞌睡、挣扎、摸头） |
| **M3：Python 大脑与 L1/L1.5/L2 感知** | 第 3 周 | 1. FastAPI WebSocket 后端 + Tauri Sidecar 自动拉起与父进程防僵尸<br>2. L1 窗口/全屏/黑名单/久坐监控 + L1.5 本地 Agent Webhook<br>3. L2 `mss` 活动窗截屏 + `dHash` 去重 + 接入 OpenAI 兼容 VLM | 1. 全屏游戏启动 2 秒内自动静音休眠；黑名单窗口零截屏<br>2. 向 `/hooks/agent` 发送模拟事件，桌宠 100ms 内切入对应思考/敲键盘/庆祝动作<br>3. 触发屏幕感知后弹出脱敏吐槽气泡并联动动作，磁盘无任何截图残留 |
| **M4：二次交互闭环与长期打磨** | 第 4 周+ | 1. 气泡快捷回复胶囊 + 点击展开流式迷你对话抽屉（动态切换焦点）<br>2. SQLite 短期上下文记忆 + 负反馈动态冷却 + 每日额度熔断<br>3. 崩溃日志、安装包打包（NSIS/MSI）与性能基准回归报告 | 1. 点击气泡可顺畅追问多轮，输入时不丢字，关闭抽屉后立即恢复不抢焦点<br>2. 点「先别打扰」后 30 分钟内严格零打扰；达到每日配额后自动平稳降级至 L1+L1.5<br>3. 睡眠唤醒、显示器热插拔、托盘退出与卸载全程无僵尸进程残留 |

---

## 7. M2 落地契约补充（2026-12）

### 7.1 新增模块

- `apps/desktop/src-tauri/src/win_docking.rs`：`EnumWindows` + DWM 扩展边框探测，返回 `DockTarget`；30Hz 跟随与脱附复用 `win_passthrough` 轮询线程。
- `apps/desktop/src-tauri/src/config.rs`：`config.json` 读写、动作包扫描/导入、设置窗口懒创建、配置 Commands。
- `apps/desktop/src-tauri/src/pet_menu.rs`：右键桌宠的原生 `popup_menu`。
- `tools/asset_packer/`：PNG/GIF/WebP/雪碧图 → 透明 WebP 动作包 CLI；`tools/gen_mochi_pack.py` 调用它生成 `assets/packs/dev_mochi`。
- `apps/desktop/src/settings/SettingsApp.tsx`：设置窗口 UI，`App.tsx` 按窗口 label 路由（URL 查询作为辅助）。

### 7.2 配置契约

路径：`app.path().app_config_dir()/config.json`。

```json
{
  "active_pack": "dev_mochi",
  "pet_scale": 1.0,
  "gravity_enabled": true,
  "docking_enabled": true,
  "action_overrides": {},
  "custom_packs_dir": null,
  "last_position": { "x": 1263, "y": 411 }
}
```

Commands：`get_config`、`update_config(patch)`、`remember_position`、`list_action_packs`、`load_action_pack`、`import_action_pack`、`open_packs_dir`、`open_settings_window`、`reset_pet_position`、`show_pet_menu`。

配置更新后广播 `config-updated`（完整 config）；`pet_scale` 只改变 Canvas 内渲染尺寸与热区，不改变透明窗口尺寸。

### 7.3 设置窗口与菜单

- 设置窗口按需创建 `WebviewWindowBuilder`，label 固定为 `settings`，尺寸 760×560，关闭即销毁；`WS_EX_NOACTIVATE`/子类化/穿透只作用于 `pet-stage`。
- 右键菜单与托盘菜单共享配置状态；重力/吸附使用 `CheckMenuItem` 勾选态。
- 全局 `Ctrl+Shift+D` 使用 `RegisterHotKey(pet_hwnd, 0x4E49, MOD_CONTROL|MOD_SHIFT|MOD_NOREPEAT, 'D')`；`WM_HOTKEY` 在 `pet_stage_wndproc` 内处理；未使用任何键盘钩子。
- Tauri `WebviewUrl::App` 直接携带 `?window=settings` 会解析为 `about:blank`，因此窗口先加载 `index.html`，前端按 label 路由，并在加载后 `history.replaceState` 补齐 URL 查询参数。

### 7.4 吸附契约

- `find_dock_target(pet_x, pet_y, pet_w, pet_foot_y)` 使用 `EnumWindows` 的 Z-Order，过滤：自身进程、不可见、最小化、DWM cloaked、工具窗、桌面/任务栏类、小于 240×120、顶边 <= monitor.rcWork.top + 20。
- 目标矩形优先 `DWMWA_EXTENDED_FRAME_BOUNDS`，失败回退 `GetWindowRect`。
- 命中条件：桌宠中心在 `[left+24·dpi, right-24·dpi]`，脚底距 `top` 不超过 `36·dpi`。
- 松手吸附：记录 `offset_x`，脚底对齐目标顶边；30Hz 跟随目标移动；目标关闭/最小化/隐身/最大化到顶时清除吸附并发送 `dock-released`，前端按重力设置回落。
- 事件：`dock-candidate`（拖拽指示）、`dock-engaged`、`dock-released`。

### 7.5 动作包契约扩展

- `pack.json` 增加 `author`、`preview_action`、`actions`；保留 `actions_dir` 兼容 M1。
- `manifest.json` 增加 `category: "dock"`，吸附时优先 `dock_sit`。
- `asset_packer` 输出：无损透明 WebP（每行最多 8 列）、`manifest.json`、`pack.json`；`validate` 校验所有文件、帧数、段连续性与热区范围。
