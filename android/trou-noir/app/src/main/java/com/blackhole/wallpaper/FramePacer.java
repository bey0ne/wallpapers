package com.blackhole.wallpaper;

import android.opengl.GLSurfaceView;
import android.view.Choreographer;

/** Demande une image à cadence régulière, calée sur le rafraîchissement de l'écran. */
final class FramePacer implements Choreographer.FrameCallback {
    private final GLSurfaceView view;
    private boolean running;
    private int fps = 30;
    private long next;

    FramePacer(GLSurfaceView view) { this.view = view; }

    void setFps(int fps) { this.fps = fps; }

    void start() {
        if (running) return;
        running = true;
        next = 0;
        Choreographer.getInstance().postFrameCallback(this);
    }

    void stop() {
        running = false;
        Choreographer.getInstance().removeFrameCallback(this);
    }

    @Override
    public void doFrame(long nanos) {
        if (!running) return;
        Choreographer.getInstance().postFrameCallback(this);
        if (fps <= 0) {                       // cadence de l'écran
            view.requestRender();
            return;
        }
        long interval = 1_000_000_000L / fps;
        if (next == 0 || nanos - next > 4 * interval) next = nanos;
        if (nanos >= next - 2_000_000L) {
            next += interval;
            view.requestRender();
        }
    }
}
