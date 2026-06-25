#!/usr/bin/env node
// Generates PWA icons from a single SVG source.
// Outputs: public/icons/icon-{192,256,384,512}.png, apple-touch-icon.png,
// favicon-32.png, maskable-512.png, og-image.png
import sharp from "sharp";
import fs from "fs/promises";
import path from "path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "public", "icons");
const PUBLIC = path.join(ROOT, "public");

// Brand SVG (matches components/Brand.tsx). 512×512 source so all targets downsample cleanly.
const SOURCE_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="512" y2="512" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#7c5cff"/>
      <stop offset="100%" stop-color="#22d3ee"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#g)"/>
  <path d="M150 360V152l122 138V152M360 152v208"
        stroke="#0a0a0b" stroke-width="48" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
</svg>`;

// Same shape but with extra safe-zone padding so Android masks don't clip it.
const MASKABLE_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="512" y2="512" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#7c5cff"/>
      <stop offset="100%" stop-color="#22d3ee"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" fill="url(#g)"/>
  <g transform="translate(96,96) scale(0.625)">
    <path d="M150 360V152l122 138V152M360 152v208"
          stroke="#0a0a0b" stroke-width="48" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  </g>
</svg>`;

const OG_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1200" y2="630" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0a0a0b"/>
      <stop offset="100%" stop-color="#1b1530"/>
    </linearGradient>
    <linearGradient id="b" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#7c5cff"/>
      <stop offset="100%" stop-color="#22d3ee"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <g transform="translate(80,180)">
    <rect width="120" height="120" rx="28" fill="url(#b)"/>
    <path d="M170 350V150l122 138V150M380 150v200"
          transform="translate(-150,-130)"
          stroke="#0a0a0b" stroke-width="20" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  </g>
  <text x="240" y="260" fill="#e7e7ea" font-family="ui-sans-serif, system-ui" font-size="84" font-weight="700">NationAgent</text>
  <text x="240" y="320" fill="#8a8a93" font-family="ui-sans-serif, system-ui" font-size="36">Your personal AI operator</text>
  <text x="240" y="380" fill="#8a8a93" font-family="ui-sans-serif, system-ui" font-size="24">Chat · Tasks · Automations · Shell · 21 connectors</text>
</svg>`;

const targets = [
  { name: "icon-192.png", size: 192, src: SOURCE_SVG },
  { name: "icon-256.png", size: 256, src: SOURCE_SVG },
  { name: "icon-384.png", size: 384, src: SOURCE_SVG },
  { name: "icon-512.png", size: 512, src: SOURCE_SVG },
  { name: "maskable-192.png", size: 192, src: MASKABLE_SVG },
  { name: "maskable-512.png", size: 512, src: MASKABLE_SVG },
];

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  for (const t of targets) {
    const dest = path.join(OUT, t.name);
    await sharp(Buffer.from(t.src)).resize(t.size, t.size).png({ compressionLevel: 9 }).toFile(dest);
    console.log("✓", path.relative(ROOT, dest));
  }
  // apple-touch-icon at /public root (Apple looks there by default)
  const apple = path.join(PUBLIC, "apple-touch-icon.png");
  await sharp(Buffer.from(SOURCE_SVG)).resize(180, 180).png().toFile(apple);
  console.log("✓", path.relative(ROOT, apple));
  // favicon
  const fav = path.join(PUBLIC, "favicon-32.png");
  await sharp(Buffer.from(SOURCE_SVG)).resize(32, 32).png().toFile(fav);
  console.log("✓", path.relative(ROOT, fav));
  // OG image
  const og = path.join(PUBLIC, "og-image.png");
  await sharp(Buffer.from(OG_SVG)).png().toFile(og);
  console.log("✓", path.relative(ROOT, og));
}

main().catch((e) => { console.error(e); process.exit(1); });
