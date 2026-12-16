package com.blackhole.wallpaper;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.DashPathEffect;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.text.TextPaint;
import android.text.TextUtils;
import android.view.View;

/** Vignette d'un modèle : image aux coins arrondis, anneau de sélection, nom en dessous. */
final class ThumbView extends View {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final TextPaint textPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();
    private final Matrix matrix = new Matrix();
    private Bitmap bitmap;
    private BitmapShader shader;
    private String name = "";
    private boolean selected, plus;
    private int accent = 0xFFFFB45A;

    ThumbView(Context c) {
        super(c);
        textPaint.setTextSize(Ui.sp(c, 12.5f));
        textPaint.setTextAlign(Paint.Align.CENTER);
        textPaint.setTypeface(Ui.REGULAR);
        setFocusable(true);
        setClickable(true);
    }

    void set(Bitmap b, String name) {
        bitmap = b;
        shader = null;
        this.name = name;
        setContentDescription(name);
        invalidate();
    }

    /** Case « Enregistrer » : contour en pointillés et signe plus. */
    void setPlus(String label) {
        plus = true;
        name = label;
        setContentDescription(label);
    }

    void setSelectedRing(boolean on, int color) {
        selected = on;
        accent = color;
        invalidate();
    }

    @Override
    protected void onMeasure(int wSpec, int hSpec) {
        setMeasuredDimension(Ui.dp(104), Ui.dp(104 * 1.5f + 28));
    }

    @Override
    protected void onDraw(Canvas c) {
        float in = Ui.dpf(4), rad = Ui.dpf(10);
        rect.set(in, in, getWidth() - in, in + (getWidth() - 2 * in) * 1.5f);
        paint.setStyle(Paint.Style.FILL);
        paint.setPathEffect(null);
        if (bitmap != null) {
            if (shader == null) {
                shader = new BitmapShader(bitmap, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
                float k = Math.max(rect.width() / bitmap.getWidth(), rect.height() / bitmap.getHeight());
                matrix.setScale(k, k);
                matrix.postTranslate(rect.left + (rect.width() - bitmap.getWidth() * k) / 2f,
                        rect.top + (rect.height() - bitmap.getHeight() * k) / 2f);
                shader.setLocalMatrix(matrix);
            }
            paint.setShader(shader);
            c.drawRoundRect(rect, rad, rad, paint);
            paint.setShader(null);
        } else if (plus) {
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(Ui.dpf(1.5f));
            paint.setColor(Ui.ASH);
            paint.setPathEffect(new DashPathEffect(new float[]{Ui.dpf(5), Ui.dpf(5)}, 0f));
            c.drawRoundRect(rect, rad, rad, paint);
            paint.setPathEffect(null);
            paint.setColor(Ui.INK);
            paint.setStrokeWidth(Ui.dpf(2));
            float cx = rect.centerX(), cy = rect.centerY(), a = Ui.dpf(11);
            c.drawLine(cx - a, cy, cx + a, cy, paint);
            c.drawLine(cx, cy - a, cx, cy + a, paint);
        } else {
            paint.setColor(Ui.LINE);
            c.drawRoundRect(rect, rad, rad, paint);
        }
        if (selected || isPressed()) {
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(Ui.dpf(2));
            paint.setColor(selected ? accent : Ui.ASH);
            float o = Ui.dpf(3);
            rect.inset(-o, -o);
            c.drawRoundRect(rect, rad + o, rad + o, paint);
            rect.inset(o, o);
        }
        textPaint.setColor(selected ? Ui.INK : Ui.ASH);
        CharSequence s = TextUtils.ellipsize(name, textPaint, getWidth() - Ui.dpf(4), TextUtils.TruncateAt.END);
        c.drawText(s, 0, s.length(), getWidth() / 2f, rect.bottom + Ui.dpf(19), textPaint);
    }

    @Override
    protected void drawableStateChanged() {
        super.drawableStateChanged();
        invalidate();
    }
}
