// Page-side helpers for weather.mjs, loaded into the running app through the dev server (so they share its
// three.js and its uniforms): reads values back from the GPU to compare with their CPU twins.
import * as THREE from 'three/webgpu';
import { Fn, instancedArray, instanceIndex, uniform } from 'three/tsl';
import { waveHeightNode } from '../src/world/waves.js';

/** The sea's height as the GPU computes it, at n points (xz pairs), at time t. */
export async function waveHeightsGPU(renderer, xz, t) {
  const n = xz.length / 2;
  const at = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { at[i * 4] = xz[i * 2]; at[i * 4 + 1] = xz[i * 2 + 1]; }
  const input = instancedArray(at, 'vec4');
  const output = instancedArray(new Float32Array(n * 4), 'vec4');
  const time = uniform(t);
  const kernel = Fn(() => {
    const p = input.element(instanceIndex);
    output.element(instanceIndex).x.assign(waveHeightNode(p.xy, time));
  })().compute(n);
  await renderer.computeAsync(kernel);
  const raw = new Float32Array(await renderer.getArrayBufferAsync(output.value));
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) h[i] = raw[i * 4];
  kernel.dispose?.();
  return h;
}

export { THREE };
