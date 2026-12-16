// Remontée : filtre « tente » 3x3 sur le niveau inférieur, ajouté au niveau courant.
uniform sampler2D uLow;    // niveau plus petit (déjà cumulé)
uniform sampler2D uHigh;   // niveau courant de la chaîne descendante
uniform vec2 uTexel;       // 1 / taille de uLow
uniform float uSpread;     // poids des niveaux larges (taille du halo)
in vec2 vUv;
out vec4 fragColor;

vec3 tap(float x, float y) { return decodeHDR(texture(uLow, vUv + vec2(x, y) * uTexel).rgb); }

void main() {
    vec3 low = tap(0.0, 0.0) * 0.25
        + (tap(-1.0, 0.0) + tap(1.0, 0.0) + tap(0.0, -1.0) + tap(0.0, 1.0)) * 0.125
        + (tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0)) * 0.0625;
    vec3 high = decodeHDR(texture(uHigh, vUv).rgb);
    fragColor = vec4(encodeHDR(high + low * uSpread), 1.0);
}
