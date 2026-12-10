// A hawksbill-green turtle, about a metre of carapace. Local +X is forward, +Y up.
// The shell, the scaled head and the flippers each get their own painting.
import * as THREE from 'three/webgpu';
import {
  float, vec3, texture, uv, attribute, positionLocal, uniform, normalView, positionViewDirection,
  dot, abs, pow,
} from 'three/tsl';
import { rng, noise2, fbm2 } from '../core/noise.js';

// ---------------------------------------------------------------- paintings

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Top view of the shell: u = tail..nose, v = left..right. Scutes with radiating amber streaks. */
function carapacePainting() {
  return canvasTexture(1024, 768, (g, w, h) => {
    const r = rng(9);
    // scute centres in shell units: x -1 (tail) .. 1 (nose), z -1 .. 1
    const seeds = [];
    for (const x of [0.66, 0.3, -0.07, -0.43, -0.73]) seeds.push([x, 0, 'vertebral']);
    for (const side of [-1, 1]) for (const x of [0.5, 0.13, -0.24, -0.58]) seeds.push([x, side * 0.52, 'costal']);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + 0.13;
      seeds.push([Math.cos(a) * 0.93, Math.sin(a) * 0.93, 'marginal']);
    }
    const image = g.createImageData(w, h);
    const data = image.data;
    // Three quarters of a million pixels: no arrays made per pixel, and the seeds laid out flat.
    const n = seeds.length;
    const sx = new Float64Array(n), sz = new Float64Array(n), kx = new Float64Array(n), kz = new Float64Array(n), kw = new Float64Array(n);
    seeds.forEach((s, i) => {
      sx[i] = s[0]; sz[i] = s[1];
      kx[i] = s[2] === 'marginal' ? 1 : 1.15;
      kz[i] = s[2] === 'vertebral' ? 1.05 : 0.9;
      kw[i] = s[2] === 'marginal' ? 1.35 : 1;
    });
    const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
    for (let j = 0; j < h; j++) {
      const z = (j / h) * 2 - 1;
      for (let i = 0; i < w; i++) {
        const x = (i / w) * 2 - 1;
        const warp = fbm2(x * 4, z * 4, 3) * 0.05;
        let d1 = 9, d2 = 9, best = 0;
        for (let s = 0; s < n; s++) {
          const dx = (x + warp - sx[s]) * kx[s], dz = (z + warp - sz[s]) * kz[s];
          const d = Math.sqrt(dx * dx + dz * dz) * kw[s];
          if (d < d1) { d2 = d1; d1 = d; best = s; } else if (d < d2) d2 = d;
        }
        // streaks fan out from the rear corner of each scute
        const bx = sx[best], bz = sz[best];
        const ax = x - (bx - 0.12), az = z - bz * 1.02;
        const ang = Math.atan2(az, ax);
        const streak = noise2(ang * 7.5 + bx * 13, bz * 7 + Math.sqrt(ax * ax + az * az) * 2.2) + noise2(ang * 19, bx * 31) * 0.2;
        // dark -> mid -> amber along the streaks, then mottled with mid brown and olive
        let t = sat(0.5 + streak * 1.3);
        let cr = 58 + (104 - 58) * t, cg = 42 + (78 - 42) * t, cb = 24 + (42 - 24) * t;
        t = sat((streak - 0.2) * 1.8) * 0.62;
        cr += (166 - cr) * t; cg += (124 - cg) * t; cb += (62 - cb) * t;
        t = sat(0.3 + fbm2(x * 7 + 3, z * 7, 3) * 1.4) * 0.45;
        cr += (104 - cr) * t; cg += (78 - cg) * t; cb += (42 - cb) * t;
        t = sat(fbm2(x * 3 + 7, z * 3, 3) * 1.7);
        cr += (92 - cr) * t; cg += (88 - cg) * t; cb += (50 - cb) * t;
        // an old shell is never clean: algae in blotches, a dusting of pale sediment
        t = sat((fbm2(x * 5.3 + 11, z * 5.3 - 4, 4) - 0.02) * 2.8) * 0.78;
        cr += (66 - cr) * t; cg += (62 - cg) * t; cb += (36 - cb) * t;
        t = sat((fbm2(x * 10 - 7, z * 10 + 2, 4) - 0.12) * 2.4) * 0.42;
        cr += (146 - cr) * t; cg += (128 - cg) * t; cb += (90 - cb) * t;
        const grain = 1 + noise2(x * 90, z * 90) * 0.2 + noise2(x * 24, z * 24) * 0.16;
        const seam = Math.max(0, 1 - (d2 - d1) / 0.022) * 0.72;
        cr *= grain; cg *= grain; cb *= grain;
        cr += (46 - cr) * seam; cg += (38 - cg) * seam; cb += (24 - cb) * seam;
        // fine pale edge beside each seam
        const lip = Math.max(0, 1 - Math.abs((d2 - d1) - 0.032) / 0.012) * 0.14;
        cr += (150 - cr) * lip; cg += (128 - cg) * lip; cb += (84 - cb) * lip;
        const k = (j * w + i) * 4;
        data[k] = cr; data[k + 1] = cg; data[k + 2] = cb; data[k + 3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
    // scratches and barnacle freckles
    g.lineCap = 'round';
    for (let i = 0; i < 90; i++) {
      const x = r() * w, y = r() * h, a = r() * 6.28, len = 8 + r() * 46;
      g.strokeStyle = r() < 0.7 ? 'rgba(214,196,150,0.16)' : 'rgba(30,22,10,0.22)';
      g.lineWidth = 0.8 + r() * 1.4;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + Math.cos(a) * len * 0.5 + (r() - 0.5) * 9, y + Math.sin(a) * len * 0.5 + (r() - 0.5) * 9, x + Math.cos(a) * len, y + Math.sin(a) * len);
      g.stroke();
    }
    for (let i = 0; i < 260; i++) {
      g.fillStyle = r() < 0.6 ? 'rgba(220,200,150,0.18)' : 'rgba(30,20,10,0.25)';
      g.beginPath();
      g.arc(r() * w, r() * h, 0.8 + r() * 2.6, 0, 7);
      g.fill();
    }
  });
}

/** The mosaic of the head and flippers: dark polygons parted by cream. */
function scalePainting(w, h, cells, { border = [214, 186, 128], dark = [44, 30, 20], warm = [92, 60, 34], paleBelow = false, seed = 3 } = {}) {
  return canvasTexture(w, h, (g) => {
    const r = rng(seed);
    const [nx, ny] = cells;
    const pts = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) pts.push([(i + 0.5 + r.range(-0.38, 0.38)) / nx, (j + 0.5 + r.range(-0.38, 0.38)) / ny, r()]);
    const image = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const v = y / h;
      for (let x = 0; x < w; x++) {
        const u = x / w;
        const ci = Math.floor(u * nx), cj = Math.floor(v * ny);
        let d1 = 9, d2 = 9, tone = 0;
        for (let j = cj - 1; j <= cj + 1; j++) {
          for (let i = ci - 1; i <= ci + 1; i++) {
            if (j < 0 || j >= ny) continue;
            const ii = ((i % nx) + nx) % nx;
            const p = pts[j * nx + ii];
            const dx = (u - (p[0] + (i - ii) / nx)) * nx, dy = (v - p[1]) * ny;
            const d = Math.hypot(dx, dy);
            if (d < d1) { d2 = d1; d1 = d; tone = p[2]; } else if (d < d2) d2 = d;
          }
        }
        let c = mix3(dark, warm, tone * 0.8 + noise2(u * 40, v * 40) * 0.5);
        const edge = 1 - Math.min(1, Math.max(0, (d2 - d1 - 0.07) / 0.09));
        c = mix3(c, border, edge);
        // the underside is pale: v around 0.5 faces down
        if (paleBelow) c = mix3(c, [226, 208, 160], Math.max(0, Math.min(1, (0.2 - Math.abs(v - 0.5)) * 9)) * 0.88);
        const k = (y * w + x) * 4;
        image.data[k] = c[0]; image.data[k + 1] = c[1]; image.data[k + 2] = c[2]; image.data[k + 3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
  });
}

// ---------------------------------------------------------------- geometry

function build(position, uvs, index, extra) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (extra) g.setAttribute(extra[0], new THREE.Float32BufferAttribute(extra[1], extra[2]));
  g.setIndex(index);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Half outline of the shell: broad shoulders, tapering to a blunt point behind. */
const shellOutline = (a) => {
  const c = Math.cos(a), s = Math.sin(a);
  const x = c * (c > 0 ? 0.47 : 0.53);
  const z = s * 0.385 * (c < 0 ? 1 - 0.22 * c * c : 1 - 0.05 * c);
  // serrated rear margin
  const teeth = c < -0.25 ? 1 + 0.018 * Math.abs(Math.sin(a * 11)) : 1;
  return [x * teeth, z * teeth];
};

/** Underside: pale paired plates meeting on a midline, with darker seams and a little staining. */
function plastronPainting() {
  return canvasTexture(512, 384, (g, w, h) => {
    const r = rng(17);
    g.fillStyle = '#d3bd84';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = r() < 0.5 ? `rgba(150,118,66,${0.04 + r() * 0.1})` : `rgba(240,228,180,${0.05 + r() * 0.12})`;
      g.beginPath();
      g.ellipse(r() * w, r() * h, 3 + r() * 22, 2 + r() * 14, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = 'rgba(104,80,46,0.75)';
    g.lineCap = 'round';
    const seam = (points, width) => {
      g.lineWidth = width;
      g.beginPath();
      points.forEach(([x, y], i) => (i ? g.lineTo(x * w, y * h) : g.moveTo(x * w, y * h)));
      g.stroke();
    };
    seam([[0.06, 0.5], [0.3, 0.495], [0.55, 0.508], [0.8, 0.497], [0.95, 0.5]], 4);
    for (const x of [0.19, 0.33, 0.48, 0.63, 0.77]) {
      for (const side of [-1, 1]) {
        seam([[x + 0.012 * side, 0.5], [x - 0.012, 0.5 + side * 0.15], [x - 0.035, 0.5 + side * 0.3]], 3);
      }
    }
    // where the plates meet the bridge to the shell above
    for (const side of [-1, 1]) seam([[0.14, 0.5 + side * 0.2], [0.34, 0.5 + side * 0.31], [0.62, 0.5 + side * 0.31], [0.84, 0.5 + side * 0.19]], 3.5);
  });
}

function shellGeometry(top) {
  const rings = 20, segments = 64;
  const position = [], uvs = [], index = [];
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const [ox, oz] = shellOutline(a);
      const x = ox * t, z = oz * t;
      let y;
      if (top) {
        y = 0.165 * Math.pow(Math.max(0, 1 - Math.pow(t, 2.3)), 0.62) + 0.012 * Math.max(0, 1 - Math.abs(z) * 14) * (1 - t * t);
        y += 0.012 * Math.max(0, t - 0.86) / 0.14; // the margin flares
      } else {
        y = -0.072 * Math.pow(Math.max(0, 1 - Math.pow(t, 3.2)), 0.5) - 0.018 * Math.pow(t, 6);
      }
      position.push(x, y, z);
      uvs.push(x / 1.06 + 0.5, z / 0.78 + 0.5);
    }
  }
  const w = segments + 1;
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      if (top) index.push(a, b, c, b, d, c);
      else index.push(a, c, b, b, c, d);
    }
  }
  return build(position, uvs, index);
}

/** The marginal scutes: a rounded edge running round the shell and tucking under it. */
function rimGeometry() {
  const segments = 96, steps = 6;
  const position = [], uvs = [], index = [];
  for (let j = 0; j <= steps; j++) {
    const k = j / steps;                        // 0 on top of the margin .. 1 under it
    const out = 1 + 0.022 * Math.sin(k * Math.PI) - 0.075 * k;
    const y = 0.024 - 0.05 * k;
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const [x, z] = shellOutline(a);
      position.push(x * out, y, z * out);
      uvs.push(i / segments, k);
    }
  }
  const w = segments + 1;
  for (let j = 0; j < steps; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      index.push(a, b, c, b, d, c);
    }
  }
  return build(position, uvs, index);
}

/** Tube with an elliptical section along x: used for head and neck. sections: [x, y, ry, rz]. */
function loft(sections, segments = 28) {
  const position = [], uvs = [], index = [];
  sections.forEach(([x, y, ry, rz], j) => {
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      position.push(x, y + Math.cos(a) * ry, Math.sin(a) * rz);
      uvs.push(j / (sections.length - 1), i / segments);
    }
  });
  const w = segments + 1;
  for (let j = 0; j < sections.length - 1; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }
  return build(position, uvs, index);
}

/**
 * A flipper in its own space: root at the origin, reaching out along +Z, leading edge toward +X.
 * Mirrored for the other side by the mesh scale. aSpan = 0 root .. 1 tip.
 */
function flipperGeometry({ length, lead, trail, thickness }) {
  const spanSteps = 40, chordSteps = 12;
  const position = [], uvs = [], span = [], index = [];
  for (const face of [1, -1]) {
    const base = position.length / 3;
    for (let j = 0; j <= spanSteps; j++) {
      const s = j / spanSteps;
      const front = lead(s), back = trail(s);
      for (let i = 0; i <= chordSteps; i++) {
        const u = i / chordSteps;
        const x = front + (back - front) * u;
        const foil = Math.sqrt(Math.max(0, u)) * Math.pow(1 - u, 0.9) * 2.1;
        // a cambered, twisted blade: a flat one vanishes to a stick when it turns edge-on
        const camber = thickness * 1.1 * Math.sin(Math.PI * u) * (1 - s * 0.45);
        const twist = (x - (front + back) / 2) * Math.sin(0.62 * s - 0.12);
        const y = face * thickness * foil * (1 - s * 0.72) + camber + twist;
        position.push(x, y, s * length);
        uvs.push(s, face > 0 ? u * 0.5 : 1 - u * 0.5);
        span.push(s);
      }
    }
    const w = chordSteps + 1;
    for (let j = 0; j < spanSteps; j++) {
      for (let i = 0; i < chordSteps; i++) {
        const a = base + j * w + i, b = a + 1, c = a + w, d = c + 1;
        if (face > 0) index.push(a, b, c, b, d, c);
        else index.push(a, c, b, b, c, d);
      }
    }
  }
  return build(position, uvs, index, ['aSpan', span, 1]);
}

/** A smooth curve (cubic Hermite) through [s, value] points: straight segments show as corners up close. */
const curveThrough = (table) => {
  const slope = table.map((_, i) => {
    const [a, va] = table[Math.max(0, i - 1)], [b, vb] = table[Math.min(table.length - 1, i + 1)];
    return (vb - va) / (b - a);
  });
  return (s) => {
    for (let i = 1; i < table.length; i++) {
      if (s > table[i][0]) continue;
      const [a, va] = table[i - 1], [b, vb] = table[i];
      const h = b - a, u = (s - a) / h, u2 = u * u, u3 = u2 * u;
      return va * (2 * u3 - 3 * u2 + 1) + slope[i - 1] * h * (u3 - 2 * u2 + u) + vb * (3 * u2 - 2 * u3) + slope[i] * h * (u3 - u2);
    }
    return table[table.length - 1][1];
  };
};

// ---------------------------------------------------------------- materials

function skin(map, { roughness = 0.55, glow = 0.1 } = {}) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness, metalness: 0 });
  m.side = THREE.DoubleSide;
  const col = texture(map, uv());
  m.colorNode = col;
  const rim = pow(float(1).sub(abs(dot(normalView, positionViewDirection))), 3);
  m.emissiveNode = col.rgb.mul(glow).add(vec3(0.03, 0.09, 0.11).mul(rim));
  return m;
}

export function createTurtleModel() {
  const root = new THREE.Group();
  root.name = 'turtle';

  const shellMat = skin(carapacePainting(), { roughness: 0.72, glow: 0.1 });
  const rimMat = skin(scalePainting(512, 64, [26, 1], { border: [196, 170, 116], dark: [112, 86, 48], warm: [158, 120, 66], seed: 21 }), { glow: 0.1 });
  const bellyMat = skin(plastronPainting(), { glow: 0.12 });
  const headMat = skin(scalePainting(512, 384, [13, 16], { paleBelow: true, seed: 5 }), { glow: 0.12 });
  const flipperMat = skin(scalePainting(768, 384, [17, 12], { seed: 8 }), { glow: 0.12 });

  const add = (parent, geometry, material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    parent.add(mesh);
    return mesh;
  };

  const body = new THREE.Group();
  root.add(body);
  add(body, shellGeometry(true), shellMat);
  add(body, shellGeometry(false), bellyMat);
  add(body, rimGeometry(), rimMat);

  // neck and head, hinged inside the front of the shell
  const neck = new THREE.Group();
  neck.position.set(0.37, 0.0, 0);
  body.add(neck);
  add(neck, loft([[-0.02, -0.005, 0.07, 0.1], [0.08, 0.0, 0.058, 0.072], [0.15, 0.009, 0.052, 0.06], [0.195, 0.016, 0.058, 0.066]]), headMat);
  const head = new THREE.Group();
  head.position.set(0.185, 0.016, 0);
  neck.add(head);
  add(head, loft([
    [-0.025, 0.0, 0.052, 0.06], [0.035, 0.008, 0.068, 0.074], [0.085, 0.012, 0.067, 0.072], [0.13, 0.006, 0.052, 0.054],
    [0.165, -0.002, 0.035, 0.034], [0.188, -0.012, 0.022, 0.018], [0.197, -0.024, 0.005, 0.004],
  ], 32), headMat);
  const eyeMat = new THREE.MeshStandardNodeMaterial({ color: '#15100c', roughness: 0.08 });
  const lidMat = new THREE.MeshStandardNodeMaterial({ color: '#6b4c2c', roughness: 0.6 });
  for (const s of [-1, 1]) {
    const lid = add(head, new THREE.SphereGeometry(0.025, 20, 14), lidMat);
    lid.position.set(0.092, 0.024, s * 0.057);
    lid.scale.set(1.15, 0.95, 0.7);
    const eye = add(head, new THREE.SphereGeometry(0.018, 20, 14), eyeMat);
    eye.position.set(0.097, 0.024, s * 0.068);
    eye.scale.set(1.1, 0.95, 0.65);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 8, 6), new THREE.MeshBasicNodeMaterial({ color: '#dff4ff' }));
    glint.position.set(0.104, 0.031, s * 0.079);
    head.add(glint);
  }

  // tail
  add(body, loft([[-0.5, -0.02, 0.03, 0.035], [-0.58, -0.028, 0.006, 0.006]], 12), headMat);

  const front = flipperGeometry({
    length: 0.62,
    lead: curveThrough([[0, 0.045], [0.07, 0.1], [0.18, 0.14], [0.42, 0.136], [0.66, 0.062], [0.84, -0.048], [1, -0.2]]),
    trail: curveThrough([[0, -0.05], [0.07, -0.088], [0.18, -0.11], [0.42, -0.142], [0.66, -0.2], [0.84, -0.245], [1, -0.244]]),
    thickness: 0.032,
  });
  const rear = flipperGeometry({
    length: 0.27,
    lead: curveThrough([[0, 0.05], [0.4, 0.055], [0.75, 0.025], [1, -0.05]]),
    trail: curveThrough([[0, -0.055], [0.4, -0.09], [0.75, -0.11], [1, -0.085]]),
    thickness: 0.017,
  });

  // each flipper bends by its own amount: the value rides on the mesh being drawn
  const uBend = uniform(0).onObjectUpdate(({ object }) => object.userData.bend ?? 0);
  const span = attribute('aSpan', 'float');
  flipperMat.positionNode = positionLocal.add(vec3(0, span.mul(span).mul(uBend), 0));

  const flippers = [];
  const attach = (geometry, position, side, isFront) => {
    const pivot = new THREE.Group();
    pivot.position.set(...position);
    pivot.rotation.order = 'YXZ';
    body.add(pivot);
    const mirror = new THREE.Group();
    mirror.scale.z = side;
    pivot.add(mirror);
    // a rounded shoulder, so the root of the blade never shows as a cut edge
    const shoulder = add(mirror, new THREE.SphereGeometry(1, 18, 12), headMat);
    shoulder.scale.set(isFront ? 0.07 : 0.05, isFront ? 0.036 : 0.022, isFront ? 0.08 : 0.055);
    shoulder.position.set(0, 0, 0.02);
    const mesh = add(mirror, geometry, flipperMat);
    flippers.push({ pivot, mesh, side, isFront });
  };
  attach(front, [0.23, -0.03, 0.22], 1, true);
  attach(front, [0.23, -0.03, -0.22], -1, true);
  attach(rear, [-0.36, -0.035, 0.18], 1, false);
  attach(rear, [-0.36, -0.035, -0.18], -1, false);

  return { root, body, neck, head, flippers };
}
