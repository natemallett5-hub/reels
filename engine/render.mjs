// Render one reel to video frames and pipe them into ffmpeg.
//
//   node engine/render.mjs reels/001-homepage-checklist          full render -> build/video.mp4 + build/events.json
//   node engine/render.mjs reels/001-homepage-checklist --stills 0.2,5,9   PNG stills into build/stills/
//   node engine/render.mjs reels/001-homepage-checklist --cover   cover.png only
//
// Needs build/timings.json from engine/voice.py first.

import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
for (const w of ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold', 'Black']) {
  GlobalFonts.registerFromPath(path.join(ROOT, 'assets/fonts', `Poppins-${w}.ttf`), 'Poppins');
}

export const W = 1080, H = 1920, FPS = 60;
export const C = {
  navy: '#0d1b26', deep: '#16303f', steel: '#4f86a8', sky: '#7fc4e0',
  mint: '#5fd6a3', coral: '#ff6b6b', amber: '#ffc65c', white: '#ffffff', mist: '#eef3f6',
};
const L = 90, R = 990, CW = R - L;        // content column

// ---------- small helpers ----------
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const eOutCubic = t => 1 - Math.pow(1 - clamp(t), 3);
const eInOutCubic = t => { t = clamp(t); return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
const eOutBack = (t, s = 1.7) => { t = clamp(t) - 1; return 1 + t * t * ((s + 1) * t + s); };
const prog = (t, start, dur) => clamp((t - start) / dur);
const hexA = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};
function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
function hashStr(s) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }
const font = (weight, size) => `${weight} ${size}px Poppins`;
const toneColor = tone => ({ sky: C.sky, mint: C.mint, coral: C.coral, amber: C.amber, white: C.white, mist: C.mist, steel: C.steel }[tone] || tone || C.sky);

function wrap(g, text, maxW) {
  const words = text.split(/\s+/); const lines = []; let cur = '';
  for (const w of words) {
    const test = cur ? cur + ' ' + w : w;
    if (g.measureText(test).width > maxW && cur) { lines.push(cur); cur = w; } else cur = test;
  }
  if (cur) lines.push(cur);
  return lines;
}

function roundRect(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }

function pill(g, x, y, text, { bg = C.sky, fg = C.navy, size = 30, weight = 700, padX = 26, h = 58, align = 'left', dot = false, t = 0 } = {}) {
  g.font = font(weight, size);
  const tw = g.measureText(text).width + (dot ? 30 : 0);
  const w = tw + padX * 2;
  const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  roundRect(g, x0, y, w, h, h / 2); g.fillStyle = bg; g.fill();
  let tx = x0 + padX;
  if (dot) {
    const pulse = 0.55 + 0.45 * Math.sin(t * 6);
    g.fillStyle = hexA(fg === C.navy ? '#0d1b26' : C.coral, 1);
    g.globalAlpha *= 1; g.beginPath(); g.arc(tx + 9, y + h / 2, 8, 0, Math.PI * 2); g.fillStyle = fg; g.save(); g.globalAlpha *= pulse; g.fill(); g.restore();
    tx += 30;
  }
  g.fillStyle = fg; g.textBaseline = 'middle'; g.fillText(text, tx, y + h / 2 + 2); g.textBaseline = 'alphabetic';
  return { x: x0, w, h };
}

function checkMark(g, cx, cy, s, p, color, width = 8) {
  // p: 0..1 stroke progress
  const pts = [[-0.45, 0.02], [-0.12, 0.34], [0.5, -0.32]];
  const seg1 = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
  const seg2 = Math.hypot(pts[2][0] - pts[1][0], pts[2][1] - pts[1][1]);
  const total = seg1 + seg2; let d = total * clamp(p);
  g.beginPath(); g.moveTo(cx + pts[0][0] * s, cy + pts[0][1] * s);
  if (d <= seg1) { const k = d / seg1; g.lineTo(cx + lerp(pts[0][0], pts[1][0], k) * s, cy + lerp(pts[0][1], pts[1][1], k) * s); }
  else { g.lineTo(cx + pts[1][0] * s, cy + pts[1][1] * s); const k = (d - seg1) / seg2; g.lineTo(cx + lerp(pts[1][0], pts[2][0], k) * s, cy + lerp(pts[1][1], pts[2][1], k) * s); }
  g.strokeStyle = color; g.lineWidth = width; g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke();
}

function crossMark(g, cx, cy, s, p, color, width = 8) {
  g.strokeStyle = color; g.lineWidth = width; g.lineCap = 'round';
  const a = clamp(p * 2), b = clamp(p * 2 - 1);
  g.beginPath(); g.moveTo(cx - s / 2, cy - s / 2); g.lineTo(cx - s / 2 + s * a, cy - s / 2 + s * a); g.stroke();
  if (b > 0) { g.beginPath(); g.moveTo(cx + s / 2, cy - s / 2); g.lineTo(cx + s / 2 - s * b, cy - s / 2 + s * b); g.stroke(); }
}

// ---------- background (precomputed layers) ----------
function makeRidges(seed) {
  const cw = 1400, ch = 700; const c = createCanvas(cw, ch), g = c.getContext('2d');
  const r = rng(seed);
  const layers = [
    { base: 250, amp: 90, color: '#1d3b4c', alpha: 0.55 },
    { base: 360, amp: 80, color: '#16303f', alpha: 0.8 },
    { base: 470, amp: 70, color: '#11263a', alpha: 0.95 },
    { base: 570, amp: 55, color: '#0b1720', alpha: 1 },
  ];
  for (const ly of layers) {
    const ph = [r() * 6, r() * 6, r() * 6, r() * 6];
    g.beginPath(); g.moveTo(0, ch);
    for (let x = 0; x <= cw; x += 6) {
      const y = ly.base - ly.amp * (0.55 * Math.sin(x / 260 + ph[0]) + 0.3 * Math.sin(x / 120 + ph[1]) + 0.15 * Math.sin(x / 47 + ph[2]) + 0.06 * Math.sin(x / 17 + ph[3]));
      g.lineTo(x, y);
    }
    g.lineTo(cw, ch); g.closePath(); g.globalAlpha = ly.alpha; g.fillStyle = ly.color; g.fill();
    // haze above each ridge
    const hz = g.createLinearGradient(0, ly.base - ly.amp - 60, 0, ly.base + 40);
    hz.addColorStop(0, 'rgba(127,196,224,0)'); hz.addColorStop(1, 'rgba(127,196,224,0.05)');
    g.globalAlpha = 1; g.fillStyle = hz; g.fillRect(0, ly.base - ly.amp - 60, cw, ly.amp + 100);
  }
  return c;
}

function makeGrain(seed) {
  const list = []; const r = rng(seed);
  for (let k = 0; k < 4; k++) {
    const c = createCanvas(540, 960), g = c.getContext('2d');
    const img = g.createImageData(540, 960);
    for (let i = 0; i < img.data.length; i += 4) { const v = (r() * 255) | 0; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
    g.putImageData(img, 0, 0); list.push(c);
  }
  return list;
}

function makeVignette() {
  const c = createCanvas(W, H), g = c.getContext('2d');
  const gr = g.createRadialGradient(W / 2, H * 0.45, H * 0.25, W / 2, H * 0.45, H * 0.75);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.55)');
  g.fillStyle = gr; g.fillRect(0, 0, W, H); return c;
}


// ---------- hook visuals (small animated illustrations under the headline) ----------
function hookVisual(g, t, kind, y0, X) {
  const acc = toneColor(X.accentName);
  const p = eOutBack(prog(t, 0.2, 0.5), 1.4);
  if (p <= 0) return;
  g.save(); g.globalAlpha = clamp(p * 1.4); g.translate(0, (1 - p) * 60);
  if (kind === 'closed') {
    const ang = Math.sin(t * 2.6) * 0.09 * Math.exp(-t * 0.25) + Math.sin(t * 1.3) * 0.015;
    const cx = W / 2, top = y0;
    g.beginPath(); g.arc(cx, top, 9, 0, Math.PI * 2); g.fillStyle = hexA(C.mist, 0.8); g.fill();
    g.translate(cx, top); g.rotate(ang);
    g.strokeStyle = hexA(C.mist, 0.7); g.lineWidth = 4;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(-170, 50); g.moveTo(0, 0); g.lineTo(170, 50); g.stroke();
    roundRect(g, -290, 50, 580, 150, 24); g.fillStyle = C.mist; g.fill();
    roundRect(g, -276, 64, 552, 122, 16); g.strokeStyle = hexA(C.coral, 0.9); g.lineWidth = 4; g.stroke();
    g.textAlign = 'center'; g.fillStyle = C.coral; g.font = font(800, 44); g.fillText("SORRY, WE'RE CLOSED", 0, 128);
    g.fillStyle = C.navy; g.font = font(600, 28); g.fillText('Back in the new year', 0, 170);
  } else if (kind === 'price') {
    const cx = W / 2, cy = y0 + 110;
    roundRect(g, cx - 330, cy - 100, 660, 200, 100); g.fillStyle = 'rgba(255,255,255,0.07)'; g.fill();
    g.strokeStyle = hexA(acc, 0.6); g.lineWidth = 3; g.stroke();
    g.font = font(800, 120); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = acc; g.fillText('$', cx - 220, cy + 6);
    for (let d = 0; d < 4; d++) {
      const roll = t * (3 + d * 0.9) + d * 0.37; const frac = eInOutCubic(clamp(((roll % 1) - 0.55) / 0.45)); const digit = Math.floor(roll) % 10;
      const x = cx - 90 + d * 110;
      g.save(); g.beginPath(); g.rect(x - 52, cy - 80, 104, 160); g.clip();
      g.fillStyle = C.white; g.globalAlpha *= 0.9;
      if (t > 1.0 + d * 0.12) { const q = eOutBack(prog(t, 1.0 + d * 0.12, 0.35), 2); g.fillStyle = C.white; g.fillText('?', x, cy + 6 + (1 - q) * 120); }
      else { g.fillText(String(digit), x, cy + 6 - frac * 140); g.fillText(String((digit + 1) % 10), x, cy + 6 + 140 - frac * 140); }
      g.restore();
    }
    g.textBaseline = 'alphabetic';
  } else if (kind === 'alert') {
    const cx = W / 2, cy = y0 + 110;
    for (let k = 0; k < 3; k++) {
      const ph = ((t * 0.9 + k / 3) % 1);
      g.beginPath(); g.arc(cx, cy, 70 + ph * 160, 0, Math.PI * 2); g.strokeStyle = hexA(C.coral, 0.5 * (1 - ph)); g.lineWidth = 4; g.stroke();
    }
    const s = 1 + 0.05 * Math.sin(t * 7);
    g.translate(cx, cy); g.scale(s, s);
    g.beginPath(); g.moveTo(0, -78); g.lineTo(88, 72); g.lineTo(-88, 72); g.closePath();
    g.fillStyle = C.coral; g.shadowColor = hexA(C.coral, 0.6); g.shadowBlur = 40; g.lineJoin = 'round'; g.lineWidth = 18; g.strokeStyle = C.coral; g.stroke(); g.fill(); g.shadowBlur = 0;
    g.fillStyle = C.navy; roundRect(g, -8, -30, 16, 62, 8); g.fill(); g.beginPath(); g.arc(0, 52, 10, 0, Math.PI * 2); g.fill();
  } else if (kind === 'call') {
    const shake = Math.sin(t * 55) * 4 * (Math.sin(t * 3.2) > 0.2 ? 1 : 0);
    g.translate(shake, 0);
    roundRect(g, L, y0, CW, 220, 44); g.fillStyle = 'rgba(255,255,255,0.08)'; g.fill(); g.strokeStyle = 'rgba(255,255,255,0.16)'; g.lineWidth = 2; g.stroke();
    const ax = L + 100, ay = y0 + 110;
    for (let k = 0; k < 2; k++) { const ph = (t * 1.2 + k / 2) % 1; g.beginPath(); g.arc(ax, ay, 56 + ph * 40, 0, Math.PI * 2); g.strokeStyle = hexA(C.coral, 0.5 * (1 - ph)); g.lineWidth = 3; g.stroke(); }
    g.beginPath(); g.arc(ax, ay, 56, 0, Math.PI * 2); g.fillStyle = C.steel; g.fill();
    g.fillStyle = C.white; g.font = font(800, 40); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('IT', ax, ay + 2); g.textAlign = 'left';
    g.font = font(700, 48); g.fillText('"IT Support"', L + 190, y0 + 88);
    g.font = font(500, 32); g.fillStyle = hexA(C.mist, 0.65); g.fillText('Incoming call...', L + 190, y0 + 142);
    g.textBaseline = 'alphabetic';
    const bx1 = R - 210, bx2 = R - 80, by = y0 + 110;
    g.beginPath(); g.arc(bx1, by, 46, 0, Math.PI * 2); g.fillStyle = C.coral; g.fill();
    g.save(); g.translate(bx1, by); g.rotate(Math.PI * 0.75); roundRect(g, -26, -9, 52, 18, 9); g.fillStyle = C.white; g.fill(); g.restore();
    g.beginPath(); g.arc(bx2, by, 46, 0, Math.PI * 2); g.fillStyle = hexA(C.mint, 0.35); g.fill();
    roundRect(g, bx2 - 26, by - 9, 52, 18, 9); g.fillStyle = hexA(C.white, 0.6); g.fill();
  } else if (kind === 'search') {
    const q = 'web designer near me';
    const n = Math.floor(clamp((t - 0.35) / 1.4) * q.length);
    roundRect(g, L, y0, CW, 96, 48); g.fillStyle = C.mist; g.fill();
    g.strokeStyle = C.navy; g.lineWidth = 6; g.beginPath(); g.arc(L + 60, y0 + 44, 17, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(L + 72, y0 + 57); g.lineTo(L + 86, y0 + 71); g.stroke();
    g.font = font(500, 42); g.fillStyle = C.navy; const typed = q.slice(0, n); g.fillText(typed, L + 116, y0 + 63);
    if (Math.floor(t * 2.5) % 2 === 0) { const cw = g.measureText(typed).width; g.fillRect(L + 120 + cw, y0 + 24, 4, 50); }
    // result rows that swap order (rankings moving)
    const sw = eInOutCubic(((t - 1.6) % 2.4) / 0.6) * (t > 1.6 ? 1 : 0);
    const rows = [0, 1];
    rows.forEach(i => {
      let slot = i; if (i < 2) slot = lerp(i, 1 - i, sw);
      const ry = y0 + 118 + slot * 56;
      g.globalAlpha = clamp(p * 1.4) * 0.9;
      roundRect(g, L + 20, ry, 44, 44, 12); g.fillStyle = i === 0 ? acc : 'rgba(255,255,255,0.18)'; g.fill();
      roundRect(g, L + 84, ry + 6, [520, 440, 600][i], 14, 7); g.fillStyle = 'rgba(255,255,255,0.28)'; g.fill();
      roundRect(g, L + 84, ry + 28, [360, 300, 400][i], 10, 5); g.fillStyle = 'rgba(255,255,255,0.14)'; g.fill();
      if (i < 2 && t > 1.6) { g.fillStyle = i === 0 ? C.coral : C.mint; g.font = font(800, 36); g.fillText(i === 0 ? '\u2193' : '\u2191', R - 60, ry + 36); }
    });
  } else if (kind === 'shield') {
    const cx = W / 2, cy = y0 + 115;
    for (let k = 0; k < 3; k++) { const ph = ((t * 0.7 + k / 3) % 1); g.beginPath(); g.arc(cx, cy, 80 + ph * 150, 0, Math.PI * 2); g.strokeStyle = hexA(acc, 0.4 * (1 - ph)); g.lineWidth = 3; g.stroke(); }
    g.translate(cx, cy);
    g.beginPath(); g.moveTo(0, -105); g.bezierCurveTo(50, -80, 80, -80, 90, -78); g.bezierCurveTo(92, 10, 60, 70, 0, 108); g.bezierCurveTo(-60, 70, -92, 10, -90, -78); g.bezierCurveTo(-80, -80, -50, -80, 0, -105); g.closePath();
    g.fillStyle = hexA(acc, 0.2); g.fill(); g.strokeStyle = acc; g.lineWidth = 8; g.shadowColor = hexA(acc, 0.6); g.shadowBlur = 30; g.stroke(); g.shadowBlur = 0;
    checkMark(g, 0, 4, 90, prog(t, 0.6, 0.5), acc, 12);
  }
  g.restore();
}

// ---------- scene types ----------
// Each scene type: prepare(scene, timing, ctx) -> state ; draw(g, t, state) where t is seconds since scene start.
// cue(i) = time (scene-relative) when the scene's line i starts.

const SCENES = {};

SCENES.hook = {
  prepare(s, tm, X) {
    const g = X.g;
    const lines = s.headline; // [[ [text, tone], ... ], ...]
    let size = s.size || (s.visual ? 124 : 150);
    const fits = sz => { g.font = font(800, sz); return lines.every(ln => ln.reduce((a, [tx]) => a + g.measureText(tx).width, 0) + (ln.length - 1) * 0 <= CW); };
    while (!fits(size) && size > 70) size -= 4;
    X.events.push(['hit', tm.abs(0)]);
    return { lines, size };
  },
  draw(g, t, st, s, X) {
    const { lines, size } = st;
    // kicker
    const kp = eOutBack(prog(t, 0, 0.35));
    g.save(); g.globalAlpha = 0.6 + 0.4 * kp; g.translate(0, (1 - kp) * 10);
    pill(g, L, 400, s.kicker, { bg: toneColor(s.kickerTone || X.accentName), fg: C.navy, dot: !!s.live, t });
    g.restore();
    // headline: visible from frame 1, settles with a punch
    let y = 480 + size * 0.92;
    lines.forEach((ln, i) => {
      const p = eOutCubic(prog(t, 0.03 * i, 0.4));
      const scale = 1 + 0.07 * (1 - eOutBack(prog(t, 0.03 * i, 0.45), 2.2));
      g.save();
      g.globalAlpha = 0.75 + 0.25 * p;
      g.translate(L, y); g.scale(scale, scale); g.translate(0, (1 - p) * 26);
      let x = 0; g.font = font(800, size);
      for (const [tx, tone] of ln) {
        g.fillStyle = toneColor(tone || 'white');
        g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 24; g.shadowOffsetY = 6;
        g.fillText(tx, x, 0); x += g.measureText(tx).width;
      }
      g.restore();
      y += size * 1.04;
    });
    // underline swipe under the headline
    const up = eInOutCubic(prog(t, 0.25, 0.5));
    roundRect(g, L, y - size * 0.62, 260 * up, 12, 6); g.fillStyle = toneColor(X.accentName); g.fill();
    // sub line
    if (s.sub) {
      const sp = eOutCubic(prog(t, 0.35, 0.5));
      g.save(); g.globalAlpha = sp; g.font = font(500, 48); g.fillStyle = hexA(C.mist, 0.82);
      let yy = y - size * 0.62 + 90;
      for (const ln of wrap(g, s.sub, CW)) { g.fillText(ln, L, yy + (1 - sp) * 20); yy += 64; }
      g.restore();
      y = yy + size * 0.62 - 20;
    }
    if (s.visual) { const vh = { closed: 200, price: 200, alert: 220, call: 220, search: 220, shield: 220 }[s.visual] || 220; hookVisual(g, t, s.visual, Math.min(y - size * 0.62 + 60, 1170 - vh), X); }
  },
};

SCENES.point = {
  // label, title, problem (text), fix (text), fixAt (line index)
  prepare(s, tm, X) {
    const fixAt = s.fixAt ?? (s.lines.length - 1);
    const tFix = tm.cue(fixAt);
    X.events.push(['whoosh', tm.abs(-0.2)], ['alert', tm.abs(0.15)], ['chime', tm.abs(tFix)]);
    return { tFix };
  },
  draw(g, t, st, s, X) {
    const { tFix } = st;
    const fixP = eOutBack(prog(t, tFix - 0.05, 0.45), 1.3);
    const fixed = t > tFix;
    // label chip
    const lp = eOutBack(prog(t, 0, 0.35));
    g.save(); g.globalAlpha = lp; g.translate(0, (1 - lp) * 16);
    pill(g, L, 400, s.label, { bg: fixed ? hexA(C.coral, 0.25) : C.coral, fg: fixed ? C.coral : C.navy });
    g.restore();
    // giant faint number
    g.save(); g.font = font(800, 420); g.fillStyle = hexA(fixed ? C.mint : C.coral, 0.07); g.textAlign = 'right';
    g.fillText(String(s.num ?? ''), R + 20, 760); g.restore();
    // title
    g.font = font(800, 76);
    const tl = wrap(g, s.title, CW);
    const tp = eOutCubic(prog(t, 0.05, 0.45));
    let y = 540;
    g.save(); g.globalAlpha = tp;
    tl.forEach(ln => { g.fillStyle = C.white; g.fillText(ln, L + (1 - tp) * 40, y); y += 86; });
    g.restore();
    // strike through the title when the fix lands
    if (fixed) {
      const sp = eInOutCubic(prog(t, tFix, 0.35));
      g.save(); g.strokeStyle = hexA(C.coral, 0.9); g.lineWidth = 9; g.lineCap = 'round';
      let yy = 540 - 27;
      tl.forEach((ln, i) => { g.font = font(800, 76); const w = g.measureText(ln).width; const k = clamp(sp * tl.length - i); if (k > 0) { g.beginPath(); g.moveTo(L, yy); g.lineTo(L + w * k, yy); g.stroke(); } yy += 86; });
      g.restore();
    }
    // problem card
    let cy = y + 10;
    if (s.problem) {
      const pp = eOutCubic(prog(t, 0.25, 0.45));
      g.font = font(500, 42); const pl = wrap(g, s.problem, CW - 140);
      const ch = 50 + pl.length * 54;
      g.save(); g.globalAlpha = pp * (fixed ? 0.55 : 1); g.translate(0, (1 - pp) * 30);
      roundRect(g, L, cy, CW, ch, 30); g.fillStyle = hexA(C.coral, 0.1); g.fill();
      g.strokeStyle = hexA(C.coral, 0.45); g.lineWidth = 2; g.stroke();
      crossMark(g, L + 58, cy + ch / 2, 34, prog(t, 0.4, 0.3), C.coral, 8);
      g.fillStyle = hexA(C.mist, 0.92); g.font = font(500, 42);
      pl.forEach((ln, i) => g.fillText(ln, L + 110, cy + 66 + i * 54));
      g.restore();
      cy += ch + 22;
    }
    // fix card
    if (t > tFix - 0.05) {
      g.font = font(600, 46); const fl = wrap(g, s.fix, CW - 80);
      const ch = 116 + fl.length * 58;
      g.save(); g.globalAlpha = clamp(fixP * 1.4); g.translate(0, (1 - fixP) * 120);
      roundRect(g, L, cy, CW, ch, 32); g.fillStyle = '#123a35'; g.fill();
      g.strokeStyle = hexA(C.mint, 0.8); g.lineWidth = 3; g.stroke();
      g.shadowColor = hexA(C.mint, 0.35); g.shadowBlur = 40; roundRect(g, L, cy, CW, ch, 32); g.stroke(); g.shadowBlur = 0;
      pill(g, L + 40, cy + 34, 'THE FIX', { bg: C.mint, fg: C.navy, size: 26, h: 50 });
      checkMark(g, R - 70, cy + 59, 50, prog(t, tFix + 0.15, 0.35), C.mint, 9);
      g.fillStyle = C.white; g.font = font(600, 46);
      fl.forEach((ln, i) => g.fillText(ln, L + 40, cy + 140 + i * 58));
      g.restore();
    }
  },
};

SCENES.checklist = {
  // title, items: [{text, at}] at = line index (default: aligned to the last N lines)
  prepare(s, tm, X) {
    const n = s.items.length, off = s.lines.length - n;
    const items = s.items.map((it, i) => ({ ...(typeof it === 'string' ? { text: it } : it), tAt: tm.cue((typeof it === 'object' && it.at != null) ? it.at : i + off) }));
    X.events.push(['whoosh', tm.abs(-0.2)]);
    items.forEach(it => X.events.push(['pop', tm.abs(it.tAt)], ['tick', tm.abs(it.tAt + 0.22)]));
    return { items };
  },
  draw(g, t, st, s, X) {
    const acc = toneColor(s.tone || X.accentName);
    const hp = eOutCubic(prog(t, 0, 0.4));
    let y = 400;
    if (s.label) { g.save(); g.globalAlpha = hp; pill(g, L, y, s.label, { bg: acc, fg: C.navy }); g.restore(); y += 100; }
    if (s.title) {
      g.save(); g.globalAlpha = hp; g.font = font(800, 72); g.fillStyle = C.white;
      for (const ln of wrap(g, s.title, CW)) { y += 78; g.fillText(ln, L + (1 - hp) * 30, y); }
      g.restore(); y += 50;
    }
    const n = st.items.length;
    const rowH = n >= 5 ? 112 : 132;
    const done = st.items.filter(it => t >= it.tAt).length;
    st.items.forEach((it, i) => {
      const p = eOutBack(prog(t, it.tAt - 0.08, 0.4), 1.4);
      const active = t >= it.tAt; const current = active && (i === done - 1);
      const ry = y + i * rowH;
      g.save(); g.globalAlpha = 0.28 + 0.72 * clamp(p);
      g.translate((1 - clamp(p)) * 40, 0);
      if (current) { roundRect(g, L - 20, ry - 8, CW + 40, rowH - 14, 26); g.fillStyle = hexA(acc, 0.09); g.fill(); }
      // box
      const bx = L + 34, by = ry + (rowH - 22) / 2;
      g.beginPath(); g.arc(bx, by, 30, 0, Math.PI * 2);
      if (active) { g.fillStyle = acc; g.fill(); checkMark(g, bx, by, 32, prog(t, it.tAt + 0.12, 0.3), C.navy, 7); }
      else { g.strokeStyle = hexA(C.mist, 0.35); g.lineWidth = 4; g.stroke(); }
      let fs = n >= 5 ? 52 : 56; g.font = font(700, fs); while (g.measureText(it.text).width > CW - 120 - (it.value ? 220 : 0) && fs > 34) { fs -= 2; g.font = font(700, fs); }
      g.font = font(active ? 700 : 600, fs); g.fillStyle = active ? C.white : hexA(C.mist, 0.6);
      g.textBaseline = 'middle'; g.fillText(it.text, L + 100, by + 3); g.textBaseline = 'alphabetic';
      if (it.value) { g.font = font(800, 56); g.fillStyle = acc; g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillText(it.value, R, by + 3); g.textAlign = 'left'; g.textBaseline = 'alphabetic'; }
      g.restore();
    });
  },
};

SCENES.rows = {
  // title, rows: [{label, detail, value, at}]
  prepare(s, tm, X) {
    const n = s.rows.length, off = s.lines.length - n;
    const rows = s.rows.map((r, i) => ({ ...r, tAt: tm.cue(r.at ?? i + off) }));
    X.events.push(['whoosh', tm.abs(-0.2)]); rows.forEach(r => X.events.push(['pop', tm.abs(r.tAt)]));
    return { rows };
  },
  draw(g, t, st, s, X) {
    const acc = toneColor(s.tone || X.accentName);
    const hp = eOutCubic(prog(t, 0, 0.4));
    let y = 400;
    if (s.label) { g.save(); g.globalAlpha = hp; pill(g, L, y, s.label, { bg: acc, fg: C.navy }); g.restore(); y += 90; }
    if (s.title) { g.save(); g.globalAlpha = hp; g.font = font(800, 72); g.fillStyle = C.white; for (const ln of wrap(g, s.title, CW)) { y += 80; g.fillText(ln, L, y); } g.restore(); y += 46; }
    const n = st.rows.length; const rh = n > 3 ? 160 : 190;
    const lastOn = st.rows.filter(r => t >= r.tAt).length - 1;
    st.rows.forEach((r, i) => {
      const p = eOutBack(prog(t, r.tAt - 0.06, 0.45), 1.3);
      if (p <= 0) return;
      const ry = y + i * (rh + 22);
      g.save(); g.globalAlpha = clamp(p * 1.3) * (i === lastOn ? 1 : 0.82); g.translate(0, (1 - p) * 60);
      roundRect(g, L, ry, CW, rh, 30); g.fillStyle = i === lastOn ? hexA(acc, 0.14) : 'rgba(255,255,255,0.05)'; g.fill();
      g.strokeStyle = i === lastOn ? hexA(acc, 0.7) : 'rgba(255,255,255,0.12)'; g.lineWidth = 2.5; g.stroke();
      let vs = r.value.length > 8 ? 54 : 68; g.font = font(800, vs); const vw = g.measureText(r.value).width; g.fillStyle = acc; g.textAlign = 'right'; g.fillText(r.value, R - 40, ry + rh / 2 + 22); g.textAlign = 'left';
      const avail = CW - 80 - vw - 30;
      g.font = font(700, 54); g.fillStyle = C.white; g.fillText(r.label, L + 40, ry + rh / 2 - (r.detail ? 8 : -18));
      if (r.detail) { let ds = 36; g.font = font(500, ds); while (g.measureText(r.detail).width > avail && ds > 24) { ds -= 1; g.font = font(500, ds); } g.fillStyle = hexA(C.mist, 0.7); g.fillText(r.detail, L + 40, ry + rh / 2 + 46); }
      g.restore();
    });
  },
};

SCENES.compare = {
  // a: {label, text}, b: {label, text}, bAt line index
  prepare(s, tm, X) {
    const tB = tm.cue(s.bAt ?? 1);
    X.events.push(['whoosh', tm.abs(-0.2)], ['alert', tm.abs(0.1)], ['chime', tm.abs(tB)]);
    return { tB };
  },
  draw(g, t, st, s, X) {
    const { tB } = st;
    const ap = eOutBack(prog(t, 0, 0.45), 1.3); const bp = eOutBack(prog(t, tB - 0.05, 0.5), 1.2);
    const flipped = t >= tB;
    // card A
    g.font = font(800, 66); const al = wrap(g, s.a.text, CW - 80);
    const ah = 140 + al.length * 78;
    let y = 400;
    g.save(); g.globalAlpha = clamp(ap) * (flipped ? 0.5 : 1); g.translate(0, (1 - ap) * 40);
    roundRect(g, L, y, CW, ah, 34); g.fillStyle = hexA(C.coral, 0.1); g.fill(); g.strokeStyle = hexA(C.coral, 0.5); g.lineWidth = 2.5; g.stroke();
    pill(g, L + 40, y + 36, s.a.label || 'MYTH', { bg: C.coral, fg: C.navy, size: 28, h: 54 });
    g.font = font(800, 66); g.fillStyle = C.white;
    al.forEach((ln, i) => g.fillText(ln, L + 40, y + 160 + i * 78));
    if (flipped) {
      const sp = eInOutCubic(prog(t, tB, 0.35)); g.strokeStyle = C.coral; g.lineWidth = 9; g.lineCap = 'round';
      al.forEach((ln, i) => { const w = g.measureText(ln).width; const k = clamp(sp * al.length - i); if (k > 0) { g.beginPath(); g.moveTo(L + 40, y + 136 + i * 78); g.lineTo(L + 40 + w * k, y + 136 + i * 78); g.stroke(); } });
    }
    g.restore();
    // card B
    if (t > tB - 0.05) {
      y += ah + 30;
      g.font = font(600, 52); const bl = wrap(g, s.b.text, CW - 80);
      const bh = 150 + bl.length * 66;
      g.save(); g.globalAlpha = clamp(bp * 1.3); g.translate(0, (1 - bp) * 120);
      roundRect(g, L, y, CW, bh, 34); g.fillStyle = '#123a35'; g.fill(); g.strokeStyle = hexA(C.mint, 0.8); g.lineWidth = 3; g.stroke();
      pill(g, L + 40, y + 36, s.b.label || 'TRUTH', { bg: C.mint, fg: C.navy, size: 28, h: 54 });
      checkMark(g, R - 70, y + 63, 50, prog(t, tB + 0.15, 0.35), C.mint, 9);
      g.fillStyle = C.white; g.font = font(600, 52);
      bl.forEach((ln, i) => g.fillText(ln, L + 40, y + 160 + i * 66));
      g.restore();
    }
  },
};

SCENES.news = {
  // source, date, headline, facts: [{text, at}], tone
  prepare(s, tm, X) {
    const facts = (s.facts || []).map((f, i) => ({ ...(typeof f === 'string' ? { text: f } : f), tAt: tm.cue((typeof f === 'object' && f.at != null) ? f.at : i + 1) }));
    X.events.push(['whoosh', tm.abs(-0.2)]); facts.forEach(f => X.events.push(['pop', tm.abs(f.tAt)]));
    return { facts };
  },
  draw(g, t, st, s, X) {
    const acc = toneColor(s.tone || X.accentName);
    const p0 = eOutBack(prog(t, 0, 0.4));
    let y = 400;
    g.save(); g.globalAlpha = p0;
    const a = pill(g, L, y, s.source, { bg: acc, fg: C.navy, size: 28, h: 54 });
    if (s.date) pill(g, L + a.w + 16, y, s.date, { bg: 'rgba(255,255,255,0.1)', fg: C.mist, size: 28, h: 54, weight: 600 });
    g.restore();
    y += 100;
    // headline card with accent bar
    g.font = font(700, 62); const hl = wrap(g, s.headline, CW - 50);
    const hp = eOutCubic(prog(t, 0.08, 0.5));
    g.save(); g.globalAlpha = hp;
    roundRect(g, L, y, 10, hl.length * 76 + 10, 5); g.fillStyle = acc; g.fill();
    g.fillStyle = C.white;
    hl.forEach((ln, i) => g.fillText(ln, L + 40 + (1 - hp) * 30, y + 60 + i * 76));
    g.restore();
    y += hl.length * 76 + 60;
    // facts
    for (const f of st.facts) {
      const fp = eOutBack(prog(t, f.tAt - 0.06, 0.4), 1.3);
      g.font = font(600, 46); const fl = wrap(g, f.text, CW - 110);
      const fh = 50 + fl.length * 58;
      if (fp > 0) {
        g.save(); g.globalAlpha = clamp(fp * 1.3); g.translate((1 - fp) * 50, 0);
        roundRect(g, L, y, CW, fh, 26); g.fillStyle = 'rgba(255,255,255,0.06)'; g.fill();
        g.beginPath(); g.arc(L + 50, y + 54, 13, 0, Math.PI * 2); g.fillStyle = acc; g.fill();
        g.fillStyle = hexA(C.mist, 0.95);
        fl.forEach((ln, i) => g.fillText(ln, L + 90, y + 70 + i * 58));
        g.restore();
      }
      y += fh + 18;
    }
  },
};

SCENES.outro = {
  // cta, url, tagline, followAt (line index, optional)
  prepare(s, tm, X) {
    const tF = s.followAt != null ? tm.cue(s.followAt) : null;
    X.events.push(['whoosh', tm.abs(-0.2)], ['chime', tm.abs(0.35)]);
    if (tF != null) X.events.push(['click', tm.abs(tF + 0.45)], ['chime', tm.abs(tF + 0.5)]);
    return { tF };
  },
  draw(g, t, st, s, X) {
    const cx = W / 2;
    // ridge mark drawing in
    const mp = eInOutCubic(prog(t, 0, 0.8));
    g.save(); g.strokeStyle = C.sky; g.lineWidth = 10; g.lineCap = 'round'; g.lineJoin = 'round';
    const pts = [[-150, 40], [-80, -40], [-30, 10], [40, -80], [150, 40]];
    g.beginPath(); g.moveTo(cx + pts[0][0], 540 + pts[0][1]);
    const segs = pts.length - 1; const upto = mp * segs;
    for (let i = 1; i <= segs; i++) {
      const k = clamp(upto - (i - 1)); if (k <= 0) break;
      g.lineTo(cx + lerp(pts[i - 1][0], pts[i][0], k), 540 + lerp(pts[i - 1][1], pts[i][1], k));
    }
    g.shadowColor = hexA(C.sky, 0.6); g.shadowBlur = 30; g.stroke(); g.restore();
    const np = eOutBack(prog(t, 0.15, 0.5), 1.5);
    g.save(); g.globalAlpha = clamp(np); g.textAlign = 'center';
    g.translate(cx, 720); g.scale(0.85 + 0.15 * np, 0.85 + 0.15 * np);
    g.font = font(800, 104); g.fillStyle = C.white; g.fillText('NM Creatives', 0, 0); g.restore();
    const tp = eOutCubic(prog(t, 0.3, 0.5));
    g.save(); g.globalAlpha = tp; g.textAlign = 'center'; g.font = font(500, 40); g.fillStyle = hexA(C.mist, 0.7);
    g.fillText(s.tagline || 'Websites  ·  Branding  ·  Copy', cx, 800); g.restore();
    // CTA button
    const bp = eOutBack(prog(t, 0.35, 0.5), 1.8);
    if (bp > 0) {
      const pulse = 1 + 0.025 * Math.sin(Math.max(0, t - 1) * 5);
      g.save(); g.translate(cx, 940); g.scale(bp * pulse, bp * pulse);
      g.font = font(700, 50); const tw = g.measureText(s.cta || 'Book a free call').width + 120;
      g.shadowColor = hexA(C.mint, 0.55); g.shadowBlur = 50;
      roundRect(g, -tw / 2, -55, tw, 110, 55); g.fillStyle = C.mint; g.fill(); g.shadowBlur = 0;
      g.fillStyle = C.navy; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s.cta || 'Book a free call', 0, 3);
      g.restore();
    }
    const up = eOutCubic(prog(t, 0.6, 0.5));
    g.save(); g.globalAlpha = up; g.textAlign = 'center'; g.font = font(700, 54); g.fillStyle = C.sky; g.fillText(s.url || 'nmcreatives.com', cx, 1068); g.restore();
    // follow pill
    if (st.tF != null) {
      const fp = eOutBack(prog(t, st.tF, 0.4), 1.8);
      const clicked = t > st.tF + 0.45;
      if (fp > 0) {
        g.save(); g.translate(cx, 1150); g.scale(fp, fp);
        const label = clicked ? 'Following' : 'Follow';
        g.font = font(700, 40); const tw = g.measureText(label).width + (clicked ? 140 : 100);
        roundRect(g, -tw / 2, -38, tw, 76, 38);
        if (clicked) { g.strokeStyle = C.mint; g.lineWidth = 4; g.stroke(); g.fillStyle = C.mint; }
        else { g.fillStyle = C.sky; g.fill(); g.fillStyle = C.navy; }
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, clicked ? 20 : 0, 2);
        if (clicked) checkMark(g, -tw / 2 + 48, 0, 34, prog(t, st.tF + 0.45, 0.3), C.mint, 6);
        g.restore();
      }
    }
  },
};

// ---------- captions ----------
function drawCaption(g, t, timings, X) {
  const lines = timings.lines;
  let cur = null;
  for (const ln of lines) if (t >= ln.start - 0.12) cur = ln;
  if (!cur) return;
  const next = lines[lines.indexOf(cur) + 1];
  const fadeOutAt = next ? Math.min(cur.end + 0.6, next.start - 0.12) : cur.end + 0.9;
  const inP = eOutCubic(prog(t, cur.start - 0.12, 0.18));
  const outP = 1 - eOutCubic(prog(t, fadeOutAt, 0.16));
  const alpha = Math.min(inP, outP);
  if (alpha <= 0.01) return;
  const hi = toneColor(cur.tone || X.accentName);
  let size = 58, lineH = 74; const maxW = 820; g.font = font(700, size);
  { const all = cur.words.map(w => w.w).join(' '); if (g.measureText(all).width > maxW * 2.85) { size = 50; lineH = 64; g.font = font(700, size); } }
  // layout words into lines
  const space = g.measureText(' ').width * 1.35;
  const rows = [[]]; let rw = 0;
  for (const w of cur.words) {
    const ww = g.measureText(w.w).width;
    if (rw + ww > maxW && rows[rows.length - 1].length) { rows.push([]); rw = 0; }
    rows[rows.length - 1].push({ ...w, ww }); rw += ww + space;
  }
  const baseY = Math.max(1270, 1340 - (rows.length - 1) * lineH / 2) + (1 - inP) * 16;
  g.save(); g.globalAlpha = alpha;
  rows.forEach((row, ri) => {
    const total = row.reduce((a, w) => a + w.ww, 0) + space * (row.length - 1);
    let x = W / 2 - total / 2; const y = baseY + ri * lineH;
    for (const w of row) {
      const spoken = t >= w.end, speaking = t >= w.start && t < w.end;
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 16; g.shadowOffsetY = 3;
      if (speaking) {
        const k = eOutBack(prog(t, w.start, 0.12), 2);
        g.translate(x + w.ww / 2, y - size * 0.35); g.scale(1 + 0.04 * k, 1 + 0.04 * k); g.translate(-(x + w.ww / 2), -(y - size * 0.35));
        g.fillStyle = hi;
      } else g.fillStyle = spoken ? C.white : 'rgba(255,255,255,0.38)';
      g.fillText(w.w, x, y);
      g.restore();
      x += w.ww + space;
    }
  });
  g.restore();
}

// ---------- main ----------
async function main() {
  const reelDir = path.resolve(process.argv[2]);
  const args = process.argv.slice(3);
  const spec = JSON.parse(fs.readFileSync(path.join(reelDir, 'reel.json'), 'utf8'));
  const timings = JSON.parse(fs.readFileSync(path.join(reelDir, 'build/timings.json'), 'utf8'));
  const seed = hashStr(spec.id);
  const canvas = createCanvas(W, H), g = canvas.getContext('2d');
  const layerA = createCanvas(W, H), gA = layerA.getContext('2d');
  const ridges = makeRidges(seed), grain = makeGrain(seed + 7), vignette = makeVignette();
  const accentName = spec.accent || 'sky';
  const X = { g, events: [], accentName, seed };

  // prepare scenes
  const scenes = spec.scenes.map((s, i) => {
    const st = timings.scenes[i];
    const lineStarts = timings.lines.filter(l => l.scene === i).map(l => l.start - st.start_visual);
    const tm = { cue: k => lineStarts[Math.min(k, lineStarts.length - 1)], abs: dt => st.start_visual + dt };
    const type = SCENES[s.type]; if (!type) throw new Error('unknown scene ' + s.type);
    const state = type.prepare(s, tm, X);
    return { s, st, type, state };
  });
  scenes.slice(1).forEach(sc => X.events.push(['whoosh', sc.st.start_visual - 0.12]));
  const total = timings.total;
  const r = rng(seed + 3);
  const dust = Array.from({ length: 46 }, () => ({ x: r() * W, y: r() * H, s: 1 + r() * 2.6, v: 8 + r() * 22, a: 0.08 + r() * 0.22, ph: r() * 6 }));

  function drawBackground(t) {
    const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0a1620'); bg.addColorStop(0.55, C.navy); bg.addColorStop(1, '#122a38');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const acc = toneColor(accentName);
    const gx = W * 0.5 + Math.sin(t * 0.35) * 220, gy = 700 + Math.cos(t * 0.28) * 160;
    let gr = g.createRadialGradient(gx, gy, 0, gx, gy, 760); gr.addColorStop(0, hexA(acc, 0.16)); gr.addColorStop(1, hexA(acc, 0));
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    const hx = W * 0.2 + Math.cos(t * 0.22) * 160, hy = 1350;
    gr = g.createRadialGradient(hx, hy, 0, hx, hy, 700); gr.addColorStop(0, hexA(C.steel, 0.14)); gr.addColorStop(1, hexA(C.steel, 0));
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // dust
    for (const d of dust) {
      const y = ((d.y - d.v * t) % H + H) % H; const x = d.x + Math.sin(t * 0.6 + d.ph) * 14;
      g.globalAlpha = d.a * (0.6 + 0.4 * Math.sin(t * 1.3 + d.ph)); g.fillStyle = C.mist;
      g.beginPath(); g.arc(x, y, d.s, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    // ridgelines (slow drift)
    g.drawImage(ridges, -160 + Math.sin(t * 0.15) * 60 - t * 4, H - 700 + 40);
  }

  function drawHeader(t) {
    g.save();
    g.font = font(700, 28); g.fillStyle = hexA(C.mist, 0.85); g.fillText('NM CREATIVES', L, 290);
    g.font = font(600, 26); g.fillStyle = hexA(C.mist, 0.55); g.textAlign = 'right'; g.fillText(spec.series || 'QUICK TIPS', R, 290); g.textAlign = 'left';
    roundRect(g, L, 314, CW, 6, 3); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fill();
    roundRect(g, L, 314, Math.max(6, CW * clamp(t / total)), 6, 3); g.fillStyle = toneColor(accentName); g.fill();
    g.restore();
  }

  function drawSceneContent(ctx, sc, t) {
    const lt = t - sc.st.start_visual;
    const dur = sc.st.end_visual - sc.st.start_visual;
    const push = 1 + 0.025 * eInOutCubic(lt / Math.max(dur, 0.1));
    ctx.save(); ctx.translate(W / 2, 800); ctx.scale(push, push); ctx.translate(-W / 2, -800);
    sc.type.draw(ctx, lt, sc.state, sc.s, X);
    if (sc.s.foot) { ctx.save(); ctx.globalAlpha = eOutCubic(prog(lt, 0.6, 0.5)) * 0.6; ctx.font = font(500, 28); ctx.fillStyle = C.mist; ctx.fillText(sc.s.foot, L, 1192); ctx.restore(); }
    ctx.restore();
  }

  const TR = 0.30; // transition seconds, centred on each scene boundary
  function frame(t, { captions = true } = {}) {
    drawBackground(t);
    drawHeader(t);
    let sx = 0, sy = 0;
    if (t < 0.3) { const k = 1 - t / 0.3; sx = Math.sin(t * 90) * 10 * k; sy = Math.cos(t * 77) * 8 * k; }
    g.save(); g.translate(sx, sy);
    let drawn = false;
    for (let i = 0; i + 1 < scenes.length; i++) {
      const B = scenes[i].st.end_visual;
      if (t >= B - TR / 2 && t < B + TR / 2) {
        const k = eInOutCubic((t - (B - TR / 2)) / TR);
        layer(scenes[i], t, -k, 1 - k);
        layer(scenes[i + 1], t, 1 - k, k);
        drawn = true; break;
      }
    }
    if (!drawn) {
      let idx = scenes.findIndex(sc => t >= sc.st.start_visual && t < sc.st.end_visual); if (idx < 0) idx = scenes.length - 1;
      drawSceneContent(g, scenes[idx], t);
    }
    g.restore();
    if (captions) drawCaption(g, t, timings, X);
    if (t < 0.14) { g.fillStyle = hexA(toneColor(accentName), 0.12 * (1 - t / 0.14)); g.fillRect(0, 0, W, H); }
    g.drawImage(vignette, 0, 0);
    g.save(); g.globalAlpha = 0.07; g.globalCompositeOperation = 'overlay';
    g.drawImage(grain[Math.floor(t * 30) % grain.length], 0, 0, W, H); g.restore();
  }

  // off: -1..1 fraction of 260px vertical travel, op: opacity
  function layer(sc, t, off, op) {
    if (op <= 0.01) return;
    gA.clearRect(0, 0, W, H);
    drawSceneContent(gA, sc, t);
    g.save(); g.globalAlpha = op;
    const blur = Math.round(Math.abs(off) * 22);
    if (blur > 1) g.filter = `blur(${blur}px)`;
    g.drawImage(layerA, 0, off * 260);
    g.restore();
  }

  const build = path.join(reelDir, 'build'); fs.mkdirSync(build, { recursive: true });

  if (args[0] === '--stills') {
    const dir = path.join(build, 'stills'); fs.mkdirSync(dir, { recursive: true });
    for (const ts of args[1].split(',').map(Number)) {
      frame(ts); fs.writeFileSync(path.join(dir, `t${ts.toFixed(2)}.png`), await canvas.encode('png'));
    }
    return;
  }
  {
    // cover: the settled hook, no captions, no flash
    const ct = Math.max(1.2, scenes[0].st.end_visual - 0.45);
    frame(ct, { captions: false });
    fs.writeFileSync(path.join(reelDir, 'cover.png'), await canvas.encode('png'));
    if (args[0] === '--cover') return;
  }

  const nFrames = Math.ceil(total * FPS);
  const out = path.join(build, 'video.mp4');
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.2',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const t0 = Date.now();
  for (let f = 0; f < nFrames; f++) {
    frame(f / FPS);
    const data = g.getImageData(0, 0, W, H).data;
    if (!ff.stdin.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength))) await new Promise(r => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await new Promise((res, rej) => ff.on('close', c => c === 0 ? res() : rej(new Error('ffmpeg ' + c))));
  X.events.sort((a, b) => a[1] - b[1]);
  fs.writeFileSync(path.join(build, 'events.json'), JSON.stringify(X.events.filter(e => e[1] >= 0 && e[1] < total)));
  console.log(`${spec.id}: ${nFrames} frames in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch(e => { console.error(e); process.exit(1); });
