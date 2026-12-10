# Development skill provenance

These bundles guide development agents. They are separate from application dependencies and from the product companion skill in `plugins/grok-bitwarden/skills/`. Inventory checked on 2026-12-09 for source release candidate `0.1.0-rc.4`.

| Bundle | Evidence retained here | License status |
| --- | --- | --- |
| `security-audit` | [MIT license](security-audit/LICENSE), copyright 2025–2026 Cloudflare, Inc.; imported with the foundation verification work in commit `09f295b` | MIT grant retained. Preserve its notice with redistributed copies/substantial portions. Local edits do not erase upstream attribution. |
| `proactive-requirements-resolution` | [MIT license](proactive-requirements-resolution/LICENSE), copyright 2026 Contributors to Proactive Requirements Resolution; imported in commit `586748e` | MIT grant retained. Preserve its notice with redistributed copies/substantial portions. |
| `adr-architect` | Imported in commit `90dfb27`; no LICENSE, upstream source or original redistribution grant recorded in the bundle/history inspected | Unresolved provenance. |
| `brainstorming-orchestrator` | Imported in commit `90dfb27`; no LICENSE, upstream source or original redistribution grant recorded in the bundle/history inspected | Unresolved provenance. |
| `bug-hunter` | Imported in commit `586748e`; no LICENSE, upstream source or original redistribution grant recorded in the bundle/history inspected | Unresolved provenance. |
| `well-architected` | Imported in commit `bcce892`; no LICENSE, upstream source or original redistribution grant recorded in the bundle/history inspected | Unresolved provenance. |
| `living-tutorial-workflow` | Version 1.4.1 imported in commit `09b36d1`; no LICENSE, upstream source or original redistribution grant recorded in the bundle/history inspected | Unresolved provenance. Research citations inside it do not license the bundle itself or every cited work. |

The root Apache-2.0 license cannot establish rights the project does not own. Do not invent upstream authorship or put a new license grant in an unknown-origin directory. Before redistributing the five unresolved bundles, obtain and retain the actual grant/notice and original source, or exclude those files from that distribution.

The existing npm/release ZIP builders take explicit application/plugin inputs and do not package `.agents/skills/`. Full repository copies and source archives can include the tracked bundles and need their own rights review. This missing evidence is a redistribution blocker for the affected files, not proof of infringement or a failure of the production dependency-license gate. See the [complete attribution inventory](../../docs/architecture/licensing-and-attribution.md).
