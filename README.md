# nibble

Windows 轻量桌面伴侣。当前完成 **M2：素材管线 + 窗口顶边吸附 + 独立设置中心**。

- M1：透明无阴影窗口、点击/拖拽不抢焦点、30Hz 动态穿透、多屏/混合 DPI 物理、WebP 雪碧图 FSM、Debug HUD。
- M2：`tools/asset_packer` 一键动作包管线、`dev_mochi` 第二套角色、Win32 顶边吸附/跟随/脱附、懒创建设置窗口、右键菜单、托盘同步、`RegisterHotKey` 全局 HUD 热键、`config.json` 持久化。

架构与契约见 [`docs/DESIGN.md`](docs/DESIGN.md)。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 外壳 | Tauri v2 + Rust + `windows` crate 0.58 |
| 前端 | React 19 + TypeScript + Vite + Tailwind CSS 4 + Canvas 2D |
| 素材 | Python 3.12+ + Pillow + numpy |
| 测试 | Vitest（前端）、pytest（素材管线） |

## 环境要求

| 工具 | 版本 | 本机状态 |
| --- | --- | --- |
| Node.js | ≥ 20 | ✅ v22.14.0 |
| pnpm | ≥ 9 | ✅ 9.15.0 |
| Rust (rustup, MSVC) | stable | ✅ 1.100.1（`D:\Rust`） |
| VS Build Tools | MSVC 14.44 + SDK 26100 | ✅ `D:\VSBuildTools` |
| WebView2 | Evergreen | ✅ |
| Python + Pillow + numpy | 3.12+ | ✅ 通过 `uv` 项目环境 |

启动终端（新终端若已带用户环境变量，可省略第一行）：

```powershell
. D:\VSBuildTools\env.ps1
cd D:\nibble
pnpm dev
```

> 若 `cargo` 不在 PATH：
> ```powershell
> $env:RUSTUP_HOME='D:\Rust\.rustup'
> $env:CARGO_HOME='D:\Rust\.cargo'
> $env:PATH="D:\Rust\.cargo\bin;$env:PATH"
> ```

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 启动 Vite + Tauri 桌宠 |
| `pnpm build` | 前端类型检查 + 生产构建 |
| `pnpm typecheck` | TypeScript 检查 |
| `pnpm test` | 前端 FSM / 物理 / 缩放 / 配置同步单测 |
| `pnpm assets:mochi` | 生成并打包 `dev_mochi`（4 个动作） |
| `pnpm assets:dummy` | 重新生成 `dev_dummy` |
| `pnpm asset:test` | 素材管线 pytest（PNG/GIF/抠图/对齐/校验） |
| `cargo check` / `cargo build`（`apps/desktop/src-tauri`） | Rust 检查 / 构建 |

## 素材管线

工具位于 `tools/asset_packer`，支持 PNG 序列、动态 GIF/WebP、单张雪碧图 `--grid cols,rows`、纯色/绿幕去背、跨帧联合裁切与脚底对齐。

单动作：

```powershell
cd D:\nibble
uv run --project tools/asset_packer python -m asset_packer pack-action `
  --input path\to\frames `
  --out assets\packs\my_pet\actions\idle_stand `
  --id idle_stand --name "站立待机" --category base `
  --fps 12 --frame-size 256x256 --segments "loop:0-23" `
  --loop-count 1-1 --weight 100 --cooldown 0
```

绿幕 / GIF：

```powershell
uv run --project tools/asset_packer python -m asset_packer pack-action `
  --input path\to\eat.gif --out assets\packs\my_pet\actions\idle_eat `
  --id idle_eat --name "干饭" --category idle --fps 12 `
  --segments "enter:0-5,loop:6-17,exit:18-23" `
  --chroma-key auto --tolerance 20 --feather 1
```

整包 + 校验：

```powershell
uv run --project tools/asset_packer python -m asset_packer pack-pack `
  --input path\to\frames_root --out assets\packs\my_pet `
  --id my_pet --name "我的角色" --author "me" `
  --preview-action idle_stand

uv run --project tools/asset_packer python -m asset_packer validate assets\packs\my_pet
```

`pack-pack` 读取输入根目录的 `actions.json`（可选）描述每个动作；没有时扫描子目录按默认参数打包。生成结果包含 `pack.json`、每动作 `manifest.json` 与 `sprite.webp`。

内置验收包：

- `assets/packs/dev_mochi`：Mochi 团子，`idle_stand`（base）、`idle_eat`、`dock_sit`、`drag_struggle`。
- `assets/packs/dev_dummy`：M1 占位包，保留用于热切换对比。

## 设置与交互

- **设置窗口**：托盘菜单 / 右键桌宠 → 「设置与动作包…」；按需创建 `760×560` 标准窗口，关闭即销毁。
- **右键菜单**：设置、重力、吸附、HUD、重置、退出；重力/吸附勾选态来自 `config.json`。
- **托盘**：设置、HUD、重置、退出；双击托盘图标打开设置。
- **全局热键**：`Ctrl+Shift+D` 使用 Win32 `RegisterHotKey`（不是键盘钩子）切换 HUD；冲突时只打印警告。
- **设置窗口三区**：动作包卡片 + 缩放、静息动作开关 + 试播、重力/吸附/重置/HUD。
- **配置**：`app_config_dir()/config.json`，字段包括 `active_pack`、`pet_scale`、`gravity_enabled`、`docking_enabled`、`action_overrides`、`custom_packs_dir`、`last_position`。
- **吸附**：拖到普通窗口顶边附近松手，播放 `dock_sit` 并跟随目标窗口移动；目标关闭/最小化/隐身/最大化到顶时自动脱附回落。30Hz 复用现有轮询线程。

## M2 验收状态

| 验收项 | 状态 |
| --- | --- |
| `asset_packer` PNG/GIF/WebP/雪碧图切分 | ✅ pytest |
| 纯色/绿幕去背、羽化、despill | ✅ pytest |
| 联合包围盒 + 脚底锚点对齐 | ✅ pytest |
| `validate` 拦截非法 segments / hitboxes | ✅ pytest |
| `dev_mochi` 实际由管线生成并校验 | ✅ CLI 生成 |
| 窗口顶边吸附 + 跟随 + 最小化脱附 | ✅ Notepad 烟测 |
| 设置窗口懒创建 / 关闭销毁 | ✅ 烟测（窗口消失） |
| 右键菜单 + 设置入口 | ✅ 烟测 |
| 托盘设置入口 / 双击托盘 | ✅ 编译通过 / ⬜ 手动点击 |
| `Ctrl+Shift+D` 全局热键 | ✅ 烟测（HUD 打开） |
| 点击/拖拽不抢焦点 | ✅ 自动化烟测 |
| 动作包热切换 / 缩放 | ✅ CDP 切换 `dev_dummy` + 1.2x 截图验证 |
| 设置页动作开关 | ✅ UI/命令编译通过 / ⬜ 手动点击复测 |
| Rust `cargo check/build` | ✅ 0 error / 0 warning |
| 前端 `tsc/build/test` | ✅ 9 个用例 |
| 空闲 CPU / 内存 | ⬜ 需 10 分钟真机测量 |

## 已知限制

- `Ctrl+Shift+D` 是系统级热键，可能与已注册该组合的软件冲突；冲突时功能降级为托盘/右键操作。
- 吸附只匹配普通顶层窗口；UWP 特殊窗口、工具窗、隐身窗口会被过滤。
- 设置窗口的 `?window=settings` 通过窗口 label 路由，并在加载后用 `history.replaceState` 补齐 URL 查询参数（Tauri `WebviewUrl::App` 直接带 `?` 会得到 `about:blank`）。
- 未接入 AI/VLM；`apps/brain` 仍为 M3 占位。
