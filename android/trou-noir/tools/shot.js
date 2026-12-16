// Capture d'écran de l'émulateur, réduite de moitié (pour relire vite les écrans pendant les essais).
// Usage : node tools/shot.js <sortie.png> [facteur]
const { execFileSync } = require('child_process');
const zlib = require('zlib');
const fs = require('fs');

const ADB = process.env.ADB || 'C:/Android/sdk/platform-tools/adb.exe';
const out = process.argv[2];
const k = parseInt(process.argv[3] || '2', 10);
const png = execFileSync(ADB, ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 });

// --- lecture du PNG (RGBA 8 bits, sans entrelacement)
let pos = 8, w = 0, h = 0, type = 0;
const idat = [];
while (pos < png.length) {
  const len = png.readUInt32BE(pos), name = png.toString('ascii', pos + 4, pos + 8);
  const data = png.subarray(pos + 8, pos + 8 + len);
  if (name === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9]; }
  if (name === 'IDAT') idat.push(data);
  pos += 12 + len;
}
const bpp = type === 6 ? 4 : 3;
const raw = zlib.inflateSync(Buffer.concat(idat));
const px = Buffer.alloc(w * h * bpp);
const stride = w * bpp;
for (let y = 0; y < h; y++) {
  const f = raw[y * (stride + 1)];
  const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
  for (let x = 0; x < stride; x++) {
    const a = x >= bpp ? px[y * stride + x - bpp] : 0;
    const b = y > 0 ? px[(y - 1) * stride + x] : 0;
    const c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
    let v = line[x];
    if (f === 1) v += a;
    else if (f === 2) v += b;
    else if (f === 3) v += (a + b) >> 1;
    else if (f === 4) {
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
    px[y * stride + x] = v & 255;
  }
}

// --- réduction par moyenne, puis écriture en RGB
// recadrage facultatif : x y largeur hauteur (en pixels de l'écran)
const cx = parseInt(process.argv[4] || '0', 10), cy = parseInt(process.argv[5] || '0', 10);
const cw = parseInt(process.argv[6] || String(w - cx), 10), chh = parseInt(process.argv[7] || String(h - cy), 10);
const ow = Math.floor(cw / k), oh = Math.floor(chh / k);
const res = Buffer.alloc(oh * (ow * 3 + 1));
for (let y = 0; y < oh; y++) {
  for (let x = 0; x < ow; x++) {
    for (let ch = 0; ch < 3; ch++) {
      let s = 0;
      for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) s += px[((cy + y * k + dy) * w + cx + x * k + dx) * bpp + ch];
      res[y * (ow * 3 + 1) + 1 + x * 3 + ch] = Math.round(s / (k * k));
    }
  }
}
const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let i = 0; i < 8; i++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (buf) => { let c = -1; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (name, data) => {
  const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(name, 'ascii'), data]);
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(body));
  return Buffer.concat([head, body, tail]);
};
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(ow, 0); ihdr.writeUInt32BE(oh, 4); ihdr[8] = 8; ihdr[9] = 2;
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(res)), chunk('IEND', Buffer.alloc(0))]));
console.log(out, ow + 'x' + oh);
