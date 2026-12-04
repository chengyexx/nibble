import type { ActionManifest, Rect } from "./types";
import { PET_SCALE_MAX, PET_SCALE_MIN, PET_SIZE, STAGE_HEIGHT, STAGE_WIDTH } from "./types";

export const GRAVITY = 2600;
export const TERMINAL_VELOCITY = 2400;
const POSITION_KEY = "nibble.pet.position";

export interface PhysicalWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MetricsLike {
  x: number;
  y: number;
  width: number;
  height: number;
  scale_factor: number;
  work_area: PhysicalWorkArea;
}

export interface FallState {
  x: number;
  y: number;
  vy: number;
  width: number;
  height: number;
  scale: number;
  work: PhysicalWorkArea;
  targetY: number;
}

export interface FallStep {
  x: number;
  y: number;
  done: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function petBoundsForScale(scale: number): Rect {
  const safe = Number.isFinite(scale) ? clamp(scale, PET_SCALE_MIN, PET_SCALE_MAX) : 1;
  const size = Math.round(PET_SIZE * safe);
  return {
    x: (STAGE_WIDTH - size) / 2,
    y: STAGE_HEIGHT - size,
    width: size,
    height: size,
  };
}

export function createFallState(metrics: MetricsLike): FallState {
  const work = metrics.work_area;
  const targetY = work.y + work.height - metrics.height;
  const maxX = work.x + work.width - metrics.width;
  const x = clamp(metrics.x, work.x, Math.max(work.x, maxX));
  const y = Math.min(metrics.y, targetY);

  return {
    x,
    y,
    vy: 0,
    width: metrics.width,
    height: metrics.height,
    scale: metrics.scale_factor,
    work,
    targetY,
  };
}

export function stepFall(state: FallState, dt: number): FallStep {
  const maxX = state.work.x + state.work.width - state.width;
  state.x = clamp(state.x, state.work.x, Math.max(state.work.x, maxX));

  const velocity = Math.min(
    state.vy + GRAVITY * state.scale * dt,
    TERMINAL_VELOCITY * state.scale,
  );
  state.vy = velocity;

  let y = state.y + velocity * dt;
  if (y >= state.targetY) {
    state.y = state.targetY;
    state.vy = 0;
    return { x: state.x, y: state.y, done: true };
  }

  state.y = y;
  return { x: state.x, y, done: false };
}

export function hitTestRegion(
  manifest: ActionManifest,
  bounds: Rect,
  clientX: number,
  clientY: number,
): string | null {
  if (
    clientX < bounds.x ||
    clientX > bounds.x + bounds.width ||
    clientY < bounds.y ||
    clientY > bounds.y + bounds.height
  ) {
    return null;
  }

  const nx = (clientX - bounds.x) / bounds.width;
  const ny = (clientY - bounds.y) / bounds.height;

  for (const [name, rect] of Object.entries(manifest.hitboxes ?? {})) {
    const [x1, y1, x2, y2] = rect;
    if (nx >= x1 && nx <= x2 && ny >= y1 && ny <= y2) {
      return name;
    }
  }
  return null;
}

export function savePosition(x: number, y: number): void {
  try {
    localStorage.setItem(POSITION_KEY, JSON.stringify({ x, y }));
  } catch {
    // localStorage 不可用时静默忽略。
  }
}

export function loadSavedPosition(): { x: number; y: number } | null {
  try {
    const raw = localStorage.getItem(POSITION_KEY);
    if (!raw) {
      return null;
    }
    const value = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (typeof value.x !== "number" || typeof value.y !== "number") {
      return null;
    }
    return { x: value.x, y: value.y };
  } catch {
    return null;
  }
}
