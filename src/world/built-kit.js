// Things people built (the jetty, the villas, the dhoni) from squared timbers, round piles, planks, rope and
// sheet: merged into a few meshes, every vertex saying what it is made of. One material draws all the wood,
// paint, rope and metal; the thatch and the glass have their own. uv is in metres, u along the grain.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, float, color, attribute, uv, fract, positionWorld, positionLocal, mix, smoothstep, texture, abs,
  sin, select, clamp, max, dot, normalize, cross, normalLocal, transformNormalToView, cameraPosition, normalWorld,
  pow, fwidth, frontFacing, exp,
} from 'three/tsl';
import { uniforms } from '../render/optics.js';
import { W } from './weather-uniforms.js';
import { detailTexture, detailSlopeTexture } from '../render/surface-detail.js';

/** What a vertex is made of (aKind.x). */
export const KIND = {
  WEATHERED: 0, // sea-grey timber: the jetty's planks, piles and braces
  TIMBER: 1, // oiled hardwood: the villas' frames and posts
  PAINT: 2, // white paint, chipped
  ROPE: 3,
  METAL: 4, // galvanised, rusting
  DARK: 5, // tarred or dark-stained wood
  CLAD: 6, // board-and-batten walls: timber with a groove every board
  HULL: 7, // the dhoni's planking: painted in bands by height (aKind.z = 0 keel .. 1 sheer, tone > 0.5 inside)
  SLAB: 8, // far off, a whole run of deck in one piece, its planks drawn
  LAMP: 9, // a lantern's glass, lit after dusk
  CANVAS: 10,
  CLOTH: 11, // cushions
  GLASS: 12, // a window seen from far off (near, the glass material draws it)
  THATCH: 13,
};

const Y = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();

/**
 * Geometry for built things. Every primitive takes a kind and { tone (-1 newer and browner .. 1 silvered),
 * seed (offsets the grain so no two boards match), ao (1 in the open .. 0.3 tucked under a deck) }.
 */
export class BuiltBuilder {
  constructor() {
    this.position = []; this.normal = []; this.uv = []; this.grain = []; this.kind = []; this.index = [];
  }

  get count() { return this.position.length / 3; }

  vert(p, n, u, v, g, k, o) {
    this.position.push(p.x, p.y, p.z);
    this.normal.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.grain.push(g.x, g.y, g.z);
    this.kind.push(k, o.tone ?? 0, o.seed ?? 0, o.ao ?? 1);
    return this.count - 1;
  }

  /**
   * A box from its centre and three half-axes; the grain runs along ex. Faces: the four long sides, then the
   * two ends unless ends is false; `bottom: false` leaves out the face whose normal points most nearly down.
   */
  box(c, ex, ey, ez, kind, o = {}) {
    const g = _a.copy(ex).normalize().clone();
    const L = ex.length(), H = ey.length(), D = ez.length();
    const faces = [
      [ey, ez, ex, D, L], [ey.clone().negate(), ex, ez, L, D], [ez, ex, ey, L, H], [ez.clone().negate(), ey, ex, H, L],
    ];
    if (o.ends !== false) faces.push([ex, ey, ez, H, D], [ex.clone().negate(), ez, ey, D, H]);
    const down = faces.reduce((best, f) => (f[0].y / f[0].length() < best[0].y / best[0].length() ? f : best), faces[0]);
    const u0 = (o.seed ?? 0) * 13.7;
    for (const [n, s, t, ls, lt] of faces) {
      if (o.bottom === false && n === down) continue;
      const nn = n.clone().normalize();
      const fc = c.clone().add(n);
      // u along the grain wherever the face has it, v across
      const alongS = Math.abs(s.clone().normalize().dot(g)) > 0.9, alongT = Math.abs(t.clone().normalize().dot(g)) > 0.9;
      const ao = (o.ao ?? 1) * (nn.y < -0.7 ? 0.55 : 1);
      const oo = { ...o, ao };
      const base = this.count;
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = fc.clone().addScaledVector(s, i).addScaledVector(t, j);
        const u = alongS ? i * ls : alongT ? j * lt : i * ls;
        const v = alongS ? j * lt : alongT ? i * ls : j * lt;
        this.vert(p, nn, u + u0, v, g, kind, oo);
      }
      // wind each face so it looks out
      const flip = _b.crossVectors(s, t).dot(nn) < 0;
      if (flip) this.index.push(base, base + 2, base + 1, base, base + 3, base + 2);
      else this.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return this;
  }

  /** A squared timber from a to b, w wide and h deep; `up` says which way is its depth (default: up). */
  beam(a, b, w, h, kind, o = {}) {
    const d = _c.subVectors(b, a);
    const L = d.length();
    d.normalize();
    const up = (o.up ?? Y).clone();
    if (Math.abs(up.dot(d)) > 0.98) up.set(1, 0, 0);
    const side = new THREE.Vector3().crossVectors(up, d).normalize();
    const vert = new THREE.Vector3().crossVectors(d, side).normalize();
    if (o.roll) { const q = new THREE.Quaternion().setFromAxisAngle(d, o.roll); side.applyQuaternion(q); vert.applyQuaternion(q); }
    const c = a.clone().add(b).multiplyScalar(0.5);
    return this.box(c, d.clone().multiplyScalar(L / 2), vert.multiplyScalar(h / 2), side.multiplyScalar(w / 2), kind, o);
  }

  /** A round pile or pole from a to b, radius r0 at a and r1 at b, a little out of round and out of true. */
  pole(a, b, r0, r1, kind, o = {}) {
    const sides = o.sides ?? 8, rings = o.rings ?? 2, wob = o.wobble ?? 0.07, seed = o.seed ?? 0;
    const d = _c.subVectors(b, a);
    const L = d.length();
    d.normalize();
    const e1 = new THREE.Vector3().crossVectors(Math.abs(d.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : Y, d).normalize();
    const e2 = new THREE.Vector3().crossVectors(d, e1);
    const base = this.count;
    for (let i = 0; i <= rings; i++) {
      const t = i / rings, r = r0 + (r1 - r0) * t;
      const c = a.clone().addScaledVector(d, L * t);
      for (let j = 0; j <= sides; j++) {
        const ang = (j / sides) * Math.PI * 2;
        const k = 1 + wob * Math.sin(ang * 2 + seed * 17 + t * 3) + wob * 0.6 * Math.sin(ang * 3 - seed * 9);
        const n = e1.clone().multiplyScalar(Math.cos(ang)).addScaledVector(e2, Math.sin(ang));
        this.vert(c.clone().addScaledVector(n, r * k), n, L * t + seed * 11, ang * r, d, kind, o);
      }
    }
    const w = sides + 1;
    for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
      const q = base + i * w + j;
      this.index.push(q, q + 1, q + w + 1, q, q + w + 1, q + w);
    }
    if (o.cap !== false) {
      const top = this.vert(b, d, 0, 0, e1, kind, { ...o, tone: (o.tone ?? 0) - 0.5 });
      const ring = [];
      for (let j = 0; j < sides; j++) {
        const ang = (j / sides) * Math.PI * 2;
        const k = 1 + wob * Math.sin(ang * 2 + seed * 17 + 3) + wob * 0.6 * Math.sin(ang * 3 - seed * 9);
        const n = e1.clone().multiplyScalar(Math.cos(ang)).addScaledVector(e2, Math.sin(ang));
        ring.push(this.vert(b.clone().addScaledVector(n, r1 * k), d, Math.cos(ang) * r1, Math.sin(ang) * r1, e1, kind, { ...o, tone: (o.tone ?? 0) - 0.5 }));
      }
      for (let j = 0; j < sides; j++) this.index.push(top, ring[j], ring[(j + 1) % sides]);
    }
    return this;
  }

  /** A rope or rod along points (parallel-transported frames), radius r. */
  tube(points, r, kind, o = {}) {
    const sides = o.sides ?? 5;
    const base = this.count;
    let n = null, along = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const t = _a.subVectors(points[Math.min(i + 1, points.length - 1)], points[Math.max(i - 1, 0)]).normalize().clone();
      if (!n) n = new THREE.Vector3().crossVectors(Math.abs(t.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : Y, t).normalize();
      else n.addScaledVector(t, -n.dot(t)).normalize();
      const b = new THREE.Vector3().crossVectors(t, n);
      if (i > 0) along += p.distanceTo(points[i - 1]);
      const rr = typeof r === 'function' ? r(i / (points.length - 1)) : r;
      for (let j = 0; j <= sides; j++) {
        const ang = (j / sides) * Math.PI * 2;
        const nn = n.clone().multiplyScalar(Math.cos(ang)).addScaledVector(b, Math.sin(ang));
        this.vert(p.clone().addScaledVector(nn, rr), nn, along, ang * rr, t, kind, o);
      }
    }
    const w = sides + 1;
    for (let i = 0; i < points.length - 1; i++) for (let j = 0; j < sides; j++) {
      const q = base + i * w + j;
      this.index.push(q, q + w + 1, q + 1, q, q + w, q + w + 1);
    }
    return this;
  }

  /** Turns of rope round a pole: a lashing. */
  lashing(centre, axis, radius, height, turns, r, o = {}) {
    const ax = axis.clone().normalize();
    const e1 = new THREE.Vector3().crossVectors(Math.abs(ax.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : Y, ax).normalize();
    const e2 = new THREE.Vector3().crossVectors(ax, e1);
    const pts = [], n = Math.round(turns * 10);
    for (let i = 0; i <= n; i++) {
      const t = i / n, ang = t * turns * Math.PI * 2 + (o.seed ?? 0) * 5;
      pts.push(centre.clone().addScaledVector(ax, (t - 0.5) * height).addScaledVector(e1, Math.cos(ang) * (radius + r)).addScaledVector(e2, Math.sin(ang) * (radius + r)));
    }
    return this.tube(pts, r, KIND.ROPE, { sides: 4, ...o });
  }

  /** A flat quad from four corners (counter-clockwise seen from the front), uv given per corner. */
  quad(p0, p1, p2, p3, uvs, grain, kind, o = {}) {
    const n = _d.subVectors(p1, p0).cross(_a.subVectors(p3, p0)).normalize().clone();
    const base = this.count;
    [p0, p1, p2, p3].forEach((p, i) => this.vert(p, n, uvs[i * 2], uvs[i * 2 + 1], grain, kind, o));
    this.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    return this;
  }

  /** Add another builder's geometry, moved by a matrix. */
  merge(other, matrix = null) {
    const base = this.count;
    const nm = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;
    const p = new THREE.Vector3(), n = new THREE.Vector3(), g = new THREE.Vector3();
    for (let i = 0; i < other.count; i++) {
      p.fromArray(other.position, i * 3); n.fromArray(other.normal, i * 3); g.fromArray(other.grain, i * 3);
      if (matrix) { p.applyMatrix4(matrix); n.applyMatrix3(nm).normalize(); g.transformDirection(matrix); }
      this.position.push(p.x, p.y, p.z); this.normal.push(n.x, n.y, n.z); this.grain.push(g.x, g.y, g.z);
    }
    for (const v of other.uv) this.uv.push(v);
    for (const v of other.kind) this.kind.push(v);
    for (const i of other.index) this.index.push(i + base);
    return this;
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aGrain', new THREE.Float32BufferAttribute(this.grain, 3));
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.kind, 4));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.index, 1) : new THREE.Uint16BufferAttribute(this.index, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** The lamps come on as the light goes. */
export const lampsOn = smoothstep(0.45, 0.12, W.dome);

const kindIs = (kind, k) => abs(kind.sub(k)).lessThan(0.5);

/**
 * The material for everything a BuiltBuilder makes but glass and thatch. local: heights are the object's own
 * (the boat, whose waterline is its y = 0); otherwise the world's, where the sea is at 0.
 */
export function builtMaterial({ local = false } = {}) {
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = local ? 'built-local' : 'built';
  const K = attribute('aKind', 'vec4'), G = attribute('aGrain', 'vec3');
  const kind = K.x, tone = K.y, seed = K.z, ao = K.w;
  const st = uv();
  const tex = detailTexture();
  // the grain: broad figure stretched along the board, and fibres
  const q = vec2(st.x.mul(0.09), st.y.mul(2.6)).add(seed.mul(vec2(7.31, 3.17)));
  const d0 = texture(tex, q);
  const d1 = texture(tex, vec2(st.x.mul(0.6), st.y.mul(12)).add(seed.mul(vec2(3.71, 5.33))));
  const y = local ? positionLocal.y : positionWorld.y;
  const wood = kindIs(kind, KIND.WEATHERED).or(kindIs(kind, KIND.TIMBER)).or(kindIs(kind, KIND.DARK)).or(kindIs(kind, KIND.CLAD)).or(kindIs(kind, KIND.SLAB));

  const albedo = Fn(() => {
    const figure = smoothstep(0.2, 0.8, d0.b), fibre = d1.a.mul(0.34).add(0.8);
    // knots: rare dark ovals along the grain
    const knot = smoothstep(0.09, 0.02, d0.g).mul(step01(d0.r, 0.62));
    // sea-grey: silvered by sun and salt, browner where newer (tone < 0)
    const grey = mix(color('#5c554b'), color('#aba395'), figure).mul(d1.a.mul(0.5).add(0.72));
    const weathered = mix(grey, mix(color('#6b5440'), color('#8d6e50'), figure).mul(fibre), clamp(tone.negate(), 0, 1).mul(0.85))
      .mul(float(1).sub(knot.mul(0.45)));
    const timber = mix(color('#6a4129'), color('#9c6a43'), figure).mul(fibre).mul(tone.mul(0.12).add(1)).mul(float(1).sub(knot.mul(0.5)));
    const dark = mix(color('#3b2f25'), color('#5a4635'), figure).mul(fibre);
    // board-and-batten: a shadowed groove every 19 cm across the grain, gone once it is finer than a pixel
    const gv = fract(st.y.div(0.19).add(seed));
    const grooveFade = smoothstep(0.06, 0.02, fwidth(st.y));
    const groove = smoothstep(0.9, 0.97, gv).mul(grooveFade);
    const clad = timber.mul(float(1).sub(groove.mul(0.55))).mul(smoothstep(0.0, 0.12, gv).mul(0.12).add(0.88));
    // far off, the run of deck drawn as planks
    const gu = fract(st.x.div(0.162));
    const plankFade = smoothstep(0.05, 0.015, fwidth(st.x));
    const slab = weathered.mul(float(1).sub(smoothstep(0.88, 0.95, gu).mul(plankFade).mul(0.7)));
    // paint: chipped to the wood at the edges of the worn patches, grubby low down
    const chip = smoothstep(0.78, 0.84, d1.r);
    const paint = mix(color('#e2dccd').mul(d1.a.mul(0.08).add(0.94)), grey, chip).mul(mix(float(0.86), float(1), smoothstep(0.3, 1.6, y)));
    // rope: three-strand, laid in a helix
    const lay = sin(st.x.mul(34).add(st.y.mul(26)).mul(Math.PI * 2));
    const rope = mix(color('#5f4c33'), color('#b09a72'), smoothstep(-0.7, 0.8, lay)).mul(d1.a.mul(0.3).add(0.82));
    // metal: galvanised grey, rust bleeding from the blotches
    const rust = smoothstep(0.55, 0.72, d0.b.add(d1.a.mul(0.15)));
    const metal = mix(color('#7a7d7f'), color('#6b3a1f'), rust);
    // the hull: antifouling under the water, a black boot-top, white topsides, a blue band under the sheer,
    // laps of the planking every strake; inside, old grey-green paint worn to the wood
    const s = seed;
    const lap = smoothstep(0.86, 0.97, fract(s.mul(9))).mul(0.22);
    const top = mix(color('#ebe7dc'), color('#1f5c9a'), smoothstep(0.835, 0.845, s).mul(smoothstep(0.935, 0.925, s)));
    const outside = mix(mix(color('#4f2219'), color('#1d1c1b'), smoothstep(-0.02, -0.005, y)), top, smoothstep(0.06, 0.075, y)).mul(float(1).sub(lap));
    const inside = mix(color('#7c8a80'), grey, smoothstep(0.55, 0.75, d0.b)).mul(fibre);
    const hull = select(tone.greaterThan(0.5), inside, outside);
    const canvas = color('#cdbf9c').mul(d1.a.mul(0.12).add(0.9)).mul(float(1).sub(smoothstep(0.6, 0.8, d0.b).mul(0.18)));
    const cloth = color('#e4ddd0').mul(d1.a.mul(0.06).add(0.94));
    const glass = color('#1a2528');
    const lamp = color('#d9d0b6');

    const c = weathered.toVar();
    c.assign(select(kindIs(kind, KIND.TIMBER), timber, c));
    c.assign(select(kindIs(kind, KIND.DARK), dark, c));
    c.assign(select(kindIs(kind, KIND.CLAD), clad, c));
    c.assign(select(kindIs(kind, KIND.SLAB), slab, c));
    c.assign(select(kindIs(kind, KIND.PAINT), paint, c));
    c.assign(select(kindIs(kind, KIND.ROPE), rope, c));
    c.assign(select(kindIs(kind, KIND.METAL), metal, c));
    c.assign(select(kindIs(kind, KIND.HULL), hull, c));
    c.assign(select(kindIs(kind, KIND.CANVAS), canvas, c));
    c.assign(select(kindIs(kind, KIND.CLOTH), cloth, c));
    c.assign(select(kindIs(kind, KIND.GLASS), glass, c));
    c.assign(select(kindIs(kind, KIND.LAMP), lamp, c));

    // the sea's mark on what stands in it: wet and dark in the splash zone, slime and weed below the tide
    // line, a crust of barnacles round it
    if (!local) {
      const ragged = d0.b.sub(0.5).mul(0.3);
      const splash = smoothstep(0.95, 0.3, y.add(ragged));
      const growth = smoothstep(0.42, 0.12, y.add(ragged));
      const cells = texture(tex, st.mul(2.3).add(seed.mul(1.7))).g;
      // (in clusters, thinning out above and below, never a painted ring)
      const clusters = smoothstep(0.42, 0.62, texture(tex, st.mul(vec2(0.7, 1.3)).add(seed.mul(2.9))).b);
      const barnacle = smoothstep(0.3, 0.12, cells).mul(smoothstep(0.5, 0.0, abs(y.add(ragged.mul(0.8)).sub(0.05)))).mul(clusters);
      const weed = mix(color('#26301a'), color('#4b5226'), d1.a).mul(mix(float(1), float(0.55), smoothstep(-0.2, -1.2, y)));
      c.mulAssign(float(1).sub(splash.mul(0.42)));
      c.assign(mix(c, weed, growth.mul(0.88)));
      c.assign(mix(c, color('#a8a294').mul(d1.a.mul(0.4).add(0.7)), barnacle.mul(0.6)));
      // under the surface the light that reaches it has come down through the water: dimmer and blue-green
      // (or, seen through the sea, a pile stands out pale against the water round it)
      c.assign(mix(c, c.mul(vec3(0.3, 0.6, 0.62)).mul(exp(y.mul(0.4))), smoothstep(0.0, -0.3, y)));
    } else {
      // the boat: wet along the waterline and the bow wave's reach
      c.mulAssign(float(1).sub(smoothstep(0.42, 0.08, y).mul(0.3).mul(select(kindIs(kind, KIND.HULL), float(1), float(0)))));
    }
    // rain darkens bare wood and rope most, paint hardly
    const soak = select(wood.or(kindIs(kind, KIND.ROPE)).or(kindIs(kind, KIND.CANVAS)), float(0.34), float(0.08));
    c.mulAssign(float(1).sub(W.wet.mul(soak)));
    // tucked away, under a deck or roof: the sky does not reach it
    return c.mul(ao.mul(0.3).add(0.7));
  });
  m.colorNode = albedo();
  m.aoNode = ao.mul(0.5).add(0.5);

  const rough = float(0.86).toVar();
  m.roughnessNode = Fn(() => {
    const r = float(0.86).toVar();
    r.assign(select(kindIs(kind, KIND.PAINT), float(0.62), r));
    r.assign(select(kindIs(kind, KIND.METAL), float(0.5), r));
    r.assign(select(kindIs(kind, KIND.HULL), float(0.45), r));
    r.assign(select(kindIs(kind, KIND.GLASS).or(kindIs(kind, KIND.LAMP)), float(0.18), r));
    r.assign(select(kindIs(kind, KIND.ROPE).or(kindIs(kind, KIND.CANVAS)), float(0.95), r));
    return r.mul(float(1).sub(W.wet.mul(0.4)));
  })();
  void rough;
  m.metalnessNode = select(kindIs(kind, KIND.METAL), float(0.55).mul(float(1).sub(smoothstep(0.55, 0.72, d0.b))), float(0));

  // the grain in relief: ridges across the board, so low sun picks out every weathered plank
  const slopes = detailSlopeTexture();
  m.normalNode = Fn(() => {
    const sl = texture(slopes, q).mul(2).sub(1);
    const N = normalLocal.toVar();
    const T = normalize(G.sub(N.mul(dot(G, N))).add(vec3(1e-5)));
    const B = cross(N, T);
    const k = select(wood, float(1), select(kindIs(kind, KIND.PAINT).or(kindIs(kind, KIND.HULL)), float(0.25), float(0.5)));
    const bent = normalize(N.sub(T.mul(sl.r.mul(0.07).mul(k))).sub(B.mul(sl.g.mul(0.42).mul(k))));
    return transformNormalToView(bent);
  })();

  m.emissiveNode = select(kindIs(kind, KIND.LAMP), color('#ffb25e').mul(lampsOn.mul(2.4)), vec3(0));
  return m;
}

const step01 = (v, edge) => smoothstep(edge, edge + 0.02, v);

/**
 * Glass: dark, with the sky in it at a glance, and after dusk the warm light of the room behind it (each pane
 * its own: a curtain half drawn here, a lamp further back there).
 */
export function glassMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.06, metalness: 0.1 });
  m.name = 'built-glass';
  const K = attribute('aKind', 'vec4');
  m.colorNode = color('#14201f');
  m.emissiveNode = Fn(() => {
    const V = normalize(cameraPosition.sub(positionWorld));
    const fres = pow(float(1).sub(abs(dot(V, normalWorld))), 4).mul(0.85).add(0.08);
    const sky = uniforms.airSkyFill.mul(fres).mul(0.55);
    const st = uv();
    const room = texture(detailTexture(), st.mul(0.35).add(K.z.mul(3.7))).b;
    const curtain = smoothstep(0.35, 0.6, fract(st.x.mul(0.9).add(K.z.mul(5.1)))).mul(0.6).add(0.4);
    const glow = color('#ffa95a').mul(room.mul(0.9).add(0.35)).mul(curtain).mul(lampsOn.mul(0.95));
    return sky.add(glow);
  })();
  return m;
}

/**
 * Palm thatch: strands down the slope, laid in courses whose lower edges shade the course below, silvered on
 * top where the sun bleaches it, rain-streaked; dark brown underneath.
 */
export function thatchMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 1, side: THREE.DoubleSide });
  m.name = 'built-thatch';
  const K = attribute('aKind', 'vec4');
  const st = uv(), tex = detailTexture();
  const q = vec2(st.x.mul(3.4), st.y.mul(0.2)).add(K.z.mul(vec2(3.1, 1.7)));
  m.colorNode = Fn(() => {
    const strand = texture(tex, q).a;
    const streak = texture(tex, vec2(st.x.mul(0.45), st.y.mul(0.06)).add(K.z)).b;
    const course = fract(st.y.div(0.38).add(K.z.mul(0.37)));
    const lit = mix(color('#4f3f2c'), color('#9b8668'), smoothstep(0.2, 0.85, strand));
    // sun-bleached toward the ridge, darker in the rain streaks running down
    const bleached = mix(lit, lit.mul(vec3(1.18, 1.16, 1.1)), smoothstep(0.4, 2.4, st.y.negate().add(3)).mul(0.5));
    const c = bleached.mul(smoothstep(0.0, 0.22, course).mul(0.3).add(0.7)).mul(float(1).sub(smoothstep(0.55, 0.75, streak).mul(0.3)));
    const under = mix(color('#2c2117'), color('#4a3826'), strand);
    const out = select(frontFacing, c, under).mul(float(1).sub(W.wet.mul(0.3)));
    return out.mul(K.w.mul(0.55).add(0.45));
  })();
  const slopes = detailSlopeTexture();
  m.normalNode = Fn(() => {
    const sl = texture(slopes, q).mul(2).sub(1);
    const N = normalLocal.mul(select(frontFacing, float(1), float(-1))).toVar();
    const T = normalize(attribute('aGrain', 'vec3'));
    const B = cross(N, T);
    return transformNormalToView(normalize(N.sub(B.mul(sl.g.mul(0.5))).sub(T.mul(sl.r.mul(0.15)))));
  })();
  m.aoNode = K.w.mul(0.7).add(0.3);
  return m;
}

void max; void vec2;
