# Landing font variants

These Apache-2.0 Roboto Slab / Roboto Condensed variants derive from the pinned shared assets in [the companion font inventory](../../../../packages/mcp-plugin/assets/fonts/README.md). [The manifest](../fonts.json) records input and output hashes. Font names, licenses, hinting and layout features remain embedded. The build also retains the original fonts and appends derivative provenance to `/fonts/NOTICE.txt`.

The landing uses Roboto Slab only at weight 550. Instancing that existing variable font at 550 removes unused variation data while preserving the requested glyph metrics. Regular and bold Roboto Condensed retain their existing weights. The fixed English landing uses Latin-1 plus general punctuation and Euro; other characters use the existing configured fallbacks. The access page keeps its original, wider Latin subsets.

Reproduce with FontTools 4.61.1 and WOFF2 support, using the original bytes identified by `source_file` and `source_sha256` in the manifest:

```sh
fonttools varLib.instancer slab-original.woff2 wght=550 --output slab-550.woff2
pyftsubset slab-550.woff2 --flavor=woff2 --unicodes=U+0000-00FF,U+2000-206F,U+20AC --layout-features='*' --name-IDs='*' --output-file=slab-landing.woff2
```

Apply the same `pyftsubset` command to the original regular and bold text faces without instancing. Name each output from its SHA-256 prefix as recorded in the manifest. No application dependency or build-time conversion/download is required. The three active files total 67,308 bytes, compared with 136,048 bytes for the original faces. Tests enforce the critical-byte budget, signatures, hashes, source identity, local loading and notices; real Chrome visual baselines check both viewport profiles.
