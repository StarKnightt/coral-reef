// A fish from a few profile curves. Local +X is the nose, +Y up, total length 1.
// aSide = where each vertex sits in the side view (the species painting is projected from there),
// aFin = 0 body, 1 fin membrane, 2 pectoral fin, 3 eye.
// aRay = on a fin: x counts fin rays along it, y runs 0 at the body to 1 at the free edge;
//        on an eye: where on the eye's disc, -1..1.
import * as THREE from 'three/webgpu';

/** Smooth interpolation through [t, value] pairs. */
function curve(points) {
  return (t) => {
    if (t <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [t1, v1] = points[i];
      if (t > t1) continue;
      const [t0, v0] = points[i - 1];
      const m0 = (v1 - (points[i - 2]?.[1] ?? v0)) / (t1 - (points[i - 2]?.[0] ?? t0) || 1);
      const m1 = ((points[i + 1]?.[1] ?? v1) - v0) / ((points[i + 1]?.[0] ?? t1) - t0 || 1);
      const h = t1 - t0, u = (t - t0) / h, u2 = u * u, u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * v0 + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * v1 + (u3 - u2) * h * m1;
    }
    return points[points.length - 1][1];
  };
}

const NOSE = 0.5;

/**
 * spec: { top, bottom, width: [[t, v]], tailBase, tail: 'fork'|'lyre'|'round'|'square',
 *         tailSpan, dorsal: [t0, t1, height], anal: [t0, t1, height], pectoral: length }
 */
/** Where the eye sits and how big it is, in fish units: the painting and the model agree on this. */
export function eyeSpot(spec) {
  const top = curve(spec.top), bottom = curve(spec.bottom), width = curve(spec.width);
  const te = spec.eyeAt ?? 0.12;
  const x = NOSE + ((spec.tailBase ?? -0.34) - NOSE) * te;
  return {
    x,
    y: (top(te) + bottom(te)) / 2 + (top(te) - bottom(te)) * (spec.eyeHeight ?? 0.16),
    z: width(te),
    r: spec.eyeSize ?? 0.032,
  };
}

/** A smooth outline through a few [x, y] points. */
function rounded(points, samples) {
  const path = new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)), false, 'centripetal');
  return path.getPoints(samples).map((p) => [p.x, p.y]);
}

export function fishGeometry(spec, { rings = 22, segments = 16, fins = 1 } = {}) {
  const top = curve(spec.top), bottom = curve(spec.bottom), width = curve(spec.width);
  const position = [], normal = [], side = [], fin = [], ray = [], index = [];
  const tailBase = spec.tailBase ?? -0.34; // x where the body ends and the tail fin begins
  const xAt = (t) => NOSE + (tailBase - NOSE) * t;
  const push = (x, y, z, kind = 0, n = [0, 0, 1], u = 0, v = 0) => {
    position.push(x, y, z);
    normal.push(...n);
    side.push(x + 0.5, y + 0.5);
    fin.push(kind);
    ray.push(u, v);
    return position.length / 3 - 1;
  };

  // body
  const start = [];
  for (let i = 0; i <= rings; i++) {
    // denser rings at the nose, where the outline curves most
    const t = Math.pow(i / rings, 1.25);
    const x = xAt(t);
    const yt = top(t), yb = bottom(t);
    const cy = (yt + yb) / 2, ry = Math.max(0.002, (yt - yb) / 2), rz = Math.max(0.0015, width(t));
    start.push(position.length / 3);
    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      const c = Math.cos(a), d = Math.sin(a);
      // slightly squared-off flanks
      const zz = Math.sign(d) * Math.pow(Math.abs(d), 0.85);
      const n = new THREE.Vector3(i === 0 ? 0.9 : 0.05, c / ry, d / rz).normalize();
      push(x, cy + c * ry, zz * rz, 0, [n.x, n.y, n.z]);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let s = 0; s < segments; s++) {
      const a = start[i] + s, b = a + 1, c = start[i + 1] + s, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }

  // median fins: a strip from the body edge out to a fin margin
  const ridge = ([t0, t1, height], edge, sign, sweep) => {
    const n = Math.max(6, Math.round(18 * fins)), rows = fins < 0.7 ? 1 : 2;
    const count = Math.round(12 + (t1 - t0) * 40); // fin rays
    const grid = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const t = t0 + (t1 - t0) * u;
      const x = xAt(t);
      const y = edge(t) - sign * 0.012;
      // rises quickly at the front, rounds over and tapers into the tail stalk
      const h = height * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.62)), 0.7) * (0.82 + 0.18 * Math.sin(u * Math.PI));
      const column = [];
      for (let k = 0; k <= rows; k++) {
        const v = k / rows;
        column.push(push(x - sweep * h * (0.5 + u) * v, y + sign * h * v, 0, 1, [0, 0, 1], u * count, v));
      }
      grid.push(column);
    }
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < rows; k++) {
        const a = grid[i][k], b = grid[i][k + 1], c = grid[i + 1][k], d = grid[i + 1][k + 1];
        index.push(a, b, c, c, b, d);
      }
    }
  };
  if (spec.dorsal) ridge(spec.dorsal, top, 1, 0.55);
  if (spec.anal) ridge(spec.anal, bottom, -1, 0.55);

  // tail fin
  const yt = top(1), yb = bottom(1), span = spec.tailSpan ?? 0.13, mid = (yt + yb) / 2;
  const back = -0.5;
  const shapes = {
    fork: [[tailBase, yt], [back, mid + span], [back + 0.045, mid + span * 0.4], [back + 0.085, mid], [back + 0.045, mid - span * 0.4], [back, mid - span], [tailBase, yb]],
    lyre: [[tailBase, yt], [back - 0.07, mid + span * 1.15], [back + 0.05, mid + span * 0.42], [back + 0.075, mid], [back + 0.05, mid - span * 0.42], [back - 0.07, mid - span * 1.15], [tailBase, yb]],
    round: [[tailBase, yt], [back + 0.06, mid + span], [back, mid + span * 0.55], [back - 0.012, mid], [back, mid - span * 0.55], [back + 0.06, mid - span], [tailBase, yb]],
    // a shark's: the spine runs up into a long upper lobe, with a short lower one
    shark: [[tailBase, yt], [back - 0.115, mid + span * 1.55], [back - 0.1, mid + span * 1.2], [back + 0.03, mid + span * 0.35], [back + 0.05, mid], [back + 0.0, mid - span * 0.5], [back - 0.035, mid - span * 0.82], [tailBase, yb]],
    square: [[tailBase, yt], [back - 0.015, mid + span], [back + 0.03, mid + span * 0.45], [back + 0.035, mid], [back + 0.03, mid - span * 0.45], [back - 0.015, mid - span], [tailBase, yb]],
  };
  // the corner points become a smooth margin; rays fan out from the stalk
  const outline = rounded(shapes[spec.tail ?? 'fork'], Math.max(12, Math.round(30 * fins)));
  const hubX = tailBase + 0.02;
  const rim = [], half = [], root = [];
  outline.forEach(([x, y], i) => {
    const u = (i / (outline.length - 1)) * 26;
    root.push(push(hubX, mid + (y - mid) * 0.12, 0, 1, [0, 0, 1], u, 0));
    half.push(push((hubX + x) / 2, mid + (y - mid) * 0.56, 0, 1, [0, 0, 1], u, 0.5));
    rim.push(push(x, y, 0, 1, [0, 0, 1], u, 1));
  });
  for (let i = 0; i < outline.length - 1; i++) {
    index.push(root[i], half[i], root[i + 1], root[i + 1], half[i], half[i + 1]);
    index.push(half[i], rim[i], half[i + 1], half[i + 1], rim[i], rim[i + 1]);
  }

  // paired fins
  const pec = spec.pectoral ?? 0.13;
  const tp = spec.pectoralAt ?? 0.3;
  const px = xAt(tp), pw = width(tp), py = (top(tp) + bottom(tp)) / 2 - (top(tp) - bottom(tp)) * 0.08;
  // stiff blades given point by point (a shark's fins): [x, y, z] outlines fanned from their first point;
  // those with any z are a pair, one each side
  for (const blade of spec.blades ?? []) {
    for (const s of blade.some((q) => q[2]) ? [-1, 1] : [1]) {
      const ids = blade.map(([x, y, z = 0]) => push(x, y, s * z, 1, z ? [0.2 * s, 0.9, 0.3 * s] : [0, 0, 1], 0, 0));
      for (let i = 1; i < ids.length - 1; i++) index.push(ids[0], ids[i], ids[i + 1]);
    }
  }

  for (const s of [-1, 1]) {
    const n = [0.3 * s, 0, s];
    if (pec > 0) {
    // a rounded paddle, not a flat quad: three ribs from the base to a curved edge
    const base = [[px, py + 0.022], [px - 0.006, py - 0.004], [px - 0.012, py - 0.03]];
    const edge = [[px - pec * 0.86, py + 0.03], [px - pec, py - pec * 0.1], [px - pec * 0.8, py - pec * 0.4]];
    const ids = [];
    for (let k = 0; k < 3; k++) {
      const row = [];
      for (let m = 0; m <= 2; m++) {
        const v = m / 2;
        const out = pw * 0.94 + (pec * 0.42) * v * (k === 1 ? 1 : 0.86);
        row.push(push(base[k][0] + (edge[k][0] - base[k][0]) * v, base[k][1] + (edge[k][1] - base[k][1]) * v, s * out, 2, n, k * 4.5, v));
      }
      ids.push(row);
    }
    for (let k = 0; k < 2; k++) {
      for (let m = 0; m < 2; m++) index.push(ids[k][m], ids[k + 1][m], ids[k][m + 1], ids[k + 1][m], ids[k + 1][m + 1], ids[k][m + 1]);
    }
    // pelvic fins under the chest
    const ya = bottom(tp + 0.06);
    const e = push(px - 0.02, ya + 0.012, s * 0.012, 1, n, 0, 0);
    const f = push(px - 0.09, ya + 0.016, s * 0.014, 1, n, 5, 0);
    const g = push(px - 0.1, ya - (spec.pelvic ?? 0.06), s * 0.03, 1, n, 3, 1);
    const g2 = push(px - 0.05, ya - (spec.pelvic ?? 0.06) * 0.7, s * 0.024, 1, n, 1, 1);
    index.push(e, f, g, e, g, g2);
    }

    // the eye: a low glassy dome over the painted one
    const eye = eyeSpot(spec);
    // it follows the flank, which narrows toward the nose, so no part of it is buried or stands proud
    const flank = (x) => width((NOSE - x) / (NOSE - tailBase)) * 0.9;
    const centre = push(eye.x, eye.y, s * (flank(eye.x) + eye.r * 0.3), 3, [0.1, 0, s], 0, 0);
    const around = [];
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2, c = Math.cos(a), d = Math.sin(a);
      const nn = new THREE.Vector3(c * 0.75, d * 0.75, s * 0.6).normalize();
      const x = eye.x + c * eye.r * 0.9;
      around.push(push(x, eye.y + d * eye.r * 0.9, s * (flank(x) - eye.r * 0.12), 3, [nn.x, nn.y, nn.z], c, d));
    }
    for (let k = 0; k < 10; k++) index.push(centre, around[k], around[(k + 1) % 10]);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 2));
  geometry.setAttribute('aFin', new THREE.Float32BufferAttribute(fin, 1));
  geometry.setAttribute('aRay', new THREE.Float32BufferAttribute(ray, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  geometry.userData.eye = eyeSpot(spec);
  return geometry;
}

export const SHAPES = {
  // blacktip reef shark: a deep-chested torpedo, a tall swept first dorsal fin, long pectorals held out and down
  shark: {
    top: [[0, 0.008], [0.07, 0.034], [0.26, 0.092], [0.56, 0.07], [0.86, 0.027], [1, 0.02]],
    bottom: [[0, -0.004], [0.08, -0.036], [0.3, -0.084], [0.6, -0.056], [0.86, -0.023], [1, -0.016]],
    width: [[0, 0.012], [0.1, 0.058], [0.3, 0.078], [0.6, 0.05], [0.86, 0.018], [1, 0.008]],
    tailBase: -0.35, tail: 'shark', tailSpan: 0.13, pectoral: 0, eyeAt: 0.075, eyeHeight: 0.1, eyeSize: 0.012,
    blades: [
      [[0.14, 0.055], [0.045, 0.15], [-0.04, 0.215], [-0.062, 0.212], [-0.045, 0.14], [-0.062, 0.088], [-0.03, 0.05]], // first dorsal
      [[-0.19, 0.025], [-0.262, 0.088], [-0.278, 0.084], [-0.272, 0.025]],                                               // second dorsal
      [[-0.2, -0.018], [-0.268, -0.074], [-0.284, -0.07], [-0.278, -0.018]],                                          // anal
      [[-0.03, -0.045, 0.015], [-0.105, -0.098, 0.05], [-0.122, -0.092, 0.05], [-0.115, -0.04, 0.012]],                  // pelvics
      [[0.225, -0.035, 0.045], [0.11, -0.095, 0.15], [0.005, -0.142, 0.225], [-0.012, -0.132, 0.215], [0.05, -0.075, 0.12], [0.1, -0.04, 0.04]], // pectorals
    ],
  },
  anthias: {
    top: [[0, 0.002], [0.08, 0.062], [0.28, 0.122], [0.58, 0.11], [0.86, 0.058], [1, 0.044]],
    bottom: [[0, -0.014], [0.1, -0.058], [0.32, -0.108], [0.6, -0.098], [0.86, -0.052], [1, -0.04]],
    width: [[0, 0.008], [0.12, 0.045], [0.35, 0.062], [0.7, 0.038], [1, 0.012]],
    tail: 'lyre', tailSpan: 0.13, dorsal: [0.22, 0.84, 0.075], anal: [0.62, 0.86, 0.06], eyeAt: 0.11, eyeSize: 0.03,
  },
  chromis: {
    top: [[0, 0.002], [0.08, 0.09], [0.3, 0.17], [0.6, 0.15], [0.88, 0.065], [1, 0.05]],
    bottom: [[0, -0.016], [0.1, -0.085], [0.34, -0.155], [0.62, -0.14], [0.88, -0.062], [1, -0.048]],
    width: [[0, 0.01], [0.14, 0.055], [0.36, 0.072], [0.72, 0.042], [1, 0.014]],
    tail: 'fork', tailSpan: 0.16, dorsal: [0.24, 0.86, 0.075], anal: [0.62, 0.88, 0.07], eyeAt: 0.13, eyeSize: 0.036,
  },
  fusilier: {
    top: [[0, 0.002], [0.1, 0.052], [0.34, 0.096], [0.65, 0.082], [0.9, 0.034], [1, 0.028]],
    bottom: [[0, -0.012], [0.12, -0.048], [0.36, -0.088], [0.66, -0.074], [0.9, -0.032], [1, -0.026]],
    width: [[0, 0.008], [0.14, 0.04], [0.38, 0.056], [0.72, 0.034], [1, 0.01]],
    tailBase: -0.36, tail: 'fork', tailSpan: 0.13, dorsal: [0.28, 0.82, 0.045], anal: [0.62, 0.84, 0.036], pectoral: 0.11, eyeAt: 0.1, eyeSize: 0.026,
  },
  snapper: {
    top: [[0, 0.004], [0.1, 0.07], [0.32, 0.138], [0.62, 0.118], [0.9, 0.05], [1, 0.042]],
    bottom: [[0, -0.018], [0.1, -0.058], [0.34, -0.11], [0.62, -0.1], [0.9, -0.048], [1, -0.04]],
    width: [[0, 0.012], [0.14, 0.05], [0.38, 0.064], [0.72, 0.038], [1, 0.012]],
    tail: 'square', tailSpan: 0.13, dorsal: [0.28, 0.84, 0.07], anal: [0.64, 0.86, 0.06], eyeAt: 0.13, eyeSize: 0.034,
  },
  sergeant: {
    top: [[0, 0.002], [0.08, 0.11], [0.3, 0.215], [0.6, 0.19], [0.9, 0.065], [1, 0.052]],
    bottom: [[0, -0.02], [0.1, -0.11], [0.34, -0.2], [0.62, -0.175], [0.9, -0.062], [1, -0.05]],
    width: [[0, 0.01], [0.14, 0.05], [0.36, 0.062], [0.72, 0.036], [1, 0.012]],
    tail: 'fork', tailSpan: 0.17, dorsal: [0.24, 0.84, 0.09], anal: [0.6, 0.86, 0.085], eyeAt: 0.12, eyeSize: 0.034,
  },
  clownfish: {
    top: [[0, 0.01], [0.06, 0.088], [0.26, 0.168], [0.55, 0.162], [0.86, 0.078], [1, 0.062]],
    bottom: [[0, -0.028], [0.08, -0.095], [0.3, -0.152], [0.58, -0.145], [0.86, -0.074], [1, -0.06]],
    width: [[0, 0.025], [0.12, 0.07], [0.36, 0.086], [0.72, 0.05], [1, 0.018]],
    tailBase: -0.31, tail: 'round', tailSpan: 0.13, dorsal: [0.26, 0.9, 0.082], anal: [0.64, 0.9, 0.082], pectoral: 0.17, pelvic: 0.085, eyeAt: 0.13, eyeSize: 0.04,
  },
  bluetang: {
    top: [[0, -0.01], [0.07, 0.105], [0.26, 0.222], [0.56, 0.218], [0.86, 0.082], [1, 0.034]],
    bottom: [[0, -0.045], [0.09, -0.12], [0.3, -0.208], [0.58, -0.206], [0.86, -0.078], [1, -0.032]],
    width: [[0, 0.012], [0.14, 0.045], [0.38, 0.055], [0.74, 0.032], [1, 0.01]],
    tail: 'square', tailSpan: 0.14, dorsal: [0.16, 0.9, 0.068], anal: [0.45, 0.9, 0.065], pectoral: 0.15, eyeAt: 0.13, eyeHeight: 0.22, eyeSize: 0.033,
  },
  parrot: {
    top: [[0, 0.025], [0.05, 0.105], [0.2, 0.172], [0.5, 0.18], [0.82, 0.095], [1, 0.07]],
    bottom: [[0, -0.045], [0.07, -0.095], [0.26, -0.15], [0.56, -0.155], [0.84, -0.088], [1, -0.066]],
    width: [[0, 0.036], [0.1, 0.082], [0.34, 0.1], [0.7, 0.064], [1, 0.026]],
    tail: 'square', tailSpan: 0.15, dorsal: [0.24, 0.88, 0.056], anal: [0.62, 0.88, 0.052], pectoral: 0.17, eyeAt: 0.14, eyeHeight: 0.24, eyeSize: 0.025,
  },
  // the open water (life/outer-blue.js): a trevally, deep-flanked with a sickle tail; a sardine; a flying fish
  jack: {
    top: [[0, 0.004], [0.1, 0.09], [0.32, 0.165], [0.62, 0.12], [0.88, 0.03], [1, 0.022]],
    bottom: [[0, -0.024], [0.1, -0.085], [0.34, -0.15], [0.62, -0.11], [0.88, -0.028], [1, -0.02]],
    width: [[0, 0.012], [0.14, 0.05], [0.38, 0.06], [0.72, 0.03], [1, 0.008]],
    tailBase: -0.37, tail: 'lyre', tailSpan: 0.15, dorsal: [0.42, 0.9, 0.06], anal: [0.5, 0.9, 0.055], pectoral: 0.2, eyeAt: 0.1, eyeSize: 0.03,
  },
  bait: {
    top: [[0, 0.002], [0.1, 0.045], [0.36, 0.075], [0.66, 0.06], [0.9, 0.024], [1, 0.02]],
    bottom: [[0, -0.014], [0.12, -0.05], [0.36, -0.075], [0.66, -0.058], [0.9, -0.022], [1, -0.018]],
    width: [[0, 0.008], [0.14, 0.036], [0.38, 0.044], [0.72, 0.026], [1, 0.008]],
    tailBase: -0.36, tail: 'fork', tailSpan: 0.12, dorsal: [0.36, 0.58, 0.05], anal: [0.7, 0.86, 0.03], pectoral: 0.08, eyeAt: 0.1, eyeSize: 0.034,
  },
  flyer: {
    top: [[0, 0.002], [0.1, 0.048], [0.36, 0.07], [0.66, 0.058], [0.9, 0.026], [1, 0.02]],
    bottom: [[0, -0.02], [0.12, -0.05], [0.36, -0.07], [0.66, -0.056], [0.9, -0.024], [1, -0.02]],
    width: [[0, 0.01], [0.14, 0.04], [0.38, 0.05], [0.72, 0.03], [1, 0.01]],
    tailBase: -0.34, tail: 'fork', tailSpan: 0.16, dorsal: [0.6, 0.84, 0.03], anal: [0.66, 0.86, 0.03], pectoral: 0, eyeAt: 0.1, eyeSize: 0.034,
    blades: [
      // the wings: pectoral fins as long as the body is deep is wide, held out flat to glide
      [[0.22, 0.012, 0.035], [0.12, 0.03, 0.2], [-0.04, 0.02, 0.33], [-0.16, 0.006, 0.3], [-0.1, 0.0, 0.14], [0.06, 0.004, 0.05]],
      [[-0.06, -0.035, 0.02], [-0.14, -0.04, 0.11], [-0.22, -0.04, 0.1], [-0.18, -0.036, 0.03]],
    ],
  },
  butterfly: {
    top: [[0, -0.045], [0.12, 0.0], [0.24, 0.155], [0.52, 0.27], [0.82, 0.14], [1, 0.045]],
    bottom: [[0, -0.07], [0.12, -0.09], [0.28, -0.19], [0.54, -0.255], [0.82, -0.13], [1, -0.04]],
    width: [[0, 0.008], [0.14, 0.022], [0.38, 0.045], [0.72, 0.032], [1, 0.01]],
    tailBase: -0.33, tail: 'square', tailSpan: 0.11, dorsal: [0.34, 0.92, 0.075], anal: [0.55, 0.92, 0.07], pectoral: 0.13, pelvic: 0.08, eyeAt: 0.21, eyeHeight: 0.14, eyeSize: 0.032,
  },
};
