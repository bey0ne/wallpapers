// Trou noir de Schwarzschild (rayon de l'horizon = 1) vu à travers sa propre gravité.
//
// Chaque pixel suit un rayon de lumière dans son plan orbital avec l'équation de Binet
//   u'' = -u + 1,5 u²   (u = 1/r, dérivée par rapport à l'angle balayé)
// intégrée par Runge-Kutta d'ordre 4. Les traversées du disque sont connues analytiquement en angle :
// le pas d'intégration tombe exactement dessus. Un champ de Jacobi (rayon voisin) est intégré en même
// temps : il donne la taille du pixel sur le disque et sur le ciel, donc un filtrage sans scintillement.

uniform sampler2D uNoise;    // bruit répétable : R amas doux, G filaments, B grain fin
uniform sampler2D uSky;      // Voie lactée, projection équirectangulaire
uniform highp uint uTick;    // phase de la boucle d'animation : 0 … 2^32 sur une heure
uniform float uSkyW;         // largeur de la texture du ciel (px)

uniform float uInner, uOuter, uSpeed, uDoppler, uTurb, uThick, uDust, uDisk, uSparks, uHeat;
uniform float uLens, uRing, uJets;
uniform float uStars, uMilky, uNebula;
uniform vec3 uC1, uC2, uC3, uNeb1, uNeb2, uJetCol, uBg;
uniform int uSteps;          // pas d'intégration par demi-tour
uniform int uOctaves;        // finesse du bruit du disque
uniform int uSheets;         // 1 : nappe seule, 3 : nappe + deux voiles

in vec2 vQ;
flat in vec3 vCam, vFw, vRt, vUp, vSky0, vSky1, vSky2;
flat in float vPix;
out vec4 fragColor;

const float HALF_PI = 1.57079632679;
const float MAX_SWEEP = 10.9956;          // 3,5 π : image directe, image secondaire et anneau de photons
const float BIG = 1.0e9;
const float INV32 = 1.0 / 4294967296.0;
const float SLANT_MAX = 14.0;
const float ROWS0 = 5.0;                  // anneaux par doublement du rayon, première octave
const float REPS0 = 2.0;                  // répétitions du bruit autour du disque, première octave
const float TURNS1 = 1336.0;              // tours par boucle au rayon 1 (une orbite en 14 s au rayon 3)

// ---------------------------------------------------------------------------------------------------
// Disque : anneaux concentriques tournant chacun à sa vitesse képlérienne (nombre entier de tours par
// boucle). La rotation différentielle ne s'enroule donc jamais et l'animation boucle sans à-coup.
// ---------------------------------------------------------------------------------------------------
vec3 ringRow(float i, float rows, float th01, float reps, float lod, uint seed, float turnsScale, float sgn) {
    vec3 h = hash3(uvec3(uint(int(i) + 8192), seed, 81u));
    uint turns = uint(turnsScale * exp2(-1.5 * (i + 0.5) / rows) + 0.5);
    float ph = float(turns * uTick) * INV32;
    vec2 uv = vec2((th01 + sgn * ph) * reps + h.x, (floor(h.y * 256.0) + 0.5) / 256.0);
    return textureLod(uNoise, uv, lod).rgb;
}

vec3 ringNoise(float lr, float th01, float rows, float reps, float lod, uint seed, float turnsScale, float sgn) {
    float y = lr * rows;
    float iy = floor(y);
    float f = y - iy;
    f = f * f * (3.0 - 2.0 * f);
    return mix(ringRow(iy, rows, th01, reps, lod, seed, turnsScale, sgn),
               ringRow(iy + 1.0, rows, th01, reps, lod, seed, turnsScale, sgn), f);
}

// Température relative du gaz (profil de Novikov-Thorne) : nulle au bord interne, 1 juste après.
float tprof(float r) {
    float x = max(r / uInner, 1.0);
    return pow((1.0 - inversesqrt(x)) / (x * x * x), 0.25) * 2.049;
}

vec3 ramp(float q) {
    vec3 c = mix(uC3, uC2, smoothstep(0.0, 0.55, q));
    c = mix(c, uC1, smoothstep(0.45, 1.0, q));
    float m = max(c.r, max(c.g, c.b));
    return mix(c, vec3(m), uHeat * smoothstep(0.9, 1.6, q));
}

// Traversée d'une nappe : renvoie l'émission (prémultipliée) et l'opacité.
//   kind : 0 nappe équatoriale, ±1 voiles ; order : 0 image directe, 1 secondaire, 2+ anneau de photons
vec4 shadeSheet(float r, float th01, float fr, float fth, float slant, float g, float kind, float order,
                float turnsScale, float sgn) {
    float hz = abs(kind);
    float hw = 0.5 * max(fr, 1.0e-5);
    float lo = max(r - hw, uInner), hi = min(r + hw, uOuter);
    float cov = clamp((hi - lo) / (2.0 * hw), 0.0, 1.0);
    if (cov <= 0.0) return vec4(0.0);
    float w = hi - lo;
    float rs = lo + 0.5 * w;
    float lr = log2(rs);

    // --- grandes structures : bras spiraux en rotation rigide (lente)
    uint turnsP = uint(turnsScale * 0.012 + 0.5);
    float php = float(turnsP * uTick) * INV32;
    float lodBig = log2(max(max(fth / TAU * 2.0, fr / (rs * 0.6931) * 0.9) * 256.0, 1.0e-3));
    vec2 suv = vec2((th01 + sgn * php) * 2.0 - sgn * lr * 0.62 + kind * 0.173, lr * 0.9 + 0.37 + kind * 0.291);
    vec3 big = textureLod(uNoise, suv, lodBig).rgb;
    vec3 big2 = textureLod(uNoise, suv * vec2(2.0, 2.3) + vec2(0.41, 0.13), lodBig + 1.2).rgb;

    // --- anneaux en rotation différentielle : de plus en plus fins et étirés le long des orbites
    float soft = 0.0, ridge = 0.0, fine = 0.5, wsum = 0.0;
    float amp = 1.0, rows = ROWS0, reps = REPS0;
    float lod0 = log2(max(fth / TAU * 256.0, 1.0e-3));
    int oct = hz > 0.5 ? 2 : uOctaves;
    uint seed = hz > 0.5 ? (kind > 0.0 ? 1000u : 2000u) : 0u;
    for (int j = 0; j < oct; j++) {
        float fade = clamp(rs * 0.6931 / (rows * 2.0 * hw) * 0.5 - 0.25, 0.0, 1.0);
        vec3 n = mix(vec3(0.5), ringNoise(lr, th01, rows, reps, max(lod0 + log2(reps), 0.0) + 2.4, seed + uint(j) * 131u, turnsScale, sgn), fade);
        soft += amp * n.r;
        ridge += amp * n.g;
        fine = n.b;
        wsum += amp;
        amp *= 0.78;
        rows *= 2.0;
        reps = floor(reps * 1.5 + 0.5);
    }
    soft /= wsum;
    ridge /= wsum;

    // --- matière
    float clump = smoothstep(0.36, 0.66, mix(soft, big.r, 0.30));
    float fil = smoothstep(0.42, 0.68, ridge);
    float lane = smoothstep(0.50, 0.80, mix(big2.g, big.g, 0.45));
    float edge = smoothstep(uOuter, uOuter * 0.62, rs + (big.r - 0.5) * uOuter * 0.34 * uTurb);
    float density = mix(1.0, (0.30 + 1.3 * clump) * (0.55 + 0.9 * fil), uTurb);

    // --- lumière : la température règle la couleur et l'éclat ; le décalage Doppler la déplace
    float ge = pow(g, uDoppler);
    float tOut = tprof(uOuter);
    float kT = 1.0 / (1.0 - tOut);
    float q0 = (tprof(lo + w * 0.1667) * ge - tOut) * kT;
    float q1 = (tprof(rs) * ge - tOut) * kT;
    float q2 = (tprof(lo + w * 0.8333) * ge - tOut) * kT;
    float i0 = exp2(4.3 * (q0 - 1.0)) / 3.0, i1 = exp2(4.3 * (q1 - 1.0)) / 3.0, i2 = exp2(4.3 * (q2 - 1.0)) / 3.0;
    float inten = i0 + i1 + i2;
    float qm = (q0 * i0 + q1 * i1 + q2 * i2) / inten;
    float glowTex = mix(1.0, (0.10 + 1.9 * fil * fil) * (0.40 + 1.0 * clump), uTurb);
    vec3 S = ramp(qm + uTurb * 0.30 * (fil - 0.45)) * (inten * glowTex * uDisk * 4.0);

    float sigma, dustTau;
    if (hz > 0.5) {
        sigma = 0.16 * density * edge;
        dustTau = uDust * 2.6 * lane * edge * smoothstep(0.05, 0.45, soft);
        S *= 0.5;
    } else {
        sigma = 1.3 * density * edge;
        dustTau = 0.0;
        S *= 1.0 - 0.8 * uDust * lane;
    }
    float alpha = 1.0 - exp(-sigma * slant);
    float dustA = 1.0 - exp(-dustTau * min(slant, 4.0));
    vec3 emit = S * alpha;

    // --- étincelles : débris brillants entraînés par le disque
    if (uSparks > 0.0 && hz < 0.5) {
        float sp = smoothstep(0.80, 0.97, fine);
        emit += ramp(qm + 0.3) * (sp * sp * 14.0 * uSparks * edge * (0.25 + inten));
    }
    return vec4(emit * cov, cov * (1.0 - (1.0 - alpha) * (1.0 - dustA)));
}

// ---------------------------------------------------------------------------------------------------
// Ciel
// ---------------------------------------------------------------------------------------------------
vec3 starTint(float h) {
    return mix(mix(vec3(0.60, 0.74, 1.0), vec3(1.0), smoothstep(0.0, 0.5, h)), vec3(1.0, 0.76, 0.50), smoothstep(0.6, 1.0, h));
}

vec3 starField(vec3 dir, float fp, float pix) {
    vec3 acc = vec3(0.0);
    float sc = 24.0;
    float gain = 26.0;
    for (int L = 0; L < 3; L++) {
        vec3 ip = floor(dir * sc);
        uvec3 key = uvec3(ivec3(ip) + 1024);
        key.x += uint(L) * 7919u;
        vec3 h = hash3(key);
        vec3 h2 = hash3(key + uvec3(977u, 131u, 3571u));
        float m = max(h2.y - 0.72, 0.0) * 3.5714;          // une cellule sur quatre porte une étoile
        if (m > 0.0) {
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

float erfA(float x) { return sign(x) * sqrt(1.0 - exp(-1.2732 * x * x)); }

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
    float lam = uThick * 0.085;
    float slat = sin(lam), clat = cos(lam);

    float sgn = uSpeed < 0.0 ? -1.0 : 1.0;
    float turnsScale = abs(uSpeed) * TURNS1;
    float lz = -bImp * (er.z * et.x - er.x * et.z);   // moment cinétique du photon autour de l'axe du disque

    // --- prochaines traversées : plan équatorial (e0), voiles (ec : haut entrée/sortie, bas entrée/sortie)
    float e0 = BIG;
    vec4 ec = vec4(BIG);
    if (cosA > 0.0 && An > 1.0e-6 && bImp < uOuter * 1.08 + 1.5) {
        e0 = mod(phin + HALF_PI, PI);
        if (e0 < 1.0e-3) e0 += PI;
        if (uSheets > 1 && An > slat && slat > 1.0e-4) {
            float dl = acos(slat / An);
            ec = mod(vec4(phin - dl, phin + dl, phin + PI - dl, phin + PI + dl), TAU);
            ec += TAU * vec4(lessThan(ec, vec4(1.0e-3)));
        }
    }
    float uMinDisk = 1.0 / (uOuter * 1.02 + 0.5);
    float uMaxDisk = 1.0 / max(uInner * 0.98 - 0.5, 1.0);

    vec3 C = vec3(0.0);
    float T = 1.0;
    float phi = 0.0, order = 0.0;
    bool escaped = false;
    float phiEsc = 0.0, fpSky = pix;
    float hmax = PI / float(uSteps);
    vec3 pj = vCam;

    for (int i = 0; i < 80; i++) {
        float tgt = phi + hmax;
        int ev = 0;
        if (e0 < tgt) { tgt = e0; ev = 1; }
        float mc = min(min(ec.x, ec.y), min(ec.z, ec.w));
        if (mc < tgt) { tgt = mc; ev = (mc == ec.x || mc == ec.y) ? 2 : 3; }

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

        if (un <= 0.0) {                              // le rayon repart à l'infini
            float t = u / (u - un);
            phiEsc = phi + h * t;
            if (uJets > 0.0) C += T * jetSegment(pj, pj + (cos(phiEsc) * er + sin(phiEsc) * et) * 80.0);
            float ve = min(mix(v, vn, t), -1.0e-6);
            fpSky = max(abs(mix(ju, jn, t) / ve), abs(sin(phiEsc)) * dpsi);
            escaped = true;
            break;
        }
        if (un >= 1.0) break;                         // englouti par l'horizon
        phi = tgt; u = un; v = vn; ju = jn; jv = wn;
        if (uJets > 0.0) {
            vec3 pn = (cos(phi) * er + sin(phi) * et) / u;
            C += T * jetSegment(pj, pn);
            pj = pn;
        }

        if (ev != 0) {
            if (ev == 1) e0 += PI; else ec += TAU * vec4(equal(ec, vec4(mc)));
            if (u > uMinDisk && u < uMaxDisk && order < 1.5) {
                float r = 1.0 / u;
                float cs = cos(phi), sn = sin(phi);
                vec3 ph = cs * er + sn * et;
                float vr = v / u;
                float sl = sqrt(1.0 + vr * vr);
                float kind = 0.0;
                if (ev == 1) {
                    sl /= max(An, 1.0e-4);
                } else {
                    sl *= clat * inversesqrt(max(An * An - slat * slat, 1.0e-6));
                    kind = ev == 2 ? 1.0 : -1.0;
                }
                float g = sqrt(max(1.0 - 1.5 / r, 0.06)) / max(1.0 - sgn * 0.70711 * pow(r, -1.5) * lz, 0.25);
                vec4 s = shadeSheet(r, atan(ph.z, ph.x) / TAU, abs(ju) * r * r, abs(sn) * dpsi,
                                    min(sl, SLANT_MAX), g, kind, order, turnsScale, sgn);
                C += T * s.rgb;
                T *= 1.0 - s.a;
            }
            if (ev == 1) order += 1.0;
            if (T < 0.004) break;
        }
        if (phi > MAX_SWEEP) break;
    }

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

    if (escaped) {
        vec3 dinf = cos(phiEsc) * er + sin(phiEsc) * et;
        C += T * skyColor(dinf, fpSky, pix);
    }
    fragColor = vec4(encodeHDR(C), 1.0);
}
