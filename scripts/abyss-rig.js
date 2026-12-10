// A colour chart for the deep, loaded into the running page by scripts/abyss.mjs: five balls of known colour
// and a pale sand floor, set up in front of the eye wherever it is, so what the light does with depth can be
// measured without depending on what happens to lie on the sea floor there.
import * as THREE from 'three/webgpu';

const COLOURS = { white: '#d8d8d8', red: '#c8281e', yellow: '#e0b030', green: '#2e9a3e', blue: '#2e4ec0' };

export function makeRig(scene) {
  const group = new THREE.Group();
  group.name = 'abyss-rig';
  const ball = new THREE.SphereGeometry(0.42, 48, 32);
  const names = Object.keys(COLOURS);
  names.forEach((name, i) => {
    const m = new THREE.Mesh(ball, new THREE.MeshStandardNodeMaterial({ color: COLOURS[name], roughness: 0.55, metalness: 0 }));
    m.position.set((i - (names.length - 1) / 2) * 1.1, 0, -4.2);
    m.name = name;
    group.add(m);
  });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshStandardNodeMaterial({ color: '#d6ccb0', roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -1.6, -4);
  floor.name = 'sand';
  group.add(floor);
  scene.add(group);
  return {
    group,
    /** Stand the chart in front of the camera, level, `ahead` m off. */
    place(camera) {
      const f = new THREE.Vector3();
      camera.getWorldDirection(f);
      f.y = 0;
      f.normalize();
      group.position.copy(camera.position).addScaledVector(f, 0.0);
      group.position.y -= 0.6;
      group.rotation.set(0, Math.atan2(-f.x, -f.z), 0);
      group.updateMatrixWorld(true);
    },
    /** Where each ball and the floor are on screen (pixels), to sample them. */
    spots(camera, width, height) {
      const out = {};
      const v = new THREE.Vector3();
      for (const o of group.children) {
        o.getWorldPosition(v);
        if (o.name === 'sand') v.y += 0.01;
        v.project(camera);
        out[o.name] = { x: Math.round((v.x * 0.5 + 0.5) * width), y: Math.round((-v.y * 0.5 + 0.5) * height) };
      }
      // the sand a little nearer than its middle, clear of the balls' shadows
      return out;
    },
    remove() { scene.remove(group); },
  };
}
