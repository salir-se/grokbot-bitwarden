# Saved sign-in forms

These forms test field detection on real websites without visiting them. Each file is a small rebuilt copy of one public, signed-out sign-in page. A person labels every text input. `bun run test:forms` shows the forms at their original addresses in Chrome with the network cut off, so no bot check can block a run. It runs on every pull request that changes code.

| Label                                          | Meaning                                                                                                    |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `data-expect="username"`, `password` or `totp` | The extension must recognize this role                                                                     |
| `data-expect="none"`                           | A decoy such as a search box, a hidden trap or a closed second login. It must stay without a role          |
| `data-state="…"`                               | A recognized field that is not freely selectable, for example `owner_clickup`. The default is `selectable` |

[`index.json`](index.json) lists each file once with its website, address and the day the page was read. A form can list exact `known` mistakes. The test fails for a new mistake, an unlabelled input, a file that is missing, unlisted or listed twice, and a known mistake that no longer happens.

A pass means that detection handles the page as it was on that day. It says nothing about the live website today, a completed sign-in or fields that a later step reveals.

## Add a form

1. Check that the website allows it. Never add a site from the [closed list](../../../../sites/gbb/src/closed-sites.ts) with a tool.
2. Open the page yourself with `bun run smoke:assisted --site=<name> --save-form`. See the [assisted check](../../../../sites/gbb/README.md#refresh-website-compatibility). Stop at the empty form.
3. Review the draft in `.output/login-forms/`. The tool removes values, scripts, styles, images, page text, queries and generated ids. Remove anything else that identifies a visit.
4. Replace every `review` label with what a person sees on the page. Don't copy the extension's own answer.
5. Move the file here, add it to `index.json` and run `bun run test:forms`.

Keep full page captures private. Commit only the structure that detection needs. The website names identify where a form was seen and imply no endorsement.
