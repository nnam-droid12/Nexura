# Nexura Photo Inspector (remote agent)

A Jira remote agent (`rovo:agentConnector`, A2A 1.0) that reads the photos on a customer quality complaint.

1. Assign a complaint to **Nexura Photo Inspector**, or move it to a workflow status the agent is bound to.
2. The agent fetches the ticket's photos with the invoking user's permissions and streams them to Gemini.
3. It shows its findings in the agent session: the defect on each photo, where it is, what the box labels say, and whether the photos match the complaint. Label lot and part numbers are checked against the complaint text by plain code, not the model.
4. It asks: **post these findings?** Nothing is written until a person replies *yes*. Any other reply is taken as a correction, and the photos are inspected again.
5. On approval it posts an internal note and stores the findings in the issue property `nexura.photoFindings`. The Nexura app shows them in its panel.

## Why a separate app

The main Nexura app runs entirely on Atlassian (no egress), so it stays eligible for Runs on Atlassian. Only this small app sends data out, and only photos of tickets it is asked to inspect.

## Layout

- `forge/`: the Forge app. No code: the manifest registers the agent, its endpoint and the remote.
- `worker/`: the remote, a Cloudflare Worker. It validates the Forge Invocation Token on every request, handles `SendStreamingMessage`, `SendMessage`, `GetTask`, `CancelTask` and `SubscribeToTask`, and keeps task state in Workers KV for 7 days.

Photos pass through the Worker as a stream into Gemini's Files API, so the Worker never decodes them. Gemini deletes uploaded files after 48 hours.

## Deploy

```bash
cd worker
npm install --workspaces=false
npx wrangler login
npx wrangler kv namespace create TASKS     # put the id in wrangler.toml
npx wrangler secret put GEMINI_API_KEY     # typed into the prompt, never stored in the repo
npx wrangler deploy
npm test

cd ../forge                                # set remotes.baseUrl to the Worker URL
forge deploy -e development
forge install --site <site>.atlassian.net --product jira -e development
```

## Privacy

On Gemini's free tier, Google may use inputs to improve its products. Use a paid Gemini key for real customer data, or leave this app uninstalled: Nexura works without it.
