#!/usr/bin/env python3
import hashlib, os, pathlib, re, stat, sys
try:
    root = pathlib.Path(sys.argv[1])
    expected = {"package.json": "09713e419bbc2dd42fb5ba744b2665beb4863320b53346fa78cda6e7ba088d87", "bun.lock": "7745d840120cd168f68121fda94ff87e83086a4ff67062c991ccfc3c0cfa61ff"}
    match = re.fullmatch(r"0\.1\.0-rc\.([1-9][0-9]*)", os.environ.get("RELEASE_CANDIDATE", ""))
    if not re.fullmatch(r"[0-9a-f]{40}", os.environ.get("SOURCE_SHA", "")) or not match or int(match[1]) > 9007199254740991:
        raise ValueError()
    if root.is_symlink() or not root.is_dir() or set(p.name for p in root.iterdir()) != set(expected):
        raise ValueError()
    for name, digest in expected.items():
        path = root / name
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_size > 1048576 or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError()
    print("release-tool-inputs: CLEAN")
except Exception:
    print("release-tool-inputs: ERROR", file=sys.stderr)
    sys.exit(1)
