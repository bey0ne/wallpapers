package com.blackhole.wallpaper;

import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.os.Build;

/**
 * Réponse de l'installateur d'Android à une mise à jour. Non exporté : seul le système peut l'appeler, avec la
 * session ouverte par l'app. Il faut d'abord montrer la demande de confirmation d'Android, puis le résultat.
 */
public class InstallReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        int session = i.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
        if (!Updater.expectedSession(c, session)) return;
        int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = Build.VERSION.SDK_INT >= 33 ? i.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                    : legacyIntent(i);
            if (confirm == null || !fromSystem(c, confirm)) return;
            confirm.setFlags(confirm.getFlags() & ~(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION));
            if (MainActivity.visible) {
                try {
                    c.startActivity(new Intent(confirm).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    return;
                } catch (ActivityNotFoundException | SecurityException ignored) {
                    // l'écran de l'app vient de se fermer : la notification prend le relais
                }
            }
            Updater.notifyConfirm(c, confirm);
            return;
        }
        Updater.Listener l = Updater.listener;
        if (l != null) l.onInstallResult(status);
    }

    @SuppressWarnings("deprecation")
    private static Intent legacyIntent(Intent i) {
        return i.getParcelableExtra(Intent.EXTRA_INTENT);
    }

    /** La demande de confirmation doit venir de l'installateur du système, pas d'une autre app. */
    private static boolean fromSystem(Context c, Intent confirm) {
        PackageManager pm = c.getPackageManager();
        ComponentName target = confirm.resolveActivity(pm);
        if (target == null) return false;
        try {
            ApplicationInfo ai = pm.getApplicationInfo(target.getPackageName(), 0);
            return (ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }
}
