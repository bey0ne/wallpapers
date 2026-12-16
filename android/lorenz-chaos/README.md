# Lorenz Chaos — fond d'écran animé pour Android

La version téléphone de [Lorenz Chaos](../../pc/lorenz-chaos) : la même page `index.html` que pour
Wallpaper Engine, dans une vraie appli de fond d'écran animé. On fait tourner l'attracteur du doigt,
il réagit au gyroscope et aux secousses, et l'appli reprend tous les réglages de la version PC avec
un aperçu en direct. Elle ne demande aucune permission.

## Installation

1. Télécharger [`lorenz-chaos.apk`](https://github.com/bey0ne/wallpapers/releases/download/lorenz-chaos-android/lorenz-chaos.apk) sur le téléphone.
2. L'ouvrir pour l'installer, puis appuyer sur « Appliquer comme fond d'écran ».

## Compilation

L'APK est compilé par GitHub Actions (`.github/workflows/lorenz-chaos-android.yml`) à chaque
modification de `pc/lorenz-chaos/index.html` ou de ce dossier : la page est recopiée dans l'appli
au moment de la compilation. À la main : `gradle -p android/lorenz-chaos :app:assembleRelease`.

La clé de signature `lorenz.keystore` est publique exprès : elle sert seulement à ce que chaque
nouvelle version s'installe par-dessus la précédente.

Le détail des gestes, de la qualité automatique et de la batterie est dans le
[README de Lorenz Chaos](../../pc/lorenz-chaos#version-android).
