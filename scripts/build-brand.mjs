// Build PNG app icons and copy SVG brand assets into apps/web/public/brand.
// Usage: npm run brand:build
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webPublic = path.join(root, 'apps/web/public');
const out = path.join(webPublic, 'brand');
const svgOut = path.join(out, 'svg');
const pngOut = path.join(out, 'png');
fs.mkdirSync(svgOut, { recursive: true });
fs.mkdirSync(pngOut, { recursive: true });

const sources = {
  'pilotdocket-mark.svg': path.join(out, 'pilotdocket-mark.svg'),
  'pilotdocket-horizontal.svg': path.join(out, 'pilotdocket-horizontal.svg'),
  'pilotdocket-reverse.svg': path.join(out, 'pilotdocket-reverse.svg'),
  'pilotdocket-mono.svg': path.join(out, 'pilotdocket-mono.svg'),
  'favicon.svg': path.join(out, 'favicon.svg')
};

const appIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="6" fill="#006357"/>
  <g fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linejoin="round">
    <path d="M6.5 7.5h13.5l4 4V25H6.5z"/>
    <path d="M9.5 5.5h12l4 4" opacity="0.6"/>
    <path d="M10 21h4.5v-4.5H19V12" stroke-linecap="square"/>
  </g>
  <rect x="17.5" y="10.5" width="3" height="3" fill="#FFFFFF"/>
</svg>`;
fs.writeFileSync(path.join(svgOut, 'pilotdocket-app-icon.svg'), appIcon);

for (const [name, src] of Object.entries(sources)) {
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(svgOut, name));
}

const iconSvg = Buffer.from(appIcon);
for (const size of [32, 180, 192, 512]) {
  await sharp(iconSvg, { density: 384 }).resize(size, size).png().toFile(path.join(pngOut, `pilotdocket-${size}.png`));
}
// Print mark PNG (transparent background, 512) built from the monochrome mark.
const monoPath = path.join(svgOut, 'pilotdocket-mono.svg');
if (fs.existsSync(monoPath)) {
  const mono = fs.readFileSync(monoPath);
  await sharp(mono, { density: 600 }).resize(512, 512, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } }).png().toFile(path.join(pngOut, 'pilotdocket-print-512.png'));
}
console.log('Brand assets built:', fs.readdirSync(pngOut).join(', '));
