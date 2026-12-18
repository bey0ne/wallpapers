Un rendu plus léger : la puce graphique travaille moins pour la même image.

- Les jets se calculaient à chaque pas du rayon, dans la boucle principale de la scène. Même éteints, leur code la ralentissait. Ils ont maintenant leur propre boucle, qui ne calcule que près de leur axe, et la scène est compilée sans eux quand ils sont éteints.
- Mesuré sur un Snapdragon 8 Elite Gen 5 : la scène prend 7 à 11 % de temps en moins avec les jets allumés, et 19 à 21 % de moins avec les jets éteints. L'image entière prend 7 % de temps en moins. Chaque qualité coûte donc moins : Auto a plus de marge. Quand le téléphone est chaud, Auto baisse toujours la qualité pour le ménager.
- Jets éteints, l'image est identique au pixel près. Jets allumés, elle change d'au plus 7 niveaux sur 255, sur moins de 0,1 % des pixels.
- La version PC (Wallpaper Engine) reçoit le même changement.

**Installation** : l'app propose elle-même cette mise à jour (Options → Mises à jour). Sinon, télécharger `TrouNoir-3.2.apk` ci-dessous et l'ouvrir sur le téléphone. Elle remplace la version précédente en gardant les réglages et les créations. Android 8.0 ou plus récent.
