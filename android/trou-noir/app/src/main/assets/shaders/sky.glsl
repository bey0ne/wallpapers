// Ciel : fond, Voie lactée, nébuleuses et étoiles. Inclus par composite.frag (ciel affiché, à la finesse de l'écran), par
// glow.frag (ciel qui nourrit le halo, à la finesse de la scène) et, sans cibles flottantes, par scene.frag.
//
// La profondeur vient de plans superposés : la lueur de la Voie lactée (une photo dont tools/gen-sky.js a retiré les
// étoiles, qui n'étaient que des taches une fois agrandies), ses filaments de poussière sombre, ses étoiles lointaines
// que cette poussière cache, puis deux plans d'étoiles proches qui glissent devant le reste quand la caméra tourne.
uniform sampler2D uNoise;    // bruit répétable : R amas doux, G filaments, B grain fin
uniform sampler2D uSky;      // lueur de la Voie lactée, sans ses étoiles ; projection équirectangulaire
uniform float uSkyW;         // largeur de la texture du ciel (px)
uniform float uStars, uMilky, uNebula;
uniform vec3 uNeb1, uNeb2, uBg;
flat in vec3 vSky0, vSky1, vSky2;   // orientation du ciel

vec3 starTint(float h) {
    return mix(mix(vec3(0.60, 0.74, 1.0), vec3(1.0), smoothstep(0.0, 0.5, h)), vec3(1.0, 0.76, 0.50), smoothstep(0.6, 1.0, h));
}

// Largeur la plus fine d'une étoile, en points de l'écran (1,5 point à mi-hauteur). Plus fine, elle scintillerait quand la
// caméra tourne : à 1,3 point, une étoile faible change d'éclat de ± 4 % selon sa place entre les points, et son cœur de ± 14 %.
const float FINE = 1.2;

// Une étoile vue par un objectif : un cœur net et une auréole, éteinte avant le bord de la case.
//   d2, s2, r2 : carrés de la distance au centre, de la largeur du cœur et de la distance du centre au bord de la case
float starShape(float d2, float s2, float r2) {
    float k = 1.0 + d2 / s2, w = max(1.0 - d2 / r2, 0.0);
    return w * w / (k * k);
}

// Éclat d'une étoile, d'après une loi proche du vrai ciel : beaucoup de faibles, peu de vives (le nombre d'étoiles plus
// vives que F baisse comme F puissance -1,2). u : hasard ; share : part des cases qui portent une étoile, celles où
// u < share. À u égal, une étoile a le même éclat quelle que soit cette part : baisser share n'ôte que les plus faibles.
float starFlux(float u, float share) { return pow(0.6 / (u + 1.0e-4), 0.83) - pow(0.6 / share, 0.83); }

// Un tirage de 32 bits par case : la permutation finale de PCG (O'Neill, 2014) appliquée au numéro de la case. Trois fois
// moins de multiplications que hash3, et cette fonction sert quatre fois par point de l'écran.
uint draw(uint v) {
    v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;
    return (v >> 22u) ^ v;
}

// Étoiles proches : deux plans, le plus proche a les plus vives ; une étoile au plus par case. Là où
// la lentille resserre le ciel (empreinte fp plus grande que le point), l'étoile s'élargit d'autant et garde son énergie.
// off : décalage du point visé sur un plan qui serait à la distance de la caméra ; plus loin, il diminue d'autant.
vec3 starField(vec3 dir, vec3 off, float fp, float pix) {
    vec3 acc = vec3(0.0);
    float sc = 28.0, gain = 1.35, near = 0.30, s0 = pix * 1.5;
    for (int L = 0; L < 2; L++) {
        vec3 d = normalize(dir + off * near), ip = floor(d * sc);
        uvec3 q = uvec3(ivec3(ip) + 1024) * uvec3(1597334677u, 3812015801u, 2798796415u);
        uint n = draw(q.x + q.y + q.z + uint(L));
        float u = float(n >> 16u) / 65536.0;
        if (u < 0.3) {
            uint m = draw(n);
            vec3 c = normalize(ip + 0.22 + 0.56 / 1024.0 * vec3(uvec3(m, m >> 10u, m >> 20u) & 1023u)), f = c * sc - ip, dv = d - c;
            f = min(f, 1.0 - f);
            float r = min(f.x, min(f.y, f.z)) / sc, s = max(s0, fp * FINE), d2 = dot(dv, dv);
            if (r > 0.0 && d2 < min(r * r, 400.0 * s * s)) {
                float a = gain * min(starFlux(u, 0.3), 60.0) * (s0 * s0) / (s * s) * clamp(0.5 * r / s - 0.5, 0.0, 1.0);
                acc += starTint(float(n & 255u) / 256.0) * (a * starShape(d2, s * s, r * r));
            }
        }
        sc *= 2.7;
        gain *= 0.30;
        near *= 0.4;
        s0 *= 0.87;
    }
    return acc;
}

// Étoiles lointaines : deux finesses de cases, de même surface partout (moins de cases par rangée vers les pôles). Une
// étoile s'efface quand sa case devient trop petite pour elle.
vec3 starDust(vec2 uv, float fp, float pix) {
    vec3 acc = vec3(0.0);
    vec2 n = vec2(3200.0, 1600.0);
    float s = max(pix, fp) * FINE, a = 1.4 * pix * pix / (s * s);
    for (int L = 0; L < 2; L++) {
        float y = floor(uv.y * n.y), sy = (y + 0.5) / n.y;
        sy *= 4.0 - 4.0 * sy;
        sy *= 0.775 + 0.225 * sy;                          // sinus de la colatitude, à un millième près
        float nx = max(floor(n.x * sy), 1.0);
        vec2 g = uv * vec2(nx, n.y), ip = vec2(floor(g.x), y);
        uvec2 q = uvec2(ip) * uvec2(1597334677u, 3812015801u);
        uint m = draw(q.x + q.y + uint(L));
        float u = float(m >> 20u) / 4096.0;
        if (u < 0.7) {
            vec2 c = 0.2 + 0.6 / 1024.0 * vec2(uvec2(m, m >> 10u) & 1023u), k = vec2(TAU * sy / nx, PI / n.y);
            vec2 e = min(c, 1.0 - c) * k, d = (g - ip - c) * k;
            float r = min(e.x, e.y);
            acc += starTint(fract(u * 64.0)) * (a * min(starFlux(u, 0.7), 30.0) * clamp(r / s - 0.6, 0.0, 1.0) * starShape(dot(d, d), s * s, r * r));
        }
        n = floor(n * 0.43);
        a *= 3.0;
    }
    return acc;
}

vec3 nebula(vec3 sd, float fp) {
    vec3 w = abs(sd);
    w *= w; w *= w;
    w /= w.x + w.y + w.z;
    float lod = log2(max(fp * 150.0, 1.0));
    vec3 n = textureLod(uNoise, sd.yz * 0.55 + 0.13, lod).rgb * w.x
           + textureLod(uNoise, sd.zx * 0.55 + 0.37, lod).rgb * w.y
           + textureLod(uNoise, sd.xy * 0.55 + 0.71, lod).rgb * w.z;
    float cloud = smoothstep(0.40, 0.76, n.r);
    return mix(uNeb1, uNeb2, smoothstep(0.34, 0.66, n.b)) * (cloud * (0.30 + 1.1 * smoothstep(0.30, 0.75, n.g)));
}

// Ciel dans la direction dir : fond, Voie lactée, nébuleuses, étoiles. off : voir starField ; fp : empreinte du point sur
// le ciel ; pix : taille d'un point de l'écran (angle), qui fixe celle des étoiles.
vec3 skyColor(vec3 dir, vec3 off, float fp, float pix) {
    vec3 sd = vSky0 * dir.x + vSky1 * dir.y + vSky2 * dir.z;
    vec3 col = uBg;
    vec2 uv = vec2(0.5 + atan(sd.x, sd.z) / TAU, acos(clamp(sd.y, -1.0, 1.0)) / PI);
    vec3 far = vec3(0.0085 * uStars);                      // éclat des étoiles lointaines
    if (uMilky > 0.0) {
        vec3 mw = textureLod(uSky, uv, log2(max(fp * uSkyW / TAU, 1.0))).rgb;
        // Filaments de poussière sombre, plus fins que les pixels de la photo. Deux bruits d'échelles différentes, l'un
        // couché, pour que la répétition ne se voie pas.
        float lod = log2(max(fp * 1385.0, 1.0));
        float veil = 0.55 * textureLod(uNoise, uv * vec2(34.0, 17.0), lod).g
                   + 0.45 * textureLod(uNoise, uv.yx * vec2(13.0, 26.0) + 0.37, lod - 0.4).b;
        mw *= mix(vec3(1.19), vec3(0.59, 0.56, 0.53), smoothstep(0.34, 0.75, veil));
        float l = luma(mw);
        col += mw * (1.0 + 1.5 * mw) * (uMilky * 1.7);
        far += (0.5 + 0.5 * (mw + 0.002) / (l + 0.002)) * ((0.0045 + 8.0 * l / (1.0 + 6.0 * l)) * uMilky * 1.7);
    }
#ifndef SKY_HALO
    if (far.g > 0.0) col += starDust(uv, fp, pix) * far;
#endif
    if (uNebula > 0.0) col += nebula(sd, fp) * uNebula;
    if (uStars > 0.0) col += starField(dir, off, fp, pix) * uStars;
    return col;
}

#ifdef DEFERRED_SKY
in vec2 vQ;                         // caméra (scene.vert)
flat in vec3 vCam, vFw, vRt, vUp;
flat in float vPix;

// Ciel derrière un point de l'image. La direction où part le rayon : celle du point, recalculée exactement, tournée dans
// son plan orbital de l'angle turn dû à la lentille.
//   foot         : empreinte du point sur le ciel, rapportée à la taille d'un pixel de la scène
//   kFoot, kStar : échelles, en pixels de la scène, de cette empreinte et de la taille des étoiles
vec3 lensedSky(float turn, float foot, float kFoot, float kStar) {
    vec3 rd = vFw + vRt * vQ.x + vUp * vQ.y;
    float rl = length(rd);
    vec3 d = rd / rl;
    float cz = length(vFw) / rl;
    float pix = vPix * cz * sqrt(cz);
    vec3 er = normalize(vCam);
    float cosA = -dot(d, er);
    vec3 tv = d + cosA * er;
    float sinA = length(tv);
    if (sinA <= 1.0e-5) return vec3(0.0);
    float ph = PI - atan(sinA, cosA) + turn, cp = cos(ph), sp = sin(ph);
    vec3 et = tv / sinA;
    return skyColor(cp * er + sp * et, sinA * (sp * er - cp * et), foot * kFoot * pix, kStar * pix);
}
#endif
