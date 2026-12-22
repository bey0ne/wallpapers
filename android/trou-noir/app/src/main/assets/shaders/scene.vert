// Caméra : calculée une seule fois par image (3 sommets) et transmise à plat au fragment shader.
// Repère du trou noir : rayon de Schwarzschild = 1, disque dans le plan XZ, axe de rotation = +Y.
uniform vec2 uRes;        // taille de la cible de rendu (px)
uniform vec2 uCenter;     // position du trou noir à l'écran, -1..1 (fraction du demi-écran)
uniform float uTilt;      // inclinaison de la caméra au-dessus du disque (degrés)
uniform float uRoll;      // rotation de l'image (degrés)
uniform float uSize;      // taille apparente (1 = ombre de rayon 0,18 demi-largeur)
uniform float uAzimuth;   // position de la caméra autour de l'axe (degrés, dérive incluse)
uniform float uInner, uOuter;     // rayons interne et externe du disque
uniform vec2 uParallax;   // -1..1 : gyroscope + défilement des écrans d'accueil
uniform float uSkyYaw, uSkyPitch, uSkyRoll;   // orientation du ciel (degrés)

out vec2 vQ;
out vec2 vUv;             // 0..1 sur la cible (utilisé par la passe finale)
flat out vec3 vCam, vFw, vRt, vUp, vSky0, vSky1, vSky2;
flat out float vPix;
flat out vec3 vPal;       // palette du disque : température du gaz le plus froid, échelle, inverse de la température du bout

const float F0 = 2.2;     // focale (demi-largeur = 1) : ~49° de champ horizontal

mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }

void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
    vUv = p;

    float m = min(uRes.x, uRes.y);
    vec2 halfScreen = uRes / m;
    vec2 s = (p * 2.0 - 1.0) * halfScreen;

    // La taille se règle en approchant la caméra ; au plus près (bord du disque), on zoome.
    float size = clamp(uSize, 0.05, 4.0);
    float dFit = F0 * 14.43 / size;
    float dMin = max(uOuter, 4.0) * 1.35 + 3.0;
    float D = max(dFit, dMin);
    float F = F0 * D / dFit;

    float tilt = clamp(radians(uTilt) + uParallax.y * 0.06, -1.553, 1.553);
    float az = radians(uAzimuth) + uParallax.x * 0.09;
    float ci = cos(tilt), si = sin(tilt), ca = cos(az), sa = sin(az);
    vec3 c = vec3(sa * ci, si, -ca * ci);
    vec3 fw = -c;
    vec3 rt = vec3(ca, 0.0, sa);
    vec3 up = cross(fw, rt);
    vCam = c * D;
    vFw = fw * F;
    vRt = rt;
    vUp = up;

    vec2 q = s - uCenter * halfScreen + uParallax * vec2(0.035, -0.035);
    float ro = radians(uRoll);
    float cr = cos(ro), sr = sin(ro);
    vQ = vec2(cr * q.x + sr * q.y, -sr * q.x + cr * q.y);
    vPix = 2.0 / (m * F);

    // La palette du disque va du gaz le plus froid (t0) au plus chaud (1, voir tgas). Le plus froid est au bord externe s'il
    // dépasse 2,5 uInner. Dans un anneau plus étroit, il est au bord interne, où la température part de zéro (on saute un
    // liseré, 4 % de la largeur). Avec le seul bord externe, l'échelle 1 / (1 - t0) explosait quand ce bord tombait près du
    // gaz le plus chaud (1,36 uInner) : l'anneau devenait une boule blanche du côté qui vient vers nous, et noir de l'autre.
    // Calculée ici, et non à chaque quart de cellule, elle ne coûte presque rien (mesuré sur un Adreno : 1 % au lieu de 5).
    float w = uOuter / uInner, t0 = min(tgas(w), tgas(mix(1.0, w, 0.04)));
    vPal = vec3(t0, 1.0 / (1.0 - t0), 1.0 / (1.6 - 0.6 * t0));

    mat3 sky = rotY(radians(uSkyYaw)) * rotX(radians(uSkyPitch)) * rotZ(radians(uSkyRoll));
    vSky0 = sky[0];
    vSky1 = sky[1];
    vSky2 = sky[2];
}
