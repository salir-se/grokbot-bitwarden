#!/usr/bin/env python3
"""Verify the lightweight research library's local references and page offsets."""
import json
import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
research = root / 'references/research'
manifest = json.loads((research / 'manifest.json').read_text(encoding='utf-8'))
assert len(manifest) == 3
assert not list(root.rglob('*.pdf')), 'Bundled PDFs must not remain'
count = 0
figures = 0
for source in manifest:
    path = research / source['markdown']
    body = path.read_text(encoding='utf-8')
    lines = body.splitlines()
    offsets = source['page_start_lines']
    assert len(offsets) == source['pages']
    for number in range(1, source['pages'] + 1):
        assert lines[offsets[str(number)] - 1] == f'<a id="page-{number}"></a>'
        count += 1
    links = set(re.findall(r'!\[[^\]]*\]\((images/[^)]+)\)', body))
    expected = {figure['file'] for figure in source['figures']}
    assert links == expected, (path, links ^ expected)
    for image in expected:
        data = (path.parent / image).read_bytes()
        assert data[:4] == b'RIFF' and data[8:12] == b'WEBP', image
        figures += 1
assert count == 66 and figures == 16
print(f'PASS: {len(manifest)} documents, {count} source-page anchors, {figures} image links, no bundled PDFs')
