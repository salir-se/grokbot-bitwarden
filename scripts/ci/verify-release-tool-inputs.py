#!/usr/bin/env python3
import hashlib, os, pathlib, re, stat, sys
try:
    root = pathlib.Path(sys.argv[1])
    expected = {"package.json": "f68c088deb736942626af0e18a962af528b9c603bb6894e5abb2a6e800213fc9", "bun.lock": "aec2c3c21422dfe018ac916f5cc260b3139a2a9490d876a705d3962fff82f4c3"}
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
