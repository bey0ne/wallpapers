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

uniform float uInner, uOuter, uSpeed, uDoppler, uTurb, uThick, uDust, uDisk, uSparks, uHeat;
uniform float uLens, uRing, uJets;
uniform vec2 uRes, uOutRes;     // tailles de la scène et de la sortie (px)
uniform vec3 uC1, uC2, uC3, uJetCol;
uniform int uSteps;          // pas d'intégration par demi-tour
uniform int uOctaves;        // finesse du bruit du disque
uniform int uSheets;         // cellules par traversée franche du disque : 1 (éco) ou 3
uniform sampler2D uLanes;    // masque net des couloirs de poussière (tools/gen-lanes.js)

in vec2 vQ;
flat in vec3 vCam, vFw, vRt, vUp;
flat in float vPix;
#include "sky.glsl"
layout(location = 0) out vec4 fragColor;
#ifdef DEFERRED_SKY
// Le ciel est refait à la résolution de l'écran par composite.frag (sinon, en Éco ou en Normale, ses étoiles
// prendraient la taille d'un pixel de la scène, puis seraient agrandies). Il lui faut : la transmission T
// (alpha de fragColor) ; l'angle dont la lentille fait tourner le rayon dans son plan orbital (en deux
// demi-flottants, la valeur arrondie puis le reste, pour garder la précision des 32 bits), l'empreinte du
// pixel sur le ciel rapportée à sa taille et, encore, T : le poids du point quand la lentille est interpolée
// (fragLens) ; le ciel tel que la scène le voit (fragSky), qu'il retire de fragColor. fragColor garde ce ciel
// pour le halo (bloom), qui ne voit pas les détails fins.
layout(location = 1) out vec4 fragLens;
layout(location = 2) out vec4 fragSky;
#endif

const float HALF_PI = 1.57079632679;
const float MAX_SWEEP = 10.9956;          // 3,5 π : image directe, image secondaire et anneau de photons
const float BIG = 1.0e9;
const float INV32 = 1.0 / 4294967296.0;
const float KS = 3.0;                     // le disque s'arrête (en douceur) à 3 écarts-types du plan
const float EK = 0.011109;                // exp(-KS² / 2)
const float NORM = 2.46054;               // masse du profil vertical sur toute l'épaisseur (en écarts-types)
// Une cellule ne parcourt pas plus de 8 % du rayon local. Le motif des couloirs de poussière n'y est lu qu'en un
// point : à 20 %, une cellule rasante en traversait une quarantaine de texels et devenait tout entière claire ou
// poussiéreuse d'un pixel au suivant (pans à bord droit, dents en peigne). Mesuré en Ultra : écart à la référence
// fine (LF 0,04) dans la zone touchée 7,1 → 3,6 niveaux sur 255 ; cellules éclairées +47 % (+60 % en Éco).
const float LF = 0.08;
const float ROWS0 = 5.0;                  // anneaux par doublement du rayon, première octave
const float REPS0 = 2.0;                  // répétitions du bruit autour du disque, première octave
const float TURNS1 = 1336.0;              // tours par boucle au rayon 1 (une orbite en 14 s au rayon 3)
const float KAP = 8.0;                    // opacité du gaz et de la poussière : un gaz dense, qui fait des nuages
const float TAPER = 0.3;                  // part de l'épaisseur qui reste au bord externe (le disque s'y amincit)
const float KZ0 = 3.0;                    // texels de bruit par écart-type de hauteur (première octave des motifs)
const float LODBIAS = 1.0;                // flou des textures des motifs, en niveaux de mipmap

// ---------------------------------------------------------------------------------------------------
// Disque : anneaux concentriques tournant chacun à sa vitesse képlérienne (nombre entier de tours par
// boucle). La rotation différentielle ne s'enroule donc jamais et l'animation boucle sans à-coup.
// ---------------------------------------------------------------------------------------------------
vec3 ringRow(float i, float rows, float th01, float reps, float lod, uint seed, float turnsScale, float sgn, float zt) {
    vec3 h = hash3(uvec3(uint(int(i) + 8192), seed, 81u));
    uint turns = uint(turnsScale * exp2(-1.5 * (i + 0.5) / rows) + 0.5);
    float ph = float(turns * uTick) * INV32;
    vec2 uv = vec2((th01 + sgn * ph) * reps + h.x, (floor(h.y * 256.0) + 0.5 + zt) / 256.0);
    return textureLod(uNoise, uv, lod).rgb;
}

vec3 ringNoise(float lr, float th01, float rows, float reps, float lod, uint seed, float turnsScale, float sgn, float zt) {
    float y = lr * rows;
    float iy = floor(y);
    float f = y - iy;
    f = f * f * (3.0 - 2.0 * f);
    return mix(ringRow(iy, rows, th01, reps, lod, seed, turnsScale, sgn, zt),
               ringRow(iy + 1.0, rows, th01, reps, lod, seed, turnsScale, sgn, zt), f);
}

// Température relative du gaz (profil de Novikov-Thorne) : nulle au bord interne, 1 juste après.
float tprof(float r) {
    float x = max(r / uInner, 1.0);
    return sqrt(sqrt((1.0 - inversesqrt(x)) / (x * x * x))) * 2.049;
}

vec3 ramp(float q) {
    vec3 c = mix(uC3, uC2, smoothstep(0.0, 0.55, q));
    c = mix(c, uC1, smoothstep(0.45, 1.0, q));
    float m = max(c.r, max(c.g, c.b));
    return mix(c, vec3(m), uHeat * smoothstep(0.9, 1.6, q));
}

float erfB(float x) {                      // erreur < 2e-4
    float x2 = x * x;
    float ax = 0.147 * x2;
    return sign(x) * sqrt(1.0 - exp(-x2 * (1.2732395 + ax) / (1.0 + ax)));
}

// Quart d'une cellule qui traverse plus d'un écart-type de hauteur : la hauteur y passe de a à b (en écarts-types
// de ce quart), presque linéairement. Densité moyenne (1 au cœur du plan), profil gaussien ramené à zéro au bord de
// l'épaisseur ; et part de sa masse dans les couches externes (vers 1,1 à 1,5 écart-type du plan), pondérée par la
// densité. Un quart presque à hauteur constante prend la valeur en son milieu ; un quart tout entier au-delà de
// 1,5 écart-type, d'un même côté du plan, est tout entier dans les couches externes.
vec2 quarterMass(float a, float b) {
    if (abs(b - a) < 0.05) {
        float m = 0.5 * (a + b);
        return vec2(max(exp(-0.5 * m * m) - EK, 0.0) * (1.0 / (1.0 - EK)), smoothstep(0.9, 1.7, abs(m)));
    }
    const float k = 0.70710678;
    float ea = erfB(a * k), eb = erfB(b * k);
    float dens = max(1.2533141 * (eb - ea) / (b - a) - EK, 0.0) * (1.0 / (1.0 - EK));
    float halo = 1.0;
    if (a * b < 0.0 || min(abs(a), abs(b)) < 1.5) {
        float c1 = erfB(clamp(b, -1.1, 1.1) * k) - erfB(clamp(a, -1.1, 1.1) * k);
        float c2 = erfB(clamp(b, -1.5, 1.5) * k) - erfB(clamp(a, -1.5, 1.5) * k);
        halo = clamp(1.0 - 0.5 * (c1 + c2) / (eb - ea), 0.0, 1.0);
    }
    return vec2(dens, halo);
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
// B grain fin. NVAR : leur variance sans flou. NMEAN : leur moyenne, vers laquelle s'estompe une octave trop fine
// pour le pixel (s'estomper vers 0,5 assombrirait le motif adouci, d'autant plus qu'il est moyenné).
const vec3 NVAR = vec3(0.0412, 0.0528, 0.0410);
// Octaves d'anneaux de la qualité la plus fine. Une qualité réduite en lit moins (uOctaves) : les autres comptent
// comme des octaves trop fines pour la cellule (à leur moyenne, leur variance dans les moments). Sans elles, le
// motif était renormalisé sur moins d'octaves : plus contrasté, et l'image plus claire.
const int OCTAVES = 5;                    // borne fixe des boucles : uOctaves ne la dépasse jamais
const float WSUM = 3.23310256;             // 1 + 0,78 + 0,78² + 0,78³ + 0,78⁴ : poids total des octaves
const vec3 NMEAN = vec3(0.4829, 0.5252, 0.4940);
vec3 noiseKeep(float l) {
    return clamp((vec3(6.4, 6.1, 5.4) - l) * vec3(0.27027, 0.22727, 0.25), 0.0, 1.0);
}

// Moments E[s], E[s²], E[s³], E[s⁴] de s = smoothstep(a, b, x) quand x a perdu la variance v. La transition de
// s^n (sa dérivée, vue comme une densité sur [a, b] de largeur w) a pour centre a + SSM[n] w et pour variance
// SSV[n] w² ; on l'élargit autour de son centre jusqu'à ce que sa variance ait gagné v. Avec v = 0, ce sont
// exactement les puissances du seuil.
const vec4 SSM = vec4(0.5, 0.628571, 0.692857, 0.732867);
const vec4 SSV = vec4(0.05, 0.033469, 0.024494, 0.019150);
vec4 ssMoments(float a, float b, float v, float x) {
    float w = b - a;
    vec4 t = clamp(SSM + ((x - a) / w - SSM) * inversesqrt(1.0 + v / (SSV * (w * w))), 0.0, 1.0);
    vec4 s = t * t * (3.0 - 2.0 * t);
    return vec4(s.x, s.y * s.y, s.z * s.z * s.z, (s.w * s.w) * (s.w * s.w));
}

// Moyenne, entre les rayons r1 et r2, du dégradé du bord externe (1 en deçà de 0,62 uOuter, 0 au bord) :
// le long d'une cellule longue qui entre par le bord, la matière croît fortement. v : variance perdue par le
// tracé irrégulier du bord (même élargissement que ssMoments).
float edgeAvg(float r1, float r2, float v) {
    float c = 0.81 * uOuter, h = 0.5 * sqrt(0.1444 * uOuter * uOuter + 20.0 * v);
    float a = c + h, b = c - h;
    if (abs(r2 - r1) < 1.0e-3 * uOuter) return smoothstep(a, b, 0.5 * (r1 + r2));
    float s1 = clamp((r1 - a) / (b - a), 0.0, 1.0), s2 = clamp((r2 - a) / (b - a), 0.0, 1.0);
    float f1 = (b - a) * s1 * s1 * s1 * (1.0 - 0.5 * s1) + min(r1 - b, 0.0);
    float f2 = (b - a) * s2 * s2 * s2 * (1.0 - 0.5 * s2) + min(r2 - b, 0.0);
    return clamp((f2 - f1) / (r2 - r1), 0.0, 1.0);
}

// Un quart de cellule du disque traversée par le rayon : émission (prémultipliée) et opacité.
//   fr, fth   : empreinte du pixel de la scène sur le disque (en rayon, en azimut) : bords adoucis. Le motif est
//               rendu à la finesse d'un point de l'écran (kOut fois cette empreinte)
//   frB, fthB : étendue sur laquelle le quart est moyenné, au moins l'empreinte
//   colm      : épaisseurs de disque traversées dans ce quart (1 = tout le disque vu de face)
//   halo      : part des couches externes (diffuses et poussiéreuses) au milieu du quart
//   hf        : part des couches externes dans toute la masse de la cellule
vec4 shadeCell(float r, float th01, float fr, float fth, float frB, float fthB, float xr, float dxr, float colm, float halo, float hf,
               float rA, float rB, float ge, float tOut,
               float turnsScale, float sgn) {
    float hwP = 0.5 * max(fr, 1.0e-5);
    float cov = clamp((min(r + hwP, uOuter) - max(r - hwP, uInner)) / (2.0 * hwP), 0.0, 1.0);
    if (cov <= 0.0) return vec4(0.0);
    float hw = max(0.5 * frB, hwP);
    fthB = max(fthB, fth);
    float lo = max(r - hw, uInner), hi = min(r + hw, uOuter);
    float w = max(hi - lo, 0.0);
    float rs = lo + 0.5 * w;
    float lr = log2(rs);
    float th = th01;

    // --- grandes structures : bras spiraux en rotation rigide (lente)
    uint turnsP = uint(turnsScale * 0.012 + 0.5);
    float php = float(turnsP * uTick) * INV32;
    float lodBig = max(log2(max(max(fthB / TAU * 2.0, 2.0 * hw / (rs * 0.6931) * 0.9) * 256.0, 1.0e-3)), 0.0);
    // empreinte d'un point de l'écran : celle du pixel de la scène, à l'échelle de l'écran
    float kOut = min(1.0, min(uRes.x, uRes.y) / min(uOutRes.x, uOutRes.y));
    float hwO = hwP * kOut, fthO = fth * kOut;
    float lodBigP = max(log2(max(max(fthO / TAU * 2.0, 2.0 * hwO / (rs * 0.6931) * 0.9) * 256.0, 1.0e-3)), 0.0);
    vec2 suv = vec2((th + sgn * php) * 2.0 - sgn * lr * 0.62, lr * 0.9 + 0.37);
    vec3 big = textureLod(uNoise, suv, lodBig).rgb;
    // Couloirs de poussière : un seuil sur deux couches du bruit (voir tools/gen-lanes.js). Appliqué au bruit déjà
    // flouté, ce seuil ne rendait pas la moyenne du masque net : la cellule s'assombrissait d'autant plus que le
    // quart était long, et un flou plus court que le quart laissait ses lectures successives glisser sur les
    // couloirs (stries verticales). Le masque net est précalculé, et lu en moyenne sur l'étendue du quart : en rayon
    // sur toute sa longueur, le long de l'orbite sur sa largeur seulement (filtrage anisotrope ; un flou rond
    // élargirait les couloirs en travers et assombrirait le disque). Texture : u = suv.x, v = (suv.y - 0,75) / 4.
    float dl = 2.0 * hw / (rs * 0.6931);                       // étendue du quart en log2(r)
    float lane = textureGrad(uLanes, vec2(suv.x, (suv.y - 0.75) * 0.25), vec2(-sgn * 0.62 * dl, 0.225 * dl),
                             vec2(fthB / TAU * 2.0, 0.0)).r;

    // --- anneaux en rotation différentielle : de plus en plus fins et étirés le long des orbites
    // (les couches externes, diffuses, se passent des octaves fines)
    float soft = 0.0, ridge = 0.0, fine = 0.5;
    float amp = 1.0, rows = ROWS0, reps = REPS0;
    float lod0 = log2(max(fthB / TAU * 256.0, 1.0e-3));
    float kFade = rs * 0.173275 / hw;          // atténuation d'une octave : kFade / rangées - 0,25
    for (int j = 0; j < OCTAVES; j++) {
        vec3 n = NMEAN;                        // octave que cette qualité ne lit pas, ou trop fine : sa moyenne
        float fade = clamp(kFade / rows - 0.25, 0.0, 1.0);
        if (j < uOctaves && fade > 0.0) {
            float kz = KZ0 * exp2(float(j));
            float l = max(max(lod0 + log2(reps), log2(max(dxr * kz, 1.0e-3))), 0.0) + LODBIAS;
            n = mix(NMEAN, ringNoise(lr, th, rows, reps, l, uint(j) * 131u, turnsScale, sgn, xr * kz), fade);
        }
        soft += amp * n.r;
        ridge += amp * n.g;
        fine = n.b;
        amp *= 0.78;
        rows *= 2.0;
        reps = floor(reps * 1.5 + 0.5);
    }
    soft *= 1.0 / WSUM;
    ridge *= 1.0 / WSUM;

    // Variance du motif que la cellule ôte au-delà de l'empreinte d'un point de l'écran, octave par octave (mêmes
    // niveaux de flou et atténuations que ci-dessus, sans lecture ; une octave non lue a tout ôté). Canaux R et G ;
    // B pour la dernière octave.
    vec2 lost = vec2(0.0);
    float lod0P = log2(max(fthO / TAU * 256.0, 1.0e-3));
    float kFadeP = rs * 0.173275 / hwO;
    float iRows = 1.0 / ROWS0, fade = 0.0, fadeP = 0.0, l = 0.0, lP = 0.0;
    amp = 1.0;
    reps = REPS0;
    for (int j = 0; j < OCTAVES; j++) {
        float lr2 = log2(reps);
        fade = j < uOctaves ? clamp(kFade * iRows - 0.25, 0.0, 1.0) : 0.0;
        fadeP = clamp(kFadeP * iRows - 0.25, 0.0, 1.0);
        l = max(lod0 + lr2, 0.0) + LODBIAS;
        lP = max(lod0P + lr2, 0.0) + LODBIAS;
        lost += amp * amp * max(fadeP * fadeP * noiseKeep(lP).rg - fade * fade * noiseKeep(l).rg, 0.0);
        amp *= 0.78;
        iRows *= 0.5;
        reps = floor(reps * 1.5 + 0.5);
    }
    lost *= NVAR.rg * (0.74 / (WSUM * WSUM));     // 0,74 : deux rangées d'anneaux mélangées, en moyenne
    float lostFine = max(fadeP * fadeP * noiseKeep(lP).b - fade * fade * noiseKeep(l).b, 0.0) * (NVAR.b * 0.74);

    // --- matière : moyennes sur le motif net que couvre la cellule (voir ssMoments)
    float lostB = NVAR.r * max(noiseKeep(lodBigP).r - noiseKeep(lodBig).r, 0.0);
    vec4 mF = ssMoments(0.42, 0.68, lost.g, ridge);                                           // filaments
    vec4 mC = ssMoments(0.36, 0.66, 0.49 * lost.r + 0.09 * lostB, mix(soft, big.r, 0.30));      // amas
    float ke = uOuter * 0.34 * uTurb;
    float edge = edgeAvg(rA + (big.r - 0.5) * ke, rB + (big.r - 0.5) * ke, ke * ke * lostB);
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

    // --- lumière : la température règle la couleur et l'éclat ; le décalage Doppler la déplace
    float kT = 1.0 / (1.0 - tOut);
    float q0 = (tprof(lo + w * 0.1667) * ge - tOut) * kT;
    float q1 = (tprof(rs) * ge - tOut) * kT;
    float q2 = (tprof(lo + w * 0.8333) * ge - tOut) * kT;
    float i0 = exp2(4.3 * (q0 - 1.0)) / 3.0, i1 = exp2(4.3 * (q1 - 1.0)) / 3.0, i2 = exp2(4.3 * (q2 - 1.0)) / 3.0;
    float inten = i0 + i1 + i2;
    float qm = (q0 * i0 + q1 * i1 + q2 * i2) / inten;
    vec3 S = ramp(qm + uTurb * 0.30 * (filW - 0.45)) * (inten * (GD / density) * uDisk * 4.0);

    // --- transfert : gaz émetteur et poussière (dans les couches externes) mélangés dans la cellule
    float tauE = KAP * 1.98 * density * edge * colm * (1.0 - 0.6 * hf);
    float sm = ssMoments(0.05, 0.45, lost.r, soft).x;
    float tauD = KAP * uDust * 17.0 * lane * edge * sm * hf * colm;
    float tau = tauE + tauD;
    float alpha = 1.0 - exp(-tau);
    // La lumière qui sort : la part de l'opacité due au gaz émetteur (le reste est de la poussière) et
    // l'assombrissement des couches externes, pris au milieu du quart.
    float tEq = 1.98 * density * (1.0 - 0.6 * halo), tDq = uDust * 17.0 * lane * sm * halo;
    float sq = (1.0 - 0.15 * halo) * (1.0 - 0.8 * uDust * lane * (1.0 - halo));
    vec3 emit = S * (alpha * sq * tEq / max(tEq + tDq, 1.0e-6));

    // --- étincelles : débris brillants entraînés par le disque, près du plan
    if (uSparks > 0.0) {
        float sp2 = ssMoments(0.80, 0.97, lostFine, fine).y;
        emit += ramp(qm + 0.3) * (sp2 * 14.0 * uSparks * edge * (0.25 + inten) * (1.0 - halo) * min(colm * 1.44, 1.0));
    }
    return vec4(emit * cov, alpha * cov);
}

// ---------------------------------------------------------------------------------------------------
// Ciel
// ---------------------------------------------------------------------------------------------------
float erfA(float x) { return sign(x) * sqrt(1.0 - exp(-1.2732 * x * x)); }

#ifndef NO_JETS
// Lumière d'un jet (gaussien autour de l'axe du disque) le long d'un segment du rayon.
vec3 jetSegment(vec3 a, vec3 b) {
    vec3 ab = b - a;
    float L = max(length(ab), 1.0e-4);
    vec3 dir = ab / L;
    float sg2 = max(dir.x * dir.x + dir.z * dir.z, 1.0e-4);
    float sm = -(a.x * dir.x + a.z * dir.z) / sg2;
    vec3 pc = a + dir * clamp(sm, 0.0, L);
    float y = abs(pc.y);
    float env = smoothstep(1.0, 3.0, y) * exp(-y / 8.5) * (1.0 - smoothstep(22.0, 40.0, y));
    if (env < 1.0e-3) return vec3(0.0);
    float wj = 0.26 + 0.05 * y;
    vec2 pm = a.xz + dir.xz * sm;
    float k = sqrt(sg2) / wj;
    float e = exp(-dot(pm, pm) / (wj * wj));
    if (e < 1.0e-3) return vec3(0.0);
    float along = e * (0.8862 / k) * (erfA((L - sm) * k) - erfA(-sm * k));
    float ph = float(240u * uTick) * INV32;
    vec2 kuv = vec2(y * 0.045 - ph, 0.31 + 0.2 * sign(pc.y));
    float knots = mix(textureLod(uNoise, kuv, 2.0).r, textureLod(uNoise, kuv * vec2(3.1, 1.0) + 0.47, 1.0).g, 0.4);
    return uJetCol * (uJets * 1.5 * along * env * (0.55 + 0.9 * knots));
}
#endif

// Constantes du rayon pour les cellules du disque (fixées au début de main).
float gK, gAn, gPhin, gSig, gIsig, gDpsi, gNy, gSgn, gLz, gTurns;
float gW3 = 1.0, gPhi3 = 0.0;                     // poids de la 3e traversée et son entrée (caméra dans le disque)
vec3 gEr, gEt;

#ifndef NO_JETS
// Le rayon peut-il passer dans un jet entre les angles p1 et p2 de son plan ? Un jet n'éclaire qu'à moins de
// 0,68 + 0,13 × sa hauteur de l'axe (plus loin, sa lumière tombe sous le millième). Un point du plan du rayon à
// l'angle p et à la distance r = 1 / u du trou est à la hauteur r A et à r √(1 - A²) de l'axe, où
// A = An cos(p - phin) : il ne peut être dans un jet que si √(1 - A²) ≤ 0,68 u + 0,13 |A|. Le test prend le plus
// grand |A| du segment et son plus grand u, élargi de 10 % (la corde passe un peu plus près du trou que ses
// bouts), avec de la marge (1 et 0,2 au lieu de 0,68 et 0,13).
bool jetReach(float p1, float p2, float uMax) {
    float c = max(abs(cos(p1 - gPhin)), abs(cos(p2 - gPhin)));
    if (floor((p1 - gPhin) / PI) != floor((p2 - gPhin) / PI)) c = 1.0;     // le segment passe par |A| = An
    float A = gAn * c;
    return sqrt(max(1.0 - A * A, 0.0)) <= 1.1 * uMax + 0.2 * A;
}
#endif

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

// Relief du gaz : le gaz dense est gonflé. L'écart-type local du profil vertical est multiplié par s, tiré de la
// première octave d'anneaux (canal R : les amas de shadeCell) ; la masse de chaque colonne ne change pas.
const float RLF = 0.42;                   // log de s par unité de turbulence et par écart-type du bruit
const float RCL = 1.5;                    // bruit borné (écarts-types)
float gSMax = 1.0;                        // s maximal : la traversée du disque va jusqu'à KS écarts-types gonflés
float gHmax = 1.0;                        // pas d'intégration maximal (hmax), recopié pour le filtre du relief
// Origine de la chaîne de cellules en cours : 1 si ses bords sont à phi fixe (entrée par la surface du disque, grille,
// fin de traversée), 0 s'ils sont à distance fixe de la caméra (la caméra est dans l'épaisseur et le rayon y entre
// dès son départ). Le rayon voisin, dans le même plan, découpe alors ses cellules aux mêmes phi ou aux mêmes
// distances, ce qui fixe le glissement du point lu d'un pixel à l'autre (voir diskCell).
float gAnchorPhi = 1.0;
// Relief en un point du rayon (rayon r, azimut th01 en tours), en écarts-types du bruit, filtré. Le filtre ne
// dépend que de l'état local du rayon (vq = v / u, angle sphi, écart du rayon voisin jf), jamais du découpage en
// cellules : un quart de la cellule la plus longue qui puisse commencer ici, ou l'empreinte du pixel si elle est
// plus large. Une octave trop fine pour cette empreinte s'efface vers la moyenne, comme dans shadeCell.
// L'écart du rayon voisin est pris à phi égal : il est ramené à la largeur du faisceau, puis au rayon du disque
// (facteur 1 / (1 + vq²)). Brut, il exploserait pour un rayon presque radial, dans l'axe du trou noir, et y
// effacerait le relief : un point sombre au centre quand le disque passe devant.
float reliefZ(float r, float th01, float vq, float sphi, float jf) {
    float dphi = 0.25 * min(LF * inversesqrt(1.0 + vq * vq), gHmax);
    float hw = max(max(0.5 * r * abs(vq) * dphi, 0.25 * jf * r * r / (1.0 + vq * vq)), 1.0e-5);
    float fA = max(abs(gNy) * dphi, abs(sphi) * gDpsi) / TAU;
    float lod = max(log2(fA * REPS0 * 256.0), 0.0);
    float fade = clamp(r * 0.173275 / (hw * ROWS0) - 0.25, 0.0, 1.0);
    float n = ringNoise(log2(r), th01, ROWS0, REPS0, lod, 0u, gTurns, gSgn, 0.0).r;
    return (n - NMEAN.r) * 4.93 * fade;
}
// Gaz à la hauteur x (en écarts-types du disque lisse), pour un relief z et un amincissement tp :
// (densité, densité des couches externes, écart-type local s).
vec3 reliefDensity(float x, float z, float tp) {
    float sc = exp(RLF * uTurb * clamp(z, -RCL, RCL)) * tp;
    float xs = x / sc;
    float g = max(exp(-0.5 * xs * xs) - EK, 0.0) / sc;
    return vec3(g, g * smoothstep(0.9, 1.7, abs(xs)), sc);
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
    // Relief et densité en cinq points le long de la cellule (son début, puis la fin de chaque quart). En boucle à
    // borne fixe, et non en cinq copies du même code, comme les deux autres boucles de la cellule plus bas : ces copies
    // alourdissaient tout le programme (mesuré sur un Adreno 840 : les trois boucles font gagner 8 à 13 % du temps
    // d'une image, à image identique ; une borne qui dépend d'un réglage, elle, coûte).
    vec4 pq = pa + (pb - pa) * vec4(0.25, 0.5, 0.75, 1.0);
    float s0 = 1.0, g0 = 0.0, q0 = 0.0;
    vec4 sv = vec4(1.0), gv = vec4(0.0), qv = vec4(0.0);
    for (int k = 0; k < 5; k++) {
        int kq = max(k - 1, 0);
        float pk = k == 0 ? pa : pq[kq], rk = k == 0 ? rA : rq[kq], xk = k == 0 ? xa : X[kq], zk = 0.0;
        if (gSMax > 1.0) {
            vec3 qk = cos(pk) * gEr + sin(pk) * gEt;
            vec2 nk = rayAt(pk - cLo, u, v);
            zk = reliefZ(rk, atan(qk.z, qk.x) / TAU, nk.y / nk.x, sin(pk), abs(ju + (pk - cLo) * jv));
        }
        // Vers le bord externe, le disque s'amincit (lame) au lieu de se diluer en pleine épaisseur.
        vec3 Dk = reliefDensity(xk, zk, 1.0 - (1.0 - TAPER) * smoothstep(0.62 * uOuter, uOuter, rk));
        if (k == 0) { g0 = Dk.x; q0 = Dk.y; s0 = Dk.z; }
        else { gv[kq] = Dk.x; qv[kq] = Dk.y; sv[kq] = Dk.z; }
    }
    float G, hf;
    if (shallow) {                               // densité et part des couches externes : Simpson sur cinq points
        float sE = g0 + gv.w + 4.0 * (gv.x + gv.z) + 2.0 * gv.y;
        hf = (q0 + qv.w + 4.0 * (qv.x + qv.z) + 2.0 * qv.y) / max(sE, 1.0e-9);
        G = (pb - pa) * sE * (1.0 / 12.0) * (1.0 / (1.0 - EK));
    } else {                                     // quart par quart, chacun avec l'échelle de son relief : une seule
        vec4 ss = 0.5 * (vec4(s0, sv.xyz) + sv); // échelle, prise au milieu, oubliait le gaz gonflé vers les bouts
        vec4 Xa = vec4(xa, X.xyz) / ss, Xb = X / ss, gq = vec4(0.0), hq = vec4(0.0);
        for (int k = 0; k < 4; k++) {
            vec2 mk = quarterMass(Xa[k], Xb[k]);
            gq[k] = mk.x; hq[k] = mk.y;
        }
        gq /= ss;
        float gs = gq.x + gq.y + gq.z + gq.w;
        G = 0.25 * (pb - pa) * gs;
        hf = dot(gq, hq) / max(gs, 1.0e-12);
    }
    if (gW3 < 1.0) G *= mix(1.0, gW3, clamp((pb - gPhi3) / max(pb - pa, 1.0e-6), 0.0, 1.0));
    if (G <= 1.0e-5 * gSig) return;
    vec2 m = rayAt(pm - cLo, u, v);
    float vm = m.y / m.x;
    float colm = sqrt(1.0 + vm * vm) * G * gIsig * (1.0 / NORM);
    // Partie visible de la cellule : la lumière qui en sort vient surtout d'une épaisseur optique ~1 depuis son
    // entrée. Le gaz n'y est pas homogène : sa densité suit la hauteur, le bord externe l'éteint, et les couches
    // externes, poussiéreuses, arrêtent à masse égale plus de lumière que le cœur (opacités moyennes du motif :
    // gaz 1,98 (1 - 0,22 turbulence), poussière 17 x 0,24 = 4,08 par unité de poussière). La partie visible est
    // donc placée en épaisseur optique attendue (M : son cumul aux quarts de la cellule), et non en longueur.
    float kE = KAP * 1.98 * (1.0 - 0.22 * uTurb), kH = KAP * uDust * 4.08 - 0.6 * kE;
    float d0 = (1.0 - smoothstep(0.62 * uOuter, uOuter, rA)) * (kE * g0 + kH * q0);
    vec4 dv = (1.0 - smoothstep(0.62 * uOuter, uOuter, rq)) * (kE * gv + kH * qv);
    float dE = 1.0e-4 * max(max(d0, max(max(dv.x, dv.y), max(dv.z, dv.w))), 1.0e-20);
    vec4 dA = max(vec4(d0, dv.xyz), dE), dB = max(dv, dE);
    vec4 M = 2.0 * logMean(dA, dB);                          // opacité de chaque quart
    float gE = 1.0e-4 * max(max(g0, max(max(gv.x, gv.y), max(gv.z, gv.w))), 1.0e-20);
    vec4 gm = logMean(max(vec4(g0, gv.xyz), gE), max(gv, gE));
    float mA = 2.0 * (gm.x + gm.y + gm.z + gm.w);
    float tau0 = colm * (mA > 1.0e-6 ? (M.x + M.y + M.z + M.w) / mA : kE * edgeAvg(rA, rB, 0.0));
    M.y += M.x; M.z += M.y; M.w += M.z;
    M = M.w > 1.0e-6 ? M / M.w : vec4(0.25, 0.5, 0.75, 1.0);
    vec4 M0 = vec4(0.0, M.xyz), Mi = 1.0 / max(M - M0, 1.0e-6);
    // Profondeur optique moyenne d'où sort la lumière, en part de tau0, et partie visible autour (de 0 à 2 fv,
    // mesurée de 0,1 à 1,9 fv puis rallongée d'autant) : l'empreinte du pixel sur le disque est prise là.
    float fv = tau0 < 0.05 ? 0.5 - tau0 / 12.0
             : (1.0 - (1.0 + tau0) * exp(-tau0)) / (tau0 * (1.0 - exp(-tau0)));
    vec3 fq = vec3(0.0);                                     // positions de 0,1 fv, 1,9 fv et fv
    for (int k = 0; k < 3; k++) fq[k] = massPosL(M0, Mi, dA, dB, fv * (k == 0 ? 0.1 : k == 1 ? 1.9 : 1.0));
    float ps = pa + (pb - pa) * fq.z, lv = (pb - pa) * (fq.y - fq.x) * (1.0 / 0.9);
    vec2 sp = rayAt(ps - cLo, u, v);
    float rc = 1.0 / sp.x;
    float vc = sp.y / sp.x;
    float sn = sin(ps);
    float fth = max(abs(sn) * gDpsi, fp * abs(vc) / rc * cLim);
    float g = sqrt(max(1.0 - 1.5 / rc, 0.06)) / max(1.0 - gSgn * 0.70711 * inversesqrt(rc) / rc * gLz, 0.25);
    float fc = (ps - pa) / max(pb - pa, 1.0e-9);
    float xr = (xa + (xc.x + xc.y * fc) * fc) / sAt(s0, sv, fc);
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
    float dPhiOut = abs(xr / sAt(s0, sv, fc) * sn * gNy * gDpsi * gIsig) * 0.5 * lv;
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
    vec4 rQ = vec4(rA, rq.xyz);                                  // rayon au début de chaque quart
    float fthQ = length(vec2(0.5 * abs(gNy) * min(lv, 0.25 * (pb - pa)) * (0.5 + 0.5 * cLim), fthS));
    float ge = pow(g, uDoppler), tOut = tprof(uOuter);           // communs aux quatre quarts
    for (int k = 0; k < 4; k++) {
        if (T < 0.004) break;                                   // plus rien ne passe (même seuil que la marche)
        if (mq[k] < 1.0e-3) continue;                           // quart sans gaz
        float fa = 0.25 * float(k), fb = fa + 0.25, fk = fa + 0.125;
        float pk = pa + (pb - pa) * fk;
        vec2 spk = rayAt(pk - cLo, u, v);
        vec3 phk = cos(pk) * gEr + sin(pk) * gEt;
        float sk = sAt(s0, sv, fk), xk = xa + (xc.x + xc.y * fk) * fk;
        float dxk = abs((xa + (xc.x + xc.y * fb) * fb) / sAt(s0, sv, fb) - (xa + (xc.x + xc.y * fa) * fa) / sAt(s0, sv, fa));
        float rvk = abs(rq[k] - rQ[k]);
        vec4 s = shadeCell(1.0 / spk.x, atan(phk.z, phk.x) / TAU, fp, fth, sqrt(rvk * rvk + frS * frS), fthQ,
                           xk / sk, dxk, colm * mq[k], smoothstep(0.9, 1.7, abs(xk) / sk), hf, rQ[k], rq[k], ge, tOut, gTurns, gSgn);
        C += T * s.rgb;
        T *= 1.0 - s.a;
    }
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
    gSMax = exp(RLF * uTurb * RCL);
    float Sk = KS * sig * gSMax;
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
    vec3 tCross = vec3(0.0);                          // transmission derrière chaque traversée (pour les jets)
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
        int nX = 0;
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
                    tCross += (wt * (Tp < 0.004 ? 0.0 : Tp)) * vec3(nX == 0 ? 1.0 : 0.0, nX == 1 ? 1.0 : 0.0, nX >= 2 ? 1.0 : 0.0);
                    nX++;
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
    // Jets : le rayon est retracé à part, sans le disque, et seuls les pas qui passent près de l'axe calculent leur
    // lumière (jetReach). Dans la boucle principale, les jets la ralentissaient de 8 à 11 %, et encore de 7 % une fois
    // éteints, leur code restant présent (mesuré sur un Adreno 840, en Moyenne). Leur lumière est nulle dans
    // l'épaisseur du disque : entre deux traversées, elle passe la transmission laissée par les précédentes (tCross,
    // pondérée comme les deux découpes), qui change de valeur au milieu de chaque traversée. Le pas est hmax, pris
    // depuis la caméra, et non celui de la boucle principale, calé sur les cellules : la lumière des jets change à
    // peine (mesuré sur 7 vues : au plus 20 niveaux sur 255, et plus de 2 niveaux sur 0,1 % des pixels au plus).
    if (uJets > 0.0) {
        float uj = u0, vj = v0, pp = 0.0;
        vec3 pj = vCam, Cj = vec3(0.0);
        float x0 = s0 < BIG ? c0 : BIG;                // milieu de la première traversée
        for (int i = 0; i < 128; i++) {
            float h = hmax, hh = 0.5 * h;
            float a1 = uj * (K * uj - 1.0);
            float u2 = uj + hh * vj, v2 = vj + hh * a1;
            float a2 = u2 * (K * u2 - 1.0);
            float u3 = uj + hh * v2, v3 = vj + hh * a2;
            float a3 = u3 * (K * u3 - 1.0);
            float u4 = uj + h * v3, v4 = vj + h * a3;
            float a4 = u4 * (K * u4 - 1.0);
            float h6 = h / 6.0;
            float un = uj + h6 * (vj + 2.0 * (v2 + v3) + v4);
            float vn = vj + h6 * (a1 + 2.0 * (a2 + a3) + a4);
            float Tj = pp < x0 ? 1.0 : pp < x0 + PI ? tCross.x : pp < x0 + TAU ? tCross.y : tCross.z;
            if (un <= 0.0) {                          // le rayon repart à l'infini
                float pe = pp + h * uj / (uj - un);
                if (jetReach(pp, pe, uj)) Cj += Tj * jetSegment(pj, pj + (cos(pe) * er + sin(pe) * et) * 80.0);
                break;
            }
            if (un >= 1.0) break;                     // englouti par l'horizon
            float pn = pp + h;
            vec3 qn = (cos(pn) * er + sin(pn) * et) / un;
            if (jetReach(pp, pn, max(uj, un))) Cj += Tj * jetSegment(pj, qn);
            pj = qn; pp = pn; uj = un; vj = vn;
            if (pp > MAX_SWEEP) break;
        }
        C += Cj;
    }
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

    float Ts = 0.0;
    vec3 sky = vec3(0.0);
    vec4 lens = vec4(0.0, 0.0, 1.0e4, 0.0);        // rayon arrêté ou englouti : pas de ciel, poids nul
    if (escaped) {
        vec3 dinf = cos(phiEsc) * er + sin(phiEsc) * et;
        // Étoiles à la taille d'un point de l'écran ; plus petites qu'un pixel de la scène, elles sont
        // élargies à celui-ci, à énergie égale (sans cibles flottantes, c'est le ciel affiché).
        float pixOut = pix * min(uRes.x, uRes.y) / min(uOutRes.x, uOutRes.y);
        sky = T * skyColor(dinf, fpSky, pixOut);
        Ts = T;
        float turn = phiEsc - (PI - atan(sinA, cosA));    // le pixel regarde à π − A de er, le rayon part à phiEsc
        float hi = unpackHalf2x16(packHalf2x16(vec2(turn, 0.0))).x;
        lens = vec4(hi, turn - hi, fpSky / pix, T);
    }
#ifdef DEFERRED_SKY
    fragColor = vec4(encodeHDR(C + sky), Ts);
    fragLens = lens;
    fragSky = vec4(sky, 0.0);
#else
    fragColor = vec4(encodeHDR(C + sky), 1.0);
#endif
}
