import type { RefObject } from "react";
import type { FsmSnapshot } from "../engine/types";

interface DebugHUDProps {
  open: boolean;
  snapshot: FsmSnapshot | null;
  fps: number;
  ignoring: boolean;
  dpiScale: number;
  lastHit: string | null;
  idleEatEnabled: boolean;
  hudRef: RefObject<HTMLDivElement | null>;
  onToggleIdleEat: (enabled: boolean) => void;
  onTriggerIdleEat: () => void;
  onClose: () => void;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[10px] uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <span className="truncate text-[11px] text-slate-100">{value}</span>
    </div>
  );
}

export function DebugHUD({
  open,
  snapshot,
  fps,
  ignoring,
  dpiScale,
  lastHit,
  idleEatEnabled,
  hudRef,
  onToggleIdleEat,
  onTriggerIdleEat,
  onClose,
}: DebugHUDProps) {
  if (!open) {
    return null;
  }

  const loops =
    snapshot?.loopsTarget === Number.POSITIVE_INFINITY
      ? "∞"
      : `${snapshot?.loopsDone ?? 0}/${snapshot?.loopsTarget ?? 0}`;

  return (
    <div
      ref={hudRef}
      data-hud="true"
      className="pointer-events-auto absolute inset-x-2 top-2 z-20 rounded-xl border border-white/10 bg-slate-950/90 p-3 font-mono text-slate-200 shadow-2xl backdrop-blur"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold tracking-wide text-white">
            Debug HUD
          </span>
          <span className="rounded bg-cyan-400/15 px-1.5 py-0.5 text-[9px] font-semibold tracking-widest text-cyan-300">
            {snapshot?.segment.toUpperCase() ?? "IDLE"}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded px-1.5 text-slate-500 transition hover:bg-white/10 hover:text-slate-200"
          aria-label="关闭调试浮层"
        >
          ✕
        </button>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
        <Row label="action" value={snapshot?.actionId ?? "-"} />
        <Row label="frame" value={String(snapshot?.frameIndex ?? 0)} />
        <Row label="loops" value={loops} />
        <Row label="fps" value={String(fps)} />
        <Row
          label="pass"
          value={ignoring ? "PASS" : "HIT"}
        />
        <Row label="dpi" value={`${Math.round(dpiScale * 100)}%`} />
        <Row label="hit" value={lastHit ?? "-"} />
        <Row label="prio" value={`P${snapshot?.priority ?? 3}`} />
      </div>

      <div className="mt-2 flex items-center gap-2 border-t border-white/10 pt-2">
        <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
          <input
            type="checkbox"
            checked={idleEatEnabled}
            onChange={(event) => onToggleIdleEat(event.target.checked)}
            className="h-3.5 w-3.5 accent-cyan-400"
          />
          idle_eat enabled
        </label>
        <button
          type="button"
          onClick={onTriggerIdleEat}
          className="ml-auto rounded-md bg-cyan-400 px-2 py-1 text-[10px] font-semibold text-slate-950 transition hover:bg-cyan-300 active:scale-95"
        >
          立即触发 idle_eat
        </button>
      </div>

      <p className="mt-1 text-[9px] leading-4 text-slate-500">
        Ctrl+Shift+D / 托盘菜单切换 · 青色 head / 黄色 body 热区
      </p>
    </div>
  );
}
