// Disque et rayons : ce que partagent la scène (scene.frag), la carte du relief du disque (relief.frag) et les jets
// (jets.frag).
uniform float uInner, uOuter, uTurb;

const float HALF_PI = 1.57079632679;
const float MAX_SWEEP = 10.9956;          // 3,5 π : image directe, image secondaire et anneau de photons
const float BIG = 1.0e9;
const float INV32 = 1.0 / 4294967296.0;
const float KS = 3.0;                     // le disque s'arrête (en douceur) à 3 écarts-types du plan

const float ROWS0 = 5.0;                  // anneaux par doublement du rayon, première octave
const float REPS0 = 2.0;                  // répétitions du bruit autour du disque, première octave
const vec3 NMEAN = vec3(0.4829, 0.5252, 0.4940);      // moyenne du bruit : R amas doux, G filaments, B grain fin

// Les anneaux tournent par rangées, chacune à sa vitesse képlérienne (un nombre entier de tours par boucle) : la
// rotation différentielle ne s'enroule donc jamais, et l'animation boucle sans à-coup. À un instant donné, une rangée
// n'est qu'un décalage dans le bruit, le même pour toute l'image : le processeur les calcule une fois par image
// (RingRows.java ; rangees dans tools/harness/index.html). Par octave (5, 10, 20, 40 puis 80 rangées par doublement du
// rayon), pour chaque rangée i entre les rayons 1,6 et 26 (les bornes des réglages) : xy = où lire le bruit de la
// rangée i (décalage en azimut, ligne), zw = la même chose pour la rangée i + 1, à laquelle elle se mélange.
layout(std140) uniform Rows { highp vec4 uRow[630]; };
const int ROW0 = -3, ROW1 = 15, ROW2 = 50, ROW3 = 118, ROW4 = 253;       // place de la rangée 0 de chaque octave

// Relief du gaz : le gaz dense est gonflé. L'écart-type local du profil vertical est multiplié par s, tiré de la
// première octave d'anneaux (canal R : les amas de shadeQuarter) ; la masse de chaque colonne ne change pas.
const float RLF = 0.42;                   // log de s par unité de turbulence et par écart-type du bruit
const float RCL = 1.5;                    // bruit borné (écarts-types) : s va de 0,53 à 1,88
const vec2 RMAP = vec2(0.5, 1.4);         // s dans la carte, en octets : s = RMAP.x + RMAP.y × valeur
// La carte va du bord interne au bord externe, avec la marge d'un demi-pixel de cellEdges, en log2 du rayon.
float mapLo() { return log2(max(uInner * 0.95, 1.0)); }
float mapHi() { return log2(uOuter * 1.05 + 0.5); }
