// The only things drawn over the reef. On a desktop: a hint that goes away once you swim, a sound switch, the
// chart and boat buttons and a line saying what the keys do right now. On a touch screen only what the moment
// needs: a stick wherever the left thumb lands, up and down while swimming, jump on land, one button for the
// boat beside it, and one corner button for the chart, which also holds "call the boat" and the sound.
// With ?hud=0 none of it is made.
import { IS_TOUCH, SEED } from '../core/config.js';
import { ISLANDS, WORLD_RADIUS, DEEPS } from '../world/archipelago.js';
import { FEATURES } from '../world/features.js';
import { coastline, beachWidth } from '../world/isle-shape.js';
import { HOME } from '../world/layout.js';

const SPEAKER = '<path d="M4 9v6h4l5 4V5L8 9H4z"/>';
const ON = `<svg viewBox="0 0 24 24" aria-hidden="true">${SPEAKER}<path class="s" d="M16 8.5a5 5 0 0 1 0 7M18.6 6a8.5 8.5 0 0 1 0 12"/></svg>`;
const OFF = `<svg viewBox="0 0 24 24" aria-hidden="true">${SPEAKER}<path class="s" d="M16.5 9.5l5 5M21.5 9.5l-5 5"/></svg>`;
const CHEVRON = (up) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="${up ? 'M5 15l7-7 7 7' : 'M5 9l7 7 7-7'}"/></svg>`;
const JUMP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="M4 17.5C5 5.5 19 5.5 20 17.5M16.6 15.2l3.4 2.3 1.4-3.8M2.5 21h5M16.5 21h5"/></svg>';
const EXIT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="M10 4.5H6.5a1.5 1.5 0 0 0-1.5 1.5v12a1.5 1.5 0 0 0 1.5 1.5H10M14.5 8l4 4-4 4M18.5 12H9.5"/></svg>';
const CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>';

const BOAT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="M3 15h18l-2.5 4.5h-13zM12 3v10M12 4.5l6 7.5h-6"/></svg>';
const CHART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"/></svg>';

/** The chart: every island of this visit's archipelago, where you are and where the boat is. */
// What there is to find (world/features.js), as the chart and the count see it: boulder fields are scenery.
const FINDS = FEATURES.filter((f) => f.kind !== 'boulders');
const MARK = { wreck: '#ffb38a', whalefall: '#f2ead8', vents: '#ff8a4a', pinnacle: '#9ff0d0', hole: '#7db8ff', arch: '#e6d9a8' };

function createChart(swimmer, boat, found) {
  const size = 300, scale = size / (WORLD_RADIUS * 2 + 80);
  const canvas = document.createElement('canvas');
  const ratio = Math.min(2, devicePixelRatio || 1);
  canvas.width = canvas.height = size * ratio;
  canvas.className = 'chart';
  const g = canvas.getContext('2d');
  const X = (x) => (x - HOME.x) * scale + size / 2, Y = (z) => (z - HOME.z) * scale + size / 2;
  // the islands never move: paint them once
  const land = document.createElement('canvas');
  land.width = land.height = size * ratio;
  const lg = land.getContext('2d');
  lg.scale(ratio, ratio);
  const outline = (isle, grow) => {
    lg.beginPath();
    for (let i = 0; i <= 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const d = Math.max(0, coastline(a, isle) + grow(a));
      lg[i ? 'lineTo' : 'moveTo'](X(isle.x + Math.cos(a) * d), Y(isle.z + Math.sin(a) * d));
    }
    lg.closePath();
  };
  // deep water, soft-edged: where the floor falls away (a trench is a line, the rest are round)
  for (const d of DEEPS) {
    const dark = Math.min(1, -d.depth / 300), w = Math.max(3, (d.w ?? d.r) * scale);
    lg.save();
    lg.filter = `blur(${Math.max(1.5, w * 0.35)}px)`;
    lg.strokeStyle = lg.fillStyle = `rgba(6, 28, 74, ${0.35 + 0.4 * dark})`;
    if (d.kind === 'trench') {
      lg.lineWidth = w * 2; lg.lineCap = 'round';
      lg.beginPath(); lg.moveTo(X(d.x0), Y(d.z0)); lg.lineTo(X(d.x1), Y(d.z1)); lg.stroke();
    } else { lg.beginPath(); lg.arc(X(d.x), Y(d.z), w, 0, 7); lg.fill(); }
    lg.restore();
  }
  for (const isle of ISLANDS) { outline(isle, () => (isle.flat ?? 30) + 16); lg.fillStyle = 'rgba(96, 226, 220, .5)'; lg.fill(); }
  for (const isle of ISLANDS) {
    outline(isle, () => 0); lg.fillStyle = '#f3ecd6'; lg.fill();
    outline(isle, (a) => -beachWidth(a, isle)); lg.fillStyle = isle.kind === 'jungle' ? '#2f6a2c' : '#4d8a38'; lg.fill();
  }
  lg.fillStyle = 'rgba(255, 150, 120, .9)';
  lg.beginPath(); lg.arc(X(HOME.x), Y(HOME.z), 3, 0, 7); lg.fill();
  return {
    canvas,
    draw() {
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, size, size);
      g.drawImage(land, 0, 0, size, size);
      // what you have found so far: a mark each, a cross for a wreck
      g.lineWidth = 1.4;
      for (const f of FINDS) {
        const fx = X(f.x), fy = Y(f.z);
        if (!found.has(f.id)) {
          // a wreck you have not seen is a rumour: a faint ring about where it went down, to give you somewhere to look
          if (f.kind !== 'wreck') continue;
          const ox = Math.sin(f.id * 12.9898) * 5, oy = Math.cos(f.id * 78.233) * 5;
          g.strokeStyle = 'rgba(255, 220, 190, .38)';
          g.setLineDash([2, 2]);
          g.beginPath(); g.arc(fx + ox, fy + oy, 8, 0, 7); g.stroke();
          g.setLineDash([]);
          continue;
        }
        g.strokeStyle = g.fillStyle = MARK[f.kind] ?? '#fff';
        g.beginPath();
        if (f.kind === 'wreck') { g.moveTo(fx - 3, fy - 3); g.lineTo(fx + 3, fy + 3); g.moveTo(fx + 3, fy - 3); g.lineTo(fx - 3, fy + 3); g.stroke(); }
        else { g.arc(fx, fy, 2.2, 0, 7); g.fill(); }
      }
      g.fillStyle = '#fff';
      g.strokeStyle = 'rgba(0, 40, 70, .8)';
      g.lineWidth = 1;
      // the boat: a small diamond
      const bx = X(boat.position.x), by = Y(boat.position.z);
      g.beginPath(); g.moveTo(bx, by - 4); g.lineTo(bx + 3, by); g.lineTo(bx, by + 4); g.lineTo(bx - 3, by); g.closePath(); g.fill(); g.stroke();
      // you: an arrow pointing the way you face
      g.save();
      g.translate(X(swimmer.position.x), Y(swimmer.position.z));
      g.rotate(-swimmer.yaw);
      g.fillStyle = '#ffd34a';
      g.beginPath(); g.moveTo(0, -7); g.lineTo(4.5, 5); g.lineTo(0, 2.5); g.lineTo(-4.5, 5); g.closePath(); g.fill(); g.stroke();
      g.restore();
    },
  };
}

const el = (tag, className, html = '') => {
  const e = document.createElement(tag);
  e.className = className;
  e.innerHTML = html;
  return e;
};

/**
 * A touch button that acts the moment a finger lands on it (no waiting for the lift, no slop to fall foul of),
 * and on Enter or Space from a keyboard. The finger is the button's from then on: it never reaches the reef
 * underneath, so it can neither swim nor turn the view.
 */
function tap(button, action) {
  button.type = 'button';
  button.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    e.preventDefault();
    action();
  });
  button.addEventListener('click', (e) => { if (e.detail === 0) action(); });
  button.addEventListener('contextmenu', (e) => e.preventDefault());
  return button;
}

/** What you are doing now, as far as the controls care. */
function modeOf(swimmer, boat) {
  if (swimmer.held) return 'start';
  if (boat.riding) return 'boat';
  const s = swimmer.state;
  return s === 'land' ? 'land' : s === 'under' ? 'under' : 'float';
}

/** The thumb controls. Everything is made once; a change of state only flips classes, and CSS does the fading. */
function createTouchControls({ root, swimmer, boat, audio, chartBox, showChart }) {
  const menu = tap(el('button', 'round menu', CHART), () => showChart(!chartBox.classList.contains('on')));
  menu.setAttribute('aria-label', 'Chart');
  root.append(menu);

  // inside the chart: the two things you do not need every moment
  const acts = el('div', 'acts');
  const call = tap(el('button', 'pill call', `${BOAT}<span>Call boat</span>`), () => {
    if (boat.riding) return;
    swimmer.release();
    boat.call();
    showChart(false);
  });
  const sound = tap(el('button', 'pill snd', ''), () => { audio.toggle(); label(); });
  const label = () => {
    sound.innerHTML = `${audio.muted ? OFF : ON}<span>${audio.muted ? 'Sound off' : 'Sound on'}</span>`;
    sound.setAttribute('aria-pressed', String(!audio.muted));
  };
  label();
  acts.append(call, sound);
  chartBox.append(acts);

  // the right thumb's buttons: up and down in the water, jump on land
  const pad = el('div', 'pad');
  const holds = [];
  const hold = (className, html, name, aria) => {
    const b = el('button', `round ctl ${className}`, html);
    b.type = 'button';
    b.setAttribute('aria-label', aria);
    const c = { b, name, pointers: new Set() };
    const sync = () => { swimmer.buttons[name] = holds.some((h) => h.name === name && h.pointers.size > 0); };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      // a finger is held by the button it lands on anyway; a mouse (?touch on a desktop) has to be asked, or a
      // release off the button would leave it pressed
      try { b.setPointerCapture(e.pointerId); } catch { /* already gone */ }
      c.pointers.add(e.pointerId);
      b.classList.add('held');
      swimmer.release();
      sync();
    });
    const lift = (e) => {
      if (!c.pointers.delete(e.pointerId)) return;
      b.classList.toggle('held', c.pointers.size > 0);
      sync();
    };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, lift);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    // a button that goes away mid-press lets go of what it held
    c.drop = () => { if (!c.pointers.size) return; c.pointers.clear(); b.classList.remove('held'); sync(); };
    holds.push(c);
    pad.append(b);
    return c;
  };
  const up = hold('up', CHEVRON(true), 'up', 'Swim up');
  const down = hold('down', CHEVRON(false), 'down', 'Swim down');
  const jump = hold('jump', JUMP, 'up', 'Jump');
  root.append(pad);

  // one button for the boat: "Board" beside it, "Get out" in it, where the thumb already is
  const actSlot = el('div', 'actslot');
  const actText = el('span', '', 'Board');
  const actIcon = el('i', '', BOAT);
  const act = tap(el('button', 'pill ctl act'), () => {
    if (!boat.riding && !boat.near) return;
    swimmer.release();
    boat.board();
    refreshSoon();
  });
  act.append(actIcon, actText);
  actSlot.append(act);
  root.append(actSlot);

  const stick = el('div', 'stick', '<i></i>');
  root.append(stick);
  swimmer.on((type, data) => {
    if (type !== 'stick') return;
    stick.classList.toggle('on', data.active);
    if (!data.active) return;
    stick.style.transform = `translate(${data.x0}px, ${data.y0}px)`;
    stick.firstChild.style.transform = `translate(${data.x}px, ${data.y}px)`;
    // pushed to the rim: faster (a run on land, the throttle open in the boat)
    const fast = Math.hypot(data.x, data.y) > 54;
    if (fast !== stick.classList.contains('fast')) stick.classList.toggle('fast', fast);
  });

  const shown = new Map();
  const show = (node, on) => {
    if (shown.get(node) === on) return;
    shown.set(node, on);
    node.classList.toggle('show', on);
    node.setAttribute('aria-hidden', String(!on));
    node.tabIndex = on ? 0 : -1;
  };
  const flag = (node, name, on) => { if (node.classList.contains(name) !== on) node.classList.toggle(name, on); };
  let refreshSoon = () => {};
  let wasRiding = null, wasCharting = null;
  return {
    set refreshSoon(fn) { refreshSoon = fn; },
    update(mode, near, charting) {
      const playing = !charting && mode !== 'start';
      show(up.b, playing && mode === 'under');
      show(down.b, playing && (mode === 'under' || mode === 'float'));
      show(jump.b, playing && mode === 'land');
      show(act, playing && (mode === 'boat' || near));
      for (const h of holds) if (!shown.get(h.b)) h.drop();
      // chest deep you can only wade, not jump
      flag(jump.b, 'dim', mode === 'land' && swimmer.wading >= 0.6);
      flag(call, 'dim', mode === 'boat');
      const riding = mode === 'boat';
      if (riding !== wasRiding) {
        wasRiding = riding;
        actSlot.classList.toggle('riding', riding);
        actText.textContent = riding ? 'Get out' : 'Board';
        actIcon.innerHTML = riding ? EXIT : BOAT;
        act.setAttribute('aria-label', riding ? 'Get out of the boat' : 'Climb into the boat');
      }
      if (charting !== wasCharting) {
        wasCharting = charting;
        menu.innerHTML = charting ? CLOSE : CHART;
        menu.classList.toggle('held', charting);
        menu.setAttribute('aria-label', charting ? 'Close the chart' : 'Chart');
        menu.setAttribute('aria-expanded', String(charting));
      }
    },
    sound: label,
  };
}

export function createHud({ swimmer, audio, boat, deep = null }) {
  const root = el('div', `hud${IS_TOUCH ? ' touch' : ''}`);

  const hint = el('div', 'hint', IS_TOUCH
    ? '<b>Tap to dive in</b><span>left thumb swims · right thumb looks</span>'
    : '<b>Click to dive in</b><span>WASD swim · mouse look · Space up · C down · Shift faster · swim to any beach and walk ashore · N chart · B calls the boat · L torch · T time of day</span>');
  root.append(hint);

  // a line that says what you can do right now: the boat, mostly
  const prompt = el('div', 'prompt');
  prompt.setAttribute('role', 'status');
  root.append(prompt);

  // what has been found this visit: coming within sight of a thing marks it on the chart
  const found = new Set();
  const chart = createChart(swimmer, boat, found);
  const seed = el('div', 'seed', `archipelago ${SEED}`);
  const seedText = () => { seed.textContent = `archipelago ${SEED} · found ${found.size} of ${FINDS.length}`; };
  seedText();
  const chartBox = el('div', 'chartbox');
  chartBox.append(chart.canvas, seed);
  root.append(chartBox);
  let chartOn = false;
  let refresh = () => {};
  const showChart = (on) => { chartOn = on; chartBox.classList.toggle('on', on); if (on) chart.draw(); refresh(); };
  addEventListener('keydown', (e) => { if (e.code === 'KeyN' && !e.repeat) showChart(!chartOn); });

  let touch = null;
  let label = () => {};
  if (IS_TOUCH) {
    touch = createTouchControls({ root, swimmer, boat, audio, chartBox, showChart });
    label = touch.sound;
  } else {
    const sound = el('button', 'round sound', audio.muted ? OFF : ON);
    sound.type = 'button';
    label = () => {
      sound.innerHTML = audio.muted ? OFF : ON;
      sound.setAttribute('aria-label', audio.muted ? 'Turn sound on' : 'Turn sound off');
      sound.title = `${audio.muted ? 'Sound off' : 'Sound on'} (M)`;
    };
    label();
    sound.addEventListener('click', (e) => { e.stopPropagation(); audio.toggle(); label(); sound.blur(); });
    root.append(sound);

    const tools = el('div', 'tools');
    const chartButton = el('button', 'round', CHART);
    chartButton.type = 'button';
    chartButton.title = 'Chart (N)';
    chartButton.setAttribute('aria-label', 'Show the chart');
    chartButton.addEventListener('click', (e) => { e.stopPropagation(); showChart(!chartOn); chartButton.blur(); });
    const boatButton = el('button', 'round', BOAT);
    boatButton.type = 'button';
    boatButton.title = 'Boat: climb in or out beside it (F), call it from anywhere (B)';
    boatButton.setAttribute('aria-label', 'Boat');
    boatButton.addEventListener('click', (e) => {
      e.stopPropagation();
      swimmer.release();
      if (boat.riding || boat.near) boat.board(); else boat.call();
      boatButton.blur();
    });
    tools.append(chartButton, boatButton);
    root.append(tools);
  }
  addEventListener('keydown', (e) => { if (e.code === 'KeyM' && !e.repeat) { audio.toggle(); label(); } });

  // the depth, once it starts to matter (fx/deep.js): a small figure top left, ink fading in below 20 m
  const gauge = el('div', 'gauge');
  gauge.setAttribute('aria-hidden', 'true');
  Object.assign(gauge.style, {
    position: 'absolute', left: 'calc(16px + env(safe-area-inset-left))', top: 'calc(16px + env(safe-area-inset-top))', padding: '4px 11px',
    borderRadius: '12px', background: 'rgba(2, 14, 30, .42)', fontSize: '15px', fontVariantNumeric: 'tabular-nums', letterSpacing: '.03em',
    opacity: '0', transition: 'opacity .8s', pointerEvents: 'none',
  });
  root.append(gauge);
  let shown = -1, gaugeOn = false;
  // what the deep has to say: how to work the torch (once), and where you woke up
  let deepSay = '', deepUntil = 0, toldTorch = false;
  deep?.on?.((type, data) => {
    const now = performance.now();
    if (type === 'torch' && data?.on && !data.manual && !toldTorch && !IS_TOUCH) { toldTorch = true; deepSay = 'your torch came on · L switches it'; deepUntil = now + 5000; }
    if (type === 'wake') { deepSay = 'you came to at the surface'; deepUntil = now + 6000; }
    refresh();
  });
  const depthTick = () => {
    // finding things: near enough to see it (in three dimensions: floating 200 m over a wreck is not finding it)
    const p = swimmer.position;
    for (const f of FINDS) {
      if (found.has(f.id)) continue;
      const dx = f.x - p.x, dz = f.z - p.z, reach = f.r + 16;
      if (dx * dx + dz * dz > reach * reach || Math.abs(f.y - p.y) > Math.max(18, f.r * 0.6)) continue;
      found.add(f.id);
      seedText();
      deepSay = `found ${f.name} · ${found.size} of ${FINDS.length}`; deepUntil = performance.now() + 5000;
      refresh();
    }
    const d = deep?.state?.depth ?? 0;
    const on = d > 20;
    if (on !== gaugeOn) { gaugeOn = on; gauge.style.opacity = on ? '0.85' : '0'; }
    const m = Math.round(d);
    if (on && m !== shown) { shown = m; gauge.textContent = `${m} m`; }
  };
  setInterval(depthTick, 250);

  let said = '';
  const say = (text) => { if (text === said) return; said = text; if (text) prompt.textContent = text; prompt.classList.toggle('on', !!text); };
  // how long the prompt about the boat stays up, in ms since the page opened
  let comingUntil = 0, farUntil = 0;
  boat.on((type) => {
    if (type === 'called') { comingUntil = performance.now() + 6000; farUntil = 0; }
    if (type === 'far') { farUntil = performance.now() + 3000; comingUntil = 0; }
    refresh();
  });

  // Polled five times a second (the boat drifts in and out of reach on its own) and on every action. Nothing
  // here reads layout, and the DOM is only written when something changed.
  refresh = () => {
    const mode = modeOf(swimmer, boat);
    const near = mode !== 'start' && mode !== 'boat' && boat.near;
    if (chartOn) chart.draw();
    touch?.update(mode, near, chartOn);
    const now = performance.now();
    if (mode === 'start') return say('');
    if (deepUntil > now) return say(deepSay);
    // for a few seconds after a call, and only while it really is still coming
    const coming = comingUntil > now && boat.coming;
    if (IS_TOUCH) {
      // the buttons say the rest
      return say(coming && !near && mode !== 'boat' ? 'the boat is on its way' : '');
    }
    if (mode === 'boat') say('W S throttle · A D tiller · Shift faster · F to get out');
    else if (near) say('F to climb aboard');
    else if (coming) say('the boat is on its way');
    else if (farUntil > now) say('the boat is too far: B calls it over');
    else say('');
  };
  if (touch) touch.refreshSoon = () => requestAnimationFrame(refresh);
  setInterval(refresh, 200);
  refresh();

  let started = false;
  swimmer.on((type) => {
    if (type === 'start' && !started) {
      started = true;
      // on a phone the card would sit under the thumbs: it goes as soon as you are in
      setTimeout(() => hint.classList.add('gone'), IS_TOUCH ? 0 : 5500);
      if (IS_TOUCH) fullscreenOnLift();
      requestAnimationFrame(refresh);
    } else if (type === 'teleport' || type === 'ashore' || type === 'surface' || type === 'dive') refresh();
  });

  document.body.append(root);
}

/**
 * Full screen on a real touch screen, if the browser allows it. It has to be asked for on the lift of the finger:
 * a touch only counts as a user gesture then. Phones that refuse (an iPhone does) just stay as they are.
 */
function fullscreenOnLift() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  const go = () => {
    removeEventListener('pointerup', go, true);
    const page = document.documentElement;
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    try {
      const asked = page.requestFullscreen ? page.requestFullscreen({ navigationUI: 'hide' }) : page.webkitRequestFullscreen?.();
      asked?.catch?.(() => {});
    } catch { /* not allowed here */ }
  };
  addEventListener('pointerup', go, true);
}
