// Paints the jungle's atlas and builds every tree and big plant shape off the main thread (jungle.js).
import { paintAtlas, deriveNormals } from './jungle-atlas.js';
import { JUNGLE, UNDER, setDetail } from './jungle-species.js';
import { shapeList, makeShape } from './trees-species.js';

/** Everything the page needs, as transferable arrays. */
/**
 * The ground plants are placed and scaled by the ground's planting (ground-plan.js), which was written for the
 * old shapes: each new one is brought to the old one's height and spread (ground-plants.js, lod 0), its foot on
 * the ground.
 */
const FIT = { shrub: { h: 1.2, r: 0.75 }, shrubBeach: { h: 0.9, r: 0.78 }, swordFern: { h: 0.7, r: 0.72 }, taro: { h: 0.95, r: 0.62 } };
function fit(s, want) {
  if (!want) return s;
  const P = s.position;
  let y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < P.length; i += 3) { y0 = Math.min(y0, P[i + 1]); y1 = Math.max(y1, P[i + 1]); }
  // the spread: most of the leaves, not the odd frond tip
  const rs = [];
  for (let i = 0; i < P.length; i += 3) rs.push(Math.hypot(P[i], P[i + 2]));
  rs.sort((a, b) => a - b);
  const r = rs[Math.floor(rs.length * 0.95)] || 1;
  const sink = Math.max(0, -y0) * 0.6; // a bush's lowest leaves may lie on the ground, not below it
  const k = Math.min(want.h / (y1 + sink), want.r / r);
  for (let i = 0; i < P.length; i += 3) { P[i] *= k; P[i + 1] = Math.max(-0.04, (P[i + 1] + sink) * k); P[i + 2] *= k; }
  s.bounds = { y0: 0, y1: (y1 + sink) * k, r: r * k };
  return s;
}

export async function buildJungle({ atlasSize, detail, barkUrl }) {
  const t0 = performance.now();
  const blob = await (await fetch(barkUrl)).blob();
  const bark = await createImageBitmap(blob);
  const levels = paintAtlas(bark, atlasSize);
  // the leaves' and bark's relief, for the near trees (a weaker device goes without: detail 0)
  const normals = detail >= 1 ? deriveNormals(levels, atlasSize) : null;
  const tAtlas = performance.now();
  setDetail(detail);
  const metas = {};
  for (const e of shapeList()) (metas[e.species] ??= [])[e.variant] = makeShape(e).meta;
  const shapes = [];
  for (const [name, sp] of Object.entries(JUNGLE)) {
    const n = sp.variants[detail];
    for (let v = 0; v < n; v++) {
      for (let lod = 0; lod < 2; lod++) shapes.push({ name, v, lod, ...sp.build(v, lod, metas[name][v] ?? metas[name][0]).build() });
    }
  }
  const under = [];
  for (const [name, f] of Object.entries(UNDER)) for (let lod = 0; lod < (f.levels?.() ?? 2); lod++) under.push(fit({ name, lod, ...f(lod).build() }, FIT[name]));
  return { levels, normals, shapes, under, ms: { atlas: tAtlas - t0, shapes: performance.now() - tAtlas } };
}

export function transfers(out) {
  const list = [...out.levels, ...(out.normals ?? [])].map((l) => l.data.buffer);
  for (const s of [...out.shapes, ...out.under]) list.push(s.position.buffer, s.normal.buffer, s.uv.buffer, s.col.buffer, s.wind.buffer, s.leaf.buffer, s.index.buffer);
  return list;
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async (e) => {
    try {
      const out = await buildJungle(e.data);
      self.postMessage(out, transfers(out));
    } catch (err) {
      self.postMessage({ error: String(err?.stack ?? err) });
    }
  };
}
