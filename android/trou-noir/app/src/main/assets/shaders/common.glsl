// Outils communs à toutes les passes.
const float PI = 3.14159265359;
const float TAU = 6.28318530718;

// Hachages entiers : le même résultat sur toutes les puces graphiques (pas de sin(), pas de flottants fragiles).
uvec3 pcg3d(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
}
vec3 hash3(uvec3 v) { return vec3(pcg3d(v) >> 8u) * (1.0 / 16777216.0); }

// Bruit « interleaved gradient » (Jimenez) : tramage sans texture.
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// Température relative du gaz du disque à x fois son rayon interne (profil de Novikov-Thorne) : nulle au bord interne,
// 1 au plus chaud (x = 1,36).
float tgas(float x) {
    float y = inversesqrt(max(x, 1.0));
    return sqrt(sqrt(1.0 - y) * y * y * y) * 2.049;
}

// Les cibles de rendu sont en demi-flottants quand la puce le permet (HDR_FLOAT) ; sinon en 10 bits avec une
// compression en racine cubique (plage 0..16) qui garde de la finesse dans les tons sombres.
#ifdef HDR_FLOAT
vec3 encodeHDR(vec3 c) { return min(c, vec3(60000.0)); }
vec3 decodeHDR(vec3 c) { return c; }
#else
const float HDR_RANGE = 16.0;
vec3 encodeHDR(vec3 c) { return pow(clamp(c * (1.0 / HDR_RANGE), 0.0, 1.0), vec3(1.0 / 3.0)); }
vec3 decodeHDR(vec3 c) { return c * c * c * HDR_RANGE; }
#endif
