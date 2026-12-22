package com.blackhole.wallpaper;

import android.opengl.GLSurfaceView;

import javax.microedition.khronos.egl.EGL10;
import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.egl.EGLContext;
import javax.microedition.khronos.egl.EGLDisplay;

/**
 * Contexte OpenGL ES 3 de basse priorité, si la puce graphique le permet (EGL_IMG_context_priority) : l'écran d'accueil et
 * les autres apps passent devant le trou noir, même au milieu d'une de ses images. À priorité égale, leurs images
 * attendaient la fin de la sienne, longue à la basse fréquence où tourne alors la puce (voir drawInHalves dans
 * BlackHoleRenderer).
 */
final class BackgroundContext implements GLSurfaceView.EGLContextFactory {
    private static final int CLIENT_VERSION = 0x3098, PRIORITY_LEVEL_IMG = 0x3100, PRIORITY_LOW_IMG = 0x3103;

    @Override
    public EGLContext createContext(EGL10 egl, EGLDisplay display, EGLConfig config) {
        String ext = egl.eglQueryString(display, EGL10.EGL_EXTENSIONS);
        int[] attributes = ext != null && ext.contains("EGL_IMG_context_priority")
                ? new int[]{CLIENT_VERSION, 3, PRIORITY_LEVEL_IMG, PRIORITY_LOW_IMG, EGL10.EGL_NONE}
                : new int[]{CLIENT_VERSION, 3, EGL10.EGL_NONE};
        return egl.eglCreateContext(display, config, EGL10.EGL_NO_CONTEXT, attributes);
    }

    @Override
    public void destroyContext(EGL10 egl, EGLDisplay display, EGLContext context) {
        egl.eglDestroyContext(display, context);
    }
}
