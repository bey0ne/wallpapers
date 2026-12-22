package com.blackhole.wallpaper;

import android.Manifest;
import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.WallpaperInfo;
import android.app.WallpaperManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.RectF;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.InsetDrawable;
import android.net.Uri;
import android.opengl.GLSurfaceView;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.InputType;
import android.text.format.DateUtils;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.animation.DecelerateInterpolator;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Locale;
import java.util.Random;
import java.util.function.IntConsumer;

/** L'écran de l'app : aperçu en direct du trou noir, réglages, et le bouton qui l'applique en fond d'écran. */
public class MainActivity extends Activity implements PhoneSensors.Listener {
    private static final int F_PCT = 0, F_SIGNED = 1, F_DEG = 2, F_NUM = 3, F_DPS = 4;
    private static final int MATCH = ViewGroup.LayoutParams.MATCH_PARENT, WRAP = ViewGroup.LayoutParams.WRAP_CONTENT;

    private static final class Spec {
        final String key;
        final int label, fmt;
        final float min, max;

        Spec(String key, int label, float min, float max, int fmt) {
            this.key = key;
            this.label = label;
            this.min = min;
            this.max = max;
            this.fmt = fmt;
        }
    }

    private static final Spec[] FRAMING = {
            new Spec("size", R.string.p_size, 0.3f, 2.2f, F_PCT),
            new Spec("posX", R.string.p_pos_x, -1f, 1f, F_SIGNED),
            new Spec("posY", R.string.p_pos_y, -1f, 1f, F_SIGNED),
            new Spec("tilt", R.string.p_tilt, -89f, 89f, F_DEG),
            new Spec("roll", R.string.p_roll, -180f, 180f, F_DEG),
            new Spec("azimuth", R.string.p_azimuth, -180f, 180f, F_DEG),
            new Spec("drift", R.string.p_drift, -3f, 3f, F_DPS),
    };
    private static final Spec[] DISK = {
            new Spec("outer", R.string.p_outer, 4.5f, 26f, F_NUM),
            new Spec("inner", R.string.p_inner, 1.6f, 6f, F_NUM),
            new Spec("thick", R.string.p_thick, 0f, 1.5f, F_PCT),
            new Spec("speed", R.string.p_speed, -2.5f, 2.5f, F_SIGNED),
            new Spec("turb", R.string.p_turb, 0f, 1f, F_PCT),
            new Spec("dust", R.string.p_dust, 0f, 1.2f, F_PCT),
            new Spec("sparks", R.string.p_sparks, 0f, 1f, F_PCT),
            new Spec("doppler", R.string.p_doppler, 0f, 1f, F_PCT),
    };
    private static final Spec[] LIGHT = {
            new Spec("disk", R.string.p_disk, 0f, 2f, F_PCT),
            new Spec("exposure", R.string.p_exposure, 0.3f, 2.5f, F_PCT),
            new Spec("glow", R.string.p_glow, 0f, 1.5f, F_PCT),
            new Spec("glowSize", R.string.p_glow_size, 0f, 1f, F_PCT),
            new Spec("heat", R.string.p_heat, 0f, 1.2f, F_PCT),
            new Spec("ring", R.string.p_ring, 0f, 1.5f, F_PCT),
            new Spec("lens", R.string.p_lens, 0f, 1.25f, F_PCT),
            new Spec("jets", R.string.p_jets, 0f, 1.5f, F_PCT),
            new Spec("contrast", R.string.p_contrast, 0f, 1f, F_PCT),
            new Spec("sat", R.string.p_sat, 0f, 1.6f, F_PCT),
            new Spec("hue", R.string.p_hue, -180f, 180f, F_DEG),
            new Spec("vignette", R.string.p_vignette, 0f, 1f, F_PCT),
            new Spec("grain", R.string.p_grain, 0f, 1f, F_PCT),
    };
    private static final Spec[] SKY = {
            new Spec("stars", R.string.p_stars, 0f, 1.5f, F_PCT),
            new Spec("milky", R.string.p_milky, 0f, 1.5f, F_PCT),
            new Spec("nebula", R.string.p_nebula, 0f, 1.5f, F_PCT),
            new Spec("skyYaw", R.string.p_sky_yaw, -180f, 180f, F_DEG),
            new Spec("skyPitch", R.string.p_sky_pitch, -90f, 90f, F_DEG),
            new Spec("skyRoll", R.string.p_sky_roll, -180f, 180f, F_DEG),
    };
    /** Couleurs : clé, nom, et luminosité maximale proposée (dans « max »). */
    private static final Spec[] COLORS = {
            new Spec("c1", R.string.c_core, 0f, 1f, 0),
            new Spec("c2", R.string.c_mid, 0f, 1f, 0),
            new Spec("c3", R.string.c_edge, 0f, 1f, 0),
            new Spec("neb1", R.string.c_neb1, 0f, 1f, 0),
            new Spec("neb2", R.string.c_neb2, 0f, 1f, 0),
            new Spec("jetCol", R.string.c_jets, 0f, 1f, 0),
            new Spec("bg", R.string.c_bg, 0f, 0.55f, 0),
    };
    private static final int[] TABS = {R.string.tab_models, R.string.tab_framing, R.string.tab_disk, R.string.tab_light,
            R.string.tab_sky, R.string.tab_colors, R.string.tab_options};
    private static final int[] FPS = {20, 30, 60};

    private interface Toggle {
        void set(boolean on);
    }

    private static final class Snapshot {
        final HashMap<String, float[]> values = new HashMap<>();
        String presetId;
        int quality, fps;                     // les options aussi : reprendre le fond d'écran peut les changer
        boolean gyro, scroll, saver;
        float parallax;
    }

    private final Params p = new Params();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ArrayDeque<Snapshot> undo = new ArrayDeque<>();
    private final ArrayList<Runnable> refreshers = new ArrayList<>();
    private final ArrayList<Runnable> tinters = new ArrayList<>();
    private final HashMap<String, Bitmap> thumbs = new HashMap<>();
    private final RectF mini = new RectF(), current = new RectF();
    private final Random random = new Random();

    private BlackHoleRenderer renderer;
    private GLSurfaceView gl;
    private FramePacer pacer;
    private PhoneSensors sensors;

    private FrameLayout root;
    private FrameView frame;
    private LinearLayout sheet, tabsRow, bar, titleCard;
    private HorizontalScrollView tabsScroll;
    private ScrollView page;
    private TextView title, tagline, applyBtn, hint, errorView, infoView;
    private ImageView toggleBtn, undoBtn;

    private int tab, accent, insetLeft, insetTop, insetRight, insetBottom, touchSlop;
    private boolean expanded = true, keepFraming, active, landscape, resumed;
    private String chosen;                    // le service gardé par Android comme fond d'écran (chosenService)
    private int twinTry;                      // jumeau activé par apply : 1 en attendant le retour dans l'app, 2 ensuite (hideTwin)
    private float anim;                       // 0 : réglages ouverts (aperçu réduit), 1 : plein écran
    private ValueAnimator animator;
    private Params.Preset base;               // le modèle dont partent les réglages en cours
    private String baseId;

    // gestes sur l'aperçu
    private int gCount;
    private float gLastX, gLastY, gLastDist, gLastAngle, gDownX, gDownY;
    private boolean gMoved, gUndo;
    private int gMode;                        // deux doigts : 0 indécis, 1 pincer et pivoter, 2 incliner
    private float gAccScale, gAccDy, gSize0;
    private double gAccTurn;

    private final Runnable saver = () -> p.save(this);

    // mises à jour (voir Updater)
    static volatile boolean visible;          // l'écran de l'app est affiché : InstallReceiver peut montrer la confirmation
    private static final int REQ_NOTIF = 7;
    private Updater.Release update;           // version plus récente que celle installée, ou null
    private int updPhase;                     // 0 rien en cours, 1 téléchargement, 2 installation
    private int updProgress;                  // téléchargement, en %
    private String updError;                  // dernier échec à afficher, ou null
    private boolean updChecking, updAwaitPermission;
    private LinearLayout updBanner;
    private TextView updText, updAction, updClose, updStatus, updButton;
    private View updLine, updRest;
    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            tick();
            handler.postDelayed(this, 1000);
        }
    };

    // ------------------------------------------------------------------------------------------ cycle de vie

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Ui.init(this);
        p.load(this);
        // Mise à jour depuis la 2.1 : le fond d'écran montrait les réglages de l'app, ils deviennent la version appliquée.
        if (!Params.prefs(this).contains("a.values")) p.publish(this);
        keepFraming = Params.prefs(this).getBoolean("keepFraming", false);
        accent = p.accent();
        touchSlop = ViewConfiguration.get(this).getScaledTouchSlop();
        if (state != null) {
            tab = state.getInt("tab", 0);
            expanded = state.getBoolean("expanded", true);
            anim = expanded ? 0f : 1f;
        }

        Window w = getWindow();
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
        } else {
            w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        if (Build.VERSION.SDK_INT >= 29) {
            w.setNavigationBarContrastEnforced(false);
            w.setStatusBarContrastEnforced(false);
        }

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        // Réglages d'essai, lus seulement par une version de débogage (adb) :
        // « --ez nofloat true » force le rendu 10 bits des puces sans cibles flottantes,
        // « --ez fullsky true » charge la photo du ciel en pleine définition quelle que soit la mémoire.
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (debuggable && getIntent().hasExtra("nofloat")) {
            Params.prefs(this).edit().putBoolean("debugNoFloat", getIntent().getBooleanExtra("nofloat", false)).apply();
        }
        if (debuggable && getIntent().hasExtra("fullsky")) {
            Params.prefs(this).edit().putBoolean("debugFullSky", getIntent().getBooleanExtra("fullsky", false)).apply();
        }
        renderer = new BlackHoleRenderer(this);
        renderer.forceFallback = debuggable && Params.prefs(this).getBoolean("debugNoFloat", false);
        renderer.forceFullSky = debuggable && Params.prefs(this).getBoolean("debugFullSky", false);
        gl = new GLSurfaceView(this);
        gl.setEGLContextClientVersion(3);
        gl.setEGLConfigChooser(8, 8, 8, 0, 0, 0);
        gl.setPreserveEGLContextOnPause(false);          // en arrière-plan, l'app rend sa mémoire graphique
        gl.setRenderer(renderer);
        renderer.afterSwap = gl::queueEvent;
        gl.setRenderMode(GLSurfaceView.RENDERMODE_WHEN_DIRTY);
        gl.setOnTouchListener((v, e) -> onPreviewTouch(e));
        gl.setContentDescription(getString(R.string.preview));
        root.addView(gl, new FrameLayout.LayoutParams(MATCH, MATCH));
        pacer = new FramePacer(gl);
        sensors = new PhoneSensors(this, this);

        frame = new FrameView(this);
        root.addView(frame, new FrameLayout.LayoutParams(MATCH, MATCH));

        buildTitleCard();
        buildSheet();
        buildBar();
        buildOverlays();

        root.setOnApplyWindowInsetsListener((v, in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                insetLeft = i.left;
                insetTop = i.top;
                insetRight = i.right;
                insetBottom = i.bottom;
            } else {
                insetLeft = in.getSystemWindowInsetLeft();
                insetTop = in.getSystemWindowInsetTop();
                insetRight = in.getSystemWindowInsetRight();
                insetBottom = in.getSystemWindowInsetBottom();
            }
            layoutAll();
            return in;
        });
        root.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            if (r - l != or - ol || b - t != ob - ot) layoutAll();
        });
        setContentView(root);

        selectTab(tab);
        applyOptions();
        renderer.setParams(p.uniforms());
        updateTitle();
        tintChrome();

        update = Updater.known(this);
        if (update == null) Updater.clearDownloads(this);
        Updater.listener = status -> handler.post(() -> onInstallResult(status));
        renderUpdate();
        handleUpdateIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleUpdateIntent(intent);
    }

    @Override
    protected void onStart() {
        super.onStart();
        visible = true;
    }

    @Override
    protected void onStop() {
        visible = false;
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        Updater.listener = null;
        super.onDestroy();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putInt("tab", tab);
        out.putBoolean("expanded", expanded);
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        gl.onResume();
        pacer.start();
        updateSensors();
        chosen = chosenService();
        if (twinTry == 1) twinTry = 2;
        hideTwin();
        active = isActive();
        updateApplyButton();
        if (chosen != null && !active) toast(R.string.stopped_toast);
        handler.removeCallbacks(ticker);
        handler.post(ticker);
        if (updAwaitPermission) {                // retour du réglage « installer des applis » : on continue
            updAwaitPermission = false;
            if (getPackageManager().canRequestPackageInstalls()) startDownload();
        }
        if (Updater.autoCheck(this) && updPhase == 0 && Updater.due(this, Updater.APP_INTERVAL)) checkNow(false);
        renderUpdate();
    }

    @Override
    protected void onPause() {
        resumed = false;
        handler.removeCallbacks(ticker);
        flushSave();
        pacer.stop();
        sensors.stop();
        gl.onPause();
        super.onPause();
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        root.post(this::layoutAll);
    }

    // ------------------------------------------------------------------------------------------- construction

    private void buildTitleCard() {
        titleCard = new LinearLayout(this);
        titleCard.setOrientation(LinearLayout.VERTICAL);
        title = Ui.text(this, 27, Ui.INK, Ui.LIGHT);
        title.setShadowLayer(Ui.dpf(10), 0, 0, Color.BLACK);
        tagline = Ui.text(this, 14, Ui.INK, Ui.REGULAR);
        tagline.setAlpha(0.78f);
        tagline.setShadowLayer(Ui.dpf(8), 0, 0, Color.BLACK);
        titleCard.addView(title, new LinearLayout.LayoutParams(WRAP, WRAP));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(WRAP, WRAP);
        lp.topMargin = Ui.dp(5);
        titleCard.addView(tagline, lp);
        root.addView(titleCard, new FrameLayout.LayoutParams(WRAP, WRAP, Gravity.BOTTOM | Gravity.START));
    }

    private void buildSheet() {
        sheet = new LinearLayout(this);
        sheet.setOrientation(LinearLayout.VERTICAL);
        sheet.setBackgroundColor(Color.BLACK);
        sheet.setClickable(true);                         // les touches ne traversent pas jusqu'à l'aperçu

        tabsScroll = new HorizontalScrollView(this);
        tabsScroll.setHorizontalScrollBarEnabled(false);
        tabsScroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        tabsRow = new LinearLayout(this);
        tabsRow.setPadding(Ui.dp(8), 0, Ui.dp(8), 0);
        for (int i = 0; i < TABS.length; i++) {
            final int index = i;
            LinearLayout cell = new LinearLayout(this);
            cell.setOrientation(LinearLayout.VERTICAL);
            cell.setGravity(Gravity.CENTER_HORIZONTAL);
            cell.setBackground(Ui.ripple(null, 12));
            TextView t = Ui.text(this, 15.5f, Ui.ASH, Ui.REGULAR);
            t.setText(TABS[i]);
            t.setGravity(Gravity.CENTER);
            t.setPadding(Ui.dp(13), 0, Ui.dp(13), 0);
            cell.addView(t, new LinearLayout.LayoutParams(WRAP, Ui.dp(46)));
            View mark = new View(this);
            cell.addView(mark, new LinearLayout.LayoutParams(Ui.dp(22), Ui.dp(2)));
            cell.setOnClickListener(v -> selectTab(index));
            tabsRow.addView(cell, new LinearLayout.LayoutParams(WRAP, WRAP));
        }
        tabsScroll.addView(tabsRow);
        sheet.addView(tabsScroll, new LinearLayout.LayoutParams(MATCH, WRAP));

        View rule = new View(this);
        rule.setBackgroundColor(Ui.LINE);
        sheet.addView(rule, new LinearLayout.LayoutParams(MATCH, Math.max(1, Ui.dp(0.75f))));

        page = new ScrollView(this);
        page.setVerticalScrollBarEnabled(false);
        page.setVerticalFadingEdgeEnabled(true);
        page.setFadingEdgeLength(Ui.dp(18));
        sheet.addView(page, new LinearLayout.LayoutParams(MATCH, 0, 1f));
        root.addView(sheet, new FrameLayout.LayoutParams(MATCH, MATCH));
    }

    private ImageView iconButton(int icon, int description, View.OnClickListener action) {
        ImageView b = new ImageView(this);
        b.setImageResource(icon);
        b.setColorFilter(Ui.INK);
        b.setScaleType(ImageView.ScaleType.CENTER);
        b.setBackground(Ui.ripple(Ui.shape(0x73000000, 22, 0), 22));
        b.setContentDescription(getString(description));
        b.setTooltipText(getString(description));
        b.setOnClickListener(action);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(Ui.dp(44), Ui.dp(44));
        lp.rightMargin = Ui.dp(8);
        bar.addView(b, lp);
        return b;
    }

    private void buildBar() {
        bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        toggleBtn = iconButton(R.drawable.ic_chevron, expanded ? R.string.hide_settings : R.string.show_settings, v -> toggle());
        undoBtn = iconButton(R.drawable.ic_undo, R.string.undo, v -> undo());
        iconButton(R.drawable.ic_reset, R.string.reset, v -> reset());
        iconButton(R.drawable.ic_dice, R.string.surprise, v -> surprise());
        undoBtn.setAlpha(0.4f);
        bar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
        applyBtn = Ui.text(this, 15.5f, Color.BLACK, Ui.MEDIUM);
        applyBtn.setGravity(Gravity.CENTER);
        applyBtn.setPadding(Ui.dp(24), 0, Ui.dp(24), 0);
        applyBtn.setOnClickListener(v -> apply());
        bar.addView(applyBtn, new LinearLayout.LayoutParams(WRAP, Ui.dp(46)));
        root.addView(bar, new FrameLayout.LayoutParams(MATCH, Ui.dp(70), Gravity.BOTTOM));
    }

    private void buildOverlays() {
        hint = Ui.text(this, 13f, Ui.INK, Ui.REGULAR);
        hint.setText(R.string.first_hint);
        hint.setGravity(Gravity.CENTER);
        hint.setLineSpacing(Ui.dpf(3), 1f);
        hint.setPadding(Ui.dp(16), Ui.dp(10), Ui.dp(16), Ui.dp(10));
        hint.setBackground(Ui.shape(0xD9000000, 14, Ui.LINE));
        hint.setVisibility(Params.prefs(this).getBoolean("hintSeen", false) ? View.GONE : View.VISIBLE);
        root.addView(hint, new FrameLayout.LayoutParams(WRAP, WRAP, Gravity.TOP | Gravity.START));

        errorView = Ui.text(this, 15, Ui.INK, Ui.REGULAR);
        errorView.setGravity(Gravity.CENTER);
        errorView.setLineSpacing(Ui.dpf(4), 1f);
        errorView.setPadding(Ui.dp(28), Ui.dp(28), Ui.dp(28), Ui.dp(28));
        errorView.setVisibility(View.GONE);
        root.addView(errorView, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.TOP));

        // Bandeau des mises à jour, en haut de l'écran : un message, une action, et de quoi le fermer.
        updBanner = new LinearLayout(this);
        updBanner.setOrientation(LinearLayout.VERTICAL);
        updBanner.setBackground(Ui.shape(0xE6000000, 16, Ui.LINE));
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(Ui.dp(16), Ui.dp(6), Ui.dp(4), Ui.dp(6));
        updText = Ui.text(this, 13.5f, Ui.INK, Ui.REGULAR);
        updText.setLineSpacing(Ui.dpf(2.5f), 1f);
        updText.setMaxLines(3);
        updText.setPadding(0, Ui.dp(6), 0, Ui.dp(6));
        updText.setOnClickListener(v -> {
            if (update != null && updPhase == 0 && updError == null) showUpdateDialog();
        });
        row.addView(updText, new LinearLayout.LayoutParams(0, WRAP, 1f));
        updAction = Ui.text(this, 13.5f, Color.BLACK, Ui.MEDIUM);
        updAction.setGravity(Gravity.CENTER);
        updAction.setSingleLine(true);
        updAction.setPadding(Ui.dp(14), 0, Ui.dp(14), 0);
        updAction.setOnClickListener(v -> onBannerAction());
        LinearLayout.LayoutParams al = new LinearLayout.LayoutParams(WRAP, Ui.dp(34));
        al.leftMargin = Ui.dp(10);
        row.addView(updAction, al);
        updClose = Ui.text(this, 21f, Ui.ASH, Ui.LIGHT);
        updClose.setText("\u00D7");
        updClose.setGravity(Gravity.CENTER);
        updClose.setContentDescription(getString(R.string.upd_close));
        updClose.setBackground(Ui.ripple(null, 20));
        updClose.setOnClickListener(v -> onBannerClose());
        row.addView(updClose, new LinearLayout.LayoutParams(Ui.dp(42), Ui.dp(42)));
        updBanner.addView(row, new LinearLayout.LayoutParams(MATCH, WRAP));
        LinearLayout track = new LinearLayout(this);           // avancement du téléchargement
        track.setPadding(Ui.dp(16), 0, Ui.dp(16), Ui.dp(8));
        updLine = new View(this);
        updRest = new View(this);
        updRest.setBackgroundColor(Ui.LINE);
        track.addView(updLine, new LinearLayout.LayoutParams(0, Ui.dp(2), 0f));
        track.addView(updRest, new LinearLayout.LayoutParams(0, Ui.dp(2), 1f));
        updBanner.addView(track, new LinearLayout.LayoutParams(MATCH, WRAP));
        updBanner.setVisibility(View.GONE);
        root.addView(updBanner, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.TOP | Gravity.START));
    }

    // ------------------------------------------------------------------------------------------ mise en page

    /** Place les réglages (en bas, ou à droite en paysage) et calcule le cadre de l'aperçu réduit. */
    private void layoutAll() {
        int w = root.getWidth(), h = root.getHeight();
        if (w == 0 || h == 0) return;
        landscape = w > h;
        int barH = Ui.dp(70), m = Ui.dp(14);
        float areaL, areaT, areaR, areaB;
        FrameLayout.LayoutParams sl, bl;
        if (landscape) {
            int panelW = Math.max(Ui.dp(320), Math.round(w * 0.46f));
            sl = new FrameLayout.LayoutParams(panelW, MATCH, Gravity.END);
            sheet.setPadding(0, insetTop, insetRight, barH + insetBottom);
            bl = new FrameLayout.LayoutParams(panelW, barH, Gravity.BOTTOM | Gravity.END);
            bl.bottomMargin = insetBottom;
            bar.setPadding(Ui.dp(16), 0, Ui.dp(16) + insetRight, 0);
            areaL = insetLeft + m;
            areaR = w - panelW - m;
            areaT = insetTop + m;
            areaB = h - insetBottom - m;
        } else {
            int panelH = Math.max(Ui.dp(300), Math.round(h * 0.39f));
            panelH = Math.min(panelH, h - insetTop - Ui.dp(170));
            sl = new FrameLayout.LayoutParams(MATCH, panelH + insetBottom, Gravity.BOTTOM);
            sheet.setPadding(insetLeft, 0, insetRight, barH + insetBottom);
            bl = new FrameLayout.LayoutParams(MATCH, barH, Gravity.BOTTOM);
            bl.bottomMargin = insetBottom;
            bar.setPadding(Ui.dp(16) + insetLeft, 0, Ui.dp(16) + insetRight, 0);
            areaL = insetLeft + m;
            areaR = w - insetRight - m;
            areaT = insetTop + Ui.dp(8);
            areaB = h - panelH - insetBottom - m;
        }
        sheet.setLayoutParams(sl);
        bar.setLayoutParams(bl);

        FrameLayout.LayoutParams tl = (FrameLayout.LayoutParams) titleCard.getLayoutParams();
        tl.leftMargin = insetLeft + Ui.dp(22);
        tl.bottomMargin = insetBottom + barH + Ui.dp(14);
        titleCard.setLayoutParams(tl);

        float k = Math.min((areaR - areaL) / w, (areaB - areaT) / h);       // mêmes proportions que l'écran
        float mw = w * k, mh = h * k;
        mini.set((areaL + areaR - mw) / 2f, (areaT + areaB - mh) / 2f, (areaL + areaR + mw) / 2f, (areaT + areaB + mh) / 2f);

        int hintMax = Math.min(Ui.dp(340), Math.round(areaR - areaL));
        hint.setMaxWidth(hintMax);
        hint.measure(View.MeasureSpec.makeMeasureSpec(hintMax, View.MeasureSpec.AT_MOST),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        FrameLayout.LayoutParams hl = (FrameLayout.LayoutParams) hint.getLayoutParams();
        hl.leftMargin = Math.round(mini.centerX() - hint.getMeasuredWidth() / 2f);
        hl.topMargin = Math.round(mini.bottom - hint.getMeasuredHeight() - Ui.dp(12));
        hint.setLayoutParams(hl);

        FrameLayout.LayoutParams el = (FrameLayout.LayoutParams) errorView.getLayoutParams();
        el.topMargin = Math.round(mini.top + mini.height() * 0.25f);
        el.width = landscape ? Math.round(areaR) : MATCH;
        errorView.setLayoutParams(el);

        int bw = Math.min(Ui.dp(390), Math.round(landscape ? areaR - areaL : w - insetLeft - insetRight - Ui.dp(24)));
        FrameLayout.LayoutParams ul = (FrameLayout.LayoutParams) updBanner.getLayoutParams();
        ul.width = bw;
        ul.leftMargin = Math.round(landscape ? (areaL + areaR - bw) / 2f : (w - bw) / 2f);
        ul.topMargin = insetTop + Ui.dp(10);
        updBanner.setLayoutParams(ul);

        if (animator == null || !animator.isRunning()) renderer.resFrac = expanded ? k : 1f;
        applyAnim();
    }

    /** Applique l'état de la transition : cadre de l'aperçu, opacité des réglages, titre. */
    private void applyAnim() {
        int w = root.getWidth(), h = root.getHeight();
        if (w == 0 || h == 0) return;
        float t = anim;
        current.set(mini.left * (1 - t), mini.top * (1 - t), mini.right + (w - mini.right) * t, mini.bottom + (h - mini.bottom) * t);
        renderer.view = new float[]{current.left / w, current.top / h, current.width() / w, current.height() / h};
        frame.set(current, 1f - t);
        sheet.setAlpha(1f - t);
        sheet.setTranslationX(landscape ? t * Ui.dp(40) : 0f);
        sheet.setTranslationY(landscape ? 0f : t * Ui.dp(40));
        sheet.setVisibility(t >= 0.999f ? View.GONE : View.VISIBLE);
        titleCard.setAlpha(t);
        titleCard.setVisibility(t <= 0.001f ? View.GONE : View.VISIBLE);
        hint.setAlpha(1f - t);
        toggleBtn.setRotation(180f * t);
        gl.requestRender();
    }

    /** Bascule entre réglages ouverts et plein écran. */
    private void toggle() {
        expanded = !expanded;
        if (animator != null) animator.cancel();
        if (!expanded) renderer.resFrac = 1f;             // le plein écran demande toute la finesse dès le départ
        animator = ValueAnimator.ofFloat(anim, expanded ? 0f : 1f);
        animator.setDuration(320);
        animator.setInterpolator(new DecelerateInterpolator(1.6f));
        animator.addUpdateListener(a -> {
            anim = (float) a.getAnimatedValue();
            applyAnim();
        });
        animator.addListener(new AnimatorListenerAdapter() {
            @Override
            public void onAnimationEnd(Animator a) {
                if (expanded && root.getWidth() > 0) renderer.resFrac = mini.width() / root.getWidth();
            }
        });
        animator.start();
        String d = getString(expanded ? R.string.hide_settings : R.string.show_settings);
        toggleBtn.setContentDescription(d);
        toggleBtn.setTooltipText(d);
    }

    // ------------------------------------------------------------------------------------------------ onglets

    private void selectTab(int index) {
        tab = index;
        for (int i = 0; i < tabsRow.getChildCount(); i++) {
            LinearLayout cell = (LinearLayout) tabsRow.getChildAt(i);
            TextView t = (TextView) cell.getChildAt(0);
            boolean on = i == index;
            t.setTextColor(on ? Ui.INK : Ui.ASH);
            t.setTypeface(on ? Ui.MEDIUM : Ui.REGULAR);
            cell.getChildAt(1).setBackgroundColor(on ? accent : Color.TRANSPARENT);
            cell.setSelected(on);
        }
        View cell = tabsRow.getChildAt(index);
        tabsScroll.post(() -> tabsScroll.smoothScrollTo(Math.max(0, cell.getLeft() - Ui.dp(48)), 0));
        rebuildPage();
        page.scrollTo(0, 0);
    }

    private void rebuildPage() {
        refreshers.clear();
        tinters.clear();
        infoView = null;
        updStatus = null;
        updButton = null;
        View content;
        switch (tab) {
            case 0: content = modelsPage(); break;
            case 1: content = slidersPage(FRAMING, R.string.gesture_hint); break;
            case 2: content = slidersPage(DISK, R.string.slider_hint); break;
            case 3: content = slidersPage(LIGHT, 0); break;
            case 4: content = slidersPage(SKY, 0); break;
            case 5: content = colorsPage(); break;
            default: content = optionsPage(); break;
        }
        page.removeAllViews();
        page.addView(content, new FrameLayout.LayoutParams(MATCH, WRAP));
    }

    private LinearLayout column() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setPadding(Ui.dp(20), Ui.dp(8), Ui.dp(20), Ui.dp(20));
        return c;
    }

    private TextView note(CharSequence text) {
        TextView t = Ui.text(this, 13.5f, Ui.ASH, Ui.REGULAR);
        t.setText(text);
        t.setLineSpacing(Ui.dpf(3.5f), 1f);
        t.setPadding(0, Ui.dp(8), 0, Ui.dp(8));
        return t;
    }

    private TextView heading(int text) {
        TextView t = Ui.text(this, 15.5f, Ui.INK, Ui.MEDIUM);
        t.setText(text);
        t.setPadding(0, Ui.dp(20), 0, Ui.dp(10));
        return t;
    }

    // ------------------------------------------------------------------------------------------------ modèles

    private Params.Preset base() {
        if (!p.presetId.equals(baseId)) {
            baseId = p.presetId;
            base = Params.find(this, baseId);
        }
        return base;
    }

    private Bitmap thumbOf(Params.Preset pr) {
        Bitmap b = thumbs.get(pr.id);
        if (b != null) return b;
        try {
            if (pr.user) {
                File f = new File(new File(getFilesDir(), "thumbs"), pr.id + ".jpg");
                if (f.exists()) b = BitmapFactory.decodeFile(f.getPath());
            } else {
                try (InputStream in = getAssets().open("thumbs/" + pr.id + ".jpg")) {
                    b = BitmapFactory.decodeStream(in);
                }
            }
        } catch (IOException ignored) {
            // pas de vignette : la case reste grise
        }
        if (b != null) thumbs.put(pr.id, b);
        return b;
    }

    private LinearLayout thumbRow(LinearLayout into) {
        HorizontalScrollView hs = new HorizontalScrollView(this);
        hs.setHorizontalScrollBarEnabled(false);
        hs.setClipToPadding(false);
        hs.setPadding(Ui.dp(14), 0, Ui.dp(14), 0);
        LinearLayout row = new LinearLayout(this);
        hs.addView(row);
        into.addView(hs, new LinearLayout.LayoutParams(MATCH, WRAP));
        return row;
    }

    private void addThumb(LinearLayout row, Params.Preset pr) {
        ThumbView t = new ThumbView(this);
        t.set(thumbOf(pr), pr.name);
        Runnable ring = () -> t.setSelectedRing(pr.id.equals(p.presetId), accent);
        ring.run();
        refreshers.add(ring);
        tinters.add(ring);
        t.setOnClickListener(v -> {
            pushUndo();
            p.apply(pr, keepFraming);
            refresh();
            changed();
        });
        if (pr.user) {
            t.setOnLongClickListener(v -> {
                creationMenu(pr);
                return true;
            });
        }
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(WRAP, WRAP);
        lp.rightMargin = Ui.dp(4);
        row.addView(t, lp);
    }

    private View modelsPage() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setPadding(0, Ui.dp(12), 0, Ui.dp(20));
        LinearLayout row = thumbRow(c);
        for (Params.Preset pr : Params.builtin()) addThumb(row, pr);

        TextView h = heading(R.string.my_creations);
        h.setPadding(Ui.dp(20), Ui.dp(18), Ui.dp(20), Ui.dp(10));
        c.addView(h);
        LinearLayout mine = thumbRow(c);
        ThumbView add = new ThumbView(this);
        add.setPlus(getString(R.string.save_creation));
        add.setOnClickListener(v -> saveCreation());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(WRAP, WRAP);
        lp.rightMargin = Ui.dp(4);
        mine.addView(add, lp);
        ArrayList<Params.Preset> list = Params.userPresets(this);
        for (Params.Preset pr : list) addThumb(mine, pr);
        if (!list.isEmpty()) {
            TextView n = note(getString(R.string.creation_hint));
            n.setPadding(Ui.dp(20), Ui.dp(6), Ui.dp(20), 0);
            c.addView(n);
        }

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(Ui.dp(20), Ui.dp(8), Ui.dp(20), 0);
        box.addView(switchRow(R.string.keep_framing, keepFraming, on -> {
            keepFraming = on;
            Params.prefs(this).edit().putBoolean("keepFraming", on).apply();
        }));
        c.addView(box);
        return c;
    }

    /** Affiche une boîte de dialogue aux couleurs de l'app : fond noir, filet, boutons à la couleur du disque. */
    private void show(AlertDialog d) {
        d.show();
        Window w = d.getWindow();
        if (w != null) w.setBackgroundDrawable(new InsetDrawable(Ui.shape(Color.BLACK, 20, 0x40FFFFFF), Ui.dp(28)));
        int[] buttons = {AlertDialog.BUTTON_POSITIVE, AlertDialog.BUTTON_NEGATIVE};
        for (int which : buttons) {
            Button b = d.getButton(which);
            if (b == null) continue;
            b.setAllCaps(false);
            b.setTypeface(Ui.MEDIUM);
            b.setTextSize(15);
            b.setTextColor(which == AlertDialog.BUTTON_POSITIVE ? accent : Ui.ASH);
        }
    }

    private EditText nameField(String text) {
        EditText in = new EditText(this);
        in.setTextColor(Ui.INK);
        in.setBackgroundTintList(ColorStateList.valueOf(accent));
        in.setHighlightColor(Ui.alpha(accent, 0x70));
        in.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        in.setSingleLine(true);
        in.setText(text);
        in.selectAll();
        return in;
    }

    private View padded(View v) {
        FrameLayout wrap = new FrameLayout(this);
        wrap.setPadding(Ui.dp(22), Ui.dp(8), Ui.dp(22), 0);
        wrap.addView(v);
        return wrap;
    }

    private void saveCreation() {
        ArrayList<Params.Preset> list = Params.userPresets(this);
        String fallback = getString(R.string.save_default, list.size() + 1);
        EditText in = nameField(fallback);
        show(new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(R.string.save_title)
                .setView(padded(in))
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save_ok, (d, which) -> {
                    String name = in.getText().toString().trim();
                    Params.Preset pr = p.snapshot(name.isEmpty() ? fallback : name);
                    list.add(0, pr);
                    Params.saveUserPresets(this, list);
                    p.presetId = pr.id;
                    captureThumb(pr);
                    changed();
                    if (tab == 0) rebuildPage();
                    toast(R.string.saved);
                })
                .create());
    }

    /** Vignette d'une création : le même cadrage serré que celles des modèles fournis. */
    private void captureThumb(Params.Preset pr) {
        HashMap<String, float[]> u = p.uniforms();
        u.put("uSize", new float[]{p.get("size") * 1.45f});
        u.put("uCenter", new float[]{0f, 0.03f});
        u.put("uGrain", new float[]{0f});
        renderer.capture(u, bmp -> {
            File dir = new File(getFilesDir(), "thumbs");
            if (dir.mkdirs() || dir.isDirectory()) {
                try (FileOutputStream out = new FileOutputStream(new File(dir, pr.id + ".jpg"))) {
                    bmp.compress(Bitmap.CompressFormat.JPEG, 88, out);
                } catch (IOException ignored) {
                    // la vignette reste en mémoire pour cette session
                }
            }
            runOnUiThread(() -> {
                thumbs.put(pr.id, bmp);
                if (tab == 0 && !isFinishing()) rebuildPage();
            });
        });
        gl.requestRender();
    }

    private void creationMenu(Params.Preset pr) {
        CharSequence[] items = {getString(R.string.rename), getString(R.string.delete)};
        show(new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(pr.name)
                .setItems(items, (d, which) -> {
                    if (which == 0) renameCreation(pr);
                    else confirmDelete(pr);
                })
                .create());
    }

    private void renameCreation(Params.Preset pr) {
        EditText in = nameField(pr.name);
        show(new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(R.string.rename)
                .setView(padded(in))
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.rename, (d, which) -> {
                    String name = in.getText().toString().trim();
                    if (name.isEmpty()) return;
                    ArrayList<Params.Preset> list = Params.userPresets(this);
                    for (Params.Preset x : list) if (x.id.equals(pr.id)) x.name = name;
                    Params.saveUserPresets(this, list);
                    baseId = null;
                    updateTitle();
                    if (tab == 0) rebuildPage();
                })
                .create());
    }

    /** Une suppression est définitive : on la fait confirmer. */
    private void confirmDelete(Params.Preset pr) {
        show(new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(getString(R.string.delete_ask, pr.name))
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.delete, (d, which) -> deleteCreation(pr))
                .create());
    }

    private void deleteCreation(Params.Preset pr) {
        ArrayList<Params.Preset> list = Params.userPresets(this);
        for (int i = list.size() - 1; i >= 0; i--) if (list.get(i).id.equals(pr.id)) list.remove(i);
        Params.saveUserPresets(this, list);
        thumbs.remove(pr.id);
        File f = new File(new File(getFilesDir(), "thumbs"), pr.id + ".jpg");
        if (f.exists() && !f.delete()) f.deleteOnExit();
        baseId = null;
        updateTitle();
        if (tab == 0) rebuildPage();
        toast(R.string.deleted);
    }

    // ------------------------------------------------------------------------------------------ mises à jour

    /** Ouverture depuis la notification « nouvelle version » : montrer ses nouveautés. */
    private void handleUpdateIntent(Intent i) {
        if (i == null || !i.getBooleanExtra(Updater.EXTRA_SHOW, false)) return;
        i.removeExtra(Updater.EXTRA_SHOW);
        Updater.cancelNotifications(this);
        if (update == null) update = Updater.known(this);
        if (update != null && updPhase == 0) showUpdateDialog();
    }

    /** Proposer d'activer les notifications ? Une seule fois, et seulement là où Android le demande (13 et plus). */
    private boolean askNotif() {
        return Build.VERSION.SDK_INT >= 33 && Updater.autoCheck(this) && Updater.notifyOn(this) && !Updater.canNotify(this)
                && !Params.prefs(this).getBoolean("upd.askedNotif", false);
    }

    private void askNotifPermission(boolean fromSwitch) {
        if (Build.VERSION.SDK_INT < 33 || Updater.canNotify(this)) return;
        boolean asked = Params.prefs(this).getBoolean("upd.askedNotif", false);
        Params.prefs(this).edit().putBoolean("upd.askedNotif", true).apply();
        if (fromSwitch && asked && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
            // refusé pour de bon : Android ne redemandera plus, ce choix se change dans ses réglages
            try {
                startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
            } catch (ActivityNotFoundException ignored) {
                // pas d'écran de réglage : rien d'autre à proposer
            }
            return;
        }
        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != REQ_NOTIF) return;
        if (tab == TABS.length - 1) rebuildPage();
        renderUpdate();
    }

    private void onBannerAction() {
        if (updPhase != 0) return;
        if (updError != null) {
            updError = null;
            if (update != null) installUpdate();
            else checkNow(true);
        } else if (update != null) {
            installUpdate();
        } else if (askNotif()) {
            askNotifPermission(false);
        }
        renderUpdate();
    }

    private void onBannerClose() {
        if (updError != null) updError = null;
        else if (update != null) Params.prefs(this).edit().putString("upd.dismissed", update.version).apply();
        else Params.prefs(this).edit().putBoolean("upd.askedNotif", true).apply();
        renderUpdate();
    }

    /** Vérifie maintenant. Une vérification automatique qui échoue (hors ligne) ne dit rien. */
    private void checkNow(boolean manual) {
        if (updChecking || updPhase != 0) return;
        updChecking = true;
        if (manual) updError = null;
        renderUpdate();
        Context app = getApplicationContext();
        new Thread(() -> {
            Updater.Release found = null;
            boolean failed = false;
            try {
                found = Updater.check(app);
            } catch (IOException e) {
                failed = true;
            }
            Updater.Release r = found;
            boolean err = failed;
            handler.post(() -> {
                updChecking = false;
                if (err) {
                    if (manual) updError = getString(R.string.upd_err_net);
                } else {
                    update = r;
                    if (r == null) Updater.clearDownloads(this);
                    if (manual && r == null) toast(R.string.upd_latest);
                }
                renderUpdate();
            });
        }, "trou-noir-maj").start();
    }

    private void showUpdateDialog() {
        if (update == null) return;
        Updater.Release r = update;
        show(new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(getString(R.string.upd_dialog_title, r.version))
                .setMessage(cleanNotes(r.notes))
                .setNegativeButton(R.string.upd_later, (d, which) -> {
                    Params.prefs(this).edit().putString("upd.dismissed", r.version).apply();
                    renderUpdate();
                })
                .setPositiveButton(R.string.upd_install, (d, which) -> installUpdate())
                .create());
    }

    /** Les notes de version sont écrites en Markdown pour GitHub : on en garde le texte. */
    private String cleanNotes(String md) {
        if (md == null || md.trim().isEmpty()) return getString(R.string.upd_notes_default);
        String s = md.replace("\r", "")
                .replaceAll("(?ms)^\\s*\\**Installation\\**\\s*:.*?(?:\\n\\s*\\n|\\z)", "")   // consigne de la page GitHub
                .replaceAll("\\[([^\\]]+)\\]\\([^)]*\\)", "$1")
                .replace("**", "").replace("`", "")
                .replaceAll("(?m)^#+\\s*", "")
                .replaceAll("(?m)^\\s*[-*]\\s+", "\u2022 ")
                .replaceAll("\n{3,}", "\n\n").trim();
        return s.length() > 1400 ? s.substring(0, 1400).trim() + "\u2026" : s;
    }

    /** Installer : Android doit d'abord autoriser Trou Noir à installer des applis (une seule fois). */
    private void installUpdate() {
        if (update == null || updPhase != 0) return;
        if (!getPackageManager().canRequestPackageInstalls()) {
            show(new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                    .setTitle(R.string.upd_allow_title)
                    .setMessage(R.string.upd_allow_text)
                    .setNegativeButton(R.string.cancel, null)
                    .setPositiveButton(R.string.upd_allow_open, (d, which) -> {
                        updAwaitPermission = true;
                        try {
                            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:" + getPackageName())));
                        } catch (ActivityNotFoundException e) {
                            updAwaitPermission = false;
                            updError = getString(R.string.upd_err_install);
                            renderUpdate();
                        }
                    })
                    .create());
            return;
        }
        startDownload();
    }

    private void startDownload() {
        Updater.Release r = update;
        if (r == null || updPhase != 0) return;
        updPhase = 1;
        updProgress = 0;
        updError = null;
        Updater.cancelNotifications(this);
        renderUpdate();
        Context app = getApplicationContext();
        new Thread(() -> {
            int[] shown = {-1};
            File apk;
            try {
                apk = Updater.download(app, r, (done, total) -> {
                    int pct = total > 0 ? (int) Math.min(100, done * 100 / total) : 0;
                    if (pct == shown[0]) return;
                    shown[0] = pct;
                    handler.post(() -> {
                        updProgress = pct;
                        renderUpdate();
                    });
                });
            } catch (Updater.BadFileException e) {
                handler.post(() -> failUpdate(R.string.upd_err_file));
                return;
            } catch (IOException e) {
                handler.post(() -> failUpdate(R.string.upd_err_net));
                return;
            }
            handler.post(() -> {
                updPhase = 2;
                renderUpdate();
            });
            try {
                Updater.install(app, apk);
            } catch (IOException | RuntimeException e) {
                handler.post(() -> failUpdate(R.string.upd_err_install));
            }
        }, "trou-noir-maj").start();
    }

    private void failUpdate(int message) {
        updPhase = 0;
        updError = getString(message);
        renderUpdate();
    }

    /** Résultat de l'installateur d'Android (après sa demande de confirmation). */
    private void onInstallResult(int status) {
        updPhase = 0;
        if (status == PackageInstaller.STATUS_SUCCESS) {
            update = null;
            Updater.clearDownloads(this);
        } else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            toast(R.string.upd_cancelled);
        } else {
            updError = getString(R.string.upd_err_install);
        }
        renderUpdate();
    }

    /** Montre l'état de la mise à jour : bandeau en haut de l'écran, et section des options. */
    private void renderUpdate() {
        if (updBanner == null) return;
        boolean dismissed = update != null && update.version.equals(Params.prefs(this).getString("upd.dismissed", ""));
        String text = null, action = null;
        boolean closable = true, progress = false;
        if (updPhase == 1) {
            text = getString(R.string.upd_downloading, update.version, updProgress);
            closable = false;
            progress = true;
        } else if (updPhase == 2) {
            text = getString(R.string.upd_installing, update.version);
            closable = false;
        } else if (updError != null) {
            text = updError;
            action = getString(R.string.upd_retry);
        } else if (update != null && !dismissed) {
            text = getString(R.string.upd_available, update.version);
            action = getString(R.string.upd_install);
        } else if (askNotif()) {
            text = getString(R.string.upd_ask_notif);
            action = getString(R.string.upd_ask_enable);
        }
        if (text == null) {
            updBanner.setVisibility(View.GONE);
        } else {
            setText(updText, text);
            updAction.setVisibility(action == null ? View.GONE : View.VISIBLE);
            if (action != null) {
                setText(updAction, action);
                updAction.setTextColor(Ui.onColor(accent));
                updAction.setBackground(Ui.ripple(Ui.shape(accent, 17, 0), 17));
            }
            updClose.setVisibility(closable ? View.VISIBLE : View.GONE);
            ((View) updLine.getParent()).setVisibility(progress ? View.VISIBLE : View.GONE);
            if (progress) {
                updLine.setBackgroundColor(accent);
                ((LinearLayout.LayoutParams) updLine.getLayoutParams()).weight = updProgress;
                ((LinearLayout.LayoutParams) updRest.getLayoutParams()).weight = 100 - updProgress;
                ((View) updLine.getParent()).requestLayout();
            }
            updBanner.setVisibility(View.VISIBLE);
        }

        if (updStatus == null || updButton == null) return;
        String status;
        if (updPhase != 0 || updError != null) {
            status = text;
        } else if (updChecking) {
            status = getString(R.string.upd_checking);
        } else if (update != null) {
            status = getString(R.string.upd_available, update.version) + ".";
        } else if (Updater.lastCheck(this) > 0) {
            long t = Updater.lastCheck(this);
            status = System.currentTimeMillis() - t < DateUtils.MINUTE_IN_MILLIS ? getString(R.string.upd_latest_now)
                    : getString(R.string.upd_latest_when, DateUtils.getRelativeDateTimeString(this, t,
                            DateUtils.MINUTE_IN_MILLIS, DateUtils.WEEK_IN_MILLIS, 0));
        } else {
            status = getString(R.string.upd_never);
        }
        setText(updStatus, status);
        boolean install = update != null;
        setText(updButton, install ? getString(R.string.upd_install_version, update.version) : getString(R.string.upd_check_now));
        updButton.setTextColor(install ? Ui.onColor(accent) : Ui.INK);
        updButton.setBackground(Ui.ripple(install ? Ui.shape(accent, 21, 0) : Ui.shape(Color.TRANSPARENT, 21, Ui.LINE), 21));
        boolean enabled = updPhase == 0 && !updChecking;
        updButton.setEnabled(enabled);
        updButton.setAlpha(enabled ? 1f : 0.45f);
    }

    // ----------------------------------------------------------------------------------------------- curseurs

    /** Ramène une valeur dans l'intervalle d'un curseur (un angle complet fait le tour). */
    private static float fit(Spec s, float v) {
        if (s.fmt == F_DEG && s.max - s.min >= 359f) {
            float span = s.max - s.min;
            v = ((v - s.min) % span + span) % span + s.min;
        }
        return Math.max(s.min, Math.min(s.max, v));
    }

    private static String format(int fmt, float v) {
        String s;
        switch (fmt) {
            case F_PCT:
                s = Math.round(v * 100f) + " %";
                break;
            case F_SIGNED: {
                int n = Math.round(v * 100f);
                s = (n > 0 ? "+" : "") + n + " %";
                break;
            }
            case F_DEG:
                s = Math.round(v) + "°";
                break;
            case F_DPS:
                s = String.format(Locale.getDefault(), "%.2f °/s", Math.abs(v) < 0.005f ? 0f : v);
                break;
            default:
                s = String.format(Locale.getDefault(), "%.1f", v);
                break;
        }
        return s.replace('-', '−');
    }

    private SliderView slider(Spec s) {
        SliderView v = new SliderView(this);
        v.setup(getString(s.label), s.min, s.max, x -> format(s.fmt, x));
        v.setAccent(accent);
        Params.Preset b = base();
        float[] d = b == null ? null : b.v.get(s.key);
        v.setDefault(fit(s, d != null ? d[0] : Params.def(s.key)));
        v.setValue(fit(s, p.get(s.key)));
        v.setListener(new SliderView.Listener() {
            @Override
            public void onStart() { pushUndo(); }

            @Override
            public void onChange(float x) {
                p.set(s.key, x);
                changed();
            }
        });
        refreshers.add(() -> v.setValue(fit(s, p.get(s.key))));
        tinters.add(() -> v.setAccent(accent));
        return v;
    }

    private View slidersPage(Spec[] specs, int hintRes) {
        LinearLayout c = column();
        if (hintRes != 0) c.addView(note(getString(hintRes)));
        for (Spec s : specs) c.addView(slider(s), new LinearLayout.LayoutParams(MATCH, WRAP));
        return c;
    }

    // ----------------------------------------------------------------------------------------------- couleurs

    private static int hsv(float h, float s, float v) { return Color.HSVToColor(new float[]{h, s, v}); }

    private SliderView colorBar(int description, float max) {
        SliderView b = new SliderView(this);
        b.setup(null, 0f, max, null);
        b.setContentDescription(getString(description));
        return b;
    }

    private View colorsPage() {
        LinearLayout c = column();
        final View[] open = new View[2];                  // l'éditeur ouvert et sa flèche
        for (Spec s : COLORS) {
            float[] hsv = new float[3];
            Color.colorToHSV(Ui.display(p.col(s.key)), hsv);

            LinearLayout head = new LinearLayout(this);
            head.setGravity(Gravity.CENTER_VERTICAL);
            head.setBackground(Ui.ripple(null, 10));
            View swatch = new View(this);
            GradientDrawable dot = new GradientDrawable();
            dot.setShape(GradientDrawable.OVAL);
            dot.setStroke(Ui.dp(1), Ui.LINE);
            swatch.setBackground(dot);
            head.addView(swatch, new LinearLayout.LayoutParams(Ui.dp(28), Ui.dp(28)));
            TextView name = Ui.text(this, 15, Ui.INK, Ui.REGULAR);
            name.setText(s.label);
            LinearLayout.LayoutParams nl = new LinearLayout.LayoutParams(0, WRAP, 1f);
            nl.leftMargin = Ui.dp(14);
            head.addView(name, nl);
            ImageView arrow = new ImageView(this);
            arrow.setImageResource(R.drawable.ic_chevron);
            arrow.setColorFilter(Ui.ASH);
            head.addView(arrow, new LinearLayout.LayoutParams(Ui.dp(24), Ui.dp(24)));

            LinearLayout editor = new LinearLayout(this);
            editor.setOrientation(LinearLayout.VERTICAL);
            editor.setPadding(0, 0, 0, Ui.dp(10));
            editor.setVisibility(View.GONE);
            SliderView hue = colorBar(R.string.h_hue, 360f);
            SliderView sat = colorBar(R.string.h_sat, 1f);
            SliderView val = colorBar(R.string.h_val, s.max);
            hue.setGradient(new int[]{hsv(0, 1, 1), hsv(60, 1, 1), hsv(120, 1, 1), hsv(180, 1, 1), hsv(240, 1, 1),
                    hsv(300, 1, 1), hsv(360, 1, 1)});
            Runnable sync = () -> {
                float seen = Math.max(hsv[2], 0.4f);
                sat.setGradient(new int[]{hsv(hsv[0], 0f, seen), hsv(hsv[0], 1f, seen)});
                val.setGradient(new int[]{Color.BLACK, hsv(hsv[0], hsv[1], s.max)});
                dot.setColor(Color.HSVToColor(hsv));
                hue.setValue(hsv[0]);
                sat.setValue(hsv[1]);
                val.setValue(hsv[2]);
            };
            sync.run();
            SliderView[] bars = {hue, sat, val};
            for (int i = 0; i < 3; i++) {
                final int channel = i;
                bars[i].setListener(new SliderView.Listener() {
                    @Override
                    public void onStart() { pushUndo(); }

                    @Override
                    public void onChange(float x) {
                        hsv[channel] = x;
                        Ui.linear(Color.HSVToColor(hsv), p.col(s.key));
                        sync.run();
                        changed();
                    }
                });
                editor.addView(bars[i], new LinearLayout.LayoutParams(MATCH, WRAP));
            }
            refreshers.add(() -> {
                Color.colorToHSV(Ui.display(p.col(s.key)), hsv);
                sync.run();
            });

            LinearLayout box = new LinearLayout(this);
            box.setOrientation(LinearLayout.VERTICAL);
            box.addView(head, new LinearLayout.LayoutParams(MATCH, Ui.dp(54)));
            box.addView(editor, new LinearLayout.LayoutParams(MATCH, WRAP));
            head.setOnClickListener(v -> {
                boolean show = editor.getVisibility() != View.VISIBLE;
                if (open[0] != null) {
                    open[0].setVisibility(View.GONE);
                    open[1].setRotation(0f);
                    open[0] = null;
                }
                if (show) {
                    editor.setVisibility(View.VISIBLE);
                    arrow.setRotation(180f);
                    open[0] = editor;
                    open[1] = arrow;
                    page.post(() -> page.smoothScrollTo(0, box.getTop()));
                }
            });
            c.addView(box, new LinearLayout.LayoutParams(MATCH, WRAP));
        }
        return c;
    }

    // ------------------------------------------------------------------------------------------------ options

    private View switchRow(int label, boolean value, Toggle onChange) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(Ui.dp(54));
        row.setBackground(Ui.ripple(null, 10));
        TextView t = Ui.text(this, 15, Ui.INK, Ui.REGULAR);
        t.setText(label);
        t.setLineSpacing(Ui.dpf(3), 1f);
        t.setPadding(0, Ui.dp(8), Ui.dp(16), Ui.dp(8));
        row.addView(t, new LinearLayout.LayoutParams(0, WRAP, 1f));
        Switch sw = new Switch(this);
        sw.setChecked(value);
        sw.setClickable(false);                           // toute la ligne sert de bouton
        Runnable tint = () -> {
            int[][] states = {{android.R.attr.state_checked}, {}};
            sw.setThumbTintList(new ColorStateList(states, new int[]{accent, 0xFFBDBAC2}));
            sw.setTrackTintList(new ColorStateList(states, new int[]{Ui.alpha(accent, 0x8C), 0x4DFFFFFF}));
        };
        tint.run();
        tinters.add(tint);
        row.addView(sw);
        row.setOnClickListener(v -> {
            sw.setChecked(!sw.isChecked());
            onChange.set(sw.isChecked());
        });
        return row;
    }

    private View segmented(String[] labels, int selected, IntConsumer onSelect) {
        LinearLayout box = new LinearLayout(this);
        box.setBackground(Ui.shape(Color.TRANSPARENT, 13, Ui.LINE));
        box.setPadding(Ui.dp(3), Ui.dp(3), Ui.dp(3), Ui.dp(3));
        TextView[] cells = new TextView[labels.length];
        int[] chosen = {selected};
        Runnable paint = () -> {
            for (int i = 0; i < cells.length; i++) {
                boolean on = i == chosen[0];
                cells[i].setTextColor(on ? Ui.INK : Ui.ASH);
                cells[i].setTypeface(on ? Ui.MEDIUM : Ui.REGULAR);
                cells[i].setBackground(Ui.ripple(on ? Ui.shape(Ui.alpha(accent, 0x55), 10, 0) : null, 10));
                cells[i].setSelected(on);
            }
        };
        for (int i = 0; i < labels.length; i++) {
            final int index = i;
            TextView t = Ui.text(this, 13.5f, Ui.ASH, Ui.REGULAR);
            t.setText(labels[i]);
            t.setGravity(Gravity.CENTER);
            t.setSingleLine(true);
            t.setOnClickListener(v -> {
                if (chosen[0] == index) return;
                chosen[0] = index;
                paint.run();
                onSelect.accept(index);
            });
            cells[i] = t;
            box.addView(t, new LinearLayout.LayoutParams(0, Ui.dp(40), 1f));
        }
        paint.run();
        tinters.add(paint);
        return box;
    }

    private View optionsPage() {
        LinearLayout c = column();
        TextView first = heading(R.string.o_quality);
        first.setPadding(0, Ui.dp(8), 0, Ui.dp(10));
        c.addView(first);
        String[] levels = {getString(R.string.q_auto), getString(R.string.q_eco), getString(R.string.q_mid),
                getString(R.string.q_high), getString(R.string.q_ultra)};
        c.addView(segmented(levels, Math.max(0, Math.min(4, p.quality)), i -> {
            p.quality = i;
            optionsChanged();
        }));
        c.addView(note(getString(R.string.o_quality_help)));
        int autoW = Params.prefs(this).getInt("autoW", 0), autoH = Params.prefs(this).getInt("autoH", 0);
        int why = Params.prefs(this).getInt("autoWhy", 0);
        int autoNote = why == 1 ? R.string.o_quality_auto_hot : why == 2 ? R.string.o_quality_auto_late : R.string.o_quality_auto;
        if (autoW > 0 && autoH > 0) c.addView(note(getString(autoNote, autoW, autoH)));

        c.addView(heading(R.string.o_fps));
        int fpsIndex = p.fps <= 20 && p.fps > 0 ? 0 : p.fps == 30 ? 1 : 2;
        c.addView(segmented(new String[]{"20", "30", "60"}, fpsIndex, i -> {
            p.fps = FPS[i];
            optionsChanged();
        }));
        c.addView(note(getString(R.string.o_fps_help)));

        c.addView(heading(R.string.o_motion));
        c.addView(switchRow(R.string.o_gyro, p.gyro, on -> {
            p.gyro = on;
            optionsChanged();
        }));
        SliderView amount = new SliderView(this);
        amount.setup(getString(R.string.o_parallax), 0f, 1f, x -> format(F_PCT, x));
        amount.setAccent(accent);
        amount.setDefault(0.6f);
        amount.setValue(p.parallax);
        amount.setListener(new SliderView.Listener() {
            @Override
            public void onStart() { }

            @Override
            public void onChange(float x) {
                p.parallax = x;
                optionsChanged();
            }
        });
        tinters.add(() -> amount.setAccent(accent));
        c.addView(amount, new LinearLayout.LayoutParams(MATCH, WRAP));
        c.addView(switchRow(R.string.o_scroll, p.scroll, on -> {
            p.scroll = on;
            optionsChanged();
        }));
        c.addView(switchRow(R.string.o_saver, p.saver, on -> {
            p.saver = on;
            optionsChanged();
        }));

        c.addView(heading(R.string.upd_title));
        updStatus = note("");
        c.addView(updStatus);
        updButton = Ui.text(this, 14.5f, Ui.INK, Ui.MEDIUM);
        updButton.setGravity(Gravity.CENTER);
        updButton.setPadding(Ui.dp(20), 0, Ui.dp(20), 0);
        updButton.setOnClickListener(v -> {
            if (update != null) installUpdate();
            else checkNow(true);
        });
        LinearLayout.LayoutParams bl = new LinearLayout.LayoutParams(WRAP, Ui.dp(42));
        bl.topMargin = Ui.dp(2);
        bl.bottomMargin = Ui.dp(8);
        c.addView(updButton, bl);
        c.addView(switchRow(R.string.upd_auto, Updater.autoCheck(this), on -> {
            Updater.setAutoCheck(this, on);
            renderUpdate();
        }));
        c.addView(switchRow(R.string.upd_notify, Updater.notifyOn(this) && Updater.canNotify(this), on -> {
            Updater.setNotify(this, on);
            if (on && !Updater.canNotify(this)) askNotifPermission(true);
            renderUpdate();
        }));
        c.addView(note(getString(R.string.upd_help)));
        renderUpdate();

        c.addView(heading(R.string.about_title));
        String version = "";
        try {
            version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException ignored) {
            // impossible : c'est notre propre paquet
        }
        c.addView(note(getString(R.string.about_version, version)));
        infoView = note("");
        c.addView(infoView);
        c.addView(note(getString(R.string.about_privacy)));
        c.addView(note(getString(R.string.about_sky)));
        c.addView(note(getString(R.string.about_aces)));
        tick();
        return c;
    }

    private void applyOptions() {
        renderer.quality = p.quality;
        renderer.fps = p.fps;
        pacer.setFps(p.fps);
        updateSensors();
    }

    private void optionsChanged() {
        applyOptions();
        saveSoon();
    }

    private void updateSensors() {
        if (resumed && p.gyro && p.parallax > 0.01f) sensors.start();
        else sensors.stop();
    }

    @Override
    public void onTilt(float x, float y) {
        renderer.tiltX = x * p.parallax;
        renderer.tiltY = y * p.parallax;
    }

    // -------------------------------------------------------------------------------------------- changements

    /** À appeler après toute modification des valeurs : aperçu, couleurs de l'interface, enregistrement. */
    private void changed() {
        renderer.setParams(p.uniforms());
        int a = p.accent();
        if (a != accent) {
            accent = a;
            for (Runnable r : tinters) r.run();
            tintChrome();
        }
        updateTitle();
        saveSoon();
        gl.requestRender();
    }

    private void refresh() {
        for (Runnable r : refreshers) r.run();
    }

    private void saveSoon() {
        handler.removeCallbacks(saver);
        handler.postDelayed(saver, 250);
        updateApplyButton();
    }

    private void flushSave() {
        handler.removeCallbacks(saver);
        p.save(this);
    }

    private static void setText(TextView t, CharSequence s) {
        if (!s.toString().contentEquals(t.getText())) t.setText(s);
    }

    private void updateTitle() {
        Params.Preset b = base();
        if (b == null) {
            setText(title, getString(R.string.random_name));
            setText(tagline, getString(R.string.random_tag));
        } else {
            setText(title, b.name);
            setText(tagline, !p.sameAs(b) ? getString(R.string.modified) : b.user ? getString(R.string.creation_tag) : b.tag);
        }
    }

    private void tintChrome() {
        renderUpdate();
        for (int i = 0; i < tabsRow.getChildCount(); i++) {
            ((ViewGroup) tabsRow.getChildAt(i)).getChildAt(1).setBackgroundColor(i == tab ? accent : Color.TRANSPARENT);
        }
        updateApplyButton();
    }

    private void updateApplyButton() {
        if (active && !p.differsFromApplied(this)) {
            applyBtn.setText(R.string.applied);
            applyBtn.setTextColor(Ui.INK);
            applyBtn.setBackground(Ui.ripple(Ui.shape(0x73000000, 23, accent), 23));
        } else {
            applyBtn.setText(R.string.apply);
            applyBtn.setTextColor(Ui.onColor(accent));
            applyBtn.setBackground(Ui.ripple(Ui.shape(accent, 23, 0), 23));
        }
    }

    private void pushUndo() {
        Snapshot s = new Snapshot();
        Params.copy(p.v, s.values);
        s.presetId = p.presetId;
        s.quality = p.quality;
        s.fps = p.fps;
        s.gyro = p.gyro;
        s.scroll = p.scroll;
        s.saver = p.saver;
        s.parallax = p.parallax;
        undo.push(s);
        while (undo.size() > 40) undo.removeLast();
        undoBtn.setAlpha(1f);
    }

    /** Après un changement d'ensemble (annulation, hasard, retour au modèle) : tout réafficher. */
    private void afterJump() {
        if (tab == 0) refresh();
        else rebuildPage();
        changed();
    }

    private void undo() {
        Snapshot s = undo.poll();
        if (s == null) {
            toast(R.string.nothing_to_undo);
            return;
        }
        p.v.clear();
        Params.copy(s.values, p.v);
        p.presetId = s.presetId;
        p.quality = s.quality;
        p.fps = s.fps;
        p.gyro = s.gyro;
        p.scroll = s.scroll;
        p.saver = s.saver;
        p.parallax = s.parallax;
        applyOptions();
        undoBtn.setAlpha(undo.isEmpty() ? 0.4f : 1f);
        afterJump();
    }

    /**
     * « Revenir » : au modèle d'origine, ou aux réglages appliqués au fond d'écran quand ceux de l'écran en diffèrent
     * (changés à la main, autre modèle, retour au modèle...). Le fond d'écran garde toujours sa version à part.
     */
    private void reset() {
        Params.Preset b = base();
        final Params.Preset model = b != null ? b : Params.builtin().get(0);
        if (!p.differsFromApplied(this)) {
            resetTo(model);
            return;
        }
        CharSequence[] items = {getString(R.string.back_applied), getString(R.string.back_model, model.name)};
        show(new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(R.string.back_title)
                .setItems(items, (d, which) -> {
                    if (which == 0) restoreApplied();
                    else resetTo(model);
                })
                .setNegativeButton(R.string.cancel, null)
                .create());
    }

    private void resetTo(Params.Preset model) {
        pushUndo();
        p.apply(model, false);
        afterJump();
        toast(R.string.reset_done);
    }

    /** Reprend la version du fond d'écran : valeurs, modèle et options, comme au dernier « Appliquer ». */
    private void restoreApplied() {
        pushUndo();
        p.load(this, true);
        applyOptions();
        afterJump();
        toast(R.string.applied_restored);
    }

    private void surprise() {
        pushUndo();
        p.randomize(random);
        afterJump();
    }

    private void toast(int text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }

    // ---------------------------------------------------------------------------------------- fond d'écran

    /** Le service de Trou Noir qu'Android a gardé comme fond d'écran, ou null si c'est une autre app. */
    private String chosenService() {
        try {
            WallpaperInfo info = WallpaperManager.getInstance(this).getWallpaperInfo();
            return info != null && getPackageName().equals(info.getPackageName()) ? info.getServiceName() : null;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * Trou Noir est-il le fond d'écran, et en marche ? Après une mise à jour, Android peut arrêter l'app juste après avoir
     * relancé le fond d'écran : il le croit toujours en place, l'écran reste noir, et seul un redémarrage le ramènerait. Au
     * lancement de l'app, on laisse au fond d'écran le temps de démarrer.
     */
    private boolean isActive() {
        return chosen != null && (BlackHoleWallpaperService.alive(chosen)
                || SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime() < 5000);
    }

    private static final String TWIN = BlackHoleWallpaperTwin.class.getName();

    private void enableTwin(boolean on) {
        getPackageManager().setComponentEnabledSetting(new ComponentName(this, BlackHoleWallpaperTwin.class),
                on ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
                PackageManager.DONT_KILL_APP);
    }

    /**
     * Activé, puis pas choisi : le jumeau se recache, une fois son aperçu refermé. Choisi, il reste activé pour de bon :
     * l'autre écran d'un téléphone pliant peut s'en servir aussi.
     */
    private void hideTwin() {
        if (twinTry != 2 || BlackHoleWallpaperService.alive(TWIN)) return;
        twinTry = 0;
        if (!TWIN.equals(chosen)) enableTwin(false);
    }

    private void apply() {
        handler.removeCallbacks(saver);
        p.publish(this);
        if (active) {
            updateApplyButton();
            Toast.makeText(this, R.string.applied_toast, Toast.LENGTH_SHORT).show();
            return;
        }
        // Arrêté (voir isActive), il faut poser l'autre service : Android ignore celui qu'il croit déjà en place.
        boolean twin = BlackHoleWallpaperService.class.getName().equals(chosen);
        if (twin && getPackageManager().getComponentEnabledSetting(new ComponentName(this, BlackHoleWallpaperTwin.class))
                != PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
            enableTwin(true);
            twinTry = 1;
        }
        Intent direct = new Intent(WallpaperManager.ACTION_CHANGE_LIVE_WALLPAPER)
                .putExtra(WallpaperManager.EXTRA_LIVE_WALLPAPER_COMPONENT,
                        new ComponentName(this, twin ? BlackHoleWallpaperTwin.class : BlackHoleWallpaperService.class));
        try {
            startActivity(direct);
        } catch (ActivityNotFoundException | SecurityException e) {
            try {
                startActivity(new Intent(WallpaperManager.ACTION_LIVE_WALLPAPER_CHOOSER));
            } catch (ActivityNotFoundException | SecurityException e2) {
                Toast.makeText(this, R.string.apply_failed, Toast.LENGTH_LONG).show();
            }
        }
    }

    /** Une fois par seconde : message d'erreur du rendu, et mesures affichées dans les options. */
    private void tick() {
        hideTwin();
        if (active != isActive()) {                // le fond d'écran s'est arrêté, ou vient de démarrer
            active = !active;
            updateApplyButton();
            if (!active) toast(R.string.stopped_toast);
        }
        String err = renderer.error;
        if (err != null) {
            setText(errorView, getString(R.string.err_gl, err));
            errorView.setVisibility(View.VISIBLE);
        } else if (errorView.getVisibility() == View.VISIBLE) {
            errorView.setVisibility(View.GONE);
        }
        if (infoView != null && renderer.statW > 0) {
            setText(infoView, getString(R.string.o_info, renderer.statW, renderer.statH,
                    getString(renderer.statFloat ? R.string.hdr_float : R.string.hdr_10), Math.round(renderer.statMs)));
        }
    }

    // ------------------------------------------------------------------------------------- gestes sur l'aperçu

    private static float clamp(float v, float lo, float hi) { return Math.max(lo, Math.min(hi, v)); }

    private void dismissHint() {
        if (hint.getVisibility() != View.VISIBLE) return;
        hint.setVisibility(View.GONE);
        Params.prefs(this).edit().putBoolean("hintSeen", true).apply();
    }

    private void gestureStart() {
        gCount = 0;
        gMode = 0;
        gAccScale = 0f;
        gAccDy = 0f;
        gAccTurn = 0.0;
        gSize0 = p.get("size");
    }

    /** Un doigt déplace le trou noir ; deux doigts changent sa taille, le font pivoter et l'inclinent. */
    private boolean onPreviewTouch(MotionEvent e) {
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                gDownX = e.getX();
                gDownY = e.getY();
                gMoved = false;
                gUndo = false;
                gestureStart();
                return true;
            case MotionEvent.ACTION_POINTER_DOWN:
            case MotionEvent.ACTION_POINTER_UP:
                gestureStart();                           // le nombre de doigts change : on repart de leur position
                gMoved = true;                            // ce n'est plus une simple touche
                return true;
            case MotionEvent.ACTION_MOVE: {
                int fingers = Math.min(e.getPointerCount(), 2);
                float cx = e.getX(0), cy = e.getY(0), dist = 0f, angle = 0f;
                if (fingers == 2) {
                    float dx = e.getX(1) - e.getX(0), dy = e.getY(1) - e.getY(0);
                    cx = (e.getX(0) + e.getX(1)) / 2f;
                    cy = (e.getY(0) + e.getY(1)) / 2f;
                    dist = (float) Math.hypot(dx, dy);
                    angle = (float) Math.atan2(dy, dx);
                }
                if (!gMoved && Math.hypot(e.getX() - gDownX, e.getY() - gDownY) > touchSlop) {
                    gMoved = true;
                    gCount = 0;
                }
                if (gMoved && gCount == fingers) {
                    if (!gUndo) {
                        pushUndo();
                        gUndo = true;
                        dismissHint();
                    }
                    float k = Math.max(0.2f, current.width() / root.getWidth());     // échelle de l'aperçu réduit
                    if (fingers == 1) {
                        p.set("posX", clamp(p.get("posX") + (cx - gLastX) / (root.getWidth() * k / 2f), -1f, 1f));
                        p.set("posY", clamp(p.get("posY") - (cy - gLastY) / (root.getHeight() * k / 2f), -1f, 1f));
                    } else {
                        float scale = gLastDist > 10f && dist > 10f ? dist / gLastDist : 1f;
                        double turn = angle - gLastAngle;
                        if (turn > Math.PI) turn -= 2 * Math.PI;
                        if (turn < -Math.PI) turn += 2 * Math.PI;
                        float dy = cy - gLastY;
                        if (gMode == 0) {
                            // Le geste se décide une fois : pincer et pivoter vont ensemble, glisser incline.
                            // Ainsi un pincement ne fait pas basculer le disque, et l'inverse non plus.
                            gAccScale += (float) Math.log(scale);
                            gAccDy += dy;
                            if (Math.abs(gAccScale) > 0.07f || Math.abs(gAccTurn + turn) > 0.12) {
                                gMode = 1;
                            } else if (Math.abs(gAccDy) > Ui.dpf(14)) {
                                gMode = 2;
                                p.set("size", gSize0);
                            }
                        }
                        if (gMode == 2) {
                            p.set("tilt", clamp(p.get("tilt") + dy / Ui.dpf(1) * 0.3f, -89f, 89f));
                        } else {
                            p.set("size", clamp(p.get("size") * scale, 0.3f, 2.2f));
                            // La rotation attend un vrai mouvement de torsion (7°) avant de suivre les doigts.
                            boolean free = Math.abs(gAccTurn) > 0.12;
                            gAccTurn += turn;
                            if (free) {
                                float roll = p.get("roll") - (float) Math.toDegrees(turn);
                                p.set("roll", ((roll + 180f) % 360f + 360f) % 360f - 180f);
                            }
                        }
                    }
                    refresh();
                    changed();
                }
                gCount = fingers;
                gLastX = cx;
                gLastY = cy;
                gLastDist = dist;
                gLastAngle = angle;
                return true;
            }
            case MotionEvent.ACTION_UP:
                if (!gMoved && e.getEventTime() - e.getDownTime() < 400) {
                    dismissHint();
                    toggle();
                }
                gCount = 0;
                return true;
            case MotionEvent.ACTION_CANCEL:
                gCount = 0;
                return true;
            default:
                return false;
        }
    }
}
