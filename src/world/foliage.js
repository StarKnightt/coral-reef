// A small builder for plant-like geometry (tubes, lumps, cards) and the material it is drawn with, for the
// island's props. The trees themselves are in forest.js and trees-*.js.
//
// Leaf clumps are cards that turn to face the eye, set on the surface of a crown's lobes. Their normals point
// out of the lobe, bent a little across each card, so a crown shades as one rounded mass: sunlit on top and
// toward the sun, dark inside and underneath. Nothing on the island casts into the sun's shadow map (it only
// covers the reef around the swimmer), so self-shadowing is baked into an occlusion value per vertex.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, texture, uv, vec3, vec4, float, mix, smoothstep, sin, fract, normalize, select, varying, fwidth,
  positionLocal, normalLocal, positionWorld, cameraPosition, cameraWorldMatrix, cameraViewMatrix, output,
} from 'three/tsl';
import { uniforms, airHaze } from '../render/optics.js';
import { W } from './weather-uniforms.js';
import { windHere, pushOf } from './weather-wind.js';

// The leaf atlas that used to live here is now the forest's (trees-atlas.js, painted in a worker). What is left
// is the builder and material the island's own small props use (beach litter: driftwood and husks, all solid),
// so the texture they read is a plain white texel.
let atlas = null;
function leafAtlas() {
  if (atlas) return atlas;
  atlas = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1);
  atlas.colorSpace = THREE.NoColorSpace;
  atlas.needsUpdate = true;
  return atlas;
}

let material = null;
/**
 * The one material every plant uses. Per vertex: albedo (linear), shade = (sway, occlusion),
 * card = (corner offset across and up in metres for leaf cards that face the eye, normal bend per metre).
 * uv.x < 0 marks solid parts (wood, nuts, cores): -1 plain, -2 ringed palm trunk (uv.y = metres up it).
 */
export function plantMaterial() {
  if (material) return material;
  // Diffuse only: leaves seen from tens of metres have no highlight worth a GGX lobe per layer of cards.
  const m = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  // Alpha to coverage with the 4x MSAA: edges and thin leaflets resolve to partial coverage instead of
  // crawling. The alpha is sharpened to about a pixel wide here, so nothing needs blending or sorting.
  m.alphaToCoverage = true;
  const albedo = attribute('aAlbedo', 'vec3');
  const shade = attribute('aShade', 'vec2');
  const card = attribute('aCard', 'vec3');
  const right = cameraWorldMatrix.element(0).xyz;
  const up = cameraWorldMatrix.element(1).xyz;
  const t = uniforms.time;

  // The island group sits at the origin, so after instancing positionLocal is a world position.
  m.positionNode = Fn(() => {
    const p = positionLocal.add(right.mul(card.x)).add(up.mul(card.y)).toVar();
    // the weather's wind (weather-wind.js): a lean that grows with its square, a rock about it, a flutter
    const air = windHere(p.xz);
    const speed = air.xy.length();
    const push = pushOf(speed);
    const ph = p.x.mul(0.11).add(p.z.mul(0.08));
    const swing = sin(t.mul(0.83).add(ph)).mul(0.62).add(sin(t.mul(1.91).add(ph.mul(2.3))).mul(0.38));
    const along = push.mul(air.z.mul(0.25).add(0.15)).add(swing.mul(0.2).mul(push.pow(0.8)));
    const flutter = sin(W.flutter.add(p.x.mul(1.7)).add(p.y.mul(2.9)).add(p.z.mul(1.3))).mul(push.mul(0.9).add(0.3));
    const d = air.xy.div(speed.max(0.05));
    p.addAssign(vec3(d.x.mul(along), flutter.mul(0.045), d.y.mul(along)).mul(shade.x));
    return p;
  })();

  // a crown's normal, bent across each card; never flipped on back faces (fronds are seen from both sides)
  const bent = varying(normalize(normalLocal.add(right.mul(card.x).add(up.mul(card.y)).mul(card.z))), 'vPlantNormal');
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(bent, 0)).xyz);

  const st = uv();
  const tex = texture(leafAtlas(), st);
  const solid = st.x.lessThan(0);
  const ringed = st.x.lessThan(-1.5);
  // leafy lumps (crown cores) read the atlas for their colour but are never cut out
  const opaque = solid.or(card.z.lessThan(0));
  m.colorNode = Fn(() => {
    const value = select(solid, float(0.82), tex.r);
    const hue = select(solid, float(0), tex.g);
    let c = albedo.mul(value.mul(0.8).add(0.38));
    c = mix(c, c.mul(vec3(1.45, 1.12, 0.5)), hue.mul(0.75));
    // leaf scars ring a coconut trunk every few centimetres, darker toward the foot
    const ring = smoothstep(0.62, 0.9, fract(st.y.mul(7.3))).mul(0.32).add(smoothstep(0.0, 0.08, fract(st.y.mul(1.9))).oneMinus().mul(0.12));
    c = c.mul(select(ringed, float(1).sub(ring), float(1)));
    return c.mul(shade.y);
  })();
  const a = tex.a;
  m.opacityNode = select(opaque, float(1), a.sub(0.5).div(fwidth(a).max(1e-3)).add(0.5).clamp(0, 1));
  // Plants are always above the water, and the sea surface hides them from below, so the full water fog
  // (with its wave evaluation per pixel, paid again for every layer of leaves) reduces to the aerial haze.
  m.fog = false;
  const dist = positionWorld.sub(cameraPosition).length();
  m.outputNode = vec4(airHaze(output.rgb, dist), output.a);
  material = m;
  return m;
}

const lin = (hex) => new THREE.Color(hex);
export { lin };

const _v = new THREE.Vector3(), _n = new THREE.Vector3();

/** Collects plant geometry with the attributes plantMaterial() reads. */
export class PlantBuilder {
  constructor() {
    this.pos = []; this.nrm = []; this.uvs = []; this.col = []; this.shade = []; this.card = []; this.idx = [];
    this.pad = 0; // how far cards reach past their centres, for the bounds
  }

  get count() { return this.pos.length / 3; }

  vertex(p, n, u, v, col, sway, ao, cx = 0, cy = 0, bend = 0) {
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(n.x, n.y, n.z);
    this.uvs.push(u, v);
    this.col.push(col.r, col.g, col.b);
    this.shade.push(sway, ao);
    this.card.push(cx, cy, bend);
    return this.count - 1;
  }

  /** A leaf card facing the eye. region = REGION entry; bend = how far the normal tips across the card. */
  leafCard(centre, normal, size, region, roll, col, sway, ao, bend = 0.7) {
    const [u0, v0, du, dv] = region;
    const c = Math.cos(roll), s = Math.sin(roll), h = size / 2;
    const base = this.count;
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const ox = (x * c - y * s) * h, oy = (x * s + y * c) * h;
      this.vertex(centre, normal, u0 + (x + 1) / 2 * du, v0 + (y + 1) / 2 * dv, col, sway, ao, ox, oy, bend / size);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.pad = Math.max(this.pad, h * 1.42);
  }

  /** A tube along points; radius(t), shade(t) => [sway, ao]. uv = (uvx, metres along). */
  tube(points, radius, sides, col, shade, uvx = -1) {
    const n = points.length;
    const T = new THREE.Vector3(), S = new THREE.Vector3(1, 0, 0), U = new THREE.Vector3();
    const rings = [];
    let along = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) along += points[i].distanceTo(points[i - 1]);
      T.copy(points[Math.min(n - 1, i + 1)]).sub(points[Math.max(0, i - 1)]).normalize();
      S.addScaledVector(T, -S.dot(T));
      if (S.lengthSq() < 1e-4) S.set(0, 0, 1).addScaledVector(T, -T.z);
      S.normalize();
      U.crossVectors(T, S);
      const t = n > 1 ? i / (n - 1) : 0;
      const r = radius(t);
      const [sway, ao] = shade(t);
      const ring = [];
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        _n.copy(S).multiplyScalar(Math.cos(a)).addScaledVector(U, Math.sin(a));
        _v.copy(points[i]).addScaledVector(_n, r);
        ring.push(this.vertex(_v, _n, uvx, along, col, sway, ao));
      }
      rings.push(ring);
    }
    for (let i = 0; i < n - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const a = rings[i][k], b = rings[i][k + 1], c = rings[i + 1][k], d = rings[i + 1][k + 1];
        this.idx.push(a, c, b, b, c, d);
      }
    }
  }

  /** A solid lump: an icosahedron scaled to `radii`, normals from its centre (or `normalFrom`). */
  lump(centre, radii, col, ao, { detail = 1, sway = 0, normalFrom = null, aoBottom = 0.6, leafy = null, rough = 0, seed = 0 } = {}) {
    const g = new THREE.IcosahedronGeometry(1, detail);
    const p = g.attributes.position;
    const base = this.count;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i);
      const down = Math.max(0, -_v.y);
      // lumpy: the same direction always gets the same bump, so shared corners stay joined
      const bump = rough ? 1 + rough * Math.sin(_v.x * 7.1 + seed) * Math.sin(_v.y * 6.3 + seed * 1.7) * Math.sin(_v.z * 5.7 + seed * 0.6) * 2.2 : 1;
      const q = new THREE.Vector3(centre.x + _v.x * radii.x * bump, centre.y + _v.y * radii.y * bump, centre.z + _v.z * radii.z * bump);
      if (normalFrom) _n.copy(q).sub(normalFrom).normalize(); else _n.set(_v.x / radii.x, _v.y / radii.y, _v.z / radii.z).normalize();
      if (leafy) {
        const [u0, v0, du, dv] = leafy;
        this.vertex(q, _n, u0 + du * (0.2 + 0.3 * (_v.x + 1)), v0 + dv * (0.2 + 0.3 * (_v.z + 1)), col, sway, ao * (1 - down * aoBottom), 0, 0, -1);
      } else this.vertex(q, _n, -1, 0, col, sway, ao * (1 - down * aoBottom));
    }
    for (let i = 0; i < p.count; i += 3) this.idx.push(base + i, base + i + 1, base + i + 2);
    g.dispose();
  }

  /** A quad strip between two rows of points; uvs given per point. */
  strip(inner, outer, uvIn, uvOut, normals, col, sways, aos) {
    const base = this.count;
    const n = inner.length;
    for (let i = 0; i < n; i++) {
      this.vertex(inner[i], normals[i], uvIn[i][0], uvIn[i][1], col, sways[i] * 0.85, aos[i]);
      this.vertex(outer[i], normals[i], uvOut[i][0], uvOut[i][1], col, sways[i], aos[i]);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      this.idx.push(a, c, b, b, c, d);
    }
  }

  /** Appends another builder's geometry moved by `matrix` and tinted. Cards keep facing the eye. */
  append(other, matrix, tint = null) {
    const base = this.count;
    const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    for (let i = 0; i < other.count; i++) {
      _v.fromArray(other.pos, i * 3).applyMatrix4(matrix);
      _n.fromArray(other.nrm, i * 3).applyMatrix3(nm).normalize();
      this.pos.push(_v.x, _v.y, _v.z);
      this.nrm.push(_n.x, _n.y, _n.z);
      this.uvs.push(other.uvs[i * 2], other.uvs[i * 2 + 1]);
      if (tint) this.col.push(other.col[i * 3] * tint.r, other.col[i * 3 + 1] * tint.g, other.col[i * 3 + 2] * tint.b);
      else this.col.push(other.col[i * 3], other.col[i * 3 + 1], other.col[i * 3 + 2]);
      this.shade.push(other.shade[i * 2], other.shade[i * 2 + 1]);
      this.card.push(other.card[i * 3], other.card[i * 3 + 1], other.card[i * 3 + 2]);
    }
    for (const i of other.idx) this.idx.push(i + base);
    this.pad = Math.max(this.pad, other.pad);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aAlbedo', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aShade', new THREE.Float32BufferAttribute(this.shade, 2));
    g.setAttribute('aCard', new THREE.Float32BufferAttribute(this.card, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    // cards and wind reach past the vertices
    g.boundingSphere.radius += this.pad + 0.5;
    g.boundingBox.expandByScalar(this.pad + 0.5);
    return g;
  }
}
