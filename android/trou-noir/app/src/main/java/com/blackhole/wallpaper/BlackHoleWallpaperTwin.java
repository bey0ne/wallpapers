package com.blackhole.wallpaper;

/**
 * Le même fond d'écran sous un autre nom. Android ignore un fond d'écran reposé à l'identique, même s'il s'est arrêté et
 * que l'écran est noir : poser ce jumeau l'oblige à en lancer un (voir MainActivity.apply). Désactivé tant qu'il n'a pas
 * servi, pour que Trou Noir n'apparaisse qu'une fois dans la liste des fonds d'écran.
 */
public final class BlackHoleWallpaperTwin extends BlackHoleWallpaperService {
}
