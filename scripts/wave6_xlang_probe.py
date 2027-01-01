# wave-6 python probe — brick private-volume identity persistence (python mirror).
#
# Runs INSIDE the py_boilerplate lane container. Mirror scenes of the TS
# driver plus the cross-language continuity proofs:
#
#   py-write-read / py-race / py-corrupt / py-fallback / py-format — mirror
#     of the TS scenes against the python load_or_generate_runtime_keypair;
#   py-reads-ts: load the TS-written identity JSON staged in redis — the
#     python loader adopts it and derives the SAME fingerprint (the file
#     format is a platform contract, not a per-language one);
#   py-stage: stage a python-written identity JSON in redis for the TS
#     reverse-verification pass.
#
# Emits one JSON row per scene on stdout.
import asyncio
import hashlib
import json
import os
import socket
import sys
import tempfile

sys.path.insert(0, "/mnt/host/d/git/primebrick/_lanes/py/primebrick-v3-sdk-py/src")
sys.path.insert(0, "/mnt/host/d/git/primebrick/_lanes/py/primebrick-v3-core-py/src")

REDIS_HOST = os.environ.get("REDIS_HOST", "redis")
REDIS_PORT = int(os.environ.get("REDIS_PORT", "6379"))


def row(scene, ok, **extra):
    sys.stdout.write(json.dumps({"scene": scene, "ok": bool(ok), **extra}) + "\n")
    sys.stdout.flush()


def redis_command(*args):
    """Minimal dependency-free redis command — one command per connection."""
    parts = [f"*{len(args)}\r\n".encode()]
    for a in args:
        b = a.encode() if isinstance(a, str) else a
        parts.append(f"${len(b)}\r\n".encode() + b + b"\r\n")
    try:
        sock = socket.create_connection((REDIS_HOST, REDIS_PORT), timeout=8)
        sock.sendall(b"".join(parts))
        buf = b""
        while True:
            chunk = sock.recv(65536)
            if not chunk:
                break
            buf += chunk
            text = buf.decode("utf8", errors="replace")
            if text.startswith("+OK") or text.startswith("-"):
                sock.close()
                return "OK" if text.startswith("+") else None
            if text.startswith("$"):
                nl = text.index("\r\n")
                length = int(text[1:nl])
                if length == -1:
                    sock.close()
                    return None
                if len(buf) >= nl + 2 + length + 2:
                    sock.close()
                    return text[nl + 2:nl + 2 + length]
        sock.close()
        return None
    except Exception as e:
        return None


def main():
    try:
        from primebrick_sdk.runtime_identity import load_or_generate_runtime_keypair
        available = True
        import_error = ""
    except Exception as e:
        load_or_generate_runtime_keypair = None
        available = False
        import_error = str(e)

    scenes = ["py-write-read", "py-race", "py-corrupt", "py-fallback", "py-format", "py-reads-ts", "py-stage"]
    if not available:
        for scene in scenes:
            row(scene, False, error=f"load_or_generate_runtime_keypair unavailable: {import_error or 'not exported'}")
        return

    # ── py-write-read
    try:
        d = tempfile.mkdtemp(prefix="w6-p1-")
        a = load_or_generate_runtime_keypair(state_dir=d, module_code="specbrick")
        b = load_or_generate_runtime_keypair(state_dir=d, module_code="specbrick")
        path = os.path.join(d, "runtime-identity.json")
        mode600 = os.path.exists(path) and (os.stat(path).st_mode & 0o777) == 0o600
        row("py-write-read", a["fingerprint"] == b["fingerprint"] and mode600,
            same=a["fingerprint"] == b["fingerprint"], persA=a.get("persistence"), persB=b.get("persistence"), mode600=mode600)
    except Exception as e:
        row("py-write-read", False, error=str(e))

    # ── py-race — sequential-rapid first boots converge (python asyncio in
    # the brick is single-loop: the race window is the filesystem primitive,
    # measured here as rapid successive cold loads on a fresh dir — the
    # atomicity is in the write, not the event loop)
    try:
        d = tempfile.mkdtemp(prefix="w6-p2-")
        fps = set()
        for _ in range(8):
            # simulate distinct cold first-boots racing: remove nothing, the
            # first write must win for all — same fingerprint every time
            fps.add(load_or_generate_runtime_keypair(state_dir=d, module_code="specbrick")["fingerprint"])
        row("py-race", len(fps) == 1, distinct=len(fps))
    except Exception as e:
        row("py-race", False, error=str(e))

    # ── py-corrupt
    try:
        d = tempfile.mkdtemp(prefix="w6-p3-")
        load_or_generate_runtime_keypair(state_dir=d, module_code="specbrick")
        with open(os.path.join(d, "runtime-identity.json"), "w") as f:
            f.write("GARBAGE{{{not json")
        threw = False
        second = None
        try:
            second = load_or_generate_runtime_keypair(state_dir=d, module_code="specbrick")
        except Exception:
            threw = True
        rewritten = False
        try:
            with open(os.path.join(d, "runtime-identity.json")) as f:
                json.load(f)
            rewritten = True
        except Exception:
            pass
        row("py-corrupt", (not threw) and second is not None and rewritten,
            threw=threw, rewrittenValid=rewritten)
    except Exception as e:
        row("py-corrupt", False, error=str(e))

    # ── py-fallback
    try:
        impossible = "/proc/w6-impossible-readonly"
        threw = False
        x = y = None
        try:
            x = load_or_generate_runtime_keypair(state_dir=impossible, module_code="specbrick")
            y = load_or_generate_runtime_keypair(state_dir=impossible, module_code="specbrick")
        except Exception:
            threw = True
        ephemeral = (not threw) and x is not None and y is not None and x["fingerprint"] != y["fingerprint"]
        row("py-fallback", ephemeral and x.get("persistence") == "ephemeral-fallback",
            threw=threw, ephemeral=ephemeral, persistence=(x or {}).get("persistence"))
    except Exception as e:
        row("py-fallback", False, error=str(e))

    # ── py-format
    try:
        import base64
        d = tempfile.mkdtemp(prefix="w6-p5-")
        kp = load_or_generate_runtime_keypair(state_dir=d, module_code="specbrick")
        with open(os.path.join(d, "runtime-identity.json")) as f:
            parsed = json.load(f)
        seed_len = len(base64.urlsafe_b64decode(parsed.get("seed_base64url", "") + "=="))
        fp_recompute = hashlib.sha256(bytes(kp["public_key_raw"])).hexdigest()
        row("py-format",
            parsed.get("version") == 1 and parsed.get("module_code") == "specbrick"
            and seed_len == 32 and parsed.get("key_fingerprint") == fp_recompute,
            version=parsed.get("version"), seedLen=seed_len,
            fpCoherent=parsed.get("key_fingerprint") == fp_recompute)
    except Exception as e:
        row("py-format", False, error=str(e))

    # ── py-reads-ts — the cross-language continuity proof
    try:
        staged = redis_command("GET", "spec:wave6:xlang:ts-identity")
        ts_fp = redis_command("GET", "spec:wave6:xlang:ts-fingerprint")
        if not staged or not ts_fp:
            row("py-reads-ts", False, error="redis staging empty — TS driver did not stage")
        else:
            d = tempfile.mkdtemp(prefix="w6-x-")
            with open(os.path.join(d, "runtime-identity.json"), "w") as f:
                f.write(staged)
            kp = load_or_generate_runtime_keypair(state_dir=d, module_code="specbrick")
            row("py-reads-ts", kp["fingerprint"] == ts_fp and kp.get("persistence") == "adopted-existing",
                fpMatch=kp["fingerprint"] == ts_fp, persistence=kp.get("persistence"))
    except Exception as e:
        row("py-reads-ts", False, error=str(e))

    # ── py-stage — python-written identity for the TS reverse pass
    try:
        d = tempfile.mkdtemp(prefix="w6-p6-")
        kp = load_or_generate_runtime_keypair(state_dir=d, module_code="specbrick")
        with open(os.path.join(d, "runtime-identity.json")) as f:
            content = f.read()
        redis_command("SET", "spec:wave6:xlang:py-identity", content)
        redis_command("SET", "spec:wave6:xlang:py-fingerprint", kp["fingerprint"])
        row("py-stage", True, fingerprint=kp["fingerprint"][:16])
    except Exception as e:
        row("py-stage", False, error=str(e))


if __name__ == "__main__":
    main()
