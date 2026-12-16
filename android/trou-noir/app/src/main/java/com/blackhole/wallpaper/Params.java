package com.blackhole.wallpaper;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.Random;

/** Les réglages : valeurs du modèle en cours (nombres et couleurs) et options de l'app. */
final class Params {
    static final String PREFS = "blackhole2";
    /** Préfixe des clés de la version appliquée. */
    private static final String APPLIED = "a.";
    /** Cadrage : conservé quand on change de modèle si l'utilisateur le demande. */
    static final String[] FRAMING = {"posX", "posY", "size", "tilt", "roll"};

    static final class Preset {
        String id, name, tag;
        boolean user;
        final HashMap<String, float[]> v = new HashMap<>();
    }

    private static HashMap<String, float[]> defaults;
    private static ArrayList<Preset> builtin;

    final HashMap<String, float[]> v = new HashMap<>();
    String presetId = "interstellar";
    int quality = 0;          // 0 automatique, 1 éco, 2 équilibré, 3 élevé, 4 ultra
    int fps = 20;             // 0 = cadence de l'écran
    boolean gyro = true;
    boolean scroll = true;
    boolean saver = true;
    float parallax = 0.6f;

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** Charge les modèles fournis avec l'app (une seule fois). */
    static synchronized void ensure(Context c) {
        if (defaults != null) return;
        HashMap<String, float[]> d = new HashMap<>();
        ArrayList<Preset> list = new ArrayList<>();
        try {
            JSONObject root = new JSONObject(readAsset(c, "presets.json"));
            readValues(root.getJSONObject("defaults"), d);
            JSONArray arr = root.getJSONArray("presets");
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                Preset p = new Preset();
                p.id = o.getString("id");
                p.name = o.getString("name");
                p.tag = o.optString("tag", "");
                copy(d, p.v);
                readValues(o.getJSONObject("p"), p.v);
                list.add(p);
            }
        } catch (IOException | JSONException e) {
            throw new IllegalStateException("presets.json illisible", e);
        }
        defaults = d;
        builtin = list;
    }

    static ArrayList<Preset> builtin() { return builtin; }

    static Preset find(Context c, String id) {
        for (Preset p : builtin) if (p.id.equals(id)) return p;
        for (Preset p : userPresets(c)) if (p.id.equals(id)) return p;
        return null;
    }

    static String readAsset(Context c, String name) throws IOException {
        try (InputStream in = c.getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }

    private static void readValues(JSONObject o, HashMap<String, float[]> into) throws JSONException {
        Iterator<String> it = o.keys();
        while (it.hasNext()) {
            String k = it.next();
            Object x = o.get(k);
            if (x instanceof JSONArray) {
                JSONArray a = (JSONArray) x;
                float[] f = new float[a.length()];
                for (int i = 0; i < f.length; i++) f[i] = (float) a.getDouble(i);
                into.put(k, f);
            } else if (x instanceof Number) {
                into.put(k, new float[]{((Number) x).floatValue()});
            }
        }
    }

    private static JSONObject writeValues(HashMap<String, float[]> from) throws JSONException {
        JSONObject o = new JSONObject();
        for (Map.Entry<String, float[]> e : from.entrySet()) {
            float[] f = e.getValue();
            if (f.length == 1) {
                o.put(e.getKey(), (double) f[0]);
            } else {
                JSONArray a = new JSONArray();
                for (float x : f) a.put((double) x);
                o.put(e.getKey(), a);
            }
        }
        return o;
    }

    static void copy(HashMap<String, float[]> src, HashMap<String, float[]> dst) {
        for (Map.Entry<String, float[]> e : src.entrySet()) dst.put(e.getKey(), e.getValue().clone());
    }

    // ------------------------------------------------------------------------------------------ valeurs

    float get(String k) {
        float[] f = v.get(k);
        return f == null ? 0f : f[0];
    }

    void set(String k, float x) {
        float[] f = v.get(k);
        if (f == null || f.length != 1) v.put(k, new float[]{x}); else f[0] = x;
    }

    float[] col(String k) {
        float[] f = v.get(k);
        if (f == null || f.length != 3) {
            f = new float[]{0f, 0f, 0f};
            v.put(k, f);
        }
        return f;
    }

    static float def(String k) {
        float[] f = defaults.get(k);
        return f == null ? 0f : f[0];
    }

    void apply(Preset p, boolean keepFraming) {
        HashMap<String, float[]> keep = new HashMap<>();
        if (keepFraming) for (String k : FRAMING) if (v.containsKey(k)) keep.put(k, v.get(k).clone());
        v.clear();
        copy(defaults, v);
        copy(p.v, v);
        v.putAll(keep);
        presetId = p.id;
    }

    /** Valeurs prêtes pour les shaders : « tilt » devient l'uniforme « uTilt ». */
    HashMap<String, float[]> uniforms() {
        HashMap<String, float[]> u = new HashMap<>();
        for (Map.Entry<String, float[]> e : v.entrySet()) {
            String k = e.getKey();
            u.put("u" + Character.toUpperCase(k.charAt(0)) + k.substring(1), e.getValue().clone());
        }
        u.put("uCenter", new float[]{get("posX"), get("posY")});
        return u;
    }

    /** La couleur du disque, à pleine luminosité : c'est l'accent de l'interface. */
    int accent() {
        float[] c = col("c2");
        float m = Math.max(0.001f, Math.max(c[0], Math.max(c[1], c[2])));
        return Ui.display(new float[]{c[0] / m, c[1] / m, c[2] / m});
    }

    /** Vrai si les valeurs sont exactement celles de ce modèle. */
    boolean sameAs(Preset p) {
        for (Map.Entry<String, float[]> e : p.v.entrySet()) {
            float[] a = e.getValue(), b = v.get(e.getKey());
            if (b == null || a.length != b.length) return false;
            for (int i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1e-4f) return false;
        }
        return true;
    }

    // ------------------------------------------------------------------------------------- persistance

    /** Réglages en cours dans l'app (brouillon). */
    void load(Context c) { load(c, false); }

    /**
     * applied = true : la version appliquée, celle que dessine le fond d'écran. Elle ne change qu'avec
     * « Appliquer » (avant la 2.2, l'app n'avait qu'une version : on la reprend en attendant).
     */
    void load(Context c, boolean applied) {
        ensure(c);
        SharedPreferences p = prefs(c);
        String k = applied && p.contains(APPLIED + "values") ? APPLIED : "";
        v.clear();
        copy(defaults, v);
        presetId = p.getString(k + "preset", "interstellar");
        Preset base = find(c, presetId);
        if (base != null) copy(base.v, v);
        String s = p.getString(k + "values", null);
        if (s != null) {
            try {
                readValues(new JSONObject(s), v);
            } catch (JSONException ignored) {
                // réglages illisibles : on garde le modèle de base
            }
        }
        quality = p.getInt(k + "quality", 0);
        // Version 2.1 : 20 images par seconde par défaut. L'ancien défaut (30) passe à 20, un autre choix reste.
        int old = p.getInt(k + "fps", 30);
        fps = p.contains(k + "fps2") ? p.getInt(k + "fps2", 20) : old == 30 ? 20 : old;
        gyro = p.getBoolean(k + "gyro", true);
        scroll = p.getBoolean(k + "scroll", true);
        saver = p.getBoolean(k + "saver", true);
        parallax = p.getFloat(k + "parallax", 0.6f);
    }

    /** Garde le brouillon (le fond d'écran n'en tient pas compte). */
    void save(Context c) {
        write(prefs(c).edit(), "").apply();
    }

    /** « Appliquer » : le brouillon devient la version du fond d'écran, qui se met à jour. */
    void publish(Context c) {
        SharedPreferences.Editor e = write(prefs(c).edit(), "");
        write(e, APPLIED).putString(APPLIED + "sig", signature()).putLong("stamp", System.nanoTime()).apply();
    }

    /** Le brouillon diffère-t-il de ce que montre le fond d'écran ? */
    boolean differsFromApplied(Context c) {
        SharedPreferences p = prefs(c);
        return p.contains(APPLIED + "sig") && !signature().equals(p.getString(APPLIED + "sig", ""));
    }

    private String signature() {
        try {
            return writeValues(v) + "|" + presetId + "|" + quality + "|" + fps + "|" + gyro + "|" + scroll + "|" + saver + "|" + parallax;
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private SharedPreferences.Editor write(SharedPreferences.Editor e, String k) {
        try {
            return e.putString(k + "values", writeValues(v).toString())
                    .putString(k + "preset", presetId)
                    .putInt(k + "quality", quality)
                    .putInt(k + "fps2", fps)
                    .putBoolean(k + "gyro", gyro)
                    .putBoolean(k + "scroll", scroll)
                    .putBoolean(k + "saver", saver)
                    .putFloat(k + "parallax", parallax);
        } catch (JSONException ex) {
            throw new IllegalStateException(ex);
        }
    }

    // ---------------------------------------------------------------------------------- mes créations

    static ArrayList<Preset> userPresets(Context c) {
        ArrayList<Preset> list = new ArrayList<>();
        String s = prefs(c).getString("user", null);
        if (s == null) return list;
        try {
            JSONArray arr = new JSONArray(s);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                Preset p = new Preset();
                p.id = o.getString("id");
                p.name = o.getString("name");
                p.tag = "";
                p.user = true;
                copy(defaults, p.v);
                readValues(o.getJSONObject("v"), p.v);
                list.add(p);
            }
        } catch (JSONException ignored) {
            // liste illisible : on repart d'une liste vide
        }
        return list;
    }

    static void saveUserPresets(Context c, ArrayList<Preset> list) {
        try {
            JSONArray arr = new JSONArray();
            for (Preset p : list) {
                JSONObject o = new JSONObject();
                o.put("id", p.id);
                o.put("name", p.name);
                o.put("v", writeValues(p.v));
                arr.put(o);
            }
            prefs(c).edit().putString("user", arr.toString()).apply();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    Preset snapshot(String name) {
        Preset p = new Preset();
        p.id = "u" + System.currentTimeMillis();
        p.name = name;
        p.tag = "";
        p.user = true;
        copy(v, p.v);
        return p;
    }

    // --------------------------------------------------------------------------------------- surprise

    private static float[] hsv(float h, float s, float val) {
        int c = Color.HSVToColor(new float[]{((h % 360f) + 360f) % 360f, s, val});
        return new float[]{Color.red(c) / 255f, Color.green(c) / 255f, Color.blue(c) / 255f};
    }

    /** Un trou noir tiré au hasard, mais toujours harmonieux. */
    void randomize(Random r) {
        v.clear();
        copy(defaults, v);
        float h = r.nextFloat() * 360f;
        float spread = 20f + r.nextFloat() * 50f;
        v.put("c1", hsv(h + spread * 0.4f, 0.10f + 0.12f * r.nextFloat(), 1f));
        v.put("c2", hsv(h, 0.80f + 0.2f * r.nextFloat(), 1f));
        v.put("c3", hsv(h - spread, 0.92f, 0.5f + 0.3f * r.nextFloat()));
        v.put("neb1", hsv(h + 140f + 60f * r.nextFloat(), 0.85f, 0.42f));
        v.put("neb2", hsv(h - 100f - 60f * r.nextFloat(), 0.8f, 0.5f));
        v.put("jetCol", hsv(h + 180f, 0.45f, 1f));
        set("tilt", (r.nextBoolean() ? 1f : -1f) * (5f + 40f * r.nextFloat() * r.nextFloat()));
        set("roll", -32f + 64f * r.nextFloat());
        set("size", 0.65f + 0.5f * r.nextFloat());
        set("posY", 0.05f + 0.12f * r.nextFloat());
        set("outer", 7f + 11f * r.nextFloat());
        set("thick", 0.2f + 0.8f * r.nextFloat());
        set("turb", 0.65f + 0.35f * r.nextFloat());
        set("doppler", 0.35f * r.nextFloat());
        set("dust", r.nextFloat());
        set("sparks", 0.8f * r.nextFloat() * r.nextFloat());
        set("speed", (r.nextFloat() < 0.25f ? -1f : 1f) * (0.5f + 0.8f * r.nextFloat()));
        boolean nebula = r.nextFloat() < 0.45f;
        set("nebula", nebula ? 0.4f + 0.6f * r.nextFloat() : 0f);
        set("milky", nebula ? 0.2f * r.nextFloat() : 0.3f + 0.6f * r.nextFloat());
        set("jets", r.nextFloat() < 0.18f ? 0.5f + 0.5f * r.nextFloat() : 0f);
        set("skyYaw", 360f * r.nextFloat());
        set("skyPitch", -20f + 40f * r.nextFloat());
        set("skyRoll", -70f + 140f * r.nextFloat());
        set("glow", 0.45f + 0.35f * r.nextFloat());
        presetId = "";
    }
}
