#!/bin/sh
# GeoSite Studio 2.3.0-r1 for OpenWrt 25.12 / LuCI / Podkop Experimental or classic Podkop
set -eu
fail() { printf '%s\n' "$*" >&2; exit 1; }

install_geosite_studio() {
    pkg='luci-app-geosite-studio-2.3.0-r1.apk'
    url="https://raw.githubusercontent.com/user4415/luci-app-geosite-studio/main/packages/$pkg"
    digest='f17ee9e69f59e9af08d204d188843aaeddaea994c41b8968831120dec67f1016'
    [ "$(id -u)" = 0 ] || fail 'Войдите на роутер по SSH как root.'
    [ -f /etc/openwrt_release ] || fail 'Нужна система OpenWrt.'
    for tool in apk uci wget sha256sum mktemp; do
        command -v "$tool" >/dev/null 2>&1 || fail "Не найдена команда $tool. Нужна OpenWrt с apk."
    done
    [ -s /etc/config/podkop ] && [ -x /etc/init.d/podkop ] && [ -x /etc/init.d/rpcd ] || fail 'Сначала установите и настройте Podkop и LuCI.'
    apk info -e luci-base >/dev/null 2>&1 || fail 'Не установлен luci-base.'
    # A working Podkop can be installed outside apk or packaged under another name.
    if [ ! -x /usr/bin/podkop ] && ! command -v podkop >/dev/null 2>&1; then
        fail 'Не найден исполняемый файл Podkop. Проверьте /usr/bin/podkop и команду command -v podkop.'
    fi
    uci -q show podkop >/dev/null || fail 'Проверьте конфигурацию Podkop.'
    schema=$(uci -q get podkop.settings.config_version 2>/dev/null || :)
    if apk info -e podkop-exp-full >/dev/null 2>&1; then
        backend='Podkop Experimental Full'
    elif apk info -e podkop-exp >/dev/null 2>&1 || [ "$schema" = 2 ]; then
        backend='Podkop Experimental'
    else
        backend='Podkop'
    fi
    printf 'Обнаружен %s. Формат настроек — %s.\n' "$backend" "${schema:-классический}"
    case "$schema" in
        ''|1|2) ;;
        *) fail 'Неизвестная версия настроек. Установка остановлена.' ;;
    esac
    if apk info -e 'luci-app-geosite-studio>=2.3.0-r1' >/dev/null 2>&1; then
        printf '%s\n' 'GeoSite Studio 2.3.0-r1 или новее уже установлен.'
        return 0
    fi
    pending=$(uci -q changes) || fail 'Ошибка проверки UCI.'
    [ -z "$pending" ] || fail 'Сначала примените или отмените ожидающие изменения LuCI.'
    dir=$(mktemp -d /tmp/geosite-studio.XXXXXX) || fail 'Нет места в /tmp.'
    trap 'rm -f "$dir/$pkg"; rmdir "$dir" 2>/dev/null || :' EXIT
    trap 'exit 1' HUP INT TERM
    printf '%s\n' 'Скачиваю пакет GeoSite Studio 2.3.0-r1…'
    wget -O "$dir/$pkg" "$url" || fail 'Ошибка загрузки с GitHub.'
    result=$(sha256sum "$dir/$pkg") || fail 'Не удалось вычислить SHA-256.'
    [ "${result%% *}" = "$digest" ] || fail 'SHA-256 не совпадает. Установка отменена.'
    backup=$(mktemp /root/podkop-before-geosite.XXXXXX) || fail 'Не удалось создать резервную копию.'
    chmod 600 "$backup"
    cat /etc/config/podkop > "$backup" || fail 'Ошибка записи резервной копии.'
    printf 'Резервная копия Podkop сохранена в %s\n' "$backup"
    apk --no-network add --allow-untrusted "$dir/$pkg" || fail 'apk не завершил установку. Проверьте зависимости и свободное место.'
    apk info -e 'luci-app-geosite-studio>=2.3.0-r1' >/dev/null 2>&1 || fail 'Не удалось подтвердить версию GeoSite Studio.'
    rm -f /tmp/luci-indexcache*
    /etc/init.d/rpcd restart || fail 'Пакет установлен, но rpcd не перезапустился. Проверьте службу.'
    printf '%s\n' 'Готово. Войдите в LuCI заново, откройте «Службы → GeoSite Studio» и обновите страницу с Ctrl+F5.'
}
install_geosite_studio
