// Ciel : fond, Voie lactée, nébuleuses et étoiles. Inclus par composite.frag (ciel affiché, à la finesse de l'écran), par
// glow.frag (ciel qui nourrit le halo, à la finesse de la scène) et, sans cibles flottantes, par scene.frag.
uniform sampler2D uNoise;    // bruit répétable : R amas doux, G filaments, B grain fin
uniform sampler2D uSky;      // Voie lactée, projection équirectangulaire
uniform float uSkyW;         // largeur de la texture du ciel (px)
uniform float uStars, uMilky, uNebula;
uniform vec3 uNeb1, uNeb2, uBg;
flat in vec3 vSky0, vSky1, vSky2;   // orientation du ciel

vec3 starTint(float h) {
    return mix(mix(vec3(0.60, 0.74, 1.0), vec3(1.0), smoothstep(0.0, 0.5, h)), vec3(1.0, 0.76, 0.50), smoothstep(0.6, 1.0, h));
}

// Champ d'étoiles : trois couches de cellules, une étoile au plus par cellule. Une étoile n'est jamais plus
// fine que l'empreinte fp du point sur le ciel (sinon elle scintillerait) ; élargie, elle garde son énergie.
vec3 starField(vec3 dir, float fp, float pix) {
    vec3 acc = vec3(0.0);
    float sc = 24.0;
    float gain = 26.0;
    for (int L = 0; L < 3; L++) {
        vec3 ip = floor(dir * sc);
        uvec3 key = uvec3(ivec3(ip) + 1024);
        key.x += uint(L) * 7919u;
        vec3 h2 = hash3(key + uvec3(977u, 131u, 3571u));
        float m = max(h2.y - 0.72, 0.0) * 3.5714;          // une cellule sur quatre porte une étoile
        if (m > 0.0) {
            vec3 h = hash3(key);
            vec3 dv = dir - normalize(ip + 0.22 + 0.56 * h);
            float s0 = pix * (0.70 + 0.55 * h2.x);
            float s = max(s0, fp * 0.9);
            float a = gain * m * m * m * (0.04 + m * m * m) * (s0 * s0) / (s * s);
            acc += starTint(h2.z) * (a * exp(-dot(dv, dv) / (s * s)));
        }
        sc *= 2.2;
        gain *= 0.22;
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

// Ciel dans la direction dir : fond, Voie lactée, nébuleuses, étoiles. fp : empreinte du point sur le ciel ;
// pix : taille d'un point de l'écran (angle), qui fixe celle des étoiles.
vec3 skyColor(vec3 dir, float fp, float pix) {
    vec3 sd = vSky0 * dir.x + vSky1 * dir.y + vSky2 * dir.z;
    vec3 col = uBg;
    if (uMilky > 0.0) {
        vec2 uv = vec2(0.5 + atan(sd.x, sd.z) / TAU, acos(clamp(sd.y, -1.0, 1.0)) / PI);
        float lod = log2(max(fp * uSkyW / TAU, 1.0));
        vec3 mw = textureLod(uSky, uv, lod).rgb;
        mw = max(mw - 0.0035, 0.0);
        col += mw * (1.0 + 1.5 * mw) * (uMilky * 1.7);
    }
    if (uNebula > 0.0) col += nebula(sd, fp) * uNebula;
    if (uStars > 0.0) col += starField(dir, fp, pix) * uStars;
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
    float ph = PI - atan(sinA, cosA) + turn;
    return skyColor(cos(ph) * er + sin(ph) * (tv / sinA), foot * kFoot * pix, kStar * pix);
}
#endif
