package com.blackhole.wallpaper;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.util.TypedValue;
import android.widget.TextView;

/** Le style de l'interface : noir pur, texte blanc chaud, et un accent pris sur la couleur du disque. */
final class Ui {
    static final int INK = 0xFFF3EFE9;      // texte : le blanc chaud du cœur du disque
    static final int ASH = 0xFF96939D;      // texte secondaire
    static final int LINE = 0x26FFFFFF;     // filets, pistes des curseurs

    static final Typeface LIGHT = Typeface.create("sans-serif-light", Typeface.NORMAL);
    static final Typeface REGULAR = Typeface.create("sans-serif", Typeface.NORMAL);
    static final Typeface MEDIUM = Typeface.create("sans-serif-medium", Typeface.NORMAL);

    private static float density = 1f;

    private Ui() { }

    static void init(Context c) { density = c.getResources().getDisplayMetrics().density; }

    static int dp(float v) { return Math.round(v * density); }

    static float dpf(float v) { return v * density; }

    static float sp(Context c, float v) {
        return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, v, c.getResources().getDisplayMetrics());
    }

    static TextView text(Context c, float sizeSp, int color, Typeface tf) {
        TextView t = new TextView(c);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp);
        t.setTextColor(color);
        t.setTypeface(tf);
        t.setIncludeFontPadding(false);
        return t;
    }

    static GradientDrawable shape(int fill, float radiusDp, int stroke) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(fill);
        g.setCornerRadius(dpf(radiusDp));
        if (stroke != 0) g.setStroke(Math.max(1, dp(1)), stroke);
        return g;
    }

    /** Retour visuel au toucher, par-dessus un fond éventuel. */
    static Drawable ripple(Drawable content, float radiusDp) {
        return new RippleDrawable(ColorStateList.valueOf(0x40FFFFFF), content, shape(Color.WHITE, radiusDp, 0));
    }

    static int alpha(int color, int a) { return (color & 0x00FFFFFF) | (a << 24); }

    /** Noir ou blanc, selon ce qui se lit le mieux sur ce fond. */
    static int onColor(int bg) {
        double l = 0.2126 * Math.pow(Color.red(bg) / 255.0, 2.2) + 0.7152 * Math.pow(Color.green(bg) / 255.0, 2.2)
                + 0.0722 * Math.pow(Color.blue(bg) / 255.0, 2.2);
        return l > 0.30 ? Color.BLACK : Color.WHITE;
    }

    /** Couleur d'écran correspondant à une couleur de lumière (valeurs linéaires). */
    static int display(float[] lin) { return Color.rgb(enc(lin[0]), enc(lin[1]), enc(lin[2])); }

    private static int enc(float v) {
        return Math.round(255f * (float) Math.pow(Math.max(0f, Math.min(1f, v)), 1.0 / 2.2));
    }

    /** L'inverse : la lumière correspondant à une couleur d'écran. */
    static void linear(int color, float[] out) {
        out[0] = (float) Math.pow(Color.red(color) / 255.0, 2.2);
        out[1] = (float) Math.pow(Color.green(color) / 255.0, 2.2);
        out[2] = (float) Math.pow(Color.blue(color) / 255.0, 2.2);
    }
}
