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
  "shield-check-indigo": ["shield-check", "#6366f1"],
  "share-2-indigo": ["share-2", "#6366f1"],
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

