// Paints the leaves and builds every tree shape off the main thread (see trees-kit.js).
import { buildKitData, transferList } from './trees-kit.js';

self.onmessage = () => {
  try {
    const kit = buildKitData();
    self.postMessage({ kit }, transferList(kit));
  } catch (e) {
    self.postMessage({ error: String(e?.stack ?? e) });
  }
};
