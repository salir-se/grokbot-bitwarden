# 48 developer sites ranked for a Grok Bot Bitwarden demo

**Start with Supabase.** Give the bot a disposable project with two sample tables and ask which ones have row-level security enabled. The audience can check the answer on screen. For an incident response demo, use Datadog with synthetic traffic and a known error spike. Neon is a good fallback with a short list of preview branches.

## What we checked on 17 December 2026

All 48 additions had distinct entry hosts. In fresh signed-out Chrome profiles, **26 offered at least one selectable field immediately**. Eight more qualified after a sign-in choice and two after cookie setup. New Relic and HCP Terraform additionally offered a username with one-time owner approval. ClickUp offered both fields with one-time owner approval. Of these 39 sites, 13 exposed both roles. We kept the original ranking and updated the observations after the [follow-up checks](website-sample-expansion.md#developer-login-follow-up-on-17-december-2026). Buildkite displayed a verification widget. We stopped before interacting with it.

The [Stack Overflow developer survey](https://survey.stackoverflow.co/2026/technology/data/cloud-plat) helped us choose recognizable tools across deployment, infrastructure, databases, CI, packaging, reliability, AI and collaboration. The order below is our recommendation based on observed fields, extra steps and how easily a viewer could check the result. It does not measure popularity or sign-in success.

**Both** means the receiver offered a username and password. **Username** includes email addresses. No credentials were entered. Each question is a suggested read-only task for an authorized demo account with sample data. Before recording, verify the session separately, confirm the answer in the app and demonstrate clearing that site's browser data at the end.

## Rehearse these six first

| Rank | Entry page | Observed in Chrome | Suggested demo question |
|---:|---|---|---|
| 1 | [Supabase](https://supabase.com/dashboard/sign-in) | Both | Which demo tables have row-level security enabled? |
| 2 | [Datadog](https://app.datadoghq.com/account/login) | Both | Which service had the largest error spike during the test release? |
| 3 | [Neon](https://console.neon.tech/app/login) | Both | Which database branches still exist after the preview deploy? |
| 4 | [PlanetScale](https://app.planetscale.com/sign-in) | Both | Which schema changes are waiting for review? |
| 5 | [Packagist](https://packagist.org/login/) | Both | Which maintained packages last synced before the release? |
| 6 | [Buildkite](https://buildkite.com/login) | Both, verification widget visible | Which pipeline step failed first in the last build? |

## Check the remaining account steps

| Rank | Entry page | Observed in Chrome | Suggested demo question |
|---:|---|---|---|
| 7 | [MongoDB Atlas](https://account.mongodb.com/account/login) | Username | Which test clusters have backups enabled? |
| 8 | [Fly.io](https://fly.io/app/sign-in) | Username | Which regions host running instances of the sample app? |
| 9 | [PagerDuty](https://identity.pagerduty.com/) | Username | Which simulated incidents are still open? |
| 10 | [Gradle Plugin Portal](https://plugins.gradle.org/user/login) | Username | Which plugin release is the latest? |
| 11 | [Miro](https://miro.com/login/) | Username | What blockers are on the sprint board? |
| 12 | [monday.com](https://auth.monday.com/login) | Username | Which release tasks are overdue? |
| 13 | [Cursor](https://cursor.com/login) | Email after choice, unexpected branding | Which plan does the demo workspace use? |
| 14 | [Perplexity](https://www.perplexity.ai/) | Email after choice, sign-up wording | Which research threads mention the migration? |
| 15 | [RubyGems](https://rubygems.org/sign_in) | Password only | Which gems in the demo account have a recent release? |
| 16 | [Chocolatey](https://community.chocolatey.org/Users/Account/LogOn) | Password only | Which test packages are awaiting moderation? |
| 17 | [OVHcloud](https://www.ovh.com/auth/) | Password only | Which region hosts the example server? |

## Rehearse newly selectable forms

| Rank | Entry page | Observed in Chrome | Suggested demo question |
|---:|---|---|---|
| 18 | [Vercel](https://vercel.com/login) | Email | What changed in the last failed deployment? |
| 19 | [Sentry](https://sentry.io/auth/login/) | Both fields | Which new error affected the most test users? |
| 20 | [Docker Hub](https://hub.docker.com/login) | Username or email | Which image tags were updated this week? |
| 21 | [Netlify](https://app.netlify.com/login) | Both after email choice | Which preview deployment failed? |
| 22 | [Render](https://dashboard.render.com/login) | Both fields | Which service failed its health check? |
| 23 | [Linear](https://linear.app/login) | Email after choice | Which open issues block the next release? |
| 24 | [Railway](https://railway.com/login) | Email after choice | Which services were redeployed today? |
| 25 | [Grafana Cloud](https://grafana.com/auth/sign-in) | Username or email | Which alerts fired during the load test? |
| 26 | [Pulumi](https://app.pulumi.com/signin) | Username or email | Which stack had the most recent failed update? |
| 27 | [Redis Cloud](https://cloud.redis.io/) | Both fields | How much memory does the demo database use? |
| 28 | [Elastic Cloud](https://cloud.elastic.co/login) | Both fields | Which deployments have a degraded health status? |
| 29 | [Heroku](https://id.heroku.com/login) | Both after cookie setup | Which app had the most recent release? |
| 30 | [Aiven](https://console.aiven.io/login) | Email after cookie setup | Which database services are running? |
| 31 | [New Relic](https://login.newrelic.com/login) | Email with one-time owner approval | Which endpoint has the highest latency? |
| 32 | [Anthropic](https://platform.claude.com/login) | Email | How did daily model usage change this week? |
| 33 | [Mistral AI](https://console.mistral.ai/) | Email | Which model had the most requests? |
| 34 | [Anaconda](https://anaconda.org/account/login) | Email | Which package builds support Linux? |
| 35 | [ClickUp](https://app.clickup.com/login) | Both with one-time owner approval | Which sprint tasks are overdue? |

## Review an extra step or provider choice

| Rank | Entry page | Observed in Chrome | Suggested demo question |
|---:|---|---|---|
| 36 | [CircleCI](https://app.circleci.com/login) | Email after cookie rejection and login choice, human check visible | Which workflow most recently failed? |
| 37 | [Maven Central](https://central.sonatype.com/) | Identifier after cookie rejection and Sign In | What is the latest version of the demo artifact? |
| 38 | [Snyk](https://app.snyk.io/login) | Company email after SSO choice | Which test project has the most open findings? |
| 39 | [Travis CI](https://app.travis-ci.com/signin) | Provider choice | Which branch last passed its build? |
| 40 | [BrowserStack](https://www.browserstack.com/users/sign_in) | Browser verification | Which browser failed the last test run? |

## Review browser setup and failed checks

| Rank | Entry page | Observed in Chrome | Suggested demo question |
|---:|---|---|---|
| 41 | [Postman](https://identity.getpostman.com/login) | HTTP 403 | Which test collection failed its last run? |
| 42 | [OpenAI](https://platform.openai.com/login) | HTTP 403 | Which model had the highest test usage? |
| 43 | [Hugging Face](https://huggingface.co/login) | HTTP 403 | Which demo Spaces are running? |
| 44 | [HCP Terraform](https://app.terraform.io/login) | Username with one-time owner approval after the session check | Which workspace has a pending plan? |
| 45 | [Hetzner Cloud](https://console.hetzner.com/) | Security check before login | Which test instances are active? |
| 46 | [Vultr](https://my.vultr.com/) | HTTP 403 | Which regions have running instances? |
| 47 | [Airtable](https://airtable.com/login) | HTTP 403 | Which release checklist items are overdue? |
| 48 | [Canva](https://www.canva.com/login/) | HTTP 403 | Which release illustrations were updated this week? |

Cursor opened a SpaceXSI page branded Grok Build. Perplexity opened a dialog with sign-up wording. Confirm the intended account flow before using either for a demo. The [prepared browser comparison](website-sample-expansion.md#prepared-browser-comparison-on-17-december-2026) explains the remaining verification and GET restrictions. See the [full survey and limitations](website-sample-expansion.md#developer-expansion-on-17-december-2026).
