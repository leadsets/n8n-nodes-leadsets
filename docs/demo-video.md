# Demo video script for the n8n Creator Portal

One take, no cuts, under 5 minutes. Record with Loom (or similar), screen plus optional voice.

## Before you press record

- Clean n8n 3.4.4 with nothing installed: http://localhost:5680 (Docker container `leadsets-demo-n8n`, started with `N8N_COMMUNITY_PACKAGES_ENABLED=true` and `N8N_UNVERIFIED_PACKAGES_ENABLED=true`; without the second one n8n refuses packages it has not verified yet). Sign in first so the recording starts on the n8n home screen. The install from npm was dry-run on a throwaway instance on 7 Dec 2026: version 1.0.1 installs and loads the node and its AI tool variant.
- Have two keys ready to paste:
  - your Leadsets API key (`ls_live_...`)
  - an OpenAI or Anthropic key, for the AI Agent part
- Close other tabs and notifications. Browser zoom at 100 to 110%.
- Demo inputs were checked on 7 Dec 2026 and answer in about a second: company domain `gong.io`, title `sales`. Avoid broad searches such as "VP Sales" in "US": those can time out on the API side.

## Script

### 1. Install from npm (about 45 s)

1. **Settings** (bottom left) > **Community nodes** > **Install a community node**.
2. npm package name: `@leadsetsai/n8n-nodes-leadsets`. Tick the risk box, click **Install**.
3. Point at the installed package and its version (**1.0.1**, the version you submit).

> Say: "This is the Leadsets node, installed straight from npm, version 1.0.1."

### 2. New workflow, add the node (about 20 s)

1. **Overview** > **Create workflow**.
2. Add the first step: **Trigger manually**.
3. Click **+**, search **Leadsets**, show the list of actions, pick **Get many people** (Person).

### 3. Credential and test (about 40 s)

1. **Credential to connect with** > **Create new credential**.
2. Show a failing test first: type `ls_live_wrong` > **Save**. n8n shows "Invalid, revoked or expired API key."
3. Replace it with your real key > **Save**. n8n shows "Connection tested successfully".

> Say: "The credential test calls GET /usage, which is free."

### 4. Common actions (about 2 min 30 s)

1. **Person: Get many people**
   - Limit `3`.
   - **Add Filter** > **Company Domains** `gong.io`, **Titles** `sales`.
   - **Options** > **Include Emails** on.
   - **Execute step**. Show the three people with title, company, email and email status.
   - Switch **Output** to **Raw** and execute again to show the full record. Switch back to **Simplified**.
2. Add **Leadsets** > **Verify email** after it.
   - Email: drag `email` from the input on the left (it becomes `{{ $json.email }}`).
   - **Execute step**: one status per input item, for example `catch_all`.
3. Add **Leadsets** > **Enrich company** (Company), connected to the trigger.
   - Domain `gong.io`. **Execute step**: industry, headcount, location and description.
4. Add **Leadsets** > **Get account usage** (Account). **Execute step**: what is left in each meter and when it resets.
5. Optional, if time allows: **Enrich person** with LinkedIn URL `https://www.linkedin.com/in/zz-no-such-profile-8f3k2q9x` returns `found: false` instead of failing.

### 5. As an AI Agent tool (about 1 min)

1. New workflow > add **AI Agent** (it adds **When chat message received**).
2. **Chat Model** > OpenAI or Anthropic > create the credential with your key.
3. **Tool** > search **Leadsets** > choose **Get many people**, credential as before.
   - **Limit**: click the sparkle "Let the model define this parameter" icon.
   - **Filters** > **Company Domains** and **Titles**: let the model define both.
4. **Open chat** and send: `Find 3 sales people at gong.io with their work emails.`
5. Show the agent's answer and the Leadsets tool call in the logs panel.

> Say: "The same node works as a tool for the AI Agent."

## After recording

- Upload the video and paste the link into the Creator Portal form.
- Check that no API key is readable in the video. The credential field is a password field, but pause on nothing where a key is shown in plain text.
