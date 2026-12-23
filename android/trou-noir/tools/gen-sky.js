// Prépare la Voie lactée du ciel, sans ses étoiles : textures/sky.jpg de l'app Android et de la page PC.
//   Photo : ESO/S. Brunier (https://www.eso.org/public/images/eso0932a/), licence CC BY 4.0, ici en 4000 x 2000.
//   C'était la texture sky.jpg jusqu'à la version 3.7 :
//   git show 03fc77c:android/trou-noir/app/src/main/assets/textures/sky.jpg > photo.jpg
// Un pixel de la photo couvre 3 à 5 points de l'écran : ses étoiles, une fois agrandies, n'étaient que des taches grises.
// On les retire donc ici, en gardant la forme des nuages, et shaders/sky.glsl en redessine de nettes, à la taille de l'écran.
// Usage : node tools/gen-sky.js photo.jpg [sortie.jpg]      (ffmpeg dans le PATH ; une demi-minute)
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const [photo, sortie] = process.argv.slice(2);
if (!photo) { console.error('usage : node tools/gen-sky.js photo.jpg [sortie.jpg]'); process.exit(2); }

const W0 = 4000, H0 = 2000, N0 = W0 * H0;     // la photo et la texture
const W = W0 / 2, H = H0 / 2, N = W * H;      // le calcul du fond
const CAP = 2.5;                              // une étoile dépasse la clarté typique autour d'elle de plus de ce rapport
const FINE = 1.1, EDGE = 0.35, ROUNDS = 4;    // filtre à guidage roulant : taille effacée (px), contraste gardé (ln), tours
const RELIEF = 0.45, RELIEF_R = 12;           // renforcement des creux et des bosses des nuages, et son rayon
const BLACK = 0.0022;                         // clarté sous laquelle le fond du ciel tombe au noir
const TEXTURE = 0.35, TEX0 = 0.015, TEX1 = 0.12;   // part de la texture d'origine rendue à la bande la plus claire
const SAT = 1.3;                              // saturation

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const toLinear = s => (s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4));
const toCode = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const LIN8 = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
const LIN16 = Float32Array.from({ length: 65536 }, (_, i) => toLinear(i / 65535));
const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { input, maxBuffer: 1 << 28 });
const random = seed => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;

function lumaOf(C, n) {
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = 0.2126 * C[0][i] + 0.7152 * C[1][i] + 0.0722 * C[2][i];
  return L;
}
// Flou presque gaussien, sur place : trois moyennes glissantes de rayon r, sans couture en longitude
function blur(f, w, h, r) {
  const t = new Float32Array(w * h), n = 2 * r + 1;
  for (let k = 0; k < 3; k++) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let s = 0;
      for (let x = -r; x <= r; x++) s += f[o + (x + w) % w];
      for (let x = 0; x < w; x++) { t[o + x] = s / n; s += f[o + (x + r + 1) % w] - f[o + (x - r + w) % w]; }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += t[clamp(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) { f[y * w + x] = s / n; s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x]; }
    }
  }
  return f;
}

const src = ffmpeg(['-i', photo, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
if (src.length !== 3 * N0) throw new Error(`la photo doit mesurer ${W0} x ${H0}`);
const P = [0, 1, 2].map(c => { const f = new Float32Array(N0); for (let i = 0; i < N0; i++) f[i] = LIN8[src[3 * i + c]]; return f; });

// 1. Étoiles les plus vives, saturées dans la photo : leur disque et leur auréole prennent la couleur de l'anneau de ciel
//    qui les entoure. L'auréole s'arrête là où la clarté cesse de baisser quand on s'éloigne.
{
  const L = lumaOf(P, N0), done = new Uint8Array(N0), peaks = [];
  const wrap = x => (x % W0 + W0) % W0;
  for (let y = 4; y < H0 - 4; y++) for (let x = 0; x < W0; x++) if (L[y * W0 + x] > 0.35) peaks.push(y * W0 + x);
  peaks.sort((a, b) => L[b] - L[a]);
  // Couleur du ciel sur un cercle de rayon r : entre le 20e et le 50e centile, donc sans les étoiles qu'il croise
  const ring = (x, y, r, st) => {
    const id = [], n = Math.max(8, Math.ceil(6.3 * r)), s = [0, 0, 0];
    for (let k = 0; k < n; k++) {
      const a = 2 * Math.PI * k / n, yy = Math.round(y + r * Math.sin(a));
      if (yy >= 0 && yy < H0) id.push(yy * W0 + wrap(Math.round(x + r / st * Math.cos(a))));
    }
    id.sort((a, b) => L[a] - L[b]);
    const a = Math.floor(id.length * 0.2), b = Math.max(a + 1, Math.ceil(id.length * 0.5));
    for (let k = a; k < b; k++) for (let c = 0; c < 3; c++) s[c] += P[c][id[k]] / (b - a);
    return [...s, 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2]];
  };
  for (const i of peaks) {
    if (done[i]) continue;
    const x = i % W0, y = (i / W0) | 0, st = Math.sin(Math.PI * (y + 0.5) / H0), profile = [L[i]];
    let r = 1, f;
    for (; r < 40; r++) { f = ring(x, y, r, st); profile.push(f[3]); if (f[3] < 0.12 * L[i]) break; }
    if (r < 2 || r >= 40 || (r > 4 && f[3] > 0.012)) continue;      // un pixel isolé, ou le cœur de la Voie lactée
    const core = r;
    while (r < 60 && r < 5 * core + 4) { r++; f = ring(x, y, r, st); profile.push(f[3]); if (f[3] < 0.004 || f[3] > 0.93 * profile[r - 1]) break; }
    r += 2;
    f = ring(x, y, r + 2, st);
    const h = Math.ceil((r + 1) / st);
    for (let dy = -r; dy <= r; dy++) {
      if (y + dy < 0 || y + dy >= H0) continue;
      for (let dx = -h; dx <= h; dx++) {
        const q = Math.hypot(dx * st, dy);
        if (q > r) continue;
        const j = (y + dy) * W0 + wrap(x + dx), u = smooth(r, r * 0.75, q);
        done[j] = 1;
        for (let c = 0; c < 3; c++) P[c][j] = P[c][j] * (1 - u) + f[c] * u;
        L[j] = L[j] * (1 - u) + f[3] * u;
      }
    }
  }
}

// 2. Les autres étoiles, plafonnées d'après la clarté typique autour d'elles (moyenne des racines quatrièmes, que les
//    étoiles changent peu)
{
  const L = lumaOf(P, N0), m = blur(L.map(v => Math.pow(v, 0.25)), W0, H0, 6);
  for (let i = 0; i < N0; i++) {
    const a = m[i] * m[i], top = CAP * a * a + 0.004;
    if (L[i] > top) for (const f of P) f[i] *= top / L[i];
  }
}

// 3. À demi-taille, filtre à guidage roulant (Zhang et al., « Rolling Guidance Filter », ECCV 2014) : ce qui est plus
//    petit que FINE disparaît, les bords des nuages restent nets
const small = P.map(f => {
  const o = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = 2 * y * W0 + 2 * x; o[y * W + x] = 0.25 * (f[i] + f[i + 1] + f[i + W0] + f[i + W0 + 1]); }
  return o;
});
const kernel = [], R = Math.ceil(2.5 * FINE);
for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
  const d2 = dx * dx + dy * dy;
  if (d2 <= (R + 0.5) ** 2) kernel.push([dx, dy, Math.exp(-d2 / (2 * FINE * FINE))]);
}
let sky = null;
for (let k = 0; k < ROUNDS; k++) {
  const guide = sky ? lumaOf(sky, N).map(v => Math.log(v + 0.002)) : new Float32Array(N), next = [0, 1, 2].map(() => new Float32Array(N));
  const q = 1 / (4 * EDGE * EDGE);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, l = guide[i];
    let w = 0, a = 0, b = 0, c = 0;
    for (const [dx, dy, g] of kernel) {
      const yy = y + dy;
      if (yy < 0 || yy >= H) continue;
      const j = yy * W + (x + dx + W) % W, e = guide[j] - l, z = 1 + e * e * q, v = g / (z * z);
      w += v; a += v * small[0][j]; b += v * small[1][j]; c += v * small[2][j];
    }
    next[0][i] = a / w; next[1][i] = b / w; next[2][i] = c / w;
  }
  sky = next;
}

// 4. Relief des nuages renforcé, fond du ciel ramené au noir
{
  const L = lumaOf(sky, N), g = blur(Float32Array.from(L), W, H, RELIEF_R);
  for (let i = 0; i < N; i++) {
    const k = L[i] / (L[i] + BLACK) * Math.pow(clamp((L[i] + 0.002) / (g[i] + 0.002), 0.2, 3), RELIEF);
    for (const f of sky) f[i] *= k;
  }
}
const band = blur(lumaOf(sky, N), W, H, 3);

// 5. Pleine taille. La bande la plus claire retrouve un peu de la texture de la photo : ses étoiles s'y fondent. Tramage
//    contre les paliers.
const half = Buffer.alloc(6 * N), out = Buffer.alloc(3 * N0);
for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) half.writeUInt16LE(clamp(Math.round(65535 * toCode(sky[c][i])), 0, 65535), 6 * i + 2 * c);
const full = ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-s', `${W}x${H}`, '-i', '-', '-vf', `scale=${W0}:${H0}:flags=bicubic`, '-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-'], half);
const Lp = lumaOf(P, N0), Lm = blur(Float32Array.from(Lp), W0, H0, 5), dither = random(12345);
for (let i = 0; i < N0; i++) {
  const u = [0, 1, 2].map(c => LIN16[full.readUInt16LE(6 * i + 2 * c)]), l = 0.2126 * u[0] + 0.7152 * u[1] + 0.0722 * u[2];
  const w = TEXTURE * smooth(TEX0, TEX1, band[((i / W0) >> 1) * W + ((i % W0) >> 1)]);
  const k = 1 + w * (clamp(Lp[i] / (Lm[i] + 1e-4), 0.3, 2.5) - 1);
  for (let c = 0; c < 3; c++) out[3 * i + c] = clamp(Math.floor(255 * toCode(Math.max(0, k * (l + SAT * (u[c] - l)))) + dither()), 0, 255);
}
const files = sortie ? [sortie] : ['../app/src/main/assets/textures/sky.jpg', '../../../pc/trou-noir/textures/sky.jpg'].map(f => path.join(__dirname, f));
ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W0}x${H0}`, '-i', '-', '-q:v', '2', '-pix_fmt', 'yuvj444p', files[0]], out);
for (const f of files.slice(1)) fs.copyFileSync(files[0], f);
for (const f of files) console.log(path.relative(process.cwd(), f), fs.statSync(f).size, 'octets');
