package com.blackhole.wallpaper;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.view.Surface;
import android.view.WindowManager;

/**
 * Parallaxe : quand on incline le téléphone, la caméra tourne légèrement autour du trou noir.
 * Gyroscope si le téléphone en a un, sinon accéléromètre. Les capteurs ne tournent que fond visible.
 */
final class PhoneSensors implements SensorEventListener {
    interface Listener { void onTilt(float x, float y); }

    private static final float GAIN = 2.6f;        // un cinquième de tour = parallaxe maximale
    private static final float RETURN_S = 3.0f;    // retour au centre en quelques secondes

    private final SensorManager sm;
    private final WindowManager wm;
    private final Sensor gyro, accel;
    private final Listener listener;
    private boolean running;
    private long last;
    private float x, y, baseX, baseY;
    private boolean hasBase;

    PhoneSensors(Context c, Listener l) {
        sm = (SensorManager) c.getSystemService(Context.SENSOR_SERVICE);
        wm = (WindowManager) c.getSystemService(Context.WINDOW_SERVICE);
        gyro = sm == null ? null : sm.getDefaultSensor(Sensor.TYPE_GYROSCOPE);
        accel = sm == null ? null : sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        listener = l;
    }

    void start() {
        if (running || sm == null) return;
        Sensor s = gyro != null ? gyro : accel;
        if (s == null) return;
        running = true;
        last = 0;
        hasBase = false;
        sm.registerListener(this, s, 33_000);            // une trentaine de mesures par seconde suffit
    }

    void stop() {
        if (!running) return;
        running = false;
        sm.unregisterListener(this);
        x = 0;
        y = 0;
        listener.onTilt(0, 0);
    }

    @Override
    public void onSensorChanged(SensorEvent e) {
        float ax = e.values[0], ay = e.values[1];
        @SuppressWarnings("deprecation")
        int rot = wm == null ? Surface.ROTATION_0 : wm.getDefaultDisplay().getRotation();
        float sx, sy;                              // axes du téléphone ramenés à ceux de l'écran
        if (rot == Surface.ROTATION_90) { sx = -ay; sy = ax; }
        else if (rot == Surface.ROTATION_180) { sx = -ax; sy = -ay; }
        else if (rot == Surface.ROTATION_270) { sx = ay; sy = -ax; }
        else { sx = ax; sy = ay; }

        float dt = last == 0 ? 0f : Math.min(0.1f, (e.timestamp - last) * 1e-9f);
        last = e.timestamp;
        if (e.sensor.getType() == Sensor.TYPE_GYROSCOPE) {
            // sx : rotation autour de l'axe horizontal de l'écran, sy : autour de l'axe vertical
            float k = (float) Math.exp(-dt / RETURN_S);
            x = clamp((x + sy * dt * GAIN) * k);
            y = clamp((y + sx * dt * GAIN) * k);
        } else {
            float tx = sx / SensorManager.GRAVITY_EARTH, ty = sy / SensorManager.GRAVITY_EARTH;
            if (!hasBase) { baseX = tx; baseY = ty; hasBase = true; }
            float a = Math.min(1f, dt / RETURN_S);
            baseX += (tx - baseX) * a;
            baseY += (ty - baseY) * a;
            float f = Math.min(1f, dt * 10f);
            x += (clamp((baseX - tx) * 3f) - x) * f;
            y += (clamp((ty - baseY) * 3f) - y) * f;
        }
        listener.onTilt(x, y);
    }

    private static float clamp(float v) { return Math.max(-1f, Math.min(1f, v)); }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) { }
}
