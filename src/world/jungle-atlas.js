// One texture for every tree and plant of the jungle: leaves, twigs, fronds and flowers painted on a canvas
// as cut-outs, the bark photograph (CC0, Poly Haven "Bark Brown 02"), and painted palm and fern trunks. Ported
// from the owner's Isla Tormenta (veg/atlas.js) and grown with the fronds and leaves this archipelago has that
// Isla's has not (fan palms, papaya, casuarina, pandanus, hibiscus). Regions are rects in a 2048 design space;
// smaller atlases paint the same design scaled. Runs in a worker (OffscreenCanvas) as well as on the page.

/** Small fast seeded generator (the same as Isla's, so the leaves come out the same). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ATLAS = 2048;
export const REG = {
  palm:      {x: 0, y: 0, w: 512, h: 1024},
  fern:      {x: 512, y: 0, w: 256, h: 1024},
  banana:    {x: 768, y: 0, w: 384, h: 1024},
  vine:      {x: 1152, y: 0, w: 128, h: 1024},
  sprayA1:   {x: 1280, y: 0, w: 256, h: 512},     // leafy twigs for tree crowns (A broad-leaved, B narrow)
  sprayA2:   {x: 1536, y: 0, w: 256, h: 512},
  bushS1:    {x: 1280, y: 512, w: 256, h: 512},   // leafy twigs for bushes
  bushS2:    {x: 1536, y: 512, w: 256, h: 512},
  heart:     {x: 1792, y: 0, w: 256, h: 256},
  leafA:     {x: 1792, y: 256, w: 128, h: 256},   // single leaves for seedlings: broad and glossy, long and narrow
  leafB:     {x: 1920, y: 256, w: 128, h: 256},
  bract:     {x: 1792, y: 512, w: 128, h: 256},   // a heliconia bract
  herb:      {x: 1920, y: 512, w: 128, h: 256},   // flowering meadow herbs, among the grass
  bladeA:    {x: 0, y: 1024, w: 128, h: 512},     // bunches of grass blades: fine, broad, seeding, sedge
  bladeB:    {x: 128, y: 1024, w: 128, h: 512},
  bladeC:    {x: 256, y: 1024, w: 128, h: 512},
  bladeD:    {x: 384, y: 1024, w: 128, h: 512},
  tallA:     {x: 0, y: 1536, w: 128, h: 512},     // tall grass, with seed plumes
  tallB:     {x: 128, y: 1536, w: 128, h: 512},
  fernG:     {x: 256, y: 1536, w: 128, h: 512},   // ground fern fronds: sword fern, and a broader one with red young tips
  fernH:     {x: 384, y: 1536, w: 128, h: 512},
  palmTrunk: {x: 512, y: 1024, w: 256, h: 1024},
  fernTrunk: {x: 768, y: 1024, w: 128, h: 1024},
  bark:      {x: 896, y: 1024, w: 384, h: 1024},
  fan:       {x: 1280, y: 1024, w: 256, h: 256},  // a fan palm's leaf, a papaya's, casuarina twigs, a pandanus strap, a flower
  palmate:   {x: 1536, y: 1024, w: 256, h: 256},
  needles:   {x: 1280, y: 1280, w: 256, h: 256},
  strap:     {x: 1536, y: 1280, w: 64, h: 256},
  flower:    {x: 1600, y: 1280, w: 128, h: 128},
  sprayB1:   {x: 1280, y: 1536, w: 256, h: 512},
  sprayB2:   {x: 1536, y: 1536, w: 256, h: 512},
  deadFrond: {x: 1792, y: 1024, w: 256, h: 1024},
  blank:     {x: 1800, y: 776, w: 48, h: 48},     // plain white: leaves made of real geometry take their colour from it
};

/** The mean colour (linear) of what is painted in a region, for real leaflets that stand in for painted ones. */
export const MEANS = {};

/** Atlas UV for a point (u,v in 0..1) inside a region; v=0 is the region's top edge. The 6 px inset keeps
 *  bilinear filtering on the smaller mip levels from reaching into the neighbouring region (an opaque
 *  bark or rock neighbour used to show as thin lines along the edges of far-off leaf cards). */
export const INSET = 6;
export function uvIn(r, u, v) {
  const ix = INSET, iy = INSET;
  return [(r.x + ix + u * (r.w - 2 * ix)) / ATLAS, (r.y + iy + v * (r.h - 2 * iy)) / ATLAS];
}

const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;

function leafPath(ctx, len, wid, tip = 0.5) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(len * 0.22, -wid, len * (0.55 + tip * 0.2), -wid * 0.9, len, 0);
  ctx.bezierCurveTo(len * (0.55 + tip * 0.2), wid * 0.9, len * 0.22, wid, 0, 0);
  ctx.closePath();
}

function leaf(ctx, x, y, ang, len, wid, fill, rib, tip) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  leafPath(ctx, len, wid, tip);
  ctx.fillStyle = fill;
  ctx.fill();
  if (rib) {
    ctx.strokeStyle = rib;
    ctx.lineWidth = Math.max(0.8, wid * 0.14);
    ctx.beginPath(); ctx.moveTo(len * 0.04, 0); ctx.lineTo(len * 0.92, 0); ctx.stroke();
  }
  ctx.restore();
}

function taperLine(ctx, x0, y0, x1, y1, w0, w1, color) {
  const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
  ctx.beginPath();
  ctx.moveTo(x0 + nx * w0 / 2, y0 + ny * w0 / 2);
  ctx.lineTo(x1 + nx * w1 / 2, y1 + ny * w1 / 2);
  ctx.lineTo(x1 - nx * w1 / 2, y1 - ny * w1 / 2);
  ctx.lineTo(x0 - nx * w0 / 2, y0 - ny * w0 / 2);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

// ---------------------------------------------------------------- painters
function paintPalm(ctx, r, rnd, dry) {
  const cx = r.x + r.w / 2, base = r.y + r.h - 6, tip = r.y + 8, H = base - tip;
  for (let t = 0.03; t < 0.985; t += 0.0105) {
    const py = base - t * H;
    const env = Math.sin(Math.min(1, t / 0.14) * Math.PI / 2) * (1 - 0.82 * Math.pow(t, 1.7));
    for (const side of [-1, 1]) {
      if (rnd() < (dry ? 0.12 : 0.05)) continue; // torn / missing leaflets
      const L = r.w * 0.48 * env * (0.82 + 0.18 * rnd());
      const ang = (dry ? 18 + 10 * rnd() : 38 + 14 * t + 8 * rnd()) * Math.PI / 180;
      const a = Math.atan2(-Math.cos(ang), side * Math.sin(ang));
      const w = (dry ? 5 : 7.5) * (0.6 + 0.6 * env) * (0.85 + 0.3 * rnd());
      const fill = dry ? hsl(30 + rnd() * 12, 32 + rnd() * 15, 30 + rnd() * 18)
        : hsl(76 + rnd() * 22, 42 + rnd() * 20, 23 + rnd() * 13 + t * 6);
      leaf(ctx, cx + side * 2, py, a, L, w, fill, dry ? null : hsl(70, 30, 52, 0.55), 0.8);
      // brown tips on older leaflets
      if (!dry && rnd() < 0.18) {
        ctx.save(); ctx.translate(cx, py); ctx.rotate(a);
        ctx.globalCompositeOperation = 'source-atop';
        ctx.fillStyle = hsl(32, 40, 35, 0.8); ctx.fillRect(L * 0.82, -w, L * 0.2, w * 2);
        ctx.restore();
      }
    }
  }
  taperLine(ctx, cx, base, cx, tip, 13, 2, dry ? hsl(32, 30, 38) : hsl(62, 32, 40));
  taperLine(ctx, cx - 2, base, cx - 1, tip, 3, 0.5, dry ? hsl(35, 30, 50, 0.6) : hsl(65, 35, 62, 0.6));
}

function paintFern(ctx, r, rnd) {
  const cx = r.x + r.w / 2, base = r.y + r.h - 6, tip = r.y + 6, H = base - tip;
  let side = 1;
  for (let t = 0.035; t < 0.985; t += 0.021) {
    side = -side;
    const py = base - t * H;
    const env = Math.sin(Math.PI * Math.pow(t, 0.72)) * (t < 0.08 ? t / 0.08 : 1);
    const L = r.w * 0.47 * env;
    const ang = (62 + 10 * rnd() - 20 * t) * Math.PI / 180;
    const dx = side * Math.sin(ang), dy = -Math.cos(ang);
    const n = Math.max(3, Math.floor(L / 6.5));
    const col = hsl(90 + rnd() * 18, 48 + rnd() * 15, 29 + rnd() * 12 + 8 * t);
    // pinna axis
    ctx.strokeStyle = hsl(80, 35, 30); ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(cx, py); ctx.lineTo(cx + dx * L, py + dy * L); ctx.stroke();
    for (let k = 0; k < n; k++) {
      const s = (k + 0.5) / n, ps = 1 - s * 0.72;
      const px = cx + dx * L * s, pyy = py + dy * L * s;
      const sz = 7.5 * ps * (0.6 + 0.4 * env);
      const pa = Math.atan2(dy, dx);
      leaf(ctx, px, pyy, pa - 1.0 * side * -1 - 0.0, sz * 1.6, sz * 0.55, col, null, 0.4);
      leaf(ctx, px, pyy, pa + 1.0 * side * -1, sz * 1.6, sz * 0.55, col, null, 0.4);
    }
  }
  taperLine(ctx, cx, base, cx, tip, 6, 1.2, hsl(70, 30, 30));
}

function paintBanana(ctx, r, rnd) {
  const cx = r.x + r.w / 2, bot = r.y + r.h - 4, top = r.y + 6, W = r.w * 0.46, H = bot - top;
  const outline = () => {
    ctx.beginPath();
    ctx.moveTo(cx, bot);
    ctx.bezierCurveTo(cx - W * 0.4, bot - H * 0.05, cx - W, bot - H * 0.14, cx - W, bot - H * 0.3);
    ctx.lineTo(cx - W * 0.98, top + H * 0.16);
    ctx.bezierCurveTo(cx - W * 0.9, top + H * 0.03, cx - W * 0.3, top, cx, top);
    ctx.bezierCurveTo(cx + W * 0.3, top, cx + W * 0.9, top + H * 0.03, cx + W * 0.98, top + H * 0.16);
    ctx.lineTo(cx + W, bot - H * 0.3);
    ctx.bezierCurveTo(cx + W, bot - H * 0.14, cx + W * 0.4, bot - H * 0.05, cx, bot);
    ctx.closePath();
  };
  ctx.save();
  outline();
  ctx.clip();
  const g = ctx.createLinearGradient(0, bot, 0, top);
  g.addColorStop(0, hsl(80, 46, 33)); g.addColorStop(0.5, hsl(86, 50, 36)); g.addColorStop(1, hsl(90, 48, 32));
  ctx.fillStyle = g; ctx.fillRect(r.x, r.y, r.w, r.h);
  // paler toward the midrib, deeper toward the margins
  for (const s of [-1, 1]) {
    const gx = ctx.createLinearGradient(cx, 0, cx + s * W, 0);
    gx.addColorStop(0, hsl(70, 45, 52, 0.28)); gx.addColorStop(0.25, hsl(80, 45, 45, 0.08)); gx.addColorStop(0.8, hsl(95, 50, 18, 0)); gx.addColorStop(1, hsl(95, 50, 16, 0.22));
    ctx.fillStyle = gx; ctx.fillRect(s > 0 ? cx : cx - W - 4, r.y, W + 4, r.h);
  }
  // soft mottling, as on a real leaf
  for (let k = 0; k < 90; k++) {
    ctx.fillStyle = rnd() < 0.5 ? hsl(78 + rnd() * 16, 50, 44, 0.07) : hsl(100, 45, 16, 0.08);
    ctx.beginPath(); ctx.ellipse(cx + (rnd() - 0.5) * 2 * W, top + rnd() * H, 6 + rnd() * 22, 10 + rnd() * 40, 0.4, 0, 6.283); ctx.fill();
  }
  // the lateral veins: fine, close and parallel, running out from the midrib and on toward the tip
  for (let y = bot; y > top - W * 0.5; y -= 3) {
    const k = Math.round((bot - y) / 3);
    ctx.strokeStyle = k % 4 === 0 ? hsl(72, 40, 58, 0.34) : k % 2 ? hsl(95, 45, 14, 0.2) : hsl(80, 40, 50, 0.14);
    ctx.lineWidth = k % 4 === 0 ? 1.3 : 1;
    ctx.beginPath(); ctx.moveTo(cx - 4, y); ctx.quadraticCurveTo(cx - W * 0.5, y - W * 0.1, cx - W - 2, y - W * 0.5);
    ctx.moveTo(cx + 4, y); ctx.quadraticCurveTo(cx + W * 0.5, y - W * 0.1, cx + W + 2, y - W * 0.5); ctx.stroke();
  }
  // the odd nick in the margin (the big tears are cut in the geometry, jungle-geo.js frond)
  ctx.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 6; k++) {
    const y = top + H * (0.2 + 0.7 * rnd()), s = rnd() < 0.5 ? -1 : 1, d = W * (0.05 + 0.08 * rnd());
    ctx.beginPath();
    ctx.moveTo(cx + s * (W - d), y - (W - d) * 0.5);
    ctx.lineTo(cx + s * (W + 6), y - (W + 6) * 0.5 - 1.5);
    ctx.lineTo(cx + s * (W + 6), y - (W + 6) * 0.5 + 2.5 + rnd() * 3);
    ctx.closePath(); ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();
  ctx.save(); outline(); ctx.strokeStyle = hsl(50, 35, 34, 0.55); ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
  // the midrib: a broad pale channel with a crease down it
  taperLine(ctx, cx, bot, cx, top + 10, 16, 3, hsl(68, 38, 60));
  taperLine(ctx, cx + 1, bot, cx + 0.5, top + 14, 3, 0.6, hsl(70, 30, 40, 0.6));
}

function paintHeart(ctx, r, rnd, dark) {
  const cx = r.x + r.w / 2, top = r.y + 6, bot = r.y + r.h - 6, W = r.w * 0.46, H = bot - top;
  const jx = cx, jy = top + H * 0.66; // petiole junction
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, top);
  ctx.bezierCurveTo(cx + W * 0.55, top + H * 0.25, cx + W, top + H * 0.6, cx + W * 0.8, bot);
  ctx.bezierCurveTo(cx + W * 0.5, bot + 2, cx + W * 0.2, bot - H * 0.12, cx, bot - H * 0.2);
  ctx.bezierCurveTo(cx - W * 0.2, bot - H * 0.12, cx - W * 0.5, bot + 2, cx - W * 0.8, bot);
  ctx.bezierCurveTo(cx - W, top + H * 0.6, cx - W * 0.55, top + H * 0.25, cx, top);
  ctx.closePath();
  const g = ctx.createRadialGradient(jx, jy, 4, jx, jy, H * 0.8);
  g.addColorStop(0, hsl(dark ? 120 : 100, 45, dark ? 26 : 34)); g.addColorStop(1, hsl(dark ? 130 : 108, 50, dark ? 16 : 22));
  ctx.fillStyle = g; ctx.fill();
  ctx.clip();
  ctx.strokeStyle = hsl(85, 45, 58, 0.55); ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(jx, jy); ctx.lineTo(cx, top + 4); ctx.stroke();
  ctx.lineWidth = 1.4;
  for (let k = 1; k <= 5; k++) for (const s of [-1, 1]) {
    const yy = jy - (jy - top) * k / 6;
    ctx.beginPath(); ctx.moveTo(cx, yy); ctx.quadraticCurveTo(cx + s * W * 0.4, yy - 6, cx + s * W * (0.9 - k * 0.1), yy + 10 - k * 6); ctx.stroke();
  }
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(jx, jy); ctx.lineTo(cx + s * W * 0.7, bot - 4); ctx.stroke(); }
  ctx.restore();
}

/** One leaf of a cluster: two-tone (the far half darker, as if folded on its midrib), a paler midrib,
 *  optionally a glossy highlight. */
function clusterLeaf(ctx, x, y, ang, len, wid, h, sat, light, o) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  leafPath(ctx, len, wid, o.tip);
  ctx.fillStyle = hsl(h, sat, light);
  ctx.fill();
  ctx.beginPath();                                           // far half, in shade
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(len * 0.22, wid, len * (0.55 + o.tip * 0.2), wid * 0.9, len, 0);
  ctx.closePath();
  ctx.fillStyle = hsl(h + 4, sat, Math.max(4, light - 7), 0.85);
  ctx.fill();
  ctx.strokeStyle = hsl(h - 12, sat * 0.7, light + 13, 0.5);
  ctx.lineWidth = Math.max(0.8, wid * 0.11);
  ctx.beginPath(); ctx.moveTo(len * 0.05, 0); ctx.lineTo(len * 0.9, 0); ctx.stroke();
  if (o.gloss && light > 18) {
    ctx.strokeStyle = 'rgba(255,255,235,0.16)'; ctx.lineWidth = Math.max(1, wid * 0.16);
    ctx.beginPath(); ctx.moveTo(len * 0.22, -wid * 0.42); ctx.quadraticCurveTo(len * 0.5, -wid * 0.66, len * 0.8, -wid * 0.22); ctx.stroke();
  }
  ctx.restore();
}

/**
 * A leafy twig for tree crowns, drawn for a card folded down its middle into a diamond (geometry.js
 * spray()): the twig runs from the bottom point (where it joins its branch) to the top point, with
 * alternate leaves angled up off it, two short side twigs and a leaf at the tip. Every leaf is sized
 * to stay inside the diamond, so none is sliced off by the card edge. Leaves are drawn bottom to top,
 * so higher ones overlap lower ones as on a real shoot. o: {len: [min, max], wid, h0, hv, s0, l0, tip}
 */
function paintSpray(ctx, r, rnd, o) {
  const cx = r.x + r.w / 2, yb = r.y + r.h - INSET, yt = r.y + INSET, ym = (yb + yt) / 2;
  const hw = (r.w - 2 * INSET) / 2, hh = (yb - yt) / 2;
  const inside = (x, y) => Math.abs(x - cx) / (hw * 0.93) + Math.abs(y - ym) / (hh * 0.95) <= 1;
  const leaves = [], twigs = [];
  // a twig: points along a gentle curve; leaves alternate along it
  function twig(x0, y0, ang, length, width, n, t0, sizeK) {
    const bend = (rnd() - 0.5) * 0.5, pts = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12, a = ang + bend * t;
      const p = k ? pts[k - 1] : {x: x0, y: y0};
      pts.push(k ? {x: p.x + Math.cos(a) * length / 12, y: p.y + Math.sin(a) * length / 12, a} : {x: x0, y: y0, a: ang});
    }
    twigs.push({pts, width});
    for (let k = 0; k < n; k++) {
      const t = t0 + (1 - t0) * (n > 1 ? k / (n - 1) : 1), p = pts[Math.min(12, Math.round(t * 12))];
      const side = k % 2 ? 1 : -1, last = k === n - 1;
      let a = p.a + (last ? (rnd() - 0.5) * 0.3 : side * (0.55 + rnd() * 0.45));
      let len = (o.len[0] + rnd() * (o.len[1] - o.len[0])) * sizeK * (last ? 0.9 : 1 - 0.25 * Math.abs(t - 0.55));
      // shrink (and then steepen) until the leaf's tip and widest point are inside the diamond
      for (let tries = 0; tries < 30; tries++) {
        const tx = p.x + Math.cos(a) * len, ty = p.y + Math.sin(a) * len;
        const mx = p.x + Math.cos(a) * len * 0.45, my = p.y + Math.sin(a) * len * 0.45, w = len * o.wid * 0.5;
        if (inside(tx, ty) && inside(mx - Math.sin(a) * w, my + Math.cos(a) * w) && inside(mx + Math.sin(a) * w, my - Math.cos(a) * w)) break;
        if (len > o.len[0] * 0.55) len *= 0.9; else a += (p.a - a) * 0.25;
      }
      leaves.push({x: p.x, y: p.y, a, len, t: (yb - p.y) / (yb - yt)});
    }
    return pts;
  }
  const main = twig(cx, yb - 2, -Math.PI / 2 + (rnd() - 0.5) * 0.12, (yb - yt) * 0.88, 7, 17, 0.08, 1);
  for (const [t, side] of [[0.2, 1], [0.36, -1], [0.55, 1], [0.7, -1]]) {
    const p = main[Math.round(t * 12)];
    twig(p.x, p.y, p.a + side * (0.55 + rnd() * 0.2), (yb - yt) * (0.34 - 0.12 * t), 3.5, 5, 0.25, 0.85);
  }
  ctx.save();
  ctx.lineCap = 'round';
  for (const {pts, width} of twigs) {
    for (let k = 0; k < 12; k++) {
      ctx.strokeStyle = hsl(28, 24, 20 + k); ctx.lineWidth = width * (1 - k / 14) + 1;
      ctx.beginPath(); ctx.moveTo(pts[k].x, pts[k].y); ctx.lineTo(pts[k + 1].x, pts[k + 1].y); ctx.stroke();
    }
  }
  leaves.sort((p, q) => q.y - p.y);
  for (const l of leaves) {
    const light = o.l0 + rnd() * 12 + l.t * 8;
    clusterLeaf(ctx, l.x, l.y, l.a, l.len, l.len * o.wid, o.h0 + rnd() * o.hv - l.t * 6, o.s0 + rnd() * 14, light, o);
  }
  ctx.restore();
}

// ---------------------------------------------------------------- ground plants

/** A grass strip's width at its foot, as a share of its width at the top (geometry.js bladeStrip cuts the
 *  strip to the same shape). */
export const BLADE_FOOT = 0.3;

/** Clip to the trapezoid a grass strip is cut to; returns its measures. */
function stripClip(ctx, r) {
  const X0 = r.x + INSET, X1 = r.x + r.w - INSET, Y0 = r.y + INSET, Y1 = r.y + r.h - INSET;
  const cx = (X0 + X1) / 2, hw = (X1 - X0) / 2, H = Y1 - Y0, f = BLADE_FOOT;
  ctx.beginPath(); ctx.moveTo(cx - hw * f, r.y + r.h); ctx.lineTo(cx - hw, Y0); ctx.lineTo(cx + hw, Y0); ctx.lineTo(cx + hw * f, r.y + r.h); ctx.closePath();
  ctx.clip();
  return {cx, hw, H, Y0, Y1, half: y => hw * (f + (1 - f) * Math.min(1, (Y1 - y) / H))};
}

/** A point on the quadratic p0 p1 p2 at t, and its unit normal. */
function quadAt(p0, p1, p2, t) {
  const u = 1 - t;
  const x = u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], y = u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1];
  const dx = 2 * u * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]), dy = 2 * u * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]);
  const l = Math.hypot(dx, dy) || 1;
  return [x, y, -dy / l, dx / l];
}

/**
 * One blade: a curve from its foot that tapers to a point (a bowed one rises past its tip and arches over),
 * dark at the foot, folded on its midrib (one half in shade, a pale crease), some dry or yellowing at the
 * tip. b: {footX, topX, topY, h, w, depth (0 behind .. 1 in front: lighter), bow, dry, yellow, hue, s}
 */
function blade(ctx, b, Y1, o) {
  const p0 = [b.footX, Y1 + 3];
  let p1, p2;
  if (b.bow) {
    const dir = Math.sign(b.topX - b.footX) || 1;
    p1 = [b.footX + (b.topX - b.footX) * 0.75, b.topY - b.h * 0.12];
    p2 = [b.topX + dir * b.h * 0.14, b.topY + b.h * 0.24];
  } else {
    p1 = [b.footX + (b.topX - b.footX) * b.curl, Y1 - b.h * 0.55];
    p2 = [b.topX, b.topY];
  }
  const N = 16, L = [], R = [], C = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, [x, y, nx, ny] = quadAt(p0, p1, p2, t);
    const w = b.w * 0.5 * Math.pow(Math.min(1, (1 - t) / 0.42), 0.85) * (1 - 0.2 * t);
    L.push([x + nx * w, y + ny * w]); R.push([x - nx * w, y - ny * w]); C.push([x, y]);
  }
  const shape = (A, B) => {
    ctx.beginPath(); ctx.moveTo(A[0][0], A[0][1]);
    for (const p of A) ctx.lineTo(p[0], p[1]);
    for (let i = B.length - 1; i >= 0; i--) ctx.lineTo(B[i][0], B[i][1]);
    ctx.closePath();
  };
  const lift = b.depth * 9, g = ctx.createLinearGradient(p0[0], p0[1], p2[0], Math.min(p2[1], p1[1]));
  if (b.dry) {
    g.addColorStop(0, hsl(36, 22, 16)); g.addColorStop(0.3, hsl(40, 26, 27 + lift)); g.addColorStop(1, hsl(45, 32, 42 + lift));
  } else {
    g.addColorStop(0, hsl(b.hue + 8, o.sat, 13 + lift * 0.4)); g.addColorStop(0.3, hsl(b.hue, o.sat, o.l0 - 4 + lift));
    g.addColorStop(0.78, hsl(b.hue - 4, o.sat + 4, o.l0 + 4 + lift));
    g.addColorStop(1, b.yellow ? hsl(46, 38, 44 + lift) : hsl(b.hue - 8, o.sat + 6, o.l0 + 9 + lift));
  }
  shape(L, R); ctx.fillStyle = g; ctx.fill();
  shape(b.s < 0 ? R : L, C); ctx.fillStyle = 'rgba(8,18,4,0.24)'; ctx.fill();            // the half in shade
  ctx.strokeStyle = b.dry ? hsl(46, 30, 52, 0.4) : hsl(b.hue - 12, o.sat, o.l0 + 22, 0.32);   // the crease
  ctx.lineWidth = Math.max(0.7, b.w * 0.13);
  ctx.beginPath(); ctx.moveTo(C[2][0], C[2][1]);
  for (let i = 3; i <= N - 3; i++) ctx.lineTo(C[i][0], C[i][1]);
  ctx.stroke();
}

/**
 * A bunch of grass blades for one strip of a tussock (geometry.js bladeStrip), fanning up and out from the
 * strip's foot inside the trapezoid it is cut to; the ones in the middle tallest, painted back to front.
 * o: {n, w: [min, max] px, hue: [min, max], sat, l0, dry, yellow, bow (shares of the blades), h0 (the
 * shortest, as a share of the height), seeds (stalks), plume (feathery heads, else spikelets)}
 */
function paintBlades(ctx, r, rnd, o) {
  // the low tier paints at half size: widen the blades a little, or the thinnest fail the alpha test
  const k = ctx.getTransform().a, wk = k < 1 ? 1 / Math.sqrt(k) : 1;
  ctx.save();
  const {cx, hw, H, Y0, Y1, half} = stripClip(ctx, r), f = BLADE_FOOT;
  const blades = [];
  for (let i = 0; i < o.n; i++) {
    // tips spread right across the fan (each strip is a whole bunch, not a spike); the middle ones tallest
    const s = rnd() * 2 - 1, h = H * (o.h0 + (1 - o.h0) * Math.pow(rnd(), 0.6)) * (1 - 0.3 * s * s), topY = Y1 - h;
    blades.push({s, h, topY, depth: rnd(), bow: rnd() < (o.bow || 0), footX: cx + s * hw * f * 0.8, topX: cx + s * half(topY) * (0.78 + 0.17 * rnd()),
      w: (o.w[0] + rnd() * (o.w[1] - o.w[0])) * wk, dry: rnd() < o.dry, yellow: rnd() < (o.yellow || 0), hue: o.hue[0] + rnd() * (o.hue[1] - o.hue[0]), curl: 0.1 + 0.35 * rnd()});
  }
  blades.sort((a, b) => a.depth - b.depth);
  const seedAt = Math.floor(blades.length * 0.6);                // seed stalks among the front blades
  blades.forEach((b, i) => {
    if (i === seedAt) for (let j = 0; j < (o.seeds || 0); j++) seedStalk(ctx, rnd, o, cx, hw, f, Y0, Y1, H, half, wk);
    blade(ctx, b, Y1, o);
  });
  ctx.restore();
}

function seedStalk(ctx, rnd, o, cx, hw, f, Y0, Y1, H, half, wk) {
  const s = (rnd() * 2 - 1) * 0.6, topY = Y0 + 6 + rnd() * H * 0.16, topX = cx + s * half(topY) * 0.55;
  const p0 = [cx + s * hw * f * 0.5, Y1 + 3], p2 = [topX, topY], p1 = [p0[0] + (topX - p0[0]) * 0.3, (Y1 + topY) / 2];
  ctx.strokeStyle = hsl(50, 22, 38); ctx.lineWidth = 1.7 * wk;
  ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.quadraticCurveTo(p1[0], p1[1], p2[0], p2[1]); ctx.stroke();
  if (o.plume) {                                       // a feathery panicle: fine branches out and up
    for (let j = 0; j < 30; j++) {
      const t = 0.7 + 0.3 * j / 30, [x, y, nx, ny] = quadAt(p0, p1, p2, t), side = j % 2 ? 1 : -1, len = (5 + 9 * rnd()) * (1.4 - t);
      ctx.strokeStyle = hsl(36 + rnd() * 14, 28, 56 + rnd() * 16, 0.9); ctx.lineWidth = 1.3 * wk;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + side * nx * len - 2, y + side * ny * len - len * 0.6); ctx.stroke();
    }
  } else {                                             // a spike of spikelets
    for (let j = 0; j < 10; j++) {
      const t = 0.76 + 0.24 * j / 10, [x, y, nx, ny] = quadAt(p0, p1, p2, t), side = j % 2 ? 1 : -1;
      ctx.fillStyle = hsl(34 + rnd() * 16, 28, 34 + rnd() * 16);
      ctx.beginPath(); ctx.ellipse(x + side * nx * 2, y + side * ny * 2, 2.2 * wk, 4.5, Math.atan2(ny, nx) + 1.57, 0, 6.283); ctx.fill();
    }
  }
}

/** Flowering meadow herbs for a grass strip: a few grasses, and stems with small paired leaves under yellow,
 *  white and lilac flower heads. */
function paintHerbs(ctx, r, rnd) {
  paintBlades(ctx, r, rnd, {n: 14, w: [3, 5], hue: [80, 102], sat: 34, l0: 26, dry: 0.1, yellow: 0.1, h0: 0.25});
  const k = ctx.getTransform().a, wk = k < 1 ? 1 / Math.sqrt(k) : 1;
  ctx.save();
  const {cx, hw, H, Y0, Y1, half} = stripClip(ctx, r);
  for (let j = 0; j < 3; j++) {
    const s = (j - 1) * 0.55 + (rnd() - 0.5) * 0.25, topY = Y0 + 12 + H * (0.05 + 0.3 * rnd()), topX = cx + s * half(topY) * 0.6;
    const p0 = [cx + s * hw * 0.15, Y1 + 3], p2 = [topX, topY], p1 = [(p0[0] + topX) / 2 + (rnd() - 0.5) * 10, (Y1 + topY) / 2];
    ctx.strokeStyle = hsl(96, 30, 26); ctx.lineWidth = 2 * wk;
    ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.quadraticCurveTo(p1[0], p1[1], p2[0], p2[1]); ctx.stroke();
    for (let q = 0; q < 3; q++) {                      // paired leaves up the stem
      const [x, y, nx] = quadAt(p0, p1, p2, 0.25 + q * 0.2), len = 15 - q * 3;
      for (const side of [-1, 1]) leaf(ctx, x, y, side > 0 ? -0.6 + nx * 0.3 : Math.PI + 0.6 + nx * 0.3, len, len * 0.38 * wk, hsl(100, 38, 24 + 6 * rnd()), null, 0.5);
    }
    ctx.save(); ctx.translate(topX, topY);
    if (j === 0) {                                     // buttercup: five round yellow petals
      ctx.fillStyle = hsl(50, 88, 56);
      for (let p = 0; p < 5; p++) { ctx.beginPath(); ctx.ellipse(Math.cos(p * 1.257) * 4.5, Math.sin(p * 1.257) * 3.5, 4.2, 3.4, p * 1.257, 0, 6.283); ctx.fill(); }
      ctx.fillStyle = hsl(40, 80, 40); ctx.beginPath(); ctx.arc(0, 0, 2.2, 0, 6.283); ctx.fill();
    } else if (j === 1) {                              // daisy: thin white petals round a yellow eye
      ctx.fillStyle = hsl(60, 20, 94);
      for (let p = 0; p < 11; p++) { const a = p * 0.571; ctx.beginPath(); ctx.ellipse(Math.cos(a) * 6, Math.sin(a) * 4.2, 5, 1.7 * wk, a, 0, 6.283); ctx.fill(); }
      ctx.fillStyle = hsl(46, 90, 52); ctx.beginPath(); ctx.arc(0, 0, 3, 0, 6.283); ctx.fill();
    } else {                                           // a lilac spike
      for (let p = 0; p < 9; p++) { ctx.fillStyle = hsl(282, 42, 58 + 8 * rnd()); ctx.beginPath(); ctx.ellipse((p % 2 ? 2.6 : -2.6), p * 3.4, 3.4, 2.8, 0, 0, 6.283); ctx.fill(); }
    }
    ctx.restore();
  }
  ctx.restore();
}

/**
 * A ground-fern frond, for a frond strip (geometry.js frond): the rachis up the middle and pinnae alternating
 * either side, longest a third of the way up and packed so they all but touch, so a fern reads as solid
 * fronds even far off (the old lacy ones thinned to nothing). Each pinna folded on its midrib (clusterLeaf).
 * o: {step (share of the height between pinnae), wid (pinna width / length), h0, hv, s0, l0, red (young tips)}
 */
function paintFrond(ctx, r, rnd, o) {
  const cx = r.x + r.w / 2, base = r.y + r.h - INSET, tip = r.y + INSET + 2, H = base - tip, W = r.w / 2 - INSET - 1;
  taperLine(ctx, cx, base + INSET, cx, tip, 5, 1, hsl(70, 28, 22));
  const pinnae = [];
  for (let t = 0.06; t < 0.985; t += o.step) for (const side of [-1, 1]) {
    const tt = Math.min(0.99, t + (side > 0 ? o.step * 0.5 : 0)), len = W * Math.sin(Math.PI * Math.pow(tt, 0.7)) * (0.9 + 0.1 * rnd());
    if (len < 4) continue;
    const up = 0.16 + 0.4 * tt;                        // pinnae point a little towards the tip, more so near it
    pinnae.push({x: cx + side * 1.5, y: base - tt * H, ang: side > 0 ? -up : Math.PI + up, len, tt});
  }
  for (const p of pinnae) {
    const red = o.red && p.tt > 0.72 ? (p.tt - 0.72) / 0.28 : 0;
    const h = (o.h0 + rnd() * o.hv) * (1 - red) + 18 * red;
    clusterLeaf(ctx, p.x, p.y, p.ang, p.len, p.len * o.wid, h, o.s0 + rnd() * 10, o.l0 + rnd() * 8 + p.tt * 7, {tip: 0.35});
  }
  taperLine(ctx, cx, base + INSET, cx, tip, 2.6, 0.7, hsl(72, 30, 30));
}

/** The outline of a leaf inside a spray() card's diamond: foot at the bottom, tip at the top. prof(u): its
 *  wanted half-width at height share u, kept inside the diamond. Returns the clip path's measures. */
function diamondLeaf(ctx, r, prof) {
  const cx = r.x + r.w / 2, yb = r.y + r.h - INSET, yt = r.y + INSET, H = yb - yt, hw = r.w / 2 - INSET;
  const w = u => Math.min(hw * (1 - Math.abs(u - 0.5) * 2) * 0.96, hw * prof(u));
  const N = 48;
  ctx.beginPath(); ctx.moveTo(cx, yb);
  for (let i = 1; i < N; i++) ctx.lineTo(cx - w(i / N), yb - i / N * H);
  ctx.lineTo(cx, yt);
  for (let i = N - 1; i > 0; i--) ctx.lineTo(cx + w(i / N), yb - i / N * H);
  ctx.closePath();
  return {cx, yb, yt, H, hw, w};
}

/**
 * A single leaf for a spray() card (seedlings): midrib, curving side veins, one half a shade darker, a
 * sheen. o: {wid (half-width where widest, share of the card's: up to ~0.6 keeps the outline a smooth curve
 * clear of the diamond's edges; the card is made wider to suit), p (widest where u^p = 0.5), h, s, l, band
 * (a pale band along the midrib)}
 */
function paintLeaf(ctx, r, rnd, o) {
  ctx.save();
  const {cx, yb, yt, H, w} = diamondLeaf(ctx, r, u => o.wid * Math.sin(Math.PI * Math.pow(u, o.p)));
  ctx.clip();
  const g = ctx.createLinearGradient(0, yb, 0, yt);
  g.addColorStop(0, hsl(o.h + 8, o.s, o.l - 7)); g.addColorStop(0.4, hsl(o.h, o.s, o.l)); g.addColorStop(1, hsl(o.h - 4, o.s + 4, o.l + 4));
  ctx.fillStyle = g; ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.fillStyle = 'rgba(0,14,0,0.2)'; ctx.fillRect(cx, r.y, r.w, r.h);           // the far half in shade
  if (o.band) {
    ctx.fillStyle = hsl(o.h - 22, o.s, o.l + 14, 0.5);
    ctx.beginPath(); ctx.moveTo(cx, yb);
    for (let i = 1; i <= 20; i++) ctx.lineTo(cx - w(i / 20) * o.band, yb - i / 20 * H);
    for (let i = 20; i >= 0; i--) ctx.lineTo(cx + w(i / 20) * o.band, yb - i / 20 * H);
    ctx.fill();
  }
  ctx.strokeStyle = hsl(o.h - 12, o.s * 0.6, o.l + 14, 0.32); ctx.lineWidth = 1.4;  // side veins
  for (let u = 0.1; u < 0.9; u += 0.075) for (const side of [-1, 1]) {
    const y0 = yb - u * H, y1 = yb - (u + 0.13) * H, x1 = cx + side * w(Math.min(0.98, u + 0.13)) * 0.92;
    ctx.beginPath(); ctx.moveTo(cx, y0); ctx.quadraticCurveTo(cx + side * w(u) * 0.5, y0 - H * 0.02, x1, y1); ctx.stroke();
  }
  taperLine(ctx, cx, yb, cx, yt + H * 0.05, 3.5, 0.8, hsl(o.h - 16, o.s * 0.6, o.l + 18, 0.75));
  ctx.strokeStyle = 'rgba(255,255,235,0.14)'; ctx.lineWidth = 4;                  // sheen on the lit half
  ctx.beginPath(); ctx.moveTo(cx - w(0.25) * 0.5, yb - 0.25 * H); ctx.quadraticCurveTo(cx - w(0.5) * 0.7, yb - 0.5 * H, cx - w(0.75) * 0.4, yb - 0.78 * H); ctx.stroke();
  ctx.restore();
}

/** A heliconia bract, for a spray() card (geometry.js flower): a waxy scarlet boat, pointed, its upper edge
 *  yellow and its keel green at the foot, the tips of little yellow-green flowers peeping from it. */
function paintBract(ctx, r, rnd) {
  ctx.save();
  const {cx, yb, yt, H, w} = diamondLeaf(ctx, r, u => 0.62 * Math.sin(Math.PI * Math.pow(u, 0.75)));
  ctx.clip();
  const g = ctx.createLinearGradient(0, yb, 0, yt);
  g.addColorStop(0, hsl(95, 35, 30)); g.addColorStop(0.14, hsl(352, 70, 33)); g.addColorStop(0.55, hsl(0, 82, 44)); g.addColorStop(1, hsl(8, 88, 52));
  ctx.fillStyle = g; ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.fillStyle = 'rgba(50,0,0,0.25)'; ctx.fillRect(cx, r.y, r.w, r.h);
  ctx.strokeStyle = hsl(50, 92, 58); ctx.lineWidth = 9;                             // the yellow lip
  ctx.beginPath(); ctx.moveTo(cx, yb - H * 0.12);
  for (let i = 6; i <= 48; i++) ctx.lineTo(cx - w(i / 48), yb - i / 48 * H);
  ctx.stroke();
  for (let k = 0; k < 3; k++) {                                                      // flowers in its mouth
    const y = yb - H * (0.3 + 0.12 * k);
    ctx.fillStyle = hsl(68 + 10 * k, 60, 52);
    ctx.beginPath(); ctx.ellipse(cx - w(0.3 + 0.12 * k) * 0.75, y, 3.5, 11, -0.4, 0, 6.283); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255,240,230,0.2)'; ctx.lineWidth = 3;                      // a waxy sheen
  ctx.beginPath(); ctx.moveTo(cx - w(0.2) * 0.3, yb - 0.2 * H); ctx.lineTo(cx - w(0.7) * 0.2, yb - 0.75 * H); ctx.stroke();
  ctx.restore();
}

function paintVine(ctx, r, rnd) {
  // A woody liana with a thinner strand twisting round it, leafy all the way down: thick and dense
  // enough that from a distance it still reads as one hanging strand, not loose leaves in the air.
  // The strands repeat exactly over the region's height (it tiles down long vines without a seam).
  const cx = r.x + r.w / 2, y0 = r.y + INSET, span = r.h - 2 * INSET;
  const main = y => cx + Math.sin((y - y0) / span * Math.PI * 2 * 6) * 7;
  const twist = y => cx + Math.sin((y - y0) / span * Math.PI * 2 * 11 + 1.7) * 11;
  ctx.lineCap = 'round';
  for (const [fx, w, col] of [[main, 8, hsl(30, 24, 17)], [main, 3, hsl(38, 22, 32)], [twist, 4, hsl(50, 26, 22)]]) {
    ctx.strokeStyle = col; ctx.lineWidth = w;
    ctx.beginPath();
    for (let y = r.y; y <= r.y + r.h; y += 4) { const x = fx(y) - (w === 3 ? 1.5 : 0); y === r.y ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
    ctx.stroke();
  }
  let s = 1;
  for (let y = y0 + 8; y < r.y + r.h - INSET - 10; y += 13 + rnd() * 9) {
    s = -s;
    const x = main(y), len = 24 + rnd() * 22;
    leaf(ctx, x, y, Math.PI / 2 + s * (0.45 + rnd() * 0.75), len, len * 0.45, hsl(95 + rnd() * 25, 42, 20 + rnd() * 16), hsl(80, 30, 50, 0.4), 0.3);
  }
}

function paintPalmTrunk(ctx, r, rnd) {
  // grey-brown, finely fibrous, weathered paler; the old leaf scars are rings, but uneven ones: each a groove
  // of its own thickness, broken in places, with a raised lip over it and the bark between swelling a little;
  // cracks between them, lichen in crusts. (Tiles round the trunk.)
  const TAU = Math.PI * 2, wrapSin = (x, k, ph) => Math.sin(((x - r.x) / r.w) * TAU * k + ph);
  ctx.fillStyle = hsl(34, 10, 42); ctx.fillRect(r.x, r.y, r.w, r.h);
  for (let k = 0; k < 3200; k++) {
    ctx.fillStyle = hsl(28 + rnd() * 22, 8 + rnd() * 14, 26 + rnd() * 34, 0.3);
    ctx.fillRect(r.x + rnd() * r.w, r.y + rnd() * r.h, 1 + rnd() * 2, 6 + rnd() * 22);
  }
  // weathering: long paler and darker streaks down the trunk
  for (let k = 0; k < 14; k++) {
    const x = r.x + rnd() * r.w, w = 6 + rnd() * 26;
    const g = ctx.createLinearGradient(x - w, 0, x + w, 0);
    const c = rnd() < 0.5 ? [40, 8, 62] : [26, 14, 20];
    g.addColorStop(0, hsl(c[0], c[1], c[2], 0)); g.addColorStop(0.5, hsl(c[0], c[1], c[2], 0.16)); g.addColorStop(1, hsl(c[0], c[1], c[2], 0));
    ctx.fillStyle = g; ctx.fillRect(x - w, r.y, 2 * w, r.h);
  }
  let y = r.y + 8;
  while (y < r.y + r.h - 10) {
    const gap = 26 + rnd() * 30, ph = rnd() * TAU, ph2 = rnd() * TAU, tilt = (rnd() - 0.5) * 8;
    const ringY = (x) => y + wrapSin(x, 1, ph) * tilt + wrapSin(x, 3, ph2) * 2;
    // the bark between this scar and the next swells: lit above, shaded under the lip
    const g = ctx.createLinearGradient(0, y, 0, y + gap);
    g.addColorStop(0, hsl(30, 14, 22, 0.35)); g.addColorStop(0.25, hsl(36, 10, 50, 0.12)); g.addColorStop(0.8, hsl(36, 10, 56, 0.1)); g.addColorStop(1, hsl(30, 12, 30, 0.2));
    ctx.fillStyle = g; ctx.fillRect(r.x, y, r.w, gap);
    // the groove, its thickness changing round the trunk and broken here and there
    for (let x = r.x; x < r.x + r.w; x += 4) {
      const th = 1.6 + 2.4 * (0.5 + 0.5 * wrapSin(x, 2, ph + 1)) * (0.7 + 0.6 * rnd());
      if (rnd() < 0.06) continue;
      ctx.fillStyle = hsl(28, 18, 14, 0.85); ctx.fillRect(x, ringY(x) - th / 2, 4.5, th);
      ctx.fillStyle = hsl(38, 12, 64, 0.4); ctx.fillRect(x, ringY(x) - th / 2 - 2.5, 4.5, 1.6);
    }
    // cracks down from the scar
    for (let k = Math.floor(rnd() * 5); k > 0; k--) {
      const x = r.x + rnd() * r.w, L = 6 + rnd() * gap * 0.7;
      ctx.strokeStyle = hsl(28, 16, 16, 0.6); ctx.lineWidth = 1 + rnd();
      ctx.beginPath(); ctx.moveTo(x, ringY(x) + 2); ctx.lineTo(x + (rnd() - 0.5) * 3, ringY(x) + L); ctx.stroke();
    }
    y += gap;
  }
  // lichen: pale grey-green crusts and a few white spots
  for (let k = 0; k < 60; k++) {
    ctx.fillStyle = rnd() < 0.7 ? hsl(75, 14, 62, 0.22) : hsl(60, 8, 82, 0.3);
    ctx.beginPath(); ctx.ellipse(r.x + rnd() * r.w, r.y + rnd() * r.h, 3 + rnd() * 14, 2 + rnd() * 9, rnd(), 0, 6.283); ctx.fill();
  }
}

function paintFernTrunk(ctx, r, rnd) {
  // fibrous brown trunk covered in old frond bases (light rims, dark hollows) and a little moss
  ctx.fillStyle = hsl(26, 26, 24); ctx.fillRect(r.x, r.y, r.w, r.h);
  for (let k = 0; k < 2200; k++) {
    ctx.strokeStyle = hsl(22 + rnd() * 15, 28, 13 + rnd() * 26, 0.65); ctx.lineWidth = 1 + rnd();
    const x = r.x + rnd() * r.w, y = r.y + rnd() * r.h;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (rnd() - 0.5) * 4, y + 6 + rnd() * 14); ctx.stroke();
  }
  // frond bases as overlapping scales, jittered: a shadow under each, then the scale over it
  for (let y = r.y + 10; y < r.y + r.h; y += 30) for (let x = r.x + ((y / 30) % 2) * 32; x < r.x + r.w + 16; x += 64) {
    const sx = x + (rnd() - 0.5) * 14, sy = y + (rnd() - 0.5) * 10, k = 0.75 + rnd() * 0.5;
    ctx.fillStyle = hsl(24, 30, 10, 0.55); ctx.beginPath(); ctx.ellipse(sx, sy + 6 * k, 15 * k, 12 * k, 0, 0, 6.283); ctx.fill();
    ctx.fillStyle = hsl(28 + rnd() * 6, 22, 27 + rnd() * 9, 0.85); ctx.beginPath(); ctx.ellipse(sx, sy, 14 * k, 11 * k, (rnd() - 0.5) * 0.4, 0, 6.283); ctx.fill();
  }
  for (let k = 0; k < 30; k++) { ctx.fillStyle = hsl(85, 30, 30, 0.22); ctx.beginPath(); ctx.ellipse(r.x + rnd() * r.w, r.y + rnd() * r.h, 4 + rnd() * 10, 10 + rnd() * 30, 0, 0, 6.283); ctx.fill(); }
}

/**
 * A fan palm leaf, seen flat: pleated segments radiating from the hastula at the foot of the region, their
 * tips split and drooping, lighter and darker pleats alternating.
 */
function paintFan(ctx, r, rnd) {
  const cx = r.x + r.w / 2, cy = r.y + r.h - INSET - 4, R = r.h - 2 * INSET - 8;
  const n = 34;
  for (let k = 0; k < n; k++) {
    const t = k / (n - 1), a = -Math.PI / 2 + (t - 0.5) * Math.PI * 1.02;
    const len = R * (0.82 + 0.18 * Math.cos((t - 0.5) * 2.6)) * (0.92 + 0.08 * rnd());
    const light = k & 1 ? 30 : 23;
    leaf(ctx, cx, cy, a, len, 6.2 + 2 * rnd(), hsl(86 + rnd() * 16, 40 + rnd() * 12, light + rnd() * 6), hsl(70, 30, 48, 0.4), 0.85);
    if (rnd() < 0.35) leaf(ctx, cx + Math.cos(a) * len * 0.82, cy + Math.sin(a) * len * 0.82, a + 0.5, len * 0.16, 2.5, hsl(70, 30, 32), null, 0.5);
  }
  ctx.fillStyle = hsl(60, 25, 30);
  ctx.beginPath(); ctx.ellipse(cx, cy, 9, 6, 0, 0, 6.283); ctx.fill();
}

/** A deeply lobed leaf (papaya, breadfruit): seven lobes from the foot of the region, each with side lobes. */
function paintPalmate(ctx, r, rnd) {
  const cx = r.x + r.w / 2, cy = r.y + r.h - INSET - 6, R = r.h - 2 * INSET - 14;
  for (let k = 0; k < 7; k++) {
    const t = k / 6, a = -Math.PI / 2 + (t - 0.5) * Math.PI * 1.25;
    const len = R * (1 - 0.32 * Math.abs(t - 0.5) * 2) * (0.92 + 0.08 * rnd());
    const fill = hsl(98 + rnd() * 10, 46, 24 + rnd() * 6);
    leaf(ctx, cx, cy, a, len, len * 0.2, fill, hsl(80, 40, 55, 0.5), 0.5);
    for (const side of [-1, 1]) {
      const at = 0.45 + 0.15 * rnd();
      leaf(ctx, cx + Math.cos(a) * len * at, cy + Math.sin(a) * len * at, a + side * 0.75, len * 0.34, len * 0.1, fill, null, 0.5);
    }
  }
}

/** Casuarina: a spray of fine drooping jointed twigs, like a horsetail, from the foot of the region. */
function paintNeedles(ctx, r, rnd) {
  const cx = r.x + r.w / 2, base = r.y + r.h - INSET, H = r.h - 2 * INSET;
  ctx.lineCap = 'round';
  for (let k = 0; k < 70; k++) {
    const spread = (rnd() - 0.5) * 1.5, len = H * (0.55 + 0.45 * rnd());
    const x0 = cx + (rnd() - 0.5) * 10, y0 = base - rnd() * H * 0.15;
    const x1 = x0 + Math.sin(spread) * len * 0.75, y1 = y0 - Math.cos(spread) * len * 0.9;
    ctx.strokeStyle = hsl(88 + rnd() * 20, 25 + rnd() * 15, 17 + rnd() * 16, 0.95);
    ctx.lineWidth = 1.6 + rnd() * 1.4;
    ctx.beginPath(); ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(x0 + (x1 - x0) * 0.2, y0 + (y1 - y0) * 0.6, x1, y1);
    ctx.stroke();
  }
  taperLine(ctx, cx, base, cx, base - H * 0.6, 4, 1, hsl(30, 25, 28));
}

/** A pandanus leaf: a long stiff strap filling the region, keeled, its edges toothed, a little yellow at the tip. */
function paintStrap(ctx, r, rnd) {
  const cx = r.x + r.w / 2, yb = r.y + r.h - INSET, yt = r.y + INSET, H = yb - yt, hw = r.w / 2 - INSET;
  const g = ctx.createLinearGradient(0, yb, 0, yt);
  g.addColorStop(0, hsl(80, 30, 34)); g.addColorStop(0.25, hsl(96, 38, 28)); g.addColorStop(0.85, hsl(90, 36, 31)); g.addColorStop(1, hsl(60, 40, 40));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(cx - hw, yb);
  for (let i = 0; i <= 40; i++) { const u = i / 40; ctx.lineTo(cx - hw * (1 - u * u * 0.85) + (i & 1) * 1.5, yb - u * H); }
  for (let i = 40; i >= 0; i--) { const u = i / 40; ctx.lineTo(cx + hw * (1 - u * u * 0.85) - (i & 1) * 1.5, yb - u * H); }
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(0,10,0,0.22)'; ctx.fillRect(cx, r.y, hw + 2, r.h);
  taperLine(ctx, cx, yb, cx, yt + 4, 3, 0.6, hsl(70, 30, 48, 0.7));
}

/** A hibiscus flower, face on: five overlapping petals round a dark eye and a long stamen. */
function paintFlower(ctx, r, rnd) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, R = r.w / 2 - INSET - 2;
  for (let k = 0; k < 5; k++) {
    const a = k * 1.2566 + 0.3;
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(a);
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, R);
    g.addColorStop(0, hsl(350, 70, 22)); g.addColorStop(0.25, hsl(48, 92, 58)); g.addColorStop(1, hsl(52, 95, 68));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(R * 0.5, 0, R * 0.52, R * 0.36, 0, 0, 6.283); ctx.fill();
    ctx.restore();
  }
  taperLine(ctx, cx, cy, cx + R * 0.5, cy - R * 0.55, 3, 2, hsl(40, 80, 55));
}

/**
 * Paints the atlas at `size` (2048, 1024 or 512): bark is an ImageBitmap (or anything drawImage takes).
 * Returns the mip chain (see buildMips) as RGBA bytes, ready to move from a worker and upload as it is.
 */
export function paintAtlas(bark, size = 2048) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.scale(size / ATLAS, size / ATLAS);
  const rnd = mulberry32(4242);

  ctx.drawImage(bark, REG.bark.x, REG.bark.y, REG.bark.w, REG.bark.h / 2);
  ctx.drawImage(bark, REG.bark.x, REG.bark.y + REG.bark.h / 2, REG.bark.w, REG.bark.h / 2);
  paintPalmTrunk(ctx, REG.palmTrunk, rnd);
  paintFernTrunk(ctx, REG.fernTrunk, rnd);
  paintPalm(ctx, REG.palm, rnd, false);
  paintPalm(ctx, REG.deadFrond, rnd, true);
  paintFern(ctx, REG.fern, rnd);
  paintBanana(ctx, REG.banana, rnd);
  paintVine(ctx, REG.vine, rnd);
  paintHeart(ctx, REG.heart, rnd, true);
  // tree crowns: leafy twigs, A broad-leaved, B narrower and longer (two of each)
  const A = {len: [58, 90], wid: 0.48, h0: 98, hv: 24, s0: 44, l0: 17, tip: 0.6, gloss: false};
  const B = {len: [70, 104], wid: 0.32, h0: 88, hv: 26, s0: 40, l0: 18, tip: 0.85, gloss: false};
  paintSpray(ctx, REG.sprayA1, rnd, A); paintSpray(ctx, REG.sprayA2, rnd, {...A, h0: 104, l0: 15});
  paintSpray(ctx, REG.sprayB1, rnd, B); paintSpray(ctx, REG.sprayB2, rnd, {...B, h0: 82, l0: 19});
  // bushes: leafy twigs too (smaller twigs, so smaller leaves), glossier and rounder-leaved
  paintSpray(ctx, REG.bushS1, rnd, {len: [64, 92], wid: 0.5, h0: 102, hv: 22, s0: 46, l0: 17, tip: 0.5, gloss: true});
  paintSpray(ctx, REG.bushS2, rnd, {len: [54, 80], wid: 0.6, h0: 94, hv: 20, s0: 44, l0: 19, tip: 0.45, gloss: true});
  // grass: bunches of blades (fine, broad, seeding, sedge), flowering herbs, tall grass
  paintBlades(ctx, REG.bladeA, rnd, {n: 42, w: [3, 5.5], hue: [84, 112], sat: 40, l0: 27, dry: 0.04, yellow: 0.08, bow: 0.12, h0: 0.3});
  paintBlades(ctx, REG.bladeB, rnd, {n: 22, w: [6, 10], hue: [96, 122], sat: 42, l0: 26, dry: 0.02, yellow: 0.05, bow: 0.5, h0: 0.35});
  paintBlades(ctx, REG.bladeC, rnd, {n: 32, w: [3, 6], hue: [74, 102], sat: 36, l0: 28, dry: 0.14, yellow: 0.12, bow: 0.15, h0: 0.25, seeds: 3});
  paintBlades(ctx, REG.bladeD, rnd, {n: 26, w: [4, 6.5], hue: [104, 130], sat: 34, l0: 25, dry: 0.03, yellow: 0.04, bow: 0.06, h0: 0.45, seeds: 1});
  paintHerbs(ctx, REG.herb, rnd);
  paintBlades(ctx, REG.tallA, rnd, {n: 24, w: [4, 7], hue: [66, 94], sat: 36, l0: 28, dry: 0.16, yellow: 0.22, bow: 0.3, h0: 0.5, seeds: 3, plume: true});
  paintBlades(ctx, REG.tallB, rnd, {n: 26, w: [4, 7], hue: [80, 108], sat: 38, l0: 26, dry: 0.08, yellow: 0.14, bow: 0.35, h0: 0.45, seeds: 1, plume: true});
  // ferns, seedling leaves, heliconia bracts
  paintFrond(ctx, REG.fernG, rnd, {step: 0.032, wid: 0.24, h0: 92, hv: 16, s0: 46, l0: 22});
  paintFrond(ctx, REG.fernH, rnd, {step: 0.046, wid: 0.34, h0: 84, hv: 14, s0: 44, l0: 26, red: true});
  paintLeaf(ctx, REG.leafA, rnd, {wid: 0.6, p: 0.92, h: 108, s: 44, l: 26});
  paintLeaf(ctx, REG.leafB, rnd, {wid: 0.56, p: 1.05, h: 94, s: 42, l: 28, band: 0.3});
  paintBract(ctx, REG.bract, rnd);
  // this archipelago's own
  paintFan(ctx, REG.fan, rnd);
  paintPalmate(ctx, REG.palmate, rnd);
  paintNeedles(ctx, REG.needles, rnd);
  paintStrap(ctx, REG.strap, rnd);
  paintFlower(ctx, REG.flower, rnd);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(REG.blank.x, REG.blank.y, REG.blank.w, REG.blank.h);

  const img = ctx.getImageData(0, 0, size, size);
  const k = size / ATLAS, rects = Object.values(REG).map(r => ({x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k}));
  const d = new Uint8Array(img.data.buffer);
  const lin = (c) => ((c / 255) <= 0.04045 ? c / 255 / 12.92 : Math.pow((c / 255 + 0.055) / 1.055, 2.4));
  for (const name of ['palm', 'fern', 'fernG', 'deadFrond']) {
    const r = REG[name], m = [0, 0, 0];
    let n = 0;
    for (let y = Math.floor(r.y * size / ATLAS); y < (r.y + r.h) * size / ATLAS; y += 2) for (let x = Math.floor(r.x * size / ATLAS); x < (r.x + r.w) * size / ATLAS; x += 2) {
      const i = (y * size + x) * 4;
      if (d[i + 3] > 200) { m[0] += lin(d[i]); m[1] += lin(d[i + 1]); m[2] += lin(d[i + 2]); n++; }
    }
    MEANS[name] = m.map((v) => v / Math.max(1, n));
  }
  fillTransparent(d, size, rects);
  return buildMips(d, size, rects);
}

/**
 * How each region's surface stands out of its painting (deriveNormals): `relief` how steeply it is tilted by
 * what is painted on it (veins, the shaded half of a folded leaf, bark furrows, a palm's ring scars), `edge`
 * how much a leaf's outline rolls its surface down at the margin, `fine` the share of the relief that comes
 * from fine detail rather than broad shading, `gloss` its wax (0 bark .. 1 a glossy leaf).
 */
const SURFACE = {
  palm: {relief: 2.2, edge: 0.7, fine: 0.7, gloss: 0.6}, fern: {relief: 1.8, edge: 0.6, fine: 0.7, gloss: 0.3},
  banana: {relief: 3.4, edge: 0.4, fine: 0.85, gloss: 0.55}, vine: {relief: 2, edge: 0.6, fine: 0.6, gloss: 0.35},
  sprayA1: {relief: 2.2, edge: 0.8, fine: 0.55, gloss: 0.4}, sprayA2: {relief: 2.2, edge: 0.8, fine: 0.55, gloss: 0.4},
  sprayB1: {relief: 2.2, edge: 0.8, fine: 0.55, gloss: 0.35}, sprayB2: {relief: 2.2, edge: 0.8, fine: 0.55, gloss: 0.35},
  bushS1: {relief: 2.2, edge: 0.9, fine: 0.55, gloss: 0.7}, bushS2: {relief: 2.2, edge: 0.9, fine: 0.55, gloss: 0.7},
  heart: {relief: 2.6, edge: 0.6, fine: 0.75, gloss: 0.6}, leafA: {relief: 2.2, edge: 0.6, fine: 0.7, gloss: 0.55},
  leafB: {relief: 2.2, edge: 0.6, fine: 0.7, gloss: 0.5}, bract: {relief: 1.8, edge: 0.6, fine: 0.6, gloss: 0.7},
  herb: {relief: 1.4, edge: 0.5, fine: 0.6, gloss: 0.25}, fernG: {relief: 2, edge: 0.7, fine: 0.6, gloss: 0.3},
  fernH: {relief: 2, edge: 0.7, fine: 0.6, gloss: 0.3}, palmTrunk: {relief: 2.6, edge: 0, fine: 0.55, gloss: 0.04},
  fernTrunk: {relief: 3.4, edge: 0, fine: 0.5, gloss: 0.03}, bark: {relief: 4.2, edge: 0, fine: 0.5, gloss: 0.03},
  fan: {relief: 2.4, edge: 0.6, fine: 0.7, gloss: 0.5}, palmate: {relief: 2, edge: 0.7, fine: 0.7, gloss: 0.45},
  needles: {relief: 1.3, edge: 0.4, fine: 0.6, gloss: 0.2}, strap: {relief: 2, edge: 0.4, fine: 0.7, gloss: 0.55},
  flower: {relief: 1.4, edge: 0.5, fine: 0.6, gloss: 0.35}, deadFrond: {relief: 2, edge: 0.6, fine: 0.7, gloss: 0.08},
  bladeA: {relief: 1.2, edge: 0.4, fine: 0.6, gloss: 0.2}, bladeB: {relief: 1.2, edge: 0.4, fine: 0.6, gloss: 0.2},
  bladeC: {relief: 1.2, edge: 0.4, fine: 0.6, gloss: 0.2}, bladeD: {relief: 1.2, edge: 0.4, fine: 0.6, gloss: 0.2},
  tallA: {relief: 1.2, edge: 0.4, fine: 0.6, gloss: 0.2}, tallB: {relief: 1.2, edge: 0.4, fine: 0.6, gloss: 0.2},
  blank: {relief: 0, edge: 0, fine: 0, gloss: 0.55},
};

const RELIEF = 4;

/** Separable box blur of a float image of `size`², radius r texels, into `out` (tmp is scratch). */
function boxBlur(src, out, tmp, size, r) {
  const n = 2 * r + 1;
  for (let y = 0; y < size; y++) {
    const row = y * size;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(size - 1, Math.max(0, x))];
    for (let x = 0; x < size; x++) {
      tmp[row + x] = acc / n;
      acc += src[row + Math.min(size - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < size; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(size - 1, Math.max(0, y)) * size + x];
    for (let y = 0; y < size; y++) {
      out[y * size + x] = acc / n;
      acc += tmp[Math.min(size - 1, y + r + 1) * size + x] - tmp[Math.max(0, y - r) * size + x];
    }
  }
}

/**
 * The atlas's surface relief, from its own painting: a normal for every texel in the atlas's own axes (x along
 * u, y along v, z out of the surface) and the region's gloss in alpha, with the same mip chain shape as the
 * colour (each level a coverage-weighted mean, so cut-out edges do not tilt toward empty texels). Light
 * strokes on a leaf (veins, a midrib) stand up and dark ones (its shaded half, the gap between leaflets) sink,
 * a leaf's margin rolls under, bark furrows and palm rings are cut in. colour: paintAtlas's levels.
 */
export function deriveNormals(colour, size) {
  const d = colour[0].data, N = size * size, k = size / ATLAS;
  const lum = new Float32Array(N), alpha = new Float32Array(N), a = new Float32Array(N), b = new Float32Array(N), tmp = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    lum[i] = (0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2]) / 255;
    alpha[i] = d[i * 4 + 3] / 255;
  }
  // fine relief: the painting less its own blur (strokes a few texels wide); broad relief: less a wider blur
  const r1 = Math.max(1, Math.round(3 * k)), r2 = Math.max(2, Math.round(10 * k)), ra = Math.max(1, Math.round(3 * k));
  boxBlur(lum, a, tmp, size, r1);
  boxBlur(lum, b, tmp, size, r2);
  const fineL = new Float32Array(N), broadL = new Float32Array(N);
  for (let i = 0; i < N; i++) { fineL[i] = lum[i] - a[i]; broadL[i] = a[i] - b[i]; }
  boxBlur(alpha, a, tmp, size, ra); // the outline, softened: a leaf's surface rolls down to its edge
  const H = new Float32Array(N);
  const params = new Float32Array(N * 2); // relief, gloss for every texel (outside every region: flat, matte)
  for (const [name, r] of Object.entries(REG)) {
    const s = SURFACE[name] ?? {relief: 1.5, edge: 0.5, fine: 0.6, gloss: 0.3};
    const x0 = Math.floor(r.x * k), y0 = Math.floor(r.y * k), x1 = Math.min(size, Math.ceil((r.x + r.w) * k)), y1 = Math.min(size, Math.ceil((r.y + r.h) * k));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * size + x;
      H[i] = s.fine * fineL[i] * 2.2 + (1 - s.fine) * broadL[i] + s.edge * 0.35 * a[i];
      params[i * 2] = s.relief; params[i * 2 + 1] = s.gloss;
    }
  }
  const out = new Uint8Array(N * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    // slope per texel of the 2048 design, whatever size this atlas is painted at
    const i = y * size + x, s = params[i * 2] * k * RELIEF;
    const dx = H[y * size + Math.min(size - 1, x + 1)] - H[y * size + Math.max(0, x - 1)];
    const dy = H[Math.min(size - 1, y + 1) * size + x] - H[Math.max(0, y - 1) * size + x];
    let nx = -dx * s * 0.5, ny = -dy * s * 0.5;
    // never steeper than about 55 degrees: the lighting has no shadowing of its own to hide it
    const t = Math.hypot(nx, ny);
    if (t > 1.4) { nx *= 1.4 / t; ny *= 1.4 / t; }
    const l = Math.hypot(nx, ny, 1);
    out[i * 4] = Math.round((nx / l * 0.5 + 0.5) * 255);
    out[i * 4 + 1] = Math.round((ny / l * 0.5 + 0.5) * 255);
    out[i * 4 + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
    out[i * 4 + 3] = Math.round(params[i * 2 + 1] * 255);
  }
  // mips: means weighted by the colour's coverage at the level above
  const levels = [{data: out, width: size, height: size}];
  let src = out, w = size, lv = 0;
  while (w > 1) {
    const nw = w >> 1, dst = new Uint8Array(nw * nw * 4), cov = colour[lv].data;
    for (let y = 0; y < nw; y++) for (let x = 0; x < nw; x++) {
      const o = (y * nw + x) * 4;
      let sx = 0, sy = 0, sz = 0, sg = 0, sw = 0;
      for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const j = ((2 * y + oy) * w + 2 * x + ox) * 4, wt = cov[j + 3] + 1;
        sx += (src[j] - 127.5) * wt; sy += (src[j + 1] - 127.5) * wt; sz += (src[j + 2] - 127.5) * wt; sg += src[j + 3]; sw += wt;
      }
      // the mean of tilted normals is shorter than 1: kept short (a rough surface lights flatter), not renormalised
      dst[o] = Math.round(sx / sw + 127.5); dst[o + 1] = Math.round(sy / sw + 127.5); dst[o + 2] = Math.round(sz / sw + 127.5); dst[o + 3] = Math.round(sg / 4);
    }
    levels.push({data: dst, width: nw, height: nw});
    src = dst; w = nw; lv++;
  }
  return levels;
}

/**
 * Un-premultiplied pixels: give fully transparent texels their region's mean colour, so filtering at
 * cut-out edges blends towards foliage colour instead of black fringes. rects: regions in pixels.
 */
export function fillTransparent(d, size, rects) {
  for (const r of rects) {
    const x0 = Math.floor(r.x), y0 = Math.floor(r.y), x1 = Math.ceil(r.x + r.w), y1 = Math.ceil(r.y + r.h);
    let sr = 0, sg = 0, sb = 0, n = 0;
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
      const i = (y * size + x) * 4;
      if (d[i + 3] > 200) { sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; n++; }
    }
    if (!n) continue;
    sr /= n; sg /= n; sb /= n;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * size + x) * 4;
      if (d[i + 3] < 8) { d[i] = sr; d[i + 1] = sg; d[i + 2] = sb; d[i + 3] = 0; }
    }
  }
}

/**
 * Mip chain built here rather than by the GPU. Each level averages colour weighted by alpha (no fringes
 * from transparent texels), and each cut-out region's alpha is rescaled so the share of its texels that
 * pass the alpha test stays what it is at full size. GPU mipmaps thin distant leaves away to nothing;
 * the old fix (boosting alpha in the shader by mip level) fattened far crowns into jagged blobs.
 * rects: the regions in level-0 pixels; on a grid, so a 2×2 box never mixes two regions before they are
 * under 2 texels wide. Square textures of any size (levels are floor(size / 2^n)).
 */
export function buildMips(base, size, rects) {
  const rect = (r, lk) => [Math.floor(r.x * lk), Math.floor(r.y * lk), Math.min(Math.ceil((r.x + r.w) * lk), Math.floor(size * lk)), Math.min(Math.ceil((r.y + r.h) * lk), Math.floor(size * lk))];
  const coverage = (data, w, [x0, y0, x1, y1]) => {
    let c = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (data[(y * w + x) * 4 + 3] >= 128) c++;
    return c / ((x1 - x0) * (y1 - y0));
  };
  const targets = rects.map(r => ({r, cov: coverage(base, size, rect(r, 1))})).filter(t => t.cov > 0.002 && t.cov < 0.995);
  const levels = [{data: base, width: size, height: size}];
  const hist = new Uint32Array(256);
  let src = base, w = size;
  while (w > 1) {
    const nw = w >> 1, dst = new Uint8Array(nw * nw * 4);
    for (let y = 0; y < nw; y++) {
      const r0 = 2 * y * w * 4, r1 = r0 + w * 4;
      for (let x = 0; x < nw; x++) {
        const i0 = r0 + x * 8, i1 = i0 + 4, i2 = r1 + x * 8, i3 = i2 + 4, o = (y * nw + x) * 4;
        const a0 = src[i0 + 3], a1 = src[i1 + 3], a2 = src[i2 + 3], a3 = src[i3 + 3], as = a0 + a1 + a2 + a3;
        for (let c = 0; c < 3; c++) {
          dst[o + c] = as ? (src[i0 + c] * a0 + src[i1 + c] * a1 + src[i2 + c] * a2 + src[i3 + c] * a3) / as + 0.5
            : (src[i0 + c] + src[i1 + c] + src[i2 + c] + src[i3 + c] + 2) >> 2;
        }
        dst[o + 3] = (as + 2) >> 2;
      }
    }
    const lk = nw / size;
    for (const t of targets) {
      const [x0, y0, x1, y1] = rect(t.r, lk);
      if (x1 - x0 < 2 || y1 - y0 < 2) continue;
      hist.fill(0);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hist[dst[(y * nw + x) * 4 + 3]]++;
      // the alpha threshold that keeps the full-size share of texels, and the scale moving it to 0.5
      const want = t.cov * (x1 - x0) * (y1 - y0);
      let a = 255, acc = hist[255];
      while (a > 1 && acc < want) acc += hist[--a];
      const k = Math.max(0.6, Math.min(4, 128 / a));
      if (Math.abs(k - 1) < 0.01) continue;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * nw + x) * 4 + 3; dst[i] = Math.min(255, dst[i] * k + 0.5); }
    }
    levels.push({data: dst, width: nw, height: nw});
    src = dst; w = nw;
  }
  return levels;
}
