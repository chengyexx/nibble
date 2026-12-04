import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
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

export interface LastPosition {
  x: number;
  y: number;
}

export interface AppConfig {
  active_pack: string;
  pet_scale: number;
  gravity_enabled: boolean;
  docking_enabled: boolean;
  action_overrides: Record<string, Record<string, boolean>>;
  custom_packs_dir: string | null;
  last_position: LastPosition | null;
}

export interface PackSummary {
  id: string;
  name: string;
  author: string;
  version: string;
  preview_action: string;
  action_count: number;
  builtin: boolean;
}

export interface DockPayload {
  active?: boolean;
  left: number;
  top: number;
  right: number;
  bottom: number;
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

export function resetPetPosition(): Promise<WindowMetrics> {
  return invoke<WindowMetrics>("reset_pet_position");
}

export function showPetMenu(): Promise<void> {
  return invoke("show_pet_menu");
}

export function getConfig(): Promise<AppConfig> {
  return invoke<AppConfig>("get_config");
}

export function updateConfig(patch: Record<string, unknown>): Promise<AppConfig> {
  return invoke<AppConfig>("update_config", { patch });
}

export function rememberPosition(x: number, y: number): Promise<void> {
  return invoke("remember_position", { x, y });
}

export function listActionPacks(): Promise<PackSummary[]> {
  return invoke<PackSummary[]>("list_action_packs");
}

export function importActionPack(sourceDir: string): Promise<PackSummary> {
  return invoke<PackSummary>("import_action_pack", { sourceDir });
}

export function openPacksDir(): Promise<void> {
  return invoke("open_packs_dir");
}

export function openSettingsWindow(): Promise<void> {
  return invoke("open_settings_window");
}

export function emitToggleHud(): Promise<void> {
  return emit("toggle-hud");
}

export function emitPreviewAction(actionId: string): Promise<void> {
  return emit("preview-action", { actionId });
}

export function onConfigUpdated(
  handler: (config: AppConfig) => void,
): Promise<UnlistenFn> {
  return listen<AppConfig>("config-updated", (event) => handler(event.payload));
}

export function onDockCandidate(
  handler: (payload: DockPayload) => void,
): Promise<UnlistenFn> {
  return listen<DockPayload>("dock-candidate", (event) => handler(event.payload));
}

export function onDockEngaged(
  handler: (payload: DockPayload) => void,
): Promise<UnlistenFn> {
  return listen<DockPayload>("dock-engaged", (event) => handler(event.payload));
}

export function onDockReleased(handler: () => void): Promise<UnlistenFn> {
  return listen("dock-released", () => handler());
}

export function onPreviewAction(
  handler: (actionId: string) => void,
): Promise<UnlistenFn> {
  return listen<{ actionId: string }>("preview-action", (event) =>
    handler(event.payload.actionId),
  );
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
