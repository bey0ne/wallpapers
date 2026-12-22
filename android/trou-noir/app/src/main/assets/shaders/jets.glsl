// Jets : leur lumière le long d'un rayon. Inclus par jets.frag et, sans cibles flottantes, par scene.frag.
uniform float uJets;

float erfA(float x) { return sign(x) * sqrt(1.0 - exp(-1.2732 * x * x)); }

// Lumière d'un jet (gaussien autour de l'axe du disque) le long d'un segment du rayon, sans sa couleur (uJetCol).
float jetSegment(vec3 a, vec3 b) {
    vec3 ab = b - a;
    float L = max(length(ab), 1.0e-4);
    vec3 dir = ab / L;
    float sg2 = max(dir.x * dir.x + dir.z * dir.z, 1.0e-4);
    float sm = -(a.x * dir.x + a.z * dir.z) / sg2;
    vec3 pc = a + dir * clamp(sm, 0.0, L);
    float y = abs(pc.y);
    float env = smoothstep(1.0, 3.0, y) * exp(-y / 8.5) * (1.0 - smoothstep(22.0, 40.0, y));
    if (env < 1.0e-3) return 0.0;
    float wj = 0.26 + 0.05 * y;
    vec2 pm = a.xz + dir.xz * sm;
    float k = sqrt(sg2) / wj;
    float e = exp(-dot(pm, pm) / (wj * wj));
    if (e < 1.0e-3) return 0.0;
    float along = e * (0.8862 / k) * (erfA((L - sm) * k) - erfA(-sm * k));
    float ph = float(240u * uTick) * INV32;
    vec2 kuv = vec2(y * 0.045 - ph, 0.31 + 0.2 * sign(pc.y));
    float knots = mix(textureLod(uNoise, kuv, 2.0).r, textureLod(uNoise, kuv * vec2(3.1, 1.0) + 0.47, 1.0).g, 0.4);
    return uJets * 1.5 * along * env * (0.55 + 0.9 * knots);
}

// Le rayon peut-il passer dans un jet là où il s'approche de l'axe du disque jusqu'à la latitude de sinus A et du trou
// noir jusqu'à la distance 1 / uMax ? Un jet n'éclaire qu'à moins de 0,68 + 0,13 × sa hauteur de l'axe (plus loin, sa
// lumière tombe sous le millième). Un point du rayon à la distance r = 1 / u et à la latitude de sinus A est à la
// hauteur r A et à r √(1 - A²) de l'axe : il ne peut être dans un jet que si √(1 - A²) ≤ 0,68 u + 0,13 A. Le test garde
// 10 % de marge : la corde d'un segment passe un peu plus près du trou que ses bouts (2 % au plus, en Éco).
bool jetReach(float A, float uMax) { return sqrt(max(1.0 - A * A, 0.0)) <= 0.75 * uMax + 0.145 * A; }

// Le rayon (u, v), de paramètre d'impact b, est retracé sans le disque et sans son voisin, au pas du tracé principal
// pris depuis la caméra ; seuls les pas qui passent près de l'axe calculent leur lumière. x0 : angle où il traverse le
// disque pour la première fois (les suivantes tous les demi-tours). Renvoie la lumière reçue avant cette traversée,
// entre la première et la deuxième, entre la deuxième et la troisième, puis au-delà.
vec4 jetLight(vec3 er, vec3 et, float u, float v, float An, float phin, float b, float x0) {
    vec4 J = vec4(0.0);
    // Plus grande latitude et plus courte distance de tout le rayon : si même là aucun jet n'est à portée, rien à tracer.
    // Un rayon qui passe au large (b > 3) reste à plus de b / √3 du trou noir.
    if (!jetReach(An, b > 3.0 * uLens ? 1.7321 / b : 1.0)) return J;
    float K = 1.5 * uLens, pp = 0.0, h = PI / float(uSteps), hh = 0.5 * h, h6 = h / 6.0;
    vec3 pj = vCam;
    for (int i = 0; i < 128; i++) {
        float a1 = u * (K * u - 1.0);
        float u2 = u + hh * v, v2 = v + hh * a1;
        float a2 = u2 * (K * u2 - 1.0);
        float u3 = u + hh * v2, v3 = v + hh * a2;
        float a3 = u3 * (K * u3 - 1.0);
        float u4 = u + h * v3, v4 = v + h * a3;
        float a4 = u4 * (K * u4 - 1.0);
        float un = u + h6 * (v + 2.0 * (v2 + v3) + v4);
        float vn = v + h6 * (a1 + 2.0 * (a2 + a3) + a4);
        if (un >= 1.0) break;                         // englouti par l'horizon
        bool away = un <= 0.0;                        // le rayon repart à l'infini
        float pn = pp + (away ? h * u / (u - un) : h);
        vec3 dir = cos(pn) * er + sin(pn) * et, qn = away ? pj + dir * 80.0 : dir / un;
        // plus grand |A| du pas : à l'un de ses bouts, ou An si le rayon y passe au plus près de l'axe
        float A = An * (floor((pp - phin) / PI) != floor((pn - phin) / PI) ? 1.0 : max(abs(cos(pp - phin)), abs(cos(pn - phin))));
        if (jetReach(A, max(u, un))) {
            float s = jetSegment(pj, qn);
            if (pp < x0) J.x += s; else if (pp < x0 + PI) J.y += s; else if (pp < x0 + TAU) J.z += s; else J.w += s;
        }
        if (away || pn > MAX_SWEEP) break;
        pj = qn; pp = pn; u = un; v = vn;
    }
    return J;
}
