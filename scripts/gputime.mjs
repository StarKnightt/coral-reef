// What the GPU itself spends on a frame, pass by pass, from WebGPU timestamp queries: not capped by the
// display, not mixed up with the browser's own work. Also the draw calls a frame makes.
//   node scripts/gputime.mjs [--cam hero,above] [--frames 240] [--size 1920x1080] [--built] [--root ../other-checkout]
//                            [--eval "js run in the page first"] [--query k=v] [--capped]
//
// The timer sits under three.js, on the WebGPU calls themselves, so any build of the reef is timed the same way:
// --root measures another checkout instead (origin/main in a second worktree, say) for a before-and-after.
// It times every pass from its true start to its true end. (three's own timer, renderer.resolveTimestampsAsync,
// loses everything drawn before the water's refraction copies the frame: three ends the pass for the copy and
// begins it again with the same timestamp writes, so the second start overwrites the first.)
// Frames run back to back, not at the display's rate (--capped for that), so the GPU never idles and lowers its
// clocks between frames, which would make light frames look slower than they are.
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i < 0 ? fallback : argv[i + 1] ?? true; };
if (!argv.includes('--capped')) process.env.REEF_UNCAPPED ??= '1';
const { launch, assertGpu, bye } = await import('./gpu.mjs');
const { serve } = await import('./serve.mjs');

const [width, height] = String(opt('size', '1920x1080')).split('x').map(Number);
const cams = String(opt('cam', 'hero')).split(',');
const frames = Number(opt('frames', 240));
const root = opt('root', null);

/** Runs in the page before anything else: times every pass and counts every draw, per animation frame. */
function gpuTimer() {
  // per animation frame: GPU ms, draw calls, ms per pass, and how many of its stamps have yet to come back
  const T = (window.__gpuTimer = { frame: 0, times: new Map(), draws: new Map(), passes: new Map(), open: new Map() });
  const tick = () => { T.frame++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const SIZE = 4096;
  let device = null, querySet = null, next = 0;
  const encoders = new WeakMap(), buffers = new WeakMap();

  const requestDevice = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function (desc = {}) {
    const features = new Set(desc.requiredFeatures ?? []);
    if (this.features.has('timestamp-query')) features.add('timestamp-query');
    const d = await requestDevice.call(this, { ...desc, requiredFeatures: [...features] });
    if (d.features.has('timestamp-query')) { device = d; querySet = d.createQuerySet({ type: 'timestamp', count: SIZE }); }
    return d;
  };
  const createCommandEncoder = GPUDevice.prototype.createCommandEncoder;
  GPUDevice.prototype.createCommandEncoder = function (desc) {
    const e = createCommandEncoder.call(this, desc);
    if (this === device) encoders.set(e, { passes: [], seen: new Map() });
    return e;
  };
  for (const [method, kind] of [['beginRenderPass', 'render'], ['beginComputePass', 'compute']]) {
    const begin = GPUCommandEncoder.prototype[method];
    GPUCommandEncoder.prototype[method] = function (desc = {}) {
      const info = encoders.get(this);
      if (!info) return begin.call(this, desc);
      let at = info.seen.get(desc), timestampWrites;
      if (at === undefined) {
        at = next;
        next = (next + 2) % SIZE;
        info.seen.set(desc, at);
        info.passes.push({ at, kind, label: `${kind} ${this.label || '?'}` });
        timestampWrites = { querySet, beginningOfPassWriteIndex: at, endOfPassWriteIndex: at + 1 };
      } else {
        // the same pass begun again on the same encoder (after a copy of the frame): keep its first start, take
        // its end from the last part
        timestampWrites = { querySet, endOfPassWriteIndex: at + 1 };
      }
      return begin.call(this, { ...desc, timestampWrites });
    };
  }
  const finish = GPUCommandEncoder.prototype.finish;
  GPUCommandEncoder.prototype.finish = function (desc) {
    const buffer = finish.call(this, desc);
    const info = encoders.get(this);
    if (info?.passes.length) buffers.set(buffer, info.passes);
    return buffer;
  };
  for (const method of ['draw', 'drawIndexed', 'drawIndirect', 'drawIndexedIndirect']) {
    const draw = GPURenderPassEncoder.prototype[method];
    GPURenderPassEncoder.prototype[method] = function (...a) {
      T.draws.set(T.frame, (T.draws.get(T.frame) ?? 0) + 1);
      return draw.apply(this, a);
    };
  }
  const submit = GPUQueue.prototype.submit;
  GPUQueue.prototype.submit = function (list) {
    const passes = [];
    for (const b of list) passes.push(...(buffers.get(b) ?? []));
    if (!passes.length || this !== device?.queue) return submit.call(this, list);
    // each pass's two stamps are resolved into their own 256-byte slot (the alignment resolveQuerySet wants)
    const size = passes.length * 256;
    const resolved = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const e = createCommandEncoder.call(device);
    passes.forEach((p, i) => e.resolveQuerySet(querySet, p.at, 2, resolved, i * 256));
    e.copyBufferToBuffer(resolved, 0, read, 0, size);
    const frame = T.frame;
    T.open.set(frame, (T.open.get(frame) ?? 0) + 1);
    const done = () => { const k = T.open.get(frame) - 1; if (k > 0) T.open.set(frame, k); else T.open.delete(frame); };
    submit.call(this, [...list, finish.call(e)]);
    read.mapAsync(GPUMapMode.READ).then(() => {
      const stamps = new BigUint64Array(read.getMappedRange());
      const f = T.times.get(frame) ?? { render: 0, compute: 0 };
      const per = T.passes.get(frame) ?? new Map();
      passes.forEach((p, i) => {
        const ms = Number(stamps[i * 32 + 1] - stamps[i * 32]) / 1e6;
        if (!(ms >= 0 && ms < 1000)) return;
        f[p.kind] += ms;
        per.set(p.label, (per.get(p.label) ?? 0) + ms);
      });
      T.times.set(frame, f);
      T.passes.set(frame, per);
      read.unmap();
      read.destroy();
      resolved.destroy();
      done();
    }, done);
  };
}

const { url } = await serve({ built: argv.includes('--built'), ...(root ? { root: path.resolve(root) } : {}) });
const { page } = await launch({ width, height, timeout: 600000 });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.addInitScript(gpuTimer);
const query = new URLSearchParams('hud=0');
argv.forEach((a, i) => { if (a === '--query') { const [k, v = '1'] = argv[i + 1].split('='); query.set(k, v); } });
await page.goto(`${url}?${query}`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
const code = opt('eval', null);
if (code) await page.evaluate(code);
console.log(`[gpu time] ${root ? path.resolve(root) : 'this checkout'}${argv.includes('--built') ? ' (built)' : ''}, ${width}x${height}, ${frames} frames a view${argv.includes('--capped') ? ', capped to the display' : ''}`);

const results = [];
for (const cam of cams) {
  await page.evaluate((c) => { window.__worldTaste.setCamera(c); window.__reef.swimmer.release(); }, cam);
  await page.waitForTimeout(1500);
  const r = await page.evaluate(async (count) => {
    const T = window.__gpuTimer;
    const raf = () => new Promise((f) => requestAnimationFrame(f));
    await raf();
    const first = T.frame;
    while (T.frame < first + count) await raf();
    const last = T.frame;
    // the stamps come back some frames later
    const until = performance.now() + 5000;
    while ([...T.open.keys()].some((f) => f < last) && performance.now() < until) await raf();
    const ms = [], draws = [], per = new Map();
    for (let f = first; f < last; f++) {
      const t = T.times.get(f), d = T.draws.get(f);
      if (!t || !d) continue;
      ms.push(t.render + t.compute);
      draws.push(d);
      for (const [k, v] of T.passes.get(f)) per.set(k, (per.get(k) ?? 0) + v);
    }
    const n = ms.length;
    const sorted = [...ms].sort((a, b) => a - b);
    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    return {
      n, mean: mean(ms), median: sorted[n >> 1], p90: sorted[Math.floor(n * 0.9)], draws: mean(draws),
      per: [...per].map(([k, v]) => [k, v / n]).sort((a, b) => b[1] - a[1]),
    };
  }, frames);
  results.push([cam, r]);
  console.log(`${cam.padEnd(8)} ${r.mean.toFixed(2)} ms a frame on the GPU (median ${r.median.toFixed(2)}, 90th percentile ${r.p90.toFixed(2)}), ${r.draws.toFixed(0)} draw calls, ${r.n} frames`);
  if (argv.includes('--passes')) for (const [k, v] of r.per.slice(0, 14)) console.log(`   ${v.toFixed(3).padStart(7)} ms  ${k}`);
}
await bye(0);
