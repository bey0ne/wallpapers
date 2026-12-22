// Rend des images du fond d'écran sur le PC, avec Chrome sans fenêtre et les shaders de l'app.
//   node tools/harness/render.js <dossier de sortie> '<liste JSON de rendus>'
// Chaque rendu : { "name": "a", "preset": 0, "w": 540, "h": 1200, "t": 12, "q": 3, "set": { "tilt": 20 } }
// Options : "hdr": false (repli 10 bits), "type": "jpeg" ou "none", "crop": [x, y, w, h] non géré ici, "brut": true (affiche la
// plus vive lumière de la scène, avant le halo : 3 à 35 pour un disque ordinaire ; des centaines font une boule blanche).
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
// Chrome : celui de Windows, ou google-chrome ailleurs (la variable CHROME en choisit un autre). WebGL passe par
// Direct3D sous Windows ; sur un serveur Linux sans carte graphique, par SwiftShader, le rendu logiciel de Chrome
// (plus lent). CHROME_ANGLE choisit un autre moteur (gl, vulkan...).
const WIN = process.platform === 'win32';
const CHROME = process.env.CHROME || (WIN ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'google-chrome');
const ANGLE = process.env.CHROME_ANGLE || (WIN ? 'd3d11' : 'swiftshader');
const EXTRA = [
  ...(ANGLE === 'swiftshader' ? ['--enable-unsafe-swiftshader'] : []),
  ...(!WIN && process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []),     // root (conteneur, VPS)
];
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.glsl': 'text/plain', '.frag': 'text/plain', '.vert': 'text/plain' };

function serve() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split('?')[0]);
      const file = path.join(ROOT, rel);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const outDir = path.resolve(process.argv[2] || '.');
  const jobs = JSON.parse(process.argv[3] || '[{"name":"test"}]');
  const keep = process.argv.includes('--serve');
  fs.mkdirSync(outDir, { recursive: true });
  const srv = await serve();
  const base = 'http://127.0.0.1:' + srv.address().port;
  if (keep) { console.log(base + '/tools/harness/index.html'); return; }

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-chrome-'));
  const port = 9300 + Math.floor(Math.random() * 400);
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile,
    '--no-first-run', '--disable-extensions', '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=' + ANGLE, ...EXTRA,
    '--disable-background-timer-throttling', '--window-size=600,900', 'about:blank'], { stdio: 'ignore' });
  let ws;
  try {
    let info = null;
    for (let i = 0; i < 100 && !info; i++) {
      await sleep(100);
      try { info = await (await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(base + '/tools/harness/index.html?cdp=1'), { method: 'PUT' })).json(); } catch (e) { /* pas encore prêt */ }
    }
    if (!info) throw new Error('Chrome ne répond pas');
    ws = new WebSocket(info.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      else if (m.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', JSON.stringify(m.params.exceptionDetails).slice(0, 800));
      else if (m.method === 'Runtime.consoleAPICalled' && m.params.type !== 'log') console.log('console.' + m.params.type, m.params.args.map(a => a.value || a.description).join(' ').slice(0, 600));
    };
    const send = (method, params) => new Promise(res => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
    const evaluate = async expr => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.error) throw new Error(JSON.stringify(r.error));
      if (r.result.exceptionDetails) throw new Error((r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description) || JSON.stringify(r.result.exceptionDetails));
      return r.result.result.value;
    };
    await send('Runtime.enable', {});
    for (let i = 0; i < 100; i++) { if (await evaluate('typeof BH !== "undefined" && document.readyState === "complete"')) break; await sleep(100); }
    console.log('init', JSON.stringify(await evaluate('BH.init()')));
    for (const job of jobs) {
      const r = await evaluate(job.sheet ? 'BH.sheet(' + JSON.stringify(job.sheet) + ',' + job.cols + ',' + job.cw + ',' + job.ch + ',' + JSON.stringify(job.type || 'png') + ')' : 'BH.render(' + JSON.stringify(job) + ')');
      const file = path.join(outDir, (job.name || 'out') + (job.type === 'jpeg' ? '.jpg' : '.png'));
      if (r.data) fs.writeFileSync(file, Buffer.from(r.data.split(',')[1], 'base64'));
      console.log((job.name || 'out') + ' : ' + r.ms + ' ms' + (r.comp !== undefined ? ', passe finale ' + r.comp + ' ms' : '') + (r.brut !== undefined ? ', lumière brute ' + (+r.brut).toPrecision(3) : '') + ', scène ' + r.scene + ', hdr ' + r.hdr + (r.glError ? ', ERREUR GL ' + r.glError : '') + (r.log.length ? ' | ' + r.log.join(' | ') : ''));
    }
  } finally {
    try { if (ws) ws.close(); } catch (e) { /* rien */ }
    chrome.kill();
    srv.close();
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* profil encore verrouillé */ }
  }
}
main().catch(e => { console.error('ÉCHEC', e.message || e); process.exit(1); });
