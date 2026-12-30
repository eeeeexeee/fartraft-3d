import type { CourseData, CoursePreset, GateObstacle, MovingLogObstacle, RockObstacle, TreeProp } from '../types';
import { COURSE_PRESETS } from './constants';
import { createRng, randRange } from './rng';

export function getCoursePreset(courseId: number): CoursePreset {
  return COURSE_PRESETS[Math.abs(courseId) % COURSE_PRESETS.length];
}

/**
 * Generates a deterministic river obstacle course from preset + seed.
 * Forward direction is -Z, starting at z = 0 and finishing at z = -courseLength.
 */
export function buildCourse(courseId: number, seedOverride?: number): CourseData {
  const preset = getCoursePreset(courseId);
  const seed = seedOverride ?? preset.seed;
  const rng = createRng(seed + courseId * 9973);

  const curveAmp = courseId === 0 ? 4.2 : courseId === 1 ? 6.0 : 5.2;
  const curveFreq = courseId === 0 ? 0.022 : courseId === 1 ? 0.028 : 0.034;
  const phase = randRange(rng, 0, Math.PI * 2);

  const getCenterX = (z: number): number => {
    const dist = Math.max(0, -z);
    // Smoothly ramp curve amplitude from 0 at start & finish so gates/raft spawn clean
    const startFade = Math.min(1, dist / 28);
    const endFade = Math.min(1, Math.max(0, preset.courseLength - dist) / 26);
    const fade = startFade * startFade * (3 - 2 * startFade) * endFade * endFade * (3 - 2 * endFade);
    return (
      Math.sin(dist * curveFreq + phase * 0.25) * curveAmp +
      Math.sin(dist * curveFreq * 0.45 + 1.3) * (curveAmp * 0.4)
    ) * fade;
  };

  const gates: GateObstacle[] = [];
  const rocks: RockObstacle[] = [];
  const logs: MovingLogObstacle[] = [];
  const trees: TreeProp[] = [];

  // Place wooden slalom gates evenly down the river
  const gateSpacing = (preset.courseLength - 58) / Math.max(1, preset.gateCount);
  for (let i = 0; i < preset.gateCount; i++) {
    const z = -(30 + i * gateSpacing + randRange(rng, -5, 5));
    const center = getCenterX(z);
    const halfWidth = courseId === 0 ? 4.7 : courseId === 1 ? 4.0 : 3.45;
    const maxShift = Math.max(0, preset.riverHalfWidth - halfWidth - 1.4);
    const shift = randRange(rng, -maxShift * 0.72, maxShift * 0.72);
    gates.push({
      id: i,
      x: center + shift,
      z,
      halfWidth,
      postRadius: 0.46,
      tilt: randRange(rng, -0.09, 0.09),
    });
  }

  // Place jagged rocks while preserving navigable passages
  let attempts = 0;
  while (rocks.length < preset.rockCount && attempts < preset.rockCount * 14) {
    attempts++;
    const z = -randRange(rng, 18, preset.courseLength - 20);
    const center = getCenterX(z);
    const radius = randRange(rng, 1.05, 2.05);
    const offset = randRange(rng, -(preset.riverHalfWidth - radius - 0.9), preset.riverHalfWidth - radius - 0.9);
    const x = center + offset;

    // Avoid blocking gate openings directly
    const nearGate = gates.some((g) => Math.abs(g.z - z) < 10.5 && Math.abs(g.x - x) < g.halfWidth + radius + 1.2);
    if (nearGate) continue;

    // Avoid overlapping existing rocks too tightly (always leave raft clearance)
    const tooClose = rocks.some((r) => {
      const dx = r.x - x;
      const dz = r.z - z;
      return Math.hypot(dx, dz) < r.radius + radius + 4.4;
    });
    if (tooClose) continue;

    rocks.push({
      id: rocks.length,
      x,
      z,
      radius,
      height: randRange(rng, 1.0, 2.35),
      rotation: randRange(rng, 0, Math.PI * 2),
      variant: Math.floor(rng() * 3),
    });
  }

  // Place floating hazard logs that drift gently side-to-side across clear open channels
  const logSpacing = (preset.courseLength - 68) / Math.max(1, preset.logCount);
  for (let i = 0; i < preset.logCount; i++) {
    let shiftedZ = -(38 + i * logSpacing + randRange(rng, -8, 8));
    // Nudge Z until clear of both gate posts and static boulders
    for (let tries = 0; tries < 6; tries++) {
      const hitsGate = gates.some((g) => Math.abs(g.z - shiftedZ) < 6.5);
      const hitsRock = rocks.some((r) => Math.abs(r.z - shiftedZ) < r.radius + 2.9);
      if (!hitsGate && !hitsRock) break;
      shiftedZ -= 4.8;
    }
    if (shiftedZ < -(preset.courseLength - 18)) continue;
    const center = getCenterX(shiftedZ);
    const halfLength = randRange(rng, 1.85, 2.75);
    const maxAmp = Math.max(1.2, preset.riverHalfWidth - halfLength - 1.5);
    logs.push({
      id: i,
      baseX: center,
      z: shiftedZ,
      halfLength,
      radius: 0.56,
      amplitude: randRange(rng, maxAmp * 0.48, maxAmp * 0.92),
      speed: randRange(rng, 0.55, 1.05 + courseId * 0.25) * (rng() < 0.5 ? -1 : 1),
      phase: randRange(rng, 0, Math.PI * 2),
      currentX: center,
    });
  }

  // Populate low-poly trees along both raised riverbanks
  for (let z = 22; z >= -(preset.courseLength + 45); z -= 5.8) {
    const center = getCenterX(z);
    for (const side of [-1, 1]) {
      if (rng() < 0.2) continue;
      const bankDist = preset.riverHalfWidth + randRange(rng, 3.8, 16.5);
      trees.push({
        x: center + side * bankDist,
        z: z + randRange(rng, -2.2, 2.2),
        scale: randRange(rng, 0.78, 1.55),
        variant: Math.floor(rng() * 3),
        rotation: randRange(rng, 0, Math.PI * 2),
      });
      // Background tree line for lush depth
      if (rng() < 0.65) {
        trees.push({
          x: center + side * (preset.riverHalfWidth + randRange(rng, 12, 25)),
          z: z + randRange(rng, -3, 3),
          scale: randRange(rng, 1.05, 1.95),
          variant: Math.floor(rng() * 3),
          rotation: randRange(rng, 0, Math.PI * 2),
        });
      }
    }
  }

  return {
    preset,
    seed,
    rocks,
    gates,
    logs,
    trees,
    getCenterX,
  };
}
