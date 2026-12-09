# Changelog

## 1.0.2 (2026-12-09)

## What's Changed
* Move Max Pages for Scrape Website into Options by @asveloper in https://github.com/leadsets/n8n-nodes-leadsets/pull/11


**Full Changelog**: https://github.com/leadsets/n8n-nodes-leadsets/compare/1.0.1...1.0.2

## 1.0.1 (2026-12-07)

## What's Changed
* Bump actions/checkout from 4 to 7 by @dependabot[bot] in https://github.com/leadsets/n8n-nodes-leadsets/pull/1
* Bump the minor-and-patch group with 2 updates by @dependabot[bot] in https://github.com/leadsets/n8n-nodes-leadsets/pull/2
* Bump actions/setup-node from 4 to 7 by @dependabot[bot] in https://github.com/leadsets/n8n-nodes-leadsets/pull/3
* Bump vitest from 3.2.7 to 5.1.2 by @dependabot[bot] in https://github.com/leadsets/n8n-nodes-leadsets/pull/5
* Bump eslint from 9.32.0 to 10.16.0 by @dependabot[bot] in https://github.com/leadsets/n8n-nodes-leadsets/pull/4
* Bump typescript from 5.9.2 to 7.0.2 by @dependabot[bot] in https://github.com/leadsets/n8n-nodes-leadsets/pull/6
* Merge 1.0.0 release into main and fix CI by @asveloper in https://github.com/leadsets/n8n-nodes-leadsets/pull/7

## New Contributors
* @dependabot[bot] made their first contribution in https://github.com/leadsets/n8n-nodes-leadsets/pull/1
* @asveloper made their first contribution in https://github.com/leadsets/n8n-nodes-leadsets/pull/7

**Full Changelog**: https://github.com/leadsets/n8n-nodes-leadsets/compare/1.0.0...1.0.1

## 1.0.0 (2026-12-07)

First public release of the Leadsets node for n8n.

- Leadsets API credential with an API key (password field) and a free credential test (`GET /v1/usage`).
- Person: Get Many, Get Best Contacts, Enrich.
- Company: Get Many, Enrich, Scrape Website, Get Open Roles.
- Email: Verify, grouped into calls of up to 100 across items.
- Account: Get Usage.
- Return All and Limit paging for searches; the last page asks only for what is left.
- Waits for `Retry-After` on full windows, retries with the same `Idempotency-Key`, never waits on weekly limits.
- `found: false` instead of a failure when Leadsets has no match.
- Waits for a free search slot on `too_many_concurrent` with growing pauses (about two minutes in all), without using up Max Retries.
- Gateway errors (502, 504) show as "Leadsets is temporarily unavailable" and are retried.
- Output modes (Simplified, Raw, Selected Fields) and use as an AI Agent tool.
