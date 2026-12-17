// Writes profile/preview.html: the README's cards in light and dark at GitHub's README width.
import { readFile, writeFile } from 'node:fs/promises';

const dir = new URL('./', import.meta.url);
const readme = await readFile(new URL('../README.md', dir), 'utf8');
const body = readme
  .replace(/<!--.*?-->/gs, '')
  .replace(/<div align="center">|<\/div>/g, '')
  .replace(/profile\/cards\//g, 'cards/')
  .split(/\n\n+/)
  .filter((p) => p.trim())
  .map((p) => `<p>${p}</p>`)
  .join('');
const pane = (mode) => {
  // Force one scheme per pane by swapping each <picture> for its light or dark image.
  const html = body.replace(/<picture><source[^>]*srcset="([^"]+)"><img src="([^"]+)"([^>]*)><\/picture>/g, (_, dark, light, rest) => `<img src="${mode === 'dark' ? dark : light}"${rest}>`);
  return `<section class="${mode}"><h2>${mode}</h2><div class="readme">${html}</div></section>`;
};
await writeFile(
  new URL('preview.html', dir),
  `<!doctype html><meta charset="utf-8"><title>Profile preview</title>
<style>body{margin:0;font:14px system-ui;display:flex;flex-wrap:wrap}section{flex:1;min-width:880px;padding:24px}
.dark{background:#0d1117;color:#e6edf3}.light{background:#fff;color:#1f2328}.readme{max-width:830px;margin:auto;text-align:center}p{margin:0 0 16px}img{vertical-align:middle;max-width:100%}</style>
${pane('dark')}${pane('light')}`,
);
console.log('preview: open profile/preview.html');
