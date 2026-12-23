// Lumière qui nourrit le halo : la scène, plus le ciel tel qu'elle le voit, à sa finesse. Le ciel affiché, lui, est dessiné
// par composite.frag, à la finesse de l'écran.
// Une passe à part, et non la fin de scene.frag : une puce graphique garde ses instructions dans une petite mémoire
// rapide, et un programme qui n'y tient pas les relit sans cesse. Mesuré sur un Adreno 840 : avec le code du ciel, la
// scène à quatre ou cinq octaves d'anneaux n'y tenait plus (28 % de temps en plus rien qu'en ajoutant du code jamais
// exécuté à la version à trois octaves) ; sans lui, elle prend 27 à 30 % de temps en moins, cette passe comprise.
uniform sampler2D uScene, uLens;
uniform vec2 uRes, uOutRes;                // tailles de la scène et de la sortie (px)
#define SKY_HALO                           // sans les étoiles lointaines : trop faibles pour avoir un halo visible
#include "sky.glsl"
out vec4 fragColor;

void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    vec4 c = texelFetch(uScene, p, 0);     // alpha : transmission jusqu'au ciel
    if (c.a > 0.0) {
        vec4 lens = texelFetch(uLens, p, 0);
        // Étoiles à la taille d'un point de l'écran ; plus petites qu'un pixel de la scène, elles sont élargies à
        // celui-ci, à énergie égale.
        c.rgb += c.a * lensedSky(lens.x + lens.y, lens.z, 1.0, min(uRes.x, uRes.y) / min(uOutRes.x, uOutRes.y));
    }
    fragColor = vec4(encodeHDR(c.rgb), 1.0);
}
