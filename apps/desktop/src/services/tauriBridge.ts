import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { PackResponse, Rect } from "../engine/types";

export interface WorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowMetrics {
  x: number;
  y: number;
  width: number;
  height: number;
  scale_factor: number;
  dpi: number;
  work_area: WorkArea;
}

export interface PassthroughPayload {
  ignoring: boolean;
  hit: boolean;
}

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function loadActionPack(packName: string): Promise<PackResponse> {
  return invoke<PackResponse>("load_action_pack", { packName });
}

export function getWindowMetrics(): Promise<WindowMetrics> {
  return invoke<WindowMetrics>("get_window_metrics");
}

export function moveWindowPhysical(x: number, y: number): Promise<void> {
  return invoke("move_window_physical", { x, y });
}

export function beginDrag(): Promise<void> {
  return invoke("begin_drag");
}

export function setInteractiveRegions(regions: Rect[]): Promise<void> {
  return invoke("set_interactive_regions", { regions });
}

export function setFocusable(focusable: boolean): Promise<void> {
  return invoke("set_focusable", { focusable });
}

export function resetPetToPrimary(): Promise<WindowMetrics> {
  return invoke<WindowMetrics>("reset_pet_to_primary");
}

export function onDragStarted(handler: () => void): Promise<UnlistenFn> {
  return listen("drag-started", () => handler());
}

export function onDragForceEnd(handler: () => void): Promise<UnlistenFn> {
  return listen("drag-force-end", () => handler());
}

export function onPassthroughChanged(
  handler: (payload: PassthroughPayload) => void,
): Promise<UnlistenFn> {
  return listen<PassthroughPayload>("passthrough-changed", (event) =>
    handler(event.payload),
  );
}

export function onToggleHud(handler: () => void): Promise<UnlistenFn> {
  return listen("toggle-hud", () => handler());
}

export function onPetReset(handler: () => void): Promise<UnlistenFn> {
  return listen("pet-reset", () => handler());
}
