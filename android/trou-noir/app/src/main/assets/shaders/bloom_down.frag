// Réduction de moitié, 13 échantillons (Jimenez, « Next Generation Post Processing in Call of Duty: AW »).
// uKaris = 1 sur la première passe : moyenne pondérée qui évite le scintillement des points très lumineux.
uniform sampler2D uSrc;
uniform vec2 uTexel;     // 1 / taille de la source ; au premier niveau, un pixel de l'écran (la scène peut être plus petite)
uniform float uKaris;
in vec2 vUv;
out vec4 fragColor;

vec3 tap(float x, float y) { return decodeHDR(texture(uSrc, vUv + vec2(x, y) * uTexel).rgb); }
float kw(vec3 c) { return 1.0 / (1.0 + luma(c)); }

void main() {
    vec3 a = tap(-2.0, -2.0), b = tap(0.0, -2.0), c = tap(2.0, -2.0);
    vec3 d = tap(-2.0, 0.0), e = tap(0.0, 0.0), f = tap(2.0, 0.0);
    vec3 g = tap(-2.0, 2.0), h = tap(0.0, 2.0), i = tap(2.0, 2.0);
    vec3 j = tap(-1.0, -1.0), k = tap(1.0, -1.0), l = tap(-1.0, 1.0), m = tap(1.0, 1.0);
    vec3 col;
    if (uKaris > 0.5) {
        vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25;
        vec3 g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25;
        vec3 g4 = (j + k + l + m) * 0.25;
        float w0 = 0.125 * kw(g0), w1 = 0.125 * kw(g1), w2 = 0.125 * kw(g2), w3 = 0.125 * kw(g3), w4 = 0.5 * kw(g4);
        col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
    } else {
        col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
    }
    fragColor = vec4(encodeHDR(col), 1.0);
}
