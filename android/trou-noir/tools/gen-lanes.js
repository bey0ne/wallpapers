// Génère le masque des couloirs de poussière du disque : app/src/main/assets/textures/lanes.png
// Usage : node tools/gen-lanes.js   (après tools/gen-noise.js, dont il lit le résultat)
//
// Le masque est un seuil appliqué à deux couches du canal G de noise.png :
//   lane = smoothstep(0,50 ; 0,80 ; mix(G(uv · (2 ; 2,3) + (0,41 ; 0,13)) au niveau de flou 1,2, G(uv), 0,45))
// Ce seuil n'est pas linéaire : appliqué à un bruit déjà flouté, il ne rend pas la moyenne du masque net. Un quart
// de cellule doit pourtant rendre cette moyenne sur toute son étendue. On calcule donc le masque net une fois pour
// toutes ; ses niveaux de flou (mipmaps) en donnent ensuite la moyenne exacte, à toute largeur.
//
// Le shader lit aussi la moyenne de m (1 - m), qui donne la variance du masque m : ce second canal est calculé au
// chargement (loadLanes dans BlackHoleRenderer.java, lanesTexels dans la page PC, banc d'essai), pas dans l'image.
//
// Lecture par le shader (scene.frag, shadeQuarter) : x = uv.x (répété), y = (uv.y - V0) / VH (bord prolongé).
// uv.y = 0,9 log2(r) + 0,37 reste dans [0,98 ; 4,60] pour les rayons du disque (1,6 à 26).
// 512 texels par unité de uv, deux fois la finesse de noise.png : grossi, le masque garde ses bords nets.
// Les lectures du bruit imitent celles du processeur graphique : bilinéaires, répétées, niveaux de flou moyennés
// par 2 × 2 et arrondis sur 8 bits (glGenerateMipmap), mélange trilinéaire entre les niveaux 1 et 2.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const TEX = path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'textures');
const W = 512, H = 2048, V0 = 0.75, VH = 4.0;     // VH · 512 = H

// --- lecture de noise.png (8 bits, RVB, sans entrelacement)
function readPng(file) {
  const buf = fs.readFileSync(file);
  let pos = 8, width = 0, height = 0, ch = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[12] !== 0) throw new Error('PNG attendu : 8 bits, sans entrelacement');
      ch = { 0: 1, 2: 3, 6: 4 }[data[9]];
    }
    if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(width * height * ch), stride = width * ch;
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? out[y * stride + x - ch] : 0, b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= ch && y > 0 ? out[(y - 1) * stride + x - ch] : 0;
      let p = src[x];
      if (f === 1) p += a;
      else if (f === 2) p += b;
      else if (f === 3) p += (a + b) >> 1;
      else if (f === 4) {
        const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
        p += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = p & 255;
    }
  }
  return { width, height, ch, data: out };
}

const noise = readPng(path.join(TEX, 'noise.png'));
if (noise.width !== noise.height || noise.ch < 3) throw new Error('noise.png : carré RVB attendu');

// canal G et ses niveaux de flou 1 et 2 (moyennes 2 × 2 arrondies, comme une texture RGB8)
let lv = Float64Array.from({ length: noise.width * noise.width }, (_, k) => noise.data[k * noise.ch + 1]);
const levels = [{ n: noise.width, v: lv }];
for (let l = 1; l <= 2; l++) {
  const n = levels[l - 1].n >> 1, s = levels[l - 1].v, d = new Float64Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = 2 * y * 2 * n + 2 * x;
    d[y * n + x] = Math.round((s[i] + s[i + 1] + s[i + 2 * n] + s[i + 2 * n + 1]) / 4);
  }
  levels.push({ n, v: d });
}
function bilinear({ n, v }, u, w) {
  const x = u * n - 0.5, y = w * n - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const at = (i, j) => v[(((j % n) + n) % n) * n + (((i % n) + n) % n)];
  const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
  const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
  return (a + (b - a) * fy) / 255;
}

const img = Buffer.alloc(W * H);
let mean = 0;
for (let j = 0; j < H; j++) {
  const v = V0 + (j + 0.5) / H * VH;
  for (let i = 0; i < W; i++) {
    const u = (i + 0.5) / W;
    const big = bilinear(levels[0], u, v);
    const u2 = u * 2.0 + 0.41, v2 = v * 2.3 + 0.13;
    const big2 = 0.8 * bilinear(levels[1], u2, v2) + 0.2 * bilinear(levels[2], u2, v2);
    const t = Math.max(0, Math.min(1, (big2 + (big - big2) * 0.45 - 0.5) / 0.3));
    const lane = t * t * (3 - 2 * t);
    mean += lane;
    img[j * W + i] = Math.round(lane * 255);
  }
}
console.log('moyenne du masque', (mean / (W * H)).toFixed(4));

// --- écriture en PNG gris 8 bits (filtre « Paeth » par ligne : l'image est douce, elle se comprime bien)
function png(width, height, gray) {
  const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = buf => { let c = -1; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, cr]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 4;
    for (let x = 0; x < width; x++) {
      const a = x > 0 ? gray[y * width + x - 1] : 0, b = y > 0 ? gray[(y - 1) * width + x] : 0;
      const c = x > 0 && y > 0 ? gray[(y - 1) * width + x - 1] : 0;
      const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
      raw[y * (width + 1) + 1 + x] = (gray[y * width + x] - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const dst = path.join(TEX, 'lanes.png');
fs.writeFileSync(dst, png(W, H, img));
// relecture : le fichier écrit doit redonner l'image
const back = readPng(dst);
if (back.width !== W || back.height !== H || Buffer.compare(back.data, img) !== 0) throw new Error('relecture de lanes.png différente');
console.log('écrit', dst, fs.statSync(dst).size, 'octets');
