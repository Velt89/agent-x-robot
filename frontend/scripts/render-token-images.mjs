#!/usr/bin/env node
/*
 * Agent X Robot — build-time token image renderer.
 *
 * Renders public/art/tokens/<id>.png (1000x1000) for every
 * public/metadata/<id>.json, composing the same SVG the local generator
 * (scripts/generate-metadata.js) produces, then rasterizing with resvg.
 *
 * Why build-time: token PNGs are binary and cannot ride the text-only
 * GitHub snapshot push, so the images are generated during the Vercel
 * build from the committed metadata JSONs + art-src SVGs instead.
 * The metadata traits carry everything the image needs:
 *   Robot     -> composed loadout from the "Equipped" trait
 *   Accessory -> part SVG over dark card + ghosted base + label
 *   Champion  -> accessory card + gold frame + CE banner
 *
 * Runs as the first step of `npm run build`. Deterministic and offline:
 * no chain reads, no network. A subset DejaVu Sans Bold (base64 text in
 * art-src/font-bold.ttf.b64) is embedded so label text renders identically
 * on any build machine.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const META_DIR = path.join(FRONTEND, 'public', 'metadata');
const TOKENS_DIR = path.join(FRONTEND, 'public', 'art', 'tokens');
const ART = path.join(FRONTEND, 'art-src');

const LAYER_ORDER = ['jetpack', 'BASE', 'legs', 'arms', 'core', 'weapon', 'helmet', 'visor', 'drone'];
const FONT_FAMILY = 'DejaVu Sans';

function innerOf(svg) {
  const m = svg.match(/<svg[^>]*>([\s\S]*)<\/svg>/);
  if (!m) throw new Error('not an svg file');
  return m[1].replace(/<!--[\s\S]*?-->/g, '').trim();
}
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function svgDoc(inner, bg = '#0d1117') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000"><rect width="1000" height="1000" fill="${bg}"/>${inner}</svg>`;
}

const baseInner = innerOf(fs.readFileSync(path.join(ART, 'base', 'robot-base.svg'), 'utf8'));
function partInner(typeSlug, raritySlug) {
  return innerOf(fs.readFileSync(path.join(ART, 'parts', `${typeSlug}-${raritySlug}.svg`), 'utf8'));
}

function compose(chosen) {
  const groups = [];
  for (const layer of LAYER_ORDER) {
    if (layer === 'BASE') {
      groups.push(`<g id="layer-base">\n${baseInner}\n</g>`);
    } else if (chosen[layer]) {
      groups.push(`<g id="layer-${layer}-${chosen[layer]}">\n${partInner(layer, chosen[layer])}\n</g>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000">\n${groups.join('\n')}\n</svg>\n`;
}

function robotImageSvg(equippedValue) {
  const chosen = {};
  if (equippedValue && equippedValue !== 'None') {
    for (const part of equippedValue.split(', ')) {
      const m = part.match(/^(\w+) \((\w+)\)$/);
      if (!m) throw new Error(`unparseable Equipped entry: ${part}`);
      chosen[m[1].toLowerCase()] = m[2].toLowerCase();
    }
  }
  return svgDoc(innerOf(compose(chosen)));
}

function accessoryImageSvg(t) {
  const typeSlug = String(t.Type).toLowerCase();
  const raritySlug = String(t.Rarity).toLowerCase();
  const champion = t['Champion Edition'] === 'Yes';
  const label = champion
    ? `${t.Serial} · ${t.Name}`
    : `AXR ${t.Type} — ${t.Rarity} · ${t.Stat} ${t['Stat Value']}${Number(t.Overclock) ? ` (+${t.Overclock})` : ''}`;
  let inner = `<g transform="translate(50,0) scale(0.9)"><g opacity="0.12">${baseInner}</g>\n${partInner(typeSlug, raritySlug)}</g>`;
  if (champion) {
    inner += `\n<rect x="14" y="14" width="972" height="972" fill="none" stroke="#e8a90c" stroke-width="10"/>\n<text x="500" y="930" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="36" font-weight="bold" fill="#ffd94d">★ CHAMPION EDITION ★</text>\n<text x="500" y="972" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="44" font-weight="bold" fill="#ffd94d">${esc(label)}</text>`;
  } else {
    inner += `\n<text x="500" y="955" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="38" font-weight="bold" fill="#e8eef5">${esc(label)}</text>`;
  }
  return svgDoc(inner);
}

function traitsOf(meta) {
  const t = {};
  for (const a of meta.attributes || []) t[a.trait_type] = a.value;
  return t;
}

const fontBuffer = Buffer.from(
  fs.readFileSync(path.join(ART, 'font-bold.ttf.b64'), 'utf8').trim(),
  'base64'
);

fs.mkdirSync(TOKENS_DIR, { recursive: true });
const files = fs.readdirSync(META_DIR).filter((f) => /^\d+\.json$/.test(f));
files.sort((a, b) => parseInt(a) - parseInt(b));
if (files.length === 0) throw new Error(`no metadata files in ${META_DIR}`);

let rendered = 0;
for (const f of files) {
  const id = parseInt(f);
  const meta = JSON.parse(fs.readFileSync(path.join(META_DIR, f), 'utf8'));
  const t = traitsOf(meta);
  const svg = t.Kind === 'Robot' ? robotImageSvg(t.Equipped) : accessoryImageSvg(t);
  const png = new Resvg(svg, {
    fitTo: { mode: 'width', value: 1000 },
    font: { fontBuffers: [fontBuffer], defaultFontFamily: FONT_FAMILY, loadSystemFonts: false },
  }).render().asPng();
  fs.writeFileSync(path.join(TOKENS_DIR, `${id}.png`), png);
  rendered++;
}
console.log(`render-token-images: rendered ${rendered} token PNGs into public/art/tokens`);
