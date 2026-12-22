// Carte du relief du gaz (voir disk.glsl), refaite à chaque image : azimut en x (un tour), log2 du rayon en y.
// Le relief ne dépend que de ces deux coordonnées et de l'heure. Calculé dans la scène, il l'était en cinq points de
// chaque cellule de chaque rayon (deux hachages et deux lectures du bruit à chaque fois) ; ici, une fois par texel.
// Les quatre canaux : s d'après le bruit lu aux niveaux de flou 0 à 3, entre lesquels la scène choisit selon l'empreinte.
#include "disk.glsl"
uniform sampler2D uNoise;
in vec2 vUv;
out vec4 fragColor;

vec4 blurs(vec2 uv) {
    return vec4(textureLod(uNoise, uv, 0.0).r, textureLod(uNoise, uv, 1.0).r, textureLod(uNoise, uv, 2.0).r, textureLod(uNoise, uv, 3.0).r);
}

void main() {
    float y = mix(mapLo(), mapHi(), vUv.y) * ROWS0, i = floor(y), f = y - i;
    vec4 row = uRow[int(i) + ROW0];
    vec4 n = mix(blurs(vec2(vUv.x * REPS0, 0.0) + row.xy), blurs(vec2(vUv.x * REPS0, 0.0) + row.zw), f * f * (3.0 - 2.0 * f));
    vec4 s = exp(RLF * uTurb * clamp((n - NMEAN.r) * 4.93, -RCL, RCL));
    fragColor = (s - RMAP.x) / RMAP.y;
}
