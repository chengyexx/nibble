# nibble

Windows 轻量桌面伴侣。M1 垂直切片：透明无阴影窗口、不抢焦点、30Hz 动态穿透、多屏/混合 DPI 自定义拖拽与重力着陆、WebP 雪碧图渲染、三段式 FSM、Debug HUD、占位素材管线。

架构契约见 [`docs/DESIGN.md`](docs/DESIGN.md)。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 外壳 | Tauri v2 + Rust + `windows` crate 0.58 |
| 前端 | React 19 + TypeScript + Vite + Tailwind CSS 4 + Canvas 2D |
| 素材 | Python 3.12 + Pillow → 透明 WebP 雪碧图 |
| 测试 | Vitest（FSM / 物理 / 热区） |

## 环境要求

| 工具 | 版本 | 本机状态 |
| --- | --- | --- |
| Node.js | ≥ 20 | ✅ v22.14.0 |
| pnpm | ≥ 9 | ✅ 9.15.0 |
| Rust (rustup, MSVC) | stable | ✅ 1.100.1（`D:\Rust`） |
| VS Build Tools | MSVC 14.44 + SDK 26100 | ✅ `D:\VSBuildTools` |
| WebView2 | Evergreen | ✅ 158.x |
| Python + Pillow | 3.12+（可用 `uv`） | ✅ 通过 `uv` |

当前终端启动前（新终端若已带用户环境变量可省略第一行）：

```powershell
. D:\VSBuildTools\env.ps1
cd D:\nibble
pnpm dev
```

> 便携 SDK 若报 `winapifamily.h` 缺失，说明 `shared` 头文件不完整。本机已从官方 `Microsoft.Windows.SDK.CPP` NuGet 包补齐到 `D:\VSBuildTools\Windows Kits\10\Include\10.0.26100.0`。

## 快速开始

```powershell
# 1. 前端依赖
pnpm install

# 2. 生成占位动作包（3 个动作，透明 WebP）
pnpm assets:dummy

# 3. 启动 Tauri 开发态
pnpm dev
```

`pnpm dev` 会先启动 Vite（1420），再由 Tauri 创建 `pet-stage` 窗口。托盘图标在系统托盘区，菜单包含 Debug HUD、重置位置和退出。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | Tauri 开发态 |
| `pnpm build` | 前端类型检查 + 生产构建 |
| `pnpm typecheck` | TypeScript 检查 |
| `pnpm test` | FSM / 物理 / 热区单测 |
| `pnpm assets:dummy` | 重新生成 `assets/packs/dev_dummy` |
| `cargo check`（在 `apps/desktop/src-tauri`） | Rust 编译检查 |

## 交互

| 操作 | 行为 |
| --- | --- |
| 点击桌宠头部/身体 | Q 弹反馈，HUD 显示 `head` / `body` |
| 按住 >150ms 或移动 >5px | 进入 P0 拖拽，播放 `drag_struggle` |
| 松手 | 重力下落，落到当前显示器工作区底边，坐标写入 `localStorage` |
| 点到透明区域 | 穿透到下层窗口，不抢焦点 |
| 托盘 → 显示 / 隐藏调试浮层 | 开关 HUD |
| HUD 内复选框 | 运行时启用/禁用 `idle_eat` |
| HUD 内「立即触发 idle_eat」 | 验证 enter → loop × N → exit |

> Ctrl+Shift+D 也已绑定为 HUD 快捷键，但 `pet-stage` 使用 `WS_EX_NOACTIVATE`，WebView 通常没有键盘焦点；M1 请以托盘菜单为准。

## 素材包

```text
assets/packs/dev_dummy/
├── pack.json
└── actions/
    ├── idle_stand/     # base, 12 帧, loop 0-11
    ├── idle_eat/       # idle, 24 帧, enter 0-5 / loop 6-17 / exit 18-23
    └── drag_struggle/  # drag, 8 帧, loop 0-7
```

每帧 256×256，每行 8 列，透明底无损 WebP。新增动作：新建目录 + `manifest.json` + `sprite.webp`，重启或刷新即可被 `asset_loader` 扫描到。

## M1 验收清单

| 验收项 | 实现位置 | 状态 |
| --- | --- | --- |
| 透明、无边框、无阴影、置顶、不入任务栏 | `tauri.conf.json` | ✅ 配置 schema + 启动可见 |
| `WS_EX_NOACTIVATE` 不抢焦点 | `win_window.rs` | ✅ 点击/拖拽自动化实测通过 |
| 顶层消息拦截 + 焦点归还兜底 | `win_window.rs` | ✅ `WM_MOUSEACTIVATE` / `WM_ACTIVATE` + 最近前台兜底 |
| `set_focusable(bool)` Command | `win_window.rs` | ✅ 编译通过 / ⬜ 输入框实机 |
| 30Hz 动态穿透 + 仅状态翻转时调用 | `win_passthrough.rs` | ✅ 实测 `hit` 切换 + 点击可达 |
| 多屏 `MonitorFromWindow` + `rcWork` | `win_window.rs` | ✅ 编译通过 / ⬜ 多屏实机 |
| 混合 DPI 锁 420×460 物理尺寸 | `win_window.rs` | ✅ 150% 下为 630×690 / ⬜ 混合 DPI |
| 自定义拖拽（150ms / 5px 阈值） | `PetStage.tsx` + Rust | ✅ 实测拖拽 + 回落 |
| 拖拽强制结束（`drag-force-end`） | `win_passthrough.rs` | ✅ 编译通过 / ⬜ 松手实机 |
| 重力下落 + 工作区夹持 | `Physics.ts` | ✅ 单测 + 自动化实测 |
| 三段式 FSM + 禁用平滑切出 | `ActionFSM.ts` | ✅ 单测通过 |
| 雪碧图 ImageBitmap 渲染 | `SpriteRenderer.ts` | ✅ 实机截图可见 |
| HUD 热区/穿透/DPI/命中显示 | `DebugHUD.tsx` + `PetStage.tsx` | ✅ 编译通过 / ⬜ HUD 实机 |
| HUD 关闭时无文字残留 | `PetStage.tsx` | ✅ 已移除常驻提示 |
| 托盘三项菜单 | `tray.rs` | ✅ 编译通过 / ⬜ 托盘实机 |
| 占位素材生成 | `tools/gen_dummy_pack.py` | ✅ 已生成并校验尺寸 |
| 空闲 CPU < 2%、内存 < 80MB | — | ⬜ 需 10 分钟实机测量（启动约 50MB） |

## 本机已验证 / 未验证

已执行并通过：

- `cargo check`（0 error / 0 warning）
- `cargo build`（链接成功）
- `pnpm dev` 启动 Tauri 窗口；截图确认雪碧图渲染（`idle_stand` / `idle_eat`）
- 自动化点击 + 拖拽测试：焦点始终停留在 OpenCode，宠物窗口从 `y=438` 拖到 `y=318` 后回落至 `y=438`
- HUD 关闭截图确认左下角无 `Ctrl+Shift+D · HUD` 常驻文字
- `pnpm tsc --noEmit`
- `pnpm test`（5 个用例）
- `tauri.conf.json` 对官方 v2 schema 校验
- `gen_dummy_pack.py` 产物尺寸与 manifest 段区间校验

仍需真机验证：

- 托盘 HUD 开关、动作开关、`set_focusable` 输入框
- 混合 DPI 多屏拖拽
- 空闲 10 分钟 CPU / 内存

## 已知限制（M1）

- 全局快捷键未接入（避免引入键盘钩子）；HUD 以托盘菜单为准。
- 未实现窗口吸附、L1/L2 感知、Python 大脑；`apps/brain` 仅占位。
- 拖拽跨屏时的窗口尺寸锁定依赖 `GetDpiForWindow` 在 `SetWindowPos` 后的同步返回值，需在 100%/125%/150% 多屏环境实测。
- 启动位置持久化使用 `localStorage`（物理坐标）；显示器拔插后由工作区夹持兜底。
