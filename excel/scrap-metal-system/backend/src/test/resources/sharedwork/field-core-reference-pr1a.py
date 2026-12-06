"""Independent, standard-library-only reference for the NEW core contract; old assets untouched."""
import hashlib, json, struct, sys
from pathlib import Path
DOMAIN = "field-core-contract/2026-10-03/pr1a"
MAX = 9007199254740991

def frame(value):
    if value is None: return b"\x00"
    if value is False: return b"\x01"
    if value is True: return b"\x02"
    if isinstance(value, int):
        assert 0 <= value <= MAX
        return b"\x03" + struct.pack(">q", value)
    if isinstance(value, str):
        data = value.encode("utf-8")
        return b"\x04" + struct.pack(">i", len(data)) + data
    assert isinstance(value, list)
    return b"\x05" + struct.pack(">i", len(value)) + b"".join(frame(v) for v in value)

def canonical_node(value):
    if isinstance(value, dict):
        return ["object", [[k, canonical_node(value[k])] for k in sorted(value)]]
    if isinstance(value, list): return ["array", [canonical_node(v) for v in value]]
    return value

def canonical(kind, request, principal):
    business = {k:v for k,v in request.items() if k not in {"wireVersion", "clientSessionKey", "requestId", "deviceKey"}}
    return frame([DOMAIN, kind, "sw-wire/1", "sw-digest/2", principal["kind"], principal["id"], principal["deviceKey"], principal["shiftId"], principal["mode"], canonical_node(business)])

def verify(path):
    data = json.loads(Path(path).read_text())
    for v in data["vectors"]:
        raw = canonical(v["kind"], v["request"], data["principal"])
        assert raw.hex() == v["hex"] and hashlib.sha256(raw).hexdigest() == v["sha256"] and len(raw) == v["byteLength"], v["name"]
    print(f"{len(data['vectors'])} independent reference vectors match")

if __name__ == "__main__": verify(sys.argv[1])
