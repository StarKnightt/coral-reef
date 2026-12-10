// Builds everything heavy the forest needs, as typed arrays: the leaf atlas, the bark tile, and per species one
// geometry for each level of detail. Runs in a worker (trees-worker.js) or, without one, in place.
//
// Near and middle detail: all of a species' shapes in one geometry, each vertex tagged with its shape
// (aCard.w), so one draw covers every shape of a species; the shader drops the vertices of the shapes an
// instance is not. Far detail: one representative shape per group of alike shapes (FAR_GROUPS), drawn plainly.
import { paintLeafAtlas, paintBark } from './trees-atlas.js';
import { SPECIES, shapeList, makeShape } from './trees-species.js';

/** For each species, the variant whose far shape stands in for each variant. */
export const FAR_GROUPS = {
  coconut: [0, 0, 0, 3, 3, 3],
  canopy: [0, 1, 0, 1],
};
export const farRep = (species, v) => (FAR_GROUPS[species] ? FAR_GROUPS[species][v] : 0);

function merge(parts) {
  let nv = 0, ni = 0;
  for (const { g } of parts) { nv += g.position.length / 3; ni += g.index.length; }
  const position = new Float32Array(nv * 3), normal = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const color = new Uint8Array(nv * 4), shade = new Uint8Array(nv * 4), card = new Float32Array(nv * 4);
  const index = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let v = 0, i = 0, radius = 0, top = 0, triangles = 0;
  const perVariant = [];
  for (const { g, variant } of parts) {
    perVariant[variant] = g.triangles;
    const n = g.position.length / 3;
    position.set(g.position, v * 3); normal.set(g.normal, v * 3); uv.set(g.uv, v * 2);
    color.set(g.color, v * 4); shade.set(g.shade, v * 4); card.set(g.card, v * 4);
    for (let k = 0; k < n; k++) card[(v + k) * 4 + 3] = variant;
    for (let k = 0; k < g.index.length; k++) index[i + k] = g.index[k] + v;
    v += n; i += g.index.length;
    radius = Math.max(radius, g.radius); top = Math.max(top, g.top); triangles += g.triangles;
  }
  return { position, normal, uv, color, shade, card, index, radius, top, triangles, vertices: nv, perVariant };
}

/** { atlas: mips, bark, species: { name: { lods: [near, mid, far: { rep: geometry }] } } } */
export function buildKitData() {
  const t0 = Date.now();
  const atlas = paintLeafAtlas();
  const bark = paintBark();
  const t1 = Date.now();
  const bySpecies = {};
  for (const entry of shapeList()) {
    const shape = makeShape(entry);
    const def = SPECIES[entry.species];
    const sp = (bySpecies[entry.species] ??= { near: [], mid: [], far: {} });
    sp.near.push({ g: shape.build(0).build(), variant: entry.variant });
    sp.mid.push({ g: shape.build(1).build(), variant: entry.variant });
    if (def.far && farRep(entry.species, entry.variant) === entry.variant) {
      sp.far[entry.variant] = merge([{ g: shape.build(2).build(), variant: entry.variant }]);
    }
  }
  const species = {};
  for (const [name, sp] of Object.entries(bySpecies)) species[name] = { near: merge(sp.near), mid: merge(sp.mid), far: sp.far };
  return { atlas, bark, species, ms: { paint: t1 - t0, shapes: Date.now() - t1 } };
}

/** Every ArrayBuffer in the kit, to hand over from a worker without copying. */
export function transferList(kit) {
  const out = [];
  const geo = (g) => { for (const k of ['position', 'normal', 'uv', 'color', 'shade', 'card', 'index']) out.push(g[k].buffer); };
  for (const m of kit.atlas) out.push(m.data.buffer);
  out.push(kit.bark.data.buffer);
  for (const sp of Object.values(kit.species)) {
    geo(sp.near); geo(sp.mid);
    for (const g of Object.values(sp.far)) geo(g);
  }
  return out;
}
