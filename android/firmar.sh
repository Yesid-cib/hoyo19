#!/usr/bin/env bash
# Deja la app de 19 Banderas firmada y lista para publicar. La primera vez crea también la clave del juego.
# Uso: bash android/firmar.sh
# La contraseña se escribe en esta terminal y no se guarda en ningún sitio: keytool y apksigner la
# reciben por su entrada estándar, así que no sale en ps, ni en el entorno, ni en un archivo.
# (H19_KS y H19_OUT cambian dónde está la clave y dónde queda el APK.)

# Un «set -x» o un «set -a» heredados enseñarían la contraseña; una variable exportada que se llame igual,
# también. Y sin el export -n, el «set -eu» de abajo le llegaría al guion de apksigner y lo rompería.
set +ax
export -n SHELLOPTS
unset CLAVE

set -euo pipefail
. "$HOME/Android/env.sh"
A="$(cd "$(dirname "$0")" && pwd)"
KS="${H19_KS:-$HOME/Claude/hoyo19-firma/hoyo19.jks}"
OUT_DIR="${H19_OUT:-$HOME/Claude/hoyo19-apk}"
VER="$(sed -n "s/^ *versionName = '\(.*\)'.*/\1/p" "$A/app/build.gradle")"
IN="$A/app/build/outputs/apk/release/app-release-unsigned.apk"
OUT="$OUT_DIR/19Banderas-$VER.apk"
OUT_GIT="$OUT_DIR/19Banderas.apk"   # la misma, con el nombre con el que se sube a GitHub
FIRMADA="$OUT_GIT"   # la última firmada, si la hay: la 1.0 se llamó Hoyo19.apk
[ -e "$FIRMADA" ] || FIRMADA="$OUT_DIR/Hoyo19.apk"

TMP=""     # carpeta de trabajo: se borra al salir, pase lo que pase
HECHA=""   # la carpeta de la clave, si se crea ahora: al salir se quita si está vacía
NUEVA=""   # 1 si la clave se ha creado ahora

al_salir() {
  local codigo=$?
  trap '' INT HUP TERM   # que nada corte la limpieza
  [ -z "$TMP" ] || rm -rf "$TMP"
  [ -z "$HECHA" ] || rmdir "$HECHA" 2>/dev/null || true
  if [ $codigo -ne 0 ] && [ -n "$NUEVA" ]; then
    echo
    echo "La clave sí ha quedado creada: la próxima vez te pediré esa misma contraseña."
    aviso_copia
  fi
}
# Sin atender el cierre de la ventana, bash deja a veces la limpieza a medias o se queda en bucle.
cortar() { trap '' INT HUP TERM; exit "$1"; }
trap al_salir EXIT
trap 'echo; echo "Cancelado."; cortar 130' INT
trap 'cortar 129' HUP   # se ha cerrado la ventana
trap 'cortar 143' TERM  # se apaga el ordenador

fallo() { printf '%s\n' "$@" >&2; exit 1; }

aviso_copia() {
  echo
  echo "HAZ ESTO AHORA, antes de cerrar esta ventana:"
  echo "  1. Copia el archivo de la clave a otro sitio, como una memoria USB"
  echo "     o una nube tuya:"
  echo "     $KS"
  echo "  2. Guarda la contraseña aparte, por ejemplo en un gestor de contraseñas."
}

leer() { # leer "pregunta" VARIABLE
  IFS= read -rs -p "$1" "$2" ||
    fallo "" "No he podido leer la contraseña: ejecuta esto en una terminal y escríbela" "cuando te la pida."
  echo
}

# Ejecuta un programa dándole la contraseña por la entrada estándar (printf es de bash: no sale en ps).
con_clave() { printf '%s\n' "$CLAVE" | "$@"; }

quedan() { # intentos que quedan
  case "$1" in
    0) ;;
    1) echo "Te queda 1 intento." ;;
    *) echo "Te quedan $1 intentos." ;;
  esac
}

pedir_clave() {
  local n salida
  echo "Mientras escribes la contraseña no se ve nada en la pantalla: es normal."
  for n in 2 1 0; do
    leer "Contraseña de la clave del juego: " CLAVE
    echo "Comprobándola…"
    if salida="$(con_clave keytool -list -keystore "$KS" -alias hoyo19 -storepass:file /dev/stdin 2>&1)"; then return 0; fi
    [[ $salida == *"password was incorrect"* ]] ||
      fallo "$salida" "No puedo abrir la clave, y no es por la contraseña: el motivo está justo" \
        "encima. No he tocado el archivo:" "  $KS"
    echo "Contraseña incorrecta."
    quedan $n
  done
  fallo "Lo dejamos aquí: no he compilado ni cambiado nada. Cuando encuentres la" "contraseña, ejecuta esto otra vez."
}

ascii() { local LC_ALL=C; [[ $1 != *[!\ -~]* ]]; }   # solo letras sin tilde, números, espacios y signos normales

inventar_clave() {
  local n OTRA
  echo "Inventa una contraseña de 8 caracteres o más, sin ñ, tildes ni emojis."
  echo "Mientras la escribes no se ve nada en la pantalla: es normal."
  for n in 2 1 0; do
    leer "Contraseña nueva: " CLAVE
    if ! ascii "$CLAVE"; then
      echo "No vale: lleva ñ, tildes, emojis u otros signos que la firma no acepta."
    elif [ ${#CLAVE} -lt 8 ]; then
      echo "No vale: es muy corta, y tiene que tener al menos 8 caracteres."
    else
      leer "Escríbela otra vez: " OTRA
      [[ $CLAVE != "$OTRA" ]] || return 0
      echo "No vale: las dos no coinciden."
    fi
    quedan $n
  done
  fallo "Lo dejamos aquí: no se ha creado nada. Ejecuta esto otra vez cuando quieras."
}

# La clave se hace aparte y solo recibe su nombre cuando está entera. Nunca sustituye a otra.
# El certificado es público y para siempre: lleva el nombre de quien publica, no el del juego, que puede cambiar.
crear_clave() {
  local dir salida
  dir="$(dirname "$KS")"
  [ -d "$dir" ] || HECHA="$dir"
  mkdir -p "$dir" && chmod 700 "$dir" && TMP="$(mktemp -d "$dir/.nueva.XXXXXX")" || return 1
  salida="$(con_clave keytool -genkeypair -keystore "$TMP/clave" -storetype PKCS12 -alias hoyo19 -keyalg RSA -keysize 4096 \
    -validity 10000 -dname 'CN=Yesid-cib' -storepass:file /dev/stdin 2>&1)" || { echo "$salida"; return 1; }
  chmod 600 "$TMP/clave" && mv -n "$TMP/clave" "$KS" || return 1
  [ ! -e "$TMP/clave" ] || { printf '%s\n' "Mientras tanto ha aparecido otro archivo, y no lo he tocado:" "  $KS"; return 1; }
  NUEVA=1
  rm -rf "$TMP"
  TMP=""
}

# Se firma aparte: solo un APK firmado y comprobado recibe los nombres definitivos.
firmar() {
  mkdir -p "$OUT_DIR" && TMP="$(mktemp -d "$OUT_DIR/.firma.XXXXXX")" &&
    zipalign -P 16 -f 4 "$IN" "$TMP/alineado.apk" &&
    con_clave apksigner sign --ks "$KS" --ks-key-alias hoyo19 --ks-pass file:/dev/stdin \
      --out "$TMP/firmado.apk" "$TMP/alineado.apk" &&
    apksigner verify --print-certs "$TMP/firmado.apk" > "$TMP/certificado" &&
    cp "$TMP/firmado.apk" "$TMP/copia.apk" &&
    mv -f "$TMP/firmado.apk" "$OUT" && mv -f "$TMP/copia.apk" "$OUT_GIT"
}

[ -n "$VER" ] || fallo "No encuentro versionName en app/build.gradle."

if [ -e "$KS" ]; then
  pedir_clave
else
  if [ -e "$FIRMADA" ]; then
    echo "OJO: ya hay una app firmada en"
    echo "  $FIRMADA"
    echo "pero la clave con la que se firmó no está en"
    echo "  $KS"
    echo "Si la tienes en otro sitio, pulsa Ctrl+C, cópiala de vuelta ahí y ejecuta"
    echo "esto otra vez. Con una clave nueva, quien ya tenga el juego instalado no"
    echo "podrá actualizarlo."
    echo
  else
    echo "Todavía no existe la clave del juego: la creamos ahora, y solo esta vez."
  fi
  echo "La clave es un archivo que demuestra que la app es tuya: con él se firman"
  echo "todas las versiones. Si pierdes ese archivo o su contraseña, no podrás"
  echo "publicar más actualizaciones."
  echo
  inventar_clave
  echo "Creando la clave (unos segundos)…"
  crear_clave || fallo "No se ha podido crear la clave: el motivo está justo encima." "No ha quedado nada a medias."
fi

echo "Compilando 19 Banderas $VER (puede tardar unos minutos)…"
gradle -p "$A" assembleRelease -q || fallo "No se ha podido compilar: el motivo está justo encima." "No hay ningún APK nuevo."

echo "Firmando…"
firmar || fallo "No se ha podido firmar: el motivo está justo encima." "No hay ningún APK nuevo."
unset CLAVE
HUELLA="$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' "$TMP/certificado" | sed 's/../&:/g; s/:$//')"

echo
echo "Listo. La app firmada está en:"
echo "  $OUT"
echo "y la misma, con el nombre con el que se sube a GitHub, en:"
echo "  $OUT_GIT"
echo
echo "Huella SHA-256 del certificado (Google la pide para registrar la app):"
echo "  ${HUELLA^^}"
[ -z "$NUEVA" ] || aviso_copia
