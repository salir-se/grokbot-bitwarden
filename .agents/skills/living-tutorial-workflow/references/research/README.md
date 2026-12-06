# Research library

The three user-supplied research documents are available as searchable Markdown. The original source-page markers and bibliographic references are retained; embedded charts and meaningful vector diagrams are stored as relative WebP images. Figures are optional to load and their major labels or values are available in the text. No PDF reader is required.

## Start here

| Research document | Original pages | Use |
|---|---:|---|
| [Software Tutorial Video Design](software-tutorial-video-design/README.md) | 37 | JTBD, learning science, narrative structure, production, maintenance and metrics |
| [An Evidence-Based Playbook](evidence-based-playbook/README.md) | 16 | Task success, scene design, cognitive load, accessibility and evaluation |
| [Best Video Tutorial Books](best-video-tutorial-books/README.md) | 13 | Book review, principles, scene taxonomy, storytelling patterns and quality criteria |

Use [SOURCE_MAP.md](../SOURCE_MAP.md) to find relevant original page ranges. [manifest.json](manifest.json) maps those pages to one-based Markdown line offsets, identifies each figure, and records the original PDF SHA-256 for provenance. To read only pages 4–6, read from the start line of page 4 through the line before page 7; use the manifest rather than loading the full research file. Use the images only when visual detail is useful. Never load the complete research collection by default.

## Conversion boundaries

This is a format migration, not a new evidence review. Original prose, tables and references have been reconstructed from the PDF text layer, with heading and paragraph normalization, table continuation markers, and original link annotations where available. Visual assets are cropped figures, not full-page screenshots. Raster charts use compact WebP encoding; diagram images are lossless WebP. Small typography and the exact printed line wrapping are not preserved. Page-spanning tables retain their source-page boundaries and may contain continuation rows. Figure labels/values in text are transcriptions. The original book overview contains a clipped, illegible line in its scene-code screenshot; it is explicitly marked rather than invented. Some minor PDF-extraction artifacts may remain, especially punctuation, superscript reference placement, and text split across pages. Refer to the original source externally if exact typography or quotation fidelity is required.

The original research is not independently revalidated. Claims, metrics, and proposed heuristics must retain their original scope and uncertainty. The main skill's workflow and quality rules are authoritative for execution.
