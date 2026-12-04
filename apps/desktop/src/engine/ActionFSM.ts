import type {
  ActionManifest,
  FsmSnapshot,
  Priority,
  SegmentName,
} from "./types";

const BASE_ACTION = "idle_stand";
const DRAG_ACTION = "drag_struggle";

function randomInt(min: number, max: number): number {
  const low = Math.ceil(Math.min(min, max));
  const high = Math.floor(Math.max(min, max));
  return low + Math.floor(Math.random() * (high - low + 1));
}

function actionDuration(manifest: ActionManifest, loops: number): number {
  const fps = manifest.fps > 0 ? manifest.fps : 12;
  const count = (range: readonly [number, number] | undefined): number =>
    range ? range[1] - range[0] + 1 : 0;
  const frames =
    count(manifest.segments.enter) +
    count(manifest.segments.loop) * Math.max(1, loops) +
    count(manifest.segments.exit);
  return frames / fps;
}

export class ActionFSM {
  private readonly manifests = new Map<string, ActionManifest>();
  private readonly enabled = new Map<string, boolean>();
  private readonly cooldownUntil = new Map<string, number>();

  private currentId = BASE_ACTION;
  private segment: SegmentName = "loop";
  private frameIndex = 0;
  private elapsed = 0;
  private loopsDone = 0;
  private loopsTarget = 1;
  private priority: Priority = 3;
  private lastTick = 0;
  private nextIdleAt = 0;
  private started = false;
  private docked = false;

  constructor(manifests: ActionManifest[]) {
    for (const manifest of manifests) {
      this.manifests.set(manifest.id, manifest);
      this.enabled.set(manifest.id, manifest.enabled !== false);
    }
    if (!this.manifests.has(BASE_ACTION)) {
      throw new Error(`base action "${BASE_ACTION}" missing from pack`);
    }
  }

  start(now = performance.now()): void {
    this.started = true;
    this.lastTick = now;
    this.nextIdleAt = now + 3000;
    this.begin(BASE_ACTION, 3, 1, now);
  }

  tick(now: number): void {
    if (!this.started) {
      return;
    }
    const dt = Math.min(0.1, Math.max(0, (now - this.lastTick) / 1000));
    this.lastTick = now;
    if (dt === 0) {
      return;
    }

    const manifest = this.manifests.get(this.currentId);
    if (!manifest) {
      return;
    }

    const fps = manifest.fps > 0 ? manifest.fps : 12;
    const frameDuration = 1 / fps;
    this.elapsed += dt;

    let guard = 0;
    while (this.elapsed >= frameDuration && guard < 240) {
      this.elapsed -= frameDuration;
      this.advance(now);
      guard += 1;
    }
  }

  snapshot(): FsmSnapshot {
    return {
      actionId: this.currentId,
      segment: this.segment,
      frameIndex: this.frameIndex,
      priority: this.priority,
      loopsDone: this.loopsDone,
      loopsTarget: this.loopsTarget,
      docked: this.docked,
    };
  }

  getManifest(actionId: string): ActionManifest | undefined {
    return this.manifests.get(actionId);
  }

  isEnabled(actionId: string): boolean {
    return this.enabled.get(actionId) ?? false;
  }

  setActionEnabled(actionId: string, enabled: boolean, now = performance.now()): void {
    if (!this.manifests.has(actionId)) {
      return;
    }
    this.enabled.set(actionId, enabled);

    const manifest = this.manifests.get(actionId);
    if (
      !enabled &&
      manifest?.category === "idle" &&
      this.currentId === actionId
    ) {
      this.forceExit(now);
    }
  }

  /** 设置面板里的“立即触发”，忽略冷却，但不打断 P0 拖拽/下落。 */
  triggerIdle(actionId: string, now = performance.now()): boolean {
    if (this.priority === 0) {
      return false;
    }
    const manifest = this.manifests.get(actionId);
    if (!manifest) {
      return false;
    }
    const loops = randomInt(
      manifest.loop_count_range[0],
      manifest.loop_count_range[1],
    );
    return this.begin(actionId, 3, loops, now);
  }

  setDragging(active: boolean, now = performance.now()): void {
    if (!active) {
      return;
    }
    this.docked = false;
    const actionId = this.manifests.has(DRAG_ACTION) ? DRAG_ACTION : BASE_ACTION;
    this.begin(actionId, 0, Number.POSITIVE_INFINITY, now);
  }

  /** 吸附到窗口顶边时优先 dock_sit；没有则回退 idle_stand。 */
  setDocked(active: boolean, now = performance.now()): void {
    this.docked = active;
    if (active) {
      const dock = Array.from(this.manifests.values()).find(
        (manifest) => manifest.category === "dock" || manifest.id === "dock_sit",
      );
      if (dock) {
        this.begin(dock.id, 2, Number.POSITIVE_INFINITY, now);
        return;
      }
      this.begin(BASE_ACTION, 3, 1, now);
      return;
    }
    this.begin(BASE_ACTION, 3, 1, now);
    this.nextIdleAt = now + 1500;
  }

  setFalling(active: boolean): void {
    if (!active) {
      return;
    }
    this.priority = 0;
    this.loopsTarget = Number.POSITIVE_INFINITY;
  }

  land(now = performance.now()): void {
    this.docked = false;
    this.begin(BASE_ACTION, 3, 1, now);
    this.nextIdleAt = now + 2500;
  }

  private begin(
    actionId: string,
    priority: Priority,
    loops: number,
    now: number,
  ): boolean {
    const manifest = this.manifests.get(actionId);
    if (!manifest) {
      return false;
    }

    this.currentId = actionId;
    this.priority = priority;
    this.loopsDone = 0;
    this.loopsTarget = loops;
    this.segment = manifest.segments.enter ? "enter" : "loop";
    const range = this.currentRange(manifest);
    if (!range) {
      this.segment = "loop";
      const loop = manifest.segments.loop;
      this.frameIndex = loop[0];
    } else {
      this.frameIndex = range[0];
    }
    this.elapsed = 0;

    if (manifest.category === "idle") {
      const duration = actionDuration(manifest, loops);
      const cooldown = Math.max(0, manifest.cooldown_sec);
      this.cooldownUntil.set(actionId, now + (duration + cooldown) * 1000);
    }

    return true;
  }

  private currentRange(manifest: ActionManifest): readonly [number, number] | undefined {
    return manifest.segments[this.segment];
  }

  private advance(now: number): void {
    const manifest = this.manifests.get(this.currentId);
    if (!manifest) {
      return;
    }
    const range = this.currentRange(manifest);
    if (!range) {
      this.finish(now);
      return;
    }

    if (this.frameIndex < range[1]) {
      this.frameIndex += 1;
      return;
    }

    if (this.segment === "enter") {
      this.segment = "loop";
      this.frameIndex = manifest.segments.loop[0];
      this.elapsed = 0;
      return;
    }

    if (this.segment === "loop") {
      this.loopsDone += 1;
      if (this.loopsDone >= this.loopsTarget) {
        const exit = manifest.segments.exit;
        if (exit) {
          this.segment = "exit";
          this.frameIndex = exit[0];
          this.elapsed = 0;
        } else {
          this.finish(now);
        }
      } else {
        this.frameIndex = range[0];
        this.elapsed = 0;
      }
      return;
    }

    this.finish(now);
  }

  private finish(now: number): void {
    if (this.currentId === BASE_ACTION) {
      this.startIdleOrBase(now);
      return;
    }

    if (this.priority === 0) {
      const manifest = this.manifests.get(this.currentId);
      const range = manifest ? this.currentRange(manifest) : undefined;
      if (range) {
        this.frameIndex = range[0];
        this.elapsed = 0;
      }
      return;
    }

    this.begin(BASE_ACTION, 3, 1, now);
    this.nextIdleAt = now + 2500;
  }

  private startIdleOrBase(now: number): void {
    if (this.docked) {
      const dock = Array.from(this.manifests.values()).find(
        (manifest) => manifest.category === "dock" || manifest.id === "dock_sit",
      );
      this.begin(dock ? dock.id : BASE_ACTION, dock ? 2 : 3, Number.POSITIVE_INFINITY, now);
      return;
    }
    if (now < this.nextIdleAt) {
      this.begin(BASE_ACTION, 3, 1, now);
      return;
    }

    const candidates = Array.from(this.manifests.values()).filter(
      (manifest) =>
        manifest.category === "idle" &&
        this.enabled.get(manifest.id) === true &&
        manifest.weight > 0 &&
        (this.cooldownUntil.get(manifest.id) ?? 0) <= now,
    );

    if (candidates.length === 0) {
      this.begin(BASE_ACTION, 3, 1, now);
      this.nextIdleAt = now + 1500;
      return;
    }

    const total = candidates.reduce((sum, item) => sum + item.weight, 0);
    let cursor = Math.random() * total;
    let chosen = candidates[candidates.length - 1];
    for (const candidate of candidates) {
      cursor -= candidate.weight;
      if (cursor <= 0) {
        chosen = candidate;
        break;
      }
    }

    if (!chosen) {
      this.begin(BASE_ACTION, 3, 1, now);
      return;
    }

    const loops = randomInt(
      chosen.loop_count_range[0],
      chosen.loop_count_range[1],
    );
    if (!this.begin(chosen.id, 3, loops, now)) {
      this.begin(BASE_ACTION, 3, 1, now);
      return;
    }

    this.nextIdleAt = now + 5000;
  }

  private forceExit(now: number): void {
    const manifest = this.manifests.get(this.currentId);
    const exit = manifest?.segments.exit;
    if (manifest && exit) {
      this.segment = "exit";
      this.frameIndex = exit[0];
      this.loopsDone = this.loopsTarget;
      this.elapsed = 0;
    } else {
      this.begin(BASE_ACTION, 3, 1, now);
    }
  }
}
