import { useEffect, useRef, useState } from "react";
import { ActionFSM } from "../engine/ActionFSM";
import {
  createFallState,
  hitTestRegion,
  stepFall,
} from "../engine/Physics";
import type { FallState } from "../engine/Physics";
import { SpriteCanvasRenderer } from "../engine/SpriteRenderer";
import type { FsmSnapshot, Rect } from "../engine/types";
import { STAGE_HEIGHT, STAGE_WIDTH } from "../engine/types";
import {
  type AppConfig,
  beginDrag,
  getConfig,
  getWindowMetrics,
  isTauri,
  loadActionPack,
  moveWindowPhysical,
  onConfigUpdated,
  onDockCandidate,
  onDockEngaged,
  onDockReleased,
  onDragForceEnd,
  onPassthroughChanged,
  onPetReset,
  onPreviewAction,
  onToggleHud,
  rememberPosition,
  setInteractiveRegions,
  showPetMenu,
  updateConfig,
} from "../services/tauriBridge";
import {
  applyActionOverrides,
  clampPetScale,
} from "../services/configSync";
import { DebugHUD } from "./DebugHUD";

type PressState = {
  x: number;
  y: number;
  startedAt: number;
  pointerId: number;
};

const DEFAULT_CONFIG: AppConfig = {
  active_pack: "dev_mochi",
  pet_scale: 1,
  gravity_enabled: true,
  docking_enabled: true,
  action_overrides: {},
  custom_packs_dir: null,
  last_position: null,
};

function isHudTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-hud]") !== null;
}

function drawHitboxes(
  canvas: HTMLCanvasElement,
  fsm: ActionFSM,
  renderer: SpriteCanvasRenderer,
): void {
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  const snapshot = fsm.snapshot();
  const manifest = fsm.getManifest(snapshot.actionId);
  if (!manifest?.hitboxes) {
    return;
  }

  const bounds = renderer.getPetBounds();
  const colors: Record<string, string> = {
    head: "#22d3ee",
    body: "#facc15",
  };

  context.save();
  context.setLineDash([5, 4]);
  context.lineWidth = 1.5;
  context.font = "10px ui-monospace, monospace";

  for (const [name, rect] of Object.entries(manifest.hitboxes)) {
    const color = colors[name] ?? "#f472b6";
    const [x1, y1, x2, y2] = rect;
    const x = bounds.x + x1 * bounds.width;
    const y = bounds.y + y1 * bounds.height;
    const width = (x2 - x1) * bounds.width;
    const height = (y2 - y1) * bounds.height;

    context.strokeStyle = color;
    context.strokeRect(x, y, width, height);
    context.fillStyle = color;
    context.fillText(name, x + 3, y + 11);
  }

  context.restore();
}

function drawDockHint(canvas: HTMLCanvasElement, renderer: SpriteCanvasRenderer): void {
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  const bounds = renderer.getPetBounds();
  context.save();
  context.setLineDash([6, 4]);
  context.lineWidth = 2;
  context.strokeStyle = "rgba(34, 211, 238, 0.9)";
  context.shadowColor = "rgba(34, 211, 238, 0.7)";
  context.shadowBlur = 8;
  context.beginPath();
  context.moveTo(bounds.x + 12, bounds.y + bounds.height - 2);
  context.lineTo(bounds.x + bounds.width - 12, bounds.y + bounds.height - 2);
  context.stroke();
  context.restore();
}

export function PetStage() {
  const inTauri = isTauri();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hudRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<SpriteCanvasRenderer | null>(null);
  const fsmRef = useRef<ActionFSM | null>(null);
  const fallRef = useRef<FallState | null>(null);
  const pressRef = useRef<PressState | null>(null);
  const draggingRef = useRef(false);
  const hudOpenRef = useRef(false);
  const reportRegionsRef = useRef<() => void>(() => undefined);
  const bounceTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const configRef = useRef<AppConfig>(DEFAULT_CONFIG);
  const dockHintRef = useRef(false);
  const loadGenerationRef = useRef(0);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hudOpen, setHudOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<FsmSnapshot | null>(null);
  const [fps, setFps] = useState(0);
  const [ignoring, setIgnoring] = useState(true);
  const [dpiScale, setDpiScale] = useState(1);
  const [lastHit, setLastHit] = useState<string | null>(null);
  const [idleEatEnabled, setIdleEatEnabled] = useState(true);
  const [bounce, setBounce] = useState(false);

  useEffect(() => {
    if (!inTauri) {
      setError("请在 Tauri 窗口中运行：pnpm dev");
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    let disposed = false;
    let raf = 0;
    let frameCount = 0;
    let fpsWindowStart = performance.now();
    let lastHudPush = 0;
    let lastMetricsAt = 0;
    let lastFrameAt = performance.now();
    const unlisteners: Array<() => void> = [];

    const register = (promise: Promise<() => void>) => {
      void promise.then((unlisten) => {
        if (disposed) {
          unlisten();
        } else {
          unlisteners.push(unlisten);
        }
      });
    };

    const reportRegions = () => {
      const renderer = rendererRef.current;
      if (!renderer) {
        return;
      }

      const regions: Rect[] = [renderer.getPetBounds()];
      const hud = hudRef.current;
      if (hudOpenRef.current && hud) {
        const rect = hud.getBoundingClientRect();
        regions.push({
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        });
      }

      void setInteractiveRegions(regions);
    };
    reportRegionsRef.current = reportRegions;

    const rememberCurrentPosition = async () => {
      try {
        const metrics = await getWindowMetrics();
        configRef.current = {
          ...configRef.current,
          last_position: { x: metrics.x, y: metrics.y },
        };
        await rememberPosition(metrics.x, metrics.y);
      } catch {
        // 位置持久化失败不影响主流程。
      }
    };

    const startFall = async () => {
      if (!configRef.current.gravity_enabled) {
        fsmRef.current?.land();
        await rememberCurrentPosition();
        return;
      }
      const metrics = await getWindowMetrics();
      fallRef.current = createFallState(metrics);
      fsmRef.current?.setFalling(true);
    };

    const loadPackForConfig = async (config: AppConfig): Promise<void> => {
      const generation = ++loadGenerationRef.current;
      try {
        const pack = await loadActionPack(config.active_pack);
        if (disposed || generation !== loadGenerationRef.current) {
          return;
        }
        const renderer = new SpriteCanvasRenderer(canvas);
        await renderer.loadPack(pack);
        if (disposed || generation !== loadGenerationRef.current) {
          renderer.dispose();
          return;
        }
        renderer.setScale(clampPetScale(config.pet_scale));
        const manifests = applyActionOverrides(
          pack.actions.map((item) => item.manifest),
          config.active_pack,
          config.action_overrides,
        );
        const fsm = new ActionFSM(manifests);
        fsm.start();

        const previous = rendererRef.current;
        rendererRef.current = renderer;
        fsmRef.current = fsm;
        previous?.dispose();
        setIdleEatEnabled(fsm.isEnabled("idle_eat"));
        setError(null);
        setReady(true);
        reportRegions();
      } catch (cause) {
        if (!disposed) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      }
    };

    const bootstrap = async () => {
      let config = DEFAULT_CONFIG;
      try {
        config = await getConfig();
      } catch {
        // 使用默认 dev_mochi，避免配置读取失败阻断启动。
      }
      if (disposed) {
        return;
      }
      configRef.current = config;
      await loadPackForConfig(config);
      if (disposed) {
        return;
      }

      const saved = config.last_position;
      if (saved) {
        await moveWindowPhysical(saved.x, saved.y);
        const metrics = await getWindowMetrics();
        const maxX = Math.max(
          metrics.work_area.x,
          metrics.work_area.x + metrics.work_area.width - metrics.width,
        );
        const maxY = Math.max(
          metrics.work_area.y,
          metrics.work_area.y + metrics.work_area.height - metrics.height,
        );
        const x = Math.min(Math.max(saved.x, metrics.work_area.x), maxX);
        const y = Math.min(Math.max(saved.y, metrics.work_area.y), maxY);
        if (x !== saved.x || y !== saved.y) {
          await moveWindowPhysical(x, y);
        }
        setDpiScale(metrics.scale_factor);
      } else {
        const metrics = await getWindowMetrics();
        setDpiScale(metrics.scale_factor);
      }

      reportRegions();
      lastFrameAt = performance.now();

      const loop = (now: number) => {
        if (disposed) {
          return;
        }

        const currentFsm = fsmRef.current;
        const currentRenderer = rendererRef.current;
        if (currentFsm && currentRenderer) {
          currentFsm.tick(now);
          const snap = currentFsm.snapshot();
          currentRenderer.playFrame(snap.actionId, snap.frameIndex);
          currentRenderer.render();

          if (dockHintRef.current) {
            drawDockHint(canvas, currentRenderer);
          }
          if (hudOpenRef.current) {
            drawHitboxes(canvas, currentFsm, currentRenderer);
          }

          const fall = fallRef.current;
          if (fall) {
            const dt = Math.min(0.05, Math.max(0, (now - lastFrameAt) / 1000));
            const step = stepFall(fall, dt);
            void moveWindowPhysical(step.x, step.y);
            if (step.done) {
              fallRef.current = null;
              currentFsm.land();
              configRef.current = {
                ...configRef.current,
                last_position: { x: step.x, y: step.y },
              };
              void rememberPosition(step.x, step.y);
            }
          }

          frameCount += 1;
          if (now - fpsWindowStart >= 500) {
            setFps(Math.round((frameCount * 1000) / (now - fpsWindowStart)));
            frameCount = 0;
            fpsWindowStart = now;
          }

          if (now - lastHudPush >= 100) {
            setSnapshot(snap);
            lastHudPush = now;
          }

          if (now - lastMetricsAt >= 1500) {
            lastMetricsAt = now;
            void getWindowMetrics()
              .then((metrics) => setDpiScale(metrics.scale_factor))
              .catch(() => undefined);
          }
        }

        lastFrameAt = now;
        raf = requestAnimationFrame(loop);
      };

      raf = requestAnimationFrame(loop);
    };

    void bootstrap();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "d") {
        event.preventDefault();
        setHudOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown);

    register(
      onDragForceEnd(() => {
        draggingRef.current = false;
        dockHintRef.current = false;
        if (configRef.current.gravity_enabled) {
          void startFall();
        } else {
          fsmRef.current?.land();
          void rememberCurrentPosition();
        }
      }),
    );
    register(
      onDockCandidate((payload) => {
        dockHintRef.current = payload.active === true;
      }),
    );
    register(
      onDockEngaged(() => {
        fallRef.current = null;
        draggingRef.current = false;
        dockHintRef.current = false;
        fsmRef.current?.setDocked(true);
      }),
    );
    register(
      onDockReleased(() => {
        dockHintRef.current = false;
        fsmRef.current?.setDocked(false);
        if (configRef.current.gravity_enabled) {
          void startFall();
        } else {
          void rememberCurrentPosition();
        }
      }),
    );
    register(
      onPassthroughChanged((payload) => {
        setIgnoring(payload.ignoring);
      }),
    );
    register(
      onToggleHud(() => {
        setHudOpen((value) => !value);
      }),
    );
    register(
      onPreviewAction((actionId) => {
        const fsm = fsmRef.current;
        if (!fsm) {
          return;
        }
        if (fsm.snapshot().docked) {
          fsm.setDocked(false);
        }
        fsm.triggerIdle(actionId);
      }),
    );
    register(
      onConfigUpdated((next) => {
        const previous = configRef.current;
        configRef.current = next;
        const renderer = rendererRef.current;
        renderer?.setScale(clampPetScale(next.pet_scale));
        if (next.active_pack !== previous.active_pack) {
          void loadPackForConfig(next);
          return;
        }
        const fsm = fsmRef.current;
        if (fsm) {
          const overrides = next.action_overrides[next.active_pack] ?? {};
          for (const [actionId, enabled] of Object.entries(overrides)) {
            fsm.setActionEnabled(actionId, enabled);
          }
          setIdleEatEnabled(fsm.isEnabled("idle_eat"));
        }
        reportRegions();
      }),
    );
    register(
      onPetReset(() => {
        fallRef.current = null;
        draggingRef.current = false;
        dockHintRef.current = false;
        fsmRef.current?.land();
        void getWindowMetrics().then((metrics) => {
          setDpiScale(metrics.scale_factor);
          configRef.current = {
            ...configRef.current,
            last_position: { x: metrics.x, y: metrics.y },
          };
        });
      }),
    );

    return () => {
      disposed = true;
      loadGenerationRef.current += 1;
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
      for (const unlisten of unlisteners) {
        unlisten();
      }
      if (bounceTimerRef.current !== null) {
        window.clearTimeout(bounceTimerRef.current);
      }
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
      }
      rendererRef.current?.dispose();
      rendererRef.current = null;
      fsmRef.current = null;
    };
  }, [inTauri]);

  useEffect(() => {
    hudOpenRef.current = hudOpen;
    const frame = requestAnimationFrame(() => reportRegionsRef.current());
    return () => cancelAnimationFrame(frame);
  }, [hudOpen, ready]);

  const handleClick = (clientX: number, clientY: number) => {
    const fsm = fsmRef.current;
    const renderer = rendererRef.current;
    if (!fsm || !renderer) {
      return;
    }

    const snapshotValue = fsm.snapshot();
    const manifest = fsm.getManifest(snapshotValue.actionId);
    if (!manifest) {
      return;
    }

    const region = hitTestRegion(
      manifest,
      renderer.getPetBounds(),
      clientX,
      clientY,
    );
    setLastHit(region ?? "none");
    if (region) {
      setBounce(true);
      if (bounceTimerRef.current !== null) {
        window.clearTimeout(bounceTimerRef.current);
      }
      bounceTimerRef.current = window.setTimeout(() => setBounce(false), 220);
    }
  };

  const startDrag = () => {
    if (draggingRef.current) {
      return;
    }
    pressRef.current = null;
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    draggingRef.current = true;
    dockHintRef.current = false;
    fsmRef.current?.setDragging(true);
    void beginDrag().catch((cause) => {
      draggingRef.current = false;
      fsmRef.current?.land();
      setError(cause instanceof Error ? cause.message : String(cause));
    });
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    if (!ready || draggingRef.current) {
      return;
    }
    pressRef.current = {
      x: event.clientX,
      y: event.clientY,
      startedAt: performance.now(),
      pointerId: event.pointerId,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 某些 WebView 状态下捕获会失败，不影响主流程。
    }

    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
    }
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      startDrag();
    }, 150);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const press = pressRef.current;
    if (!press || draggingRef.current) {
      return;
    }

    const distance = Math.hypot(
      event.clientX - press.x,
      event.clientY - press.y,
    );
    const held = performance.now() - press.startedAt;

    if (distance > 5 || held > 150) {
      startDrag();
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const press = pressRef.current;
    pressRef.current = null;
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // ignore
    }

    if (!press || draggingRef.current) {
      return;
    }

    const distance = Math.hypot(
      event.clientX - press.x,
      event.clientY - press.y,
    );
    const held = performance.now() - press.startedAt;
    if (held < 150 && distance < 5) {
      handleClick(event.clientX, event.clientY);
    }
  };

  const onPointerCancel = () => {
    pressRef.current = null;
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const onContextMenu = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const fsm = fsmRef.current;
    const renderer = rendererRef.current;
    if (!fsm || !renderer) {
      return;
    }
    const manifest = fsm.getManifest(fsm.snapshot().actionId);
    if (!manifest) {
      return;
    }
    const region = hitTestRegion(
      manifest,
      renderer.getPetBounds(),
      event.clientX,
      event.clientY,
    );
    if (!region) {
      return;
    }
    event.preventDefault();
    void showPetMenu().catch((cause) => {
      setError(cause instanceof Error ? cause.message : String(cause));
    });
  };

  const toggleIdleEat = (enabled: boolean) => {
    fsmRef.current?.setActionEnabled("idle_eat", enabled);
    setIdleEatEnabled(enabled);
    const config = configRef.current;
    const packId = config.active_pack;
    const overrides = {
      ...config.action_overrides,
      [packId]: {
        ...(config.action_overrides[packId] ?? {}),
        idle_eat: enabled,
      },
    };
    void updateConfig({ action_overrides: overrides }).catch(() => undefined);
  };

  return (
    <div
      className={
        inTauri
          ? "h-full w-full"
          : "flex min-h-screen items-center justify-center bg-slate-950 p-6"
      }
    >
      <div
        className={[
          "relative select-none overflow-hidden",
          inTauri
            ? ""
            : "rounded-2xl bg-[radial-gradient(circle_at_50%_20%,#1e293b,#0f172a_70%)] ring-1 ring-white/10",
        ].join(" ")}
        style={{ width: STAGE_WIDTH, height: STAGE_HEIGHT }}
        onPointerDown={(event) => {
          if (!isHudTarget(event.target)) {
            event.preventDefault();
          }
        }}
        onMouseDown={(event) => {
          if (!isHudTarget(event.target)) {
            event.preventDefault();
          }
        }}
      >
        <canvas
          ref={canvasRef}
          width={STAGE_WIDTH}
          height={STAGE_HEIGHT}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onMouseDown={(event) => event.preventDefault()}
          onContextMenu={onContextMenu}
          className={[
            "absolute inset-0 h-[460px] w-[420px] touch-none",
            bounce ? "pet-bounce" : "",
          ].join(" ")}
          style={{ transformOrigin: "50% 76%" }}
        />

        <DebugHUD
          open={hudOpen}
          snapshot={snapshot}
          fps={fps}
          ignoring={ignoring}
          dpiScale={dpiScale}
          lastHit={lastHit}
          idleEatEnabled={idleEatEnabled}
          hudRef={hudRef}
          onToggleIdleEat={toggleIdleEat}
          onTriggerIdleEat={() => fsmRef.current?.triggerIdle("idle_eat")}
          onClose={() => setHudOpen(false)}
        />

        {!ready && !error && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-[11px] text-slate-400">
            正在载入动作包…
          </div>
        )}

        {error && (
          <div className="absolute inset-x-4 top-4 rounded-xl border border-rose-400/30 bg-slate-950/90 p-3 font-mono text-[11px] leading-5 text-rose-200">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
