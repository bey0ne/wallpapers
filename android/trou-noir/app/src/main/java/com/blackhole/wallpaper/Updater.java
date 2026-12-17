package com.blackhole.wallpaper;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * Mises à jour. Chaque version de Trou Noir est publiée sur GitHub (étiquette trou-noir-vX.Y, avec son APK) :
 * l'app lit la liste publique des versions, télécharge l'APK de la plus récente, vérifie son empreinte SHA-256,
 * puis le confie à l'installateur d'Android, qui demande l'accord de l'utilisateur. Rien n'est envoyé.
 */
final class Updater {
    private static final String TAG = "TrouNoir";
    static final String REPO = "bey0ne/wallpapers";
    private static final String API = "https://api.github.com/repos/" + REPO + "/releases?per_page=30";
    private static final String TAG_PREFIX = "trou-noir-v";
    private static final String CHANNEL = "updates";
    private static final int NOTIFY_AVAILABLE = 1, NOTIFY_CONFIRM = 2;
    static final String EXTRA_SHOW = "com.blackhole.wallpaper.extra.SHOW_UPDATE";
    static final long APP_INTERVAL = 6L * 3600_000L;            // l'app regarde au plus toutes les 6 h
    static final long WALLPAPER_INTERVAL = 12L * 3600_000L;     // le fond d'écran, au plus toutes les 12 h
    private static final long RETRY_AFTER = 30L * 60_000L;      // après un échec (hors ligne), 30 min de pause

    /** Une version publiée : numéro, adresse et taille de l'APK, empreinte SHA-256 (vide si GitHub ne la donne pas), notes. */
    static final class Release {
        final String version, url, sha256, notes;
        final long size;

        Release(String version, String url, long size, String sha256, String notes) {
            this.version = version;
            this.url = url;
            this.size = size;
            this.sha256 = sha256;
            this.notes = notes;
        }
    }

    /** Avancement d'un téléchargement. */
    interface Progress {
        void onProgress(long done, long total);
    }

    /** Le fichier reçu n'est pas celui qui a été publié (incomplet ou abîmé en route). */
    static final class BadFileException extends IOException {
        BadFileException(String what) { super(what); }
    }

    /** Résultat d'une installation, transmis à l'écran de l'app s'il est ouvert. */
    interface Listener {
        void onInstallResult(int status);
    }

    static volatile Listener listener;
    private static volatile boolean checking;

    private Updater() { }

    private static SharedPreferences prefs(Context c) { return Params.prefs(c); }

    static boolean autoCheck(Context c) { return prefs(c).getBoolean("upd.auto", true); }

    static void setAutoCheck(Context c, boolean on) { prefs(c).edit().putBoolean("upd.auto", on).apply(); }

    static boolean notifyOn(Context c) { return prefs(c).getBoolean("upd.notify", true); }

    static void setNotify(Context c, boolean on) { prefs(c).edit().putBoolean("upd.notify", on).apply(); }

    static boolean canNotify(Context c) {
        return Build.VERSION.SDK_INT < 33
                || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    static String installedVersion(Context c) {
        try {
            String v = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName;
            return v == null ? "0" : v;
        } catch (PackageManager.NameNotFoundException e) {
            return "0";
        }
    }

    /** Compare deux numéros de version chiffre par chiffre : 2.10 vient après 2.9. */
    static int compare(String a, String b) {
        String[] x = a.split("\\."), y = b.split("\\.");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int p = i < x.length ? number(x[i]) : 0, q = i < y.length ? number(y[i]) : 0;
            if (p != q) return Integer.compare(p, q);
        }
        return 0;
    }

    private static int number(String s) {
        try {
            return Integer.parseInt(s.trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
        con.setConnectTimeout(15_000);
        con.setReadTimeout(30_000);
        con.setInstanceFollowRedirects(true);           // l'APK est servi par une adresse de redirection
        con.setRequestProperty("User-Agent", "TrouNoir-Android");
        return con;
    }

    private static String readText(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16 * 1024];
        for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    /** La version de Trou Noir la plus récente publiée, ou null. Bloquant : jamais sur le fil de l'interface. */
    static Release fetchLatest() throws IOException {
        HttpURLConnection con = open(API);
        con.setRequestProperty("Accept", "application/vnd.github+json");
        con.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
        try {
            int code = con.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) throw new IOException("GitHub : " + code);
            JSONArray list = new JSONArray(readText(con.getInputStream()));
            Release best = null;
            for (int i = 0; i < list.length(); i++) {
                JSONObject r = list.getJSONObject(i);
                if (r.optBoolean("draft") || r.optBoolean("prerelease")) continue;
                String tag = r.optString("tag_name", "");
                if (!tag.startsWith(TAG_PREFIX)) continue;               // le dépôt publie aussi d'autres fonds
                String version = tag.substring(TAG_PREFIX.length());
                if (!version.matches("\\d+(\\.\\d+)*")) continue;
                JSONArray assets = r.optJSONArray("assets");
                if (assets == null) continue;
                for (int j = 0; j < assets.length(); j++) {
                    JSONObject a = assets.getJSONObject(j);
                    if (!a.optString("name", "").endsWith(".apk") || !"uploaded".equals(a.optString("state", ""))) continue;
                    String digest = a.isNull("digest") ? "" : a.optString("digest", "");
                    if (best == null || compare(version, best.version) > 0) {
                        best = new Release(version, a.optString("browser_download_url", ""), a.optLong("size", 0),
                                digest.startsWith("sha256:") ? digest.substring(7) : "",
                                r.isNull("body") ? "" : r.optString("body", ""));
                    }
                    break;
                }
            }
            return best;
        } catch (JSONException e) {
            throw new IOException(e);
        } finally {
            con.disconnect();
        }
    }

    /** Vérifie maintenant (bloquant) et retient le résultat : la version plus récente que celle installée, ou null. */
    static Release check(Context c) throws IOException {
        Release r;
        try {
            r = fetchLatest();
        } catch (IOException e) {
            prefs(c).edit().putLong("upd.tried", System.currentTimeMillis()).apply();
            throw e;
        }
        SharedPreferences.Editor e = prefs(c).edit().putLong("upd.checked", System.currentTimeMillis());
        if (r != null && compare(r.version, installedVersion(c)) > 0) {
            e.putString("upd.version", r.version).putString("upd.url", r.url).putLong("upd.size", r.size)
                    .putString("upd.sha", r.sha256).putString("upd.notes", r.notes);
        } else {
            e.remove("upd.version");
            r = null;
        }
        e.apply();
        return r;
    }

    /** La version disponible trouvée à la dernière vérification, si elle est encore plus récente que celle installée. */
    static Release known(Context c) {
        SharedPreferences p = prefs(c);
        String v = p.getString("upd.version", null);
        if (v == null || compare(v, installedVersion(c)) <= 0) return null;
        return new Release(v, p.getString("upd.url", ""), p.getLong("upd.size", 0), p.getString("upd.sha", ""),
                p.getString("upd.notes", ""));
    }

    static long lastCheck(Context c) { return prefs(c).getLong("upd.checked", 0); }

    /** Faut-il vérifier de nouveau ? Au plus une fois par intervalle, et pas juste après un échec. */
    static boolean due(Context c, long interval) {
        long now = System.currentTimeMillis();
        long checked = prefs(c).getLong("upd.checked", 0), tried = prefs(c).getLong("upd.tried", 0);
        if (now >= tried && now - tried < RETRY_AFTER) return false;
        return now < checked || now - checked >= interval;
    }

    /** Télécharge l'APK dans le cache de l'app (bloquant), puis vérifie sa taille et son empreinte SHA-256. */
    static File download(Context c, Release r, Progress progress) throws IOException {
        File dir = new File(c.getCacheDir(), "update");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("cache");
        File part = new File(dir, "TrouNoir-" + r.version + ".part"), apk = new File(dir, "TrouNoir-" + r.version + ".apk");
        MessageDigest md;
        try {
            md = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
        HttpURLConnection con = open(r.url);
        try {
            int code = con.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) throw new IOException("GitHub : " + code);
            long total = con.getContentLengthLong();
            if (total <= 0) total = r.size;
            long done = 0;
            byte[] buf = new byte[64 * 1024];
            try (InputStream in = con.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                for (int n; (n = in.read(buf)) > 0; ) {
                    out.write(buf, 0, n);
                    md.update(buf, 0, n);
                    done += n;
                    progress.onProgress(done, total);
                }
            }
            if (r.size > 0 && done != r.size) {
                delete(part);
                throw new BadFileException("taille " + done + " au lieu de " + r.size);
            }
            if (!r.sha256.isEmpty() && !hex(md.digest()).equalsIgnoreCase(r.sha256)) {
                delete(part);
                throw new BadFileException("empreinte");
            }
            delete(apk);
            if (!part.renameTo(apk)) throw new IOException("cache");
            return apk;
        } finally {
            con.disconnect();
        }
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder(b.length * 2);
        for (byte x : b) s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }

    private static void delete(File f) {
        if (f.exists() && !f.delete()) f.deleteOnExit();
    }

    /** Efface les APK déjà téléchargés (la version est installée, ou une plus récente l'a remplacée). */
    static void clearDownloads(Context c) {
        File[] files = new File(c.getCacheDir(), "update").listFiles();
        if (files != null) for (File f : files) delete(f);
    }

    /**
     * Confie l'APK à l'installateur d'Android, qui affiche sa propre demande de confirmation. Le résultat revient à
     * InstallReceiver, qui n'est accessible qu'au système (non exporté).
     */
    static void install(Context c, File apk) throws IOException {
        PackageInstaller installer = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        sp.setAppPackageName(c.getPackageName());
        sp.setSize(apk.length());
        int id = installer.createSession(sp);
        try (PackageInstaller.Session s = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = s.openWrite("base.apk", 0, apk.length())) {
                byte[] buf = new byte[64 * 1024];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                s.fsync(out);
            }
            prefs(c).edit().putInt("upd.session", id).apply();
            Intent result = new Intent(c, InstallReceiver.class);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(c, id, result, flags).getIntentSender());
        } catch (IOException | RuntimeException e) {
            try {
                installer.abandonSession(id);
            } catch (RuntimeException ignored) {
                // session déjà close
            }
            throw e;
        }
    }

    static boolean expectedSession(Context c, int id) { return id != -1 && prefs(c).getInt("upd.session", -2) == id; }

    private static NotificationManager channel(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, c.getString(R.string.upd_channel),
                    NotificationManager.IMPORTANCE_DEFAULT));
        }
        return nm;
    }

    /** Prévient d'une nouvelle version par une notification, une seule fois par version. */
    static void notifyAvailable(Context c, Release r) {
        if (!notifyOn(c) || !canNotify(c) || r.version.equals(prefs(c).getString("upd.notified", ""))) return;
        NotificationManager nm = channel(c);
        if (nm == null) return;
        Intent open = new Intent(c, MainActivity.class).putExtra(EXTRA_SHOW, true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, 1, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        nm.notify(NOTIFY_AVAILABLE, new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_update)
                .setContentTitle(c.getString(R.string.upd_available, r.version))
                .setContentText(c.getString(R.string.upd_notif_text))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build());
        prefs(c).edit().putString("upd.notified", r.version).apply();
    }

    /** L'app est passée en arrière-plan pendant l'installation : la confirmation d'Android attend dans une notification. */
    static void notifyConfirm(Context c, Intent confirm) {
        NotificationManager nm = channel(c);
        if (nm == null || !canNotify(c)) return;
        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(c, 2, confirm, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        nm.notify(NOTIFY_CONFIRM, new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_update)
                .setContentTitle(c.getString(R.string.upd_confirm_title))
                .setContentText(c.getString(R.string.upd_confirm_text))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build());
    }

    static void cancelNotifications(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        nm.cancel(NOTIFY_AVAILABLE);
        nm.cancel(NOTIFY_CONFIRM);
    }

    /** Depuis le fond d'écran : vérifie en arrière-plan (au plus toutes les 12 h) et prévient par une notification. */
    static void checkInBackground(Context context) {
        Context c = context.getApplicationContext();
        if (!autoCheck(c) || !due(c, WALLPAPER_INTERVAL) || checking) return;
        checking = true;
        new Thread(() -> {
            try {
                Release r = check(c);
                if (r != null) notifyAvailable(c, r);
            } catch (IOException e) {
                Log.d(TAG, "mise à jour : " + e.getMessage());   // hors ligne : nouvel essai plus tard
            } finally {
                checking = false;
            }
        }, "trou-noir-maj").start();
    }
}
