// Draws every profile card as an animated SVG (dark + light) into profile/cards/ and writes README.md.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const require = createRequire(import.meta.url);
const dir = new URL('./', import.meta.url);
const root = new URL('../', dir);
const config = JSON.parse(await readFile(new URL('config.json', dir), 'utf8'));
const MODES = ['dark', 'light'];

// ---------- layout system ----------
// Everything is drawn on a 1280-wide grid. Every card uses the same padding and header.
// Side-by-side cards sit on wider transparent canvases so that, at 50% / 25% width with
// no whitespace between them, the gap between cards equals GAP on the same grid.
const W = 1280;
const P = 48; // inner padding
const GAP = 24; // gap between side-by-side cards
const HALF = (W - GAP) / 2; // 628
const QUARTER = (W - 3 * GAP) / 4; // 302
const HEAD_Y = 62; // header baseline
const BODY_Y = 104; // content starts here

// ---------- data ----------
const dataFile = new URL('data/github.json', dir);
const sample = !existsSync(dataFile);
const data = sample ? sampleData() : JSON.parse(await readFile(dataFile, 'utf8'));

function sampleData() {
  const rnd = rng(7);
  const days = [];
  const end = new Date();
  for (let i = 370; i >= 0; i--) {
    const d = new Date(end.getTime() - i * 864e5);
    days.push({ date: d.toISOString().slice(0, 10), count: rnd() < 0.3 ? 0 : Math.floor(rnd() * 12) });
  }
  return {
    stats: { commits: 640, prs: 32, issues: 4, stars: 3, repos: 36, followers: 24 },
    languages: { TypeScript: { size: 50 }, JavaScript: { size: 30 }, Vue: { size: 10 }, CSS: { size: 6 }, HTML: { size: 4 } },
    calendar: { total: days.reduce((a, d) => a + d.count, 0), days },
  };
}

// ---------- helpers ----------
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r1 = (n) => Math.round(n * 10) / 10;
const fmt = (n) => n.toLocaleString('en-US');
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a, b, t) => '#' + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
function ramp(stops, n) {
  return Array.from({ length: n }, (_, i) => {
    const p = (i / (n - 1)) * (stops.length - 1);
    const k = Math.min(Math.floor(p), stops.length - 2);
    return mix(stops[k], stops[k + 1], p - k);
  });
}
function wrap(text, max) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const cur = lines[lines.length - 1];
    if ((cur + ' ' + word).trim().length > max) lines.push(word);
    else lines[lines.length - 1] = (cur + ' ' + word).trim();
  }
  return lines;
}

// ---------- fonts (the portfolio's: Archivo, Instrument Sans, Geist Mono) ----------
const fontFile = (pkg, w) => readFile(require.resolve(`@fontsource/${pkg}/files/${pkg}-latin-${w}-normal.woff2`));
const FONTS = {
  display: { family: 'Archivo', cls: 'fd', fallback: "'Arial Black',system-ui,sans-serif", files: { 800: await fontFile('archivo', 800) } },
  sans: { family: 'Instrument Sans', cls: 'fs', fallback: 'system-ui,-apple-system,Segoe UI,sans-serif', files: { 400: await fontFile('instrument-sans', 400), 600: await fontFile('instrument-sans', 600) } },
  mono: { family: 'Geist Mono', cls: 'fm', fallback: 'ui-monospace,SFMono-Regular,Menlo,monospace', files: { 400: await fontFile('geist-mono', 400), 600: await fontFile('geist-mono', 600) } },
};
// Rough advance widths, used only to place things next to proportional text.
const width = { display: (s, size) => s.length * size * 0.6, sans: (s, size) => s.length * size * 0.5, mono: (s, size) => s.length * size * 0.6 };

// ---------- icons ----------
const LINE_ICONS = {
  cloud: '<path d="M7 18h10.5a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.3 9.1 4.5 4.5 0 0 0 7 18z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/>',
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10.5V17M8 7.2v.1M12 17v-6.5M12 13.5a2.8 2.8 0 0 1 5.6 0V17"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5 12 13l8.5-6.5"/>',
};
function icon(name, x, y, size, color) {
  const s = size / 24;
  if (name.startsWith('line:')) {
    return `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${LINE_ICONS[name.slice(5)]}</g>`;
  }
  const si = simpleIcons['si' + name[0].toUpperCase() + name.slice(1)];
  if (!si) return icon('line:globe', x, y, size, color);
  return `<path transform="translate(${x} ${y}) scale(${s})" fill="${color}" d="${si.path}"/>`;
}

// ---------- card + animation ----------
// Every card loops: build, hold, clear, build again. Elements carry their own delay so
// the build ripples. With reduced motion (or a renderer without CSS animation) the base
// styles show the finished card.
const PERIOD = 12;
class Card {
  constructor(w, h, mode, title, { canvas = w, offset = 0 } = {}) {
    Object.assign(this, { w, h, mode, title, canvas, offset, c: config.colors[mode], delays: new Set() });
    this.used = { display: '', sans: '', mono: '' };
  }
  d(sec) {
    const k = Math.round(sec * 20);
    this.delays.add(k);
    return `d${k}`;
  }
  // <text> in one of the three fonts. opts: x, y, size, font, weight, fill, anchor, cls, ls (letter-spacing)
  text(str, { x, y, size, font = 'sans', weight, fill = this.c.text, anchor, cls = '', ls }) {
    this.used[font] += str;
    const attrs = [
      `class="${FONTS[font].cls}${cls ? ' ' + cls : ''}"`, `x="${r1(x)}"`, `y="${r1(y)}"`, `font-size="${size}"`, `fill="${fill}"`,
      weight ? `font-weight="${weight}"` : '', anchor ? `text-anchor="${anchor}"` : '', ls ? `letter-spacing="${ls}"` : '',
    ].filter(Boolean);
    return `<text ${attrs.join(' ')} xml:space="preserve">${esc(str)}</text>`;
  }
  // The shared section header: accent square, uppercase label, caption on the right.
  header(label, caption) {
    const { c, w } = this;
    let s = `<rect class="p ${this.d(0)}" x="${P}" y="${HEAD_Y - 15}" width="15" height="15" rx="3.5" fill="${c.accent}"/>`;
    s += this.text(label.toUpperCase(), { x: P + 28, y: HEAD_Y, size: 19, font: 'display', weight: 800, ls: 2.4, cls: `f ${this.d(0.1)}` });
    if (caption) s += this.text(caption, { x: w - P, y: HEAD_Y, size: 16, font: 'mono', fill: c.muted, anchor: 'end', cls: `f ${this.d(0.2)}` });
    return s;
  }
  async svg(body) {
    const { w, h, c, canvas, offset } = this;
    let css = '';
    for (const [key, f] of Object.entries(FONTS)) {
      const chars = [...new Set(this.used[key])].join('');
      if (chars) for (const [weight, buf] of Object.entries(f.files)) {
        const sub = await subsetFont(buf, chars + ' ', { targetFormat: 'woff2' });
        css += `@font-face{font-family:'${f.family}';font-weight:${weight};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`;
      }
      css += `.${f.cls}{font-family:'${f.family}',${f.fallback}}`;
    }
    css +=
      `.p,.f,.dr,.fl,.dim,.sw,.ln{animation-duration:${PERIOD}s;animation-iteration-count:infinite;animation-fill-mode:both;animation-timing-function:cubic-bezier(.22,1,.36,1);transform-box:fill-box;transform-origin:center}` +
      `.p{animation-name:p}.f{animation-name:f}.dr{animation-name:dr}.fl{animation-name:fl}.dim{animation-name:dim}.sw{animation-name:sw;opacity:0}.ln{animation-name:ln}` +
      `@keyframes p{0%{opacity:0;transform:scale(.2)}4%{opacity:1;transform:scale(1.15)}6.5%{transform:scale(1)}84%{opacity:1;transform:scale(1)}90%,100%{opacity:0;transform:scale(.2)}}` +
      `@keyframes f{0%{opacity:0;transform:translateY(6px)}5%{opacity:1;transform:none}86%{opacity:1;transform:none}92%,100%{opacity:0}}` +
      `@keyframes dr{0%{opacity:0;transform:translateY(-60px)}5%{opacity:1;transform:translateY(2px)}7%{transform:none}84%{opacity:1;transform:none}90%,100%{opacity:0;transform:translateY(16px)}}` +
      `@keyframes fl{0%{opacity:0;transform:scaleX(0)}5%{opacity:1;transform:scaleX(1.04)}7%{transform:scaleX(1)}84%{opacity:1;transform:scaleX(1)}90%,100%{opacity:0;transform:scaleX(0)}}` +
      `@keyframes dim{0%{opacity:0}4%{opacity:.9}24%{opacity:.9}30%{opacity:.3}84%{opacity:.3}90%,100%{opacity:0}}` +
      `@keyframes sw{0%,30%{opacity:0;transform:translateX(0)}31%{opacity:1}44%{opacity:1;transform:translateX(960px)}45%,100%{opacity:0;transform:translateX(960px)}}` +
      `@keyframes ln{0%{stroke-dashoffset:var(--l)}20%{stroke-dashoffset:0}86%{stroke-dashoffset:0;opacity:1}92%,100%{opacity:0;stroke-dashoffset:0}}` +
      `@media (prefers-reduced-motion:reduce){*{animation:none!important}}` +
      [...this.delays].sort((a, b) => a - b).map((k) => `.d${k}{animation-delay:${k / 20}s}`).join('');
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${h}" viewBox="0 0 ${canvas} ${h}" role="img" aria-label="${esc(this.title)}">` +
      `<title>${esc(this.title)}</title><style>${css}</style><g transform="translate(${offset} 0)">` +
      `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="16" fill="${c.card}" stroke="${c.border}"/>` +
      body +
      `</g></svg>`
    );
  }
}
const sampleNote = (caption) => (sample ? `${caption} · sample data` : caption);

// ---------- 5x7 pixel font ----------
const PIXEL = {
  A: '.###.#...##...#######...##...##...#', B: '####.#...##...#####.#...##...#####.', C: '.###.#...##....#....#....#...#.###.',
  D: '####.#...##...##...##...##...#####.', E: '######....#....####.#....#....#####', F: '######....#....####.#....#....#....',
  G: '.###.#...##....#.####...##...#.###.', H: '#...##...##...#######...##...##...#', I: '#####..#....#....#....#....#..#####',
  J: '..###...#....#....#....#.#..#..##..', K: '#...##..#.#.#..##...#.#..#..#.#...#', L: '#....#....#....#....#....#....#####',
  M: '#...###.###.#.##.#.##...##...##...#', N: '#...###..##.#.##..###...##...##...#', O: '.###.#...##...##...##...##...#.###.',
  P: '####.#...##...#####.#....#....#....', Q: '.###.#...##...##...##.#.##..#..##.#', R: '####.#...##...#####.#.#..#..#.#...#',
  S: '.###.#...##.....###.....##...#.###.', T: '#####..#....#....#....#....#....#..', U: '#...##...##...##...##...##...#.###.',
  V: '#...##...##...##...##...#.#.#...#..', W: '#...##...##...##.#.##.#.##.#..#.#.', X: '#...##...#.#.#...#...#.#.#...##...#',
  Y: '#...##...#.#.#...#....#....#....#..', Z: '#####....#...#...#...#...#....#####', ' ': '.'.repeat(35),
};

// ---------- cards ----------
async function header(mode) {
  const H = 440;
  const card = new Card(W, H, mode, `${config.fullName}, ${config.role}, ${config.location}`);
  const { c } = card;
  let body = '';

  // Face: the photo redrawn as a 40x40 grid in 7 shades of the accent.
  const N = 40, cell = 9, sq = 7.4, fx = P, fy = (H - N * cell) / 2;
  const { data: px } = await sharp(fileURLToPath(new URL(config.avatar, dir))).resize(N, N, { fit: 'cover' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const lums = [];
  for (let i = 0; i < N * N; i++) {
    const [r, g, b, a] = px.subarray(i * 4, i * 4 + 4);
    lums.push(a < 128 ? null : 0.2126 * r + 0.7152 * g + 0.0722 * b);
  }
  const sorted = lums.filter((l) => l !== null).sort((a, b) => a - b);
  const level = (l) => Math.min(6, Math.floor((sorted.findIndex((v) => v >= l) / sorted.length) * 7));
  // Dark mode: bright pixels glow. Light mode: dark pixels are deep green. Either way it reads as a face.
  const shades = mode === 'dark' ? ramp(['#0d3323', '#1fd47f', '#c9ffe4'], 7) : ramp(['#063a22', '#1fb86c', '#d3f3e2'], 7);
  for (let i = 0; i < N * N; i++) {
    const x = fx + (i % N) * cell, y = fy + Math.floor(i / N) * cell;
    const fill = lums[i] === null ? c.squares[0] : shades[level(lums[i])];
    body += `<rect class="p ${card.d(((i % N) + Math.floor(i / N)) * 0.022)}" x="${r1(x)}" y="${r1(y)}" width="${sq}" height="${sq}" rx="1.6" fill="${fill}"/>`;
  }

  // Name on a contribution grid, right column.
  const gx = fx + N * cell + 48, gw = W - P - gx;
  const letters = config.name.toUpperCase().slice(0, 8).split('');
  const nameCols = letters.length * 6 - 1;
  const cols = nameCols + 6, rows = 11;
  const gc = gw / cols, gs = gc * 0.78, gy = fy;
  const on = new Set();
  letters.forEach((ch, li) => {
    const p = PIXEL[ch] ?? PIXEL[' '];
    for (let k = 0; k < 35; k++) if (p[k] === '#') on.add(`${3 + li * 6 + (k % 5)},${2 + Math.floor(k / 5)}`);
  });
  const rand = rng(42);
  let clip = '';
  for (let col = 0; col < cols; col++) {
    for (let row = 0; row < rows; row++) {
      const x = r1(gx + col * gc), y = r1(gy + row * gc), s = r1(gs);
      const lv = rand() < 0.35 ? 0 : 1 + Math.floor(rand() * 3);
      body += `<rect class="dim ${card.d(col * 0.02 + row * 0.03)}" opacity=".3" x="${x}" y="${y}" width="${s}" height="${s}" rx="3" fill="${c.squares[lv]}"/>`;
      if (on.has(`${col},${row}`)) {
        body += `<rect class="p ${card.d(1.4 + col * 0.045 + row * 0.01)}" x="${x}" y="${y}" width="${s}" height="${s}" rx="3" fill="${c.squares[4]}"/>`;
        clip += `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="3"/>`;
      }
    }
  }
  body +=
    `<defs><clipPath id="nm">${clip}</clipPath><linearGradient id="sg" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>` +
    `<g clip-path="url(#nm)"><rect class="sw" x="${r1(gx - 160)}" y="${r1(gy)}" width="140" height="${r1(rows * gc)}" fill="url(#sg)"/></g>`;

  // Text block, bottom-aligned with the face.
  const bottom = fy + N * cell;
  body += card.text(config.role, { x: gx, y: bottom - 76, size: 44, font: 'display', weight: 800, ls: -0.5, cls: `f ${card.d(2.2)}` });
  body += card.text(config.roleLine, { x: gx, y: bottom - 36, size: 21, font: 'sans', weight: 600, fill: c.accent, cls: `f ${card.d(2.45)}` });
  body += card.text(`${config.location}  ·  ${config.fullName}`, { x: gx, y: bottom - 2, size: 16, font: 'mono', fill: c.muted, cls: `f ${card.d(2.7)}` });
  return card.svg(body);
}

async function about(mode) {
  const items = config.about;
  const lh = 54, top = BODY_Y + 22;
  const card = new Card(W, top + (items.length - 1) * lh + 50, mode, 'About me: ' + items.map((i) => `${i.message} (${i.date})`).join('; '));
  const { c } = card;
  let body = card.header('About', 'git log --graph');
  const lx = P + 8, y0 = top - 6, y1 = top - 6 + (items.length - 1) * lh, len = y1 - y0;
  body += `<line class="ln ${card.d(0.2)}" style="--l:${len}" x1="${lx}" y1="${y0}" x2="${lx}" y2="${y1}" stroke="${c.border}" stroke-width="2.5" stroke-dasharray="${len}"/>`;
  items.forEach((it, i) => {
    const y = top + i * lh;
    const hash = createHash('sha1').update(it.message).digest('hex').slice(0, 7);
    const dl = card.d(0.3 + i * 0.3);
    body += `<rect class="p ${dl}" x="${lx - 8}" y="${y - 14}" width="16" height="16" rx="4" fill="${i === 0 ? c.accent : c.card}" stroke="${c.accent}" stroke-width="2.5"/>`;
    let g = card.text(hash, { x: P + 44, y, size: 17, font: 'mono', fill: c.accent });
    let x = P + 44 + width.mono(hash, 17) + 20;
    if (i === 0) {
      const label = 'HEAD → main', bw = width.mono(label, 13) + 22;
      g += `<rect x="${x}" y="${y - 19}" width="${bw}" height="26" rx="13" fill="none" stroke="${c.accent}"/>`;
      g += card.text(label, { x: x + bw / 2, y: y - 1.5, size: 13, font: 'mono', weight: 600, fill: c.accent, anchor: 'middle' });
      x += bw + 16;
    }
    g += card.text(it.message, { x, y, size: 21, font: 'sans', fill: c.text });
    g += card.text(it.date, { x: W - P, y, size: 16, font: 'mono', fill: c.muted, anchor: 'end' });
    body += `<g class="f ${dl}">${g}</g>`;
  });
  return card.svg(body);
}

async function stack(mode) {
  const items = config.stack;
  const per = 8, gap = 16, tw = (W - 2 * P - (per - 1) * gap) / per, th = 128;
  const rows = Math.ceil(items.length / per);
  const card = new Card(W, BODY_Y + rows * (th + gap) - gap + P, mode, 'Tech stack: ' + items.map((i) => i.name).join(', '));
  const { c } = card;
  let body = card.header('Stack', `${items.length} tools I ship with`);
  items.forEach((it, i) => {
    const x = r1(P + (i % per) * (tw + gap)), y = BODY_Y + Math.floor(i / per) * (th + gap);
    body +=
      `<g class="fl ${card.d(0.15 + i * 0.08)}"><rect x="${x}" y="${y}" width="${r1(tw)}" height="${th}" rx="12" fill="${c.squares[0]}" stroke="${c.border}"/>` +
      icon(it.icon, r1(x + tw / 2 - 22), y + 24, 44, c.accent) +
      card.text(it.name, { x: x + tw / 2, y: y + th - 24, size: 17, font: 'sans', weight: 600, anchor: 'middle' }) +
      '</g>';
  });
  return card.svg(body);
}

const HALF_H = 420;
async function stats(mode) {
  const s = data.stats;
  const items = [['commits', s.commits], ['PRs', s.prs], ['issues', s.issues], ['stars', s.stars], ['repos', s.repos]];
  const card = new Card(HALF, HALF_H, mode, 'GitHub stats: ' + items.map(([k, v]) => `${fmt(v)} ${k}`).join(', '), { canvas: HALF + GAP / 2, offset: 0 });
  const { c } = card;
  let body = card.header('Stats', sampleNote('all time'));
  const max = Math.max(...items.map(([, v]) => v), 1);
  const colW = (HALF - 2 * P) / items.length, bw = 56, bh = 16, bgap = 5, maxBlocks = 9;
  const base = HALF_H - 80;
  items.forEach(([label, v], i) => {
    const n = v <= 0 ? 0 : Math.max(1, Math.round((Math.log10(v + 1) / Math.log10(max + 1)) * maxBlocks));
    const cx = P + i * colW + colW / 2;
    for (let b = 0; b < n; b++) {
      const shade = c.squares[Math.min(4, 1 + Math.floor((b / maxBlocks) * 4))];
      body += `<rect class="dr ${card.d(0.2 + i * 0.25 + b * 0.08)}" x="${r1(cx - bw / 2)}" y="${base - (b + 1) * (bh + bgap) + bgap}" width="${bw}" height="${bh}" rx="4" fill="${shade}"/>`;
    }
    if (n === 0) body += `<rect x="${r1(cx - bw / 2)}" y="${base - bh}" width="${bw}" height="${bh}" rx="4" fill="none" stroke="${c.border}" stroke-dasharray="4 4"/>`;
    const top = base - Math.max(n, 1) * (bh + bgap) + bgap - 14;
    body += card.text(fmt(v), { x: cx, y: top, size: 26, font: 'display', weight: 800, anchor: 'middle', cls: `f ${card.d(0.4 + i * 0.25 + n * 0.08)}` });
    body += card.text(label, { x: cx, y: base + 36, size: 17, font: 'sans', fill: c.muted, anchor: 'middle' });
  });
  return card.svg(body);
}

async function languages(mode) {
  const entries = Object.entries(data.languages).map(([k, v]) => [k, v.size]).sort((a, b) => b[1] - a[1]);
  const top = entries.slice(0, 5);
  const rest = entries.slice(5).reduce((a, [, v]) => a + v, 0);
  if (rest > 0) top.push(['Other', rest]);
  const total = top.reduce((a, [, v]) => a + v, 0) || 1;
  // Largest remainder, so the squares add up to exactly 100.
  const raw = top.map(([k, v]) => [k, (v / total) * 100]);
  const pct = raw.map(([k, v]) => [k, Math.floor(v)]);
  raw.map(([, v], i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - pct.reduce((a, [, v]) => a + v, 0)).forEach(([, i]) => pct[i][1]++);
  const card = new Card(HALF, HALF_H, mode, 'Languages by code size: ' + pct.map(([k, v]) => `${k} ${v}%`).join(', '), { canvas: HALF + GAP / 2, offset: GAP / 2 });
  const { c } = card;
  const palette = mode === 'dark' ? ['#6bffb8', '#1fd47f', '#0f8a52', '#b9f6d7', '#8e9c96', '#3a4a43'] : ['#0b6e3e', '#1fb86c', '#86e0b3', '#063a22', '#7d8c85', '#c3cec8'];
  let body = card.header('Languages', sampleNote('1 square = 1%'));
  const cell = 26, sq = 21.5, gy = BODY_Y + 6;
  let idx = 0;
  pct.forEach(([, v], li) => {
    for (let k = 0; k < v; k++, idx++) {
      body += `<rect class="p ${card.d(0.2 + idx * 0.028)}" x="${P + (idx % 10) * cell}" y="${gy + Math.floor(idx / 10) * cell}" width="${sq}" height="${sq}" rx="4.5" fill="${palette[li]}"/>`;
    }
  });
  const lx = P + 10 * cell + 36, step = (10 * cell - sq) / Math.max(pct.length - 1, 1);
  pct.forEach(([k, v], li) => {
    const y = gy + 16 + li * Math.min(step, 46);
    body += `<g class="f ${card.d(0.4 + li * 0.25)}"><rect x="${lx}" y="${y - 13}" width="15" height="15" rx="3.5" fill="${palette[li]}"/>` +
      card.text(k, { x: lx + 28, y, size: 18, font: 'sans' }) +
      card.text(`${v}%`, { x: HALF - P, y, size: 18, font: 'mono', weight: 600, anchor: 'end' }) + '</g>';
  });
  return card.svg(body);
}

function streaks(days) {
  let longest = { len: 0, start: null, end: null }, run = 0, runStart = null;
  for (const d of days) {
    if (d.count > 0) {
      if (run === 0) runStart = d.date;
      run++;
      if (run > longest.len) longest = { len: run, start: runStart, end: d.date };
    } else run = 0;
  }
  const current = { len: 0, start: null, end: null };
  let i = days.length - 1;
  if (days[i]?.count === 0) i--; // today may not have contributions yet
  if (i >= 0 && days[i].count > 0) current.end = days[i].date;
  for (; i >= 0 && days[i].count > 0; i--) { current.len++; current.start = days[i].date; }
  return { longest, current };
}

async function streak(mode) {
  const days = data.calendar.days.slice(-371);
  const { longest, current } = streaks(days);
  const dfmt = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const range = (st) => (st.len ? `${dfmt(st.start)} – ${dfmt(st.end)}` : 'start one today');
  const H = 404;
  const card = new Card(W, H, mode, `${fmt(data.calendar.total)} contributions in the last year. Current streak ${current.len} days, longest streak ${longest.len} days.`);
  const { c } = card;
  let body = card.header('Contributions', sampleNote('last 12 months'));
  const nz = days.map((d) => d.count).filter(Boolean).sort((a, b) => a - b);
  const q = (p) => nz[Math.floor(p * (nz.length - 1))] ?? 1;
  const lvl = (n) => (n === 0 ? 0 : n <= q(0.25) ? 1 : n <= q(0.5) ? 2 : n <= q(0.75) ? 3 : 4);
  const cell = 16.8, sq = 13.4, gy = BODY_Y + 46;
  const firstDow = new Date(days[0].date + 'T00:00:00Z').getUTCDay();
  const inLongest = (d) => longest.len && d >= longest.start && d <= longest.end;
  let lastMonth = -1, k = 0;
  days.forEach((d, i) => {
    const idx = i + firstDow, col = Math.floor(idx / 7), row = idx % 7;
    const x = r1(P + col * cell), y = r1(gy + row * cell);
    const m = new Date(d.date + 'T00:00:00Z').getUTCMonth();
    if (row === 0 && m !== lastMonth && col < 51) {
      lastMonth = m;
      body += card.text(new Date(d.date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), { x, y: gy - 14, size: 14, font: 'mono', fill: c.muted });
    }
    body += `<rect class="p ${card.d(0.1 + col * 0.03)}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3" fill="${c.squares[lvl(d.count)]}"/>`;
    if (inLongest(d.date)) {
      const step = Math.min(0.12, 3.2 / longest.len);
      body += `<rect class="p ${card.d(2.0 + k++ * step)}" x="${x - 1}" y="${y - 1}" width="${sq + 2}" height="${sq + 2}" rx="3.5" fill="${c.accent}" stroke="${c.text}" stroke-width="1.2"/>`;
    }
  });
  const ly = H - P + 2;
  body += card.text('Less', { x: P, y: ly, size: 14, font: 'mono', fill: c.muted });
  c.squares.forEach((s, i) => (body += `<rect x="${P + 46 + i * 19}" y="${ly - 12}" width="14" height="14" rx="3" fill="${s}"/>`));
  body += card.text('More', { x: P + 46 + 5 * 19 + 6, y: ly, size: 14, font: 'mono', fill: c.muted });
  body += `<rect x="${P + 236}" y="${ly - 12}" width="14" height="14" rx="3" fill="${c.accent}" stroke="${c.text}" stroke-width="1.2"/>`;
  body += card.text('longest streak', { x: P + 258, y: ly, size: 14, font: 'mono', fill: c.muted });

  const gridRight = P + 53 * cell;
  const sx = gridRight + 64;
  body += `<line x1="${gridRight + 32}" y1="${BODY_Y}" x2="${gridRight + 32}" y2="${H - P}" stroke="${c.border}"/>`;
  const rowsY = [BODY_Y + 30, BODY_Y + 124, BODY_Y + 218];
  const stat = (y, big, label, sub, dl) =>
    `<g class="f ${card.d(dl)}">` +
    card.text(big, { x: sx, y, size: 32, font: 'display', weight: 800 }) +
    card.text(label, { x: sx, y: y + 28, size: 16, font: 'sans', weight: 600, fill: c.accent }) +
    (sub ? card.text(sub, { x: sx, y: y + 52, size: 14, font: 'mono', fill: c.muted }) : '') + '</g>';
  body += stat(rowsY[0], fmt(data.calendar.total), 'contributions', 'in the last year', 1.2);
  body += stat(rowsY[1], `${current.len} days`, 'current streak', range(current), 1.5);
  body += stat(rowsY[2], `${longest.len} days`, 'longest streak', range(longest), 1.8);
  return card.svg(body);
}

async function projectsHeading(mode) {
  const card = new Card(W, 100, mode, 'Projects');
  const body = card.header('Projects', `${config.projects.length} picks · github.com/${config.username}`).replaceAll(`y="${HEAD_Y}"`, 'y="58"').replace(`y="${HEAD_Y - 15}"`, 'y="43"');
  return card.svg(body);
}

const LANG_DOT = { TypeScript: '#3178c6', JavaScript: '#f1e05a', Vue: '#41b883', Python: '#3572A5', CSS: '#563d7c', HTML: '#e34c26' };
const PROJECT_H = 268;
async function project(mode, p, i) {
  const card = new Card(HALF, PROJECT_H, mode, `${p.repo}: ${p.description}`, { canvas: HALF + GAP / 2, offset: i % 2 ? GAP / 2 : 0 });
  const { c } = card;
  let body = `<g class="f ${card.d(0.2)}">${icon('github', P, HEAD_Y - 20, 24, c.text)}` +
    card.text(p.repo, { x: P + 36, y: HEAD_Y, size: 24, font: 'display', weight: 800, fill: c.accent }) +
    card.text('↗', { x: HALF - P, y: HEAD_Y, size: 22, font: 'sans', fill: c.muted, anchor: 'end' }) + '</g>';
  wrap(p.description, 54).slice(0, 3).forEach((line, k) => {
    body += card.text(line, { x: P, y: BODY_Y + 2 + k * 28, size: 19, font: 'sans', cls: `f ${card.d(0.4 + k * 0.12)}` });
  });
  const y = PROJECT_H - P + 4;
  let x = P;
  p.tags.forEach((tag, k) => {
    const w = width.mono(tag, 14) + 24;
    body += `<g class="p ${card.d(1.0 + k * 0.15)}"><rect x="${r1(x)}" y="${y - 20}" width="${r1(w)}" height="28" rx="14" fill="${c.squares[0]}" stroke="${c.border}"/>` +
      card.text(tag, { x: x + w / 2, y: y - 1, size: 14, font: 'mono', fill: c.accent, anchor: 'middle' }) + '</g>';
    x += w + 10;
  });
  const lw = width.sans(p.language, 16);
  body += `<g class="f ${card.d(0.9)}"><circle cx="${r1(HALF - P - lw - 14)}" cy="${y - 6}" r="6" fill="${LANG_DOT[p.language] ?? c.accent}"/>` +
    card.text(p.language, { x: HALF - P, y, size: 16, font: 'sans', fill: c.muted, anchor: 'end' }) + '</g>';
  return card.svg(body);
}

async function link(mode, l, i) {
  const card = new Card(QUARTER, 88, mode, l.label, { canvas: W / 4, offset: i * (QUARTER + GAP - W / 4) });
  const { c } = card;
  const size = 19, iconSize = 26;
  const tw = width.display(l.label, size);
  const x = (QUARTER - (iconSize + 14 + tw)) / 2;
  const body = `<g class="p ${card.d(0.2 + i * 0.15)}">${icon(l.icon, r1(x), 31, iconSize, c.accent)}` +
    card.text(l.label, { x: x + iconSize + 14, y: 51, size, font: 'display', weight: 800 }) + '</g>';
  return card.svg(body);
}

async function footer(mode) {
  const H = 196;
  const card = new Card(W, H, mode, 'git push origin main. Everything up-to-date.');
  const { c } = card;
  let body = card.text('~/suhail $', { x: P, y: HEAD_Y, size: 18, font: 'mono', fill: c.accent });
  const cmd = 'git push origin main';
  const cx = P + width.mono('~/suhail $ ', 18);
  [...cmd].forEach((ch, i) => (body += card.text(ch, { x: cx + i * width.mono(' ', 18), y: HEAD_Y, size: 18, font: 'mono', cls: `f ${card.d(0.2 + i * 0.06)}` })));
  const by = HEAD_Y + 46;
  body += card.text('Writing objects: 100%', { x: P, y: by, size: 15, font: 'mono', fill: c.muted, cls: `f ${card.d(1.5)}` });
  const bx = P + 236, sq = 16, gap = 5, n = Math.floor((W - P - bx + gap) / (sq + gap));
  for (let i = 0; i < n; i++) body += `<rect class="p ${card.d(1.6 + i * 0.045)}" x="${bx + i * (sq + gap)}" y="${by - 14}" width="${sq}" height="${sq}" rx="3.5" fill="${c.squares[Math.min(4, 1 + Math.floor((i / n) * 4))]}"/>`;
  body += card.text('Everything up-to-date', { x: P, y: H - P + 4, size: 18, font: 'mono', weight: 600, fill: c.accent, cls: `f ${card.d(4.0)}` });
  body += card.text('Thanks for stopping by', { x: W - P, y: H - P + 4, size: 17, font: 'sans', fill: c.muted, anchor: 'end', cls: `f ${card.d(4.2)}` });
  return card.svg(body);
}

// ---------- write ----------
const out = new URL('cards/', dir);
await mkdir(out, { recursive: true });
let count = 0;
for (const mode of MODES) {
  const put = async (name, svg) => {
    await writeFile(new URL(`${name}-${mode}.svg`, out), svg);
    count++;
  };
  await put('header', await header(mode));
  await put('about', await about(mode));
  await put('stack', await stack(mode));
  await put('stats', await stats(mode));
  await put('languages', await languages(mode));
  await put('streak', await streak(mode));
  await put('projects', await projectsHeading(mode));
  for (const [i, p] of config.projects.entries()) await put(`project-${i + 1}`, await project(mode, p, i));
  for (const [i, l] of config.links.entries()) await put(`link-${i + 1}`, await link(mode, l, i));
  await put('footer', await footer(mode));
}

// Side-by-side cards are written with no whitespace between them, so 50% + 50% fits one row
// and the gap comes only from the transparent canvas edges.
const pic = (name, alt, w) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" alt="${esc(alt)}" width="${w}"></picture>`;
const linked = (url, inner) => `<a href="${url}">${inner}</a>`;
const s = data.stats;
const projectCards = config.projects.map((p, i) => linked(p.url, pic(`project-${i + 1}`, `${p.repo}: ${p.description}`, '50%')));
const readme = [
  '<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->',
  '<div align="center">',
  '',
  pic('header', `${config.fullName}: ${config.role} in ${config.location}. ${config.roleLine}`, '100%'),
  pic('about', 'About me: ' + config.about.map((a) => a.message).join('; '), '100%'),
  pic('stack', 'Tech stack: ' + config.stack.map((t) => t.name).join(', '), '100%'),
  pic('stats', `GitHub stats: ${fmt(s.commits)} commits, ${s.prs} pull requests, ${s.issues} issues, ${s.stars} stars, ${s.repos} repos`, '50%') + pic('languages', 'Languages by share of code', '50%'),
  pic('streak', 'Contribution graph for the last year with my longest streak lit up', '100%'),
  pic('projects', 'Projects', '100%'),
  ...Array.from({ length: Math.ceil(projectCards.length / 2) }, (_, r) => projectCards.slice(r * 2, r * 2 + 2).join('')),
  config.links.map((l, i) => linked(l.url, pic(`link-${i + 1}`, l.label, '25%'))).join(''),
  pic('footer', 'git push origin main: Everything up-to-date', '100%'),
  '',
  '</div>',
  '',
].join('\n\n').replace('<div align="center">\n\n\n\n', '<div align="center">\n\n').replace('\n\n\n\n</div>', '\n\n</div>');
await writeFile(new URL('README.md', root), readme);
console.log(`render: ${count} cards written${sample ? ' (sample data)' : ''}.`);
