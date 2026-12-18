// Trims the transparent border off assets/mainlogo.png and writes the copies
// used by the PDF (assets/logo-mark.png) and the web app (public/logo.png, favicon).
// The source artwork is tilted; it is rotated upright (default 18°).
// Usage: node scripts/prepare-logo.js [angleDegrees]   (0 keeps the original tilt)
const path = require('path');
const sharp = require('sharp');

const root = path.join(__dirname, '..');
const SRC = path.join(root, 'assets', 'mainlogo.png');
const ANGLE = Number(process.argv[2] ?? 18);

(async () => {
  const rotated = await sharp(SRC).rotate(ANGLE, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const trimmed = await sharp(rotated).trim({ threshold: 1 }).png().toBuffer();
  const meta = await sharp(trimmed).metadata();

  await sharp(trimmed).toFile(path.join(root, 'assets', 'logo-mark.png'));
  await sharp(trimmed).resize({ height: 96 }).png().toFile(path.join(root, 'public', 'logo.png'));

  // Square favicon with the mark centred
  await sharp(trimmed)
    .resize(64, 64, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(path.join(root, 'public', 'favicon.png'));

  console.log(`Logo trimmed to ${meta.width}x${meta.height}`);
})();
