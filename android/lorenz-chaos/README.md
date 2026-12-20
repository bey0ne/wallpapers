# Lorenz Chaos — fond d'écran animé pour Android

La version téléphone de [Lorenz Chaos](../../pc/lorenz-chaos) : la même page `index.html` que pour
Wallpaper Engine, dans une vraie appli de fond d'écran animé. On fait tourner l'attracteur du doigt,
il réagit au gyroscope et aux secousses, et l'appli reprend tous les réglages de la version PC avec
un aperçu en direct. Elle ne demande aucune permission.

## Installation

1. Télécharger [`lorenz-chaos.apk`](https://github.com/bey0ne/wallpapers/releases/download/lorenz-chaos-android/lorenz-chaos.apk) sur le téléphone.
2. L'ouvrir pour l'installer, puis appuyer sur « Appliquer comme fond d'écran ».

Il faut Android 9 ou plus récent.

## Compilation

L'APK est compilé par GitHub Actions (`.github/workflows/lorenz-chaos-android.yml`) à chaque
modification de `pc/lorenz-chaos/index.html` ou de ce dossier : la page est recopiée dans l'appli
au moment de la compilation. À la main : `gradle -p android/lorenz-chaos :app:assembleRelease`, puis
`bash android/lorenz-chaos/signer.sh android/lorenz-chaos/app/build/outputs/apk/release/app-release-unsigned.apk lorenz-chaos.apk`.

## Signature

L'ancienne clé de signature, `lorenz.keystore`, était publique dans ce dépôt : n'importe qui pouvait
signer un APK que le téléphone aurait accepté comme mise à jour. Depuis le 20/12/2026, Lorenz est signé
par une nouvelle clé, gardée hors du dépôt, avec la rotation de clé d'Android (APK Signature Scheme v3) :

- la lignée `lignee-de-cle`, signée par l'ancienne clé, prouve que la nouvelle lui succède ;
- une installation existante accepte donc la mise à jour sans désinstaller, et garde ses réglages ;
- ensuite, elle refuse tout APK signé par l'ancienne clé seule.

La rotation demande Android 9 : c'est le minimum depuis. `signer.sh` signe l'APK avec la clé décrite
dans `keystore.properties`, qui n'est jamais envoyé sur GitHub. Le workflow le recrée à partir des
secrets `LORENZ_KEYSTORE` et `LORENZ_PASSWORD`, et ne publie rien sans eux.

Le détail des gestes, de la qualité automatique et de la batterie est dans le
[README de Lorenz Chaos](../../pc/lorenz-chaos#version-android).
