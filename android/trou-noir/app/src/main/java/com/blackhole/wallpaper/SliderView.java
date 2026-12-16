package com.blackhole.wallpaper;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Shader;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.SeekBar;

/**
 * Curseur de réglage : nom et valeur au-dessus, piste fine en dessous. Deux touches rapides rétablissent la
 * valeur du modèle (repérée par un petit trait). Sans nom, c'est une barre de couleur (dégradé).
 */
final class SliderView extends View {
    interface Listener {
        void onStart();
        void onChange(float value);
    }

    interface Format {
        String of(float value);
    }

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final int slop;
    private String label;
    private Format format;
    private Listener listener;
    private float min, max = 1f, value, def;
    private boolean hasDefault, dragging;
    private int accent = 0xFFFFB45A;
    private int[] gradient;
    private Shader shader;
    private float downX, downY, grab;
    private long lastTap;

    SliderView(Context c) {
        super(c);
        slop = ViewConfiguration.get(c).getScaledTouchSlop();
        paint.setStrokeCap(Paint.Cap.ROUND);
        textPaint.setTextSize(Ui.sp(c, 14.5f));
        textPaint.setTypeface(Ui.REGULAR);
        textPaint.setFontFeatureSettings("tnum");
        setFocusable(true);
    }

    void setup(String label, float min, float max, Format format) {
        this.label = label;
        this.min = min;
        this.max = max;
        this.format = format;
        setContentDescription(label);
    }

    void setListener(Listener l) { listener = l; }

    void setAccent(int color) {
        accent = color;
        invalidate();
    }

    void setDefault(float v) {
        def = Math.max(min, Math.min(max, v));
        hasDefault = true;
        invalidate();
    }

    void setValue(float v) {
        v = Math.max(min, Math.min(max, v));
        if (v != value) {
            value = v;
            invalidate();
        }
    }

    /** Barre de couleur : la piste devient un dégradé. */
    void setGradient(int[] colors) {
        gradient = colors;
        shader = null;
        invalidate();
    }

    private float x0() { return Ui.dpf(11); }

    private float x1() { return getWidth() - Ui.dpf(11); }

    private float thumbX() { return x0() + (value - min) / (max - min) * (x1() - x0()); }

    @Override
    protected void onMeasure(int wSpec, int hSpec) {
        setMeasuredDimension(getDefaultSize(Ui.dp(200), wSpec), Ui.dp(label != null ? 58 : 40));
    }

    @Override
    protected void onSizeChanged(int w, int h, int ow, int oh) { shader = null; }

    @Override
    protected void onDraw(Canvas c) {
        float x0 = x0(), x1 = x1(), tx = thumbX();
        float cy = label != null ? Ui.dpf(42) : Ui.dpf(20);
        paint.setStyle(Paint.Style.STROKE);
        if (gradient != null) {
            if (shader == null) shader = new LinearGradient(x0, 0, x1, 0, gradient, null, Shader.TileMode.CLAMP);
            paint.setShader(shader);
            paint.setStrokeWidth(Ui.dpf(12));
            c.drawLine(x0, cy, x1, cy, paint);
            paint.setShader(null);
            paint.setStrokeWidth(Ui.dpf(1));
            paint.setColor(0x80000000);
            c.drawCircle(tx, cy, Ui.dpf(11.5f), paint);
            paint.setStrokeWidth(Ui.dpf(3));
            paint.setColor(Ui.INK);
            c.drawCircle(tx, cy, Ui.dpf(9.5f), paint);
        } else {
            paint.setStrokeWidth(Ui.dpf(3));
            paint.setColor(Ui.LINE);
            c.drawLine(x0, cy, x1, cy, paint);
            float origin = (min < 0f && max > 0f) ? x0 - min / (max - min) * (x1 - x0) : x0;
            paint.setColor(accent);
            c.drawLine(origin, cy, tx, cy, paint);
            if (hasDefault) {
                float dx = x0 + (def - min) / (max - min) * (x1 - x0);
                paint.setStrokeWidth(Ui.dpf(1.5f));
                paint.setColor(Ui.ASH);
                c.drawLine(dx, cy - Ui.dpf(10), dx, cy - Ui.dpf(6), paint);
            }
            paint.setStyle(Paint.Style.FILL);
            if (dragging || isFocused()) {
                paint.setColor(Ui.alpha(accent, 0x48));
                c.drawCircle(tx, cy, Ui.dpf(16), paint);
            }
            paint.setColor(Ui.INK);
            c.drawCircle(tx, cy, Ui.dpf(dragging ? 8.5f : 7f), paint);
        }
        if (label != null) {
            float base = Ui.dpf(21);
            textPaint.setTextAlign(Paint.Align.LEFT);
            textPaint.setColor(Ui.INK);
            c.drawText(label, x0 - Ui.dpf(9), base, textPaint);
            if (format != null) {
                textPaint.setTextAlign(Paint.Align.RIGHT);
                textPaint.setColor(dragging ? Ui.INK : Ui.ASH);
                c.drawText(format.of(value), x1 + Ui.dpf(9), base, textPaint);
            }
        }
    }

    private void moveTo(float x) {
        float x0 = x0(), x1 = x1();
        float t = Math.max(0f, Math.min(1f, (x - x0) / (x1 - x0)));
        float v = min + t * (max - min);
        if (gradient == null) {                       // crans : valeur du modèle, et zéro
            float snap = Ui.dpf(5) / (x1 - x0) * (max - min);
            if (hasDefault && Math.abs(v - def) < snap) v = def;
            else if (min < 0f && max > 0f && Math.abs(v) < snap) v = 0f;
        }
        commit(v);
    }

    private void commit(float v) {
        v = Math.max(min, Math.min(max, v));
        if (v == value) return;
        value = v;
        invalidate();
        if (listener != null) listener.onChange(v);
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        float x = e.getX(), y = e.getY();
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: {
                downX = x;
                downY = y;
                dragging = false;
                float tx = thumbX();
                grab = Math.abs(x - tx) < Ui.dpf(26) ? tx - x : 0f;    // pris par le bouton : aucun saut
                return true;
            }
            case MotionEvent.ACTION_MOVE:
                if (!dragging && Math.abs(x - downX) > slop && Math.abs(x - downX) > Math.abs(y - downY)) {
                    dragging = true;
                    getParent().requestDisallowInterceptTouchEvent(true);
                    if (listener != null) listener.onStart();
                }
                if (dragging) moveTo(x + grab);
                return true;
            case MotionEvent.ACTION_UP:
                if (dragging) {
                    dragging = false;
                    invalidate();
                } else if (Math.abs(x - downX) <= slop && Math.abs(y - downY) <= slop) {
                    long now = SystemClock.uptimeMillis();
                    if (listener != null) listener.onStart();
                    if (hasDefault && now - lastTap < 330) {
                        lastTap = 0;
                        commit(def);
                    } else {
                        lastTap = now;
                        moveTo(x);
                    }
                    performClick();
                }
                return true;
            case MotionEvent.ACTION_CANCEL:
                dragging = false;
                invalidate();
                return true;
            default:
                return super.onTouchEvent(e);
        }
    }

    @Override
    public boolean performClick() { return super.performClick(); }

    private void nudge(float direction) {
        if (listener != null) listener.onStart();
        commit(value + direction * (max - min) / 40f);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) {
            nudge(keyCode == KeyEvent.KEYCODE_DPAD_LEFT ? -1f : 1f);
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public CharSequence getAccessibilityClassName() { return SeekBar.class.getName(); }

    @Override
    public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(info);
        info.setRangeInfo(AccessibilityNodeInfo.RangeInfo.obtain(AccessibilityNodeInfo.RangeInfo.RANGE_TYPE_FLOAT, min, max, value));
        if (format != null) info.setText(format.of(value));
        info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD);
        info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD);
    }

    @Override
    public boolean performAccessibilityAction(int action, Bundle args) {
        if (action == AccessibilityNodeInfo.ACTION_SCROLL_FORWARD || action == AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD) {
            nudge(action == AccessibilityNodeInfo.ACTION_SCROLL_FORWARD ? 1f : -1f);
            return true;
        }
        return super.performAccessibilityAction(action, args);
    }
}
