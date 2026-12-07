# Publish and submit: steps for Arslan

Nothing here has been done yet. No code is pushed, nothing is on npm, and nothing has been sent to n8n. Do these steps after you review the repo and say go.

n8n will not accept a verified node published from a laptop. Every release goes out through GitHub Actions with an npm provenance statement.

## Before the first release

1. **Live check with a real key.** Done on 7 Dec 2026 for every operation, plus stress tests (see `docs/api-notes.md`). Still to do: the credential test with a read-only key, and the screenshots below. Never commit the key.
2. **Decide on Get Best Contacts.** It ships as a ninth operation (Person: Get Best Contacts). Keep it or ask for it to be removed before 1.0.0.
3. **Package name.** `@leadsetsai/n8n-nodes-leadsets`, scoped to the `leadsetsai` npm org. An unscoped `n8n-nodes-leadsets@1.0.0` went out by mistake on 7 Dec 2026 from a personal account and is to be unpublished.
4. **Version.** `package.json` is at `1.0.0` for the first public release.

## Publish to npm

1. **GitHub repo.** `github.com/leadsets/n8n-nodes-leadsets` exists and must be public. The `repository` field in `package.json` already points there, the MIT `LICENSE` is in the repo, and the `package.json` author is Arslan Nasir (arslan@leadsets.ai).
2. **npm owner: the `leadsetsai` org.** The package is scoped (`@leadsetsai/n8n-nodes-leadsets`), so the org owns it from the first publish. The `NPM_TOKEN` must have publish rights for the `@leadsetsai` scope. Give the org's team access after the first publish:
   ```bash
   npm access grant read-write leadsetsai:developers @leadsetsai/n8n-nodes-leadsets
   npm owner ls @leadsetsai/n8n-nodes-leadsets
   ```
   n8n checks that the npm author or maintainer matches the GitHub repo owner. The GitHub org is `leadsets` and the npm org is `leadsetsai`, so mention in the portal notes that both belong to Leadsets.
3. **Push the branch** (`git push origin main`). CI (`.github/workflows/ci.yml`) runs lint and build on every push and pull request.
4. **npm authentication, one time.** Pick one:
   - **Trusted Publishers (preferred, no long-lived token).** On npmjs.com: package settings, Publish access, Trusted Publishers, Add a publisher, GitHub Actions. Repository owner `leadsets`, repository name `n8n-nodes-leadsets`, workflow name `publish.yml` (the file name, not the `name:` field), environment blank. Leave the `NPM_TOKEN` secret unset.
   - **Granular access token.** On npmjs.com create a granular token with read and write publish rights. In GitHub: Settings, Secrets and variables, Actions, New secret `NPM_TOKEN`.
   - **Open question:** npm may only offer Trusted Publishers on a package that already exists. If so, use `NPM_TOKEN` for the first workflow publish, then add the Trusted Publisher and delete the token.
5. **Release from a GitHub Release.** Bump `version` in `package.json` and add the `CHANGELOG.md` entry, and merge to `main`. Then on GitHub: Releases, Draft a new release, tag = the new version (for example `1.0.1`), target `main`, paste the changelog entry as notes, and Publish release. Publishing the release starts `.github/workflows/publish.yml`. It checks that the tag matches `package.json`, then lints, builds and publishes to npm with provenance. A bare tag push or a draft release does not publish. Do not run `npm publish` by hand.
   - Commit messages and release notes must not mention AI tools or models.
   - `publish.yml` keeps `id-token: write` and runs `npm run release` in CI, which passes the provenance flag. `@n8n/node-cli` is `^1.4.3` (needs 0.23.0 or later for provenance).
6. **Check npm.** The package page shows the provenance badge and the GitHub link. `npm view @leadsetsai/n8n-nodes-leadsets` shows the right author, repository and `n8n` attribute (the node and the credential).
7. **Scan.** `npx @n8n/scan-community-package @leadsetsai/n8n-nodes-leadsets` must pass.

## Screenshots for the portal

Take these in `npm run dev` with a real key:

1. The credential with a passing test, and a failing test with a bad key ("Invalid, revoked or expired API key.").
2. A passing test with a read-only key.
3. Person: Get Many with filters and output.
4. Person: Get Best Contacts.
5. Person: Enrich, plus a `found: false` result (a made-up LinkedIn URL).
6. Company: Get Many, Enrich, Scrape Website and Get Open Roles.
7. Email: Verify across several items.
8. Account: Get Usage.
9. The `examples/search-people-verify-email-sheets.json` workflow after a run.
10. The node in both the light and dark theme (icon check).
11. The node attached to an AI Agent as a tool.

## Creator Portal checklist

Submit at https://creators.n8n.io/nodes after the package is on npm. Reviews can take up to four weeks, n8n emails status updates, and there is no fee.

- [ ] Package published on npm from GitHub Actions, provenance badge visible
- [x] Package name starts with `n8n-nodes-`, keyword `n8n-community-node-package` present, `n8n` attribute lists the node and the credential
- [ ] npm `repository` URL matches the public GitHub repo, author matches, repo is public, MIT license (set in `package.json` and `LICENSE`; confirm on npm after publish)
- [x] `dependencies` is empty (no runtime dependencies; `tests/package.test.mjs` fails if one is added)
- [x] No `process.env` and no file system access in runtime code (`tests/package.test.mjs` greps every file in `nodes/` and `credentials/`)
- [x] `usableAsTool: true` set, lint rule satisfied
- [ ] `npm run lint` clean (done), and after publish `npx @n8n/scan-community-package @leadsetsai/n8n-nodes-leadsets` passes
- [x] Scaffolded with `n8n-node` (first commit: "Scaffold with the n8n-node CLI (programmatic template)")
- [x] UX guidelines followed: password field for the API key, Title Case names, sentence case actions and descriptions, Get Many for searches, Output (Simplified, Raw, Selected Fields) where results have more than 10 fields, errors with what happened and how to fix it
- [x] README has usage, example workflows and auth details, in English only, with the tagline, the free-plan wording and the signup link, and no waitlist or launch-date wording
- [x] One service per package, not a logic or flow-control node, not a duplicate of an existing n8n node, not an MCP wrapper (calls the REST API)
- [ ] All operations tested with a real key in a local n8n (done 7 Dec 2026), screenshots saved (pending)
- [ ] Test key or invite ready for the reviewer, in the portal notes only, never in the repo
- [ ] Credential test uses GET /usage and passes with a valid key, including a read-only key (built and unit tested; live check pending)
- [x] English only throughout

## Portal notes (paste and edit after testing)

> Leadsets community node (`@leadsetsai/n8n-nodes-leadsets`, published by the `leadsetsai` npm org; source at github.com/leadsets/n8n-nodes-leadsets) calls the Leadsets REST API at https://api.leadsets.ai/v1. One node with nine operations: search people, find the best contacts at a company, enrich a person, search companies, enrich a company, scrape a company website, scrape open roles, verify emails, and get usage. Auth is an API key sent as a Bearer token. The credential test is GET /usage, which costs nothing and works with read-only keys. Scaffolded with the n8n-node CLI, MIT license, no runtime dependencies, published from GitHub Actions with provenance. A test key is in the private notes for reviewers. Docs: https://www.leadsets.ai/docs

## Not part of this build

- Updating https://www.leadsets.ai/integrations/n8n and the llms files (they still describe an HTTP Request node setup). That needs its own site brief.
- Any reply to n8n. That is Arslan's call once the node is submitted.
