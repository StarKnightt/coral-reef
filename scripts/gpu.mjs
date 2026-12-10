// Shared browser launch for the project's tools: a real GPU or nothing, and teardown on every exit path.
import { chromium } from 'playwright';

const SOFTWARE = /swiftshader|llvmpipe|software|basic render|warp/i;

// Windows goes through D3D11; Linux needs Vulkan switched on by hand for WebGPU. macOS works as it comes.
const PLATFORM_ARGS = {
  win32: ['--use-angle=d3d11', '--use-gl=angle'],
  linux: ['--use-angle=vulkan', '--enable-features=Vulkan'],
}[process.platform] ?? [];

// REEF_UNCAPPED=1 lets frames run faster than the display, so perf.mjs measures the real cost of a frame
const UNCAPPED = process.env.REEF_UNCAPPED ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : [];

export const GPU_ARGS = [
  ...PLATFORM_ARGS,
  ...UNCAPPED,
  '--enable-gpu',
  '--enable-gpu-rasterization',
  '--ignore-gpu-blocklist',
  '--force_high_performance_gpu',
  '--enable-unsafe-webgpu',
  '--autoplay-policy=no-user-gesture-required',
];

const cleanups = new Set();
let browser = null;
let closing = false;

export async function bye(code = 0, why) {
  if (closing) return;
  closing = true;
  if (why) console.error('[teardown]', why);
  try { await browser?.close(); } catch {}
  for (const fn of cleanups) { try { await fn(); } catch {} }
  process.exit(code);
}
export const onExit = (fn) => cleanups.add(fn);

process.on('SIGINT', () => bye(130, 'interrupted'));
process.on('SIGTERM', () => bye(143, 'terminated'));
process.on('uncaughtException', (e) => bye(1, e));
process.on('unhandledRejection', (e) => bye(1, e));

/**
 * Full Chromium in new headless mode (the headless shell has no WebGPU). Playwright's default
 * --enable-unsafe-swiftshader is removed so a CPU fallback can never be silent.
 */
export async function launch({ headed = false, width = 1920, height = 1080, dpr = 1, timeout = 600000, mobile = false, autoplay = true } = {}) {
  setTimeout(() => bye(1, `watchdog: ${timeout} ms`), timeout).unref();
  browser = await chromium.launch({
    headless: !headed,
    channel: 'chromium',
    // autoplay: false keeps the browser's own rule that sound waits for a gesture, for tests of that rule
    args: autoplay ? GPU_ARGS : GPU_ARGS.filter((a) => !a.startsWith('--autoplay-policy')),
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  });
  // mobile: an emulated phone (touch screen, mobile viewport rules), as scripts/touch.mjs uses
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
  const page = await context.newPage();
  return { browser, context, page };
}

/** Prints the adapter on every run and refuses a software one. Call once a page is loaded. */
export async function assertGpu(page) {
  const a = await page.evaluate(async () => {
    const out = {};
    try {
      const ad = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
      const i = ad?.info;
      out.webgpu = ad ? `${i?.vendor ?? ''} ${i?.architecture ?? ''} ${i?.device ?? ''} ${i?.description ?? ''}`.trim() : null;
      out.fallback = !!(i?.isFallbackAdapter ?? ad?.isFallbackAdapter);
    } catch (e) { out.error = String(e); }
    const gl = document.createElement('canvas').getContext('webgl2');
    const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
    out.webgl = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
    return out;
  });
  console.log(`[gpu] webgpu: ${a.webgpu ?? 'none'}${a.fallback ? ' (FALLBACK)' : ''} | webgl: ${a.webgl}`);
  if (!a.webgpu || a.fallback || SOFTWARE.test(`${a.webgpu} ${a.webgl}`)) {
    await bye(1, `no hardware WebGPU adapter (${a.webgpu ?? a.error ?? 'none'} | ${a.webgl})`);
  }
  return a;
}
