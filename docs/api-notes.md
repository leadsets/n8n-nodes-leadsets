# API notes: brief vs live docs vs route code

Checked on 7 December 2026 against:

- the Leadsets API route code in the `leadsets/mcp` repo (`src/server.ts`, `src/core/*.ts`, `src/limits/*.ts`, `src/rest/idempotency.ts`, `src/auth/auth.ts`), at commit `3dcf35d`
- the live docs at https://www.leadsets.ai/docs (the `.md` pages for every endpoint)
- a no-key call to `GET https://api.leadsets.ai/v1/usage` and `POST /v1/people/search` with an invalid key (both 401, error shape as documented)

Order of trust, as the brief asks: route code, then live docs, then the brief.

No live call with a real key has been made yet. Every item below marked **live check** still needs one run in `npm run dev` with Arslan's test key.

## Open items from section 19 of the brief

| # | Item | Answer | Source |
|---|---|---|---|
| 1 | GitHub org, repo, npm owner | Repo is `github.com/leadsets/n8n-nodes-leadsets`. The npm owner is the `leadsetsai` org (decided 7 Dec 2026; it already owns `@leadsetsai/sdk`, maintainer `leadsets.ai`). The package stays unscoped, `n8n-nodes-leadsets`; both it and `@leadsetsai/n8n-nodes-leadsets` were still free on npm on 7 Dec 2026. | Arslan |
| 2 | `has_verified_email` or `verified_email` | `has_verified_email`. The schema (zod 4, default object mode) drops unknown keys without an error, so `verified_email` would be silently ignored and the search would not be filtered. The Postman collection at `/workspace/leadsets/postman` is not on this machine, so it could not be checked. | `src/core/searchPeople.ts` |
| 3 | `limit` above 10 on Free | Clamped to 10, no 400. `peopleCap` and the company `reserve` take `min(limit, 10)` on Free. The node needs no plan check: a short page with a `next_cursor` keeps paging. | `searchPeople.ts`, `searchCompanies.ts`, `limits/plans.ts` (`FREE_LIMITS.searchPerCall`) |
| 4a | 409 messages | `A request with this Idempotency-Key is still running. Retry shortly.` and `This Idempotency-Key was used with a different body.` The node retries only the first (matches `/still running/i`). The pending hold is 120 seconds (`PENDING_TTL_S`). | `src/rest/idempotency.ts` |
| 4b | Rate-limit headers | `X-Leadsets-Records-Remaining`, `X-Leadsets-Requests-Remaining`, `X-Leadsets-Weekly-Remaining` (paid plans, search and enrich calls), `X-Leadsets-Free-Remaining` (Free plan). `Retry-After` is set on any error that carries `retry_after`: `window_full` and `weekly_limit` (seconds to the reset), `too_many_concurrent` (1), `unavailable` (5, 30 or 60). Replays send `Idempotent-Replayed: true`. Header names are case-insensitive; n8n lower-cases them. | `src/core/run.ts` (`usageAfter`, catch block), `src/limits/limiter.ts`, `src/server.ts` |
| 5 | `prompt` (Request Note) | Exposed. It is only validated (max 1,000 characters) and stored in the request log; nothing reads it to change results. Accepted by people search, company search, person enrich and company enrich. Not part of `verify_email`, `scrape_company` or `scrape_jobs`, so the node does not send it there. | `src/core/inputs.ts` (`promptShape`), the four schemas |
| 6 | Staging or alternate base URL | None public. The service has `PUBLIC_API_URL` defaulting to `https://api.leadsets.ai`; there is no staging host to offer. The credential has no Base URL field. | `src/config.ts` |
| 7 | npm Trusted Publishers before the first publish | Open. Not checked; see `docs/publish-and-submit.md`. | Arslan |
| 8 | Test key and reviewer key | Open. Needed for the live run and screenshots. Never commit either. | Arslan |
| 9 | Get Best Contacts (`priorities`) | Shipped in v1 as Person: Get Best Contacts. It stayed small: company domain, up to 10 priority groups (titles, exclude titles), Max Contacts 1 to 25, and the usual options. **Arslan to confirm**; it is easy to remove. | `searchPeople.ts` |
| 10a | `scrape_jobs` `url` field | Not accepted. The schema has only `domain`, `max_pages`, `limit`; a `url` would be silently dropped. The node does not send one. | `src/core/scrape.ts` (`jobsSchema`) |
| 10b | `scrape_jobs` `units_used` | `units_used = jobs.length` (1 scrape unit per role returned). The docs example showing `"count": 2` with `"units_used": 4` is wrong; the prose is right. **Docs fix needed** on https://www.leadsets.ai/docs/api/scrape-jobs. | `scrape.ts` |
| 11 | `_8h` or `_5h` names | `_8h`. `WINDOW_HOURS = 8`; `get_usage` returns `records_8h`, `requests_8h`, `records_week`, plus `records_left_8h`, `requests_left_8h`, `records_left_week`, `resets_at`, `week_resets_at`. No `_5h` fields anywhere. | `src/limits/plans.ts`, `src/core/getUsage.ts` |
| 12 | Codebase reachable? | Yes, every item above was checked in code. Only the live-call items stay open. | |

## Other differences found

### Responses carry more than the docs list

- `get_usage` also returns `*_left_*` fields for each paid meter, and `note` on the Free block. The node returns the body as is.
- The per-call `usage` object on paid plans has `<kind>_records_left_8h`, `<kind>_requests_left_8h`, `<kind>_records_left_week`, `limits` and `resets_at` (`{ search_8h, search_week }`), and `degraded: true` when the limit store is down. On Free: `free_<kind>_records_left` and `free_calls_left`. The node reads `search_records_left_8h` and `free_search_records_left` to stop paging when the window is used up.
- People search items can carry `matched_keywords` (with company keywords) and `email.matches_current_company`, `email.mx_provider`, `headline`, `confirmed_at`, `stale_after_at`. Search can also return a `note` when people were left out because their email no longer checks as verified.
- With `priorities`, the response has a top-level `company` object and items carry `priority`. `cursor`, `count_only` and a top-level `title` are rejected (400) in that mode, and `limit` above 25 is a 400.
- Person enrich can return `company_note` (the person may have moved on) as well as `personal_email_note`.
- `scrape_jobs` also returns `served_from` (`stored` or `live`). A 200 with an empty `jobs` list is possible when a careers page is found but has no roles. The node outputs one item `{ domain, company, careers_url, found: true, count: 0 }` in that case.
- `verify_email` can return `reason: "not_checked: verification unavailable"` as well as `not_checked: limit reached`. Bad syntax comes back as `status: "invalid"` with `confidence: 0`.

### Inputs

- `scrape_company` accepts `url` (a page to start from; overrides `domain`). Exposed under Options as Start URL.
- `has_verified_email: true` with `include_emails: false` is a 400. The node never sends `include_emails` when Has Verified Email is on.
- `company_linkedin_url` works only with `priorities`. The node does not expose it (Get Best Contacts takes a domain).
- Cursors: store cursors start `c_`, live cursors `l_` (encrypted). A live cursor answers 503 `unavailable` with `retry_after: 60` if live search is down; the node retries that like any 503.

### Errors

- 401 responses have `request_id: null` (auth runs before a request id exists). The node only prints a request id when there is one.
- `weekly_limit` also sends `Retry-After`. The node ignores it on purpose and never waits on a weekly limit.
- `GET /v1/jobs/{id}` answers 404 `not_found` ("Async jobs are not available yet."). Not exposed.
- Routes that exist but are not documented or not exposed: `POST /v1/emails/feedback` (bounce feedback, full-access keys) and `POST /v1/signals/company`, `POST /v1/signals/search` (behind a feature flag). Out of scope.

### Choices forced by the n8n linter

- Search actions are "Get many people" and "Get many companies", not "Search people" and "Search companies". The `operation-standard-action` rule requires `getAll` actions to start with "Get many". The operation descriptions still say "Search ...".
- Return All and Limit use n8n's standard description text, and Limit defaults to 50. The record-cost notes moved into each field's hint.
- Get Best Contacts uses "Max Contacts" (default 5, max 25) and Get Open Roles uses "Max Roles" (default 25, max 500) instead of a parameter named `limit`, so they keep the API defaults. The linter forces any parameter named `limit` to default to 50.
- Lint checks every `.ts` file for n8n Cloud rules, including tests, so the package-rules test that reads files is plain JavaScript (`tests/package.test.mjs`).

### Docs to update later (not part of this build)

- scrape-jobs page: fix the example (`units_used` should equal `count`).
- Some pages and `llms.txt` still mention a waitlist or a launch date. Brief section 20 covers this.
