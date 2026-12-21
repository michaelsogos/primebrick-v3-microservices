/**
 * generate-email-icons — renders the lucide icon set for transactional email
 * templates into 192x192 PNGs (displayed at 56px — retina-crisp), recolored to
 * the severity palette of the design system. Sources: lucide-static package
 * (pinned devDep). Output: a directory of PNGs ready for publish-email-assets.
 *
 * Usage: bun|node avalon/scripts/generate-email-icons.mjs [outDir]
 * Default outDir: <repo-root>/temp/email-icons
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const outDir = process.argv[2] ? resolve(process.argv[2]) : join(repoRoot, "temp", "email-icons");

/** asset name → [lucide icon, severity hex] — the D2 matrix (red=destructive
 *  alarms, amber=warning events, blue=info, green=success/welcome). */
const ICONS = {
  "shield-alert-red": ["shield-alert", "#dc2626"],
  "shield-x-red": ["shield-x", "#dc2626"],
  "shield-lock-green": ["shield-lock", "#059669"],
  "fingerprint-green": ["fingerprint", "#059669"],
  "user-green": ["user", "#059669"],
  "fingerprint-yellow": ["fingerprint", "#eab308"],
  "file-lock-yellow": ["file-lock", "#eab308"],
  "shield-check-sky": ["shield-check", "#0ea5e9"],
  "share-2-sky": ["share-2", "#0ea5e9"],
};

const iconsDir = join(repoRoot, "node_modules", "lucide-static", "icons");
mkdirSync(outDir, { recursive: true });

let done = 0;
for (const [assetName, [lucideName, hex]] of Object.entries(ICONS)) {
  const svgPath = join(iconsDir, `${lucideName}.svg`);
  let svg = readFileSync(svgPath, "utf8");
  // recolor: lucide strokes are currentColor; pin the severity hex. Scale the
  // viewport to the full 192x192 canvas — lucide viewBoxes are optically padded
  // by design, matching the existing asset family (192x192 full-bleed).
  svg = svg.replace('width="24"', 'width="192"').replace('height="24"', 'height="192"');
  svg = svg.replaceAll("currentColor", hex);
  // stroke width scales down visually at 8x — lucide designs for 24px at stroke 2;
  // at 192px the same optical weight needs stroke-width unchanged in user units
  // because the viewBox stays 24 (vector scales uniformly). No adjustment needed.
  // supersample: libvips renders width x density/72 (192x384/72=1024) then downsamples
  // to the 192x192 canvas — crisp antialiased strokes at any display density.
  const png = await sharp(Buffer.from(svg), { density: 384 })
    .resize(192, 192)
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
  const out = join(outDir, `${assetName}.png`);
  writeFileSync(out, png);
  done++;
  console.log(`generated ${assetName}.png (${png.length} bytes)`);
}
// severity band strips (D4) — CSS linear-gradient is dead code in Outlook's
// Word engine; the rasterized strip is the only universal rendering. 1100x12
// canvas displayed at 550x6 (retina 2x). Exact dialog/pan stops; primary uses
// the brand logo-light gradient sky-500/indigo-500, never the dialog accent.
const STRIPS = {
  "band-destructive": ["#fb7185", "#dc2626", "#fb7185"],
  "band-warning": ["#fde047", "#eab308", "#fde047"],
  "band-primary": ["#0ea5e9", "#6366f1", "#0ea5e9"],
  "band-success": ["#34d399", "#059669", "#34d399"],
};
for (const [name, [c0, c1, c2]] of Object.entries(STRIPS)) {
  const stops = c2
    ? `<stop offset="0" stop-color="${c0}"/><stop offset="0.5" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>`
    : `<stop offset="0" stop-color="${c0}"/><stop offset="1" stop-color="${c1}"/>`;
  const stripSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="12"><defs><linearGradient id="g" x1="0" y1="0" x2="1100" y2="0" gradientUnits="userSpaceOnUse">${stops}</linearGradient></defs><rect width="1100" height="12" fill="url(#g)"/></svg>`;
  const stripPng = await sharp(Buffer.from(stripSvg), { density: 384 })
    .resize(1100, 12, { kernel: "nearest" })
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
  // content-bound key (D6): the published plane is immutable and email client
  // caches are URL-keyed. Bytes never rotate under a stable key; the hash IS
  // the key. Template references are rewritten by the migration generator.
  const { createHash } = await import("node:crypto");
  const sha8 = createHash("sha256").update(stripPng).digest("hex").slice(0, 8);
  writeFileSync(join(outDir, `${name}-${sha8}.png`), stripPng);
  console.log(`generated ${name}-${sha8}.png (${stripPng.length} bytes)`);
}

// logo-mail.png — re-rendered from the canonical brand master (fe-v3 vector,
// light-background variant). 3x density over the 140px display width = 420px
// raster — crisp on retina, clean downscale elsewhere. Replaces the legacy
// 510x96 downscale-blurry PNG derived from the astro placeholder artwork.
const logoSvgPath = resolve(repoRoot, "..", "primebrick-fe-v3", "static", "logo-full-light.svg");
const logoSvg = readFileSync(logoSvgPath, "utf8");
const logoPng = await sharp(Buffer.from(logoSvg), { density: 384 })
  .resize(420, null, { kernel: "lanczos3" })
  .png({ compressionLevel: 9, palette: false })
  .toBuffer();
writeFileSync(join(outDir, "logo-mail.png"), logoPng);
console.log(`generated logo-mail.png (${logoPng.length} bytes)`);
console.log(`done — ${done} icons in ${outDir}`);

