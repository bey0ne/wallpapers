// Trou noir de Schwarzschild (rayon de l'horizon = 1) vu à travers sa propre gravité.
//
// Chaque pixel suit un rayon de lumière dans son plan orbital avec l'équation de Binet
//   u'' = -u + 1,5 u²   (u = 1/r, dérivée par rapport à l'angle balayé)
// intégrée par Runge-Kutta d'ordre 4. Le disque a une vraie épaisseur (profil gaussien) : la latitude du
// rayon est connue analytiquement, donc chaque traversée de l'épaisseur est découpée en cellules dont la
// masse de gaz est calculée exactement, et le pas d'intégration tombe au début de chacune. Un champ de
// Jacobi (rayon voisin) est intégré en même temps : il donne la taille du pixel sur le disque et sur le
// ciel, donc un filtrage sans scintillement.

uniform highp uint uTick;    // phase de la boucle d'animation : 0 … 2^32 sur une heure

#include "disk.glsl"
uniform float uSpeed, uDoppler, uThick, uDust, uDisk, uSparks, uHeat;
uniform float uLens, uRing;
uniform vec2 uRes, uOutRes;     // tailles de la scène et de la sortie (px)
uniform vec3 uC1, uC2, uC3, uJetCol;
uniform int uSteps;          // pas d'intégration par demi-tour
uniform int uSheets;         // cellules par traversée franche du disque : 1 (éco) ou 3
uniform sampler2D uRelief;   // carte du relief du gaz (relief.frag)
uniform sampler2D uLanes;    // couloirs de poussière : masque net m (tools/gen-lanes.js), et m (1 - m)

in vec2 vQ;
flat in vec3 vCam, vFw, vRt, vUp;
flat in float vPix;
flat in vec3 vPal;           // palette du disque (voir scene.vert)
#ifdef DEFERRED_SKY
uniform sampler2D uNoise;    // bruit répétable : R amas doux, G filaments, B grain fin
#else
#include "sky.glsl"
#endif
#ifndef NO_JETS
#ifdef DEFERRED_SKY
uniform sampler2D uJetLight; // lumière des jets (jets.frag)
#else
#include "jets.glsl"
#endif
#endif
// Octaves d'anneaux lues, de 3 à 5 selon la qualité. Fixées à la compilation, un programme par valeur : une octave
// présente dans le code mais sautée coûterait presque autant qu'une octave lue.
#ifndef OCT
#define OCT 5
#endif
layout(location = 0) out vec4 fragColor;
#ifdef DEFERRED_SKY
// La scène ne dessine pas le ciel : composite.frag le fait à la finesse de l'écran (sinon, en Éco ou en Normale, ses
// étoiles prendraient la taille d'un pixel de la scène, puis seraient agrandies), et glow.frag pour le halo. Il leur
// faut : la transmission T (alpha de fragColor) ; l'angle dont la lentille fait tourner le rayon dans son plan orbital
// (en deux demi-flottants, la valeur arrondie puis le reste, pour garder la précision des 32 bits), l'empreinte du
// pixel sur le ciel rapportée à sa taille et, encore, T : le poids du point quand la lentille est interpolée (fragLens).
layout(location = 1) out vec4 fragLens;
#endif

const float EK = 0.011109;                // exp(-KS² / 2)
const float NORM = 2.46054;               // masse du profil vertical sur toute l'épaisseur (en écarts-types)
// Longueur d'une cellule, en part du rayon local. Le motif des couloirs de poussière, très contrasté, n'y est lu qu'en
// quatre points : trop longue, elle passe d'un coup de claire à poussiéreuse d'un pixel au suivant. Plus elle est courte,
// plus l'image approche d'un calcul très fin (LF 0,02), et plus elle coûte. Écart à ce calcul, en niveaux sur 255 et en
// moyenne sur 12 vues : 6,7 à 8 %, 5,8 à 7 %, 4,1 à 5 %.
const float LF = OCT > 4 ? 0.05 : 0.07;
const float TURNS1 = 1336.0;              // tours par boucle au rayon 1 (une orbite en 14 s au rayon 3)
const float KAP = 8.0;                    // opacité du gaz et de la poussière : un gaz dense, qui fait des nuages
const float TAPER = 0.3;                  // part de l'épaisseur qui reste au bord externe (le disque s'y amincit)
const float KZ0 = 3.0;                    // texels de bruit par écart-type de hauteur (première octave des motifs)
const float LODBIAS = 1.0;                // flou des textures des motifs, en niveaux de mipmap

// ---------------------------------------------------------------------------------------------------
// Matière du disque : un quart de cellule, sa densité, sa lumière (anneaux : voir uRow dans disk.glsl)
// ---------------------------------------------------------------------------------------------------
vec3 ramp(float q) {
    vec3 c = mix(uC3, uC2, smoothstep(0.0, 0.55, q));
    c = mix(c, uC1, smoothstep(0.45, 1.0, q));
    float m = max(c.r, max(c.g, c.b));
    return mix(c, vec3(m), uHeat * smoothstep(0.9, 1.6, q));
}

float erfB(float x) {                      // erreur < 2e-4
    float x2 = x * x, ax = 0.147 * x2;
    return sign(x) * sqrt(1.0 - exp(-x2 * (1.2732395 + ax) / (1.0 + ax)));
}

// Quart d'une cellule qui traverse plus d'un écart-type de hauteur : la hauteur y passe presque linéairement de a à b (en
// écarts-types locaux ; ea, eb : leur erf / √2). x : sa densité moyenne (1 - EK au cœur du plan), profil gaussien ramené à
// zéro au bord de l'épaisseur ; y : celle de ses couches externes (vers 1,1 à 1,5 écart-type du plan). Un quart presque à
// hauteur constante prend la valeur en son milieu ; un quart tout entier au-delà de 1,5 écart-type, d'un même côté du
// plan, est tout entier dans les couches externes.
vec2 steepPart(float a, float b, float ea, float eb) {
    const float e1 = 0.728668, e2 = 0.866386;          // erf(1,1 / √2), erf(1,5 / √2)
    float d = b - a, m = 0.5 * (a + b), de = eb - ea, level = step(abs(d), 0.05);
    float inner = clamp(eb, -e1, e1) - clamp(ea, -e1, e1) + clamp(eb, -e2, e2) - clamp(ea, -e2, e2);
    float mass = 1.2533141 * de - EK * (clamp(b, -KS, KS) - clamp(a, -KS, KS));
    float dens = max(mix(mass / (d + level), exp(-0.5 * m * m) - EK, level), 0.0);
    float outer = clamp(1.0 - 0.5 * inner / (de + step(abs(de), 1.0e-6)), 0.0, 1.0);
    return dens * vec2(1.0, mix(outer, smoothstep(0.9, 1.7, abs(m)), level));
}

// Une cellule longue lit ses textures moyennées sur sa partie visible : le bruit y perd des détails, donc de la
// variance. Les seuils appliqués ensuite (filaments, amas, couloirs de poussière, étincelles) ne sont pas
// linéaires : appliqués tels quels à un bruit adouci, ils s'éteignent ou saturent, alors que la cellule doit
// rendre la moyenne du motif net qu'elle couvre. On suit donc la variance ôtée au-delà de l'empreinte d'un point
// de l'écran et on prend l'espérance de chaque seuil. Le point de l'écran, et non le pixel de la scène : une scène
// moins fine que l'écran (qualités réduites) rend ainsi, pixel par pixel, la moyenne des points qu'il couvre, et
// garde l'éclat de la scène fine. Mesuré depuis son propre pixel, le motif s'adoucissait à mesure que la qualité
// baisse, et ses seuils éclaircissaient le disque (de 11 % en Éco sous l'ombre).
// Part de la variance du bruit qui subsiste quand il est lu au niveau de flou l (mesurée sur noise.png en lecture
// trilinéaire ; une rampe suffit à partir du niveau 2, à 0,03 près), par canal : R amas doux, G filaments,
// B grain fin. NVAR : leur variance sans flou. Une octave trop fine pour le pixel s'estompe vers la moyenne du bruit
// (NMEAN) : vers 0,5, elle assombrirait le motif adouci, d'autant plus qu'il est moyenné.
const vec3 NVAR = vec3(0.0412, 0.0528, 0.0410);
// Octaves d'anneaux de la qualité la plus fine. Une qualité réduite en lit moins (OCT) : les autres comptent comme
// des octaves trop fines pour la cellule (à leur moyenne, leur variance dans les moments). Sans elles, le motif
// était renormalisé sur moins d'octaves : plus contrasté, et l'image plus claire.
const int OCTAVES = 5;
const float LREPS[OCTAVES] = float[OCTAVES](1.0, 1.5849625, 2.3219281, 3.0, 3.5849625);   // log2 des répétitions : 2, 3, 5, 8, 12
const float WSUM = 3.23310256;             // 1 + 0,78 + 0,78² + 0,78³ + 0,78⁴ : poids total des octaves
vec3 noiseKeep(float l) {
    return clamp((vec3(6.4, 6.1, 5.4) - l) * vec3(0.27027, 0.22727, 0.25), 0.0, 1.0);
}

// Moments E[s], E[s²], E[s³], E[s⁴] de s = smoothstep(a, b, x) quand x a perdu la variance v. La transition de
// s^n (sa dérivée, vue comme une densité sur [a, b] de largeur w) a pour centre a + SSM[n] w et pour variance
// SSV[n] w² ; on l'élargit autour de son centre jusqu'à ce que sa variance ait gagné v. Avec v = 0, ce sont
// exactement les puissances du seuil. ssWiden donne cet élargissement, le même pour toute la cellule.
const vec4 SSM = vec4(0.5, 0.628571, 0.692857, 0.732867);
const vec4 SSV = vec4(0.05, 0.033469, 0.024494, 0.019150);
vec4 ssWiden(float a, float b, float v) { return inversesqrt(1.0 + v / (SSV * ((b - a) * (b - a)))); }
vec4 ssMoments(float a, float b, vec4 widen, float x) {
    vec4 t = clamp(SSM + ((x - a) / (b - a) - SSM) * widen, 0.0, 1.0);
    vec4 s = t * t * (3.0 - 2.0 * t);
    return vec4(s.x, s.y * s.y, s.z * s.z * s.z, (s.w * s.w) * (s.w * s.w));
}

// Dégradé du bord externe (1 en deçà de 0,62 uOuter, 0 au bord), dont la transition est élargie par la variance v
// perdue par le tracé irrégulier du bord (comme ssMoments) : (rayon où elle finit, sa largeur, -1 / largeur).
vec3 edgeOf(float v) {
    float w = sqrt(0.1444 * uOuter * uOuter + 20.0 * v);
    return vec3(0.81 * uOuter + 0.5 * w, w, -1.0 / w);
}
// Sa moyenne entre les rayons r1 et r2 : le long d'une cellule longue qui entre par le bord, la matière croît fortement.
float edgeAvg(float r1, float r2, vec3 e) {
    vec2 q = vec2(r1, r2) - e.x;
    if (abs(q.y - q.x) < 1.0e-3 * uOuter) return smoothstep(0.0, 1.0, 0.5 * (q.x + q.y) * e.z);
    vec2 s = clamp(q * e.z, 0.0, 1.0), f = min(q + e.y, 0.0) - e.y * s * s * s * (1.0 - 0.5 * s);
    return clamp((f.y - f.x) / (q.y - q.x), 0.0, 1.0);
}

// Bruit d'une octave d'anneaux, en écart à sa moyenne : les rangées i et i + 1 (row, voir uRow) mélangées par f.
//   reps : répétitions autour du disque ; z : hauteur dans le gaz, en texture ; l : niveau de flou
vec3 ring(vec4 row, float f, float th01, float reps, float z, float l) {
    vec3 a = textureLod(uNoise, vec2(th01 * reps + row.x, row.y + z), l).rgb;
    vec3 b = textureLod(uNoise, vec2(th01 * reps + row.z, row.w + z), l).rgb;
    return mix(a, b, f) - NMEAN;
}

// ---------------------------------------------------------------------------------------------------
// Le rayon
// ---------------------------------------------------------------------------------------------------
// Une puce graphique garde les valeurs d'un calcul en cours dans des registres, en petit nombre ; celles qui n'y tiennent
// pas passent par la mémoire, bien plus lente. Sur une puce Intel (Iris Xe), la limite mesurée est d'environ 120 valeurs
// par point. L'éclairage d'une cellule, ajouté à tout ce que le tracé gardait pour la suite, en demandait 162. Le tracé
// ne garde donc que l'état du rayon et recalcule le reste après chaque cellule éclairée (setupRay, cellSpan) : une
// centaine de valeurs au plus. Avec les tris de cellNear et de cellRelief, la scène y prend 28 à 46 % de temps en moins
// selon la vue, à image identique. Garder deux ou trois valeurs de plus d'un bout à l'autre du tracé suffit à perdre une
// partie du gain : mesurer chaque ajout.

// Les mêmes en tout point de l'image (fixées au début de main).
float gK, gU0, gSq0, gHmax;     // 1,5 uLens ; 1 / distance de la caméra, √(1 - gU0) ; pas d'intégration maximal
float gSig, gIsig;              // écart-type du profil vertical (hauteur / rayon) ; son inverse
float gSk;                      // sinus de la latitude où finit le gaz le plus gonflé
float gSgn, gTurns;             // sens de rotation du disque ; tours par boucle au rayon 1
vec3 gEr;                       // direction de la caméra, vue du trou noir
vec2 gMap;                      // place d'un rayon dans la carte du relief : (log2 r - gMap.x) gMap.y
// Propres au rayon (setupRay).
float gPix, gCosA, gSinA;       // angle couvert par un pixel ; angle de départ, compté depuis le trou noir
vec3 gEt;                       // direction du départ dans le plan orbital : le rayon est en cos(phi) gEr + sin(phi) gEt
float gPhin;                    // angle phi où sa latitude est la plus grande
float gDel;                     // demi-largeur angulaire d'une traversée du disque
// Toujours nul, mais le compilateur ne peut pas le savoir (voir main). Ajouté à une donnée, il l'empêche de reconnaître
// un calcul déjà fait et d'en garder le résultat tout au long de l'éclairage.
float gZ = 0.0;

void setupRay() {
    vec2 q = vQ + gZ;
    vec3 rd = vFw + vRt * q.x + vUp * q.y;
    float rl = length(rd), cz = length(vFw) / rl;
    vec3 d = rd / rl;
    gPix = vPix * cz * sqrt(cz);
    // plan orbital du rayon
    gCosA = -dot(d, gEr);
    vec3 tv = d + gCosA * gEr;
    gSinA = max(length(tv), 1.0e-5);
    gEt = tv / gSinA;
    // latitude du rayon : sin(lat) = An cos(phi - gPhin)
    float An = sqrt(gEr.y * gEr.y + gEt.y * gEt.y);
    gPhin = An > 1.0e-6 ? atan(gEt.y, gEr.y) : 0.0;
    gDel = An > gSk ? asin(gSk / An) : HALF_PI;
}
float raySlope() { return gU0 * gSq0 * gCosA / gSinA; }                   // du/dphi au départ
float rayNy() { return gEr.z * gEt.x - gEr.x * gEt.z; }                   // normale au plan orbital : composante verticale
float rayImpact() {                                                       // paramètre d'impact
    float v = raySlope();
    return inversesqrt(max(v * v + gU0 * gU0 * (1.0 - uLens * gU0), 1.0e-12));
}
// Premier passage du plan du disque : celui dont la traversée contient la caméra (elle est dans l'épaisseur du disque, et
// ce passage peut être derrière elle), ou sinon le suivant.
float firstCross() { float pc = mod(gPhin + HALF_PI, PI); return pc - PI + gDel > 0.0 ? pc - PI : pc; }

// Le rayon (u, v) à phi + d, depuis son état (u, v) en phi : développement limité à l'ordre 3.
vec2 rayAt(float d, float u, float v) {
    float a = u * (gK * u - 1.0), j = v * (2.0 * gK * u - 1.0);
    return vec2(u + d * (v + d * (0.5 * a + d * j * (1.0 / 6.0))), v + d * (a + 0.5 * d * j));
}

// ---------------------------------------------------------------------------------------------------
// Une cellule du disque et ses quatre quarts
// ---------------------------------------------------------------------------------------------------
struct Cell {
    float fp;                   // empreinte du pixel sur le disque
    float a, dp;                // portion comprise dans le disque : son début (depuis celui de la cellule), sa longueur
    float du;                   // pente de u le long de la cellule
    float xa, x1, x2;           // hauteur le long de cette portion, en écarts-types : xa + (x1 + x2 f) f, f de 0 à 1
    float th, dth;              // azimut de son milieu, en tours ; sa variation par radian de phi
    float s0; vec4 sv;          // relief du gaz à son début, puis à la fin de chaque quart
    // commun aux quatre quarts (fin de cellShade)
    float hw;                   // demi-étendue en rayon sur laquelle un quart est moyenné
    float lod0, lodBig;         // niveaux de flou : anneaux (pour une répétition autour du disque), grandes structures
    vec3 lane;                  // masque des couloirs : étendue lue en rayon, le long de l'orbite ; part qui revient au pixel
    vec3 fadeA; vec2 fadeB;     // effacement de chaque octave trop fine pour cette étendue
    vec4 wFil; vec2 wCl;        // élargissement des seuils : filaments, amas…
    float wDust, spark;         // … poussière ; étincelles (ou leur éclat moyen, sans la dernière octave)
    float edge;                 // largeur du dégradé du bord externe (edgeOf)
    float ge;                   // décalage Doppler
};

// Un quart de cellule traversé par le rayon : sa lumière s'ajoute à C, son opacité réduit T.
//   ur, vr : le rayon au début de la cellule
//   fA     : début du quart, de 0 à 1 le long de la portion comprise dans le disque ; sA, sB : relief à ses deux bouts
//   fr     : où lire le motif, de 0 à 1 le long du quart
//   colm   : épaisseurs de disque traversées dans ce quart (1 = tout le disque vu de face)
//   hf     : part de cette masse prise par les couches externes
void shadeQuarter(inout vec3 C, inout float T, Cell c, float ur, float vr, float fA, float fr,
                  float sA, float sB, float colm, float hf) {
    // rayon au point lu, au début du quart, à sa fin ; azimut de ce point, en tours
    float fm = fA + 0.25 * fr, fB = fA + 0.25, ua = ur + c.du * c.a, ub = c.du * c.dp;
    float r = 1.0 / rayAt(c.a + c.dp * fm, ur, vr).x, rA = 1.0 / (ua + ub * fA), rB = 1.0 / (ua + ub * fB);
    float th01 = c.th + c.dth * (c.dp * (fm - 0.5));
    // hauteur du point lu, en écarts-types locaux, et sa variation d'un bout à l'autre du quart ; part des couches externes
    float x = (c.xa + (c.x1 + c.x2 * fm) * fm) / mix(sA, sB, fr), halo = smoothstep(0.9, 1.7, abs(x));
    float dx = abs((c.xa + (c.x1 + c.x2 * fB) * fB) / sB - (c.xa + (c.x1 + c.x2 * fA) * fA) / sA);
    float hwP = 0.5 * max(c.fp, 1.0e-5), cov = clamp((min(r + hwP, uOuter) - max(r - hwP, uInner)) * 0.5 / hwP, 0.0, 1.0);
    float lo = clamp(r - c.hw, uInner, uOuter), w = max(min(r + c.hw, uOuter) - lo, 0.0);
    float lr = log2(lo + 0.5 * w);

    // --- grandes structures : bras spiraux en rotation rigide (lente)
    vec2 suv = vec2((th01 + gSgn * float(uint(gTurns * 0.012 + 0.5) * uTick) * INV32) * 2.0 - gSgn * lr * 0.62, lr * 0.9 + 0.37);
    float big = textureLod(uNoise, suv, c.lodBig).r;
    // Couloirs de poussière : un seuil sur deux couches du bruit (voir tools/gen-lanes.js). Appliqué au bruit déjà
    // flouté, ce seuil ne rendait pas la moyenne du masque net : la cellule s'assombrissait d'autant plus que le
    // quart était long, et un flou plus court que le quart laissait ses lectures successives glisser sur les
    // couloirs (stries verticales). Le masque net est précalculé, et lu en moyenne sur l'étendue du quart : en rayon
    // sur toute sa longueur, le long de l'orbite sur sa largeur seulement (filtrage anisotrope ; un flou rond
    // élargirait les couloirs en travers et assombrirait le disque). Texture : u = suv.x, v = (suv.y - 0,75) / 4.
    // Hors des couloirs le gaz brille, dedans la poussière le cache : la lumière d'un masque moyen n'est pas la moyenne des
    // deux. Le second canal, moyenne de m (1 - m), donne la variance de m dans l'étendue lue ; la part due au pixel, où
    // les deux se voient côte à côte, est éclairée en deux valeurs de même moyenne et de même variance (exact pour un
    // masque tout ou rien). Le long du rayon, gaz et poussière se mêlent : la moyenne y convient.
    vec2 lm = textureGrad(uLanes, vec2(suv.x, (suv.y - 0.75) * 0.25), c.lane.x * vec2(-gSgn * 0.62, 0.225), vec2(c.lane.y, 0.0)).rg;
    float ls = sqrt(max(c.lane.z * (1.0 - lm.y / max(lm.x * (1.0 - lm.x), 1.0e-4)), 0.0));
    vec2 lane = lm.x * (1.0 - ls) + vec2(0.0, ls), lw = vec2(1.0 - lm.x, lm.x);      // sans et avec poussière ; leurs parts

    // --- anneaux en rotation différentielle : de plus en plus fins et étirés le long des orbites
    // (les couches externes, diffuses, se passent des octaves fines)
    float lz = log2(max(dx * KZ0, 1.0e-3)), z = x * (KZ0 / 256.0);
    vec3 y = lr * vec3(5.0, 10.0, 20.0), i = floor(y), f = y - i;
    f = f * f * (3.0 - 2.0 * f);
    vec3 l = max(max(c.lod0 + vec3(LREPS[0], LREPS[1], LREPS[2]), lz + vec3(0.0, 1.0, 2.0)), 0.0) + LODBIAS;
    vec3 n = c.fadeA.x * ring(uRow[int(i.x) + ROW0], f.x, th01, 2.0, z, l.x)
           + (0.78 * c.fadeA.y) * ring(uRow[int(i.y) + ROW1], f.y, th01, 3.0, z * 2.0, l.y)
           + (0.6084 * c.fadeA.z) * ring(uRow[int(i.z) + ROW2], f.z, th01, 5.0, z * 4.0, l.z);
#if OCT > 3
    vec2 y2 = lr * vec2(40.0, 80.0), i2 = floor(y2), f2 = y2 - i2;
    f2 = f2 * f2 * (3.0 - 2.0 * f2);
    vec2 l2 = max(max(c.lod0 + vec2(LREPS[3], LREPS[4]), lz + vec2(3.0, 4.0)), 0.0) + LODBIAS;
    n += (0.474552 * c.fadeB.x) * ring(uRow[int(i2.x) + ROW3], f2.x, th01, 8.0, z * 8.0, l2.x);
#endif
#if OCT > 4
    vec3 last = c.fadeB.y * ring(uRow[int(i2.y) + ROW4], f2.y, th01, 12.0, z * 16.0, l2.y);
    n += 0.37015056 * last;
#endif
    float soft = NMEAN.r + n.r * (1.0 / WSUM), ridge = NMEAN.g + n.g * (1.0 / WSUM);

    // --- matière : moyennes sur le motif net que couvre la cellule (voir ssMoments)
    vec4 mF = ssMoments(0.42, 0.68, c.wFil, ridge);                                           // filaments
    vec4 mC = ssMoments(0.36, 0.66, c.wCl.xyyy, mix(soft, big, 0.30));                        // amas
    float ke = (big - 0.5) * uOuter * 0.34 * uTurb;                                           // tracé irrégulier du bord
    float edge = edgeAvg(rA + ke, rB + ke, vec3(0.81 * uOuter + 0.5 * c.edge, c.edge, -1.0 / c.edge));
    // Densité D = (0,30 + 1,3 amas)(0,55 + 0,9 fil) et éclat G = (0,10 + 1,9 fil²)(0,40 + amas), dosés par uTurb.
    // Le gaz dense est aussi le plus brillant : l'émission suit la moyenne du produit G·D, pas le produit des
    // moyennes. Amas et filaments sont indépendants, et tout est polynomial en eux : les moments suffisent.
    float u = uTurb, u0 = 1.0 - uTurb;
    float Dc = 0.30 + 1.3 * mC.x, Gc = 0.40 + mC.x, GDc = 0.12 + 0.82 * mC.x + 1.3 * mC.y;
    float Df = 0.55 + 0.9 * mF.x, Gf = 0.10 + 1.9 * mF.y, GDf = 0.055 + 0.09 * mF.x + 1.045 * mF.y + 1.71 * mF.z;
    float density = u0 + u * Df * Dc;
    float GD = u0 * u0 + u0 * u * (Gf * Gc + Df * Dc) + u * u * GDf * GDc;
    // filaments moyens vus par l'émission (ils teintent la couleur)
    float filW = (u0 * u0 * mF.x + u0 * u * ((0.10 * mF.x + 1.9 * mF.z) * Gc + (0.55 * mF.x + 0.9 * mF.y) * Dc)
                + u * u * (0.055 * mF.x + 0.09 * mF.y + 1.045 * mF.z + 1.71 * mF.w) * GDc) / GD;

    // --- lumière : la température règle la couleur et l'éclat ; le décalage Doppler la déplace. Moyenne sur l'étendue
    // du quart, en deux points de Gauss. q la situe dans la palette : 0 pour le gaz le plus froid, 1 pour le plus chaud.
    vec2 t = vec2(tgas((lo + w * 0.211325) / uInner), tgas((lo + w * 0.788675) / uInner)) * c.ge, q = (t - vPal.x) * vPal.y;
    // Au-delà du bout de la palette (q = 1,6 : voir ramp), où seul un fort décalage Doppler mène, l'éclat suit le
    // rayonnement réel : la puissance 4 de la température. Prolongée, l'exponentielle le multipliait par des milliers.
    vec2 h = max(t * vPal.z, 1.0); h *= h;
    vec2 e = 0.5 * exp2(4.3 * (min(q, 1.6) - 1.0)) * (h * h);
    float inten = e.x + e.y, qm = dot(q, e) / inten;
    vec3 S = ramp(qm + uTurb * 0.30 * (filW - 0.45)) * (inten * (GD / density) * uDisk * 4.0);

    // --- transfert : gaz émetteur et poussière (dans les couches externes) mélangés dans la cellule
    float gas = 1.98 * density;
    vec2 dust = uDust * 17.0 * lane * ssMoments(0.05, 0.45, vec4(c.wDust), soft).x;
    vec2 tau = KAP * edge * colm * (gas * (1.0 - 0.6 * hf) + dust * hf);
    vec2 al = lw * (1.0 - exp(-tau));
    float alpha = al.x + al.y;
    // La lumière qui sort : la part de l'opacité due au gaz émetteur (le reste est de la poussière) et
    // l'assombrissement des couches externes, pris au point lu.
    float gasM = gas * (1.0 - 0.6 * halo);
    vec2 sq = (1.0 - 0.15 * halo) * (1.0 - 0.8 * uDust * lane * (1.0 - halo));
    vec3 emit = S * dot(al, sq * gasM / max(gasM + dust * halo, 1.0e-6));

    // --- étincelles : débris brillants entraînés par le disque, près du plan ; sans la dernière octave, qui les porte,
    // il n'en reste que l'éclat moyen
    if (uSparks > 0.0) {
#if OCT > 4
        float sp2 = ssMoments(0.80, 0.97, vec4(c.spark), NMEAN.b + last.b).y;
#else
        float sp2 = c.spark;
#endif
        emit += ramp(qm + 0.3) * (sp2 * 14.0 * uSparks * edge * (0.25 + inten) * (1.0 - halo) * min(colm * 1.44, 1.0));
    }
    C += (T * cov) * emit;
    T *= 1.0 - alpha * cov;
}

// Origine de la chaîne de cellules en cours : 1 si ses bords sont à phi fixe (cellules de longueur cellMax, fin de
// traversée, entrée par une surface plate du gaz), 0 s'ils sont à distance fixe (la caméra est dans l'épaisseur et le rayon
// y commence, ou la surface du gaz monte brusquement devant lui), entre les deux sinon. Le rayon voisin, dans le même
// plan, découpe alors ses cellules aux mêmes phi ou aux mêmes distances, ce qui fixe le glissement du point lu d'un pixel
// à l'autre (voir cellShade).
float gAnchorPhi = 1.0;
// Relief du gaz aux points d'une cellule (azimut th01 en tours, lr de mapLo à mapHi ramené de 0 à 1), lu dans sa carte
// (relief.frag). Le filtre ne dépend que de l'état local du rayon au milieu de la cellule, jamais du découpage en
// cellules : mix4 choisit le niveau de flou, et une octave trop fine pour l'étendue lue s'efface vers 1 (keep).
float reliefAt(float lr, float th01, vec4 mix4, float keep) {
    return 1.0 + keep * (RMAP.x - 1.0 + RMAP.y * dot(textureLod(uRelief, vec2(th01, lr), 0.0), mix4));
}
// s le long de la cellule (f de 0 à 1), linéaire entre ses cinq points
float sAt(float s0, vec4 sv, float f) {
    return s0 + dot(vec4(sv.x - s0, sv.y - sv.x, sv.z - sv.y, sv.w - sv.z), clamp(4.0 * f - vec4(0.0, 1.0, 2.0, 3.0), 0.0, 1.0));
}

// Densité le long de chaque quart de cellule : linéaire de A (début) à B (fin), négative là où il n'y a plus de gaz.
// Sa moyenne, la partie négative comptée pour zéro.
vec4 rampMean(vec4 A, vec4 B) {
    vec4 p = max(A, 0.0) + max(B, 0.0);
    return 0.5 * p * p / max(abs(A) + abs(B), 1.0e-12);
}
// Place, de 0 à 1 le long de chaque quart, où une part q de sa masse est franchie.
vec4 rampPos(vec4 A, vec4 B, vec4 q) {
    vec4 a = max(A, 0.0), b = max(B, 0.0), d = B - A;
    vec4 near = max(step(abs(d), 1.0e-3 * (abs(A) + abs(B))), step(a + b, vec4(0.0)));
    return mix((sqrt(a * a + (b * b - a * a) * q) - A) / mix(d, vec4(1.0), near), q, near);
}
// Place, de 0 à 1 le long de la cellule, où une part q de son opacité est franchie. L'opacité cumulée est connue aux quarts
// de la cellule (M, M.w = 1) ; M0 : la même, un quart plus tôt ; Mi : l'inverse de l'opacité de chaque quart.
float cellPos(vec4 M0, vec4 Mi, vec4 A, vec4 B, float q) {
    vec4 m = clamp((q - M0) * Mi, 0.0, 1.0);
    return 0.25 * dot(rampPos(A, B, m) * step(1.0e-6, m), vec4(1.0));
}
// Profondeur optique moyenne d'où sort la lumière d'une couche d'épaisseur optique t, en part de t.
vec4 outDepth(vec4 t) {
    vec4 e = exp(-t), low = step(t, vec4(0.05));
    return mix((1.0 - (1.0 + t) * e) / mix(t * (1.0 - e), vec4(1.0), low), 0.5 - t / 12.0, low);
}

// Longueur maximale d'une cellule selon la pente du rayon : courte s'il plonge, car sa distance au trou change vite.
// Évaluée au début même de la cellule, un point qui varie continûment d'un pixel à l'autre : la découpe aussi.
float cellLimit(float u, float v) { return LF * u * inversesqrt(u * u + v * v); }

// Longueur maximale d'une cellule, quelle que soit la pente du rayon : la traversée partagée en uSheets, ou un pas
// d'intégration
float cellMax() { return min(2.0 * gDel / float(uSheets), gHmax); }
// Fin (cHi) de la cellule qui commence à phi, dans la traversée qui finit à pEnd.
//   bord : elle s'arrête à la longueur wk (cellMax) ou au bout de la traversée, et non à celle que permet la pente du rayon
//   bout : elle termine la traversée
void cellSpan(float phi, float u, float v, float pEnd, float wk, out float cHi, out bool bord, out bool bout) {
    float lim = phi + cellLimit(u, v);
    cHi = min(min(lim, phi + wk), pEnd);
    bord = cHi < lim - 1.0e-6;
    bout = cHi > pEnd - 1.0e-4 * wk;
}

// Tri rapide d'une cellule de largeur w : faux si elle passe tout entière au-delà du bord externe du disque, ou en deçà
// de son bord interne. Plus de la moitié des cellules sont dans ce cas quand la caméra rase le disque. L'empreinte du
// pixel, qui élargit ces bords, est majorée.
bool cellNear(float w, float u, float v, float ju, float jv) {
    float u1 = rayAt(w, u, v).x, lo = min(u, u1), hi = max(u, u1), l2 = lo * lo, e = 0.5 * abs(ju + 0.5 * w * jv);
    return hi * (uOuter * l2 + e) > l2 && lo * (uInner * l2 - e) < l2;
}

// Hors du disque, au-delà de son bord externe ou dans le creux central : longueur jusqu'à ce bord, où une parabole mène le
// rayon ; sans limite s'il n'y revient pas. gap : l'écart en u jusqu'au bord, moins une marge de 2 % et de l'empreinte du
// pixel (bornée : elle grandit sans fin quand le rayon part au loin). Nul si le rayon est dans le disque ou à sa portée.
float discJump(float u, float v, float ju) {
    vec2 ue = 1.0 / vec2(uOuter, uInner), m = min(vec2(abs(ju)), 0.3 * ue) + 0.02 * ue;
    float gap = max(ue.x - m.x - u, 0.0) + min(ue.y + m.y - u, 0.0);
    float q = v * v + 2.0 * u * (gK * u - 1.0) * gap, s = sign(gap) * v + sqrt(max(q, 0.0));
    return gap == 0.0 ? 0.0 : q > 0.0 && s > 0.0 ? 2.0 * abs(gap) / s : BIG;
}

// Une cellule de largeur w ; le pas d'intégration est tombé à son début (u, v, ju, jv). Le rayon le long de la cellule
// (développement limité) donne la portion comprise entre les bords du disque, élargis d'un demi-pixel. Faux s'il n'y en a
// pas. cLim : 1 pour une cellule raccourcie par cellLimit, 0 si cellMax la limite.
bool cellEdges(out Cell c, float w, float cLim, float u, float v, float ju, float jv) {
    float du = rayAt(w, u, v).x - u;
    vec2 mid = rayAt(0.5 * w, u, v);
    float r = 1.0 / mid.x, vr = mid.y * r;
    c.fp = abs(ju + 0.5 * w * jv) * r * r / mix(1.0, 1.0 + vr * vr, cLim);
    float uO = 1.0 / (uOuter + 0.5 * c.fp), uI = 1.0 / max(uInner - 0.5 * c.fp, 1.0);
    float ta = 0.0, tb = 1.0;
    if (abs(du) > 1.0e-6 * u) {
        float t1 = (uO - u) / du, t2 = (uI - u) / du;
        ta = max(ta, min(t1, t2));
        tb = min(tb, max(t1, t2));
    } else if (u < uO || u > uI) tb = -1.0;
    c.a = w * ta; c.dp = w * (tb - ta); c.du = du / w;
    return tb > ta;
}

// Hauteur, azimut et relief du gaz le long de cette portion. Faux si elle passe tout entière au-delà de l'épaisseur du
// gaz, d'un même côté du plan : la cellule est vide.
//   fIn : où le rayon entre dans le gaz, de 0 à 1 le long de la portion ; 0 s'il y est dès le début
//   fAn : origine de la découpe qui part de là (voir gAnchorPhi)
bool cellRelief(inout Cell c, float cLo, float u, float v, float ju, float jv, out float fIn, out float fAn) {
    fIn = 0.0; fAn = 1.0;
    // Hauteur : (gEr.y cos phi + gEt.y sin phi) / sig, au milieu (xm), puis aux deux bouts, à ± dp / 2 (xa, xb) ; entre les
    // trois, une parabole.
    float dm = c.a + 0.5 * c.dp, pm = cLo + dm, cp = cos(pm), sp = sin(pm), q = 0.25 * c.dp * c.dp;
    float cd = 1.0 - q * (0.5 - q * (1.0 / 24.0)), sd = 0.5 * c.dp * (1.0 - q * (1.0 / 6.0 - q * (1.0 / 120.0)));
    float xm = (gEr.y * cp + gEt.y * sp) * gIsig, xd = (gEt.y * cp - gEr.y * sp) * gIsig * sd, xe = xm * cd, xb = xe + xd;
    c.xa = xe - xd; c.x2 = 4.0 * (xe - xm); c.x1 = 2.0 * xd - c.x2;
    float ua = u + c.du * c.a, ub = c.du * c.dp, rA = 1.0 / ua;
    vec4 rq = 1.0 / (ua + ub * vec4(0.25, 0.5, 0.75, 1.0));
    // gap : la hauteur la plus proche du plan, à comparer à l'épaisseur du gaz ; d'abord du plus gonflé qui puisse se
    // trouver à cette distance du trou noir (près du bord externe, le disque est mince), sans lire le relief…
    float gap = min(c.xa * xb, c.xa * xm) > 0.0 ? min(min(abs(c.xa), abs(xb)), abs(xm)) : 0.0;
    if (gap * gSig < gSk * (1.0 - (1.0 - TAPER) * smoothstep(0.62 * uOuter, uOuter, min(rA, rq.w)))) {
        // Relief en cinq points le long de la cellule : son début, puis la fin de chaque quart (.y : son milieu). L'azimut
        // y est linéaire en phi : la cellule est courte, et près du disque sa vitesse ne change presque pas. L'étendue
        // lue : un quart de la cellule la plus longue qui puisse commencer ici, ou l'empreinte du pixel si elle est plus
        // large. L'écart du rayon voisin est pris à phi égal : il est ramené à la largeur du faisceau, puis au rayon du
        // disque (facteur 1 / (1 + vq²)). Brut, il exploserait pour un rayon presque radial, dans l'axe du trou noir, et y
        // effacerait le relief : un point sombre au centre quand le disque passe devant.
        float Ny = rayNy();
        vec2 qm = cp * gEr.xz + sp * gEt.xz;
        c.th = atan(qm.y, qm.x) / TAU;
        c.dth = -Ny / (TAU * dot(qm, qm));
        vec2 nm = rayAt(dm, u, v);
        float vq = nm.y / nm.x, kv = 1.0 / (1.0 + vq * vq), dphi = 0.25 * min(LF * sqrt(kv), gHmax);
        float hwr = max(max(0.5 * abs(vq) * dphi, 0.25 * abs(ju + dm * jv) * rq.y * kv), 1.0e-5);    // en part du rayon
        float keep = clamp(0.173275 / (hwr * ROWS0) - 0.25, 0.0, 1.0);
        float lod = clamp(log2(max(abs(Ny) * dphi, abs(sp) * gPix / gSinA) / TAU * REPS0 * 256.0), 0.0, 3.0);
        vec4 mix4 = clamp(1.0 - abs(lod - vec4(0.0, 1.0, 2.0, 3.0)), 0.0, 1.0);
        vec3 lr = (log2(vec3(rA, rq.yw)) - gMap.x) * gMap.y;
        float dt = 0.25 * c.dth * c.dp;
        c.s0 = reliefAt(lr.x, c.th - 2.0 * dt, mix4, keep);
        c.sv = vec4(reliefAt(mix(lr.x, lr.y, 0.5), c.th - dt, mix4, keep), reliefAt(lr.y, c.th, mix4, keep),
                    reliefAt(mix(lr.y, lr.z, 0.5), c.th + dt, mix4, keep), reliefAt(lr.z, c.th + 2.0 * dt, mix4, keep));
        // Vers le bord externe, le disque s'amincit (lame) au lieu de se diluer en pleine épaisseur.
        c.s0 *= 1.0 - (1.0 - TAPER) * smoothstep(0.62 * uOuter, uOuter, rA);
        c.sv *= 1.0 - (1.0 - TAPER) * smoothstep(0.62 * uOuter, uOuter, rq);
        // Entrée du gaz, quand la portion commence au-dehors : là où la hauteur du rayon passe sous KS écarts-types locaux,
        // dans le premier quart qui finit dans le gaz (hauteur moins épaisseur : eA à son début, eB à sa fin). Un rayon
        // voisin du même plan a la même hauteur à phi égal. Il entre donc à phi égal si la surface du gaz est plate, à rayon
        // égal si c'est elle qui monte : fAn est la part de la hauteur dans la variation de leur écart.
        const vec4 F = vec4(0.25, 0.5, 0.75, 1.0);
        vec4 hB = abs(c.xa + (c.x1 + c.x2 * F) * F), hA = vec4(abs(c.xa), hB.xyz);
        vec4 eB = hB - KS * c.sv, eA = vec4(hA.x - KS * c.s0, eB.xyz), ou = step(vec4(0.0), eB);
        vec4 av = step(0.0, eA.x) * vec4(1.0, ou.x, ou.x * ou.y, ou.x * ou.y * ou.z);        // les quarts jusqu'à celui-là
        fIn = 0.25 * dot(av, clamp(eA / max(eA - min(eB, 0.0), 1.0e-6), 0.0, 1.0));
        av *= 1.0 - ou;                                                                      // celui-là seul
        fAn = min(abs(dot(av, hB - hA)) / max(dot(av, eA - eB), 1.0e-6), 1.0);
        // … puis de celui qui s'y trouve.
        gap -= KS * max(max(c.s0, c.sv.x), max(c.sv.y, max(c.sv.z, c.sv.w)));
    } else gap = 0.0;
    return gap < 0.0;
}

// Éclaire la cellule : la masse de gaz qu'elle contient, la partie qu'on en voit, puis ses quatre quarts.
void cellShade(inout vec3 C, inout float T, Cell c, float cLo, float cLim, float u, float v, float ju, float jv) {
    // Tout ce qui vient des constantes du rayon, avant l'éclairage : il n'y a pas la place de les garder (voir setupRay).
    //   Dpsi : rotation du plan orbital pour un pixel de côté ; lz : moment cinétique du photon autour de l'axe du disque
    float Dpsi = gPix / gSinA, Ny = rayNy(), lz = -rayImpact() * Ny, w3 = 1.0;
    if (abs(gEr.y) < gSk) {
        // Caméra dans l'épaisseur du disque, deux cas se rejoignent quand elle passe le plan. Rayon qui s'éloigne du
        // plan : sa traversée s'achève vite, les deux suivantes sont les images directe et secondaire. Rayon qui va vers
        // le plan : la sienne devient l'image directe et la 3e, déjà l'image tertiaire, s'efface à mesure que la caméra
        // approche du bord de l'épaisseur, où ne restent que deux traversées : aucun saut.
        float c0 = firstCross(), past = clamp((cLo + c.a + c.dp - (c0 + TAU - gDel)) / max(c.dp, 1.0e-6), 0.0, 1.0);
        if (c0 < gDel) w3 = mix(1.0, 1.0 - smoothstep(0.0, gDel, c0), past);
    }
    // Hauteur en écarts-types locaux et densité du gaz, au début de la cellule (x0, puis gu.x) et à la fin de chaque quart (x,
    // gv). Hors du gaz, la densité est laissée négative : elle dit où, dans le quart, le rayon passe sa surface.
    const vec4 F = vec4(0.25, 0.5, 0.75, 1.0);
    float s0 = c.s0, i0 = 1.0 / s0, x0 = c.xa * i0;
    vec4 sv = c.sv, iv = 1.0 / sv, x = (c.xa + (c.x1 + c.x2 * F) * F) * iv;
    vec4 gv = (exp(-0.5 * x * x) - EK) * iv, gu = vec4((exp(-0.5 * x0 * x0) - EK) * i0, gv.xyz);
    // Chaque quart : sa densité moyenne (cm), et la part qu'y prennent les couches externes (hq). La cellule traverse au plus
    // un écart-type de hauteur : densité linéaire le long du quart ; davantage : intégrale exacte du profil.
    vec4 cm, hq;
    if (abs(c.x1 + c.x2) <= 1.0) {
        cm = rampMean(gu, gv);
        vec4 a = max(gu, 0.0), b = max(gv, 0.0), hv = smoothstep(0.9, 1.7, abs(x));
        hq = (a * vec4(smoothstep(0.9, 1.7, abs(x0)), hv.xyz) + b * hv) / max(a + b, 1.0e-9);
    } else {
        vec4 y = clamp(x, -KS, KS) * 0.70710678;
        float e0 = erfB(clamp(x0, -KS, KS) * 0.70710678), e1 = erfB(y.x), e2 = erfB(y.y), e3 = erfB(y.z), e4 = erfB(y.w);
        vec2 m0 = steepPart(x0, x.x, e0, e1), m1 = steepPart(x.x, x.y, e1, e2);
        vec2 m2 = steepPart(x.y, x.z, e2, e3), m3 = steepPart(x.z, x.w, e3, e4);
        cm = vec4(m0.x, m1.x, m2.x, m3.x);
        hq = vec4(m0.y, m1.y, m2.y, m3.y) / max(cm, 1.0e-12);
        cm *= 2.0 / (vec4(s0, sv.xyz) + sv);
    }
    float sm = cm.x + cm.y + cm.z + cm.w, G = w3 * 0.25 / (1.0 - EK) * c.dp * sm;
    if (G > 1.0e-5 * gSig) {
        float ua = u + c.du * c.a, ub = c.du * c.dp, rA = 1.0 / ua;
        vec4 rq = 1.0 / (ua + ub * F);
        vec2 nm = rayAt(c.a + 0.5 * c.dp, u, v);
        float vq = nm.y / nm.x, colm = sqrt(1.0 + vq * vq) * G * gIsig * (1.0 / NORM);
        // Partie visible de la cellule : la lumière qui en sort vient surtout d'une épaisseur optique ~1 depuis son
        // entrée. Le gaz n'y est pas homogène : sa densité suit la hauteur, le bord externe l'éteint, et les couches
        // externes, poussiéreuses, arrêtent à masse égale plus de lumière que le cœur (opacités moyennes du motif :
        // gaz 1,98 (1 - 0,22 turbulence), poussière 17 x 0,24 = 4,08 par unité de poussière). La partie visible est
        // donc placée en épaisseur optique attendue (M : son cumul aux quarts de la cellule), et non en longueur.
        float kE = KAP * 1.98 * (1.0 - 0.22 * uTurb), kH = KAP * uDust * 4.08 - 0.6 * kE;
        cm *= colm / sm;                                         // épaisseurs de disque traversées dans chaque quart
        vec4 ev = 1.0 - smoothstep(0.62 * uOuter, uOuter, rq);
        vec4 te = cm * (kE + kH * hq) * 0.5 * (vec4(1.0 - smoothstep(0.62 * uOuter, uOuter, rA), ev.xyz) + ev), M = te;
        M.y += M.x; M.z += M.y; M.w += M.z;
        float tau0 = M.w;
        M = tau0 > 1.0e-6 ? M / tau0 : F;
        vec4 M0 = vec4(0.0, M.xyz), Mi = 1.0 / max(M - M0, 1.0e-6);
        // Où lire le motif dans chaque quart : à la profondeur d'où sort sa lumière, comptée depuis son entrée dans le gaz.
        // Au milieu du quart, le point lu serait hors du gaz quand le rayon n'en traverse qu'un bout.
        vec4 fr = clamp(rampPos(gu, gv, outDepth(te)), 0.0, 1.0);
        cm *= step(1.0e-3, te + cm);                             // un quart presque vide n'est pas lu
        // Profondeur optique moyenne d'où sort la lumière, en part de tau0, et partie visible autour (de 0 à 2 fv,
        // mesurée de 0,1 à 1,9 fv puis rallongée d'autant) : l'empreinte du pixel sur le disque est prise là.
        float fv = outDepth(vec4(tau0)).x;
        float lv = c.dp / 0.9 * (cellPos(M0, Mi, gu, gv, min(1.9 * fv, 1.0)) - cellPos(M0, Mi, gu, gv, 0.1 * fv));
        float fc = cellPos(M0, Mi, gu, gv, fv), ps = c.dp * fc, dc = c.a + ps;      // le milieu de cette partie visible
        vec2 sp = rayAt(dc, u, v);
        float rc = 1.0 / sp.x, vc = sp.y * rc, sn = sin(cLo + dc);
        float fth = max(abs(sn) * Dpsi, c.fp * abs(vc) * sp.x * cLim);
        float g = sqrt(max(1.0 - 1.5 * sp.x, 0.06)) / max(1.0 - gSgn * 0.70711 * sqrt(sp.x) * sp.x * lz, 0.25);
        float sAc = sAt(s0, sv, fc);
        // Le point lu glisse d'un pixel au suivant ; le motif doit être moyenné au moins sur ce glissement, sinon il est
        // lu trop rarement et se replie en pointillés (surtout à basse résolution, sous un angle rasant). Rayon voisin
        // dans le même plan : à phi égal il passe à l'écart ju + dc jv en u ; si la cellule est découpée à phi
        // fixe, le point lu reste à phi égal (écart entier), sinon à distance égale de la caméra (écart projeté sur le
        // rayon du disque). Cellule entrée par le bord du disque (rayon fixe) : la partie visible, si elle tient à
        // cette entrée, la suit. Rayon voisin hors du plan : sa hauteur change de sin(phi) Ny dpsi / sig à phi égal, et
        // la profondeur visible avec elle (en proportion de la pente de la densité).
        float dIn = ju + dc * jv;
        if (c.a > 0.0) dIn -= clamp(0.5 * lv / max(ps, 1.0e-6), 0.0, 1.0) * sp.y * (ju + c.a * jv) / rayAt(c.a, u, v).y;
        dIn *= mix(1.0 / (1.0 + vc * vc), 1.0, gAnchorPhi);
        float dPhiOut = abs((c.xa + (c.x1 + c.x2 * fc) * fc) / (sAc * sAc) * sn * Ny * Dpsi * gIsig) * 0.5 * lv;
        float frS = rc * rc * length(vec2(dIn, sp.y * dPhiOut));
        // La cellule est éclairée quart par quart, d'avant en arrière : chaque quart lit le motif avec sa part de la masse
        // de gaz, et son opacité (qui suit le motif) cache les quarts suivants. Sous un angle rasant, le rayon traverse
        // plusieurs anneaux dans une même cellule : une seule lecture, placée à la profondeur visible attendue (qui ne
        // dépend pas du motif), les fondait en une bande lisse, qui ne suivait pas le mouvement du disque. Motif à
        // l'empreinte du pixel, et moyenné sur le quart : en rayon sur toute son étendue (le point lu glisserait sinon avec
        // la découpe, et les anneaux feraient des bandes verticales) ; le long de l'orbite, sur sa longueur sans dépasser la
        // partie visible, à moitié pour une cellule limitée par cellMax, entièrement pour une cellule raccourcie.
        float fthB = max(abs(Ny) * length(vec2(min(lv, 0.25 * c.dp) * (0.25 + 0.25 * cLim), dPhiOut)), fth);

        // --- commun aux quatre quarts (étendue en rayon : le quart de la cellule ; niveaux de flou : pris en son milieu)
        float hwP = 0.5 * max(c.fp, 1.0e-5), um = ua + 0.5 * ub;
        c.hw = max(0.5 * length(vec2(0.25 * (rq.w - rA), frS)), hwP);
        // empreinte d'un point de l'écran : celle du pixel de la scène, à l'échelle de l'écran
        float kOut = min(1.0, min(uRes.x, uRes.y) / min(uOutRes.x, uOutRes.y));
        float hwO = hwP * kOut, fthO = fth * kOut;
        // Couloirs de poussière : le motif le plus tranché du disque. Lue sur un seul pixel de la scène, une ligne de cette
        // largeur tombait tantôt dans un pixel, tantôt à cheval sur deux, et se cassait en perles, d'autant plus visibles que
        // la scène est agrandie jusqu'à l'écran. Lue sur deux pixels, elle reste continue ; un et demi suffit en Ultra, où un
        // pixel de la scène est un point de l'écran.
        float frP = max(frS, 2.0 * hwP), frQ = 0.25 * (rq.w - rA);
        c.lane = vec3(length(vec2((2.1 - 0.6 * kOut) * frP, frQ)) * um / 0.6931, fthB / TAU * 2.0, frP * frP / (frP * frP + frQ * frQ));
        c.lodBig = max(log2(max(max(c.lane.y, 2.0 * c.hw * um / 0.6931 * 0.9) * 256.0, 1.0e-3)), 0.0);
        float lodBigP = max(log2(max(max(fthO / TAU * 2.0, 2.0 * hwO * um / 0.6931 * 0.9) * 256.0, 1.0e-3)), 0.0);
        c.lod0 = log2(max(fthB / TAU * 256.0, 1.0e-3));
        float kFade = 0.173275 / (c.hw * um);                    // effacement d'une octave : kFade / rangées - 0,25
        c.fadeA = clamp(kFade * vec3(0.2, 0.1, 0.05) - 0.25, 0.0, 1.0);
        c.fadeB = clamp(kFade * vec2(0.025, 0.0125) - 0.25, 0.0, 1.0);
        // Variance du motif que la cellule ôte au-delà de l'empreinte d'un point de l'écran, octave par octave (mêmes
        // niveaux de flou et effacements que dans shadeQuarter, sans lecture ; une octave non lue a tout ôté). Canaux R
        // et G ; B pour la dernière octave.
        vec2 lost = vec2(0.0);
        float lod0P = log2(max(fthO / TAU * 256.0, 1.0e-3)), kFadeP = 0.173275 / (hwO * um);
        float iRows = 1.0 / ROWS0, amp = 1.0, fade = 0.0, fadeP = 0.0, l = 0.0, lP = 0.0;
        for (int j = 0; j < OCTAVES; j++) {
            fade = j < OCT ? clamp(kFade * iRows - 0.25, 0.0, 1.0) : 0.0;
            fadeP = clamp(kFadeP * iRows - 0.25, 0.0, 1.0);
            l = max(c.lod0 + LREPS[j], 0.0) + LODBIAS;
            lP = max(lod0P + LREPS[j], 0.0) + LODBIAS;
            lost += amp * amp * max(fadeP * fadeP * noiseKeep(lP).rg - fade * fade * noiseKeep(l).rg, 0.0);
            amp *= 0.78;
            iRows *= 0.5;
        }
        lost *= NVAR.rg * (0.74 / (WSUM * WSUM));     // 0,74 : deux rangées d'anneaux mélangées, en moyenne
        float lostFine = max(fadeP * fadeP * noiseKeep(lP).b - fade * fade * noiseKeep(l).b, 0.0) * (NVAR.b * 0.74);
        float lostB = NVAR.r * max(noiseKeep(lodBigP).r - noiseKeep(c.lodBig).r, 0.0);
        c.wFil = ssWiden(0.42, 0.68, lost.g);
        c.wCl = ssWiden(0.36, 0.66, 0.49 * lost.r + 0.09 * lostB).xy;
        c.wDust = ssWiden(0.05, 0.45, lost.r).x;
        c.spark = ssWiden(0.80, 0.97, lostFine).y;
#if OCT < 5
        c.spark = ssMoments(0.80, 0.97, vec4(c.spark), NMEAN.b).y;
#endif
        float ke = uOuter * 0.34 * uTurb;
        c.edge = edgeOf(ke * ke * lostB).y;
        c.ge = pow(g, uDoppler);

        // --- chaque quart, l'un après l'autre. Les quarts restants attendent dans cm et sv, qui avancent d'un cran.
        int nq = min(uSteps, 4);                       // toujours 4 : une vraie boucle, que le compilateur ne déroule pas
        for (int k = 0; k < nq; k++) {
            if (T < 0.004) break;
            if (cm.x > 0.0) shadeQuarter(C, T, c, u, v, 0.25 * float(k), fr.x, s0, sv.x, cm.x, hq.x);
            s0 = sv.x; sv = sv.yzww; cm = cm.yzww; hq = hq.yzww; fr = fr.yzww;
        }
    }
}

// ---------------------------------------------------------------------------------------------------
#ifndef NO_JETS
// Jets : la lumière reçue avant la première traversée du disque (x), puis entre deux traversées (y, z, w), chacune à
// travers ce que les précédentes laissent passer.
#ifdef DEFERRED_SKY
vec4 jetsHere() { return texelFetch(uJetLight, ivec2(gl_FragCoord.xy), 0); }      // relue plutôt que gardée
#else
vec4 gJets;
vec4 jetsHere() { return gJets; }
#endif
#endif

void main() {
    float r0 = length(vCam);
    gEr = vCam / r0;
    gK = 1.5 * uLens; gU0 = 1.0 / r0; gSq0 = sqrt(1.0 - gU0);
    gHmax = PI / float(uSteps);
    gSig = max(sin(uThick * 0.0425), 0.002); gIsig = 1.0 / gSig;
    gSk = KS * gSig * exp(RLF * uTurb * RCL);       // la traversée va jusqu'à KS écarts-types, gonflés au plus
    gSgn = uSpeed < 0.0 ? -1.0 : 1.0; gTurns = abs(uSpeed) * TURNS1;
    gMap = vec2(mapLo(), 1.0 / (mapHi() - mapLo()));
    setupRay();

    vec3 C = vec3(0.0);
    float T = 1.0, bImp = rayImpact();
    bool hit = gCosA > 0.0 && bImp < uOuter * 1.08 + 1.5;    // le rayon peut-il atteindre le disque ?
#ifndef NO_JETS
#ifndef DEFERRED_SKY
    gJets = jetLight(gEr, gEt, gU0, raySlope(), sqrt(gEr.y * gEr.y + gEt.y * gEt.y), gPhin, bImp, hit ? firstCross() : BIG);
#endif
    float Cj = jetsHere().x;
#endif

    // --- traversées de l'épaisseur du disque. Autour de chaque passage du plan (mc = -1 : la matière autour
    // de la caméra, mc = 0 : image directe, mc = 1 : image secondaire), la portion du rayon comprise dans
    // l'épaisseur est découpée en cellules ; le pas d'intégration tombe au début de chacune.
    // Rayon franc : uSheets cellules au plus. Rayon rasant ou plongeant : des cellules courtes, jusqu'à l'opacité.
    // La première commence à la surface du gaz (ou à la caméra, si elle est dedans), chacune des autres au bout de la
    // précédente : d'un pixel à l'autre, elles couvrent le même gaz. Calée sur autre chose (le passage du plan, la caméra),
    // la découpe glisserait dans le gaz d'un pixel au suivant ; les quarts liraient les couloirs de poussière ailleurs,
    // et leur masque, très contrasté, couvrirait le disque de hachures et de dents.
    float phi = 0.0, u = gU0, v = raySlope();                      // le rayon : angle parcouru, u = 1 / r et du/dphi
    float ju = 0.0, jv = -gU0 * gSq0 / (gSinA * gSinA) * gPix;     // écart du rayon voisin (champ de Jacobi, par pixel)
    float un, vn, jn, h;                                           // le dernier pas : l'état à la fin, et la longueur
    float mc = 2.0, sNext = BIG, pEnd = 0.0, wk = cellMax();
    if (hit) {
        // Première traversée : celle qui contient la caméra (mc = -1), ou sinon la suivante (mc = 0). On va
        // jusqu'à la fin de l'image secondaire (mc = 1). sNext : début de la prochaine cellule ; pEnd : fin de la
        // traversée en cours. Un rayon qui ne sort jamais de l'épaisseur (gDel d'un quart de tour) la traverse
        // d'un seul tenant.
        float c0 = firstCross();
        mc = c0 < gDel ? -1.0 : 0.0;
        sNext = max(c0 - gDel, 0.0);
        pEnd = c0 + gDel + (gDel >= HALF_PI ? PI * (1.0 - mc) : 0.0);
        gAnchorPhi = sNext > 0.0 ? 1.0 : 0.0;    // traversée qui commence à la caméra : cellules à distance fixe
    }
    for (int i = 0; i < 256; i++) {              // au plus 147 pas, mesurés sur 175 vues aux réglages extrêmes
        un = 1.0; vn = 0.0; jn = 0.0; h = 0.0;    // rayon arrêté par le disque : il ne ressort pas
        // Une cellule commence ici : elle est découpée et traversée d'un coup, puis le pas suivant s'arrête au
        // début de la suivante (ou à l'entrée de la traversée suivante). mc > 1 : plus rien à traverser. Des blocs
        // imbriqués, et non des sorties anticipées : le compilateur garderait jusqu'au bout ce que seule une
        // sortie utilise.
        if (sNext <= phi) {
            float cHi, fIn, fAn; bool bord, bout; Cell c;
            cellSpan(phi, u, v, pEnd, wk, cHi, bord, bout);
            float jump = phi + discJump(u, v, ju);
            if (jump > cHi) {
                // Hors du disque : la cellule s'étend jusqu'à son bord, une distance fixe d'où part la suite.
                float lim = min(phi + wk, pEnd);
                cHi = min(jump, lim); bord = jump > lim; bout = cHi > pEnd - 1.0e-4 * wk;
                gAnchorPhi = 0.0;
            } else if (cellNear(cHi - phi, u, v, ju, jv)) {
                float cLim = smoothstep(1.0, 0.6, cellLimit(u, v) / wk);
                if (cellEdges(c, cHi - phi, cLim, u, v, ju, jv)) {
                    if (cellRelief(c, phi, u, v, ju, jv, fIn, fAn)) {
                        if (fIn > 0.0) gAnchorPhi = mix(1.0, fAn, cLim);
                        if (fIn * c.dp > 0.04 * (cHi - phi)) {
                            // La cellule commence hors du gaz : elle s'arrête à sa surface, et la suivante en part.
                            cHi = phi + c.a + fIn * c.dp; bord = false; bout = false;
                        } else {
                            cellShade(C, T, c, phi, cLim, u, v, ju, jv);
                            // Ce que l'éclairage n'a pas laissé garder est recalculé (T est positive : gZ reste nul).
                            gZ = min(gZ, T);
                            setupRay();
                            wk = cellMax();
                            float c0 = firstCross(), m0 = c0 < gDel ? -1.0 : 0.0;
                            pEnd = c0 + gDel + PI * (gDel >= HALF_PI ? 1.0 - m0 : mc - m0);
                            cellSpan(phi + gZ, u + gZ, v + gZ, pEnd, wk, cHi, bord, bout);
                        }
                    }
                }
            }
            sNext = cHi;
            if (bord) gAnchorPhi = 1.0;
            if (bout) {                           // fin de cette traversée : la suivante est un demi-tour plus loin
#ifndef NO_JETS
                vec4 jets = jetsHere();
                float nc = mc + (firstCross() < gDel ? 1.0 : 0.0);          // son rang, à partir de 0
                Cj += T * (nc < 0.5 ? jets.y : nc < 1.5 ? jets.z : jets.w);
#endif
                mc = gDel >= HALF_PI ? 2.0 : mc + 1.0;
                pEnd += PI;
                sNext = mc > 1.0 ? BIG : pEnd - 2.0 * gDel;
                gAnchorPhi = 1.0;
            }
            if (T < 0.004) break;
        }

        float tgt = min(phi + gHmax, sNext);
        // Runge-Kutta 4 sur (u, v) et sur le champ de Jacobi (ju, jv)
        h = tgt - phi;
        float K = gK, hh = 0.5 * h, us = u + gZ;
        float a1 = us * (K * us - 1.0), b1 = (2.0 * K * us - 1.0) * ju;
        float u2 = u + hh * v, v2 = v + hh * a1, j2 = ju + hh * jv, w2 = jv + hh * b1;
        float a2 = u2 * (K * u2 - 1.0), b2 = (2.0 * K * u2 - 1.0) * j2;
        float u3 = u + hh * v2, v3 = v + hh * a2, j3 = ju + hh * w2, w3 = jv + hh * b2;
        float a3 = u3 * (K * u3 - 1.0), b3 = (2.0 * K * u3 - 1.0) * j3;
        float u4 = u + h * v3, v4 = v + h * a3, j4 = ju + h * w3, w4 = jv + h * b3;
        float a4 = u4 * (K * u4 - 1.0), b4 = (2.0 * K * u4 - 1.0) * j4;
        float h6 = h / 6.0;
        un = u + h6 * (v + 2.0 * (v2 + v3) + v4);
        vn = v + h6 * (a1 + 2.0 * (a2 + a3) + a4);
        jn = ju + h6 * (jv + 2.0 * (w2 + w3) + w4);
        float wn = jv + h6 * (b1 + 2.0 * (b2 + b3) + b4);
        // le rayon repart à l'infini, est englouti par l'horizon, ou a fait assez de tours
        if (un <= 0.0 || un >= 1.0 || tgt > MAX_SWEEP) break;
        phi = tgt; u = un; v = vn; ju = jn; jv = wn;
    }

#ifndef NO_JETS
    C += uJetCol * Cj;
#endif

    // Anneau de photons : la lumière qui a fait le tour du trou noir. Trop fin pour être tracé rayon par
    // rayon sans scintiller : il est dessiné analytiquement autour du paramètre d'impact critique.
    if (uRing > 0.0 && uLens > 0.7) {
        float b = rayImpact(), s0 = 0.016 * uLens;
        float sb = max(s0, 0.8 * r0 * gPix);
        float x = (b - 2.6072 * uLens) / sb;
        float a = exp(-x * x) * s0 / sb;
        if (a > 1.0e-3) {
            float rr = max(uInner * 1.3, 2.0);
            float g = sqrt(max(1.0 - 1.5 / rr, 0.06)) / max(1.0 + gSgn * 0.70711 * pow(rr, -1.5) * b * rayNy(), 0.25);
            float q = 1.0 + 1.6 * (pow(g, uDoppler) - 1.0);
            C += T * ramp(q) * (exp2(4.3 * (q - 1.0)) * uDisk * uRing * 9.0 * a);
        }
    }

    // --- ciel : la direction où repart le rayon, et l'empreinte du pixel dans cette direction
    bool escaped = un <= 0.0;
    float phiEsc = 0.0, fpSky = gPix;
    if (escaped) {
        float t = u / (u - un), ve = min(mix(v, vn, t), -1.0e-6);
        phiEsc = phi + h * t;
        fpSky = max(abs(mix(ju, jn, t) / ve), abs(sin(phiEsc)) * gPix / gSinA);
    }
#ifdef DEFERRED_SKY
    fragLens = vec4(0.0, 0.0, 1.0e4, 0.0);           // rayon arrêté ou englouti : pas de ciel, poids nul
    if (escaped) {
        float turn = phiEsc - (PI - atan(gSinA, gCosA));    // le pixel regarde à π − A de er, le rayon part à phiEsc
        float hi = unpackHalf2x16(packHalf2x16(vec2(turn, 0.0))).x;
        fragLens = vec4(hi, turn - hi, fpSky / gPix, T);
    }
    fragColor = vec4(encodeHDR(C), escaped ? T : 0.0);
#else
    // Étoiles à la taille d'un point de l'écran ; plus petites qu'un pixel de la scène, elles sont élargies à celui-ci,
    // à énergie égale.
    float pxOut = gPix * min(uRes.x, uRes.y) / min(uOutRes.x, uOutRes.y);
    float cp = cos(phiEsc), sp = sin(phiEsc);
    if (escaped) C += T * skyColor(cp * gEr + sp * gEt, gSinA * (sp * gEr - cp * gEt), fpSky, pxOut);
    fragColor = vec4(encodeHDR(C), 1.0);
#endif
}
