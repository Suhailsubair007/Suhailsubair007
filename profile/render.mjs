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
const W = 1280; // full width
const HW = 630; // half width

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
const charW = (size) => size * 0.6; // JetBrains Mono advance width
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

// ---------- fonts ----------
const fontFiles = {
  400: await readFile(require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2')),
  700: await readFile(require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2')),
};
async function fontFace(text) {
  const chars = [...new Set(text + ' ')].join('');
  let css = '';
  for (const weight of [400, 700]) {
    const buf = await subsetFont(fontFiles[weight], chars, { targetFormat: 'woff2' });
    css += `@font-face{font-family:'JBM';font-weight:${weight};src:url(data:font/woff2;base64,${buf.toString('base64')}) format('woff2')}`;
  }
  return css;
}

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
    const body = LINE_ICONS[name.slice(5)];
    return `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
  }
  const key = 'si' + name[0].toUpperCase() + name.slice(1);
  const si = simpleIcons[key];
  if (!si) return icon('line:globe', x, y, size, color);
  return `<path transform="translate(${x} ${y}) scale(${s})" fill="${color}" d="${si.path}"/>`;
}

// ---------- animation ----------
// Every card loops: build, hold, clear, build again. Elements carry their own delay
// so the build ripples. Without motion (or in renderers that ignore CSS animation)
// the base styles show the finished card.
const PERIOD = 12;
class Card {
  constructor(w, h, mode, title) {
    Object.assign(this, { w, h, mode, title, c: config.colors[mode], delays: new Set(), text: title });
  }
  d(sec) {
    const k = Math.round(sec * 20);
    this.delays.add(k);
    return `d${k}`;
  }
  t(str) {
    this.text += str;
    return esc(str);
  }
  async svg(body, { sampleLabel = false } = {}) {
    const { w, h, c } = this;
    if (sampleLabel && sample) {
      const label = 'Sample data';
      body += `<g><rect x="${w - 24 - label.length * 7.2 - 16}" y="16" width="${label.length * 7.2 + 16}" height="22" rx="11" fill="none" stroke="${c.muted}"/><text x="${w - 32}" y="31" text-anchor="end" font-size="12" fill="${c.muted}">${this.t(label)}</text></g>`;
    }
    const delays = [...this.delays].sort((a, b) => a - b).map((k) => `.d${k}{animation-delay:${k / 20}s}`).join('');
    const css =
      (await fontFace(this.text)) +
      `text{font-family:'JBM',ui-monospace,SFMono-Regular,Menlo,monospace}` +
      `.p,.f,.dr,.fl,.dim,.sw,.ln,.bar{animation-duration:${PERIOD}s;animation-iteration-count:infinite;animation-fill-mode:both;animation-timing-function:cubic-bezier(.22,1,.36,1);transform-box:fill-box;transform-origin:center}` +
      `.p{animation-name:p}.f{animation-name:f}.dr{animation-name:dr}.fl{animation-name:fl}.dim{animation-name:dim}.sw{animation-name:sw;opacity:0}.ln{animation-name:ln}.bar{animation-name:bar;transform-origin:left}` +
      `@keyframes p{0%{opacity:0;transform:scale(.2)}4%{opacity:1;transform:scale(1.18)}6.5%{transform:scale(1)}84%{opacity:1;transform:scale(1)}90%,100%{opacity:0;transform:scale(.2)}}` +
      `@keyframes f{0%{opacity:0;transform:translateX(-8px)}5%{opacity:1;transform:none}86%{opacity:1;transform:none}92%,100%{opacity:0}}` +
      `@keyframes dr{0%{opacity:0;transform:translateY(-70px)}5%{opacity:1;transform:translateY(3px)}7%{transform:none}84%{opacity:1;transform:none}90%,100%{opacity:0;transform:translateY(20px)}}` +
      `@keyframes fl{0%{opacity:0;transform:scaleX(0)}5%{opacity:1;transform:scaleX(1.06)}7%{transform:scaleX(1)}84%{opacity:1;transform:scaleX(1)}90%,100%{opacity:0;transform:scaleX(0)}}` +
      `@keyframes dim{0%{opacity:0}4%{opacity:.9}24%{opacity:.9}30%{opacity:.32}84%{opacity:.32}90%,100%{opacity:0}}` +
      `@keyframes sw{0%,30%{opacity:0;transform:translateX(0)}31%{opacity:1}44%{opacity:1;transform:translateX(980px)}45%,100%{opacity:0;transform:translateX(980px)}}` +
      `@keyframes ln{0%{stroke-dashoffset:var(--l)}20%{stroke-dashoffset:0}86%{stroke-dashoffset:0;opacity:1}92%,100%{opacity:0;stroke-dashoffset:0}}` +
      `@keyframes bar{0%{transform:scaleX(0)}3%{transform:scaleX(1)}86%{transform:scaleX(1);opacity:1}92%,100%{opacity:0}}` +
      `@media (prefers-reduced-motion:reduce){*{animation:none!important}}` +
      delays;
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(this.title)}">` +
      `<title>${esc(this.title)}</title><style>${css}</style>` +
      `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="14" fill="${c.card}" stroke="${c.border}"/>` +
      body +
      `</svg>`
    );
  }
}

const prompt = (card, x, y, cmd) =>
  `<text x="${x}" y="${y}" font-size="15" fill="${card.c.muted}"><tspan fill="${card.c.accent}">${card.t('~/suhail')}</tspan>${card.t(' $ ' + cmd)}</text>`;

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
  const card = new Card(W, 420, mode, `${config.fullName}, ${config.role}, ${config.location}`);
  const { c } = card;
  let body = '';

  // Face: the photo redrawn as a 40x40 grid in 7 shades of the accent.
  const N = 40, fx = 44, fy = 40, cell = 8.5, sq = 7;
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
    const l = lums[i];
    const fill = l === null ? c.squares[0] : shades[level(l)];
    const delay = ((i % N) + Math.floor(i / N)) * 0.022;
    body += `<rect class="p ${card.d(delay)}" x="${r1(x)}" y="${r1(y)}" width="${sq}" height="${sq}" rx="1.6" fill="${fill}"/>`;
  }

  // Name on a contribution grid.
  const letters = config.name.toUpperCase().slice(0, 8).split('');
  const nameCols = letters.length * 6 - 1;
  const cols = nameCols + 6, rows = 11;
  const gx = 440, gy = 46, gc = Math.min(19.5, 800 / cols), gs = gc * 0.8;
  const on = new Set();
  letters.forEach((ch, li) => {
    const p = PIXEL[ch] ?? PIXEL[' '];
    for (let k = 0; k < 35; k++) if (p[k] === '#') on.add(`${3 + li * 6 + (k % 5)},${2 + Math.floor(k / 5)}`);
  });
  const rand = rng(42);
  let clip = '';
  for (let col = 0; col < cols; col++) {
    for (let row = 0; row < rows; row++) {
      const x = r1(gx + col * gc), y = r1(gy + row * gc);
      const lv = rand() < 0.35 ? 0 : 1 + Math.floor(rand() * 3);
      body += `<rect class="dim ${card.d(col * 0.02 + row * 0.03)}" opacity=".32" x="${x}" y="${y}" width="${r1(gs)}" height="${r1(gs)}" rx="3" fill="${c.squares[lv]}"/>`;
      if (on.has(`${col},${row}`)) {
        body += `<rect class="p ${card.d(1.4 + col * 0.045 + row * 0.01)}" x="${x}" y="${y}" width="${r1(gs)}" height="${r1(gs)}" rx="3" fill="${c.squares[4]}"/>`;
        clip += `<rect x="${x}" y="${y}" width="${r1(gs)}" height="${r1(gs)}" rx="3"/>`;
      }
    }
  }
  const glow = mode === 'dark' ? '#ffffff' : '#ffffff';
  body +=
    `<defs><clipPath id="nm">${clip}</clipPath><linearGradient id="sg" x1="0" x2="1"><stop offset="0" stop-color="${glow}" stop-opacity="0"/><stop offset=".5" stop-color="${glow}" stop-opacity=".75"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></linearGradient></defs>` +
    `<g clip-path="url(#nm)"><rect class="sw" x="${gx - 160}" y="${gy}" width="140" height="${rows * gc}" fill="url(#sg)"/></g>`;

  const ty = gy + rows * gc + 54;
  body += `<text class="f ${card.d(2.2)}" x="${gx}" y="${ty}" font-size="30" font-weight="700" fill="${c.text}">${card.t(config.role)}</text>`;
  body += `<text class="f ${card.d(2.45)}" x="${gx}" y="${ty + 38}" font-size="17" fill="${c.accent}">${card.t(config.roleLine)}</text>`;
  body += `<text class="f ${card.d(2.7)}" x="${gx}" y="${ty + 70}" font-size="16" fill="${c.muted}">${card.t('◆ ' + config.location + '  ·  ' + config.fullName)}</text>`;
  return card.svg(body);
}

async function about(mode) {
  const items = config.about;
  const lh = 42, top = 92;
  const card = new Card(W, top + items.length * lh + 18, mode, 'About me, as a git log: ' + items.map((i) => `${i.message} (${i.date})`).join('; '));
  const { c } = card;
  let body = prompt(card, 40, 48, 'git log --graph --oneline');
  const lx = 62, y0 = top - 6, y1 = top - 6 + (items.length - 1) * lh;
  const len = y1 - y0;
  body += `<line class="ln ${card.d(0.2)}" style="--l:${len}" x1="${lx}" y1="${y0}" x2="${lx}" y2="${y1}" stroke="${c.accent}" stroke-width="2.5" stroke-dasharray="${len}"/>`;
  items.forEach((it, i) => {
    const y = top + i * lh;
    const hash = createHash('sha1').update(it.message).digest('hex').slice(0, 7);
    const dl = card.d(0.3 + i * 0.32);
    body += `<rect class="p ${dl}" x="${lx - 7}" y="${y - 13}" width="14" height="14" rx="3" fill="${i === 0 ? c.accent : c.card}" stroke="${c.accent}" stroke-width="2.5"/>`;
    let x = 96;
    let line = `<text x="${x}" y="${y}" font-size="17" fill="${c.text}"><tspan fill="${c.accent}" font-weight="700">${card.t(hash)}</tspan> `;
    if (i === 0) line += `<tspan fill="${c.muted}">(</tspan><tspan fill="${c.accent}" font-weight="700">${card.t('HEAD -> main')}</tspan><tspan fill="${c.muted}">${card.t(')')}</tspan> `;
    line += `${card.t(it.message)}</text>`;
    body += `<g class="f ${dl}">${line}<text x="${W - 40}" y="${y}" text-anchor="end" font-size="15" fill="${c.muted}">${card.t(it.date)}</text></g>`;
  });
  return card.svg(body);
}

async function stack(mode) {
  const items = config.stack;
  const per = 8, tw = 140, th = 112, gap = 12, top = 76;
  const rows = Math.ceil(items.length / per);
  const card = new Card(W, top + rows * (th + gap) + 26, mode, 'Tech stack: ' + items.map((i) => i.name).join(', '));
  const { c } = card;
  let body = prompt(card, 40, 48, 'ls ~/stack');
  const x0 = (W - (per * tw + (per - 1) * gap)) / 2;
  items.forEach((it, i) => {
    const x = x0 + (i % per) * (tw + gap), y = top + Math.floor(i / per) * (th + gap);
    body +=
      `<g class="fl ${card.d(0.15 + i * 0.09)}"><rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="10" fill="${c.squares[0]}" stroke="${c.border}"/>` +
      icon(it.icon, x + tw / 2 - 20, y + 20, 40, c.accent) +
      `<text x="${x + tw / 2}" y="${y + th - 20}" text-anchor="middle" font-size="14" fill="${c.text}">${card.t(it.name)}</text></g>`;
  });
  return card.svg(body);
}

async function stats(mode) {
  const s = data.stats;
  const items = [['commits', s.commits], ['PRs', s.prs], ['issues', s.issues], ['stars', s.stars], ['repos', s.repos]];
  const card = new Card(HW, 360, mode, 'GitHub stats: ' + items.map(([k, v]) => `${fmt(v)} ${k}`).join(', '));
  const { c } = card;
  let body = prompt(card, 32, 46, 'git stats --all-time');
  const max = Math.max(...items.map(([, v]) => v), 1);
  const colW = 104, bw = 56, bh = 15, bgap = 4, base = 300, maxBlocks = 10;
  const x0 = (HW - items.length * colW) / 2;
  items.forEach(([label, v], i) => {
    const n = v <= 0 ? 0 : Math.max(1, Math.round((Math.log10(v + 1) / Math.log10(max + 1)) * maxBlocks));
    const cx = x0 + i * colW + colW / 2;
    for (let b = 0; b < n; b++) {
      const shade = c.squares[Math.min(4, 1 + Math.floor((b / maxBlocks) * 4))];
      body += `<rect class="dr ${card.d(0.2 + i * 0.25 + b * 0.08)}" x="${cx - bw / 2}" y="${base - (b + 1) * (bh + bgap)}" width="${bw}" height="${bh}" rx="3" fill="${shade}"/>`;
    }
    if (n === 0) body += `<rect x="${cx - bw / 2}" y="${base - bh}" width="${bw}" height="${bh}" rx="3" fill="none" stroke="${c.border}" stroke-dasharray="3 3"/>`;
    const top = base - Math.max(n, 1) * (bh + bgap) - 12;
    body += `<text class="f ${card.d(0.4 + i * 0.25 + n * 0.08)}" x="${cx}" y="${top}" text-anchor="middle" font-size="20" font-weight="700" fill="${c.text}">${card.t(fmt(v))}</text>`;
    body += `<text x="${cx}" y="${base + 30}" text-anchor="middle" font-size="14" fill="${c.muted}">${card.t(label)}</text>`;
  });
  return card.svg(body, { sampleLabel: true });
}

async function languages(mode) {
  const entries = Object.entries(data.languages).map(([k, v]) => [k, v.size]).sort((a, b) => b[1] - a[1]);
  const top = entries.slice(0, 5);
  const rest = entries.slice(5).reduce((a, [, v]) => a + v, 0);
  if (rest > 0) top.push(['Other', rest]);
  const total = top.reduce((a, [, v]) => a + v, 0) || 1;
  // Largest remainder so the squares add up to exactly 100.
  const raw = top.map(([k, v]) => [k, (v / total) * 100]);
  const pct = raw.map(([k, v]) => [k, Math.floor(v)]);
  raw.map(([, v], i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - pct.reduce((a, [, v]) => a + v, 0)).forEach(([, i]) => pct[i][1]++);
  const card = new Card(HW, 360, mode, 'Languages by code size: ' + pct.map(([k, v]) => `${k} ${v}%`).join(', '));
  const { c } = card;
  const palette = mode === 'dark' ? ['#6bffb8', '#1fd47f', '#0f8a52', '#b9f6d7', '#8e9c96', '#3a4a43'] : ['#0b6e3e', '#1fb86c', '#86e0b3', '#063a22', '#7d8c85', '#c3cec8'];
  let body = prompt(card, 32, 46, 'git lang --by-size');
  const gx = 36, gy = 76, cell = 25, sq = 21;
  let idx = 0;
  pct.forEach(([, v], li) => {
    for (let k = 0; k < v; k++, idx++) {
      const col = idx % 10, row = Math.floor(idx / 10);
      body += `<rect class="p ${card.d(0.2 + idx * 0.028)}" x="${gx + col * cell}" y="${gy + row * cell}" width="${sq}" height="${sq}" rx="4" fill="${palette[li]}"/>`;
    }
  });
  pct.forEach(([k, v], li) => {
    const y = 96 + li * 38;
    body += `<g class="f ${card.d(0.4 + li * 0.25)}"><rect x="318" y="${y - 14}" width="16" height="16" rx="3" fill="${palette[li]}"/>` +
      `<text x="346" y="${y}" font-size="16" fill="${c.text}">${card.t(k)}</text>` +
      `<text x="${HW - 36}" y="${y}" text-anchor="end" font-size="16" font-weight="700" fill="${c.text}">${card.t(v + '%')}</text></g>`;
  });
  body += `<text x="318" y="${96 + pct.length * 38 + 4}" font-size="13" fill="${c.muted}">${card.t('1 square = 1% of my public code')}</text>`;
  return card.svg(body, { sampleLabel: true });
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
  let current = { len: 0, start: null, end: null };
  let i = days.length - 1;
  if (days[i]?.count === 0) i--; // today may not have contributions yet
  if (i >= 0 && days[i].count > 0) current.end = days[i].date;
  for (; i >= 0 && days[i].count > 0; i--) { current.len++; current.start = days[i].date; }
  return { longest, current };
}

async function streak(mode) {
  const days = data.calendar.days.slice(-371);
  const { longest, current } = streaks(days);
  const dfmt = (s) => (s ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '–');
  const range = (st) => (st.len ? `${dfmt(st.start)} – ${dfmt(st.end)}` : 'start one today');
  const card = new Card(W, 320, mode, `${fmt(data.calendar.total)} contributions in the last year. Current streak ${current.len} days, longest streak ${longest.len} days.`);
  const { c } = card;
  let body = prompt(card, 40, 48, 'git log --since="1 year ago" | streak');
  const nz = days.map((d) => d.count).filter(Boolean).sort((a, b) => a - b);
  const q = (p) => nz[Math.floor(p * (nz.length - 1))] ?? 1;
  const lvl = (n) => (n === 0 ? 0 : n <= q(0.25) ? 1 : n <= q(0.5) ? 2 : n <= q(0.75) ? 3 : 4);
  const gx = 40, gy = 92, cell = 16.6, sq = 13.2;
  const firstDow = new Date(days[0].date + 'T00:00:00Z').getUTCDay();
  const inLongest = (d) => longest.len && d >= longest.start && d <= longest.end;
  let lastMonth = -1, k = 0;
  days.forEach((d, i) => {
    const idx = i + firstDow, col = Math.floor(idx / 7), row = idx % 7;
    const x = r1(gx + col * cell), y = r1(gy + row * cell);
    const m = new Date(d.date + 'T00:00:00Z').getUTCMonth();
    if (row === 0 && m !== lastMonth && col < 52) {
      lastMonth = m;
      body += `<text x="${x}" y="${gy - 10}" font-size="12" fill="${c.muted}">${card.t(new Date(d.date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }))}</text>`;
    }
    body += `<rect class="p ${card.d(0.1 + col * 0.03)}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3" fill="${c.squares[lvl(d.count)]}"/>`;
    if (inLongest(d.date)) {
      const step = Math.min(0.12, 3.2 / longest.len);
      body += `<rect class="p ${card.d(2.0 + k++ * step)}" x="${x - 1}" y="${y - 1}" width="${sq + 2}" height="${sq + 2}" rx="3.5" fill="${c.accent}" stroke="${c.text}" stroke-width="1.2"/>`;
    }
  });
  const ly = gy + 7 * cell + 30;
  body += `<text x="${gx}" y="${ly}" font-size="12" fill="${c.muted}">${card.t('Less')}</text>`;
  c.squares.forEach((s, i) => (body += `<rect x="${gx + 40 + i * 17}" y="${ly - 11}" width="13" height="13" rx="3" fill="${s}"/>`));
  body += `<text x="${gx + 40 + 5 * 17 + 6}" y="${ly}" font-size="12" fill="${c.muted}">${card.t('More')}</text>`;
  body += `<rect x="${gx + 200}" y="${ly - 11}" width="13" height="13" rx="3" fill="${c.accent}" stroke="${c.text}" stroke-width="1.2"/><text x="${gx + 222}" y="${ly}" font-size="12" fill="${c.muted}">${card.t('longest streak')}</text>`;
  const sx = 990;
  const stat = (y, big, label, sub, dl) =>
    `<g class="f ${card.d(dl)}"><text x="${sx}" y="${y}" font-size="26" font-weight="700" fill="${c.text}">${card.t(big)}</text>` +
    `<text x="${sx}" y="${y + 20}" font-size="13" fill="${c.accent}">${card.t(label)}</text>` +
    (sub ? `<text x="${sx}" y="${y + 38}" font-size="12" fill="${c.muted}">${card.t(sub)}</text>` : '') + '</g>';
  body += `<line x1="${sx - 26}" y1="80" x2="${sx - 26}" y2="290" stroke="${c.border}"/>`;
  body += stat(102, fmt(data.calendar.total), 'contributions, last year', '', 1.2);
  body += stat(176, `${current.len} days`, 'current streak', range(current), 1.5);
  body += stat(252, `${longest.len} days`, 'longest streak', range(longest), 1.8);
  return card.svg(body, { sampleLabel: true });
}

async function projectsHeading(mode) {
  const card = new Card(W, 84, mode, 'Projects');
  const { c } = card;
  let body = prompt(card, 40, 50, `ls ~/projects   # ${config.projects.length} picks`);
  for (let i = 0; i < 14; i++) body += `<rect class="p ${card.d(0.2 + i * 0.06)}" x="${W - 40 - (14 - i) * 18}" y="34" width="14" height="14" rx="3" fill="${c.squares[1 + (i % 4)]}"/>`;
  return card.svg(body);
}

const LANG_DOT = { TypeScript: '#3178c6', JavaScript: '#f1e05a', Vue: '#41b883', Python: '#3572A5', CSS: '#563d7c', HTML: '#e34c26' };
async function project(mode, p) {
  const card = new Card(HW, 210, mode, `${p.repo}: ${p.description}`);
  const { c } = card;
  let body = '';
  body += `<g class="f ${card.d(0.2)}">${icon('github', 32, 30, 22, c.muted)}<text x="66" y="48" font-size="21" font-weight="700" fill="${c.accent}">${card.t(p.repo)}</text></g>`;
  wrap(p.description, 60).slice(0, 3).forEach((line, i) => {
    body += `<text class="f ${card.d(0.4 + i * 0.12)}" x="32" y="${86 + i * 23}" font-size="15" fill="${c.text}">${card.t(line)}</text>`;
  });
  let x = 32;
  const y = 176;
  body += `<g class="f ${card.d(0.9)}"><circle cx="${x + 7}" cy="${y - 5}" r="7" fill="${LANG_DOT[p.language] ?? c.accent}"/><text x="${x + 22}" y="${y}" font-size="14" fill="${c.muted}">${card.t(p.language)}</text></g>`;
  x += 22 + p.language.length * charW(14) + 22;
  p.tags.forEach((tag, i) => {
    const w = tag.length * charW(13) + 20;
    body += `<g class="p ${card.d(1.1 + i * 0.15)}"><rect x="${x}" y="${y - 19}" width="${w}" height="26" rx="13" fill="${c.squares[0]}" stroke="${c.border}"/><text x="${x + w / 2}" y="${y - 1}" text-anchor="middle" font-size="13" fill="${c.accent}">${card.t(tag)}</text></g>`;
    x += w + 10;
  });
  for (let i = 0; i < 6; i++) body += `<rect class="p ${card.d(0.3 + i * 0.08)}" x="${HW - 32 - (6 - i) * 16}" y="34" width="12" height="12" rx="2.5" fill="${c.squares[1 + (i % 4)]}"/>`;
  body += `<text x="${HW - 32}" y="${y}" text-anchor="end" font-size="14" fill="${c.muted}">${card.t('open ↗')}</text>`;
  return card.svg(body);
}

async function link(mode, l, i) {
  const card = new Card(300, 72, mode, l.label);
  const { c } = card;
  const tw = l.label.length * charW(17);
  const x = (300 - (28 + 12 + tw)) / 2;
  const body = `<g class="p ${card.d(0.2 + i * 0.15)}">${icon(l.icon, x, 22, 28, c.accent)}<text x="${x + 40}" y="42" font-size="17" font-weight="700" fill="${c.text}">${card.t(l.label)}</text></g>`;
  return card.svg(body);
}

async function footer(mode) {
  const card = new Card(W, 170, mode, 'git push origin main. Everything up-to-date.');
  const { c } = card;
  const cmd = 'git push origin main';
  let body = `<text xml:space="preserve" x="40" y="52" font-size="17" fill="${c.muted}"><tspan fill="${c.accent}">${card.t('~/suhail')}</tspan>${card.t(' $ ')}`;
  [...cmd].forEach((ch, i) => (body += `<tspan class="f ${card.d(0.2 + i * 0.06)}" fill="${c.text}">${card.t(ch)}</tspan>`));
  body += '</text>';
  const n = 44, sq = 16, gap = 5;
  body += `<text class="f ${card.d(1.5)}" x="40" y="92" font-size="14" fill="${c.muted}">${card.t('Writing objects: 100%')}</text>`;
  for (let i = 0; i < n; i++) body += `<rect class="p ${card.d(1.6 + i * 0.045)}" x="${250 + i * (sq + gap)}" y="79" width="${sq}" height="${sq}" rx="3" fill="${c.squares[Math.min(4, 1 + Math.floor((i / n) * 4))]}"/>`;
  body += `<text class="f ${card.d(4.0)}" x="40" y="136" font-size="17" font-weight="700" fill="${c.accent}">${card.t('Everything up-to-date')}</text>`;
  body += `<text class="f ${card.d(4.2)}" x="${W - 40}" y="136" text-anchor="end" font-size="14" fill="${c.muted}">${card.t('thanks for stopping by · ' + config.location)}</text>`;
  return card.svg(body);
}

// ---------- write ----------
const out = new URL('cards/', dir);
await mkdir(out, { recursive: true });
const cards = {};
for (const mode of MODES) {
  const put = async (name, svg) => {
    await writeFile(new URL(`${name}-${mode}.svg`, out), svg);
    cards[name] = true;
  };
  await put('header', await header(mode));
  await put('about', await about(mode));
  await put('stack', await stack(mode));
  await put('stats', await stats(mode));
  await put('languages', await languages(mode));
  await put('streak', await streak(mode));
  await put('projects', await projectsHeading(mode));
  for (const [i, p] of config.projects.entries()) await put(`project-${i + 1}`, await project(mode, p));
  for (const [i, l] of config.links.entries()) await put(`link-${i + 1}`, await link(mode, l, i));
  await put('footer', await footer(mode));
}

const pic = (name, alt, width) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" alt="${esc(alt)}" width="${width}"></picture>`;
const linked = (url, inner) => `<a href="${url}">${inner}</a>`;
const s = data.stats;
const readme = [
  '<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->',
  '<div align="center">',
  '',
  pic('header', `${config.fullName}: ${config.role} in ${config.location}. ${config.roleLine}`, '100%'),
  '',
  pic('about', 'About me as a git log: ' + config.about.map((a) => a.message).join('; '), '100%'),
  '',
  pic('stack', 'Tech stack: ' + config.stack.map((t) => t.name).join(', '), '100%'),
  '',
  pic('stats', `GitHub stats: ${fmt(s.commits)} commits, ${s.prs} pull requests, ${s.issues} issues, ${s.stars} stars, ${s.repos} repos`, '49%') + ' ' + pic('languages', 'Languages by share of code', '49%'),
  '',
  pic('streak', 'Contribution graph for the last year with my longest streak lit up', '100%'),
  '',
  pic('projects', 'Projects', '100%'),
  '',
  config.projects.map((p, i) => linked(p.url, pic(`project-${i + 1}`, `${p.repo}: ${p.description}`, '49%'))).reduce((acc, cur, i) => acc + (i === 0 ? '' : i % 2 ? ' ' : '\n') + cur, ''),
  '',
  config.links.map((l, i) => linked(l.url, pic(`link-${i + 1}`, l.label, '23%'))).join(' '),
  '',
  pic('footer', 'git push origin main: Everything up-to-date', '100%'),
  '',
  '</div>',
  '',
].join('\n');
await writeFile(new URL('README.md', root), readme);
console.log(`render: ${Object.keys(cards).length * 2} cards written${sample ? ' (sample data)' : ''}.`);
