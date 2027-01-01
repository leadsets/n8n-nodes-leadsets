# @leadsetsai/n8n-nodes-leadsets

The official Leadsets node for [n8n](https://n8n.io). Unlimited B2B Contact Data for AI Agents, Starting from $29/mo.

Search people and companies, enrich contacts, verify work emails and read company sites and open roles with the Leadsets API.

Leadsets returns work emails, roles and company data. It has no phone numbers.

- [Install](#install)
- [Get an API key](#get-an-api-key)
- [Credentials](#credentials)
- [Operations](#operations)
- [Records and limits](#records-and-limits)
- [Email statuses](#email-statuses)
- [Example workflows](#example-workflows)
- [Errors and troubleshooting](#errors-and-troubleshooting)
- [Development](#development)
- [Links](#links)

## Install

Once the node is verified by n8n, open the nodes panel in any n8n workflow, search for **Leadsets** and install it with one click.

Until then, on a self-hosted n8n:

1. Go to **Settings > Community Nodes**.
2. Select **Install**.
3. Enter `@leadsetsai/n8n-nodes-leadsets` and confirm.

See the n8n guide to [installing community nodes](https://docs.n8n.io/integrations/community-nodes/installation/).

## Get an API key

1. [Sign up free](https://www.leadsets.ai/signup). The free plan has 1,000 free enrichments, 100 free search records and 50 scrape units, lifetime, no card.
2. In the Leadsets dashboard, create an API key. Keys start with `ls_live_`.
3. In n8n, add a **Leadsets API** credential and paste the key.

Keep the key in n8n credentials only. Do not put it in a workflow, a Code node or a sheet.

## Credentials

The credential sends the key as `Authorization: Bearer ls_live_...` to `https://api.leadsets.ai/v1`. It also sends `X-Leadsets-Client: n8n`, so your calls show as n8n in the Leadsets request log.

The credential test calls `GET /v1/usage`. That call is free, is not counted as a request, and works with every key.

Each key has an access level:

| Access level | What it can call |
|---|---|
| `full` | Every operation in this node |
| `data` | Every operation in this node |
| `read` | Account: Get Usage, and the credential test. Data operations answer 403 `forbidden`. |

More on keys, expiry and revoking: https://www.leadsets.ai/docs/authentication

## Operations

One node, four resources.

| Resource | Operation | Leadsets tool | Returns |
|---|---|---|---|
| Person | Get Many | `search_people` (`POST /people/search`) | One item per person. Filters: titles, seniority, function, company domains, company keywords, headcount, industry, country, verified email. Count Only returns `{ count, count_capped }`. |
| Person | Get Best Contacts | `search_people` with `priorities` | One item per person at one company, filled from your title groups in order. Each item has `priority`. |
| Person | Enrich | `enrich_person` (`POST /people/enrich`) | One item per input: current role, company and best work email, from a LinkedIn URL, a work email, or a name and company domain. |
| Company | Get Many | `search_companies` (`POST /companies/search`) | One item per company. Filters: keywords, industry, headcount, country, technology, domains. Count Only returns `{ count, count_capped }`. |
| Company | Enrich | `enrich_company` (`POST /companies/enrich`) | One item per input: industry, NAICS, headcount, revenue range, location, founded year, description, technologies. |
| Company | Scrape Website | `scrape_company` (`POST /scrape/company`) | One item per input: name, description, headings, key links, social profiles and page text. |
| Company | Get Open Roles | `scrape_jobs` (`POST /scrape/jobs`) | One item per open role: title, link, team, location, posted date and source. |
| Email | Verify | `verify_email` (`POST /emails/verify`) | One item per input item: status, confidence, checked date. |
| Account | Get Usage | `get_usage` (`GET /usage`) | What is left in every meter and when each window resets. |

Notes:

- **Not found is not a failure.** Person Enrich, Company Enrich, Scrape Website and Get Open Roles return `{ "found": false, "reason": "not_found" }` when Leadsets has no match. Nothing is counted. Use an IF node on `found`.
- **Output.** Person and company operations and Scrape Website have an **Output** setting: Simplified (10 flat fields, the default), Raw (every field) or Selected Fields (pick fields; the record id is always kept). Simplified Scrape Website leaves out the page text.
- **Email Verify** takes one email per item. The node groups emails from all items into calls of up to 100 and maps the results back, so you get one output item per input item.
- **AI Agent.** The node can be used as a tool by the n8n AI Agent.
- **Request Note** (Options) stores a short note with the request log so you can find a call later. It does not change results.
- **Include Usage Info** (Options) adds `_leadsets` to each item with the `usage` object, the `request_id` and the rate-limit headers.

Leadsets also has an MCP server. If you want MCP in n8n, connect n8n's own MCP Client Tool to it. This node calls the REST API.

## Records and limits

- Records count only when data comes back. Empty results, `not_found`, Count Only and errors count no records.
- Every call counts as a request, hits and misses alike. Account: Get Usage is free and not counted.
- In Person: Get Many, each person is 1 search record and their company is 1 more. Turn off **Include Company** for people only. **Include Emails** uses 1 enrichment record per email returned.
- Searches page 100 records at a time (10 on the Free plan). Each page is 1 request and takes one concurrent-search slot while it runs. With **Return All** off, the last page asks only for the records still needed, so you never use more records than your **Limit**.
- Email Verify uses 1 enrichment record per email that gets a status. Emails that were not checked cost nothing.
- Scrape Website uses 1 scrape unit per page read. Get Open Roles uses 1 scrape unit per role returned. Every plan includes scrape units (below). Paid plans can add scrape unit packs (1k, 5k or 20k units), which are used after the included units and don't renew.

Plans:

- **Free:** 1,000 enrichment records, 100 search records, 1,000 data calls and 50 scrape units, lifetime, no card. At most 10 search records per call. 3 concurrent searches.
- **Paid plans** have fair-use limits per rolling 8 hours and per rolling week, plus a cap on concurrent searches. The request limit is five times the record allowance.

| Plan | Enrichment: records / requests per 8 hrs / records per week | Search: same | Concurrent searches | Scrape units a month |
|---|---|---|---|---|
| Solo, $29 | 750 / 3.75k / 3.75k | 375 / 1.875k / 1.875k | 3 | 500 |
| Pro, $99 | 11.25k / 56.25k / 56.25k | 5.625k / 28.125k / 28.125k | 5 | 2,500 |
| Max Level 1, $399 | 75k / 375k / 375k | 37.5k / 187.5k / 187.5k | 8 | 10,000 |
| Max Level 2, $599 | 112.5k / 562.5k / 562.5k | 56.25k / 281.25k / 281.25k | 8 | 15,000 |
| Max Level 3, $799 | 150k / 750k / 750k | 75k / 375k / 375k | 8 | 20,000 |
| Max Level 4, $1,499 | 187.5k / 937.5k / 937.5k | 93.75k / 468.75k / 468.75k | 8 | 40,000 |

Included scrape units renew each billing month and don't roll over. Max also caps US personal emails at 75,000 a week and includes priority support within 4 hours. Details: https://www.leadsets.ai/docs/limits

How the node handles limits:

- When a window is full (429 `window_full`), the node waits for the `Retry-After` time and retries, up to **Max Retries** (default 3). Each wait can be at most **Max Wait Per Retry (Seconds)** (default 60).
- When too many searches are running at once (429 `too_many_concurrent`), the node waits for a slot with growing pauses (1, 2, 4, 8, then 15 seconds, about two minutes in all). These waits do not use up **Max Retries**, so many workflows can search in parallel without failing.
- If Leadsets asks for a longer wait (a window can reset hours away), the node stops with the reset time instead of holding the workflow open. Use a Wait node and run again later.
- A weekly limit (429 `weekly_limit`) never waits. The node stops with the reset time.
- Every retry reuses the same `Idempotency-Key`, so a call that succeeds on a retry is never counted twice.
- If a multi-page search reaches a limit after some pages, the node keeps the records already returned and shows a hint with a cursor. Put it in **Options > Start Cursor** with the same filters to continue later.
- Run **Account: Get Usage** first to pace a big workflow.

## Email statuses

| Status | Meaning |
|---|---|
| `verified` | The mailbox exists and accepts mail. |
| `catch_all` | The domain accepts every address, so this mailbox can't be confirmed. |
| `unknown` | The check could not decide, for example a timeout or a full inbox. |
| `invalid` | The address does not exist or cannot receive mail, including bad syntax. |
| `null` | Not checked. `reason` says why, for example `not_checked: limit reached`. |

Enrich and search only return emails Leadsets holds as usable. An email is labelled `verified` only when it was verified.

## Example workflows

Import these into n8n (**Workflows > Import from File**), then pick your own Leadsets credential and, where used, your own Google Sheet. They use made-up company names.

| File | What it does |
|---|---|
| [`examples/search-people-verify-email-sheets.json`](examples/search-people-verify-email-sheets.json) | Search people, verify each work email, keep verified, tag catch-all, drop invalid, append rows to Google Sheets. |
| [`examples/enrich-inbound-form.json`](examples/enrich-inbound-form.json) | Webhook form fill, Person Enrich by work email, IF on the email status. |
| [`examples/clean-email-sheet.json`](examples/clean-email-sheet.json) | Read emails from a Google Sheet, verify them, drop invalid, tag catch-all, write the status back. |
| [`examples/hiring-signal-open-roles.json`](examples/hiring-signal-open-roles.json) | A list of domains, Get Open Roles, keep sales and revenue roles. |

## Errors and troubleshooting

Every error shows what happened, how to fix it, the Leadsets error type and the request ID. Send the request ID to support@leadsets.ai if something keeps going wrong.

| Status | Type | What the node does |
|---|---|---|
| 400 | `invalid_request` | Stops and names the field to fix. |
| 401 | `unauthorized` | Stops. Check the key in the Leadsets API credential. |
| 402 | `free_records_exhausted` | Stops and says which free allowance is used up. Free records do not refill; pick a plan. |
| 402 | `scrape_units_exhausted` | Stops. On a paid plan, included units start again next billing month, or add a scrape unit pack in Billing. On Free, the 50 units are used up; the message links to plans. |
| 403 | `forbidden` | Stops. A read-only key called a data operation (use a key with full or data access). |
| 404 | `not_found` | Enrich, Scrape Website and Get Open Roles return `found: false`. Nothing is counted. |
| 409 | `idempotency_conflict` | Waits and retries if the first call is still running; otherwise stops. |
| 429 | `window_full` | Waits for `Retry-After` and retries, within your retry options. |
| 429 | `too_many_concurrent` | Waits for a free search slot (up to about two minutes) and retries. |
| 429 | `weekly_limit` | Stops with the reset time. |
| 500 | `internal_error` | Retries with backoff and the same key. |
| 503 | `unavailable` | Retries with backoff and the same key. Nothing is counted on 503. |

Turn on **Settings > On Error > Continue** on the node to keep the workflow running; failed items then carry `{ "error": "..." }`.

## Development

Requirements: Node.js 24 or later. `npm run dev` starts n8n in a container, so Docker or Podman is needed. To use your own n8n instead, start it with `N8N_DEV_RELOAD=true` and run `npx n8n-node dev --external-n8n`.

```bash
npm install
npm run dev     # n8n with this node at http://localhost:5678
npm run lint    # n8n community node rules
npm test        # unit tests (Vitest), no network calls
npm run build   # compiles to dist/
```

- Scaffolded with the n8n-node CLI (`npm create @n8n/node`).
- **No runtime dependencies.** Only `n8n-workflow` as a peer dependency. HTTP goes through n8n's request helpers. Idempotency keys use `crypto.randomUUID`.
- The node does not read environment variables or files. All input comes from node parameters and the credential.
- **Programmatic style.** The declarative style was checked first. It cannot wait for `Retry-After` and retry with the same `Idempotency-Key`, ask the last search page for only the records still needed while stopping on usage, or batch Email Verify across items into calls of 100 and map results back per item. One action node, so one style.
- Unit tests mock n8n's request helper and cover request bodies, paging, 404 handling, 429 and 5xx retries, error messages, email batching and the credential. `tests/package.test.mjs` checks that there are no runtime dependencies, no environment or file access, and the copy rules.
- Releases run from GitHub Actions (Publish workflow: pick patch, minor or major, or publish a GitHub Release), with automatic version numbers and npm provenance (`.github/workflows/publish.yml`). See [`docs/publish-and-submit.md`](docs/publish-and-submit.md). API details checked against the code are in [`docs/api-notes.md`](docs/api-notes.md).

## Links

- Leadsets: https://www.leadsets.ai
- Docs: https://www.leadsets.ai/docs
- Sign up free: https://www.leadsets.ai/signup
- Support: support@leadsets.ai
- License: [MIT](LICENSE)
