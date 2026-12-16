# Proposed additions to the developer compatibility sample

Keep the [52 existing sites](website-sample-expansion.md#email-steps-and-background-requests-on-16-december-2026), including failed checks. These 48 candidates would bring the sample to 100. They are proposals only. No entry URLs, field results or support claims have been added to the directory.

The [2026 Stack Overflow Developer Survey](https://survey.stackoverflow.co/2026/technology/data) informed the choice of tools, including its [reported cloud development usage](https://survey.stackoverflow.co/2026/technology/data/cloud-plat). The survey measures technology use. It cannot rank sign-in traffic. The groups below also cover adjacent tasks such as publishing a package, checking a production alert or reviewing a design. The order is a proposed testing priority, with six candidates per group.

| Priority | Workflow | Proposed sites |
|---|---|---|
| 1 | Deploy an application | Vercel, Netlify, Render, Railway, Fly.io, Heroku |
| 2 | Run infrastructure | Docker Hub, Hetzner Cloud, OVHcloud, Vultr, Pulumi, HCP Terraform |
| 3 | Manage databases | Supabase, MongoDB Atlas, Neon, PlanetScale, Redis Cloud, Aiven |
| 4 | Build and test software | CircleCI, Buildkite, Travis CI, BrowserStack, Postman, Snyk |
| 5 | Publish and distribute packages | RubyGems, Packagist, Maven Central, Gradle Plugin Portal, Anaconda, Chocolatey |
| 6 | Investigate incidents | Sentry, Datadog, Grafana Cloud, New Relic, PagerDuty, Elastic Cloud |
| 7 | Develop with AI | OpenAI, Anthropic, Hugging Face, Cursor, Perplexity, Mistral AI |
| 8 | Coordinate a team | Linear, Miro, ClickUp, Airtable, monday.com, Canva |

### How to prioritize the first checks

Within the deployment group, [reported cloud usage](https://survey.stackoverflow.co/2026/technology/data/cloud-plat) favors Vercel (10.7%) and Netlify (5.6%) before Heroku (3.6%), Fly.io (3.2%), Render (3.0%) and Railway (2.6%). The [testing and reliability question](https://survey.stackoverflow.co/2026/technology/data) also supports prioritizing Postman (grouped with Newman), Sentry and Datadog. Each percentage describes responses to its own question. Tool use is only indirect evidence for a related hosted service such as Docker Hub or MongoDB Atlas. For adjacent workflow choices such as team coordination, validate usage with the intended audience before claiming a ranking.

Before adding a candidate, confirm a stable public entry with no tenant, account or redirect token. Record any shared identity provider and replace pure aliases to avoid counting the same sign-in twice. Preserve sites that require SSO or a human check as such. Once approved, use fresh signed-out profiles, separate cookie preparation from sign-in choices, and keep the screenshots private. Report first-screen, after-setup and after-choice results separately. A verified session needs independent evidence.
