// Corals grow in stands. Where one kind has taken hold it crowds the others out, so a reef is a thicket of
// staghorn here, a field of tables there, a garden of boulder corals past them, each densest and biggest in its
// middle, rather than every kind sprinkled evenly everywhere. Each kind has a slow noise of its own: where it is
// high, that kind is favoured many times over. Shared by the home reef (reef.js) and the others (outer-plan.js).
import { fbm2, smooth } from '../core/noise.js';

// each kind's noise is shifted by its name, so it is the same whoever asks first
const OFFSET = {};
const offset = (kind) => {
  if (OFFSET[kind]) return OFFSET[kind];
  let h = 7;
  for (let i = 0; i < kind.length; i++) h = (h * 31 + kind.charCodeAt(i)) % 997;
  return (OFFSET[kind] = [h * 1.37 + 5.1, h * 0.93 - 41.7]);
};

/** How strongly `kind` is favoured at (x, z): from about 0.12 (crowded out) to 5 (the middle of its stand). */
export function standBoost(kind, x, z, seed = 0) {
  const [ox, oz] = offset(kind);
  const t = smooth(-0.06, 0.2, fbm2(x * 0.07 + ox + seed * 0.37, z * 0.07 + oz - seed * 0.21, 2));
  return 0.12 + t * t * 4.9;
}
