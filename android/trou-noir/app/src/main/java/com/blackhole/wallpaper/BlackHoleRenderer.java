package com.blackhole.wallpaper;

import android.app.ActivityManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapRegionDecoder;
import android.graphics.Matrix;
import android.graphics.Rect;
import android.opengl.GLES30;
import android.opengl.GLSurfaceView;
import android.opengl.GLUtils;
import android.os.Build;
import android.os.PowerManager;
import android.util.Log;

import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;
import java.util.HashMap;
import java.util.concurrent.locks.Lock;
import java.util.concurrent.locks.ReentrantReadWriteLock;

import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;

/**
 * Dessine le trou noir : carte du relief du disque, scène HDR à résolution réduite, halo (chaîne de réductions puis de
 * remontées), puis image finale étalonnée, ciel compris. Le même enchaînement que tools/harness/index.html, avec les mêmes shaders.
 */
final class BlackHoleRenderer implements GLSurfaceView.Renderer {
    private static final String TAG = "TrouNoir";
    private static final double LOOP_SECONDS = 3600.0;
    /** Par niveau de qualité : échelle de rendu, pas d'intégration, octaves de bruit, cellules par traversée du disque. */
    private static final float[][] QUALITY = {{0.50f, 8, 3, 1}, {0.62f, 10, 3, 3}, {0.75f, 12, 4, 3}, {1.00f, 14, 5, 3}};
    /**
     * Qualité automatique : de moins que l'Éco à la Haute, pas au-delà, pour ménager batterie et température. Un niveau de
     * plus (0,87, cinq octaves) tient sur un Adreno 840 depuis que la scène est deux fois plus légère, mais il y dépensait
     * en finesse l'essentiel de ce qu'elle a gagné.
     */
    private static final float[] AUTO_SCALE = {0.42f, 0.50f, 0.62f, 0.75f};
    /** Qualité automatique : part de la puissance maximale de la puce graphique laissée au fond d'écran. */
    private static final float GPU_SHARE = 0.30f;
    /**
     * Les moteurs de rendu de l'app (l'aperçu, le fond d'écran de chaque écran) se partagent la puce. Pendant que l'un la mesure
     * (verrou d'écriture), les autres attendent sans rien dessiner (verrou de lecture à chaque image), puis lisent son résultat.
     * Relancés ensemble après une mise à jour, l'app et le fond d'écran la mesuraient en même temps et se ralentissaient. Relevé
     * sur un Adreno 840 : 8,8 ms au niveau 1, puis 5,1 au niveau 2, pourtant plus fin, une fois l'autre mesure finie.
     */
    private static final ReentrantReadWriteLock CHIP = new ReentrantReadWriteLock();

    private static final class Program {
        int id;
        String[] names;
        int[] types, locs;
    }

    private static final class Target {
        int tex, tex2, fbo, w, h;      // tex2 : seconde sortie de la scène, la lentille (ciel de glow.frag et composite.frag)
    }

    /** Reçoit une vignette (appelé depuis le fil de rendu). */
    interface CaptureCallback {
        void onCapture(Bitmap thumbnail);
    }

    private static final class Capture {
        HashMap<String, float[]> uniforms;
        CaptureCallback callback;
    }

    private final Context ctx;
    private volatile HashMap<String, float[]> params = new HashMap<>();
    /** 0 automatique, 1 éco … 4 ultra. */
    volatile int quality;
    volatile int fps = 20;
    volatile boolean lowPower;
    /** Parallaxe visée, -1..1 (capteurs et défilement des écrans d'accueil). */
    volatile float tiltX, tiltY;
    /** Message si la puce graphique refuse quelque chose (affiché par l'app). */
    volatile String error;
    /** Zone de l'écran où dessiner : gauche, haut, largeur, hauteur, en fractions (aperçu réduit de l'app). */
    volatile float[] view = {0f, 0f, 1f, 1f};
    /** Part de l'écran qui fixe la finesse du rendu (1 = plein écran). */
    volatile float resFrac = 1f;
    /** Mesures affichées dans les options. */
    /** Essai : rendu 10 bits même si la puce sait faire mieux. */
    volatile boolean forceFallback;
    /** Essai : photo du ciel en pleine définition même avec peu de mémoire. */
    volatile boolean forceFullSky;
    volatile int statW, statH;
    volatile float statMs;
    volatile boolean statFloat;
    /** Refaire au calme une mesure d'Auto trop basse (voir again) : pour le fond d'écran, pas pour l'aperçu, qu'elle figerait. */
    volatile boolean remeasure;
    /** Lance une tâche sur le fil OpenGL juste après l'envoi de l'image en cours : GLSurfaceView.queueEvent. */
    volatile java.util.concurrent.Executor afterSwap;
    private volatile Capture pendingCapture;

    private final Program[][] scenes = new Program[2][3];       // sans et avec les jets, pour 3 à 5 octaves (sceneFor)
    private Program relief, jets, glow, down, up, comp;
    private String commonSrc;
    private int vao, texNoise, texLanes, texSky, tSrc, tLow, tHigh, tScene, tBloom, tLens;
    private final RingRows rows = new RingRows();
    private int rowsBuf;                        // table des rangées d'anneaux (uRow de disk.glsl)
    private float skyW = 1f;
    private boolean floatTargets, ready;
    private Target sceneT, glowT;               // scène ; lumière qui nourrit le halo (la scène et son ciel)
    private Target reliefT, jetsT;              // carte du relief du disque ; lumière des jets, quand ils sont allumés
    private int bloomW, bloomH;
    private Target[] downT = new Target[0], upT = new Target[0];
    private int outW = 1, outH = 1;

    private double time, drift;
    private long lastNanos;
    private int frame, tick;
    private float px, py;
    private int autoLevel = 2;
    // qualité automatique (voir calibrate) : niveau mesuré à pleine vitesse (-1 : pas encore), plafonds du moment
    private String gpuName = "";
    private int capLevel = -1, capFps = -1, heatStep, lateCap = 99, late, lateHold;
    private long heatAt;
    private float heatLast = Float.NaN;
    private int calibHeat;                      // état thermique d'Android pendant la mesure (0 : frais)
    private boolean recheck;                    // refaire la mesure : téléphone plus frais (watchHeat), ou au calme (again)
    private int tries;                          // mesures refaites au frais sans gagner de niveau
    private int seen = -1;                      // mesure gardée, telle que ce moteur l'a lue ou écrite (voir saveCalibration)
    private long drawAt, calmAt, againAt;       // image précédente ; depuis quand l'image tourne sans coupure ; prochaine mesure
    private int shownLevel = -1, shownWhy = -1;  // état d'Auto annoncé dans l'app (voir showAuto)

    private final HashMap<String, float[]> computed = new HashMap<>();
    private final float[] cRes = new float[2], cOutRes = new float[2], cPar = new float[2], cTexel = new float[2];
    private final float[] cAz = new float[1], cFrame = new float[1], cSkyW = new float[1], cSteps = new float[1];
    private final float[] cExposure = new float[1];
    private float fade;
    private final float[] cSheets = new float[1], cSpread = new float[1], cNorm = new float[1], cKaris = new float[1];

    BlackHoleRenderer(Context c) {
        ctx = c.getApplicationContext();
        computed.put("uRes", cRes);
        computed.put("uOutRes", cOutRes);
        computed.put("uParallax", cPar);
        computed.put("uTexel", cTexel);
        computed.put("uAzimuth", cAz);
        computed.put("uFrame", cFrame);
        computed.put("uSkyW", cSkyW);
        computed.put("uSteps", cSteps);
        computed.put("uSheets", cSheets);
        computed.put("uSpread", cSpread);
        computed.put("uBloomNorm", cNorm);
        computed.put("uKaris", cKaris);
        computed.put("uExposure", cExposure);
    }

    /** Nouvelles valeurs (prises telles quelles : la table ne doit plus être modifiée ensuite). */
    void setParams(HashMap<String, float[]> uniforms) { params = uniforms; }

    /** Demande une vignette 240 × 360 calculée avec ces valeurs, à la prochaine image. */
    void capture(HashMap<String, float[]> uniforms, CaptureCallback callback) {
        Capture c = new Capture();
        c.uniforms = uniforms;
        c.callback = callback;
        pendingCapture = c;
    }

    // ------------------------------------------------------------------------------------------ mise en place

    @Override
    public void onSurfaceCreated(GL10 gl, EGLConfig config) {
        // Nouveau contexte : tous les anciens objets GL ont disparu avec le précédent.
        ready = false;
        fade = 0f;
        sceneT = glowT = reliefT = jetsT = null;
        downT = new Target[0];
        upT = new Target[0];
        try {
            String ext = GLES30.glGetString(GLES30.GL_EXTENSIONS);
            floatTargets = !forceFallback && ext != null && (ext.contains("EXT_color_buffer_half_float") || ext.contains("EXT_color_buffer_float"));
            if (floatTargets) {
                try {
                    Target probe = target(4, 4);
                    addLensOutput(probe);               // deux sorties flottantes : sinon, repli complet
                    free(probe);
                } catch (RuntimeException e) {
                    floatTargets = false;
                }
            }
            String common = Params.readAsset(ctx, "shaders/common.glsl");
            commonSrc = common;
            for (Program[] s : scenes) Arrays.fill(s, null);      // compilés à la demande, et jets avec eux (sceneFor)
            jets = null;
            relief = program(common, "fullscreen.vert", "relief.frag", "");
            glow = floatTargets ? program(common, "scene.vert", "glow.frag", "") : null;      // caméra de la scène : ciel
            down = program(common, "fullscreen.vert", "bloom_down.frag", "");
            up = program(common, "fullscreen.vert", "bloom_up.frag", "");
            comp = program(common, "scene.vert", "composite.frag", "");      // caméra de la scène : ciel
            int[] id = new int[1];
            GLES30.glGenVertexArrays(1, id, 0);
            vao = id[0];
            GLES30.glGenBuffers(1, id, 0);
            rowsBuf = id[0];
            reliefT = reliefTarget();
            texNoise = loadNoise();
            texLanes = loadLanes();
            texSky = loadSky();
            GLES30.glDisable(GLES30.GL_DEPTH_TEST);
            GLES30.glDisable(GLES30.GL_BLEND);
            GLES30.glDisable(GLES30.GL_DITHER);
            error = null;
            ready = true;
            gpuName = String.valueOf(GLES30.glGetString(GLES30.GL_RENDERER));
            capLevel = -1;                              // nouveau contexte : la mesure de la puce est relue
            Log.i(TAG, "prêt : " + gpuName + (floatTargets ? ", HDR flottant" : ", HDR 10 bits")
                    + ", ciel " + (int) skyW + " px");
        } catch (IOException | RuntimeException e) {
            error = String.valueOf(e.getMessage());
            Log.e(TAG, "initialisation impossible", e);
        }
    }

    @Override
    public void onSurfaceChanged(GL10 gl, int width, int height) {
        if (Math.max(1, width) != outW || Math.max(1, height) != outH) capLevel = -1;     // autre écran : autre mesure
        outW = Math.max(1, width);
        outH = Math.max(1, height);
    }

    private static final String[] INCLUDES = {"disk.glsl", "sky.glsl", "jets.glsl"};

    private int compile(int type, String name, String common, String defs) throws IOException {
        String head = "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n"
                + (floatTargets ? "#define HDR_FLOAT\n#define DEFERRED_SKY\n" : "") + defs;
        int s = GLES30.glCreateShader(type);
        String src = Params.readAsset(ctx, "shaders/" + name);
        for (String inc : INCLUDES) {
            String line = "#include \"" + inc + "\"";
            if (src.contains(line)) src = src.replace(line, Params.readAsset(ctx, "shaders/" + inc));
        }
        GLES30.glShaderSource(s, head + common + "\n#line 1\n" + src);
        GLES30.glCompileShader(s);
        int[] ok = new int[1];
        GLES30.glGetShaderiv(s, GLES30.GL_COMPILE_STATUS, ok, 0);
        if (ok[0] == 0) {
            String log = GLES30.glGetShaderInfoLog(s);
            GLES30.glDeleteShader(s);
            throw new IllegalStateException(name + " : " + log);
        }
        return s;
    }

    private Program program(String common, String vs, String fs, String defs) throws IOException {
        int v = compile(GLES30.GL_VERTEX_SHADER, vs, common, defs), f = compile(GLES30.GL_FRAGMENT_SHADER, fs, common, defs);
        Program p = new Program();
        p.id = GLES30.glCreateProgram();
        GLES30.glAttachShader(p.id, v);
        GLES30.glAttachShader(p.id, f);
        GLES30.glLinkProgram(p.id);
        GLES30.glDeleteShader(v);
        GLES30.glDeleteShader(f);
        int[] n = new int[1];
        GLES30.glGetProgramiv(p.id, GLES30.GL_LINK_STATUS, n, 0);
        if (n[0] == 0) throw new IllegalStateException(fs + " : " + GLES30.glGetProgramInfoLog(p.id));
        GLES30.glGetProgramiv(p.id, GLES30.GL_ACTIVE_UNIFORMS, n, 0);
        p.names = new String[n[0]];
        p.types = new int[n[0]];
        p.locs = new int[n[0]];
        int[] size = new int[1], type = new int[1];
        for (int i = 0; i < n[0]; i++) {
            p.names[i] = GLES30.glGetActiveUniform(p.id, i, size, 0, type, 0);
            p.types[i] = type[0];
            p.locs[i] = GLES30.glGetUniformLocation(p.id, p.names[i]);
        }
        int block = GLES30.glGetUniformBlockIndex(p.id, "Rows");
        if (block != GLES30.GL_INVALID_INDEX) GLES30.glUniformBlockBinding(p.id, block, 0);
        return p;
    }

    /**
     * Programme de la scène pour ces valeurs et ce nombre d'octaves d'anneaux (3 à 5), et celui des jets s'ils sont
     * allumés. La taille du programme compte autant que ce qu'il exécute : au-delà d'environ 23 600 octets, un Adreno 840
     * ralentit toute la scène d'un quart à un tiers, même si le code en trop est sauté (mesuré). Les octaves non lues n'y
     * sont donc pas, et les jets comme le ciel ont leur passe. Chaque version est compilée à la première image qui la
     * demande, puis gardée.
     */
    private Program sceneFor(HashMap<String, float[]> pr, int octaves) {
        int on = value(pr, "uJets", 0f) > 0f ? 1 : 0;
        if (scenes[on][octaves - 3] == null) {
            try {
                if (on > 0 && floatTargets && jets == null) jets = program(commonSrc, "scene.vert", "jets.frag", "");
                scenes[on][octaves - 3] = program(commonSrc, "scene.vert", "scene.frag",
                        "#define OCT " + octaves + "\n" + (on > 0 ? "" : "#define NO_JETS\n"));
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        }
        return scenes[on][octaves - 3];
    }

    private static int newTexture(int wrapS, int wrapT, int minFilter) {
        int[] id = new int[1];
        GLES30.glGenTextures(1, id, 0);
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, id[0]);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, minFilter);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, wrapS);
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, wrapT);
        return id[0];
    }

    private int loadNoise() throws IOException {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inScaled = false;
        o.inPremultiplied = false;
        Bitmap b;
        try (InputStream in = ctx.getAssets().open("textures/noise.png")) {
            b = BitmapFactory.decodeStream(in, null, o);
        }
        if (b == null) throw new IOException("noise.png illisible");
        int tex = newTexture(GLES30.GL_REPEAT, GLES30.GL_REPEAT, GLES30.GL_LINEAR_MIPMAP_LINEAR);
        GLUtils.texImage2D(GLES30.GL_TEXTURE_2D, 0, b, 0);
        GLES30.glGenerateMipmap(GLES30.GL_TEXTURE_2D);
        b.recycle();
        return tex;
    }

    /**
     * Masque net m des couloirs de poussière (tools/gen-lanes.js), répété en x seulement. Deux octets par texel : m, puis
     * m (1 - m), dont la moyenne donne aux niveaux de flou la variance de m (voir shadeQuarter dans scene.frag).
     */
    private int loadLanes() throws IOException {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inScaled = false;
        o.inPremultiplied = false;
        o.inPreferredConfig = Bitmap.Config.ARGB_8888;
        Bitmap b;
        try (InputStream in = ctx.getAssets().open("textures/lanes.png")) {
            b = BitmapFactory.decodeStream(in, null, o);
        }
        if (b == null) throw new IOException("lanes.png illisible");
        int w = b.getWidth(), h = b.getHeight();
        int[] px = new int[w * h];
        b.getPixels(px, 0, w, 0, 0, w, h);
        b.recycle();
        ByteBuffer buf = ByteBuffer.allocateDirect(2 * w * h);
        for (int p : px) {
            int m = (p >> 16) & 255;                                // gris : le canal rouge suffit
            buf.put((byte) m).put((byte) ((m * (255 - m) + 127) / 255));
        }
        buf.position(0);
        int tex = newTexture(GLES30.GL_REPEAT, GLES30.GL_CLAMP_TO_EDGE, GLES30.GL_LINEAR_MIPMAP_LINEAR);
        GLES30.glPixelStorei(GLES30.GL_UNPACK_ALIGNMENT, 1);
        GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RG8, w, h, 0, GLES30.GL_RG, GLES30.GL_UNSIGNED_BYTE, buf);
        GLES30.glPixelStorei(GLES30.GL_UNPACK_ALIGNMENT, 4);
        GLES30.glGenerateMipmap(GLES30.GL_TEXTURE_2D);
        // lu le long de la traversée d'un quart de cellule (textureGrad) : filtrage anisotrope si la puce le permet
        String ext = GLES30.glGetString(GLES30.GL_EXTENSIONS);
        if (ext != null && ext.contains("GL_EXT_texture_filter_anisotropic")) {
            float[] max = new float[1];
            GLES30.glGetFloatv(GL_MAX_TEXTURE_MAX_ANISOTROPY_EXT, max, 0);
            GLES30.glTexParameterf(GLES30.GL_TEXTURE_2D, GL_TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16f, max[0]));
        }
        return tex;
    }

    private static final int GL_TEXTURE_MAX_ANISOTROPY_EXT = 0x84FE, GL_MAX_TEXTURE_MAX_ANISOTROPY_EXT = 0x84FF;

    /** La Voie lactée, décodée par bandes pour ne jamais garder l'image entière en mémoire. */
    private int loadSky() {
        int tex = newTexture(GLES30.GL_REPEAT, GLES30.GL_CLAMP_TO_EDGE, GLES30.GL_LINEAR);
        skyW = 1f;
        GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_SRGB8_ALPHA8, 1, 1, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE,
                ByteBuffer.allocateDirect(4));
        BitmapRegionDecoder dec = null;
        try (InputStream in = ctx.getAssets().open("textures/sky.jpg")) {
            @SuppressWarnings("deprecation")
            BitmapRegionDecoder d = BitmapRegionDecoder.newInstance(in, false);
            dec = d;
            if (dec == null) return tex;
            int w = dec.getWidth(), h = dec.getHeight();
            int[] max = new int[1];
            GLES30.glGetIntegerv(GLES30.GL_MAX_TEXTURE_SIZE, max, 0);
            ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            if (am != null) am.getMemoryInfo(mi);
            // Pleine définition (43 Mo de mémoire graphique) à partir de 8 Go de mémoire vive, moitié en dessous.
            int sample = (am == null || am.isLowRamDevice() || mi.totalMem < 7_000_000_000L) && !forceFullSky ? 2 : 1;
            while (w / sample > max[0]) sample *= 2;
            int tw = w / sample, th = h / sample;
            GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_SRGB8_ALPHA8, tw, th, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, null);
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inSampleSize = sample;
            o.inPreferredConfig = Bitmap.Config.ARGB_8888;
            int strip = 256 * sample;
            ByteBuffer buf = null;
            for (int y = 0; y < th * sample; y += strip) {
                Bitmap b = dec.decodeRegion(new Rect(0, y, tw * sample, Math.min(th * sample, y + strip)), o);
                if (b == null) throw new IOException("bande illisible");
                int bw = Math.min(b.getWidth(), tw), bh = Math.min(b.getHeight(), th - y / sample);
                if (buf == null || buf.capacity() < b.getByteCount()) buf = ByteBuffer.allocateDirect(b.getByteCount());
                buf.clear();
                b.copyPixelsToBuffer(buf);
                buf.position(0);
                GLES30.glPixelStorei(GLES30.GL_UNPACK_ROW_LENGTH, b.getRowBytes() / 4);
                GLES30.glTexSubImage2D(GLES30.GL_TEXTURE_2D, 0, 0, y / sample, bw, bh, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, buf);
                b.recycle();
            }
            GLES30.glPixelStorei(GLES30.GL_UNPACK_ROW_LENGTH, 0);
            GLES30.glGenerateMipmap(GLES30.GL_TEXTURE_2D);
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR_MIPMAP_LINEAR);
            skyW = tw;
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            // Sans la photo du ciel, le fond d'écran reste utilisable (étoiles calculées).
            Log.w(TAG, "ciel indisponible", e);
            GLES30.glPixelStorei(GLES30.GL_UNPACK_ROW_LENGTH, 0);
            GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_SRGB8_ALPHA8, 1, 1, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE,
                    ByteBuffer.allocateDirect(4));
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR);
            skyW = 1f;
        } finally {
            if (dec != null) dec.recycle();
        }
        return tex;
    }

    // ------------------------------------------------------------------------------------------ cibles de rendu

    private Target target(int w, int h) {
        Target t = new Target();
        t.w = w;
        t.h = h;
        t.tex = newTexture(GLES30.GL_CLAMP_TO_EDGE, GLES30.GL_CLAMP_TO_EDGE, GLES30.GL_LINEAR);
        if (floatTargets) {
            GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA16F, w, h, 0, GLES30.GL_RGBA, GLES30.GL_HALF_FLOAT, null);
        } else {
            GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGB10_A2, w, h, 0, GLES30.GL_RGBA,
                    GLES30.GL_UNSIGNED_INT_2_10_10_10_REV, null);
        }
        attach(t);
        return t;
    }

    /** Fait de cette texture une cible de rendu. */
    private static void attach(Target t) {
        int[] id = new int[1];
        GLES30.glGenFramebuffers(1, id, 0);
        t.fbo = id[0];
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, t.fbo);
        GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, t.tex, 0);
        int status = GLES30.glCheckFramebufferStatus(GLES30.GL_FRAMEBUFFER);
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0);
        if (status != GLES30.GL_FRAMEBUFFER_COMPLETE) {
            free(t);
            throw new IllegalStateException("cible de rendu refusée (" + t.w + "x" + t.h + ", " + Integer.toHexString(status) + ")");
        }
    }

    /** Seconde sortie de la scène : la déviation des rayons par la lentille, pour le ciel de glow.frag et composite.frag. */
    private static void addLensOutput(Target t) {
        t.tex2 = newTexture(GLES30.GL_CLAMP_TO_EDGE, GLES30.GL_CLAMP_TO_EDGE, GLES30.GL_NEAREST);
        GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA16F, t.w, t.h, 0, GLES30.GL_RGBA, GLES30.GL_HALF_FLOAT, null);
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, t.fbo);
        GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT1, GLES30.GL_TEXTURE_2D, t.tex2, 0);
        GLES30.glDrawBuffers(2, INV_SCENE, 0);
        int status = GLES30.glCheckFramebufferStatus(GLES30.GL_FRAMEBUFFER);
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0);
        if (status != GLES30.GL_FRAMEBUFFER_COMPLETE) {
            free(t);
            throw new IllegalStateException("seconde sortie refusée (" + t.w + "x" + t.h + ", " + Integer.toHexString(status) + ")");
        }
    }

    /** Carte du relief du disque (relief.frag) : azimut en x, qui se répète, rayon en y ; quatre octets par texel. */
    private static Target reliefTarget() {
        Target t = new Target();
        t.w = 1024;
        t.h = 256;
        t.tex = newTexture(GLES30.GL_REPEAT, GLES30.GL_CLAMP_TO_EDGE, GLES30.GL_LINEAR);
        GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA8, t.w, t.h, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, null);
        attach(t);
        return t;
    }

    private static void free(Target t) {
        GLES30.glDeleteTextures(1, new int[]{t.tex}, 0);
        if (t.tex2 != 0) GLES30.glDeleteTextures(1, new int[]{t.tex2}, 0);
        GLES30.glDeleteFramebuffers(1, new int[]{t.fbo}, 0);
    }

    /**
     * Cibles de rendu : la scène et la lumière des jets (w × h), et les niveaux du halo. Le halo se mesure à l'écran : ses niveaux partent de
     * la zone dessinée (bw × bh), moitié, quart…, quelle que soit la finesse de la scène. Partis de la scène, ils
     * élargissaient le halo à mesure que la qualité baisse (deux fois en Éco), et l'image s'éclaircissait.
     */
    private void ensureTargets(int w, int h, int bw, int bh, boolean withJets) {
        if (sceneT != null && sceneT.w == w && sceneT.h == h && bloomW == bw && bloomH == bh && (jetsT != null) == withJets) return;
        if (sceneT != null) free(sceneT);
        if (glowT != null) free(glowT);
        if (jetsT != null) free(jetsT);
        glowT = jetsT = null;
        for (Target t : downT) free(t);
        for (Target t : upT) free(t);
        sceneT = target(w, h);
        if (floatTargets) {
            addLensOutput(sceneT);
            glowT = target(w, h);
            if (withJets) jetsT = target(w, h);
        }
        bloomW = bw;
        bloomH = bh;
        Target[] d = new Target[7];
        int n = 0, lw = bw, lh = bh;
        for (int i = 0; i < 7; i++) {
            lw = Math.max(1, lw >> 1);
            lh = Math.max(1, lh >> 1);
            if (i >= 3 && Math.min(lw, lh) < 6) break;
            d[n++] = target(lw, lh);
        }
        downT = new Target[n];
        System.arraycopy(d, 0, downT, 0, n);
        upT = new Target[Math.max(0, n - 1)];
        for (int i = 0; i < upT.length; i++) upT[i] = target(downT[i].w, downT[i].h);
    }

    // ------------------------------------------------------------------------------------------------- dessin

    private int samplerTex(String name) {
        switch (name) {
            case "uNoise": return texNoise;
            case "uLanes": return texLanes;
            case "uSky": return texSky;
            case "uSrc": return tSrc;
            case "uLow": return tLow;
            case "uHigh": return tHigh;
            case "uScene": return tScene;
            case "uBloom": return tBloom;
            case "uLens": return tLens;
            case "uRelief": return reliefT.tex;
            case "uJetLight": return jetsT.tex;
            default: return 0;
        }
    }

    private void use(Program p, HashMap<String, float[]> pr) {
        GLES30.glUseProgram(p.id);
        int unit = 0;
        for (int i = 0; i < p.names.length; i++) {
            int loc = p.locs[i];
            int type = p.types[i];
            if (loc < 0) continue;                      // membre d'un bloc : la table des rangées
            if (type == GLES30.GL_SAMPLER_2D) {
                GLES30.glActiveTexture(GLES30.GL_TEXTURE0 + unit);
                GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, samplerTex(p.names[i]));
                GLES30.glUniform1i(loc, unit++);
                continue;
            }
            if (type == GLES30.GL_UNSIGNED_INT) {
                GLES30.glUniform1ui(loc, tick);
                continue;
            }
            float[] f = computed.get(p.names[i]);
            if (f == null) f = pr.get(p.names[i]);
            if (f == null) continue;
            if (type == GLES30.GL_FLOAT) GLES30.glUniform1f(loc, f[0]);
            else if (type == GLES30.GL_FLOAT_VEC2 && f.length >= 2) GLES30.glUniform2f(loc, f[0], f[1]);
            else if (type == GLES30.GL_FLOAT_VEC3 && f.length >= 3) GLES30.glUniform3f(loc, f[0], f[1], f[2]);
            else if (type == GLES30.GL_INT) GLES30.glUniform1i(loc, (int) f[0]);
        }
    }

    private static final int[] INV_ONE = {GLES30.GL_COLOR_ATTACHMENT0};
    private static final int[] INV_SCENE = {GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_COLOR_ATTACHMENT1};
    private static final int[] INV_SCREEN = {GLES30.GL_COLOR};

    /**
     * Dessine dans une cible, entièrement recouverte. Son ancien contenu est déclaré perdu : sinon une puce à tuiles
     * (Adreno, Mali) peut le relire en mémoire avant de dessiner par-dessus, pour rien.
     */
    private void draw(Target t) {
        begin(t);
        GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 3);
    }

    private void begin(Target t) {
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, t.fbo);
        int[] old = t.tex2 != 0 ? INV_SCENE : INV_ONE;
        GLES30.glInvalidateFramebuffer(GLES30.GL_FRAMEBUFFER, old.length, old, 0);
        GLES30.glViewport(0, 0, t.w, t.h);
    }

    /**
     * La scène, de loin la passe la plus longue, en deux moitiés envoyées l'une après l'autre : la puce peut servir l'écran
     * d'accueil entre les deux. Mesuré sur un Adreno 840, en Haute, avec une petite image d'interface toutes les 8,3 ms :
     * 36 % arrivaient en retard, 22 % avec le contexte de basse priorité seul (BackgroundContext), moins de 2 % avec les
     * deux moitiés en plus. Elles coûtent 2 à 5 % de travail ; l'image est la même.
     */
    private void drawInHalves(Target t) {
        begin(t);
        int half = Math.max(1, t.h / 64 * 32);          // un multiple de 32 : aucune tuile de la puce à cheval
        GLES30.glEnable(GLES30.GL_SCISSOR_TEST);
        GLES30.glScissor(0, 0, t.w, half);
        GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 3);
        GLES30.glFlush();
        GLES30.glScissor(0, half, t.w, t.h - half);
        GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 3);
        GLES30.glFlush();
        GLES30.glDisable(GLES30.GL_SCISSOR_TEST);
    }

    /** Toute la chaîne : scène HDR en sw × sh, halo, puis image finale dans la zone donnée de l'écran. */
    private void pipeline(HashMap<String, float[]> pr, float[] lvl, int sw, int sh, int vx, int vy, int vw, int vh) {
        ensureTargets(sw, sh, vw, vh, floatTargets && value(pr, "uJets", 0f) > 0f);
        cRes[0] = sw;
        cRes[1] = sh;
        cOutRes[0] = vw;
        cOutRes[1] = vh;
        cAz[0] = (float) ((value(pr, "uAzimuth", 0f) + drift) % 360.0);
        cExposure[0] = value(pr, "uExposure", 1f) * fade * fade * (3f - 2f * fade);     // apparition en fondu
        cSteps[0] = lvl[1];
        cSheets[0] = lvl[3];
        float spread = 0.5f + 0.65f * value(pr, "uGlowSize", 0.45f);
        float norm = 0f;
        for (int i = 0; i < downT.length; i++) norm += (float) Math.pow(spread, i);
        cSpread[0] = spread;
        cNorm[0] = 1f / Math.max(norm, 1e-3f);

        GLES30.glBindVertexArray(vao);
        int octaves = (int) lvl[2];
        GLES30.glBindBufferBase(GLES30.GL_UNIFORM_BUFFER, 0, rowsBuf);
        GLES30.glBufferData(GLES30.GL_UNIFORM_BUFFER, RingRows.SIZE * 16, rows.table(tick, value(pr, "uSpeed", 1f), octaves), GLES30.GL_STREAM_DRAW);
        use(relief, pr);
        draw(reliefT);
        Program scene = sceneFor(pr, octaves);
        if (jetsT != null) {
            use(jets, pr);
            draw(jetsT);
        }
        use(scene, pr);
        drawInHalves(sceneT);
        tScene = sceneT.tex;
        tLens = sceneT.tex2;
        Target prev = sceneT;
        if (glowT != null) {
            use(glow, pr);
            draw(glowT);
            prev = glowT;
        }
        for (int i = 0; i < downT.length; i++) {
            // premier niveau : la scène lue au pas d'un pixel de la zone dessinée, comme si elle en avait la taille
            cTexel[0] = i == 0 ? 0.5f / downT[0].w : 1f / prev.w;
            cTexel[1] = i == 0 ? 0.5f / downT[0].h : 1f / prev.h;
            cKaris[0] = i == 0 ? 1f : 0f;
            tSrc = prev.tex;
            use(down, pr);
            draw(downT[i]);
            prev = downT[i];
        }
        Target low = downT[downT.length - 1];
        for (int i = downT.length - 2; i >= 0; i--) {
            cTexel[0] = 1f / low.w;
            cTexel[1] = 1f / low.h;
            tLow = low.tex;
            tHigh = downT[i].tex;
            use(up, pr);
            draw(upT[i]);
            low = upT[i];
        }
        tBloom = low.tex;
        use(comp, pr);
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0);
        if (vx == 0 && vy == 0 && vw == outW && vh == outH) GLES30.glInvalidateFramebuffer(GLES30.GL_FRAMEBUFFER, 1, INV_SCREEN, 0);
        GLES30.glViewport(vx, vy, vw, vh);
        GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 3);
    }

    /** Vignette d'une création : calculée dans un coin de l'écran, relue, puis recouverte par l'image normale. */
    private void takeCapture(Capture cap) {
        int tw = Math.min(240, outW), th = Math.min(360, outH);
        pipeline(cap.uniforms, QUALITY[3], tw * 2, th * 2, 0, 0, tw, th);
        ByteBuffer buf = ByteBuffer.allocateDirect(tw * th * 4).order(ByteOrder.nativeOrder());
        GLES30.glReadPixels(0, 0, tw, th, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, buf);
        Bitmap raw = Bitmap.createBitmap(tw, th, Bitmap.Config.ARGB_8888);
        raw.copyPixelsFromBuffer(buf);
        Matrix flip = new Matrix();
        flip.preScale(1f, -1f);                       // OpenGL lit l'image de bas en haut
        Bitmap out = Bitmap.createBitmap(raw, 0, 0, tw, th, flip, false);
        raw.recycle();
        cap.callback.onCapture(out);
    }

    private static float value(HashMap<String, float[]> pr, String name, float fallback) {
        float[] f = pr.get(name);
        return f == null ? fallback : f[0];
    }

    @Override
    public void onDrawFrame(GL10 gl) {
        long now = System.nanoTime();
        double dt = lastNanos == 0 ? 0 : Math.min(0.25, (now - lastNanos) * 1e-9);   // pas de saut après une pause
        lastNanos = now;
        HashMap<String, float[]> pr = params;
        if (!ready || pr.isEmpty()) {
            GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0);
            GLES30.glClearColor(0f, 0f, 0f, 1f);
            GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT);
            return;
        }
        time = (time + dt) % LOOP_SECONDS;
        drift = (drift + value(pr, "uDrift", 0f) * dt) % 360.0;
        tick = (int) (long) (time / LOOP_SECONDS * 4294967296.0);
        frame++;
        fade = Math.min(1f, fade + (float) dt / 0.6f);
        float k = 1f - (float) Math.exp(-dt * 6.0);
        px += (tiltX - px) * k;
        py += (tiltY - py) * k;

        cPar[0] = px;
        cPar[1] = py;
        cFrame[0] = frame % 1024;
        cSkyW[0] = skyW;

        // Zone de dessin : tout l'écran pour le fond d'écran, un cadre réduit dans l'app.
        float[] r = view;
        boolean full = r[2] >= 0.999f && r[3] >= 0.999f;
        int vw = outW, vh = outH, vx = 0, vy = 0;
        if (!full) {
            vw = Math.max(1, Math.round(r[2] * outW));
            vh = Math.max(1, Math.round(r[3] * outH));
            vx = Math.round(r[0] * outW);
            vy = outH - Math.round(r[1] * outH) - vh;
        }

        int q = lowPower ? 1 : quality;
        boolean measure = frame % 24 == 0;
        if (q <= 0 && capLevel >= 0 && again()) recheck = true;
        boolean gauge = q <= 0 && (capLevel < 0 || capFps != fps || recheck);       // qualité automatique : la puce est mesurée
        Lock chip = gauge ? CHIP.writeLock() : CHIP.readLock();
        chip.lock();
        try {
            Capture cap = pendingCapture;
            if (cap != null) {
                pendingCapture = null;
                takeCapture(cap);
                measure = false;
            }
            if (gauge) {
                capFps = fps;
                // niveau + 10 × état thermique pendant la mesure + 100 × mesures refaites sans gain ; -1 : pas encore mesurée
                int saved = loadCalibration(), known = saved < 0 ? -1 : saved % 10;
                tries = saved < 0 ? 0 : saved / 100;
                calibHeat = saved < 0 ? 0 : saved / 10 % 10;
                if (saved < 0 || recheck && saved == seen) {        // sinon, un autre moteur vient de la faire : son résultat sert
                    // Chaud, le téléphone peut brider sa puce (mesuré : Adreno 840 plafonné à 461 MHz au lieu de
                    // 1 300) et la mesure la sous-estime. Elle est donc refaite dès qu'il est plus frais (watchHeat),
                    // et la meilleure est gardée : une puce ne paraît jamais plus rapide qu'elle n'est.
                    calibHeat = thermalStatus();
                    int lvl = calibrate(pr, calibHeat, known);
                    if (lvl > known) tries = 0;
                    else if (calibHeat == 0) tries++;
                    known = lvl;
                    saveCalibration(known, calibHeat, tries);
                }
                capLevel = known;
                seen = known + 10 * calibHeat + 100 * tries;
                recheck = false;
                againAt = System.nanoTime() + (tries == 0 ? 60 : 600) * 1_000_000_000L;
                lateCap = AUTO_SCALE.length - 1;
                late = lateHold = 0;
                measure = false;
            }
            // --- qualité : échelle de rendu rapportée à un écran de 1080 px de large
            float scale;
            float[] lvl;
            if (q <= 0) {
                if (heatAt == 0) watchHeat();           // ensuite, après l'envoi d'une image (voir frameDone)
                int lvlNow = Math.max(0, Math.min(capLevel - heatStep, lateCap));
                if (lvlNow != autoLevel) {
                    Log.i(TAG, "qualité auto : niveau " + autoLevel + " → " + lvlNow + " (mesuré " + capLevel + ", chaleur -"
                            + heatStep + " marge " + heatLast + ", retard " + lateCap + ")");
                }
                autoLevel = lvlNow;
                showAuto(lvlNow, heatStep > 0 && capLevel - heatStep <= lateCap ? 1 : lateCap < capLevel ? 2 : 0);
                scale = AUTO_SCALE[autoLevel];
                lvl = QUALITY[qualityIndex(scale)];
            } else {
                lvl = QUALITY[Math.min(q, QUALITY.length) - 1];
                scale = lvl[0];
            }
            scale *= Math.min(1f, 1080f / Math.min(outW, outH));
            float frac = Math.max(0.1f, Math.min(1f, resFrac));
            int sw = Math.max(16, Math.round(outW * frac * scale)), sh = Math.max(16, Math.round(outH * frac * scale));

            long t0 = System.nanoTime();
            if (!full) {
                GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0);
                GLES30.glViewport(0, 0, outW, outH);
                GLES30.glClearColor(0f, 0f, 0f, 1f);
                GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT);
            }
            pipeline(pr, lvl, sw, sh, vx, vy, vw, vh);
            java.util.concurrent.Executor after = afterSwap;
            if (measure && after != null) {
                // Attendre ici la fin du dessin retarderait l'envoi de l'image : mesuré, une saccade de 25 ms toutes les
                // 24 images. L'image part donc à l'heure, et ce fil attend sa fin ensuite, quand il n'a plus rien à faire.
                long fence = GLES30.glFenceSync(GLES30.GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
                after.execute(() -> frameDone(fence, t0, q <= 0));
            }
            statW = sw;
            statH = sh;
            statFloat = floatTargets;
            if (frame % 300 == 0 && Log.isLoggable(TAG, Log.DEBUG)) {
                Log.d(TAG, "rendu " + sw + "x" + sh + " dans " + vw + "x" + vh + ", " + statMs + " ms, niveau auto " + autoLevel
                        + " (mesuré " + capLevel + ", chaleur -" + heatStep + " marge " + heatLast + ", retard " + lateCap + ")");
            }
        } catch (RuntimeException e) {
            error = String.valueOf(e.getMessage());
            ready = false;
            sceneT = glowT = jetsT = null;
            downT = new Target[0];
            upT = new Target[0];
            Log.e(TAG, "rendu impossible", e);
        } finally {
            chip.unlock();
        }
    }

    /** Durée de l'image chronométrée : de sa préparation à la fin de son dessin. */
    private void frameDone(long fence, long t0, boolean auto) {
        int r = GLES30.glClientWaitSync(fence, GLES30.GL_SYNC_FLUSH_COMMANDS_BIT, 250_000_000L);
        float ms = (System.nanoTime() - t0) * 1e-6f;
        GLES30.glDeleteSync(fence);
        if (r != GLES30.GL_ALREADY_SIGNALED && r != GLES30.GL_CONDITION_SATISFIED && r != GLES30.GL_TIMEOUT_EXPIRED) return;   // contexte perdu
        statMs = ms;
        if (auto) {
            adapt(ms);
            watchHeat();                                // interroger Android prend parfois 17 ms : autant que ce soit ici
        }
    }

    private static int qualityIndex(float scale) {
        return scale <= 0.5f ? 0 : scale < 0.75f ? 1 : scale < 0.87f ? 2 : 3;
    }

    /**
     * Qualité automatique : ce que la puce graphique tient à pleine vitesse.
     *
     * Une puce de téléphone règle sa fréquence sur sa charge (DVFS). Sous un fond d'écran léger, elle reste au plus
     * bas, et une image y prend longtemps même sur une puce puissante : 26 ms à 222 MHz sur un Adreno 840, qui
     * monte à 1,2 GHz. Chronométrer à la fréquence du moment juge donc la puce sur son repos, et d'autant plus
     * sévèrement qu'elle est puissante. On la mesure plutôt chargée : une courte rafale d'images, d'abord jusqu'à
     * ce que leur durée cesse de baisser (la fréquence est montée), puis chaque niveau du plus grossier au plus fin,
     * en cinq images dont on garde la plus rapide (les autres apps passent devant le fond d'écran, voir
     * BackgroundContext, et allongent certaines images). Le plus fin dont l'image tient dans GPU_SHARE de l'intervalle
     * entre deux images est retenu : la puce garde alors l'essentiel de sa puissance libre et retombe à une
     * fréquence modérée. Mesure faite à chaque installation, pour cette taille d'écran et cette cadence, puis gardée
     * (refaite si le téléphone était chaud, voir onDrawFrame, ou si elle est basse, voir again). heat : état thermique
     * d'Android, pour le journal ; known : le niveau déjà tenu (-1 : aucun), seuls ceux au-dessus sont mesurés.
     */
    private int calibrate(HashMap<String, float[]> pr, int heat, int known) {
        // Les programmes de tous les niveaux, avant la mesure : compilé en plein milieu (0,1 s), celui d'un niveau laissait
        // la puce au repos, sa fréquence retombait, et ce niveau paraissait trois fois trop lent.
        for (float s : AUTO_SCALE) sceneFor(pr, (int) QUALITY[qualityIndex(s)][2]);
        long start = System.nanoTime();
        float period = 1000f / (fps <= 0 ? 60 : fps), target = GPU_SHARE * period;
        int top = AUTO_SCALE.length - 1, chosen = Math.max(0, known);
        StringBuilder log = new StringBuilder(" montée");
        // La puce monte en fréquence par paliers de 40 ms environ (relevé sur un Adreno 840) : des images au niveau moyen
        // jusqu'à ce que leur durée ne baisse plus depuis trois paliers, 1,5 s au plus. Compté en temps, et non en images :
        // courtes, quatre images tiennent dans un seul palier, et la mesure s'arrêtait à 1 000 MHz sur 1 300.
        float best = Float.MAX_VALUE;
        for (long now = start, gain = start; now - gain < 120_000_000L && now - start < 1_500_000_000L; ) {
            float t = timedFrame(pr, 2);
            log.append(' ').append(Math.round(t * 10f) / 10f);
            now = System.nanoTime();
            if (t < best * 0.97f) {
                best = t;
                gain = now;
            }
        }
        log.append(" ms ;");
        for (int level = known + 1; level <= top; level++) {
            float b = Float.MAX_VALUE;
            for (int i = 0; i < 5; i++) b = Math.min(b, timedFrame(pr, level));
            log.append(' ').append(level).append(" : ").append(Math.round(b * 10f) / 10f).append(" ms,");
            if (b > target) break;
            chosen = level;
            if (System.nanoTime() - start > 3_000_000_000L) break;
        }
        Log.i(TAG, "qualité auto : niveau " + chosen + " pour " + gpuName + " en " + outW + "x" + outH + " à " + fps
                + " images/s (cible " + Math.round(target * 10f) / 10f + " ms, état thermique " + heat + ") :" + log
                + " mesure " + (System.nanoTime() - start) / 1_000_000L + " ms");
        return chosen;
    }

    /**
     * Une image complète à ce niveau, chronométrée jusqu'à sa fin. Toujours en plein écran, même dans l'app, dont l'aperçu n'en
     * occupe qu'une partie : le fond d'écran lit la même mesure, et sa dernière passe (le ciel, le grain) coûte bien plus.
     */
    private float timedFrame(HashMap<String, float[]> pr, int level) {
        float scale = AUTO_SCALE[level] * Math.min(1f, 1080f / Math.min(outW, outH));
        int sw = Math.max(16, Math.round(outW * scale)), sh = Math.max(16, Math.round(outH * scale));
        GLES30.glFinish();
        long t0 = System.nanoTime();
        pipeline(pr, QUALITY[qualityIndex(AUTO_SCALE[level])], sw, sh, 0, 0, outW, outH);
        GLES30.glFinish();
        return (System.nanoTime() - t0) * 1e-6f;
    }

    private String calibrationKey() {
        return "auto.v2|" + gpuName + "|" + outW + "x" + outH + "|" + (fps <= 0 ? 60 : fps) + installTag();
    }

    /** L'installation en cours de l'app : sa version et sa date. Chaque mise à jour refait la mesure. */
    private String installTag() {
        long at = 0;
        try {
            at = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).lastUpdateTime;
        } catch (android.content.pm.PackageManager.NameNotFoundException ignored) {
            // impossible pour son propre paquet
        }
        return "|" + Updater.installedVersion(ctx) + "@" + at;
    }

    private int loadCalibration() {
        return Params.prefs(ctx).getInt(calibrationKey(), -1);
    }

    /** Garde la mesure, l'état thermique d'alors et le nombre d'essais ; celles d'une autre installation de l'app sont effacées. */
    private void saveCalibration(int level, int heat, int tries) {
        SharedPreferences p = Params.prefs(ctx);
        SharedPreferences.Editor e = p.edit();
        String version = installTag();
        for (String k : p.getAll().keySet()) {
            if (k.startsWith("auto.") && k.contains("|") && (!k.startsWith("auto.v2|") || !k.endsWith(version))) e.remove(k);
        }
        e.putInt(calibrationKey(), level + 10 * heat + 100 * tries).apply();
    }

    /**
     * Annonce dans l'app la taille que calcule Auto en ce moment, et pourquoi elle est plus petite que la mesure :
     * 1 chaleur, 2 retard. Écrit seulement quand cela change.
     */
    private void showAuto(int level, int why) {
        if (level == shownLevel && why == shownWhy) return;
        shownLevel = level;
        shownWhy = why;
        float scale = AUTO_SCALE[level] * Math.min(1f, 1080f / Math.min(outW, outH));
        Params.prefs(ctx).edit()
                .putInt("autoW", Math.max(16, Math.round(outW * scale)))
                .putInt("autoH", Math.max(16, Math.round(outH * scale)))
                .putInt("autoWhy", why)
                .apply();
    }

    /**
     * Faut-il refaire la mesure ? Elle ne peut que sous-estimer la puce, quand autre chose allonge les images : la mise à jour
     * de l'app en cours, l'écran qui se déplie, une autre app. Gardée telle quelle jusqu'à la mise à jour suivante, une seule
     * mesure malchanceuse laissait le fond d'écran au niveau le plus grossier. Tant qu'elle est sous le dernier niveau, elle est
     * donc refaite au calme : une minute au moins après la précédente, quand l'image tourne sans coupure depuis 3 s et que le
     * téléphone est frais. Après trois essais sans gain (10 minutes entre deux), la puce n'en fait vraiment pas plus. L'image
     * se fige une fraction de seconde à chaque fois : seuls les niveaux au-dessus sont mesurés.
     */
    private boolean again() {
        long now = System.nanoTime();
        if (now - drawAt > 500_000_000L) calmAt = now;             // le fond d'écran vient de reparaître
        drawAt = now;
        if (!remeasure || capLevel >= AUTO_SCALE.length - 1 || tries >= 3 || calibHeat > 0 || heatStep > 0
                || now < againAt || now - calmAt < 3_000_000_000L) return false;
        if (thermalStatus() == 0) return true;
        againAt = now + 60_000_000_000L;
        return false;
    }

    /** Chaleur : si Android prévoit de devoir ralentir la puce (API thermique), un ou deux niveaux de moins. */
    private void watchHeat() {
        long now = System.nanoTime();
        if (heatAt != 0 && now - heatAt < 10_000_000_000L) return;     // l'API n'aime pas être interrogée souvent
        heatAt = now;
        // plus frais que pendant la mesure : refaite à l'image suivante, s'il reste un niveau à gagner
        if (calibHeat > 0 && capLevel >= 0 && capLevel < AUTO_SCALE.length - 1 && thermalStatus() < calibHeat) recheck = true;
        if (Build.VERSION.SDK_INT < 30) return;
        PowerManager pm = ctx.getSystemService(PowerManager.class);
        if (pm == null) return;
        float h = pm.getThermalHeadroom(10);
        heatLast = h;
        if (Float.isNaN(h)) return;
        heatStep = h >= 0.95f ? 2 : h >= 0.85f ? 1 : 0;
    }

    /** État thermique d'Android (10 et plus) : 0 frais, 1 léger, 2 modéré, 3 sévère, etc. ; 0 sans l'API. */
    private int thermalStatus() {
        if (Build.VERSION.SDK_INT < 29) return 0;
        PowerManager pm = ctx.getSystemService(PowerManager.class);
        return pm == null ? 0 : Math.max(0, Math.min(9, pm.getCurrentThermalStatus()));
    }

    /**
     * Garde-fou. Le gouverneur de fréquence garde exprès la puce lente tant que les images tiennent dans leur
     * intervalle (mesuré sur un Adreno 840 : 160 à 420 MHz, des images de 20 à 28 ms pour 33 ms) : une image lente
     * ne dit donc rien de la puce, et baisser d'un niveau pour si peu le pousserait à ralentir encore, jusqu'à Éco.
     * Seule une image plus longue que l'intervalle entier manque son tour ; quatre mesures de suite ainsi, la puce
     * n'y arrive pas (bridée, ou mesure trompée) : un niveau de moins pour quelques minutes.
     */
    private void adapt(float ms) {
        float period = 1000f / (fps <= 0 ? 60 : fps);
        if (ms > period) {
            if (++late >= 4) {
                lateCap = Math.max(0, autoLevel - 1);
                lateHold = 150;
                late = 0;
            }
        } else {
            late = 0;
            if (lateHold > 0 && --lateHold == 0) lateCap = AUTO_SCALE.length - 1;
        }
    }
}
