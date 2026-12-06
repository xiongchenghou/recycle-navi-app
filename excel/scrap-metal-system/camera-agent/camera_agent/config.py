"""設定（環境変数・見本は deploy/windows/camera-agent.env.example）。

読む順: 設定ファイル（`CAMERA_AGENT_ENV` で指す・無ければ今のフォルダの `camera-agent.env`）→ その上に
プロセスの環境変数（同じ名前ならこちらが勝つ）。ファイルは `名前=値` の行だけ・`#` は注釈・
メモ帳の BOM 付き UTF-8 でも読める。ファイルが無ければ環境変数だけで動く。

鍵と NVR の暗証番号はこの機械の env にだけ置く（大王が自分で貼る）。仓库・ログには書かない。
設定の誤りは起動時に止める（動いてから黙って 0 件にしない・大秤代理と同じ流儀）。
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field

DEFAULT_RETENTION_DAYS = 30          # 大王 11-10「暂定30天」
DEFAULT_MAX_STORE_MB = 20_000        # 30 日 ≈ 2GB の推定に 10 倍の余裕。満ちたら古い順に消す
DEFAULT_MIN_FREE_MB = 20_000         # 盤の空きがこれを切ったら保存しない（営業 PC を満杯にしない）
DEFAULT_HTTP_PORT = 8790
DEFAULT_ENV_FILE = "camera-agent.env"


class ConfigError(ValueError):
    pass


def read_env_file(path: str) -> dict[str, str]:
    """`名前=値` の行を読む。値の前後の空白と、全体を囲む引用符 1 組だけ外す（中身は変えない）"""
    out: dict[str, str] = {}
    with open(path, encoding="utf-8-sig") as f:
        for no, raw in enumerate(f, 1):
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            name, sep, value = line.partition("=")
            name = name.strip()
            if not sep or not name.replace("_", "").isalnum():
                # 行の中身は出さない（暗証番号の行かもしれない）
                raise ConfigError(f"{path} の {no} 行目が「名前=値」の形ではありません")
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            out[name] = value
    return out


def load_env(environ=None) -> dict[str, str]:
    environ = os.environ if environ is None else environ
    path = environ.get("CAMERA_AGENT_ENV", "").strip() or DEFAULT_ENV_FILE
    merged: dict[str, str] = {}
    if os.path.isfile(path):
        merged.update(read_env_file(path))
    elif environ.get("CAMERA_AGENT_ENV", "").strip():
        raise ConfigError(f"CAMERA_AGENT_ENV が指すファイルがありません: {path}")
    merged.update(environ)
    return merged


@dataclass
class Config:
    nvr_base: str                    # http://192.168.10.102
    nvr_user: str
    nvr_password: str = field(repr=False)
    store_dir: str
    view_key: bytes = field(repr=False)   # 閲覧トークンの署名鍵（後端と同じ値）
    allowed_origins: tuple[str, ...]
    http_port: int = DEFAULT_HTTP_PORT
    http_bind: str = "0.0.0.0"
    retention_days: int = DEFAULT_RETENTION_DAYS
    max_store_mb: int = DEFAULT_MAX_STORE_MB
    min_free_mb: int = DEFAULT_MIN_FREE_MB
    nvr_timeout: float = 5.0
    # 店外からの中継（11-11）。relay_url と agent_key が両方あるときだけ動く
    relay_url: str = ""                       # https://api.recycle-navi.co.jp/api
    agent_key: str = field(default="", repr=False)
    # 預置点へ行くだけの云台用アカウント（閲覧専用とは別）。無ければ GOTO_PRESET は「未設定」で断る
    nvr_ptz_user: str = ""
    nvr_ptz_password: str = field(default="", repr=False)
    # 来車の写真を後端へ（裁定 262〔仮番〕）。yard_url と yard_key と、GATE / WORK の少なくとも 1 台があるときだけ動く
    yard_url: str = ""                        # https://api.recycle-navi.co.jp/api
    yard_key: str = field(default="", repr=False)
    yard_cameras: tuple = ()                  # yard.YardCamera
    yard_max_per_hour: int = 30
    yard_burst: dict = field(default_factory=dict)   # 通道 → 1 台あたりの枚数（連写）。空＝従来どおり
    # 没车 5 分で預置点へ戻す（大王 11-28）。通道 → 預置点。空＝戻さない
    home_presets: dict = field(default_factory=dict)
    look_cameras: tuple = ()                  # 「看车牌」で撮る通道（yard.YardCamera・先が主）。空＝PLATE_LOOK を断る
    ffmpeg: str = "ffmpeg"
    rtsp_port: int = 554

    @staticmethod
    def from_env(env=None) -> "Config":
        env = load_env() if env is None else env

        def need(name: str) -> str:
            v = env.get(name, "").strip()
            if not v:
                raise ConfigError(f"{name} が未設定です")
            return v

        def num(name: str, default: int, lo: int, hi: int) -> int:
            raw = env.get(name, "").strip()
            if not raw:
                return default
            try:
                v = int(raw)
            except ValueError:
                raise ConfigError(f"{name}={raw!r} は整数ではありません") from None
            if not lo <= v <= hi:
                raise ConfigError(f"{name}={v} は {lo}〜{hi} の範囲外です")
            return v

        base = need("CAMERA_NVR_BASE").rstrip("/")
        if not base.startswith("http://") and not base.startswith("https://"):
            raise ConfigError("CAMERA_NVR_BASE は http:// か https:// で始めてください")
        if "@" in base:
            # http://名前:暗証@… と書かれると自己点検や起動の記録に暗証番号ごと出る。名前と暗証は別の行へ
            raise ConfigError("CAMERA_NVR_BASE に @ を書かないでください（名前・暗証番号は CAMERA_NVR_USER / CAMERA_NVR_PASSWORD へ）")
        origins = tuple(o.strip().rstrip("/") for o in need("CAMERA_ALLOWED_ORIGINS").split(",") if o.strip())
        for o in origins:
            # 🔴 完全一致の白名単。* で広げない（顧客の写真を任意のサイトから読ませない）
            if o == "*" or not (o.startswith("https://") or o.startswith("http://localhost")):
                raise ConfigError(f"CAMERA_ALLOWED_ORIGINS に使えない値: {o!r}（https:// の完全な origin を書く）")
        key = need("CAMERA_VIEW_KEY")
        if len(key) < 32:
            raise ConfigError("CAMERA_VIEW_KEY は 32 文字以上にしてください")
        relay_url = env.get("CAMERA_RELAY_URL", "").strip().rstrip("/")
        agent_key = env.get("CAMERA_AGENT_KEY", "").strip()
        if bool(relay_url) != bool(agent_key):
            raise ConfigError("CAMERA_RELAY_URL と CAMERA_AGENT_KEY は両方書くか、両方空にしてください")
        if relay_url and not relay_url.startswith("https://") and not relay_url.startswith("http://localhost") \
                and not relay_url.startswith("http://127.0.0.1"):
            raise ConfigError("CAMERA_RELAY_URL は https:// で始めてください（鍵を平文で流さない）")
        if agent_key and len(agent_key) < 32:
            raise ConfigError("CAMERA_AGENT_KEY は 32 文字以上にしてください")
        if agent_key and agent_key == key:
            raise ConfigError("CAMERA_AGENT_KEY は CAMERA_VIEW_KEY と別の値にしてください")
        ptz_user = env.get("CAMERA_NVR_PTZ_USER", "").strip()
        ptz_password = env.get("CAMERA_NVR_PTZ_PASSWORD", "").strip()
        if bool(ptz_user) != bool(ptz_password):
            raise ConfigError("CAMERA_NVR_PTZ_USER と CAMERA_NVR_PTZ_PASSWORD は両方書くか、両方空にしてください")
        yard_url = env.get("CAMERA_YARD_URL", "").strip().rstrip("/")
        yard_key = env.get("CAMERA_YARD_KEY", "").strip()
        if bool(yard_url) != bool(yard_key):
            raise ConfigError("CAMERA_YARD_URL と CAMERA_YARD_KEY は両方書くか、両方空にしてください")
        if yard_url and not yard_url.startswith("https://") and not yard_url.startswith("http://localhost") \
                and not yard_url.startswith("http://127.0.0.1"):
            raise ConfigError("CAMERA_YARD_URL は https:// で始めてください（鍵を平文で流さない）")
        if yard_key and yard_key in (key, agent_key):
            raise ConfigError("CAMERA_YARD_KEY は CAMERA_VIEW_KEY・CAMERA_AGENT_KEY と別の値にしてください")
        from .yard import BURST_OFFSETS, YardCamera  # 循環を避ける
        cams = []
        for zone in ("GATE", "WORK"):
            raw = env.get(f"CAMERA_YARD_{zone}", "").strip()
            # 1 つの区に何台でも（`;` で区切る）。例 WORK=6:…;7:…（荷下ろし場を 2 台で）
            for part in (p.strip() for p in raw.split(";")):
                if not part:
                    continue
                try:
                    cams.append(YardCamera.parse(zone, part))
                except ValueError as e:
                    raise ConfigError(f"CAMERA_YARD_{zone}: {e}") from None
        if yard_url and not cams:
            raise ConfigError("CAMERA_YARD_URL を書いたら CAMERA_YARD_GATE か CAMERA_YARD_WORK を少なくとも 1 つ書いてください")
        if len({c.channel for c in cams}) != len(cams):
            raise ConfigError("CAMERA_YARD_GATE・CAMERA_YARD_WORK に同じ通道を 2 回は書けません")
        burst: dict[int, int] = {}
        for part in (p.strip() for p in env.get("CAMERA_YARD_BURST", "").split(";")):
            if not part:
                continue
            ch, sep, shots = (x.strip() for x in part.partition(":"))
            if not sep or not ch.isdigit() or not shots.isdigit() or not 1 <= int(shots) <= len(BURST_OFFSETS):
                raise ConfigError(f"CAMERA_YARD_BURST={part!r}: 「通道:枚数」の形で、枚数は 1〜{len(BURST_OFFSETS)}（例 2:10;6:4;7:4）")
            if int(ch) not in {c.channel for c in cams if c.zone == "WORK"}:
                raise ConfigError(f"CAMERA_YARD_BURST の通道 {ch} は CAMERA_YARD_WORK に書いてある通道だけ")
            if int(ch) in burst:
                raise ConfigError(f"CAMERA_YARD_BURST に通道 {ch} を 2 回は書けません")
            burst[int(ch)] = int(shots)
        from .home import parse_homes
        try:
            homes = parse_homes(env.get("CAMERA_HOME", ""))
        except ValueError as e:
            raise ConfigError(f"CAMERA_HOME: {e}") from None
        if homes and not ptz_user:
            raise ConfigError("CAMERA_HOME を使うには CAMERA_NVR_PTZ_USER と CAMERA_NVR_PTZ_PASSWORD が要ります")
        watched = {c.channel for c in cams} if yard_url else set()
        for ch in homes:
            if ch not in watched:
                # 動きを見ていない通道は「没车」が分からない（戻し続けるか、一度も戻さないかになる）
                raise ConfigError(f"CAMERA_HOME の通道 {ch} は CAMERA_YARD_GATE か CAMERA_YARD_WORK にも書いてください（動きを見て戻すため）")
        try:
            look = parse_look_cameras(env.get("CAMERA_LOOK", ""))
        except ValueError as e:
            raise ConfigError(f"CAMERA_LOOK: {e}") from None
        if look and not relay_url:
            raise ConfigError("CAMERA_LOOK を使うには CAMERA_RELAY_URL と CAMERA_AGENT_KEY が要ります")
        return Config(
            look_cameras=tuple(look),
            yard_url=yard_url,
            yard_key=yard_key,
            yard_cameras=tuple(cams) if yard_url else (),
            yard_burst=burst if yard_url else {},
            home_presets=homes,
            yard_max_per_hour=num("CAMERA_YARD_MAX_PER_HOUR", 40, 1, 600),
            ffmpeg=env.get("CAMERA_FFMPEG", "").strip() or "ffmpeg",
            rtsp_port=num("CAMERA_RTSP_PORT", 554, 1, 65535),
            relay_url=relay_url,
            agent_key=agent_key,
            nvr_ptz_user=ptz_user,
            nvr_ptz_password=ptz_password,
            nvr_base=base,
            nvr_user=need("CAMERA_NVR_USER"),
            nvr_password=need("CAMERA_NVR_PASSWORD"),
            store_dir=need("CAMERA_STORE_DIR"),
            view_key=key.encode("utf-8"),
            allowed_origins=origins,
            http_port=num("CAMERA_HTTP_PORT", DEFAULT_HTTP_PORT, 1024, 65535),
            http_bind=env.get("CAMERA_HTTP_BIND", "0.0.0.0").strip() or "0.0.0.0",
            retention_days=num("CAMERA_RETENTION_DAYS", DEFAULT_RETENTION_DAYS, 1, 3650),
            max_store_mb=num("CAMERA_MAX_STORE_MB", DEFAULT_MAX_STORE_MB, 100, 10_000_000),
            min_free_mb=num("CAMERA_MIN_FREE_MB", DEFAULT_MIN_FREE_MB, 0, 10_000_000),
        )


def parse_look_cameras(text: str | None) -> list:
    """「看车牌」の通道（例 "2:0,0.1,1,0.9;7:0,0.25,1,0.75"・先が主）。CAMERA_LOOK と後端の PLATE_LOOK 引数で同じ形。
    違う通道を 2 つまで。形が悪ければ ValueError"""
    from .yard import YardCamera  # 循環を避ける
    cams = []
    for part in (p.strip() for p in (text or "").split(";")):
        if part:
            cams.append(YardCamera.parse("WORK", part))
    if len(cams) > 2 or len({c.channel for c in cams}) != len(cams):
        raise ValueError("違う通道を 2 つまで（先が主・後が補助）")
    return cams
