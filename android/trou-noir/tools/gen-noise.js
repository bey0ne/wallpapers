// Génère la texture de bruit du disque (répétable sans couture) : app/src/main/assets/textures/noise.png
//   R : bruit fractal doux (grandes masses de gaz)
//   G : bruit « crêté » (filaments fins et nets)
//   B : bruit fractal fin, autre graine (poussière, grain)
// Usage : node tools/gen-noise.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const N = 256;

function hash2(ix, iy, seed) {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return h >>> 0;
}
// bruit de gradient périodique (période `per` cellules), valeur dans [-1, 1]
function gnoise(x, y, per, seed) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const g = (ix, iy, dx, dy) => {
    const h = hash2(((ix % per) + per) % per, ((iy % per) + per) % per, seed);
    const a = (h / 4294967296) * Math.PI * 2;
    return Math.cos(a) * dx + Math.sin(a) * dy;
  };
  const a = g(x0, y0, fx, fy), b = g(x0 + 1, y0, fx - 1, fy);
  const c = g(x0, y0 + 1, fx, fy - 1), d = g(x0 + 1, y0 + 1, fx - 1, fy - 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.41421356;
}
function fbm(x, y, per, oct, seed, gain = 0.5) {
  let s = 0, a = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    s += a * gnoise(x * per, y * per, per, seed + i * 17);
    norm += a; a *= gain; per *= 2;
  }
  return s / norm;
}
function ridged(x, y, per, oct, seed) {
  let s = 0, a = 1, norm = 0, prev = 1;
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(gnoise(x * per, y * per, per, seed + i * 31));
    n = n * n;
    s += a * n * prev;
    prev = Math.min(1, n * 1.6);
    norm += a; a *= 0.55; per *= 2;
  }
  return s / norm;
}

const chan = [new Float64Array(N * N), new Float64Array(N * N), new Float64Array(N * N)];
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const x = i / N, y = j / N, k = j * N + i;
    // léger gauchissement (répétable) pour casser l'aspect « grille »
    const wx = 0.035 * fbm(x, y, 4, 2, 901), wy = 0.035 * fbm(x, y, 4, 2, 902);
    chan[0][k] = fbm(x + wx, y + wy, 4, 6, 11);
    chan[1][k] = ridged(x + wx, y + wy, 4, 6, 57);
    chan[2][k] = fbm(x - wy, y + wx, 8, 5, 133, 0.6);
  }
}
// étalement sur toute la plage (1er au 99e centile), moyenne proche de 0,5
const out = Buffer.alloc(N * N * 3);
chan.forEach((c, ci) => {
  const sorted = Float64Array.from(c).sort();
  const lo = sorted[Math.floor(sorted.length * 0.005)], hi = sorted[Math.floor(sorted.length * 0.995)];
  let mean = 0;
  for (let k = 0; k < c.length; k++) {
    const v = Math.max(0, Math.min(1, (c[k] - lo) / (hi - lo)));
    mean += v;
    out[k * 3 + ci] = Math.round(v * 255);
  }
  console.log('canal', ci, 'moyenne', (mean / c.length).toFixed(3));
});

function png(width, height, rgb) {
  const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = buf => { let c = -1; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, cr]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const dst = path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'textures', 'noise.png');
fs.writeFileSync(dst, png(N, N, out));
console.log('écrit', dst, fs.statSync(dst).size, 'octets');
