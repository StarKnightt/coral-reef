// WebGPU on the discrete GPU or an honest error: a silent WebGL fallback would look different and run slowly.
import * as THREE from 'three/webgpu';
import { FLAGS } from './config.js';

export async function createRenderer() {
  if (!navigator.gpu) throw new Error('webgpu');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('webgpu');
  const renderer = new THREE.WebGPURenderer({ antialias: false, powerPreference: 'high-performance', trackTimestamp: FLAGS.gpuTime });
  await renderer.init();
  if (renderer.backend.isWebGPUBackend !== true) {
    renderer.dispose();
    throw new Error('webgpu');
  }
  const info = renderer.backend.device?.adapterInfo ?? adapter.info;
  if (FLAGS.debug) console.log(`[gpu] adapter ${info?.vendor ?? 'unknown'} ${info?.architecture ?? ''} ${info?.description ?? ''}`.trim());
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  return renderer;
}

/** Device pixel ratio capped at 2, trimmed toward 1 on very large windows, never below 1. */
export function pixelRatioFor(width, height, budget) {
  const wanted = Math.min(window.devicePixelRatio || 1, 2);
  return Math.max(1, Math.min(wanted, Math.sqrt(budget / Math.max(1, width * height))));
}
