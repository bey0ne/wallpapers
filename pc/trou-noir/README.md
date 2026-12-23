# Trou Noir — fond d'écran Wallpaper Engine

<img src="preview.jpg" width="640" alt="Le trou noir Interstellar devant la Voie lactée">

Un trou noir de Schwarzschild calculé en temps réel : chaque pixel suit un rayon de lumière courbé
par la gravité. On voit le dessus du disque, le dessous qui passe par-dessus l'ombre, l'anneau de
photons et la Voie lactée déformée tout autour. C'est le même rendu que l'app
[Trou Noir pour Android](../../android/trou-noir), avec les mêmes 13 modèles et les mêmes réglages.

## Installation

1. Copier le dossier `trou-noir` dans
   `…/steamapps/common/wallpaper_engine/projects/myprojects/`.
2. Ouvrir Wallpaper Engine : le fond apparaît dans « Installés ».

Autre méthode : Wallpaper Engine → *Ouvrir un fond d'écran* → *Ouvrir depuis un fichier* → `index.html`.

Pour mettre à jour un dossier cloné avec git : double-cliquer sur `mettre-a-jour.bat`.

## Réglages

Dans le panneau de droite de Wallpaper Engine :

- **Modèle** : Interstellar, Brasier, Voie lactée, Quasar bleu, Néon Synthwave, Supernova rouge,
  Aurore émeraude, Anneaux d'or, Nébuleuse rose, Glace, Éclipse, Monochrome, Void OLED.
- **Cadrage, Disque, Lumière, Ciel** : les mêmes réglages que dans l'app. Chaque glissière
  s'ajoute au modèle, dans la même unité que l'app : 0 laisse le modèle tel quel. Avec le modèle
  Monochrome, « Position horizontale » sur +50 place le trou noir au centre de la moitié droite.
- **Couleurs** : cocher « Mes couleurs » pour choisir les 7 couleurs (disque, nébuleuses, jets, fond).
- **Options** : qualité (Automatique s'adapte à l'écran et à la carte graphique), 20, 30 ou
  60 images par seconde.
- **Profondeur** : la caméra tourne lentement autour du trou noir (« Caméra vivante ») et suit la
  souris. La Voie lactée, déformée par la gravité, glisse alors derrière lui, et la caméra peut
  passer sous le disque : il a une vraie épaisseur et reste juste sous tous les angles, même vu
  pile par la tranche. Pour la souris, activer *Paramètres → Général → Interaction souris* dans
  Wallpaper Engine.

Pour garder une combinaison, utiliser les préréglages de Wallpaper Engine (bouton en bas du panneau).

## Fonctionnement

`index.html` reprend les shaders de l'app Android. `data.js`, `textures/` et `project.json` sont
produits par `node outils/synchro.js`, à relancer après une modification des shaders ou des
modèles de l'app : les deux versions restent identiques.

## Crédits

- Photographie de la Voie lactée : [ESO/S. Brunier](https://www.eso.org/public/images/eso0932a/),
  licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Image modifiée : étoiles retirées, nuages
  renforcés (`tools/gen-sky.js` de l'app Android) ; les étoiles affichées sont calculées.
- Courbe de couleurs ACES : ajustement de Stephen Hill, repris de
  [BakingLab](https://github.com/TheRealMJP/BakingLab) (MJP), licence MIT
  (texte complet dans le shader `composite.frag` de l'app Android, recopié dans `data.js`).
