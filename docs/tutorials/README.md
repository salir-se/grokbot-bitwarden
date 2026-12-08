# GBB tutorial production

GBB owns its tutorial source, scenarios, approved narration settings, music and publication commands in this repository. No Salir checkout is required. Salir remains the provenance of the selected original instrumental and narrator settings.

The developer-only tool is documented in [the production README](../../tools/tutorials/README.md). Generated captures, narration, model caches, review cuts and upload ledgers belong under ignored `.output/tutorials/`; credentials belong in the repository's existing SOPS stores or the operator environment. A rendered file is neither human approval nor proof of publication.

## Current films

| Source recipe | Purpose | Published reference |
| --- | --- | --- |
| [Ask me every time](../../tools/tutorials/recipes/ask-every-time/scenes.json) | Review one username/password request, approve it, then deny a separate TOTP request. Sample requests and notifications are simulated. | [First film with Salir music](https://www.youtube.com/watch?v=vfJov5lIqX0) |
| [Emergency reaction](../../tools/tutorials/recipes/emergency-reaction/scenes.json) | Disconnect first, save tab-local JSONL observations, then investigate before resuming. Illustrated incident with real local access-log controls. | [Second film](https://www.youtube.com/watch?v=NHUrdFBL9BU) |

These links are historical published references, not permission to change either upload. Every newly rendered cut needs its own review and explicit publication approval. The second film intentionally has no music.

[Reusable Salir instrumental, generator and provenance](assets/audio/salir-instrumental-v1/README.md) are versioned separately from final cuts. Keep the master clean; produce a separate ducked music stem for every revised timeline.

The installed [living tutorial workflow](../../.agents/skills/living-tutorial-workflow/SKILL.md) owns the editorial method. It stays read-only; project media and mutable production records do not belong inside the skill.
