// Lumière des jets, à part de la scène : leur code l'aurait rendue trop grosse pour la mémoire d'instructions de la puce
// (mesuré sur un Adreno 840 : toute la scène un tiers plus lente). La lumière d'un jet ne dépend du disque que par ce
// qu'il cache : on écrit celle qui arrive avant sa première traversée, puis entre deux traversées (voir jetLight), et
// scene.frag la fait passer à travers le disque.
uniform highp uint uTick;    // phase de la boucle d'animation : 0 … 2^32 sur une heure
#include "disk.glsl"
uniform float uThick, uLens;
uniform int uSteps;          // pas d'intégration par demi-tour
uniform sampler2D uNoise;    // bruit répétable : R amas doux, G filaments, B grain fin
in vec2 vQ;
flat in vec3 vCam, vFw, vRt, vUp;
out vec4 fragColor;
#include "jets.glsl"

void main() {
    // Le rayon et sa première traversée du disque : les mêmes calculs que setupRay et firstCross dans scene.frag.
    vec3 rd = vFw + vRt * vQ.x + vUp * vQ.y, d = rd / length(rd);
    float r0 = length(vCam);
    vec3 er = vCam / r0;
    float cosA = -dot(d, er);
    vec3 tv = d + cosA * er;
    float sinA = max(length(tv), 1.0e-5);
    vec3 et = tv / sinA;
    float u = 1.0 / r0, v = u * sqrt(1.0 - u) * cosA / sinA;
    float b = inversesqrt(max(v * v + u * u * (1.0 - uLens * u), 1.0e-12));
    float An = sqrt(er.y * er.y + et.y * et.y), phin = An > 1.0e-6 ? atan(et.y, er.y) : 0.0;
    float Sk = KS * max(sin(uThick * 0.0425), 0.002) * exp(RLF * uTurb * RCL);
    float del = An > Sk ? asin(Sk / An) : HALF_PI, pc = mod(phin + HALF_PI, PI), x0 = BIG;
    if (cosA > 0.0 && b < uOuter * 1.08 + 1.5) x0 = pc - PI + del > 0.0 ? pc - PI : pc;
    fragColor = min(jetLight(er, et, u, v, An, phin, b, x0), vec4(60000.0));
}
