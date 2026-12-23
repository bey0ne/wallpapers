package com.blackhole.wallpaper;

import android.app.WallpaperColors;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.opengl.GLSurfaceView;
import android.os.Build;
import android.os.PowerManager;
import android.service.wallpaper.WallpaperService;
import android.view.SurfaceHolder;

import java.util.HashMap;

/** Le fond d'écran animé : un GLSurfaceView qui dessine directement sur la surface du fond d'écran. */
public class BlackHoleWallpaperService extends WallpaperService {
    /** Moteurs en vie dans ce processus, pour ce service et pour son jumeau (BlackHoleWallpaperTwin). */
    private static final HashMap<String, Integer> ENGINES = new HashMap<>();

    /**
     * Ce service fait-il vivre un fond d'écran ? Sinon, alors qu'Android l'a gardé comme fond d'écran, il ne l'a pas relancé.
     * Un téléphone pliant a un fond d'écran par écran : l'un peut être arrêté et pas l'autre.
     */
    static boolean alive(String service) {
        Integer n = ENGINES.get(service);
        return n != null && n > 0;
    }

    @Override
    public Engine onCreateEngine() {
        return new GLEngine();
    }

    private final class GLEngine extends Engine
            implements SharedPreferences.OnSharedPreferenceChangeListener, PhoneSensors.Listener {
        private final Params params = new Params();
        private WallpaperGLView view;
        private BlackHoleRenderer renderer;
        private FramePacer pacer;
        private PhoneSensors sensors;
        private boolean visible;
        private float scrollX, gyroX, gyroY;

        private final BroadcastReceiver powerReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                applyOptions();
            }
        };

        /** GLSurfaceView branché sur la surface du fond d'écran au lieu d'une fenêtre. */
        private final class WallpaperGLView extends GLSurfaceView {
            WallpaperGLView(Context c) { super(c); }
            @Override public SurfaceHolder getHolder() { return getSurfaceHolder(); }
            void destroy() { super.onDetachedFromWindow(); }
        }

        @Override
        public void onCreate(SurfaceHolder holder) {
            super.onCreate(holder);
            ENGINES.merge(BlackHoleWallpaperService.this.getClass().getName(), 1, Integer::sum);
            Context c = BlackHoleWallpaperService.this;
            setTouchEventsEnabled(false);
            setOffsetNotificationsEnabled(true);
            params.load(c, true);
            renderer = new BlackHoleRenderer(c);
            // Réglages d'essai : seulement dans une version de débogage.
            boolean debuggable = (c.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            renderer.forceFallback = debuggable && Params.prefs(c).getBoolean("debugNoFloat", false);
            renderer.forceFullSky = debuggable && Params.prefs(c).getBoolean("debugFullSky", false);
            view = new WallpaperGLView(c);
            view.setEGLContextClientVersion(3);
            view.setEGLContextFactory(new BackgroundContext());
            view.setEGLConfigChooser(8, 8, 8, 0, 0, 0);
            view.setPreserveEGLContextOnPause(true);
            view.setRenderer(renderer);
            renderer.afterSwap = view::queueEvent;
            renderer.remeasure = true;
            view.setRenderMode(GLSurfaceView.RENDERMODE_WHEN_DIRTY);
            pacer = new FramePacer(view);
            sensors = new PhoneSensors(c, this);
            applyOptions();
            Params.prefs(c).registerOnSharedPreferenceChangeListener(this);
            registerReceiver(powerReceiver, new IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED));
        }

        /** Applique réglages et options au moteur de rendu. */
        private void applyOptions() {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            boolean saving = params.saver && pm != null && pm.isPowerSaveMode();
            renderer.setParams(params.uniforms());
            renderer.quality = params.quality;
            renderer.lowPower = saving;
            int fps = saving ? (params.fps <= 0 ? 20 : Math.min(params.fps, 20)) : params.fps;
            renderer.fps = fps;
            pacer.setFps(fps);
            updateSensors();
            updateParallax();
        }

        private void updateSensors() {
            if (visible && params.gyro && params.parallax > 0.01f && !renderer.lowPower) sensors.start();
            else sensors.stop();
        }

        private void updateParallax() {
            float sx = params.scroll ? scrollX * 0.5f : 0f;
            renderer.tiltX = Math.max(-1f, Math.min(1f, gyroX * params.parallax + sx));
            renderer.tiltY = Math.max(-1f, Math.min(1f, gyroY * params.parallax));
        }

        @Override
        public void onTilt(float x, float y) {
            gyroX = x;
            gyroY = y;
            updateParallax();
        }

        @Override
        public void onVisibilityChanged(boolean v) {
            super.onVisibilityChanged(v);
            visible = v;
            if (view == null) return;
            if (v) {                                   // rien ne tourne quand le fond est caché
                view.onResume();
                pacer.start();
                Updater.checkInBackground(BlackHoleWallpaperService.this);   // au plus toutes les 12 h
            } else {
                pacer.stop();
                view.onPause();
            }
            updateSensors();
        }

        @Override
        public void onOffsetsChanged(float xOffset, float yOffset, float xStep, float yStep, int xPixels, int yPixels) {
            scrollX = (xOffset - 0.5f) * 2f;
            updateParallax();
        }

        @Override
        public void onSharedPreferenceChanged(SharedPreferences p, String key) {
            if (!"stamp".equals(key)) return;          // une seule mise à jour par enregistrement
            params.load(BlackHoleWallpaperService.this, true);
            applyOptions();
            if (Build.VERSION.SDK_INT >= 27) notifyColorsChanged();
        }

        @Override
        public WallpaperColors onComputeColors() {
            if (Build.VERSION.SDK_INT < 27) return null;
            float[] a = params.col("c2"), b = params.col("c3");
            return new WallpaperColors(Color.valueOf(a[0] * 0.8f, a[1] * 0.8f, a[2] * 0.8f),
                    Color.valueOf(b[0] * 0.6f, b[1] * 0.6f, b[2] * 0.6f), Color.valueOf(0.02f, 0.02f, 0.03f));
        }

        @Override
        public void onDestroy() {
            ENGINES.merge(BlackHoleWallpaperService.this.getClass().getName(), -1, Integer::sum);
            Params.prefs(BlackHoleWallpaperService.this).unregisterOnSharedPreferenceChangeListener(this);
            try {
                unregisterReceiver(powerReceiver);
            } catch (IllegalArgumentException ignored) {
                // déjà retiré
            }
            if (pacer != null) pacer.stop();
            if (sensors != null) sensors.stop();
            if (view != null) view.destroy();
            view = null;
            super.onDestroy();
        }
    }
}
