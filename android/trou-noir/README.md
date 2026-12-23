# Trou Noir — fond d'écran animé pour Android

![Trou noir modèle Interstellar devant la Voie lactée](apercu/banniere.jpg)

Un trou noir calculé en temps réel sur le téléphone, pixel par pixel : la lumière suit sa vraie
trajectoire courbée autour de lui. On voit donc le dessus **et** le dessous du disque, l'anneau de
photons fin comme un cheveu, et la Voie lactée tordue par la gravité derrière lui. Le disque tourne
plus vite près du bord du trou, son côté qui vient vers nous est plus brillant que l'autre, et
l'animation boucle en une heure sans le moindre à-coup.

Tout se règle depuis l'app : le modèle, la position et la taille du trou noir, l'inclinaison et
l'angle du disque, les couleurs, la lumière, le ciel. On regarde le résultat en direct, puis
« Appliquer » le pose en fond d'écran.

## Les 13 modèles

![Les 13 modèles](apercu/modeles.jpg)

Interstellar, Brasier, Voie lactée, Quasar bleu, Néon Synthwave, Supernova rouge, Aurore émeraude,
Anneaux d'or, Nébuleuse rose, Glace, Éclipse, Monochrome et Void OLED (fond noir pur, idéal pour
les écrans OLED). Chaque modèle sert de point de départ : on le modifie, puis on enregistre sa
version dans « Mes créations ».

## L'app

<p align="center">
  <img src="apercu/app.png" width="260" alt="Écran principal avec l'aperçu et les modèles">
  <img src="apercu/plein-ecran.png" width="260" alt="Aperçu en plein écran">
  <img src="apercu/accueil.png" width="260" alt="Le fond d'écran sur l'écran d'accueil">
</p>

- **Aperçu en direct** aux proportions exactes de l'écran ; un toucher le passe en plein écran.
- **Gestes sur l'aperçu** : un doigt déplace le trou noir, pincer change sa taille, tourner deux
  doigts change son angle, glisser deux doigts vers le haut ou le bas incline le disque.
- **Onglets de réglages** : Cadrage, Disque, Lumière, Ciel, Couleurs. Un double toucher sur un
  curseur le remet à la valeur du modèle.
- **Annuler**, **revenir au modèle d'origine** et **tirage au hasard** (une palette harmonieuse
  à chaque fois).
- **Mes créations** : enregistrer ses réglages avec leur vignette, les renommer, les supprimer.
- **Options** : qualité de l'image (Auto s'adapte au téléphone), 20 (par défaut), 30 ou 60 images par seconde,
  léger mouvement quand on incline le téléphone, suivi du défilement des écrans d'accueil,
  ralentissement en mode économie d'énergie.

- **Mises à jour** : quand une nouvelle version est publiée ici, l'app l'annonce (un bandeau, et une
  notification envoyée par le fond d'écran, au plus une vérification toutes les 12 h). Un toucher sur
  **Installer** la télécharge, vérifie son empreinte SHA-256, puis Android demande de confirmer.
  Réglages et créations sont gardés. Tout se désactive dans Options → Mises à jour.

Le fond d'écran ne calcule rien quand il n'est pas visible. L'app contacte seulement GitHub, pour
savoir si une nouvelle version existe, et n'envoie rien sur vous.

## Installation

1. Télécharger [`TrouNoir-2.9.apk`](https://github.com/bey0ne/wallpapers/releases/tag/trou-noir-v2.9).
2. L'ouvrir sur le téléphone et autoriser l'installation d'applications de cette source.
3. Lancer **Trou Noir**, choisir un modèle, régler, puis **Appliquer**.

Ensuite, les nouvelles versions se proposent d'elles-mêmes dans l'app.

Android 8.0 ou plus récent, avec OpenGL ES 3.0 (presque tous les téléphones depuis 2015). Si
l'animation saccade sur un vieux téléphone, choisir **Éco** dans Options → Qualité de l'image.

Sur PC, la même chose existe pour Wallpaper Engine : [pc/trou-noir](../../pc/trou-noir).

## Compiler

Il faut le JDK 17 ou plus récent et le SDK Android 35.

```
./gradlew assembleRelease        (gradlew.bat assembleRelease sous Windows)
```

L'APK sort dans `app/build/outputs/apk/release/`. Il est signé avec la clé de débogage d'Android,
sauf si un fichier `keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`)
est présent à la racine : celui de l'auteur reste sur son ordinateur et ne doit jamais être publié.

## Publier une version

1. Augmenter `versionCode` et `versionName` dans `app/build.gradle`.
2. Écrire les nouveautés dans [`notes-de-version.md`](notes-de-version.md).
3. Pousser sur `main`.

GitHub Actions ([`trou-noir-android.yml`](../../.github/workflows/trou-noir-android.yml)) compile alors
l'APK, le signe et publie la version `trou-noir-vX.Y` avec `TrouNoir-X.Y.apk` : les téléphones la
proposent ensuite d'eux-mêmes. Un push qui ne change pas `versionName` ne publie rien. La signature
vient de quatre secrets du dépôt, à créer une fois (`TROU_NOIR_KEYSTORE` : la clé en base64,
`TROU_NOIR_STORE_PASSWORD`, `TROU_NOIR_KEY_ALIAS`, `TROU_NOIR_KEY_PASSWORD`) ; sans eux, l'action
prévient et ne publie rien.

## Comment ça marche

- **Rayons lumineux** : pour chaque pixel, la trajectoire de la lumière autour d'un trou noir de
  Schwarzschild est intégrée (équation de Binet, Runge-Kutta d'ordre 4), avec la taille du pixel
  suivie le long du rayon pour un rendu net sans scintillement.
- **Disque d'accrétion** : profil de température de Novikov-Thorne, décalage vers le rouge
  gravitationnel et effet Doppler relativiste, anneaux en rotation différentielle qui font un
  nombre entier de tours en une heure (boucle parfaite). Le disque a une vraie épaisseur (profil
  vertical gaussien) : chaque rayon le traverse en cellules dont la masse de gaz est intégrée, ce
  qui le garde juste sous tous les angles, jusqu'à la vue pile par la tranche.
  Une cellule longue (vue rasante) lit ses textures adoucies sur toute sa longueur ; le détail
  ainsi perdu est suivi, et l'éclat des filaments, des amas et de la poussière y est pris en
  moyenne sur le motif net : la bande reste uniforme, sans taches sombres. Les couloirs de
  poussière, presque tout ou rien, sont lus sur deux points de la scène, avec leur variance : les
  lignes fines restent continues, même quand l'image est calculée en petit.
- **Gaz en relief** : le gaz dense gonfle, l'épaisseur du disque suit ses amas, et il est assez
  opaque pour cacher ce qui passe derrière : il forme des nuages. La lumière sort de la profondeur
  où le gaz devient opaque, et ses motifs changent avec la hauteur dans le disque. Le réglage
  **Épaisseur** (onglet Disque) affine le disque si on le regarde presque par la tranche.
- **Image** : rendu HDR en virgule flottante (repli en 10 bits sur les puces qui ne savent pas
  faire), halo lumineux en 7 niveaux, courbe de couleurs ACES, vignettage et grain.
- **Ciel net à toutes les qualités** : la scène est calculée en moins de points que l'écran (sauf en
  Ultra), mais le ciel (étoiles, Voie lactée, nébuleuses) est refait à la résolution de l'écran.
  Pour chaque point, la scène note de combien la lentille gravitationnelle a tourné le rayon dans
  son plan et quelle part de lumière le gaz laisse passer ; la passe finale en déduit, pixel par
  pixel, la direction du ciel. Une étoile garde ainsi la taille d'un pixel de l'écran au lieu de
  celle d'un point de la scène agrandi.
- **Qualité automatique** : une puce de téléphone règle sa fréquence sur sa charge, et un fond
  d'écran léger la laisse au ralenti : chronométrer l'image à ce moment-là la ferait croire lente.
  L'app mesure donc ce que la puce tient à pleine vitesse : une courte rafale d'images
  jusqu'à ce que leur durée cesse de baisser (la fréquence est montée), puis chaque niveau, jusqu'à
  Haute. Elle garde le plus fin dont l'image prend au plus 30 % du temps entre deux images. Un
  téléphone chaud peut brider sa puce et fausser la mesure : elle est alors refaite dès que l'état
  thermique d'Android baisse. Une mise à jour en cours ou une autre app la faussent aussi : sous
  Haute, elle est refaite au calme, une minute au moins après la précédente, trois fois au plus sans
  gain. La meilleure est gardée. Ensuite, Auto baisse d'un ou deux crans quand
  Android prévoit que le téléphone va chauffer (API thermique), ou quand des images dépassent
  l'intervalle entier entre deux images. La mesure est refaite à chaque mise à jour de l'app.
  L'aperçu de l'app et le fond d'écran ne mesurent jamais en même temps, ils se gêneraient : l'un mesure,
  toujours en plein écran, et les autres lisent son résultat.
- **Léger pour la puce** : ce qui vaut pour toute l'image n'est calculé qu'une fois par image (le relief du
  disque, dans une petite carte, et la place de chaque rangée d'anneaux) ; les jets et le ciel ont leur
  propre passe. Le programme de la scène reste ainsi court : mesuré sur un Adreno 840, un programme trop
  long ralentit toute la scène d'un quart à un tiers, même quand le code en trop n'est jamais exécuté.
- **L'écran d'accueil d'abord** : le fond d'écran demande à la puce une priorité basse, et envoie la scène
  en deux moitiés, pour que les images de l'interface passent devant les siennes.
- Les shaders (`app/src/main/assets/shaders/`) sont partagés tels quels avec un banc d'essai WebGL 2
  (`tools/harness/`), qui sert à produire les vignettes et les images de cette page dans Chrome.

## Crédits

- Photographie de la Voie lactée : [ESO/S. Brunier](https://www.eso.org/public/images/eso0932a/),
  licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Image modifiée : étoiles retirées, nuages
  renforcés (`tools/gen-sky.js`) ; les étoiles affichées sont calculées.
- Courbe de couleurs ACES : ajustement de Stephen Hill, repris de
  [BakingLab](https://github.com/TheRealMJP/BakingLab) (MJP), licence MIT
  (texte complet dans `app/src/main/assets/shaders/composite.frag`).
