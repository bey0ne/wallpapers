package com.blackhole.wallpaper;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.view.View;

/** Le cadre de l'aperçu réduit : arrondit ses coins et l'entoure d'un filet. Invisible en plein écran. */
final class FrameView extends View {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();
    private final RectF rect = new RectF();
    private float strength;

    FrameView(Context c) { super(c); }

    /** @param strength 1 : aperçu réduit, 0 : plein écran */
    void set(RectF r, float strength) {
        rect.set(r);
        this.strength = strength;
        invalidate();
    }

    @Override
    protected void onDraw(Canvas c) {
        if (strength <= 0.01f) return;
        float rad = Ui.dpf(16) * strength;
        path.reset();
        path.setFillType(Path.FillType.EVEN_ODD);
        path.addRect(rect.left - 2f, rect.top - 2f, rect.right + 2f, rect.bottom + 2f, Path.Direction.CW);
        path.addRoundRect(rect, rad, rad, Path.Direction.CW);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(Color.BLACK);
        c.drawPath(path, paint);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(Ui.dpf(1));
        paint.setColor(Ui.alpha(Color.WHITE, Math.round(0x30 * strength)));
        c.drawRoundRect(rect, rad, rad, paint);
    }
}
