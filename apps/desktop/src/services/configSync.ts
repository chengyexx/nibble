import type { ActionManifest } from "../engine/types";
import { PET_SCALE_MAX, PET_SCALE_MIN } from "../engine/types";

export interface ActionOverrides {
  [packId: string]: Record<string, boolean>;
}

export function clampPetScale(value: number): number {
  const safe = Number.isFinite(value) ? value : 1;
  return Math.round(Math.min(PET_SCALE_MAX, Math.max(PET_SCALE_MIN, safe)) * 100) / 100;
}

/** 把 config.action_overrides[pack] 合并进 manifest.enabled，不改原始数据。 */
export function applyActionOverrides(
  manifests: ActionManifest[],
  packId: string,
  overrides: ActionOverrides,
): ActionManifest[] {
  const packOverrides = overrides[packId] ?? {};
  return manifests.map((manifest) =>
    manifest.id in packOverrides
      ? { ...manifest, enabled: packOverrides[manifest.id] === true }
      : manifest,
  );
}
