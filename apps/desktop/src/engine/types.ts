/** 与 assets/packs/<pack>/manifest.json、pack.json 对应的类型。 */

export type FrameRange = readonly [start: number, end: number];

/** 归一化矩形 [x1, y1, x2, y2]，原点左上角 */
export type NormalizedRect = readonly [
  x1: number,
  y1: number,
  x2: number,
  y2: number,
];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ActionCategory =
  | "base"
  | "idle"
  | "drag"
  | "dock"
  | "react"
  | "agent"
  | "sleep";

export interface ActionSegments {
  enter?: FrameRange;
  loop: FrameRange;
  exit?: FrameRange;
}

export interface ActionManifest {
  id: string;
  name: string;
  category: ActionCategory;
  fps: number;
  frame_size: readonly [width: number, height: number];
  columns: number;
  segments: ActionSegments;
  loop_count_range: readonly [min: number, max: number];
  weight: number;
  cooldown_sec: number;
  enabled: boolean;
  interruptible: boolean;
  hitboxes?: Record<string, NormalizedRect>;
}

export interface PetPack {
  id: string;
  name: string;
  author?: string;
  version: string;
  default_scale: number;
  anchor: readonly [x: number, y: number];
  actions_dir: string;
  preview_action?: string;
  actions?: string[];
}

export interface ActionAsset {
  manifest: ActionManifest;
  sprite_data_url: string;
}

export interface PackResponse {
  pack: PetPack;
  actions: ActionAsset[];
}

export type Priority = 0 | 1 | 2 | 3;

export type SegmentName = "enter" | "loop" | "exit";

export interface FsmSnapshot {
  actionId: string;
  segment: SegmentName;
  frameIndex: number;
  priority: Priority;
  loopsDone: number;
  loopsTarget: number;
  docked: boolean;
}

export interface IPetRenderer {
  loadPack(source: PackResponse): Promise<void>;
  playFrame(actionId: string, frameIndex: number): void;
  render(): void;
  getPetBounds(): Rect;
  setScale(scale: number): void;
  dispose(): void;
}

export const STAGE_WIDTH = 420;
export const STAGE_HEIGHT = 460;
export const PET_SIZE = 220;
export const PET_SCALE_MIN = 0.6;
export const PET_SCALE_MAX = 1.5;
