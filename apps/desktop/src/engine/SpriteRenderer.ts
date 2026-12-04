import type {
  ActionManifest,
  IPetRenderer,
  PackResponse,
  Rect,
} from "./types";
import { STAGE_HEIGHT, STAGE_WIDTH } from "./types";
import { petBoundsForScale } from "./Physics";

interface LoadedAction {
  manifest: ActionManifest;
  bitmap: ImageBitmap;
}

export class SpriteCanvasRenderer implements IPetRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly actions = new Map<string, LoadedAction>();
  private currentAction: string | null = null;
  private currentFrame = 0;
  private dpr = 0;
  private scale = 1;

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable");
    }
    this.canvas = canvas;
    this.ctx = ctx;
  }

  async loadPack(source: PackResponse): Promise<void> {
    this.dispose();

    await Promise.all(
      source.actions.map(async (action) => {
        const response = await fetch(action.sprite_data_url);
        const blob = await response.blob();
        const bitmap = await createImageBitmap(blob);
        this.actions.set(action.manifest.id, {
          manifest: action.manifest,
          bitmap,
        });
      }),
    );

    this.ensureCanvasSize();
  }

  playFrame(actionId: string, frameIndex: number): void {
    if (!this.actions.has(actionId)) {
      return;
    }
    this.currentAction = actionId;
    this.currentFrame = Math.max(0, Math.floor(frameIndex));
  }

  render(): void {
    this.ensureCanvasSize();
    this.ctx.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

    if (!this.currentAction) {
      return;
    }
    const action = this.actions.get(this.currentAction);
    if (!action) {
      return;
    }

    const [frameWidth, frameHeight] = action.manifest.frame_size;
    const columns = Math.max(1, action.manifest.columns);
    const column = this.currentFrame % columns;
    const row = Math.floor(this.currentFrame / columns);
    const bounds = this.getPetBounds();

    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = "high";
    this.ctx.drawImage(
      action.bitmap,
      column * frameWidth,
      row * frameHeight,
      frameWidth,
      frameHeight,
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
    );
  }

  getPetBounds(): Rect {
    return petBoundsForScale(this.scale);
  }

  setScale(scale: number): void {
    this.scale = Number.isFinite(scale) ? scale : 1;
  }

  dispose(): void {
    for (const action of this.actions.values()) {
      action.bitmap.close();
    }
    this.actions.clear();
    this.currentAction = null;
    this.currentFrame = 0;
  }

  private ensureCanvasSize(): void {
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    if (dpr === this.dpr) {
      return;
    }
    this.dpr = dpr;
    this.canvas.width = Math.round(STAGE_WIDTH * dpr);
    this.canvas.height = Math.round(STAGE_HEIGHT * dpr);
    this.canvas.style.width = `${STAGE_WIDTH}px`;
    this.canvas.style.height = `${STAGE_HEIGHT}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}
