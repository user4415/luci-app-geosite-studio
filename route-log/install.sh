#!/bin/sh
# Route Log 1.0.0-r1 for OpenWrt 25.12 with apk and Podkop Experimental.
set -eu
fail() { printf '%s\n' "$*" >&2; exit 1; }
install_route_log() {
    pkg='luci-app-podkop-route-log-1.0.0-r1.apk'
    url="https://raw.githubusercontent.com/user4415/luci-app-geosite-studio/main/route-log/packages/$pkg"
    digest='0fa6d12e5e365b99274f3f7e250d87403ccfedf7b76c3de213c7c22223cc4cc8'
    [ "$(id -u)" = 0 ] && [ -f /etc/openwrt_release ] || fail 'Выполните команду на OpenWrt от имени root.'
    for tool in apk uci ubus wget sha256sum mktemp ucode; do
        command -v "$tool" >/dev/null 2>&1 || fail "Не найдена команда $tool. Нужна OpenWrt с apk и LuCI."
    done
    [ -s /etc/config/podkop ] && [ -x /etc/init.d/podkop ] || fail 'Нужен настроенный Podkop.'
    [ -x /etc/init.d/rpcd ] && apk info -e luci-base >/dev/null 2>&1 || fail 'Требуются LuCI и rpcd.'
    if apk info -e 'luci-app-podkop-route-log>=1.0.0-r1' >/dev/null 2>&1; then
        printf '%s\n' 'Route Log 1.0.0-r1 или новее уже установлен.'
        return 0
    fi
    pending=$(uci -q changes) || fail 'Ошибка проверки UCI.'
    [ -z "$pending" ] || fail 'Перед перезапуском rpcd примените или отмените ожидающие изменения LuCI.'
    dir=$(mktemp -d /tmp/route-log.XXXXXX) || fail 'Недостаточно места в /tmp.'
    trap 'rm -f "$dir/$pkg"; rmdir "$dir" 2>/dev/null || :' EXIT
    trap 'exit 1' HUP INT TERM
    wget -O "$dir/$pkg" "$url" || fail 'Не удалось скачать пакет с GitHub.'
    result=$(sha256sum "$dir/$pkg") || fail 'Не удалось проверить файл.'
    [ "${result%% *}" = "$digest" ] || fail 'SHA-256 не совпадает. Установка отменена.'
    for dep in curl ucode-mod-fs; do
        if ! apk info -e "$dep" >/dev/null 2>&1; then
            apk add "$dep" || fail "Установка зависимости $dep завершилась ошибкой."
        fi
    done
    apk --no-network add --allow-untrusted "$dir/$pkg" || fail 'Не удалось установить пакет.'
    apk info -e 'luci-app-podkop-route-log>=1.0.0-r1' >/dev/null 2>&1 || fail 'Не удалось подтвердить установку.'
    rm -f /tmp/luci-indexcache*
    /etc/init.d/rpcd restart || fail 'Пакет установлен, перезапуск rpcd завершился ошибкой.'
    for i in 1 2 3 4 5; do
        if ubus list podkop.route_log | grep -qx 'podkop.route_log'; then
            printf '%s\n' 'Готово. Войдите в LuCI заново, откройте «Службы → Route Log».'
            return 0
        fi
        sleep 1
    done
    fail 'Пакет установлен, но rpcd не зарегистрировал модуль. Проверьте logread -e rpcd.'
}
install_route_log
