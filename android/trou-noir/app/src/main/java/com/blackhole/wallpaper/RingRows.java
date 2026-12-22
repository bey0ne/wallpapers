package com.blackhole.wallpaper;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;

/**
 * Où lire le bruit pour chaque rangée d'anneaux du disque, à un instant donné : la table uRow de disk.glsl. Une rangée
 * n'est qu'un décalage dans le bruit, le même pour toute l'image : le calculer ici une fois par image évite à la puce
 * graphique de le refaire pour chaque point du disque. Même calcul que rangees dans tools/harness/index.html et dans
 * pc/trou-noir/index.html.
 */
final class RingRows {
    /** Par octave : rangées par doublement du rayon, répétitions du bruit autour du disque. */
    private static final int[] ROWS = {5, 10, 20, 40, 80}, REPS = {2, 3, 5, 8, 12};
    /** Par octave : première rangée (rayon 1,6) et nombre de rangées (jusqu'au rayon 26), les bornes des réglages. */
    private static final int[] FIRST = {3, 6, 13, 27, 54}, COUNT = {21, 42, 82, 162, 323};
    /** Tours par boucle au rayon 1 (TURNS1 dans scene.frag). */
    private static final double TURNS1 = 1336.0;
    static final int SIZE = 630;                    // taille de uRow, en vec4

    private final int[] turns = new int[SIZE + ROWS.length];               // tours par boucle × répétitions
    private final float[] shift = new float[SIZE + ROWS.length], line = new float[SIZE + ROWS.length];
    private final float[] place = new float[SIZE + ROWS.length];             // décalage du moment
    private float speed = Float.NaN;
    private final FloatBuffer data = ByteBuffer.allocateDirect(SIZE * 16).order(ByteOrder.nativeOrder()).asFloatBuffer();

    RingRows() {
        int[] h = new int[3];
        for (int j = 0, k = 0; j < ROWS.length; j++) {
            for (int i = 0; i <= COUNT[j]; i++, k++) {
                hash3(h, FIRST[j] + i + 8192, j * 131, 81);
                shift[k] = (h[0] >>> 8) / 16777216f;
                line[k] = ((h[1] >>> 24) + 0.5f) / 256f;                    // le milieu d'une des 256 lignes du bruit
            }
        }
    }

    /**
     * La table pour cette heure (tick : 0 à 2^32 sur une boucle) et cette vitesse, jusqu'à l'octave demandée (3 à 5) :
     * pour chaque rangée, son décalage et sa ligne, puis ceux de la rangée suivante.
     */
    FloatBuffer table(int tick, float speed, int octaves) {
        if (speed != this.speed) {
            this.speed = speed;
            for (int j = 0, k = 0; j < ROWS.length; j++) {
                for (int i = 0; i <= COUNT[j]; i++, k++) {
                    double t = Math.abs(speed) * TURNS1 * Math.pow(2.0, -1.5 * (FIRST[j] + i + 0.5) / ROWS[j]);
                    turns[k] = (int) Math.floor(t + 0.5) * REPS[j];
                }
            }
        }
        data.clear();
        for (int j = 0, k = 0; j < octaves; j++, k++) {
            for (int i = 0; i <= COUNT[j]; i++) {
                double phase = (turns[k + i] * tick & 0xffffffffL) / 4294967296.0;
                double d = (speed < 0f ? -phase : phase) + shift[k + i];
                place[k + i] = (float) (d - Math.floor(d));
            }
            for (int i = 0; i < COUNT[j]; i++, k++) data.put(place[k]).put(line[k]).put(place[k + 1]).put(line[k + 1]);
        }
        data.rewind();
        return data;                                // toujours la table entière : le bloc doit être rempli
    }

    /** pcg3d de common.glsl. */
    private static void hash3(int[] v, int x, int y, int z) {
        x = x * 1664525 + 1013904223;
        y = y * 1664525 + 1013904223;
        z = z * 1664525 + 1013904223;
        x += y * z;
        y += z * x;
        z += x * y;
        x ^= x >>> 16;
        y ^= y >>> 16;
        z ^= z >>> 16;
        x += y * z;
        y += z * x;
        z += x * y;
        v[0] = x;
        v[1] = y;
        v[2] = z;
    }
}
