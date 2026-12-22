package com.blackhole.wallpaper;

import android.opengl.GLSurfaceView;
import android.view.Choreographer;

/** Demande une image à cadence régulière, calée sur le rafraîchissement de l'écran. */
final class FramePacer implements Choreographer.FrameCallback {
    private final GLSurfaceView view;
    private boolean running;
    private int fps = 30;
    private long next;
    private long lag;                         // plus court délai vu entre l'heure d'un rafraîchissement et son signal

    FramePacer(GLSurfaceView view) { this.view = view; }

    void setFps(int fps) { this.fps = fps; }

    void start() {
        if (running) return;
        running = true;
        next = 0;
        lag = Long.MAX_VALUE;
        Choreographer.getInstance().postFrameCallback(this);
    }

    void stop() {
        running = false;
        Choreographer.getInstance().removeFrameCallback(this);
    }

    @Override
    public void doFrame(long nanos) {
        if (!running) return;
        if (fps <= 0) {                       // cadence de l'écran
            Choreographer.getInstance().postFrameCallback(this);
            view.requestRender();
            return;
        }
        long now = System.nanoTime(), interval = 1_000_000_000L / fps;
        lag = Math.min(lag, now - nanos);
        if (next == 0 || nanos - next > 4 * interval) next = nanos;
        if (nanos >= next - 2_000_000L) {
            next += interval;
            view.requestRender();
        }
        // Rien à faire avant la prochaine image : on dort jusqu'à 5 ms avant son signal, plutôt que de réveiller le
        // processeur à chaque rafraîchissement de l'écran (120 fois par seconde pour 30 images).
        long wait = (next + lag - 5_000_000L - now) / 1_000_000L;
        Choreographer.getInstance().postFrameCallbackDelayed(this, Math.max(0L, wait));
    }
}
