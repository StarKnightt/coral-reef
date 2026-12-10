// Each species painted once, side view, on a canvas: x = -0.5 (tail) .. 0.5 (nose), y = -0.5 .. 0.5.
import * as THREE from 'three/webgpu';
import { rng } from '../core/noise.js';
import { SHAPES, eyeSpot } from './fish-geometry.js';

const S = 512;

function paint(draw, shape) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const g = canvas.getContext('2d');
  // fish units: 1 = body length, origin in the middle, y up
  g.translate(S / 2, S / 2);
  g.scale(S, -S);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  draw(g, rng(42));
  finish(g, rng(7), shape);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const fill = (g, color) => { g.fillStyle = color; g.fillRect(-0.6, -0.6, 1.2, 1.2); };

/** Vertical gradient from back (top) to belly. */
function shaded(g, stops, y0 = 0.2, y1 = -0.2) {
  const grad = g.createLinearGradient(0, y0, 0, y1);
  stops.forEach(([at, c]) => grad.addColorStop(at, c));
  fill(g, grad);
}

function poly(g, points, color, close = true) {
  g.beginPath();
  g.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.length === 4) g.quadraticCurveTo(...p);
    else g.lineTo(...p);
  }
  if (close) g.closePath();
  g.fillStyle = color;
  g.fill();
}

function stroke(g, points, color, width) {
  g.beginPath();
  g.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.length === 4) g.quadraticCurveTo(...p);
    else g.lineTo(...p);
  }
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

function disc(g, x, y, r, color) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
}

/** Paints with soft edges: pigment in skin has no outlines. */
function soft(g, px, draw) {
  g.save();
  g.filter = `blur(${px}px)`;
  draw();
  g.restore();
}

/** The painters name an eye; where it goes is the model's business (see finish). */
function eye() {}

/**
 * What every fish has, whatever its colours: a darker back and a paler belly, the edge of the gill cover,
 * a mouth, a lateral line, the grain of living skin, and the socket the eye sits in.
 */
function finish(g, r, shape) {
  const spec = SHAPES[shape];
  const high = Math.max(...spec.top.map((p) => p[1])), low = Math.min(...spec.bottom.map((p) => p[1]));
  // countershading: seen from the side a fish is lit from above, and coloured to cancel it
  const shade = g.createLinearGradient(0, high, 0, low);
  shade.addColorStop(0, 'rgba(6,16,34,0.30)');
  shade.addColorStop(0.3, 'rgba(6,16,34,0.06)');
  shade.addColorStop(0.62, 'rgba(255,255,255,0)');
  shade.addColorStop(1, 'rgba(255,255,255,0.22)');
  g.fillStyle = shade;
  g.fillRect(-0.6, -0.6, 1.2, 1.2);
  // grain
  for (let i = 0; i < 2600; i++) {
    const x = r() * 0.86 - 0.36, y = low + r() * (high - low);
    disc(g, x, y, 0.0016 + r() * 0.003, r() < 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,10,25,0.07)');
  }
  const e = eyeSpot(spec);
  const tall = high - low;
  const bony = shape !== 'shark'; // a shark has slits, painted by its own painter
  // gill cover: a soft crescent behind the eye
  const gx = e.x - e.r * 2.3 - tall * 0.16;
  g.save();
  g.globalAlpha = bony ? 0.2 : 0;
  stroke(g, [[gx + tall * 0.05, e.y + tall * 0.2], [gx - tall * 0.1, e.y - tall * 0.08, gx + tall * 0.07, low + tall * 0.2]], '#04101c', 0.011);
  g.globalAlpha = bony ? 0.14 : 0;
  stroke(g, [[gx + tall * 0.07, e.y + tall * 0.2], [gx - tall * 0.075, e.y - tall * 0.08, gx + tall * 0.09, low + tall * 0.2]], '#ffffff', 0.006);
  // lateral line, arched over the flank
  g.globalAlpha = 0.13;
  stroke(g, [[gx, e.y + tall * 0.1], [0.0, e.y + tall * 0.2, -0.3, (spec.top.at(-1)[1] + spec.bottom.at(-1)[1]) / 2 + 0.006]], '#04101c', 0.005);
  // mouth
  g.globalAlpha = 0.5;
  const my = (spec.top[0][1] + spec.bottom[0][1]) / 2;
  // a shark's mouth is slung underneath, well back from the snout
  if (bony) stroke(g, [[0.497, my], [0.47, my - 0.004, 0.455, my - 0.016]], '#1a0e10', 0.006);
  else stroke(g, [[0.46, my - 0.03], [0.43, my - 0.034, 0.4, my - 0.05]], '#1a0e10', 0.005);
  g.restore();
  // socket, then an eye for when the model's own is too small to see
  disc(g, e.x, e.y, e.r * 1.06, 'rgba(0,6,14,0.5)');
  disc(g, e.x, e.y, e.r * 0.9, '#8d8a7c');
  disc(g, e.x, e.y, e.r * 0.56, '#07090d');
}

/** Overlapping scale edges, faint. */
function scales(g, r, color, size = 0.028, alpha = 0.22) {
  g.save();
  // faint: the relief of the scales is in the material, this is only the pigment along their edges
  g.globalAlpha = alpha * 0.42;
  g.strokeStyle = color;
  g.lineWidth = size * 0.13;
  let row = 0;
  for (let y = -0.3; y < 0.3; y += size * 0.82, row++) {
    for (let x = -0.36; x < 0.3; x += size) {
      g.beginPath();
      g.arc(x + (row % 2) * size * 0.5 + (r() - 0.5) * 0.004, y, size * 0.55, Math.PI * 0.55, Math.PI * 1.45);
      g.stroke();
    }
  }
  g.restore();
}

/** Fin rays fanning back from a point. */
function rays(g, x0, y0, x1, y1a, y1b, color, n = 11, alpha = 0.3) {
  g.save();
  g.globalAlpha = alpha;
  for (let i = 0; i <= n; i++) stroke(g, [[x0, y0], [x1, y1a + (y1b - y1a) * (i / n)]], color, 0.004);
  g.restore();
}

const PAINTERS = {
  shark: (g) => {
    // blacktip reef shark: sandy grey-brown above, white below, with a pale band running back along the flank
    shaded(g, [[0, '#7a705c'], [0.36, '#9a8e76'], [0.5, '#b9ae96'], [0.6, '#ece8dc'], [1, '#f6f4ec']], 0.095, -0.085);
    // fins take the colour of the back
    poly(g, [[0.16, 0.085], [-0.1, 0.085], [-0.1, 0.24], [0.16, 0.24]], '#8f846e');
    poly(g, [[-0.18, 0.04], [-0.3, 0.04], [-0.3, 0.1], [-0.18, 0.1]], '#8f846e');
    poly(g, [[0.24, -0.04], [-0.14, -0.05], [-0.14, -0.16], [0.24, -0.16]], '#a59a82');
    poly(g, [[-0.33, 0.03], [-0.66, 0.3], [-0.66, -0.2], [-0.33, -0.03]], '#8f846e');
    soft(g, 6, () => stroke(g, [[0.1, -0.012], [-0.1, 0.004, -0.3, 0.004]], 'rgba(236,232,220,0.8)', 0.02));
    // the first dorsal: black tip over a white band
    soft(g, 2.5, () => {
      poly(g, [[0.06, 0.175], [-0.12, 0.185], [-0.12, 0.15], [0.06, 0.14]], '#efece2');
      poly(g, [[0.06, 0.26], [-0.14, 0.26], [-0.14, 0.186], [0.06, 0.176]], '#121212');
    });
    // black lower tail lobe and trailing edge of the upper one, black-tipped pectorals
    soft(g, 2.5, () => {
      poly(g, [[-0.44, -0.04], [-0.56, -0.05], [-0.56, -0.14], [-0.46, -0.13]], '#121212');
      stroke(g, [[-0.47, 0.02], [-0.5, 0.1, -0.61, 0.21]], '#121212', 0.022);
      poly(g, [[-0.54, 0.16], [-0.64, 0.16], [-0.64, 0.24], [-0.56, 0.24]], '#121212');
      poly(g, [[0.07, -0.118], [-0.06, -0.112], [-0.06, -0.17], [0.07, -0.17]], '#1a1a1a');
      poly(g, [[-0.25, 0.072], [-0.3, 0.072], [-0.3, 0.1], [-0.25, 0.1]], '#1a1a1a');
    });
    // gill slits
    g.save();
    g.globalAlpha = 0.45;
    for (let i = 0; i < 5; i++) stroke(g, [[0.305 - i * 0.017, 0.022], [0.298 - i * 0.017, -0.03]], '#2a2820', 0.004);
    g.restore();
    eye(g);
  },
  anthias: (g, r) => {
    shaded(g, [[0, '#e8481c'], [0.45, '#ff7a22'], [0.75, '#ffa04a'], [1, '#ffc58a']], 0.14, -0.12);
    scales(g, r, '#ffd9a0', 0.03, 0.5);
    stroke(g, [[0.43, 0.015], [0.34, -0.012, 0.2, -0.05]], '#c63cb0', 0.022);
    stroke(g, [[0.43, 0.004], [0.34, -0.024, 0.2, -0.062]], '#ffd24a', 0.009);
    rays(g, -0.3, 0, -0.56, 0.16, -0.16, '#ffd860');
    stroke(g, [[-0.36, 0.05], [-0.46, 0.1, -0.55, 0.15]], '#ffb02a', 0.03);
    stroke(g, [[-0.36, -0.05], [-0.46, -0.1, -0.55, -0.15]], '#ffb02a', 0.03);
    eye(g, 0.39, 0.032, 0.03, '#ff7ac0');
  },
  chromis: (g, r) => {
    shaded(g, [[0, '#2f9ea8'], [0.4, '#63d3c4'], [0.75, '#a9eedc'], [1, '#d6fbee']], 0.19, -0.17);
    scales(g, r, '#eafff8', 0.034, 0.55);
    rays(g, -0.3, 0, -0.52, 0.18, -0.18, '#1c8890', 9, 0.4);
    eye(g, 0.38, 0.045, 0.036, '#bdf0ff');
  },
  fusilier: (g, r) => {
    shaded(g, [[0, '#1d5fc0'], [0.42, '#2f93e4'], [0.62, '#7fd0f2'], [1, '#dff4fb']], 0.1, -0.09);
    scales(g, r, '#bfe9ff', 0.022, 0.35);
    poly(g, [[0.24, 0.1], [-0.05, 0.062, -0.34, 0.02], [-0.56, 0.17], [-0.56, 0.0], [-0.34, -0.012], [-0.34, 0.1]], '#ffd62c');
    poly(g, [[-0.34, 0.0], [-0.56, 0.02], [-0.56, -0.18], [-0.34, -0.03]], '#ffd62c');
    stroke(g, [[0.36, 0.012], [0.05, 0.014, -0.32, 0.0]], '#bdf2ff', 0.012);
    eye(g, 0.41, 0.018, 0.026, '#dfe8ef');
  },
  snapper: (g, r) => {
    shaded(g, [[0, '#f0b400'], [0.4, '#ffd414'], [0.75, '#ffe45a'], [1, '#fff3c4']], 0.15, -0.12);
    scales(g, r, '#c79200', 0.028, 0.28);
    for (const [a, b] of [[0.09, 0.062], [0.052, 0.022], [0.012, -0.018], [-0.03, -0.052]]) {
      stroke(g, [[0.4, a * 0.55 + 0.01], [0.15, a + 0.012, -0.32, b * 0.55]], '#24539a', 0.021);
      stroke(g, [[0.4, a * 0.55 + 0.01], [0.15, a + 0.012, -0.32, b * 0.55]], '#79d6ff', 0.012);
    }
    eye(g, 0.37, 0.045, 0.034, '#ffe27a');
  },
  sergeant: (g, r) => {
    // silver with a blue cast, yellow only along the back, five dusky bars that fade toward the belly
    shaded(g, [[0, '#8fa6c4'], [0.3, '#cfdbe0'], [0.6, '#e3ecec'], [1, '#c6d6dc']], 0.2, -0.18);
    soft(g, 14, () => {
      g.beginPath();
      g.ellipse(-0.02, 0.17, 0.27, 0.1, 0, 0, Math.PI * 2);
      g.fillStyle = 'rgba(244,204,18,0.95)';
      g.fill();
    });
    scales(g, r, '#5c7890', 0.03, 0.32);
    for (const [x, w] of [[0.245, 0.03], [0.125, 0.034], [0.0, 0.036], [-0.125, 0.034], [-0.24, 0.028]]) {
      const bar = g.createLinearGradient(0, 0.26, 0, -0.2);
      bar.addColorStop(0, 'rgba(26,28,58,0.96)');
      bar.addColorStop(0.7, 'rgba(48,52,92,0.82)');
      bar.addColorStop(1, 'rgba(70,80,120,0)');
      soft(g, 3.5, () => poly(g, [[x + w * 0.5, 0.34], [x - w * 0.7, 0.34], [x - w * 1.0, 0.0, x - w * 0.3, -0.2], [x - w * 0.1, -0.2], [x + w * 0.1, 0.0, x + w * 0.5, 0.34]], bar));
    }
    // dusky fins with pale rays
    soft(g, 5, () => poly(g, [[-0.37, 0.05], [-0.6, 0.2], [-0.6, -0.2], [-0.37, -0.05]], 'rgba(120,128,150,0.9)'));
    rays(g, -0.3, 0, -0.56, 0.19, -0.19, '#dfe6ea', 11, 0.5);
    eye(g);
  },
  clownfish: (g, r) => {
    shaded(g, [[0, '#d9540a'], [0.35, '#f76d0e'], [0.7, '#ff8a1e'], [1, '#ffa83e']], 0.2, -0.18);
    scales(g, r, '#ffb050', 0.026, 0.25);
    // dark margins of the fins
    stroke(g, [[0.22, 0.25], [-0.05, 0.255, -0.24, 0.17]], '#0e0b0c', 0.026);
    stroke(g, [[-0.3, 0.095], [-0.55, 0.19, -0.52, 0.0], [-0.55, -0.19, -0.3, -0.095]], '#0e0b0c', 0.03);
    stroke(g, [[-0.08, -0.235], [-0.2, -0.22, -0.26, -0.12]], '#0e0b0c', 0.028);
    const bar = (points) => {
      poly(g, points, '#fdfbf4');
      g.strokeStyle = '#100c0c';
      g.lineWidth = 0.017;
      g.stroke();
    };
    bar([[0.315, 0.19], [0.21, 0.185], [0.252, 0.0, 0.235, -0.19], [0.318, -0.17], [0.332, 0.0, 0.315, 0.19]]);
    bar([[0.055, 0.27], [-0.055, 0.265], [-0.02, 0.11], [0.062, 0.02, -0.025, -0.07], [-0.045, -0.2], [0.04, -0.2], [0.012, -0.07], [0.11, 0.02, 0.048, 0.11]]);
    bar([[-0.235, 0.15], [-0.3, 0.13], [-0.282, 0.0, -0.3, -0.13], [-0.232, -0.15], [-0.215, 0.0, -0.235, 0.15]]);
    eye(g, 0.372, 0.052, 0.042, '#ff9a2a');
  },
  bluetang: (g, r) => {
    shaded(g, [[0, '#0d2f9e'], [0.35, '#1552dc'], [0.65, '#1f6cf0'], [1, '#2f86f2']], 0.25, -0.23);
    scales(g, r, '#4f9cff', 0.02, 0.25);
    // the black painter's palette: along the back, looping down round a blue island
    poly(g, [
      [0.34, 0.1], [0.2, 0.2, -0.05, 0.205], [-0.27, 0.15, -0.34, 0.03], [-0.24, 0.045, -0.19, 0.03],
      [-0.2, -0.03, -0.1, -0.07], [0.05, -0.1, 0.15, -0.035], [0.2, 0.03, 0.27, 0.055],
    ], '#070b18');
    poly(g, [[0.1, 0.075], [-0.02, 0.1, -0.13, 0.062], [-0.17, 0.018, -0.075, -0.012], [0.04, -0.025, 0.095, 0.022]], '#1b63e6');
    poly(g, [[-0.31, 0.03], [-0.58, 0.17], [-0.58, -0.17], [-0.31, -0.03]], '#ffd51c');
    stroke(g, [[-0.34, 0.04], [-0.58, 0.168]], '#070b18', 0.035);
    stroke(g, [[-0.34, -0.04], [-0.58, -0.168]], '#070b18', 0.035);
    stroke(g, [[0.25, 0.275], [-0.05, 0.31, -0.3, 0.11]], '#070b18', 0.022);
    poly(g, [[0.19, -0.02], [0.08, -0.035, 0.07, -0.075], [0.16, -0.075]], '#ffd51c');
    eye(g, 0.38, 0.055, 0.032, '#3a4a6a');
  },
  parrot: (g, r) => {
    shaded(g, [[0, '#14746e'], [0.35, '#1fae9c'], [0.62, '#43cdb4'], [0.8, '#8fd8c0'], [1, '#d58cb4']], 0.19, -0.16);
    // big scales rimmed in rose
    scales(g, r, '#e2619c', 0.056, 0.85);
    for (let i = 0; i < 260; i++) disc(g, r() * 0.62 - 0.34, r() * 0.3 - 0.15, 0.004 + r() * 0.008, r() < 0.5 ? 'rgba(120,230,200,0.5)' : 'rgba(40,90,170,0.35)');
    // face: green lips, blue and pink bands from the mouth through the eye
    stroke(g, [[0.5, 0.02], [0.4, 0.05, 0.27, 0.11]], '#2a8ae0', 0.02);
    stroke(g, [[0.49, -0.012], [0.38, -0.01, 0.25, 0.02]], '#e8679c', 0.022);
    stroke(g, [[0.47, -0.045], [0.37, -0.06, 0.27, -0.05]], '#3ad6c8', 0.018);
    rays(g, -0.32, 0, -0.52, 0.17, -0.17, '#2a62c8', 12, 0.8);
    stroke(g, [[-0.36, 0.085], [-0.52, 0.16]], '#e8679c', 0.022);
    stroke(g, [[-0.36, -0.085], [-0.52, -0.16]], '#e8679c', 0.022);
    stroke(g, [[0.2, 0.22], [-0.05, 0.235, -0.27, 0.13]], '#2a62c8', 0.03);
    stroke(g, [[-0.03, -0.2], [-0.16, -0.2, -0.27, -0.11]], '#2a62c8', 0.028);
    // the beak
    poly(g, [[0.52, 0.05], [0.452, 0.045], [0.465, -0.002], [0.52, -0.002]], '#eaf0d8');
    poly(g, [[0.52, -0.012], [0.462, -0.014], [0.45, -0.062], [0.52, -0.06]], '#d6e6c4');
    eye(g, 0.355, 0.078, 0.025, '#f0b040');
  },
  powderblue: (g, r) => {
    shaded(g, [[0, '#2f7fe0'], [0.5, '#4fa6f4'], [1, '#8ccbf8']], 0.24, -0.22);
    scales(g, r, '#a8dcff', 0.018, 0.2);
    // black mask with a white chin, yellow back fin, white belly fin
    poly(g, [[0.52, 0.09], [0.36, 0.2], [0.22, 0.18], [0.245, 0.02, 0.17, -0.1], [0.3, -0.12], [0.45, -0.08]], '#0b0e1a');
    poly(g, [[0.49, -0.035], [0.36, -0.035, 0.2, -0.095], [0.3, -0.135], [0.46, -0.095]], '#f6f8fb');
    poly(g, [[0.2, 0.22], [-0.05, 0.215, -0.31, 0.065], [-0.3, 0.2], [0.0, 0.34], [0.2, 0.3]], '#ffd91e');
    stroke(g, [[0.2, 0.29], [-0.02, 0.3, -0.28, 0.14]], '#0b0e1a', 0.016);
    poly(g, [[0.06, -0.2], [-0.12, -0.19, -0.3, -0.07], [-0.3, -0.2], [0.0, -0.32]], '#f2f5fa');
    poly(g, [[-0.33, 0.03], [-0.58, 0.17], [-0.58, -0.17], [-0.33, -0.03]], '#eef3fb');
    stroke(g, [[-0.5, 0.13], [-0.55, 0.0, -0.5, -0.13]], '#0b0e1a', 0.03);
    poly(g, [[-0.22, 0.05], [-0.36, 0.038], [-0.36, -0.038], [-0.22, -0.04]], '#ffd91e');
    stroke(g, [[0.2, 0.325], [-0.02, 0.338, -0.29, 0.172]], '#f6f8fb', 0.01);
    poly(g, [[0.2, -0.045], [0.1, -0.05, 0.075, -0.1], [0.165, -0.09]], '#ffcf1e');
    eye(g, 0.37, 0.058, 0.032, '#28303c');
  },
  butterfly: (g, r) => {
    // threadfin butterflyfish: pearl white in front, turning to yellow behind, with two sets of fine dark
    // lines that meet at a right angle, a black bar through the eye and a spot at the back of the top fin
    const body = g.createLinearGradient(0.36, 0.1, -0.34, -0.02);
    body.addColorStop(0, '#f4f1e6');
    body.addColorStop(0.42, '#f2efe2');
    body.addColorStop(0.66, '#f9dc46');
    body.addColorStop(1, '#ffc808');
    fill(g, body);
    // yellow top and bottom fins toward the tail
    const fins = g.createLinearGradient(0.1, 0, -0.34, 0);
    fins.addColorStop(0, 'rgba(255,205,10,0)');
    fins.addColorStop(0.5, 'rgba(255,205,10,0.95)');
    fins.addColorStop(1, 'rgba(255,196,0,1)');
    g.fillStyle = fins;
    g.fillRect(-0.4, 0.17, 0.55, 0.2);
    g.fillRect(-0.4, -0.36, 0.5, 0.19);
    g.save();
    g.globalAlpha = 0.62;
    // rising toward the back on the upper front, falling toward the tail below and behind
    for (let i = 0; i < 7; i++) stroke(g, [[0.27 - i * 0.012, -0.02 + i * 0.04], [0.02 - i * 0.03, 0.2 + i * 0.012]], '#4a4436', 0.007);
    for (let i = 0; i < 9; i++) stroke(g, [[0.24 - i * 0.052, -0.05 + i * 0.03], [0.1 - i * 0.052, -0.21 + i * 0.012]], '#5a4a26', 0.007);
    g.restore();
    // eye bar: wide below the eye, a thread above it
    poly(g, [[0.36, 0.2], [0.325, 0.2], [0.3, 0.04, 0.27, -0.14], [0.335, -0.15], [0.35, 0.02, 0.36, 0.2]], '#15110a');
    stroke(g, [[0.372, 0.16], [0.352, 0.0, 0.345, -0.13]], '#fbf8ee', 0.01);
    disc(g, -0.17, 0.2, 0.04, '#15110a');
    // tail: yellow, a dark line and a clear margin
    poly(g, [[-0.33, 0.06], [-0.6, 0.14], [-0.6, -0.14], [-0.33, -0.06]], '#ffcf10');
    stroke(g, [[-0.47, 0.11], [-0.49, 0.0, -0.47, -0.11]], '#3a2c10', 0.012);
    poly(g, [[-0.5, 0.14], [-0.6, 0.15], [-0.6, -0.15], [-0.5, -0.14]], 'rgba(238,236,222,0.92)');
    stroke(g, [[-0.3, 0.1], [-0.33, 0.0, -0.3, -0.1]], '#e8a400', 0.014);
    eye(g);
  },
  // the open water: silver below, blue above, nothing to hide among but each other
  jack: (g, r) => {
    shaded(g, [[0, '#3c6f8e'], [0.3, '#8fb6c6'], [0.55, '#d4e2e6'], [1, '#f2f6f4']], 0.16, -0.15);
    scales(g, r, '#ffffff', 0.02, 0.3);
    // the bright blue of a bluefin trevally's back and fins, freckled dark
    soft(g, 6, () => poly(g, [[0.42, 0.05], [0.1, 0.14], [-0.3, 0.05], [-0.36, 0.02], [-0.1, 0.07], [0.3, 0.03]], 'rgba(40,130,220,0.45)'));
    for (let i = 0; i < 40; i++) disc(g, r.range(-0.15, 0.32), r.range(-0.02, 0.1), 0.004, 'rgba(10,20,40,0.5)');
    poly(g, [[-0.37, 0.02], [-0.6, 0.24], [-0.6, -0.24], [-0.37, -0.02]], 'rgba(60,150,230,0.55)');
    // scutes along the tail stalk
    stroke(g, [[-0.08, 0.0], [-0.36, 0.0]], 'rgba(220,230,210,0.6)', 0.012);
    eye(g);
  },
  bait: (g, r) => {
    shaded(g, [[0, '#1c3f5c'], [0.32, '#3f7896'], [0.45, '#c8dce2'], [1, '#f4f8f8']], 0.08, -0.08);
    scales(g, r, '#ffffff', 0.016, 0.3);
    stroke(g, [[0.36, 0.012], [0.0, 0.016, -0.34, 0.004]], 'rgba(120,200,230,0.7)', 0.008);
    for (let i = 0; i < 6; i++) disc(g, 0.24 - i * 0.05, 0.03, 0.006, 'rgba(10,20,30,0.45)');
    eye(g);
  },
  flyer: (g, r) => {
    shaded(g, [[0, '#123a78'], [0.35, '#2a62a8'], [0.5, '#bcd2e4'], [1, '#f2f6f8']], 0.07, -0.07);
    scales(g, r, '#ffffff', 0.018, 0.3);
    eye(g);
  },
};

const cache = new Map();
export function fishTexture(species) {
  if (!cache.has(species)) cache.set(species, paint(PAINTERS[species], species === 'powderblue' ? 'bluetang' : species));
  return cache.get(species);
}
