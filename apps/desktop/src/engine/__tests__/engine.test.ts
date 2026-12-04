import { describe, expect, it } from "vitest";
import { ActionFSM } from "../ActionFSM";
import {
  createFallState,
  hitTestRegion,
  petBoundsForScale,
  stepFall,
} from "../Physics";
import type { ActionManifest } from "../types";
import {
  applyActionOverrides,
  clampPetScale,
} from "../../services/configSync";

function manifest(
  overrides: Partial<ActionManifest> & Pick<ActionManifest, "id" | "category">,
): ActionManifest {
  return {
    name: overrides.id,
    fps: 10,
    frame_size: [64, 64],
    columns: 8,
    segments: { loop: [0, 2] },
    loop_count_range: [1, 1],
    weight: 100,
    cooldown_sec: 0,
    enabled: true,
    interruptible: true,
    ...overrides,
  };
}

const base = manifest({
  id: "idle_stand",
  category: "base",
  segments: { loop: [0, 2] },
});

const eat = manifest({
  id: "idle_eat",
  category: "idle",
  segments: { enter: [0, 1], loop: [2, 3], exit: [4, 5] },
  weight: 40,
});

const drag = manifest({
  id: "drag_struggle",
  category: "drag",
  segments: { loop: [0, 1] },
  weight: 0,
});

const dock = manifest({
  id: "dock_sit",
  category: "dock",
  segments: { loop: [0, 1] },
  weight: 0,
});

function advance(fsm: ActionFSM, from: number, seconds: number): number {
  let now = from;
  const steps = Math.round(seconds * 10);
  for (let index = 0; index < steps; index += 1) {
    now += 100;
    fsm.tick(now);
  }
  return now;
}

describe("ActionFSM", () => {
  it("plays enter -> loop -> exit -> base for an idle action", () => {
    const fsm = new ActionFSM([base, eat, drag]);
    fsm.start(0);

    expect(fsm.triggerIdle("idle_eat", 0)).toBe(true);
    expect(fsm.snapshot().segment).toBe("enter");

    let now = advance(fsm, 0, 0.2);
    expect(fsm.snapshot().segment).toBe("loop");

    now = advance(fsm, now, 0.2);
    expect(fsm.snapshot().segment).toBe("exit");

    now = advance(fsm, now, 0.2);
    expect(fsm.snapshot().actionId).toBe("idle_stand");
  });

  it("smoothly exits an idle action when it is disabled", () => {
    const fsm = new ActionFSM([base, eat, drag]);
    fsm.start(0);
    fsm.triggerIdle("idle_eat", 0);
    const now = advance(fsm, 0, 0.2);

    fsm.setActionEnabled("idle_eat", false, now);
    expect(fsm.snapshot().segment).toBe("exit");

    const done = advance(fsm, now, 0.2);
    expect(fsm.snapshot().actionId).toBe("idle_stand");
    expect(done).toBeGreaterThan(now);
  });

  it("keeps P0 dragging and rejects idle previews", () => {
    const fsm = new ActionFSM([base, eat, drag]);
    fsm.start(0);

    fsm.setDragging(true, 0);
    expect(fsm.snapshot().priority).toBe(0);
    expect(fsm.snapshot().actionId).toBe("drag_struggle");
    expect(fsm.triggerIdle("idle_eat", 0)).toBe(false);

    fsm.land(0);
    expect(fsm.snapshot().priority).toBe(3);
    expect(fsm.snapshot().actionId).toBe("idle_stand");
  });

  it("switches to dock_sit while docked and returns to base on release", () => {
    const fsm = new ActionFSM([base, eat, drag, dock]);
    fsm.start(0);

    fsm.setDocked(true, 0);
    expect(fsm.snapshot().docked).toBe(true);
    expect(fsm.snapshot().actionId).toBe("dock_sit");
    expect(fsm.snapshot().priority).toBe(2);

    fsm.setDocked(false, 1000);
    expect(fsm.snapshot().docked).toBe(false);
    expect(fsm.snapshot().actionId).toBe("idle_stand");
  });
});

describe("Physics", () => {
  it("clamps off-screen windows and lands on the work-area bottom", () => {
    const state = createFallState({
      x: -500,
      y: 100,
      width: 420,
      height: 460,
      scale_factor: 1,
      work_area: { x: 0, y: 0, width: 1000, height: 800 },
    });

    expect(state.x).toBe(0);

    let step = { x: state.x, y: state.y, done: false };
    for (let index = 0; index < 600 && !step.done; index += 1) {
      step = stepFall(state, 1 / 60);
    }

    expect(step.done).toBe(true);
    expect(step.y).toBe(340);
  });

  it("maps clicks to head/body hitboxes", () => {
    const bounds = { x: 100, y: 240, width: 220, height: 220 };
    const target = manifest({
      id: "idle_stand",
      category: "base",
      hitboxes: {
        head: [0.25, 0.15, 0.75, 0.48],
        body: [0.22, 0.48, 0.78, 0.88],
      },
    });

    expect(hitTestRegion(target, bounds, 210, 310)).toBe("head");
    expect(hitTestRegion(target, bounds, 210, 400)).toBe("body");
    expect(hitTestRegion(target, bounds, 10, 10)).toBeNull();
  });

  it("computes scaled pet bounds within the stage", () => {
    const normal = petBoundsForScale(1);
    expect(normal).toEqual({ x: 100, y: 240, width: 220, height: 220 });

    const large = petBoundsForScale(1.5);
    expect(large.width).toBe(330);
    expect(large.x).toBe(45);
    expect(large.y).toBe(130);

    expect(petBoundsForScale(9).width).toBe(330);
    expect(petBoundsForScale(0).width).toBe(132);
  });
});

describe("config sync", () => {
  it("applies per-pack action overrides without mutating input", () => {
    const manifests = [base, eat];
    const result = applyActionOverrides(manifests, "dev_mochi", {
      dev_mochi: { idle_eat: false },
    });
    expect(result[0]!.enabled).toBe(true);
    expect(result[1]!.enabled).toBe(false);
    expect(eat.enabled).toBe(true);
  });

  it("clamps pet scale to the supported range", () => {
    expect(clampPetScale(1.234)).toBe(1.23);
    expect(clampPetScale(9)).toBe(1.5);
    expect(clampPetScale(0.1)).toBe(0.6);
  });
});
