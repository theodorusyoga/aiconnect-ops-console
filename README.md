# OpsPulse

[Open the dashboard](https://opspulse.theodorusyoga.workers.dev) · [Check the CI run](https://github.com/theodorusyoga/aiconnect-ops-console/actions)

OpsPulse checks public TensorPass services, releases, and builds. It is an independent project built with [AI Connect](https://github.com/tensorpass/aiconnect).

![OpsPulse dashboard with live service checks and the AI Connect panel](docs/desktop.png)

[View the mobile layout](docs/mobile.png)

## Try it without an account

1. Select **Compare releases** to check package versions and download sizes.
2. Select **Check CI and PRs** to see recent builds and open pull requests with peer approval.
3. Open a build or pull request to inspect it on GitHub.

The PR count comes from GitHub Search. The list shows up to ten examples. If GitHub limits requests, other checks can still run. A successful homepage check does not prove that sign-in or chat works.

## Ask your AI

Connect your account in the dashboard. Try “How many bytes remain in the loader budget?” or “Which recent workflows failed?”

AI Connect sends questions through your connected account. The server does not store an AI key. Direct OpenRouter connections use free models by default. Select **Allow paid** only if you want to use credits. Switching reloads the page. Free models sometimes time out.

## Connect an MCP client

Select **Streamable HTTP** and paste this URL into your client's MCP settings.

```text
https://opspulse.theodorusyoga.workers.dev/api/mcp
```

The public server requires no API key. It offers three read-only tools.

| Tool | What it checks |
| --- | --- |
| `check_platform_health` | Website, AI catalog, plan homepage, loader size, and release status |
| `audit_release_parity` | Four npm packages, two MCP Registry records, CDN bundles, and GitHub assets |
| `inspect_ci_and_prs` | Recent workflow results and the total number of open PRs with peer approval |

The dashboard and MCP tools share the same checks. The Cloudflare Worker serves the public API and static files. It limits API requests to 90 per minute per IP at each location. GitHub release results can be cached for five minutes. A rate limit can extend the wait until GitHub resets the quota.

## Run locally

Use Node.js 26 and npm.

```sh
npm ci
npm test
npm run build
npm run dev
```

Open [the local dashboard](http://localhost:4610). Select **Save finding** under a warning, or ask the assistant to record it. Review the proposed entry. Approve it once to append a line to `data/ops-audit-log.jsonl`. Decline it to leave the log unchanged.

The local server also exposes `record_ops_finding`. The approval card belongs to the chat interface. A local program can call the API directly. Keep this server private. Git ignores the log, and the public Worker cannot read it.

Run `npm start` in a second terminal for the [read-only preview](http://localhost:4611). Its MCP endpoint is `http://localhost:4611/api/mcp`.

## Verify a change

Run `npm test` to check the loader budget, PR counts, access controls, and public MCP tools. Run `npm run build` to check TypeScript and build the dashboard. Use `npx wrangler deploy --dry-run` to validate the Worker bundle without publishing it.
