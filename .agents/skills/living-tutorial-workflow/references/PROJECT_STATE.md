# Project state and skill isolation

The installed skill is reusable and read-only during ordinary runs. It may be installed globally or in a repository, and may serve many projects. Never store product secrets, local paths, private footage, run manifests, mutable profiles, or editorial history in it.

- `SKILL_ROOT`: directory of the loaded SKILL.md, for instructions, scripts and static assets.
- `PROJECT_ROOT`: product repository identified from the task. Respect its agent instructions and existing changes.
- `RUN_DIR`: writable output folder, default `<PROJECT_ROOT>/artifacts/tutorials/<feature-slug>/<run-id>/`, or user-designated path. Keep every generated artifact and run-relative media reference here.
- `STATE_DIR`: existing authorized project-local editorial state, or an explicitly approved separate project-scoped location. Suggested location `<PROJECT_ROOT>/artifacts/tutorials/_state/`, with `product-context/` and `memory/` beneath it. Do not create or update persistent history without authorization. Do not automatically commit output or state.

For a new run, read existing product/brand sources and authorized state, if present. `assets/product-context/` and `assets/memory/` are pristine seed templates, not writable shared state or verified product facts. If no approved state exists, derive context in the run artifacts, log that comparison history is absent, and continue. If persistent state is approved, copy seeds only for missing files; do not overwrite existing profiles or mix data across products. Use existing project conventions where available.

For a resumed run, inspect its manifest, project revision, assumptions and unresolved issues. Reopen stages affected by changed facts, constraints or media. Keep prior versions or a decision trail. Record content fingerprints with the run; append to published memory only after real publication is confirmed and the update is authorized. Stage 16 must not invent feedback or schedule monitoring.

Store approved production-profile, pronunciation guide, reference account aliases/environment (no credentials), series dependency graph and reviewer findings in authorized project-scoped state. Store each rendered asset hash and lifecycle status separately. Never silently mark approved/published; revision changes invalidate approval. Pre-publication QA lessons are distinct from audience analytics.

Keep approved soundtrack source locators, hashes, rights/attribution records, series musical style, and mix preferences in authorized project-scoped state. Do not assume cross-project music rights or store music in the installed skill.
