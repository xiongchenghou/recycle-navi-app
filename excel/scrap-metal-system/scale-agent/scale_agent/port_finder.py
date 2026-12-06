"""秤の線がどの COM 口にいるかを自分で探す（大王 2026-11-09 問答卡「做，和收工后那次升级一起装」）。

USB の差し口を替えると Windows は同じ線に別の COM 番号を振る（11-09 実際に COM3 → COM4 になり、
開単頁が大秤を読めなくなった）。番号を設定に書いておくだけだと、人が設定を直すまで止まったまま。

探し方（Windows・標準ライブラリだけ）:
1. いま刺さっている COM 口の一覧（レジストリ HARDWARE\\DEVICEMAP\\SERIALCOMM）
2. 設定に書いた口（COM3 など）があればそれを一番先に
3. 次に ELECOM UC-SGT1（USB の身分 VID_056E&PID_5004）に振られた口（線そのものの身分で探す）
4. 順に開いて数秒<b>聞くだけ</b>。秤の形（NU-01A は BCC 検査つき）で読める帧が来た口に決める

🔴 それ以外の口（主板の COM1 など）は<b>設定に書いたときだけ</b>試す（総司令 11-09・大王卡「先改再装」）。
開くだけで DTR/RTS が上がり通信設定も変わるので、秤が黙っている夜に他の機器（打印機・刷卡機）を 5 秒ごとに
触ってしまう。事務所の PC には主板の COM1（ACPI\PNP0501）が実際にある（11-09 22:20 実測）。

🔴 秤へは何も送らない（聞くだけ）。別のプログラム（Serister など）が開いている口は開けないので飛ばす。
🔴 他の秤が使っている口は探さない（1 台に 1 本）。
"""
from __future__ import annotations

import re
import time

AUTO = "auto"
# ELECOM UC-SGT1（Prolific PL2303 系・ELECOM の VID）。他の線に替えたらここへ足す
USB_IDS = ("VID_056E&PID_5004",)
LISTEN_SECONDS = 3.0
_COM_NAME = re.compile(r"COM\d+", re.IGNORECASE)


def _norm(name: str) -> str:
    return name.upper().removeprefix("\\\\.\\")


def _values(winreg, key) -> list:
    out, i = [], 0
    while True:
        try:
            out.append(winreg.EnumValue(key, i))
        except OSError:
            return out
        i += 1


def _subkeys(winreg, key) -> list[str]:
    out, i = [], 0
    while True:
        try:
            out.append(winreg.EnumKey(key, i))
        except OSError:
            return out
        i += 1


def _winreg():
    try:
        import winreg  # Windows にしか無い
    except ImportError:
        return None
    return winreg


def present_ports(winreg=None) -> list[str]:
    """いま刺さっている COM 口（抜いた線の口はここから消える）"""
    winreg = winreg or _winreg()
    if winreg is None:
        return []
    try:
        key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DEVICEMAP\SERIALCOMM")
    except OSError:
        return []
    with key:
        names = [str(v[1]) for v in _values(winreg, key) if _COM_NAME.fullmatch(str(v[1]))]
    return sorted({_norm(n) for n in names}, key=lambda n: int(n[3:]))


def usb_ports(ids=USB_IDS, winreg=None) -> list[str]:
    """秤の線（USB の身分）に Windows が振った COM 口。昔の差し口の分も残っているので present_ports と突き合わせて使う"""
    winreg = winreg or _winreg()
    if winreg is None:
        return []
    found: list[str] = []
    for usb_id in ids:
        try:
            dev = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, rf"SYSTEM\CurrentControlSet\Enum\USB\{usb_id}")
        except OSError:
            continue
        with dev:
            for inst in _subkeys(winreg, dev):
                try:
                    params = winreg.OpenKey(dev, rf"{inst}\Device Parameters")
                except OSError:
                    continue
                with params:
                    try:
                        name, _ = winreg.QueryValueEx(params, "PortName")
                    except OSError:
                        continue
                if _COM_NAME.fullmatch(str(name)):
                    found.append(_norm(str(name)))
    return found


def candidates(preferred: str | None, present: list[str], usb: list[str], exclude=()) -> list[str]:
    """試す順: 設定の口 → 秤の線の口。それ以外の刺さっている口は試さない。抜けている口・他の秤の口も試さない"""
    skip = {_norm(e) for e in exclude}
    here = [_norm(p) for p in present]
    order: list[str] = []
    first = [_norm(preferred)] if preferred and _norm(preferred) != AUTO.upper() else []
    for name in first + [_norm(u) for u in usb]:
        if name in here and name not in skip and name not in order:
            order.append(name)
    return order


def probe(name: str, params, parser, opener, clock=time.monotonic, seconds: float = LISTEN_SECONDS):
    """口を開いて聞くだけ。読める帧が来たら開いたままの口と最初の帧を返す（閉じて開き直す間に他に取られない）。
    来なければ閉じて None"""
    try:
        port = opener(name, params)
    except OSError:
        return None  # 無い口・使用中の口
    end = clock() + seconds
    try:
        while clock() < end:
            data = port.read(256)
            if data and parser.feed(data):
                return port
    except OSError:
        pass
    try:
        port.close()
    except OSError:
        pass
    return None


def find(preferred: str | None, params, make_parser, opener, exclude=(), clock=time.monotonic,
         seconds: float = LISTEN_SECONDS, winreg=None, log=None):
    """秤の口を探す。見つかれば (口の名前, 開いた口)、無ければ (None, None)"""
    present = present_ports(winreg)
    order = candidates(preferred, present, usb_ports(winreg=winreg), exclude)
    if log:
        log(f"秤の口を探します: 試す順 {', '.join(order) or '（秤の線の COM 口が刺さっていません）'}")
    for name in order:
        port = probe(name, params, make_parser(), opener, clock, seconds)
        if port is not None:
            return name, port
    return None, None


def is_searchable(port_setting: str) -> bool:
    """探してよい設定か。auto と COM3 などは探す（COM3 は最初に試す口）。Mac/Linux の tty・usb:pl2303 は今までどおり"""
    return port_setting.lower() == AUTO or bool(_COM_NAME.fullmatch(_norm(port_setting)))
