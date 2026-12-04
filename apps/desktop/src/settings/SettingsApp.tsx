import { useEffect, useState } from "react";
import type { ActionManifest } from "../engine/types";
import {
  type AppConfig,
  type PackSummary,
  emitPreviewAction,
  emitToggleHud,
  getConfig,
  importActionPack,
  listActionPacks,
  loadActionPack,
  onConfigUpdated,
  openPacksDir,
  resetPetPosition,
  updateConfig,
} from "../services/tauriBridge";
import { clampPetScale } from "../services/configSync";

function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={[
        "relative h-6 w-11 rounded-full transition",
        checked ? "bg-slate-900" : "bg-slate-300",
      ].join(" ")}
    >
      <span
        className={[
          "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition",
          checked ? "left-[22px]" : "left-0.5",
        ].join(" ")}
      />
    </button>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      <p className="mt-1 text-xs leading-5 text-slate-500">{description}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function PackBadge({ pack, active }: { pack: PackSummary; active: boolean }) {
  return (
    <span
      className={[
        "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-semibold",
        active
          ? "bg-slate-900 text-white"
          : "bg-gradient-to-br from-amber-100 to-rose-100 text-amber-800",
      ].join(" ")}
    >
      {pack.name.slice(0, 2)}
    </span>
  );
}

export function SettingsApp() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [packs, setPacks] = useState<PackSummary[]>([]);
  const [actions, setActions] = useState<ActionManifest[]>([]);
  const [importPath, setImportPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    document.body.classList.add("settings-window");
    return () => document.body.classList.remove("settings-window");
  }, []);

  const loadPackActions = async (packId: string) => {
    const pack = await loadActionPack(packId);
    setActions(pack.actions.map((item) => item.manifest));
  };

  useEffect(() => {
    void (async () => {
      try {
        const current = await getConfig();
        setConfig(current);
        const available = await listActionPacks();
        setPacks(available);
        await loadPackActions(current.active_pack);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void onConfigUpdated((next) => {
      if (!disposed) {
        setConfig(next);
      }
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const patch = async (value: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await updateConfig(value);
      setConfig(next);
      return next;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const choosePack = async (packId: string) => {
    const next = await patch({ active_pack: packId });
    if (next) {
      try {
        await loadPackActions(packId);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    }
  };

  const toggleAction = async (action: ActionManifest, checked: boolean) => {
    if (!config) {
      return;
    }
    const overrides = {
      ...config.action_overrides,
      [config.active_pack]: {
        ...(config.action_overrides[config.active_pack] ?? {}),
        [action.id]: checked,
      },
    };
    await patch({ action_overrides: overrides });
  };

  const onScale = (value: number) => {
    if (!config) {
      return;
    }
    const scale = clampPetScale(value);
    setConfig({ ...config, pet_scale: scale });
    void patch({ pet_scale: scale });
  };

  const onImport = async () => {
    if (!importPath.trim()) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const imported = await importActionPack(importPath.trim());
      const available = await listActionPacks();
      setPacks(available);
      setNotice(`已导入 ${imported.name}，切换动作包后生效`);
      setImportPath("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const idleActions = actions.filter((action) => action.category === "idle");
  const activeOverrides = config
    ? (config.action_overrides[config.active_pack] ?? {})
    : {};

  if (!config) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        {error ?? "正在加载设置…"}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 px-6 py-6">
      <header className="mx-auto mb-5 flex max-w-3xl items-end justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            nibble 设置
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            动作包、缩放与桌面物理都会实时同步到桌宠
          </p>
        </div>
        <span className="rounded-full bg-white px-3 py-1 text-[11px] font-medium text-slate-500 ring-1 ring-slate-200">
          {busy ? "同步中…" : "实时生效"}
        </span>
      </header>

      <div className="mx-auto max-w-3xl space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-700">
            {notice}
          </div>
        )}

        <Section
          title="外观与动作包"
          description="切换角色动作包，缩放只改变舞台内渲染尺寸，不改变透明窗口本身。"
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {packs.map((pack) => {
              const active = pack.id === config.active_pack;
              return (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => void choosePack(pack.id)}
                  className={[
                    "flex items-center gap-3 rounded-xl border p-3 text-left transition",
                    active
                      ? "border-slate-900 bg-slate-50 ring-1 ring-slate-900"
                      : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50",
                  ].join(" ")}
                >
                  <PackBadge pack={pack} active={active} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-slate-900">
                        {pack.name}
                      </span>
                      {active && (
                        <span className="rounded-full bg-slate-900 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                          当前
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-slate-500">
                      {pack.action_count} 个动作 · {pack.builtin ? "内置" : "自定义"}
                      {pack.author ? ` · ${pack.author}` : ""}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex items-center gap-3">
            <span className="text-xs text-slate-500">缩放</span>
            <input
              type="range"
              min={0.6}
              max={1.5}
              step={0.05}
              value={config.pet_scale}
              onChange={(event) => onScale(Number(event.target.value))}
              className="h-1.5 flex-1 accent-slate-900"
            />
            <span className="w-10 text-right text-xs font-medium tabular-nums text-slate-700">
              {config.pet_scale.toFixed(2)}x
            </span>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => void openPacksDir()}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              打开动作包目录
            </button>
            <input
              value={importPath}
              onChange={(event) => setImportPath(event.target.value)}
              placeholder="外部动作包目录路径"
              className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-700 outline-none focus:border-slate-900"
            />
            <button
              type="button"
              disabled={busy || !importPath.trim()}
              onClick={() => void onImport()}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              导入
            </button>
          </div>
        </Section>

        <Section
          title="动作开关与调试"
          description="只列出当前动作包中可参与静息轮播的动作，开关会写入 config.json。"
        >
          {idleActions.length === 0 ? (
            <p className="text-xs text-slate-400">当前动作包没有静息动作。</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {idleActions.map((action) => {
                const enabled = activeOverrides[action.id] ?? action.enabled !== false;
                return (
                  <li key={action.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-800">
                        {action.name}
                      </p>
                      <p className="font-mono text-[11px] text-slate-400">
                        {action.id} · weight {action.weight} · cooldown{" "}
                        {action.cooldown_sec}s
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void emitPreviewAction(action.id)}
                      className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                    >
                      试播一次
                    </button>
                    <Toggle
                      checked={enabled}
                      onChange={(value) => void toggleAction(action, value)}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <Section
          title="行为与物理"
          description="物理模式与吸附开关会实时生效；设置窗口关闭后会立即销毁。"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span>
                <span className="block text-sm text-slate-800">重力下落</span>
                <span className="block text-[11px] text-slate-400">
                  关闭后松手停在原地，可随处悬停
                </span>
              </span>
              <Toggle
                checked={config.gravity_enabled}
                onChange={(value) => void patch({ gravity_enabled: value })}
              />
            </div>
            <div className="flex items-center justify-between">
              <span>
                <span className="block text-sm text-slate-800">窗口顶边吸附</span>
                <span className="block text-[11px] text-slate-400">
                  拖到 IDE / 浏览器顶边时坐稳并跟随
                </span>
              </span>
              <Toggle
                checked={config.docking_enabled}
                onChange={(value) => void patch({ docking_enabled: value })}
              />
            </div>
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => void resetPetPosition()}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                重置桌宠到主屏右下角
              </button>
              <button
                type="button"
                onClick={() => void emitToggleHud()}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                切换 Debug HUD
              </button>
            </div>
          </div>
        </Section>

        <p className="pb-2 text-center text-[11px] text-slate-400">
          设置窗口关闭即销毁 · 配置保存在用户目录 config.json
        </p>
      </div>
    </div>
  );
}
