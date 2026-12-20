#!/usr/bin/env bash
# Signe un APK de Lorenz Chaos avec la nouvelle clé et la lignée de clé :
#   android/lorenz-chaos/signer.sh <apk non signé> <apk signé>
#
# L'ancienne clé (lorenz.keystore) a été publique dans ce dépôt. Depuis le 20/12/2026, Lorenz est signé
# par une nouvelle clé, avec la rotation de clé d'Android (APK Signature Scheme v3, Android 9 et plus) :
# la lignée « lignee-de-cle », signée par l'ancienne clé, prouve que la nouvelle lui succède. Une
# installation existante accepte donc la mise à jour sans désinstaller, puis refuse tout APK signé par
# l'ancienne clé seule. La rotation vaut dès Android 9 avec --rotation-min-sdk-version 28 (sinon, dès
# Android 13 seulement) : ne plus jamais changer cette valeur.
#
# keystore.properties (storeFile, storePassword, keyAlias, keyPassword) n'est jamais envoyé sur GitHub :
# il reste sur l'ordinateur de l'auteur, et le workflow le recrée à partir des secrets LORENZ_*.
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
val() { sed -n "s/^$1=//p" "$dir/keystore.properties" | tr -d '\r'; }
store=$(val storeFile)
case "$store" in /*|?:*) ;; *) store="$dir/$store" ;; esac
export LORENZ_STORE_PASSWORD="$(val storePassword)" LORENZ_KEY_PASSWORD="$(val keyPassword)"
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
apksigner=$(ls "$sdk"/build-tools/*/lib/apksigner.jar | sort -V | tail -1)
java=${JAVA:-java}
"$java" -jar "$apksigner" sign --ks "$store" --ks-key-alias "$(val keyAlias)" \
  --ks-pass env:LORENZ_STORE_PASSWORD --key-pass env:LORENZ_KEY_PASSWORD \
  --lineage "$dir/lignee-de-cle" --rotation-min-sdk-version 28 \
  --v1-signing-enabled false --v2-signing-enabled false --v3-signing-enabled true --v4-signing-enabled false \
  --out "$2" "$1"
verif=$("$java" -jar "$apksigner" verify --verbose --print-certs "$2")
grep -E "Verified using v3 scheme|Signer #1 certificate (DN|SHA-256)" <<< "$verif"
