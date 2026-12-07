# Changelog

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
