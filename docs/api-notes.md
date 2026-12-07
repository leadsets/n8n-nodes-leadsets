# API notes: brief vs live docs vs route code

Checked on 7 December 2026 against:

- the Leadsets API route code in the `leadsets/mcp` repo (`src/server.ts`, `src/core/*.ts`, `src/limits/*.ts`, `src/rest/idempotency.ts`, `src/auth/auth.ts`), at commit `3dcf35d`
- the live docs at https://www.leadsets.ai/docs (the `.md` pages for every endpoint)
- a no-key call to `GET https://api.leadsets.ai/v1/usage` and `POST /v1/people/search` with an invalid key (both 401, error shape as documented)

Order of trust, as the brief asks: route code, then live docs, then the brief.

Live runs with a real key (Max plan) were made on 7 December 2026 in `npm run dev` (n8n 3.4.4). Results are in [Live and stress results](#live-and-stress-results) at the end.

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
| 10b | `scrape_jobs` `units_used` | `units_used = jobs.length` (1 scrape unit per role returned). The docs example showed `"count": 2` with `"units_used": 4`; **fixed on the site on 7 Dec 2026** (now `"units_used": 2`). | `scrape.ts` |
| 11 | `_8h` or `_5h` names | `_8h`. `WINDOW_HOURS = 8`; `get_usage` returns `records_8h`, `requests_8h`, `records_week`, plus `records_left_8h`, `requests_left_8h`, `records_left_week`, `resets_at`, `week_resets_at`. No `_5h` fields anywhere. | `src/limits/plans.ts`, `src/core/getUsage.ts` |
| 12 | Codebase reachable? | Yes, every item above was checked in code. Only the live-call items stay open. | |

## Other differences found

### Responses carry more than the docs list

- `get_usage` also returns `*_left_*` fields for each paid meter, and `note` on the Free block. The node returns the body as is.
- The per-call `usage` object on paid plans has `<kind>_records_left_8h`, `<kind>_requests_left_8h`, `<kind>_records_left_week`, `limits` and `resets_at` (`{ search_8h, search_week }`), and `degraded: true` when the limit store is down. On Free: `free_<kind>_records_left` and `free_calls_left`. The node reads `search_records_left_8h` and `free_search_records_left` to stop paging when the window is used up.
- People search items can carry `matched_keywords` (with company keywords) and `email.matches_current_company`, `email.mx_provider`, `headline`, `confirmed_at`, `stale_after_at`. Search can also return a `note` when people were left out because their email no longer checks as verified.
- With `priorities`, the response has a top-level `company` object and items carry `priority`. `cursor`, `count_only` and a top-level `title` are rejected (400) in that mode, and `limit` above 25 is a 400.
- Person enrich can return `company_note` (the person may have moved on) as well as `personal_email_note`.
- `scrape_jobs` also returns `served_from` (`stored` or `live`); now documented on the site. A 200 with an empty `jobs` list is possible when a careers page is found but has no roles. The node outputs one item `{ domain, company, careers_url, found: true, count: 0 }` in that case.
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

- scrape-jobs page example: fixed on 7 Dec 2026. The page's `updated:` date still reads 2026-11-11.
- Some pages and `llms.txt` still mention a waitlist or a launch date. Brief section 20 covers this.

## Live and stress results

Run on 7 December 2026 in a local n8n 3.4.4 (`npm run dev`, Docker) with a Max plan key. The key is not stored anywhere in this repo.

### Every operation

| Check | Result |
|---|---|
| Node and credential load in n8n | Loaded. In dev mode n8n names the node `CUSTOM.leadsets`; after an npm install it is `@leadsetsai/n8n-nodes-leadsets.leadsets` (the example workflows use that). n8n also generated the "Leadsets Tool" variant, so the node is available to the AI Agent. |
| Credential test, valid key | "Connection successful!" |
| Credential test, bad key | "Invalid, revoked or expired API key." |
| Credential test, read-only key | **Not run yet** (needs a read-only key). |
| Account: Get Usage | OK. The live body also has `request_id`, which the docs do not show. |
| Person: Get Many, Count Only, Get Best Contacts, Enrich | OK |
| Company: Get Many, Count Only, Enrich, Scrape Website, Get Open Roles | OK |
| Email: Verify | OK, with Include Usage Info |
| Not found (person enrich, company enrich) | `{ found: false, reason: "not_found" }`, workflow keeps going |
| Paging, Limit 150 | Exactly 150 items (pages of 100 and 50) |

### Stress

| Test | Result |
|---|---|
| 300-record people search with emails, then Verify on the 300 items | 300 unique people across 3 pages, 300 verify results mapped back one per item |
| 25 enrichments in a row | 25 of 25 |
| Edge-case emails: mixed case duplicates, bad syntax, blank, whitespace, `a@b`, `x@localhost` | Duplicates checked once and mapped to every item; bad syntax `invalid`; blanks pass through as `no_email` with no call |
| Return All on a domain list | Stops on a null cursor |
| Continue On Fail with one bad headcount among three items | Clear per-item message ("employees: \"lots\" is not a range"), the other items run |
| 20 parallel searches (plan allows 8 at once), fast queries | 20 of 20 succeeded, 13 seconds wall time |
| 16 parallel searches, first version of the node | 5 failed on `too_many_concurrent`: the node retried 3 times one second apart while slots stayed busy for 20 to 110 seconds. **Fixed**: concurrency waits now back off (1, 2, 4, 8, then 15 seconds, 12 waits, with jitter) and do not use up Max Retries. Re-run: 0 concurrency failures. |

### API issues found (for the Leadsets API, not the node)

1. **Slow people searches fail with 500 `internal_error` after about 26 seconds.** It happens with no load, one call at a time, and is repeatable for some queries. On 7 Dec: title `VP Sales`, `VP Marketing`, `Director of Sales`, `VP Engineering`, `Sales Manager` or `Founder` with `country: US`, `limit: 5`, `include_company: false` (request ids `req_377345bf35fd`, `req_51bdbd49ed1c`, `req_70571f45b450`, `req_48247090b1c8`, `req_bb12da8ef792`, `req_88b96ca3a7db`). Fast titles (CMO, CTO, CFO, COO, CEO) answer in 1 to 4 seconds. The cause looks like `DATA_SEARCH_TIMEOUT_MS` (25,000 ms default in `src/config.ts`): the search statement times out and the error falls through to `internal_error`. The same query sometimes succeeds a minute later (warm cache), so the node's retries help, but each failed try costs the user about 26 seconds. Suggested fixes: speed up these title searches (index or search service), and answer a statement timeout with 503 `unavailable` plus `Retry-After` instead of 500.
2. **Earlier in the day the same searches answered 502 Bad Gateway** (nginx HTML body), likely the same slow queries hitting the proxy timeout. The node treats 502 and 504 as temporarily unavailable and retries.
3. **Domain matches to the wrong company.** `companies/enrich` for `stripe.com` returned "HaSofu" (an e-learning company with 2 employees, LinkedIn `hasofu-academy`), and a domain search for `salesforce.com` returned "Social.com". Get Best Contacts and Get Open Roles for `stripe.com` then use that wrong company. This is a data-matching problem in the store.
4. **Title matching is loose in live search.** A `title: CTO` search returned people titled "Director of Business Development & Marketing" and "Sr. HR Director, ...". Probably the live provider's matching; worth a check against the store's `titleVariants` rules.
5. Scrape-jobs docs example (`units_used` 4 for 2 roles): fixed on the site on 7 Dec 2026.
