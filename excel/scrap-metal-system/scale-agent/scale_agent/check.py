"""自己点検: 秤 → 読む機械 → ネットワーク → サーバ のどの輪が切れているかを 1 本ずつ言う。

使い方（事務所 Windows）: `py -3 -m scale_agent.check`（deploy/windows/check-scale-agent.bat をダブルクリックでも）。
🔴 秤へは何も送らない。サーバへも「重量」は送らない（鍵の確認は、わざと中身の足りない送信で 400 と 403 を見分ける）。
読む機械の常駐プログラムが同じ口を開いていると、口の点検は「別のプログラムが使っています」になる —— 先に止める。
"""
from __future__ import annotations

import argparse
import json
import os
import socket
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from urllib.parse import urlparse

from . import port_finder
from .agent import Config, ScaleConfig, judge_stable
from .serial_port import open_port
from .stability import STABLE_SECONDS, StabilityTracker

LISTEN_SECONDS = 6.0


@dataclass
class Step:
    name: str
    ok: bool
    detail: str
    hint: str = ""


def check_config(env) -> tuple[Step, Config | None]:
    """設定を読む。鍵の中身は絶対に出さない（有るか・見本のままかだけ）"""
    key = env.get("SCALE_AGENT_KEY", "")
    if not key or not key.isascii():  # 見本は日本語（「（大王が自分で貼る）」）。本物の鍵は ASCII
        return Step("設定ファイル", False, "鍵（SCALE_AGENT_KEY）が空か、見本のままです",
                    "scale-agent.env の鍵の行に、大王が本物を貼る"), None
    try:
        cfg = Config.from_env(dict(env))
    except SystemExit as e:
        return Step("設定ファイル", False, str(e), "scale-agent.env の該当の行を直す"), None
    ports = ", ".join(f"{s.source}={s.port}" for s in cfg.scales)
    return Step("設定ファイル", True, f"読めました（{ports}・機械名 {cfg.agent_id}）"), cfg


def check_network(host: str, port: int = 443, connect=socket.create_connection, resolve=socket.getaddrinfo) -> Step:
    try:
        resolve(host, port)
    except OSError as e:
        return Step("ネットワーク", False, f"{host} の名前が引けません（{e}）",
                    "この PC のネットが切れている。Wi-Fi／LAN ケーブル／ルーターを見る")
    try:
        connect((host, port), timeout=5).close()
    except OSError as e:
        return Step("ネットワーク", False, f"{host}:{port} に繋がりません（{e}）",
                    "名前は引けるが先へ出られない。会社の回線かファイアウォールを疑う")
    return Step("ネットワーク", True, f"{host} まで繋がります")


def http_status(req: urllib.request.Request, timeout: float = 8.0) -> tuple[int, bytes]:
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.status, res.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def check_server(api_base: str, http=http_status) -> Step:
    try:
        code, body = http(urllib.request.Request(api_base + "/actuator/health"))
    except (OSError, urllib.error.URLError) as e:
        return Step("サーバ", False, f"答えません（{e}）", "ネットは通るのにサーバが答えない。サーバ側の障害の可能性")
    try:
        status = json.loads(body or b"{}").get("status")
    except ValueError:
        status = None
    if code == 200 and status == "UP":
        return Step("サーバ", True, "稼働中（UP）")
    return Step("サーバ", False, f"HTTP {code}・状態 {status}", "サーバが不調。窓口に伝える")


def check_key(cfg: Config, http=http_status) -> Step:
    """鍵が通るか。重量の無い送信で 400（鍵 OK・中身不足）か 403（鍵違い）を見る。受け取られた記録は残らない"""
    req = urllib.request.Request(
        cfg.api_base + "/scale-agent/reading", data=b'{"source":"truck"}', method="POST",
        headers={"Content-Type": "application/json", "X-Scale-Key": cfg.key},
    )
    try:
        code, _ = http(req)
    except (OSError, urllib.error.URLError) as e:
        return Step("鍵", False, f"確認できません（{e}）", "上のネットワーク・サーバの項目を先に直す")
    if code == 400:
        return Step("鍵", True, "サーバが鍵を受け付けました")
    if code in (401, 403):
        return Step("鍵", False, f"サーバが鍵を断りました（HTTP {code}）",
                    "鍵が違う。サーバ側の鍵（VBA の鍵ではなく秤の鍵）と同じものを貼り直す")
    return Step("鍵", False, f"想定外の答え HTTP {code}", "窓口に伝える")


def check_scale(scale: ScaleConfig, seconds: float = LISTEN_SECONDS, opener=open_port, clock=time.monotonic,
                finder=None) -> Step:
    name = f"秤（{scale.source}・{scale.port}）"
    if finder is None and port_finder.is_searchable(scale.port) and port_finder._winreg() is not None:
        finder = port_finder.find
    try:
        if finder is not None:  # 常駐と同じ探し方で口を決める（COM 番号が替わっていても見つける）
            found, port = finder(scale.port, scale.serial, scale.parser, opener, clock=clock)
            if port is None:
                return Step(name, False, "秤の線が見つかりません（刺さっている COM 口を全部聞きました）",
                            "USB の線が抜けている／秤の電源が切れている／別のプログラム（Serister や常駐の読み取り）が使用中")
            name = f"秤（{scale.source}・{found}" + (f"・設定は {scale.port}" if found != scale.port.upper() else "") + "）"
        else:
            port = opener(scale.port, scale.serial)
    except OSError as e:
        return Step(name, False, f"口を開けません: {e}",
                    "COM 番号が違う／別のプログラム（Serister や常駐の読み取り）が使用中／USB の線が抜けている")
    parser = scale.parser()
    tracker = StabilityTracker(parser.stable_seconds or STABLE_SECONDS)
    got = frames = 0
    last = None
    stable_seen = False
    end = clock() + seconds
    try:
        while clock() < end:
            data = port.read(256)
            if not data:
                continue
            got += len(data)
            for f in parser.feed(data):
                frames += 1
                last = f.value
                stable_seen = judge_stable(f, tracker, clock()) or stable_seen
    except OSError as e:
        return Step(name, False, f"読んでいる途中で切れました: {e}", "USB の線がゆるい／抜けた")
    finally:
        try:
            port.close()
        except OSError:
            pass
    rejected = getattr(parser, "rejected", 0)
    if got == 0:
        return Step(name, False, f"{seconds:.0f} 秒待って 1 バイトも来ません",
                    "秤の電源が入っていない／線が秤の端子に刺さっていない／秤の出力設定が止まっている")
    if frames == 0:
        return Step(name, False, f"バイトは {got} 来たが読める形が 0 件（捨てた {rejected}）",
                    "通信の速度・パリティが秤と違う可能性（大秤は 9600・7 ビット・偶数）。窓口に伝える")
    return Step(name, True, f"読めています（{frames} 件・最後の値 {last} kg"
                f"{'・安定' if stable_seen else '・安定の印は待ち'}・捨てた {rejected}）")


def run(env, seconds: float = LISTEN_SECONDS, out=print, **inject) -> bool:
    out("== 大秤の自己点検（秤へは何も送りません） ==")
    steps: list[Step] = []

    def say(step: Step) -> None:
        steps.append(step)
        out(f"[{'OK' if step.ok else 'NG'}] {step.name}: {step.detail}")
        if not step.ok and step.hint:
            out(f"      → {step.hint}")

    step, cfg = check_config(env)
    say(step)
    if cfg is None:
        return False
    url = urlparse(cfg.api_base)
    host = url.hostname or ""
    port = url.port or (80 if url.scheme == "http" else 443)  # エージェント本体と同じ URL の口を見る（localhost:8080 等）
    say(check_network(host, port, **inject.get("net", {})))
    if steps[-1].ok:
        say(check_server(cfg.api_base, **inject.get("srv", {})))
        if steps[-1].ok:
            say(check_key(cfg, **inject.get("srv", {})))
    else:
        out("      （サーバと鍵の点検は、ネットワークが通るまで飛ばします）")
    for s in cfg.scales:
        say(check_scale(s, seconds, **inject.get("scale", {})))
    ok = all(s.ok for s in steps)
    out("")
    out("全部正常です。この機械の読み取りは営業に使えます。" if ok
        else "NG があります。上の「→」の順に直してください。")
    out("※ 画面に大秤の数字が出るかは、システム側の「開関」とも関わります（この点検は開関を見られません）。")
    return ok


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="大秤の自己点検")
    p.add_argument("--seconds", type=float, default=LISTEN_SECONDS, help="秤の口を聞く秒数")
    args = p.parse_args(argv)
    sys.exit(0 if run(os.environ, args.seconds) else 1)


if __name__ == "__main__":
    main(sys.argv[1:])
