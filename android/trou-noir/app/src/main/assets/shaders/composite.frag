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
    vec3 c = decodeHDR(texture(uScene, vUv).rgb);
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
    vec2 px = gl_FragCoord.xy + vec2(uFrame * 5.588238, uFrame * 3.1415927);
    float n1 = ign(px), n2 = ign(px + vec2(41.0, 17.0));
    c += (n1 + n2 - 1.0) * (1.0 / 255.0 + uGrain * 0.045 * (1.0 - 0.6 * l / (l + 0.4)));
    fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
