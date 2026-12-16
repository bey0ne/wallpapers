// Geste à deux doigts sur l'émulateur (adb root requis) : node tools/touch.js pinch|twist|tilt|drag
// Écrit des événements multi-touch dans le périphérique tactile virtuel, comme de vrais doigts.
const { execFileSync } = require('child_process');
const ADB = process.env.ADB || 'C:/Android/sdk/platform-tools/adb.exe';
const DEV = '/dev/input/event2', W = 1080, H = 2400, CX = 540, CY = 725;
const kind = process.argv[2] || 'pinch', steps = 24;

// Positions des deux doigts (pixels d'écran) pour une avancée k entre 0 et 1.
function fingers(k) {
  if (kind === 'pinch') { const r = 100 + 100 * k; return [[CX - r, CY], [CX + r, CY]]; }
  if (kind === 'twist') { const a = k * Math.PI / 6, c = 110 * Math.cos(a), s = 110 * Math.sin(a); return [[CX - c, CY - s], [CX + c, CY + s]]; }
  if (kind === 'tilt') return [[CX - 90, CY - 100 + 200 * k], [CX + 90, CY - 100 + 200 * k]];
  return [[CX - 100 + 150 * k, CY + 100 * k]];                     // drag : un seul doigt
}
const px = v => Math.round(v * 32767 / W), py = v => Math.round(v * 32767 / H);
const out = [];
const ev = (t, c, v) => out.push(`sendevent ${DEV} ${t} ${c} ${v}`);
const place = (f, down) => f.forEach(([x, y], i) => {
  ev(3, 47, i);
  if (down) { ev(3, 57, 100 + i); ev(3, 48, 12); ev(3, 58, 512); }
  ev(3, 53, px(x)); ev(3, 54, py(y));
});
place(fingers(0), true); ev(1, 330, 1); ev(0, 0, 0);
for (let i = 1; i <= steps; i++) { place(fingers(i / steps), false); ev(0, 0, 0); out.push('sleep 0.02'); }
out.push('sleep 0.5');                                             // pause : ce n'est pas un lancer
fingers(1).forEach((_, i) => { ev(3, 47, i); ev(3, 57, 4294967295); });
ev(1, 330, 0); ev(0, 0, 0);
execFileSync(ADB, ['shell', out.join('; ')], { stdio: 'inherit' });
