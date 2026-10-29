# -*- coding: utf-8 -*-
"""DSH pet TTS local HTTP service (multi-backend: MiniMax primary, edge-tts spare).

GET /tts?text=...                                  -> audio/mpeg, uses locked config (backend chain)
GET /tts?text=...&backend=..&voice=..&pitch=..&rate=..  -> audition with explicit params, no config change
GET /voices                                        -> JSON voices grouped by backend (tags carry backend name)
GET /config                                        -> current config JSON
GET /config?backend=..&voice=..&pitch=..&rate=..    -> set + persist config (the ONLY config write path)
GET /health                                        -> {"ok": true, backends status}

Config v2 (pet-tts-config.json):
  {"active": "minimax", "tune": {"pitch": "-15Hz", "rate": "+0%"},
   "voices": {"minimax": "female-shaonv", "edge": "zh-CN-XiaoxiaoNeural"}}
Old v1 {"voice","pitch","rate"} is auto-migrated on load.

Tune params stay global and backend-neutral: pitch in Hz, rate in %.
MiniMax mapping: speed = 1 + rate/100 clamped [0.5, 2.0]; pitch ~= Hz/15 semitones clamped [-12, 12].
MiniMax key is read from ~/.dsh/.credentials.yaml (MINIMAX_API_KEY / MINIMAX_GROUP_ID),
never from the config file.
"""
import asyncio
import hashlib
import json
import os
import re
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    import edge_tts
except Exception:  # edge backend simply unavailable
    edge_tts = None

HOST = "127.0.0.1"
PORT = int(os.environ.get("PET_TTS_PORT", "8377"))
CONFIG_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "pet-tts-config.json")
CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "_tts_cache")
CRED_FILE = os.path.join(os.path.expanduser("~"), ".dsh", ".credentials.yaml")
MINIMAX_BASE = "https://api.minimaxi.com/v1"

DEFAULT_CONFIG = {
    "active": "minimax",
    "tune": {"pitch": "-15Hz", "rate": "+0%"},
    "voices": {"minimax": "female-shaonv", "edge": "zh-CN-XiaoxiaoNeural"},
}

BACKEND_ORDER = ["minimax", "edge"]

# curated MiniMax system voices: (voice_id, name, gender, tags)
MINIMAX_VOICES = [
    ("female-shaonv", "少女音", "女", ["MiniMax", "甜美", "活泼"]),
    ("female-tianmei", "甜妹", "女", ["MiniMax", "软萌", "亲切"]),
    ("female-yujie", "御姐", "女", ["MiniMax", "成熟", "磁性"]),
    ("female-chengshu", "成熟", "女", ["MiniMax", "稳重", "讲述"]),
    ("female-shaonv-jingpin", "少女·精品", "女", ["MiniMax", "精品", "甜美"]),
    ("female-yujie-jingpin", "御姐·精品", "女", ["MiniMax", "精品", "磁性"]),
    ("male-qn-qingse", "青涩青年", "男", ["MiniMax", "清澈", "少年感"]),
    ("male-qn-jingying", "精英青年", "男", ["MiniMax", "干练", "商务"]),
    ("male-qn-daxuesheng", "大学生", "男", ["MiniMax", "阳光", "日常"]),
    ("male-qn-badao", "霸道总裁", "男", ["MiniMax", "低沉", "磁性"]),
    ("male-qn-qingse-jingpin", "青涩·精品", "男", ["MiniMax", "精品", "清澈"]),
    ("male-qn-jingying-jingpin", "精英·精品", "男", ["MiniMax", "精品", "干练"]),
]

# friendly Chinese nicknames for common edge zh-CN voices
VOICE_CN = {
    "XiaoxiaoNeural": "晓晓", "XiaoyiNeural": "晓伊", "YunjianNeural": "云健",
    "YunxiNeural": "云希", "YunxiaNeural": "云夏", "YunyangNeural": "云扬",
    "XiaobeiNeural": "晓北", "XiaoniNeural": "晓妮", "XiaomengNeural": "晓梦",
    "XiaomoNeural": "晓墨", "XiaohanNeural": "晓涵", "XiaoruiNeural": "晓睿",
    "XiaoshuangNeural": "晓双", "XiaoxuanNeural": "晓萱", "XiaoyouNeural": "晓悠",
}
PERSONALITY_CN = {
    "Warm": "温暖", "Lively": "活泼", "Sunshine": "阳光", "Passion": "激情",
    "Friendly": "亲切", "Cheerful": "开朗", "Calm": "沉稳", "Cute": "可爱",
    "Humorous": "幽默", "Bright": "清亮", "Professional": "专业", "Reliable": "可靠",
}
CATEGORY_CN = {
    "News": "新闻", "Novel": "小说", "Cartoon": "卡通", "Sports": "体育",
    "Conversation": "对话", "Copilot": "助手", "Dialect": "方言",
}

_config = None
_edge_voices_cache = None
_minimax_ids_cache = None
_backend_health = {"minimax": "untested", "edge": "untested"}


# ---------------- config ----------------

def load_config():
    global _config
    if _config is not None:
        return _config
    cfg = None
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                cfg = json.load(f)
        except Exception:
            cfg = None
    if not cfg:
        cfg = dict(DEFAULT_CONFIG)
    if "voice" in cfg:  # v1 migration
        cfg = {
            "active": "minimax",
            "tune": {"pitch": cfg.get("pitch", "-15Hz"), "rate": cfg.get("rate", "+0%")},
            "voices": {"minimax": DEFAULT_CONFIG["voices"]["minimax"],
                       "edge": cfg.get("voice", DEFAULT_CONFIG["voices"]["edge"])},
        }
        _config = cfg
        save_config(cfg)
    for k in ("active", "tune", "voices"):
        if k not in cfg:
            cfg[k] = DEFAULT_CONFIG[k]
    _config = cfg
    return cfg


def save_config(cfg=None):
    global _config
    if cfg is None:
        cfg = _config
    _config = cfg
    with open(CONFIG_FILE, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)


def parse_tune(pitch, rate):
    p = pitch or "+0Hz"
    r = rate or "+0%"
    pnum = int(p.replace("Hz", "").replace("+", "") or 0)
    rnum = int(r.replace("%", "").replace("+", "") or 0)
    return pnum, rnum


# ---------------- credentials ----------------

def minimax_credentials():
    try:
        with open(CRED_FILE, "r", encoding="utf-8") as f:
            text = f.read()
        key = re.search(r"^\s*MINIMAX_API_KEY\s*:\s*[\"']?([^\"'\s,]+)", text, re.M)
        gid = re.search(r"^\s*MINIMAX_GROUP_ID\s*:\s*[\"']?([^\"'\s,]+)", text, re.M)
        if key and gid:
            return key.group(1), gid.group(1)
    except Exception:
        pass
    return None, None


# ---------------- backends ----------------

def synth_minimax(text, voice_id, pitch_hz, rate_pct):
    """Return mp3 bytes. Raises on any failure."""
    key, gid = minimax_credentials()
    if not key:
        raise RuntimeError("MiniMax key missing in ~/.dsh/.credentials.yaml")
    speed = max(0.5, min(2.0, 1.0 + rate_pct / 100.0))
    pitch = max(-12, min(12, int(round(pitch_hz / 15.0))))
    body = json.dumps({
        "model": "speech-02-hd",
        "text": text,
        "stream": False,
        "voice_setting": {"voice_id": voice_id, "speed": speed, "vol": 1.0, "pitch": pitch},
        "audio_setting": {"sample_rate": 32000, "bitrate": 128000, "format": "mp3", "channel": 1},
    }).encode("utf-8")
    req = urllib.request.Request(
        MINIMAX_BASE + "/t2a_v2?GroupId=" + gid, data=body,
        headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"},
        method="POST")
    with urllib.request.urlopen(req, timeout=20) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    br = payload.get("base_resp") or {}
    if br.get("status_code", 0) != 0:
        raise RuntimeError("MiniMax %s: %s" % (br.get("status_code"), br.get("status_msg")))
    audio_hex = (payload.get("data") or {}).get("audio")
    if not audio_hex:
        raise RuntimeError("MiniMax empty audio")
    return bytes.fromhex(audio_hex)


async def _edge_synth_async(text, voice, pitch, rate):
    chunks = []
    c = edge_tts.Communicate(text, voice, pitch=pitch, rate=rate)
    async for ch in c.stream():
        if ch["type"] == "audio":
            chunks.append(ch["data"])
    if not chunks:
        raise RuntimeError("edge-tts empty audio")
    return b"".join(chunks)


def synth_edge(text, voice, pitch_hz, rate_pct):
    if edge_tts is None:
        raise RuntimeError("edge_tts not installed")
    p = ("%+dHz" % pitch_hz)
    r = ("%+d%%" % rate_pct)
    return asyncio.run(_edge_synth_async(text, voice, p, r))


def synth_chain(text, backend, voice, pitch_hz, rate_pct, allow_failover=True):
    """Try the requested backend first, then the spare (locked playback only).
    Auditions (allow_failover=False) stay on the requested backend so the user
    hears exactly the voice they clicked."""
    cfg = load_config()
    order = [backend] + ([b for b in BACKEND_ORDER if b != backend] if allow_failover else [])
    tried = []
    for b in order:
        vid = voice if b == backend else cfg["voices"].get(b)
        try:
            if b == "minimax":
                data = synth_minimax(text, vid, pitch_hz, rate_pct)
            else:
                data = synth_edge(text, vid, pitch_hz, rate_pct)
            _backend_health[b] = "ok"
            return data, b, tried
        except Exception as e:
            msg = str(e)[:120]
            _backend_health[b] = "fail: " + msg
            tried.append({"backend": b, "error": msg})
            print("[tts] backend %s failed: %s" % (b, msg), flush=True)
    raise RuntimeError(json.dumps({"tried": tried}, ensure_ascii=False))


# ---------------- voice list ----------------

def minimax_voice_ids():
    """System voice ids from get_voice (cached); None on failure."""
    global _minimax_ids_cache
    if _minimax_ids_cache is not None:
        return _minimax_ids_cache
    key, gid = minimax_credentials()
    if not key:
        return None
    try:
        req = urllib.request.Request(
            MINIMAX_BASE + "/get_voice?GroupId=" + gid,
            data=json.dumps({"voice_type": "all"}).encode("utf-8"),
            headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"},
            method="POST")
        with urllib.request.urlopen(req, timeout=15) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        _minimax_ids_cache = set(v.get("voice_id") for v in (payload.get("system_voice") or []))
    except Exception:
        _minimax_ids_cache = None
    return _minimax_ids_cache


def list_minimax_voices():
    ids = minimax_voice_ids()
    out = []
    for vid, name, gender, tags in MINIMAX_VOICES:
        if ids is not None and vid not in ids:
            continue
        out.append({"id": vid, "name": name, "gender": gender, "tags": list(tags),
                    "backend": "minimax"})
    return out


async def _fetch_edge_voices():
    return await edge_tts.list_voices()


def list_edge_voices():
    global _edge_voices_cache
    if _edge_voices_cache is not None or edge_tts is None:
        return _edge_voices_cache or []
    try:
        all_voices = asyncio.run(_fetch_edge_voices())
    except Exception:
        _edge_voices_cache = []
        return []
    out = []
    for v in all_voices:
        if not v["ShortName"].startswith("zh-CN"):
            continue
        short = v["ShortName"].replace("zh-CN-", "")
        name = VOICE_CN.get(short, short.replace("Neural", ""))
        tags = ["Edge"]
        personality = (v.get("VoiceTag") or {}).get("VoicePersonalities", [])
        categories = (v.get("VoiceTag") or {}).get("TailoredScenarios", [])
        tags += [PERSONALITY_CN.get(t, t) for t in personality[:2]]
        tags += [CATEGORY_CN.get(t, t) for t in categories[:2]]
        out.append({"id": v["ShortName"], "name": name,
                    "gender": "女" if v.get("Gender") == "Female" else "男",
                    "tags": tags, "backend": "edge"})
    _edge_voices_cache = out
    return out


# ---------------- HTTP ----------------

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        if u.path == "/health":
            cfg = load_config()
            self._json({"ok": True, "active": cfg["active"], "tune": cfg["tune"],
                        "voices": cfg["voices"], "backends": dict(_backend_health)})
        elif u.path == "/config":
            self.handle_config(q)
        elif u.path == "/voices":
            self.handle_voices()
        elif u.path == "/tts":
            self.handle_tts(q)
        else:
            self._json({"error": "not found"}, 404)

    def handle_config(self, q):
        cfg = load_config()
        changed = False
        if q.get("backend") in BACKEND_ORDER:
            cfg["active"] = q["backend"]
            changed = True
        if q.get("voice"):
            target = q.get("backend") if q.get("backend") in BACKEND_ORDER else cfg["active"]
            cfg["voices"][target] = q["voice"]
            changed = True
        if q.get("pitch"):
            cfg["tune"]["pitch"] = q["pitch"]
            changed = True
        if q.get("rate"):
            cfg["tune"]["rate"] = q["rate"]
            changed = True
        if changed:
            save_config(cfg)
        self._json(cfg)

    def handle_voices(self):
        cfg = load_config()
        voices = list_minimax_voices() + list_edge_voices()
        active = cfg["active"]
        self._json({"voices": voices, "current": {
            "backend": active,
            "voice": cfg["voices"].get(active),
            "pitch": cfg["tune"]["pitch"],
            "rate": cfg["tune"]["rate"],
        }})

    def handle_tts(self, q):
        text = (q.get("text") or "").strip()
        if not text:
            self._json({"error": "missing text"}, 400)
            return
        cfg = load_config()
        audition = any(q.get(k) for k in ("backend", "voice", "pitch", "rate"))
        backend = q.get("backend") if q.get("backend") in BACKEND_ORDER else cfg["active"]
        voice = q.get("voice") or cfg["voices"].get(backend)
        tune_pitch, tune_rate = parse_tune(cfg["tune"]["pitch"], cfg["tune"]["rate"])
        if q.get("pitch"):
            tune_pitch, _ = parse_tune(q["pitch"], "+0%")
        if q.get("rate"):
            _, tune_rate = parse_tune("+0Hz", q["rate"])

        os.makedirs(CACHE_DIR, exist_ok=True)
        key = hashlib.md5("|".join([backend, voice or "", str(tune_pitch),
                                    str(tune_rate), text]).encode("utf-8")).hexdigest()
        cache_file = os.path.join(CACHE_DIR, key + ".mp3")
        if not audition and os.path.exists(cache_file):
            with open(cache_file, "rb") as f:
                data = f.read()
            self._audio(data)
            return
        try:
            print("[tts] synth %s/%s (%d chars): %s" % (backend, voice, len(text), text[:40]), flush=True)
            data, used, _tried = synth_chain(text, backend, voice, tune_pitch, tune_rate,
                                             allow_failover=not audition)
            if not audition:
                with open(cache_file, "wb") as f:
                    f.write(data)
            self._audio(data)
        except Exception as e:
            try:
                detail = json.loads(str(e))
            except Exception:
                detail = {"error": str(e)[:200]}
            self._json(detail, 502)

    def _audio(self, data):
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "audio/mpeg")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    load_config()
    print("[pet-tts] multi-backend server on http://%s:%d" % (HOST, PORT), flush=True)
    print("[pet-tts] active=%s voices=%s tune=%s" % (
        _config["active"], json.dumps(_config["voices"], ensure_ascii=False),
        json.dumps(_config["tune"], ensure_ascii=False)), flush=True)
    key, _gid = minimax_credentials()
    print("[pet-tts] minimax key: %s | edge_tts: %s" % (
        "loaded" if key else "MISSING",
        edge_tts.__version__ if edge_tts else "missing"), flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
