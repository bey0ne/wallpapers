// Recopie depuis l'app Android ce que partage la version PC : shaders, modèles, textures.
// Écrit aussi project.json (les réglages de Wallpaper Engine) à partir de la même liste que data.js.
//   node pc/trou-noir/outils/synchro.js
'use strict';
const fs = require('fs');
const path = require('path');

const PC = path.resolve(__dirname, '..');
const ASSETS = path.resolve(PC, '../../android/trou-noir/app/src/main/assets');

// Mêmes réglages et mêmes bornes que l'app (MainActivity.java). Chaque glissière s'ajoute à la valeur du modèle
// (0 = comme le modèle), dans l'unité qu'affiche l'app : « pct » en points de %, « deg » en degrés,
// « num » en unités du rayon de l'horizon, « dps » en degrés par seconde.
const GROUPS = [
  ['Cadrage', [
    ['size', 'Taille', 0.3, 2.2, 'pct'],
    ['posX', 'Position horizontale', -1, 1, 'pct'],
    ['posY', 'Position verticale', -1, 1, 'pct'],
    ['tilt', 'Inclinaison', -89, 89, 'deg'],
    ['roll', 'Rotation', -180, 180, 'deg'],
    ['azimuth', 'Angle de vue', -180, 180, 'deg'],
    ['drift', 'Rotation lente de la caméra', -3, 3, 'dps'],
  ]],
  ['Disque', [
    ['outer', 'Rayon externe', 4.5, 26, 'num'],
    ['inner', 'Rayon interne', 1.6, 6, 'num'],
    ['thick', 'Épaisseur', 0, 1.5, 'pct'],
    ['speed', 'Vitesse de rotation', -2.5, 2.5, 'pct'],
    ['turb', 'Turbulence', 0, 1, 'pct'],
    ['dust', 'Poussière', 0, 1.2, 'pct'],
    ['sparks', 'Étincelles', 0, 1, 'pct'],
    ['doppler', 'Effet Doppler', 0, 1, 'pct'],
  ]],
  ['Lumière', [
    ['disk', 'Éclat du disque', 0, 2, 'pct'],
    ['exposure', 'Exposition', 0.3, 2.5, 'pct'],
    ['glow', 'Halo', 0, 1.5, 'pct'],
    ['glowSize', 'Taille du halo', 0, 1, 'pct'],
    ['heat', 'Chaleur du cœur', 0, 1.2, 'pct'],
    ['ring', 'Anneau de photons', 0, 1.5, 'pct'],
    ['lens', 'Lentille gravitationnelle', 0, 1.25, 'pct'],
    ['jets', 'Jets', 0, 1.5, 'pct'],
    ['contrast', 'Contraste', 0, 1, 'pct'],
    ['sat', 'Saturation', 0, 1.6, 'pct'],
    ['hue', 'Teinte', -180, 180, 'deg'],
    ['vignette', 'Vignettage', 0, 1, 'pct'],
    ['grain', 'Grain', 0, 1, 'pct'],
  ]],
  ['Ciel', [
    ['stars', 'Étoiles', 0, 1.5, 'pct'],
    ['milky', 'Voie lactée', 0, 1.5, 'pct'],
    ['nebula', 'Nébuleuse', 0, 1.5, 'pct'],
    ['skyYaw', 'Orientation du ciel', -180, 180, 'deg'],
    ['skyPitch', 'Hauteur du ciel', -90, 90, 'deg'],
    ['skyRoll', 'Rotation du ciel', -180, 180, 'deg'],
  ]],
];
const COLORS = [
  ['c1', 'Cœur du disque'], ['c2', 'Milieu du disque'], ['c3', 'Bord du disque'],
  ['neb1', 'Nébuleuse 1'], ['neb2', 'Nébuleuse 2'], ['jetCol', 'Jets'], ['bg', 'Fond'],
];

const read = f => fs.readFileSync(path.join(ASSETS, f), 'utf8');
const shaders = {};
for (const f of fs.readdirSync(path.join(ASSETS, 'shaders'))) shaders[f] = read('shaders/' + f);
const presets = JSON.parse(read('presets.json'));

const specs = [];
for (const [, list] of GROUPS) for (const [key, , min, max, kind] of list) specs.push({ key, min, max, kind });
const colors = COLORS.map(c => c[0]);

fs.writeFileSync(path.join(PC, 'data.js'),
  '// Généré par outils/synchro.js à partir de l\'app Android : ne pas modifier ici.\n' +
  'window.TN = ' + JSON.stringify({ shaders, presets, specs, colors }) + ';\n');

fs.mkdirSync(path.join(PC, 'textures'), { recursive: true });
for (const f of ['noise.png', 'lanes.png', 'sky.jpg']) fs.copyFileSync(path.join(ASSETS, 'textures', f), path.join(PC, 'textures', f));

// --------------------------------------------------------------------------------------- project.json
const props = {};
let order = 0;
const add = (key, p) => { props[key] = Object.assign({ order: order++ }, p); };
add('preset', {
  text: 'Modèle', type: 'combo', value: 0,
  options: presets.presets.map((p, i) => ({ label: p.name, value: i })),
});
add('note', { text: 'Les réglages suivants s\'ajoutent au modèle : 0 le laisse tel quel.', type: 'text' });
for (const [title, list] of GROUPS) {
  add('h_' + title, { text: '<b>' + title + '</b>', type: 'text' });
  for (const [key, label, min, max, kind] of list) {
    const unit = { pct: 100, deg: 1, num: 1, dps: 1 }[kind];
    const span = kind === 'deg' && max - min === 360 ? 180 : (max - min) * unit;
    const step = { pct: 1, deg: 1, num: 0.1, dps: 0.05 }[kind];
    const suffix = { pct: ' (%)', deg: ' (°)', num: '', dps: ' (°/s)' }[kind];
    add(key, { text: label + suffix, type: 'slider', min: -span, max: span, step, precision: kind === 'dps' ? 2 : kind === 'num' ? 1 : 0, value: 0, editable: true });
  }
}
add('h_couleurs', { text: '<b>Couleurs</b>', type: 'text' });
add('customColors', { text: 'Mes couleurs', type: 'bool', value: false });
for (const [key, label] of COLORS) {
  add('col_' + key, { text: label, type: 'color', value: presets.defaults[key].join(' '), condition: 'customColors.value == true' });
}
add('h_options', { text: '<b>Options</b>', type: 'text' });
add('quality', {
  text: 'Qualité', type: 'combo', value: 0,
  options: ['Automatique', 'Éco', 'Normale', 'Haute', 'Ultra'].map((label, value) => ({ label, value })),
});
add('fps', {
  text: 'Images par seconde', type: 'combo', value: 30,
  options: [20, 30, 60].map(v => ({ label: String(v), value: v })),
});
add('alive', { text: 'Caméra vivante (tourne lentement autour)', type: 'bool', value: true });
add('mouse', { text: 'Suivre la souris', type: 'bool', value: true });
add('mouseStrength', { text: 'Force du mouvement à la souris (%)', type: 'slider', min: 0, max: 100, step: 1, precision: 0, value: 60, editable: true, condition: 'mouse.value == true' });

const project = {
  contentrating: 'Everyone',
  description: 'Trou noir de Schwarzschild calculé en temps réel : la lumière suit sa vraie trajectoire courbée, ' +
    'devant la Voie lactée. 13 modèles, cadrage, disque, lumière, ciel et couleurs réglables. Même rendu que l\'app Android.',
  file: 'index.html',
  preview: 'preview.jpg',
  tags: ['Sci-Fi'],
  title: 'Trou Noir',
  type: 'web',
  visibility: 'private',
  general: { properties: props },
};
fs.writeFileSync(path.join(PC, 'project.json'), JSON.stringify(project, null, '\t') + '\n');
console.log(Object.keys(shaders).length + ' shaders, ' + presets.presets.length + ' modèles, ' + order + ' réglages');
