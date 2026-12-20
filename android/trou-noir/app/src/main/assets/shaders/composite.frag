// Image finale : scène + halo, étalonnage, courbe filmique, vignettage, grain, tramage.
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uOutRes;       // taille de la sortie (px)
uniform vec2 uCenter;       // position du trou noir (-1..1)
uniform float uExposure, uGlow, uBloomNorm;
uniform float uHue, uSat, uContrast, uVignette, uGrain;
uniform float uFrame;
in vec2 vUv;
out vec4 fragColor;
#ifdef DEFERRED_SKY
// Ciel : la scène est calculée moins finement que l'écran (Éco, Normale…) ; une étoile y prendrait la taille
// d'un pixel de la scène, puis serait agrandie. Le ciel est donc refait ici, point par point de l'écran, dans
// la direction où part le rayon : celle du point (caméra de scene.vert, recalculée exactement), tournée dans
// son plan orbital de l'angle dû à la lentille, interpolé depuis la scène. Le ciel de la scène (gardé pour
// le halo) est retiré de son image : l'interpolation bilinéaire étant linéaire, la différence est exacte.
uniform sampler2D uLens, uSkyLow;
uniform vec2 uRes;          // taille de la scène (px)
in vec2 vQ;
flat in vec3 vCam, vFw, vRt, vUp;
flat in float vPix;
#include "sky.glsl"

// Interpolation bilinéaire faite ici, en 32 bits : le filtrage des textures se contente parfois de 16.
// Renvoie l'angle de la lentille et l'empreinte rapportée à la taille du pixel. Chaque point de la scène y pèse
// selon sa transmission T (quatrième canal), comme une couleur en alpha prémultiplié. Un rayon arrêté par le disque
// opaque, ou englouti, ne sort pas : sa lentille n'est qu'une valeur de repli (angle 0, empreinte 1e4, T = 0).
// Mêlée à celles de ses voisins, elle tournait le ciel dans une fausse direction, très flou : un liseré clair le
// long des bords opaques et de l'ombre, en tirets dès que la scène est plus petite que l'écran.
vec2 lensAt(vec2 uv) {
    vec2 tc = uv * uRes - 0.5;
    vec2 i0 = floor(tc), f = tc - i0;
    ivec2 mx = ivec2(uRes) - 1;
    ivec2 a = clamp(ivec2(i0), ivec2(0), mx), b = clamp(ivec2(i0) + 1, ivec2(0), mx);
    vec4 l00 = texelFetch(uLens, a, 0), l10 = texelFetch(uLens, ivec2(b.x, a.y), 0),
         l01 = texelFetch(uLens, ivec2(a.x, b.y), 0), l11 = texelFetch(uLens, b, 0);
    vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y)
           * vec4(l00.w, l10.w, l01.w, l11.w);
    vec3 t = (w.x * l00.xyz + w.y * l10.xyz + w.z * l01.xyz + w.w * l11.xyz) / max(w.x + w.y + w.z + w.w, 1.0e-20);
    return vec2(t.x + t.y, t.z);
}
#endif

// Courbe ACES ajustée par Stephen Hill (@self_shadow), reprise de BakingLab (MJP) :
// https://github.com/TheRealMJP/BakingLab/blob/master/BakingLab/ACES.hlsl
//
// MIT License
//
// Copyright (c) 2016 MJP
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
const mat3 ACES_IN = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
const mat3 ACES_OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
vec3 aces(vec3 c) {
    c = ACES_IN * c;
    vec3 a = c * (c + 0.0245786) - 0.000090537;
    vec3 b = c * (0.983729 * c + 0.4329510) + 0.238081;
    return clamp(ACES_OUT * (a / b), 0.0, 1.0);
}

vec3 hueRotate(vec3 c, float deg) {
    float a = radians(deg), cs = cos(a), sn = sin(a);
    vec3 k = vec3(0.57735);
    return c * cs + cross(k, c) * sn + k * dot(k, c) * (1.0 - cs);
}

vec3 toSRGB(vec3 c) {
    return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
    vec4 sc = texture(uScene, vUv);
    vec3 c = decodeHDR(sc.rgb);
#ifdef DEFERRED_SKY
    c = max(c - texture(uSkyLow, vUv).rgb, 0.0);
    if (sc.a > 1.0e-4) {
        vec2 lens = lensAt(vUv);
        vec3 rd = vFw + vRt * vQ.x + vUp * vQ.y;
        float rl = length(rd);
        vec3 d = rd / rl;
        float cz = length(vFw) / rl;
        float pix = vPix * cz * sqrt(cz) * min(uRes.x, uRes.y) / min(uOutRes.x, uOutRes.y);
        vec3 er = normalize(vCam);
        float cosA = -dot(d, er);
        vec3 tv = d + cosA * er;
        float sinA = length(tv);
        if (sinA > 1.0e-5) {
            float ph = PI - atan(sinA, cosA) + lens.x;
            vec3 dir = cos(ph) * er + sin(ph) * (tv / sinA);
            c += sc.a * skyColor(dir, lens.y * pix, pix);
        }
    }
#endif
    vec3 b = decodeHDR(texture(uBloom, vUv).rgb);
    c += b * (uGlow * uBloomNorm * 2.6);
    c *= uExposure;

    if (abs(uHue) > 0.01) c = max(hueRotate(c, uHue), 0.0);
    float l = luma(c);
    c = max(mix(vec3(l), c, uSat), 0.0);

    c = aces(c);
    c = mix(c, c * c * (3.0 - 2.0 * c), uContrast);

    vec2 asp = uOutRes / min(uOutRes.x, uOutRes.y);
    vec2 v = (vUv * 2.0 - 1.0 - uCenter * 0.35) * asp;
    float vig = 1.0 - uVignette * smoothstep(0.55, 1.9, length(v));
    c *= vig;

    c = toSRGB(c);
    // Tramage contre les paliers (1/255) : bruit « interleaved gradient », régulier mais invisible à cette force.
    // Grain : un vrai hasard (pcg3d), renouvelé à chaque image. Porté à la force du grain, le motif régulier du
    // tramage se voyait comme un damier fin.
    vec2 px = gl_FragCoord.xy + vec2(uFrame * 5.588238, uFrame * 3.1415927);
    float n1 = ign(px), n2 = ign(px + vec2(41.0, 17.0));
    vec3 gr = hash3(uvec3(uvec2(gl_FragCoord.xy), uint(uFrame)));
    c += (n1 + n2 - 1.0) * (1.0 / 255.0) + (gr.x + gr.y - 1.0) * (uGrain * 0.045 * (1.0 - 0.6 * l / (l + 0.4)));
    fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
