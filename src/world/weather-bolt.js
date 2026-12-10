// A lightning bolt: a jagged channel with a few branches from the cloud base to the sea, built on the CPU when
// a strike happens (a few hundred floats, only then) and drawn as glowing ribbons that face the eye. It shows
// only while its flash lasts. Strikes beyond the far plane are drawn nearer and smaller, at the same angle.
import * as THREE from 'three/webgpu';
import { attribute, vec3, float, uniform, cameraPosition, normalize, cross, length, smoothstep, max, Fn } from 'three/tsl';

const MAX_SEG = 96;

export function createBolt(seedRandom) {
  const r = seedRandom;
  const p0 = new Float32Array(MAX_SEG * 4 * 3), p1 = new Float32Array(MAX_SEG * 4 * 3);
  const side = new Float32Array(MAX_SEG * 4), wid = new Float32Array(MAX_SEG * 4), end = new Float32Array(MAX_SEG * 4);
  const index = [];
  for (let s = 0; s < MAX_SEG; s++) {
    const b = s * 4;
    index.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
    side.set([-1, 1, -1, 1], b);
    end.set([0, 0, 1, 1], b);
  }
  const geometry = new THREE.BufferGeometry();
  const aP0 = new THREE.BufferAttribute(p0, 3), aP1 = new THREE.BufferAttribute(p1, 3), aW = new THREE.BufferAttribute(wid, 1);
  geometry.setAttribute('position', aP0);
  geometry.setAttribute('aP1', aP1);
  geometry.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
  geometry.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  geometry.setAttribute('aW', aW);
  geometry.setIndex(index);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const glow = uniform(0);
  const A = attribute('position', 'vec3'), B = attribute('aP1', 'vec3');
  const s = attribute('aSide', 'float'), e = attribute('aEnd', 'float'), w = attribute('aW', 'float');
  const P = A.add(B.sub(A).mul(e));
  const dir = normalize(B.sub(A).add(vec3(0, 1e-4, 0)));
  const toEye = cameraPosition.sub(P);
  const across = normalize(cross(dir, toEye.div(max(length(toEye), 1))));
  // never thinner than about two pixels at its distance, so it does not break up
  const half = max(w, length(toEye).mul(0.0012));
  const material = new THREE.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  material.side = THREE.DoubleSide;
  material.blending = THREE.AdditiveBlending;
  material.positionNode = P.add(across.mul(s.mul(half).mul(3)));
  material.colorNode = Fn(() => {
    const x = s.abs(); // interpolated 0 at the core .. 1 at the rim: abs of an interpolated -1..1 is a tent
    const core = smoothstep(0.38, 0.0, x);
    const halo = smoothstep(1.0, 0.0, x).pow(2);
    return vec3(1.0, 1.04, 1.25).mul(core.mul(14).add(halo.mul(0.9))).mul(glow).mul(w.div(w.add(1.5)).add(0.4));
  })();
  material.opacityNode = float(1);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'lightning';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 4;

  let used = 0;
  const seg = (ax, ay, az, bx, by, bz, width) => {
    if (used >= MAX_SEG) return;
    for (let k = 0; k < 4; k++) {
      const i = (used * 4 + k) * 3;
      p0[i] = ax; p0[i + 1] = ay; p0[i + 2] = az;
      p1[i] = bx; p1[i + 1] = by; p1[i + 2] = bz;
      wid[used * 4 + k] = width;
    }
    used++;
  };
  // a channel that wanders down in short kinks, now and then throwing a branch
  const channel = (x, y, z, toY, width, scale, branches) => {
    let px = x, py = y, pz = z;
    let dx = (r() - 0.5) * 0.6, dz = (r() - 0.5) * 0.6;
    while (py > toY && used < MAX_SEG) {
      const step = scale * (0.04 + r() * 0.05);
      dx = dx * 0.5 + (r() - 0.5) * 0.9;
      dz = dz * 0.5 + (r() - 0.5) * 0.9;
      const nx = px + dx * step, ny = Math.max(toY, py - step), nz = pz + dz * step;
      seg(px, py, pz, nx, ny, nz, width);
      if (branches > 0 && r() < 0.16) channel(nx, ny, nz, ny - scale * (0.12 + r() * 0.3), width * 0.45, scale * 0.6, branches - 1);
      px = nx; py = ny; pz = nz;
    }
  };

  return {
    mesh,
    glow,
    /** A strike at (x, z), seen from `eye`: the channel from the cloud base down to the sea. */
    strike(x, z, eye) {
      used = 0;
      const dx = x - eye.x, dz = z - eye.z;
      const d = Math.hypot(dx, dz) || 1;
      // beyond the far plane: bring it nearer, scaled so it subtends the same angle
      const k = Math.min(1, 3200 / d);
      const bx = eye.x + dx * k, bz = eye.z + dz * k;
      const base = 1100 * k, scale = base;
      channel(bx, base, bz, 0, 3.2 * k + 0.8, scale, 2);
      for (let i = used; i < MAX_SEG; i++) seg(0, -1e5, 0, 0, -1e5, 0, 0);
      used = 0;
      aP0.needsUpdate = true;
      aP1.needsUpdate = true;
      aW.needsUpdate = true;
    },
  };
}
