// Trou noir de Schwarzschild (rayon de l'horizon = 1) vu à travers sa propre gravité.
//
// Chaque pixel suit un rayon de lumière dans son plan orbital avec l'équation de Binet
//   u'' = -u + 1,5 u²   (u = 1/r, dérivée par rapport à l'angle balayé)
// intégrée par Runge-Kutta d'ordre 4. Le disque a une vraie épaisseur (profil gaussien) : la latitude du
// rayon est connue analytiquement, donc chaque traversée de l'épaisseur est découpée en cellules dont la
// masse de gaz est calculée exactement, et le pas d'intégration tombe au milieu de chacune. Un champ de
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
uniform sampler2D uLanes;    // masque net des couloirs de poussière (tools/gen-lanes.js)

in vec2 vQ;
flat in vec3 vCam, vFw, vRt, vUp;
flat in float vPix;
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
// Une cellule ne parcourt pas plus de 8 % du rayon local. Le motif des couloirs de poussière n'y est lu qu'en un
// point : à 20 %, une cellule rasante en traversait une quarantaine de texels et devenait tout entière claire ou
// poussiéreuse d'un pixel au suivant (pans à bord droit, dents en peigne). Mesuré en Ultra : écart à la référence
// fine (LF 0,04) dans la zone touchée 7,1 → 3,6 niveaux sur 255 ; cellules éclairées +47 % (+60 % en Éco).
const float LF = 0.08;
const float TURNS1 = 1336.0;              // tours par boucle au rayon 1 (une orbite en 14 s au rayon 3)
const float KAP = 8.0;                    // opacité du gaz et de la poussière : un gaz dense, qui fait des nuages
const float TAPER = 0.3;                  // part de l'épaisseur qui reste au bord externe (le disque s'y amincit)
const float KZ0 = 3.0;                    // texels de bruit par écart-type de hauteur (première octave des motifs)
const float LODBIAS = 1.0;                // flou des textures des motifs, en niveaux de mipmap

// ---------------------------------------------------------------------------------------------------
// Matière du disque : un quart de cellule, sa densité, sa lumière (anneaux : voir uRow dans disk.glsl)
// ---------------------------------------------------------------------------------------------------
// Température relative du gaz (profil de Novikov-Thorne) : nulle au bord interne, 1 juste après.
float tprof(float r) {
    float y = inversesqrt(max(r / uInner, 1.0));
    return sqrt(sqrt(1.0 - y) * y * y * y) * 2.049;
}

vec3 ramp(float q) {
    vec3 c = mix(uC3, uC2, smoothstep(0.0, 0.55, q));
    c = mix(c, uC1, smoothstep(0.45, 1.0, q));
    float m = max(c.r, max(c.g, c.b));
    return mix(c, vec3(m), uHeat * smoothstep(0.9, 1.6, q));
}

vec4 erfB(vec4 x) {                        // erreur < 2e-4
    vec4 x2 = x * x, ax = 0.147 * x2;
    return sign(x) * sqrt(1.0 - exp(-x2 * (1.2732395 + ax) / (1.0 + ax)));
}

// Cellule qui traverse plus d'un écart-type de hauteur : la hauteur y passe presque linéairement, dans chaque quart,
// d'une valeur de x à la suivante (en écarts-types locaux ; x0 au début de la cellule, puis x à la fin de chaque
// quart). dens : densité moyenne de chaque quart (1 au cœur du plan), profil gaussien ramené à zéro au bord de
// l'épaisseur ; halo : part de sa masse dans les couches externes (vers 1,1 à 1,5 écart-type du plan), pondérée par la
// densité. Un quart presque à hauteur constante prend la valeur en son milieu ; un quart tout entier au-delà de
// 1,5 écart-type, d'un même côté du plan, est tout entier dans les couches externes.
void steepMass(float x0, vec4 x, out vec4 dens, out vec4 halo) {
    const float k = 0.70710678, e1 = 0.728668, e2 = 0.866386;          // e1, e2 = erf(1,1 k), erf(1,5 k)
    vec4 a = vec4(x0, x.xyz), d = x - a, m = 0.5 * (a + x);
    vec4 eb = erfB(x * k), ea = vec4(erfB(vec4(x0 * k)).x, eb.xyz), de = eb - ea;
    vec4 level = step(abs(d), vec4(0.05));
    vec4 inner = clamp(eb, -e1, e1) - clamp(ea, -e1, e1) + clamp(eb, -e2, e2) - clamp(ea, -e2, e2);
    dens = max(mix(1.2533141 * de / (d + level), exp(-0.5 * m * m), level) - EK, 0.0) * (1.0 / (1.0 - EK));
    halo = mix(clamp(1.0 - 0.5 * inner / (de + step(abs(de), vec4(1.0e-6))), 0.0, 1.0), smoothstep(0.9, 1.7, abs(m)), level);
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

// Ce que les quatre quarts d'une cellule ont en commun : calculé une fois (fin de diskCell), et non par quart.
struct Cell {
    float hwP, hw;              // demi-empreinte du pixel ; demi-étendue en rayon sur laquelle le quart est moyenné
    float sgn, php;             // sens de rotation du disque ; angle des grandes structures, en tours
    float lod0, lodBig;         // niveaux de flou : anneaux (pour une répétition autour du disque), grandes structures
    vec2 laneR, laneT;          // étendue du quart dans le masque des couloirs : le long du rayon, le long de l'orbite
    vec3 fadeA; vec2 fadeB;     // effacement de chaque octave trop fine pour cette étendue
    vec4 wFil, wCl;             // élargissement des seuils : filaments, amas…
    float wDust, spark;         // … poussière ; étincelles (ou leur éclat moyen, sans la dernière octave)
    float ke;                   // amplitude du tracé irrégulier du bord externe
    vec3 edge;                  // son dégradé (edgeOf)
    float ge, tOut, kT;         // décalage Doppler ; température au bord externe, et 1 / (1 - elle)
    float hf;                   // part des couches externes dans toute la masse de la cellule
};

// Un quart de cellule du disque traversée par le rayon : sa lumière s'ajoute à C, son opacité réduit T.
//   r, rA, rB : rayon en son milieu, à son début, à sa fin ; th01 : azimut du milieu, en tours
//   x, dx     : hauteur du milieu, en écarts-types locaux, et sa variation d'un bout à l'autre
//   halo      : part des couches externes (diffuses et poussiéreuses) au milieu
//   colm      : épaisseurs de disque traversées dans ce quart (1 = tout le disque vu de face)
void shadeQuarter(inout vec3 C, inout float T, Cell c, float r, float rA, float rB, float th01, float x, float dx, float halo, float colm) {
    float cov = clamp((min(r + c.hwP, uOuter) - max(r - c.hwP, uInner)) * 0.5 / c.hwP, 0.0, 1.0);
    float lo = clamp(r - c.hw, uInner, uOuter), w = max(min(r + c.hw, uOuter) - lo, 0.0);
    float lr = log2(lo + 0.5 * w);

    // --- grandes structures : bras spiraux en rotation rigide (lente)
    vec2 suv = vec2((th01 + c.php) * 2.0 - c.sgn * lr * 0.62, lr * 0.9 + 0.37);
    float big = textureLod(uNoise, suv, c.lodBig).r;
    // Couloirs de poussière : un seuil sur deux couches du bruit (voir tools/gen-lanes.js). Appliqué au bruit déjà
    // flouté, ce seuil ne rendait pas la moyenne du masque net : la cellule s'assombrissait d'autant plus que le
    // quart était long, et un flou plus court que le quart laissait ses lectures successives glisser sur les
    // couloirs (stries verticales). Le masque net est précalculé, et lu en moyenne sur l'étendue du quart : en rayon
    // sur toute sa longueur, le long de l'orbite sur sa largeur seulement (filtrage anisotrope ; un flou rond
    // élargirait les couloirs en travers et assombrirait le disque). Texture : u = suv.x, v = (suv.y - 0,75) / 4.
    float lane = textureGrad(uLanes, vec2(suv.x, (suv.y - 0.75) * 0.25), c.laneR, c.laneT).r;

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
    vec4 mC = ssMoments(0.36, 0.66, c.wCl, mix(soft, big, 0.30));                             // amas
    float edge = edgeAvg(rA + (big - 0.5) * c.ke, rB + (big - 0.5) * c.ke, c.edge);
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
    // du quart, en deux points de Gauss
    vec2 q = (vec2(tprof(lo + w * 0.211325), tprof(lo + w * 0.788675)) * c.ge - c.tOut) * c.kT;
    vec2 e = 0.5 * exp2(4.3 * (q - 1.0));
    float inten = e.x + e.y, qm = dot(q, e) / inten;
    vec3 S = ramp(qm + uTurb * 0.30 * (filW - 0.45)) * (inten * (GD / density) * uDisk * 4.0);

    // --- transfert : gaz émetteur et poussière (dans les couches externes) mélangés dans la cellule
    float gas = 1.98 * density, dust = uDust * 17.0 * lane * ssMoments(0.05, 0.45, vec4(c.wDust), soft).x;
    float tau = KAP * edge * colm * (gas * (1.0 - 0.6 * c.hf) + dust * c.hf);
    float alpha = 1.0 - exp(-tau);
    // La lumière qui sort : la part de l'opacité due au gaz émetteur (le reste est de la poussière) et
    // l'assombrissement des couches externes, pris au milieu du quart.
    float gasM = gas * (1.0 - 0.6 * halo), dustM = dust * halo;
    float sq = (1.0 - 0.15 * halo) * (1.0 - 0.8 * uDust * lane * (1.0 - halo));
    vec3 emit = S * (alpha * sq * gasM / max(gasM + dustM, 1.0e-6));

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

// ---------------------------------------------------------------------------------------------------
// Ciel
// ---------------------------------------------------------------------------------------------------


// Constantes du rayon pour les cellules du disque (fixées au début de main).
float gK, gAn, gPhin, gSig, gIsig, gDpsi, gNy, gSgn, gLz, gTurns;
float gW3 = 1.0, gPhi3 = 0.0;                     // poids de la 3e traversée et son entrée (caméra dans le disque)
vec3 gEr, gEt;


// Le rayon (u, v) à phi + d, depuis son état (u, v) en phi : développement limité à l'ordre 3.
vec2 rayAt(float d, float u, float v) {
    float a = u * (gK * u - 1.0), j = v * (2.0 * gK * u - 1.0);
    return vec2(u + d * (v + d * (0.5 * a + d * j * (1.0 / 6.0))), v + d * (a + 0.5 * d * j));
}

// Longueur maximale d'une cellule qui commence ici. Courte si le rayon plonge : sa distance au trou change
// vite ; sans limite s'il repart au loin, au-delà du disque (sinon, vers l'infini, l'angle balayé converge
// et les cellules ne finiraient jamais). Évaluée au début même de la cellule, un point qui varie
// continûment d'un pixel à l'autre : la découpe aussi.
float cellLimit(float u, float v, float hmax, float uMinDisk) {
    if (v <= 0.0 && u <= uMinDisk) return hmax;
    float vq = v / u;
    return LF * inversesqrt(1.0 + vq * vq);
}

float gHmax = 1.0;                        // pas d'intégration maximal (hmax), recopié pour le filtre du relief
vec2 gMap;                                // place d'un rayon dans la carte du relief : (log2 r - gMap.x) gMap.y
// Origine de la chaîne de cellules en cours : 1 si ses bords sont à phi fixe (entrée par la surface du disque, grille,
// fin de traversée), 0 s'ils sont à distance fixe de la caméra (la caméra est dans l'épaisseur et le rayon y entre
// dès son départ). Le rayon voisin, dans le même plan, découpe alors ses cellules aux mêmes phi ou aux mêmes
// distances, ce qui fixe le glissement du point lu d'un pixel à l'autre (voir diskCell).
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

// Densité de chaque quart de cellule, exponentielle de A (début) à B (fin) : sa moyenne (moyenne logarithmique).
vec4 logMean(vec4 A, vec4 B) {
    vec4 L = log(B / A);
    vec4 near = step(abs(L), vec4(1.0e-3));
    return mix((B - A) / mix(L, vec4(1.0), near), 0.5 * (A + B), near);
}
// Position (0 à 1) le long d'une cellule où une part q de son opacité est franchie. L'opacité cumulée est connue
// aux quarts de la cellule (M, M.w = 1) ; M0 : la même, un quart plus tôt ; Mi : l'inverse de l'opacité de chaque
// quart, où la densité est exponentielle de A à B.
float massPosL(vec4 M0, vec4 Mi, vec4 A, vec4 B, float q) {
    vec4 m = clamp((q - M0) * Mi, 0.0, 1.0);
    vec4 L = log(B / A);
    vec4 near = step(abs(L), vec4(1.0e-3));
    vec4 t = log(1.0 + m * (B / A - 1.0)) / mix(L, vec4(1.0), near);
    return 0.25 * dot(mix(t, m, near), vec4(1.0));
}

// Une cellule du disque traversée par le rayon, de cLo à cHi ; le pas d'intégration est tombé à son début
// (u, v, ju, jv en cLo). Le rayon le long de la cellule (développement limité) donne la portion comprise
// entre les bords du disque, élargis d'un demi-pixel : sa masse de gaz est intégrée, puis elle est éclairée.
void diskCell(inout vec3 C, inout float T, float cLo, float cHi, float cLim, float u, float v, float ju, float jv) {
    float w = cHi - cLo;
    float du = rayAt(w, u, v).x - u;
    vec2 mid = rayAt(0.5 * w, u, v);
    float r = 1.0 / mid.x;
    float vr = mid.y / mid.x;
    float fp = abs(ju + 0.5 * w * jv) * r * r / mix(1.0, 1.0 + vr * vr, cLim);   // empreinte du pixel sur le disque
    float uO = 1.0 / (uOuter + 0.5 * fp), uI = 1.0 / max(uInner - 0.5 * fp, 1.0);
    float ta = 0.0, tb = 1.0;
    if (abs(du) > 1.0e-6 * u) {
        float t1 = (uO - u) / du, t2 = (uI - u) / du;
        ta = max(ta, min(t1, t2));
        tb = min(tb, max(t1, t2));
    } else if (u < uO || u > uI) tb = -1.0;
    if (tb <= ta) return;
    float pa = cLo + w * ta, pb = cLo + w * tb, pm = 0.5 * (pa + pb);
    float xa = gAn * cos(pa - gPhin) * gIsig, xm = gAn * cos(pm - gPhin) * gIsig, xb = gAn * cos(pb - gPhin) * gIsig;
    // Hauteur le long de la cellule : parabole par xa, xm, xb (xa + xc.x f + xc.y f², f de 0 à 1), lue aux quarts.
    vec2 xc = vec2(4.0 * xm - 3.0 * xa - xb, 2.0 * (xa + xb) - 4.0 * xm);
    vec4 X = vec4(xa + 0.25 * xc.x + 0.0625 * xc.y, xm, xa + 0.75 * xc.x + 0.5625 * xc.y, xb);
    float tq = 0.25 * (tb - ta);
    float rA = 1.0 / (u + du * ta), rB = 1.0 / (u + du * tb);
    vec4 rq = 1.0 / (u + du * (ta + tq * vec4(1.0, 2.0, 3.0, 4.0)));
    bool shallow = abs(xb - xa) <= 1.0;
    // Relief en cinq points le long de la cellule : son début, puis la fin de chaque quart (.y : son milieu). L'azimut y
    // est linéaire en phi : la cellule est courte, et près du disque sa vitesse ne change presque pas. L'étendue lue : un
    // quart de la cellule la plus longue qui puisse commencer ici, ou l'empreinte du pixel si elle est plus large.
    // L'écart du rayon voisin est pris à phi égal : il est ramené à la largeur du faisceau, puis au rayon du disque
    // (facteur 1 / (1 + vq²)). Brut, il exploserait pour un rayon presque radial, dans l'axe du trou noir, et y
    // effacerait le relief : un point sombre au centre quand le disque passe devant.
    vec4 pq = pa + (pb - pa) * vec4(0.25, 0.5, 0.75, 1.0);
    vec3 qm = cos(pm) * gEr + sin(pm) * gEt;
    float thm = atan(qm.z, qm.x) / TAU, dth = -gNy / (TAU * (qm.x * qm.x + qm.z * qm.z));
    vec2 nm = rayAt(pm - cLo, u, v);
    float vq = nm.y / nm.x, kv = 1.0 / (1.0 + vq * vq), dphi = 0.25 * min(LF * sqrt(kv), gHmax);
    float hwr = max(max(0.5 * abs(vq) * dphi, 0.25 * abs(ju + (pm - cLo) * jv) * rq.y * kv), 1.0e-5);    // en part du rayon
    float keep = clamp(0.173275 / (hwr * ROWS0) - 0.25, 0.0, 1.0);
    float lod = clamp(log2(max(abs(gNy) * dphi, abs(sin(pm)) * gDpsi) / TAU * REPS0 * 256.0), 0.0, 3.0);
    vec4 mix4 = clamp(1.0 - abs(lod - vec4(0.0, 1.0, 2.0, 3.0)), 0.0, 1.0);
    vec3 lr = (log2(vec3(rA, rq.y, rB)) - gMap.x) * gMap.y;
    float s0 = reliefAt(lr.x, thm + dth * (pa - pm), mix4, keep);
    vec4 sv = vec4(reliefAt(mix(lr.x, lr.y, 0.5), thm + dth * (pq.x - pm), mix4, keep), reliefAt(lr.y, thm, mix4, keep),
                   reliefAt(mix(lr.y, lr.z, 0.5), thm + dth * (pq.z - pm), mix4, keep), reliefAt(lr.z, thm + dth * (pb - pm), mix4, keep));
    // Vers le bord externe, le disque s'amincit (lame) au lieu de se diluer en pleine épaisseur.
    float e0 = smoothstep(0.62 * uOuter, uOuter, rA);
    vec4 ev = smoothstep(0.62 * uOuter, uOuter, rq);
    s0 *= 1.0 - (1.0 - TAPER) * e0;
    sv *= 1.0 - (1.0 - TAPER) * ev;
    // Cellule vide : elle passe tout entière au-delà de l'épaisseur du gaz, d'un même côté du plan
    float low = min(xa * xb, xa * xm) > 0.0 ? min(min(abs(xa), abs(xb)), abs(xm)) : 0.0;
    if (low >= KS * max(max(s0, sv.x), max(sv.y, max(sv.z, sv.w)))) return;
    // Hauteur en écarts-types locaux ; densité, et densité des couches externes
    float x0 = xa / s0;
    vec4 x = X / sv;
    float g0 = max(exp(-0.5 * x0 * x0) - EK, 0.0) / s0, q0 = g0 * smoothstep(0.9, 1.7, abs(x0));
    vec4 gv = max(exp(-0.5 * x * x) - EK, 0.0) / sv, qv = gv * smoothstep(0.9, 1.7, abs(x));
    vec4 sm = 0.5 * (vec4(s0, sv.xyz) + sv);     // échelle au milieu de chaque quart
    float G, hf;
    if (shallow) {                               // densité et part des couches externes : Simpson sur cinq points
        float sE = g0 + gv.w + 4.0 * (gv.x + gv.z) + 2.0 * gv.y;
        hf = (q0 + qv.w + 4.0 * (qv.x + qv.z) + 2.0 * qv.y) / max(sE, 1.0e-9);
        G = (pb - pa) * sE * (1.0 / 12.0) * (1.0 / (1.0 - EK));
    } else {                                     // quart par quart, chacun avec l'échelle de son relief : une seule
        // échelle, prise au milieu, oubliait le gaz gonflé vers les bouts
        vec4 dens, out4;
        steepMass(x0, x, dens, out4);
        dens /= sm;
        float sum = dens.x + dens.y + dens.z + dens.w;
        G = 0.25 * (pb - pa) * sum;
        hf = dot(dens, out4) / max(sum, 1.0e-12);
    }
    if (gW3 < 1.0) G *= mix(1.0, gW3, clamp((pb - gPhi3) / max(pb - pa, 1.0e-6), 0.0, 1.0));
    if (G <= 1.0e-5 * gSig) return;
    float colm = sqrt(1.0 + vq * vq) * G * gIsig * (1.0 / NORM);
    // Partie visible de la cellule : la lumière qui en sort vient surtout d'une épaisseur optique ~1 depuis son
    // entrée. Le gaz n'y est pas homogène : sa densité suit la hauteur, le bord externe l'éteint, et les couches
    // externes, poussiéreuses, arrêtent à masse égale plus de lumière que le cœur (opacités moyennes du motif :
    // gaz 1,98 (1 - 0,22 turbulence), poussière 17 x 0,24 = 4,08 par unité de poussière). La partie visible est
    // donc placée en épaisseur optique attendue (M : son cumul aux quarts de la cellule), et non en longueur.
    float kE = KAP * 1.98 * (1.0 - 0.22 * uTurb), kH = KAP * uDust * 4.08 - 0.6 * kE;
    float d0 = (1.0 - e0) * (kE * g0 + kH * q0);
    vec4 dv = (1.0 - ev) * (kE * gv + kH * qv);
    float dE = 1.0e-4 * max(max(d0, max(max(dv.x, dv.y), max(dv.z, dv.w))), 1.0e-20);
    vec4 dA = max(vec4(d0, dv.xyz), dE), dB = max(dv, dE);
    vec4 M = 2.0 * logMean(dA, dB);                          // opacité de chaque quart
    float gE = 1.0e-4 * max(max(g0, max(max(gv.x, gv.y), max(gv.z, gv.w))), 1.0e-20);
    vec4 gm = logMean(max(vec4(g0, gv.xyz), gE), max(gv, gE));
    float mA = 2.0 * (gm.x + gm.y + gm.z + gm.w);
    float tau0 = colm * (mA > 1.0e-6 ? (M.x + M.y + M.z + M.w) / mA : kE * edgeAvg(rA, rB, edgeOf(0.0)));
    M.y += M.x; M.z += M.y; M.w += M.z;
    M = M.w > 1.0e-6 ? M / M.w : vec4(0.25, 0.5, 0.75, 1.0);
    vec4 M0 = vec4(0.0, M.xyz), Mi = 1.0 / max(M - M0, 1.0e-6);
    // Profondeur optique moyenne d'où sort la lumière, en part de tau0, et partie visible autour (de 0 à 2 fv,
    // mesurée de 0,1 à 1,9 fv puis rallongée d'autant) : l'empreinte du pixel sur le disque est prise là.
    float fv = tau0 < 0.05 ? 0.5 - tau0 / 12.0
             : (1.0 - (1.0 + tau0) * exp(-tau0)) / (tau0 * (1.0 - exp(-tau0)));
    vec3 fq = vec3(0.0);                                     // positions de 0,1 fv, 1,9 fv et fv
    fq.x = 0.25 * dot(clamp((0.1 * fv - M0) * Mi, 0.0, 1.0), vec4(1.0));
    fq.y = 0.25 * dot(clamp((1.9 * fv - M0) * Mi, 0.0, 1.0), vec4(1.0));
    fq.z = massPosL(M0, Mi, dA, dB, fv);
    float ps = pa + (pb - pa) * fq.z, lv = (pb - pa) * (fq.y - fq.x) * (1.0 / 0.9);
    vec2 sp = rayAt(ps - cLo, u, v);
    float rc = 1.0 / sp.x;
    float vc = sp.y / sp.x;
    float sn = sin(ps);
    float fth = max(abs(sn) * gDpsi, fp * abs(vc) / rc * cLim);
    float g = sqrt(max(1.0 - 1.5 / rc, 0.06)) / max(1.0 - gSgn * 0.70711 * inversesqrt(rc) / rc * gLz, 0.25);
    float fc = (ps - pa) / max(pb - pa, 1.0e-9);
    float sAc = sAt(s0, sv, fc);
    float xr = (xa + (xc.x + xc.y * fc) * fc) / sAc;
    // Le point lu glisse d'un pixel au suivant ; le motif doit être moyenné au moins sur ce glissement, sinon il est
    // lu trop rarement et se replie en pointillés (surtout à basse résolution, sous un angle rasant). Rayon voisin
    // dans le même plan : à phi égal il passe à l'écart ju + (ps - cLo) jv en u ; si la cellule est découpée à phi
    // fixe, le point lu reste à phi égal (écart entier), sinon à distance égale de la caméra (écart projeté sur le
    // rayon du disque). Cellule entrée par le bord du disque (rayon fixe) : la partie visible, si elle tient à
    // cette entrée, la suit. Rayon voisin hors du plan : sa hauteur change de sin(ps) Ny dpsi / sig à phi égal, et
    // la profondeur visible avec elle (en proportion de la pente de la densité).
    float dIn = ju + (ps - cLo) * jv;
    if (ta > 0.0) {
        vec2 ea = rayAt(pa - cLo, u, v);
        dIn -= clamp(0.5 * lv / max(ps - pa, 1.0e-6), 0.0, 1.0) * sp.y * (ju + (pa - cLo) * jv) / ea.y;
    }
    dIn *= mix(1.0 / (1.0 + vc * vc), 1.0, gAnchorPhi);
    float dPhiOut = abs(xr / sAc * sn * gNy * gDpsi * gIsig) * 0.5 * lv;
    float frS = rc * rc * length(vec2(dIn, sp.y * dPhiOut));
    float fthS = abs(gNy) * dPhiOut;
    // La cellule est éclairée quart par quart, d'avant en arrière : chaque quart lit le motif en son milieu, avec sa
    // part de la masse de gaz, et son opacité (qui suit le motif) cache les quarts suivants. Sous un angle rasant,
    // le rayon traverse plusieurs anneaux dans une même cellule : une seule lecture, placée à la profondeur visible
    // attendue (qui ne dépend pas du motif), les fondait en une bande lisse, liée à la grille de la caméra, qui ne
    // suivait pas le mouvement du disque. Motif à l'empreinte du pixel, et moyenné sur le quart : en rayon sur toute
    // son étendue (le point lu glisserait sinon avec la grille de la caméra, et les anneaux feraient des bandes
    // verticales) ; le long de l'orbite, sur sa longueur sans dépasser la partie visible, à moitié pour une cellule
    // limitée par la grille, entièrement pour une cellule raccourcie.
    vec4 mq = gm / max(gm.x + gm.y + gm.z + gm.w, 1.0e-20);    // part de la masse de gaz de chaque quart
    float fthQ = length(vec2(0.5 * abs(gNy) * min(lv, 0.25 * (pb - pa)) * (0.5 + 0.5 * cLim), fthS));

    // --- commun aux quatre quarts (étendue en rayon : le quart de la cellule ; niveaux de flou : pris en son milieu)
    Cell c;
    c.sgn = gSgn; c.php = gSgn * float(uint(gTurns * 0.012 + 0.5) * uTick) * INV32;
    c.hwP = 0.5 * max(fp, 1.0e-5);
    c.hw = max(0.5 * length(vec2(0.25 * (rB - rA), frS)), c.hwP);
    float fthB = max(fthQ, fth), rm = rq.y;
    // empreinte d'un point de l'écran : celle du pixel de la scène, à l'échelle de l'écran
    float kOut = min(1.0, min(uRes.x, uRes.y) / min(uOutRes.x, uOutRes.y));
    float hwO = c.hwP * kOut, fthO = fth * kOut;
    float dl = 2.0 * c.hw / (rm * 0.6931);                   // étendue du quart en log2(r)
    c.lodBig = max(log2(max(max(fthB / TAU * 2.0, dl * 0.9) * 256.0, 1.0e-3)), 0.0);
    float lodBigP = max(log2(max(max(fthO / TAU * 2.0, 2.0 * hwO / (rm * 0.6931) * 0.9) * 256.0, 1.0e-3)), 0.0);
    c.laneR = vec2(-gSgn * 0.62 * dl, 0.225 * dl);
    c.laneT = vec2(fthB / TAU * 2.0, 0.0);
    c.lod0 = log2(max(fthB / TAU * 256.0, 1.0e-3));
    float kFade = rm * 0.173275 / c.hw;                      // effacement d'une octave : kFade / rangées - 0,25
    c.fadeA = clamp(kFade * vec3(0.2, 0.1, 0.05) - 0.25, 0.0, 1.0);
    c.fadeB = clamp(kFade * vec2(0.025, 0.0125) - 0.25, 0.0, 1.0);
    // Variance du motif que la cellule ôte au-delà de l'empreinte d'un point de l'écran, octave par octave (mêmes
    // niveaux de flou et effacements que dans shadeQuarter, sans lecture ; une octave non lue a tout ôté). Canaux R
    // et G ; B pour la dernière octave.
    vec2 lost = vec2(0.0);
    float lod0P = log2(max(fthO / TAU * 256.0, 1.0e-3)), kFadeP = rm * 0.173275 / hwO;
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
    c.wCl = ssWiden(0.36, 0.66, 0.49 * lost.r + 0.09 * lostB);
    c.wDust = ssWiden(0.05, 0.45, lost.r).x;
    c.spark = ssWiden(0.80, 0.97, lostFine).y;
#if OCT < 5
    c.spark = ssMoments(0.80, 0.97, vec4(c.spark), NMEAN.b).y;
#endif
    c.ke = uOuter * 0.34 * uTurb;
    c.edge = edgeOf(c.ke * c.ke * lostB);
    c.ge = pow(g, uDoppler);
    c.tOut = tprof(uOuter);
    c.kT = 1.0 / (1.0 - c.tOut);
    c.hf = hf;

    // --- chaque quart : rayon, azimut et hauteur en son milieu
    const vec4 F = vec4(0.125, 0.375, 0.625, 0.875);
    vec4 pk = pa + (pb - pa) * F, dk = pk - cLo;
    float au = u * (gK * u - 1.0), bu = v * (2.0 * gK * u - 1.0);
    vec4 rk = 1.0 / (u + dk * (v + dk * (0.5 * au + dk * bu * (1.0 / 6.0))));        // rayAt aux quatre points
    vec4 tk = thm + dth * (pk - pm), xk = (xa + (xc.x + xc.y * F) * F) / sm;
    vec4 dx = abs(x - vec4(x0, x.xyz)), halo = smoothstep(0.9, 1.7, abs(xk)), cm = colm * mq;
    // Quatre appels, et non une boucle : mesuré sur un Adreno 840, la boucle prenait 3 % de temps en plus.
    if (T >= 0.004 && mq.x >= 1.0e-3) shadeQuarter(C, T, c, rk.x, rA, rq.x, tk.x, xk.x, dx.x, halo.x, cm.x);
    if (T >= 0.004 && mq.y >= 1.0e-3) shadeQuarter(C, T, c, rk.y, rq.x, rq.y, tk.y, xk.y, dx.y, halo.y, cm.y);
    if (T >= 0.004 && mq.z >= 1.0e-3) shadeQuarter(C, T, c, rk.z, rq.y, rq.z, tk.z, xk.z, dx.z, halo.z, cm.z);
    if (T >= 0.004 && mq.w >= 1.0e-3) shadeQuarter(C, T, c, rk.w, rq.z, rq.w, tk.w, xk.w, dx.w, halo.w, cm.w);
}

// ---------------------------------------------------------------------------------------------------
void main() {
    vec3 rd = vFw + vRt * vQ.x + vUp * vQ.y;
    float rl = length(rd);
    vec3 d = rd / rl;
    float cz = length(vFw) / rl;
    float pix = vPix * cz * sqrt(cz);                 // angle couvert par un pixel

    // --- plan orbital du rayon
    float r0 = length(vCam);
    vec3 er = vCam / r0;
    float cosA = -dot(d, er);
    vec3 tv = d + cosA * er;
    float sinA = max(length(tv), 1.0e-5);
    vec3 et = tv / sinA;

    float K = 1.5 * uLens;
    float u = 1.0 / r0;
    float sq = sqrt(1.0 - u);
    float v = u * sq * cosA / sinA;
    float ju = 0.0;                                   // champ de Jacobi : écart du rayon voisin (par pixel)
    float jv = -u * sq / (sinA * sinA) * pix;
    float dpsi = pix / sinA;                          // rotation du plan orbital pour un pixel de côté
    float bImp = inversesqrt(max(v * v + u * u * (1.0 - uLens * u), 1.0e-12));

    // --- latitude du rayon : sin(lat) = An cos(phi - phin)
    float na = er.y, nb = et.y;
    float An = sqrt(na * na + nb * nb);
    float phin = An > 1.0e-6 ? atan(nb, na) : 0.0;
    float sig = max(sin(uThick * 0.0425), 0.002);   // écart-type du profil vertical (hauteur / rayon)
    float isig = 1.0 / sig;
    float Ny = er.z * et.x - er.x * et.z;           // composante verticale de la normale au plan du rayon

    float sgn = uSpeed < 0.0 ? -1.0 : 1.0;
    float turnsScale = abs(uSpeed) * TURNS1;
    float lz = -bImp * Ny;                          // moment cinétique du photon autour de l'axe du disque
    gK = K; gAn = An; gPhin = phin; gSig = sig; gIsig = isig; gDpsi = dpsi; gNy = Ny;
    gSgn = sgn; gLz = lz; gTurns = turnsScale; gEr = er; gEt = et;

    // --- traversées de l'épaisseur du disque. Autour de chaque passage du plan (m = -1 : la matière autour
    // de la caméra, m = 0 : image directe, m = 1 : image secondaire), la portion du rayon comprise dans
    // l'épaisseur est découpée en cellules ; le pas d'intégration tombe au milieu de chacune.
    // Rayon franc : uSheets cellules. Rayon rasant ou plongeant : des cellules courtes, jusqu'à l'opacité.
    float hmax = PI / float(uSteps);
    gHmax = hmax;
    gMap = vec2(mapLo(), 1.0 / (mapHi() - mapLo()));
    float Sk = KS * sig * exp(RLF * uTurb * RCL);   // la traversée va jusqu'à KS écarts-types, gonflés au plus
    float del = An > Sk ? asin(Sk / An) : HALF_PI;  // demi-largeur angulaire d'une traversée
    float wS = min(2.0 * del / float(uSheets), hmax);
    // Ancrage des cellules. Tant que la traversée tient en uSheets cellules, elles la partagent en parts
    // égales : des tranches d'épaisseur fixe, qui suivent le disque d'un pixel à l'autre. Plus longue, elle
    // est découpée au pas hmax ; centrée sur le passage du plan, cette grille glisserait avec lui d'un pixel
    // à l'autre (très vite pour un rayon presque dans le plan du disque) et chaque glissement d'une cellule
    // tracerait une ligne sur le disque. Elle est donc ancrée à la caméra (schéma 2, la même grille pour tous
    // les pixels) ; juste avant ce régime, le rayon est tracé deux fois, une par découpe, et les deux résultats
    // sont fondus l'un dans l'autre.
    float wCam = smoothstep(0.9, 1.0, 2.0 * del / (float(uSheets) * hmax));
    bool merged = An <= Sk;
    float c0 = 0.0, s0 = BIG;
    int m0 = 2;
    if (cosA > 0.0 && bImp < uOuter * 1.08 + 1.5) {
        // Première traversée : celle qui contient la caméra (m0 = -1 : la caméra est dans l'épaisseur du
        // disque), ou sinon la suivante ; on en traverse ensuite deux autres. Caméra dans le disque, deux cas
        // se rejoignent quand elle passe le plan. Rayon qui s'éloigne du plan : sa traversée s'achève vite,
        // les deux suivantes sont les images directe et secondaire. Rayon qui va vers le plan : la sienne
        // devient l'image directe et la 3e, déjà l'image tertiaire, s'efface (w3) à mesure que la caméra
        // approche du bord de l'épaisseur, où ne restent que deux traversées : aucun saut.
        float pc = mod(phin + HALF_PI, PI);
        c0 = pc - PI + del > 0.0 ? pc - PI : pc;
        m0 = c0 - del < 0.0 ? -1 : 0;
        if (m0 < 0) { gW3 = 1.0 - smoothstep(0.0, del, c0); gPhi3 = c0 + TAU - del; }
        s0 = max(c0 - del, 0.0);                     // entrée de la première traversée
    }
    float uMinDisk = 1.0 / (uOuter * 1.02 + 0.5);

    vec3 C = vec3(0.0);
    float T = 0.0;
#ifndef NO_JETS
    // Jets : la lumière reçue avant la première traversée du disque (x), puis entre deux traversées (y, z, w), chacune à
    // travers ce que les précédentes laissent passer.
#ifdef DEFERRED_SKY
    vec4 jets = texelFetch(uJetLight, ivec2(gl_FragCoord.xy), 0);
#else
    vec4 jets = jetLight(er, et, u, v, An, phin, bImp, s0 < BIG ? c0 : BIG);
#endif
    float Cj = jets.x;
#endif
    bool escaped = false;
    float phiEsc = 0.0, fpSky = pix;
    float u0 = u, v0 = v, jv0 = jv;
    int nPass = wCam > 0.0 && wCam < 1.0 ? 2 : 1;
    for (int pass = 0; pass < nPass; pass++) {
        bool cam = wCam >= 1.0 || pass == 1;          // découpe : grille de la caméra (schéma 2) ou du plan
        float wk = cam ? hmax : wS;
        float wt = nPass == 1 ? 1.0 : (cam ? wCam : 1.0 - wCam);
        float cen = c0, sNext = s0;
        gAnchorPhi = sNext > 0.0 ? 1.0 : 0.0;        // traversée qui commence à la caméra : cellules à distance fixe
        int mc = m0;
        u = u0; v = v0; ju = 0.0; jv = jv0;
        float phi = 0.0;
        vec3 Cp = vec3(0.0);
        float Tp = 1.0;
#ifndef NO_JETS
        vec3 behind = jets.yzw;                       // x : lumière des jets derrière la traversée en cours
#endif
        escaped = false;

        for (int i = 0; i < 192; i++) {             // au plus 94 pas mesurés sur cinq vues : marge de 2
            // Une cellule commence ici : elle est découpée et traversée d'un coup, puis le pas suivant
            // s'arrête au début de la suivante (ou à l'entrée de la traversée suivante). mc > 1 : plus rien
            // à traverser. Schéma 1 : grille de pas wS centrée sur le passage du plan (une cellule au cœur,
            // les autres symétriques), qui partage la traversée en parts égales. Schéma 2 : grille ancrée à
            // la caméra (phi = k hmax, identique d'un pixel à l'autre), pour les traversées longues ; merged :
            // le rayon ne sort jamais de l'épaisseur, sa traversée est d'un seul tenant jusqu'à la fin.
            if (sNext <= phi) {
                float pEnd = cam && merged ? cen + float(1 - mc) * PI + del : cen + del;
                float grid = cam ? (floor(phi / hmax + 1.0e-3) + 1.0) * hmax
                                 : cen + (floor((phi - cen) / wS + 0.501) + 0.5) * wS;
                float wq = cellLimit(u, v, hmax, uMinDisk);
                float cHi = min(min(phi + wq, grid), pEnd);
                float nextAnchor = cHi < phi + wq - 1.0e-6 ? 1.0 : gAnchorPhi;   // bord : grille ou fin, sinon pas
                diskCell(Cp, Tp, phi, cHi, smoothstep(1.0, 0.6, wq / wk), u, v, ju, jv);
                sNext = cHi;
                gAnchorPhi = nextAnchor;
                if (cHi > pEnd - 1.0e-4 * wk) {
#ifndef NO_JETS
                    Cj += wt * Tp * behind.x;
                    behind = behind.yzz;
#endif
                    if (cam && merged) mc = 2; else { mc++; cen += PI; }
                    sNext = mc > 1 ? BIG : cen - del;
                    gAnchorPhi = 1.0;
                }
                if (Tp < 0.004) break;
            }

            float tgt = min(phi + hmax, sNext);

            // Runge-Kutta 4 sur (u, v) et sur le champ de Jacobi (ju, jv)
            float h = tgt - phi, hh = 0.5 * h;
            float a1 = u * (K * u - 1.0), b1 = (2.0 * K * u - 1.0) * ju;
            float u2 = u + hh * v, v2 = v + hh * a1, j2 = ju + hh * jv, w2 = jv + hh * b1;
            float a2 = u2 * (K * u2 - 1.0), b2 = (2.0 * K * u2 - 1.0) * j2;
            float u3 = u + hh * v2, v3 = v + hh * a2, j3 = ju + hh * w2, w3 = jv + hh * b2;
            float a3 = u3 * (K * u3 - 1.0), b3 = (2.0 * K * u3 - 1.0) * j3;
            float u4 = u + h * v3, v4 = v + h * a3, j4 = ju + h * w3, w4 = jv + h * b3;
            float a4 = u4 * (K * u4 - 1.0), b4 = (2.0 * K * u4 - 1.0) * j4;
            float h6 = h / 6.0;
            float un = u + h6 * (v + 2.0 * (v2 + v3) + v4);
            float vn = v + h6 * (a1 + 2.0 * (a2 + a3) + a4);
            float jn = ju + h6 * (jv + 2.0 * (w2 + w3) + w4);
            float wn = jv + h6 * (b1 + 2.0 * (b2 + b3) + b4);

            if (un <= 0.0) {                          // le rayon repart à l'infini
                float t = u / (u - un);
                phiEsc = phi + h * t;
                float ve = min(mix(v, vn, t), -1.0e-6);
                fpSky = max(abs(mix(ju, jn, t) / ve), abs(sin(phiEsc)) * dpsi);
                escaped = true;
                break;
            }
            if (un >= 1.0) break;                     // englouti par l'horizon
            phi = tgt; u = un; v = vn; ju = jn; jv = wn;
            if (phi > MAX_SWEEP) break;
        }
        C += wt * Cp;
        T += wt * Tp;
    }

#ifndef NO_JETS
    C += uJetCol * Cj;
#endif

    // Anneau de photons : la lumière qui a fait le tour du trou noir. Trop fin pour être tracé rayon par
    // rayon sans scintiller : il est dessiné analytiquement autour du paramètre d'impact critique.
    if (uRing > 0.0 && uLens > 0.7) {
        float s0 = 0.016 * uLens;
        float sb = max(s0, 0.8 * r0 * pix);
        float x = (bImp - 2.6072 * uLens) / sb;
        float a = exp(-x * x) * s0 / sb;
        if (a > 1.0e-3) {
            float rr = max(uInner * 1.3, 2.0);
            float g = sqrt(max(1.0 - 1.5 / rr, 0.06)) / max(1.0 - sgn * 0.70711 * pow(rr, -1.5) * lz, 0.25);
            float q = 1.0 + 1.6 * (pow(g, uDoppler) - 1.0);
            C += T * ramp(q) * (exp2(4.3 * (q - 1.0)) * uDisk * uRing * 9.0 * a);
        }
    }

#ifdef DEFERRED_SKY
    fragLens = vec4(0.0, 0.0, 1.0e4, 0.0);           // rayon arrêté ou englouti : pas de ciel, poids nul
    if (escaped) {
        float turn = phiEsc - (PI - atan(sinA, cosA));    // le pixel regarde à π − A de er, le rayon part à phiEsc
        float hi = unpackHalf2x16(packHalf2x16(vec2(turn, 0.0))).x;
        fragLens = vec4(hi, turn - hi, fpSky / pix, T);
    }
    fragColor = vec4(encodeHDR(C), escaped ? T : 0.0);
#else
    // Étoiles à la taille d'un point de l'écran ; plus petites qu'un pixel de la scène, elles sont élargies à celui-ci,
    // à énergie égale.
    if (escaped) C += T * skyColor(cos(phiEsc) * er + sin(phiEsc) * et, fpSky, pix * min(uRes.x, uRes.y) / min(uOutRes.x, uOutRes.y));
    fragColor = vec4(encodeHDR(C), 1.0);
#endif
}
