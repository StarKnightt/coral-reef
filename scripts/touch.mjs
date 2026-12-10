// Playing on a phone, checked by measurement: an emulated phone (touch screen, mobile viewport, notch and home
// bar insets) on the real GPU, driven by real multi-touch events through the DevTools protocol. Each state is
// set up, the controls it should show are checked, they are measured against each other and the safe area,
// and a still of it goes to .world-check/touch. Landscape first, then the phone is turned upright mid-play.
//   node scripts/touch.mjs [--headed]
// An emulator is not a phone: real phone GPUs, Safari, the notch itself and how a thumb feels are not tested.
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve, ROOT } from './serve.mjs';

const argv = process.argv.slice(2);
const out = path.resolve(ROOT, '.world-check/touch');
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (f.endsWith('.png')) fs.rmSync(path.join(out, f));

const LANDSCAPE = { name: 'landscape', width: 844, height: 390, insets: { top: 0, bottom: 21, left: 47, right: 47 } };
const PORTRAIT = { name: 'portrait', width: 390, height: 844, insets: { top: 47, bottom: 34, left: 0, right: 0 } };

const t0 = Date.now();
const { url } = await serve();
// autoplay: false, so sound has to wait for a real gesture as it does on a phone
const { page, context } = await launch({ width: LANDSCAPE.width, height: LANDSCAPE.height, dpr: 3, mobile: true, autoplay: false, headed: argv.includes('--headed'), timeout: 240000 });
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console ${m.text()}`); });
const cdp = await context.newCDPSession(page);

let failed = 0, n = 0, phone = LANDSCAPE;
const check = (name, ok, detail = '') => { n++; if (!ok) failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${phone.name}: ${name}  ${detail}`); };

// ---------- fingers ----------
// The protocol wants every finger on the glass with each touchStart and touchMove; a touchEnd lists only the
// fingers that lift (a finger left out of a touchMove is not lifted).
const fingers = new Map();
const point = (id, p) => ({ id, x: p.x, y: p.y, radiusX: 9, radiusY: 9, force: 1 });
const send = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...fingers].map(([id, p]) => point(id, p)) });
const down = async (id, x, y) => { fingers.set(id, { x, y }); await send('touchStart'); };
const move = async (id, x, y, steps = 4) => {
  const from = { ...fingers.get(id) };
  for (let i = 1; i <= steps; i++) {
    fingers.set(id, { x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps });
    await send('touchMove');
  }
};
const up = async (id) => {
  const p = fingers.get(id);
  fingers.delete(id);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [point(id, p)] });
};
const tapAt = async (p) => { await down(9, p.x, p.y); await up(9); };

// ---------- the page ----------
const run = (seconds) => page.evaluate((frames) => { for (let i = 0; i < frames; i++) window.__reef.advance(1 / 60); }, Math.max(1, Math.round(seconds * 60)));
const me = () => page.evaluate(() => {
  const s = window.__reef.swimmer, b = window.__reef.boat;
  return {
    state: s.state, held: s.held, x: s.position.x, y: s.position.y, z: s.position.z, yaw: s.yaw, pitch: s.pitch,
    speed: Math.hypot(s.velocity.x, s.velocity.z), vy: s.velocity.y, grounded: s.grounded, wading: s.wading,
    input: { ...s.input }, buttons: { ...s.buttons }, riding: b.riding, near: b.near,
    boat: { x: b.position.x, z: b.position.z, heading: b.heading, speed: b.speed },
  };
});
const CONTROLS = { menu: '.menu', up: '.pad .up', down: '.pad .down', jump: '.pad .jump', act: '.act', prompt: '.prompt', hint: '.hint', chart: '.chartbox' };
/** Which controls are on screen, once their fades have finished. */
const visible = () => page.evaluate((controls) => {
  const on = [];
  for (const [name, sel] of Object.entries(controls)) {
    const e = document.querySelector(sel);
    if (!e) continue;
    const s = getComputedStyle(e);
    if (s.visibility === 'visible' && Number(s.opacity) > 0.05 && s.display !== 'none') on.push(name);
  }
  return on;
}, CONTROLS);
/** Wait until exactly these play controls show (the menu is always there and not listed). */
const expectControls = async (want, label) => {
  const target = [...want].sort().join(',');
  let got = '';
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(100);
    got = (await visible()).filter((c) => ['up', 'down', 'jump', 'act', 'chart'].includes(c)).sort().join(',');
    if (got === target) break;
  }
  await page.waitForTimeout(420); // let the slide finish before anything is measured
  check(label, got === target, `showing [${got}]`);
};
const centre = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
const shot = async (name) => {
  await page.evaluate(() => window.__reef.renderer.backend.device.queue.onSubmittedWorkDone());
  await page.evaluate(() => window.__reef.advance(1 / 60));
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(out, `${phone.name}-${name}.png`), scale: 'css' });
};

/**
 * Everything on screen measured against everything else: inside the safe area, no two overlapping, every
 * button a thumb's size, and nothing but the opened chart in the middle of the view.
 */
const layout = async (state) => {
  const L = await page.evaluate((controls) => {
    const items = [];
    for (const [name, sel] of Object.entries(controls)) {
      const e = document.querySelector(sel);
      if (!e) continue;
      const s = getComputedStyle(e);
      if (s.visibility !== 'visible' || Number(s.opacity) <= 0.05) continue;
      const r = e.getBoundingClientRect();
      items.push({ name, x0: r.left, y0: r.top, x1: r.right, y1: r.bottom, button: e.tagName === 'BUTTON' });
    }
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;left:env(safe-area-inset-left);right:env(safe-area-inset-right);top:env(safe-area-inset-top);bottom:env(safe-area-inset-bottom)';
    document.body.append(probe);
    const r = probe.getBoundingClientRect();
    probe.remove();
    return { items, safe: { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }, w: innerWidth, h: innerHeight };
  }, CONTROLS);
  const bad = [];
  const { items, safe, w, h } = L;
  const e = 0.5;
  for (const a of items) {
    if (a.x0 < safe.x0 - e || a.y0 < safe.y0 - e || a.x1 > safe.x1 + e || a.y1 > safe.y1 + e) bad.push(`${a.name} outside the safe area`);
    if (a.button && (a.x1 - a.x0 < 44 || a.y1 - a.y0 < 44)) bad.push(`${a.name} only ${Math.round(a.x1 - a.x0)}x${Math.round(a.y1 - a.y0)}`);
    // the middle third each way belongs to the view (the start card and the chart you opened excepted)
    if (!['chart', 'hint'].includes(a.name) && a.x0 < (w * 2) / 3 && a.x1 > w / 3 && a.y0 < (h * 2) / 3 && a.y1 > h / 3) bad.push(`${a.name} in the middle`);
  }
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > e && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > e) bad.push(`${a.name} overlaps ${b.name}`);
    }
  }
  check(`${state}: layout clean`, bad.length === 0, bad.length ? bad.join('; ') : `${items.map((i) => i.name).join(', ')} inside the safe area, apart, 44 px or more`);
};

const turn = async (to) => {
  phone = to;
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: to.insets });
  await page.setViewportSize({ width: to.width, height: to.height });
  await page.waitForTimeout(450);
  const r = await page.evaluate(() => {
    const R = window.__reef;
    return { w: innerWidth, h: innerHeight, cw: R.renderer.domElement.width, ch: R.renderer.domElement.height, pr: R.renderer.getPixelRatio(), aspect: R.camera.aspect };
  });
  check('turned: the picture follows', r.w === to.width && Math.abs(r.cw - r.w * r.pr) < 2 && Math.abs(r.ch - r.h * r.pr) < 2 && Math.abs(r.aspect - r.w / r.h) < 0.01,
    `${r.w}x${r.h} css, drawing ${r.cw}x${r.ch} at ${r.pr.toFixed(2)}x, aspect ${r.aspect.toFixed(2)}`);
};

// ---------- load ----------
await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: LANDSCAPE.insets });
await page.goto(`${url}?nostar`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
await page.waitForTimeout(1300); // the loading screen fades away
await page.evaluate(async () => {
  window.__reef.freeze();
  const A = await import('/src/world/archipelago.js');
  const S = await import('/src/world/isle-shape.js');
  const C = await import('/src/world/cameras.js');
  const T = (window.T = { A, S, C });
  /** The side of an island that faces the home reef. */
  T.facing = (isle) => Math.atan2(-14 - isle.z, -6 - isle.x);
  T.pose = (from, to) => { const s = window.__reef.swimmer; s.setPose(from, to); s.release(); };
  // every touchmove that reaches the window, and whether the page stopped the browser from scrolling with it
  T.moves = { seen: 0, prevented: 0 };
  addEventListener('touchmove', (e) => { T.moves.seen++; if (e.defaultPrevented) T.moves.prevented++; });
});

// ---------- the phone itself ----------
{
  const r = await page.evaluate(() => {
    const R = window.__reef;
    const css = (e, p) => getComputedStyle(e).getPropertyValue(p);
    const meta = document.querySelector('meta[name=viewport]').content;
    const buttons = [...document.querySelectorAll('.hud button')];
    return {
      coarse: matchMedia('(pointer: coarse)').matches, quality: R.quality, pr: R.renderer.getPixelRatio(),
      pixels: R.renderer.domElement.width * R.renderer.domElement.height,
      meta,
      page: ['touch-action', 'overscroll-behavior-y', 'user-select'].map((p) => `${p}:${css(document.body, p)}`).join(' '),
      canvas: css(R.renderer.domElement, 'touch-action'),
      buttons: buttons.filter((b) => css(b, 'touch-action') !== 'none').length,
      n: buttons.length,
    };
  });
  check('a touch screen gets a phone quality level', r.coarse && (r.quality === 'low' || r.quality === 'mid'), `quality ${r.quality}`);
  check('pixel ratio sensible for a phone GPU', r.pr >= 1 && r.pr <= 2 && r.pixels <= (r.quality === 'mid' ? 1600 * 900 : 1280 * 720) * 1.01, `${r.pr.toFixed(2)}x of a 3x screen, ${(r.pixels / 1e6).toFixed(2)} megapixels drawn`);
  check('the page refuses zoom, scroll, selection and pan', /user-scalable=no/.test(r.meta) && /touch-action:none/.test(r.page) && /overscroll-behavior-y:none/.test(r.page) && /user-select:none/.test(r.page) && r.canvas === 'none' && r.buttons === 0,
    `${r.page}; canvas ${r.canvas}; ${r.n - r.buttons} of ${r.n} buttons touch-action none`);
}

// ---------- the start card, both ways up ----------
{
  const before = await me();
  const v = await visible();
  check('before the first tap: the card and the chart button only', before.held && v.sort().join(',') === 'hint,menu', `showing [${v}]`);
  await layout('start');
  await shot('0-start');
  await turn(PORTRAIT);
  await layout('start');
  await shot('0-start');
  await turn(LANDSCAPE);
}

// ---------- start by tap ----------
{
  const before = await page.evaluate(() => window.__reef.audio.state);
  await tapAt({ x: LANDSCAPE.width * 0.7, y: LANDSCAPE.height * 0.4 });
  await page.waitForTimeout(600);
  const after = await me();
  const r = await page.evaluate(() => ({ audio: window.__reef.audio.state, hint: document.querySelector('.hint').classList.contains('gone'), full: !!document.fullscreenElement }));
  check('one tap starts', !after.held && r.hint, `held ${after.held}, card ${r.hint ? 'gone' : 'still up'}`);
  check('sound starts on that first touch', before === 'none' && r.audio === 'running', `audio ${before} → ${r.audio} (no autoplay allowance in this browser)`);
  console.log(`        full screen after the first tap: ${r.full ? 'yes' : 'no (refused or not offered; that is allowed)'}`);
}

/** One orientation's worth of play: swim, walk, jump, the boat, the chart. */
async function pass() {
  const W = phone.width, H = phone.height;
  const STICK = { x: Math.round(W * 0.18), y: Math.round(H * 0.72) };
  const LOOK = { x: Math.round(W * 0.68), y: Math.round(H * 0.42) };

  // ---------- swimming ----------
  await page.evaluate(() => { const h = T.C.CAMERAS.hero; T.pose(h.position, h.target); window.__reef.advance(1 / 60); });
  await expectControls(['up', 'down'], 'under water: up and down, nothing else');
  await layout('under water');
  await shot('1-under-water');

  // the stick
  let a = await me();
  await down(1, STICK.x, STICK.y);
  await move(1, STICK.x, STICK.y - 38);
  await run(1);
  let b = await me();
  const fwd = { x: -Math.sin(a.yaw), z: -Math.cos(a.yaw) };
  const went = (b.x - a.x) * fwd.x + (b.z - a.z) * fwd.z;
  check('the stick swims you forward', b.input.forward > 0.5 && !b.input.boost && went > 0.5,`stick ${b.input.forward.toFixed(2)}, ${went.toFixed(2)} m ahead in 1 s`);
  await move(1, STICK.x, STICK.y - 75);
  await run(0.8);
  b = await me();
  const fast = await page.evaluate(() => document.querySelector('.stick').classList.contains('fast'));
  check('the stick pushed to its rim is faster, and shows it', b.input.boost && fast, `boost ${b.input.boost}, rim lit ${fast}`);
  await move(1, STICK.x, STICK.y - 38);

  // and the look, at the same time
  a = await me();
  await down(2, LOOK.x, LOOK.y);
  await move(2, LOOK.x - 90, LOOK.y + 20, 6);
  await run(0.5);
  b = await me();
  const turned = a.yaw - b.yaw, tilted = a.pitch - b.pitch;
  check('a drag on the right turns the view', Math.abs(turned) > 0.3 && Math.abs(tilted) > 0.04, `turned ${(-turned * 57.3).toFixed(0)}°, tilted ${(-tilted * 57.3).toFixed(0)}°`);
  check('stick and look work together', b.input.forward > 0.5 && Math.hypot(b.x - a.x, b.z - a.z) > 0.3, `still swimming (${b.input.forward.toFixed(2)}) while turning`);
  await shot('2-stick-and-look');

  // a third finger on the up button while both are held, then dragged off across the view
  const upAt = await centre('.pad .up');
  a = await me();
  await down(3, upAt.x, upAt.y);
  await run(0.6);
  b = await me();
  check('up, pressed while stick and look are held', b.buttons.up && b.input.rise === 1 && b.y > a.y + 0.15 && b.input.forward > 0.5, `rose ${(b.y - a.y).toFixed(2)} m, still swimming`);
  a = await me();
  await move(3, upAt.x - W * 0.5, upAt.y - H * 0.3, 8);
  await run(0.3);
  b = await me();
  check('a touch that starts on a button never turns the view', Math.abs(b.yaw - a.yaw) < 0.002 && Math.abs(b.pitch - a.pitch) < 0.002 && b.buttons.up,
    `view moved ${((b.yaw - a.yaw) * 57.3).toFixed(2)}° while that finger crossed the screen`);
  await up(3);
  await run(0.1);
  b = await me();
  check('lifting that finger lets go of up, and only up', !b.buttons.up && b.input.rise === 0 && b.input.forward > 0.5, `rise ${b.input.rise}, stick ${b.input.forward.toFixed(2)}`);
  const downAt = await centre('.pad .down');
  a = await me();
  await down(3, downAt.x, downAt.y);
  await run(0.6);
  b = await me();
  await up(3);
  check('down goes down', b.input.rise === -1 && b.vy < a.vy - 1, `vertical speed ${a.vy.toFixed(2)} → ${b.vy.toFixed(2)} m/s`);
  await up(2);
  await up(1);
  await run(0.1);
  b = await me();
  check('fingers lifted, nothing left pressed', b.input.forward === 0 && b.input.strafe === 0 && b.input.rise === 0 && !(await page.evaluate(() => document.querySelector('.stick').classList.contains('on'))), '');

  // ---------- afloat, then ashore on the stick ----------
  await page.evaluate(() => {
    const isle = T.A.ISLANDS[0], a = T.facing(isle), d = T.S.coastline(a, isle) + 18;
    T.pose([isle.x + Math.cos(a) * d, 0.4, isle.z + Math.sin(a) * d], [isle.x, 0.4, isle.z]);
    window.__reef.boat.place(isle.x + Math.cos(a) * 400, isle.z + Math.sin(a) * 400);
    for (let i = 0; i < 40; i++) window.__reef.advance(1 / 60);
  });
  await expectControls(['down'], 'afloat: only down (to dive)');
  await layout('afloat');
  await shot('3-afloat');
  await down(1, STICK.x, STICK.y);
  await move(1, STICK.x, STICK.y - 75);
  let t = 0;
  for (; t < 30 && (await me()).state !== 'land'; t += 1) await run(1);
  // on up the beach to dry sand, running: the stick is still at its rim
  for (let i = 0; i < 12 && !((b = await me()).wading === 0 && b.grounded); i++) await run(0.5);
  await run(0.4);
  const running = (await me()).speed;
  await move(1, STICK.x, STICK.y - 30);
  await run(0.8);
  const walking = (await me()).speed;
  await up(1);
  await run(0.5);
  b = await me();
  check('the stick walks you up the beach', b.state === 'land' && b.wading === 0, `ashore after ${t} s, on dry ground`);
  check('stick at the rim runs, part way walks', running > 5.5 && walking < 4, `${running.toFixed(1)} m/s at the rim, ${walking.toFixed(1)} m/s part way`);
  await expectControls(['jump'], 'on land: jump instead of up and down');
  await layout('on land');
  await shot('4-on-land');

  const jumpAt = await centre('.pad .jump');
  a = await me();
  await down(3, jumpAt.x, jumpAt.y);
  await run(0.15);
  await up(3);
  let top = a.y;
  for (let i = 0; i < 8; i++) { await run(0.15); top = Math.max(top, (await me()).y); }
  b = await me();
  check('the jump button jumps', top - a.y > 0.4 && b.grounded && Math.abs(b.yaw - a.yaw) < 0.002, `rose ${(top - a.y).toFixed(2)} m and came down`);

  // ---------- the boat ----------
  await page.evaluate(() => {
    const isle = T.A.ISLANDS[0], a = T.facing(isle) + 0.5, d = T.S.coastline(a, isle) + 110;
    const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
    // bow out to sea, so the stick has open water ahead of it
    window.__reef.boat.place(x + Math.cos(a) * 6, z + Math.sin(a) * 6, -a);
    T.pose([x, 0.4, z], [x + Math.cos(a) * 6, 0.9, z + Math.sin(a) * 6]);
    T.out = a;
    for (let i = 0; i < 40; i++) window.__reef.advance(1 / 60);
  });
  await expectControls(['down', 'act'], 'beside the boat: a board button appears');
  const label = () => page.evaluate(() => document.querySelector('.act').textContent.trim());
  check('it says what it does', (await label()) === 'Board', `"${await label()}"`);
  await layout('beside the boat');
  await shot('5-beside-the-boat');
  await tapAt(await centre('.act'));
  await run(0.3);
  b = await me();
  check('the board button boards', b.riding && b.state === 'boat', `riding ${b.riding}`);
  await expectControls(['act'], 'in the boat: only get out');
  check('it now says get out', (await label()) === 'Get out', `"${await label()}"`);
  await layout('in the boat');
  await shot('6-in-the-boat');

  a = await me();
  await down(1, STICK.x, STICK.y);
  await move(1, STICK.x, STICK.y - 75);
  await run(3);
  b = await me();
  check('the stick opens the throttle', b.boat.speed > 6 && Math.hypot(b.boat.x - a.boat.x, b.boat.z - a.boat.z) > 10, `${b.boat.speed.toFixed(1)} m/s, ${Math.hypot(b.boat.x - a.boat.x, b.boat.z - a.boat.z).toFixed(0)} m in 3 s`);
  a = b;
  await move(1, STICK.x + 50, STICK.y - 50);
  await run(1.5);
  b = await me();
  await up(1);
  const swung = Math.atan2(Math.sin(b.boat.heading - a.boat.heading), Math.cos(b.boat.heading - a.boat.heading));
  check('and pushed sideways, works the tiller', swung < -0.3, `the bow swung ${(-swung * 57.3).toFixed(0)}° to starboard`);
  await shot('7-under-way');
  await run(2);

  await tapAt(await centre('.act'));
  await run(0.4);
  b = await me();
  check('get out puts you over the side', !b.riding && (b.state === 'float' || b.state === 'under'), `state ${b.state}`);
  await expectControls(['down', 'act'], 'over the side: board again, and dive');
  await layout('over the side');

  // ---------- the chart, and calling the boat ----------
  // the boat sent 80 m further out to sea from wherever you are now
  await page.evaluate(() => {
    const s = window.__reef.swimmer.position;
    window.__reef.boat.place(s.x + Math.cos(T.out) * 80, s.z + Math.sin(T.out) * 80);
    window.__reef.advance(1 / 60);
  });
  await expectControls(['down'], 'the boat out of reach: no board button');
  await tapAt(await centre('.menu'));
  await expectControls(['chart'], 'the chart opens, the thumb buttons step aside');
  await layout('chart open');
  await shot('8-chart');
  // a finger on the chart is the chart's: the view stays put
  a = await me();
  const mapAt = await centre('.chart');
  await down(4, mapAt.x, mapAt.y);
  await move(4, mapAt.x - 80, mapAt.y + 40, 6);
  await up(4);
  await run(0.3);
  b = await me();
  check('a drag on the chart does not turn the view', Math.abs(b.yaw - a.yaw) < 0.002 && Math.abs(b.pitch - a.pitch) < 0.002, '');
  // the sound switch lives in there too
  const muted0 = await page.evaluate(() => window.__reef.audio.muted);
  await tapAt(await centre('.snd'));
  const muted1 = await page.evaluate(() => window.__reef.audio.muted);
  await tapAt(await centre('.snd'));
  const muted2 = await page.evaluate(() => window.__reef.audio.muted);
  check('the sound switch in the chart', muted0 === false && muted1 === true && muted2 === false, `${muted0} → ${muted1} → ${muted2}`);
  a = await me();
  await tapAt(await centre('.call'));
  await expectControls(['down'], 'call boat closes the chart');
  const said = await page.evaluate(() => { const p = document.querySelector('.prompt'); return p.classList.contains('on') ? p.textContent : ''; });
  check('and says the boat is coming', said === 'the boat is on its way', `"${said}"`);
  await layout('boat called');
  await shot('9-boat-called');
  await run(8);
  b = await me();
  const d0 = Math.hypot(a.boat.x - a.x, a.boat.z - a.z), d1 = Math.hypot(b.boat.x - b.x, b.boat.z - b.z);
  check('the called boat comes', d1 < d0 - 25, `${d0.toFixed(0)} m away → ${d1.toFixed(0)} m in 8 s`);
  // it stops a few strokes off; the note goes with it
  let waited = 8;
  for (; waited < 25 && (await page.evaluate(() => window.__reef.boat.coming)); waited++) await run(1);
  await page.waitForTimeout(300);
  b = await me();
  const stale = await page.evaluate(() => document.querySelector('.prompt').classList.contains('on'));
  check('and the note goes once it is here', !stale && b.near, `${stale ? 'still saying it is on its way' : 'gone'} after ${waited} s, ${b.near ? 'boat alongside' : 'boat not alongside'}`);
  await tapAt(await centre('.menu'));
  await expectControls(['chart'], 'the chart button opens it again');
  await tapAt(await centre('.menu'));
  await expectControls(['down'].concat((await me()).near ? ['act'] : []), 'and closes it');
}

await pass();
await turn(PORTRAIT);
await pass();

// ---------- the page stays put under any touch ----------
{
  const W = phone.width, H = phone.height;
  const still = () => page.evaluate(() => ({ scale: visualViewport.scale, x: scrollX, y: scrollY, top: document.scrollingElement.scrollTop, vx: visualViewport.offsetLeft, vy: visualViewport.offsetTop }));
  const moves0 = await page.evaluate(() => ({ ...T.moves }));
  // two fingers spreading, over the view and over a button
  for (const [x, y] of [[W / 2, H / 2], [W - 60, H - 80]]) {
    await down(5, x - 20, y);
    await down(6, x + 20, y);
    for (let i = 1; i <= 10; i++) {
      fingers.set(5, { x: x - 20 - i * 14, y: y - i * 6 });
      fingers.set(6, { x: x + 20 + i * 14, y: y + i * 6 });
      await send('touchMove');
    }
    await up(6);
    await up(5);
  }
  // a pull down from the top edge, a swipe up from the bottom, a quick double tap
  await down(5, W / 2, 4);
  await move(5, W / 2, H * 0.8, 12);
  await up(5);
  await down(5, W * 0.4, H - 8);
  await move(5, W * 0.4, H * 0.2, 12);
  await up(5);
  await tapAt({ x: W / 2, y: H / 2 });
  await tapAt({ x: W / 2, y: H / 2 });
  await page.waitForTimeout(500);
  const s = await still();
  const moves = await page.evaluate((m0) => ({ seen: T.moves.seen - m0.seen, prevented: T.moves.prevented - m0.prevented }), moves0);
  check('pinch, pull-down, swipe and double tap leave the page still', s.scale === 1 && s.x === 0 && s.y === 0 && s.top === 0 && s.vx === 0 && s.vy === 0,
    `zoom ${s.scale}, scrolled ${s.x},${s.y}`);
  check('every touchmove is kept from the browser', moves.seen > 20 && moves.prevented === moves.seen, `${moves.prevented} of ${moves.seen} prevented`);
}

for (const p of problems) console.log('PROBLEM', p);
console.log(`stills in ${path.relative(ROOT, out)}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.log(`${n - failed} of ${n} touch checks pass`);
await bye(failed || problems.length ? 1 : 0);
