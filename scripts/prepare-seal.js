// One-time helper: crops the rubber-stamp seal from seal.jpeg and turns the
// paper background transparent, then recolours the ink.
// Usage: node scripts/prepare-seal.js [inkHex]   e.g. 0f2a6b (default dark blue), "original" keeps the photo's purple
const path = require('path');
const sharp = require('sharp');

const inkArg = (process.argv[2] || '0f2a6b').replace('#', '');
const INK = inkArg === 'original' ? null : [0, 2, 4].map((o) => parseInt(inkArg.slice(o, o + 2), 16));

const SRC = path.join(__dirname, '..', 'seal.jpeg');
const OUT = path.join(__dirname, '..', 'assets', 'seal.png');

(async () => {
  const meta = await sharp(SRC).metadata();
  // Seal circle sits at roughly x 300-850, y 400-960 on the 1136x1393 photo.
  const sx = meta.width / 1136, sy = meta.height / 1393;
  const region = {
    left: Math.round(285 * sx),
    top: Math.round(390 * sy),
    width: Math.round(580 * sx),
    height: Math.round(580 * sy),
  };

  const { data, info } = await sharp(SRC)
    .extract(region)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const cx = info.width / 2, cy = info.height / 2;
  const rMax = Math.min(info.width, info.height) / 2 - 2;
  for (let i = 0; i < data.length; i += 4) {
    const px = (i / 4) % info.width, py = Math.floor(i / 4 / info.width);
    if (Math.hypot(px - cx, py - cy) > rMax) { // outside the stamp
      data[i] = data[i + 1] = data[i + 2] = 255; data[i + 3] = 0; continue;
    }
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    // Ink is purple: noticeably saturated and darker than paper.
    // Alpha ramps from 0 (paper) to 255 (solid ink).
    let a = 0;
    if (sat > 25 || lum < 170) {
      const inkness = Math.max((sat - 25) / 60, (200 - lum) / 90);
      a = Math.round(255 * Math.min(1, Math.max(0, inkness)));
    }
    data[i + 3] = a;
    if (a === 0) { data[i] = data[i + 1] = data[i + 2] = 255; continue; } // drop paper noise: keeps the file small
    if (INK) { // recolour: same stamp shape and ink texture, new colour
      data[i] = INK[0]; data[i + 1] = INK[1]; data[i + 2] = INK[2];
    }
  }

  await sharp(data, { raw: info }).png({ compressionLevel: 9, palette: true, quality: 100 }).toFile(OUT);
  console.log('Seal written to', OUT, `${info.width}x${info.height}`, `(source ${meta.width}x${meta.height})`);
})();
