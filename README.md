# Nexura

**The quality escape co-pilot for automotive suppliers, built on Atlassian Forge.**

A carmaker emails: *"40 cracked brackets, lot L2611, about one shift of good stock left, safety part, containment in 24 hours."* Nexura turns that email into a fully worked quality escape inside Jira Service Management:

- **Containment scope.** It lists the suspect lots and why each one is suspect: the reported lot, the same steel coil on any part, or the same part, line and tool nearby in time. It also shows where those parts are now (delivered, in transit or in stock).
- **Line-stop countdown.** It shows when the customer's line runs out of good parts (working hours only) and which option gets good parts there first: a shipment on the road, a sort crew, our stock or new production. The verdict is safe, tight, miss or stopped.
- **Cost of poor quality.** Scrap, complaint fee, sort labour, premium freight, stock at risk and the customer's line-stop charge, split into committed and at-risk money.
- **Customer clocks and scorecard.** Containment, interim 8D and final 8D deadlines from each customer's requirements, plus the impact on the customer's PPM scorecard.
- **Recurrence.** "Has this happened before?", including repeats after an 8D was closed.
- **Agent crew.** Containment tasks you can assign to the **Nexura Quality Agent** (Rovo). It drafts each step; a person approves before anything reaches the customer.
- **Customer replies update the countdown.** If stock figures are missing, the containment reply asks; when the customer answers by email, Nexura reads the figures and restarts the countdown.
- **8D closure letter.** When the complaint is resolved with a complete 8D, the customer is emailed a closure summary from the 8D record.
- **Close gate.** A workflow validator that blocks closing until the 8D is complete.
- **Portal tracker.** The customer sees their containment progress and when good parts arrive, and nothing else.

- **Your own data.** Import customers, parts, lots, shipments and stock from ERP or Excel CSV exports. Files are recognised by their headings, every row is checked, and nothing is saved until all rows are right.

Every number comes from tested, deterministic code. The Rovo agent explains, drafts and acts on those facts; code rejects any figure it invents.

## Try it

1. **[Install Nexura on your Jira site](https://developer.atlassian.com/console/install/ca4be5b9-3225-4f7e-8956-84e364a814dc?signature=AYABeJNpn%2BIJHVvDIWl1Mm9lUbsAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBmhjzwqert7E5Jb4Jq%2FCG8QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDM%2F02RvdD6fHjq5MNAIBEIA79h%2FVZ3sf1tCSLnbJMtEIHMPQ0mxmvXK2t8aon%2FPQOP7qRmi7YT2j3Zo2zrPQ883c2d6RgfQsuM0pvBQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgG8mdWEnN2oyeNJxiXF3zUaAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMm6BbXwwGva9bMBzXAgEQgDtr5aApzbc5ypbyOtyw2NdAuDxZYy17Lw6TVjCpGu0xfylNndzeT7rZSPBFq0X4Luy8RSzFXvuFgCRFsgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfcBleGd9Nrj66QhqUKENx0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAw6Iw7k32pSOayb5YUCARCAO%2BWf%2BPuJK%2BuioE1VS9%2BZJJ9FR%2F90shq9%2BZOKtNS1d263GtrsgUK0AqF%2FiyFWTe7qygbYEZ%2BLElNvc1%2FHAgAAAAAMAAAQAAAAAAAAAAAAAAAAAFzgKoZxJDWzdRVE7a5ao%2Fv%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKnYtUK95Ix21uEMfDFtZj1b2CHjGIYqp1mrYAfqcAVKoeYbbzEolEIvQP4LnrqFtIdSo2tSyXg%2B4Rhg5gIOPZI3NY%3D&product=jira)** (site admin required). The link installs the production version, which may be older than this code.
2. Open **Apps > Nexura > Settings > Quality demo**. Choose a service space, then click **Load the Kelbrook world** and **Create the sample complaint**. Kelbrook Pressings, Halden Motor Works and Arkvale Trucks are fictional.
3. Open the sample complaint. The **Nexura Quality** panel shows everything above within a few seconds. Use **Skip ahead 2 h / 4 h** (demo only) to watch the clocks, countdown and cost move on.
4. **Your own register:** in **Settings > Your register**, click **Try the example files** (a fictional foundry, nothing like the demo) or add your own CSV files, then **Import**.
5. **Close gate:** edit the workflow of the complaint's request type and add the validator **Nexura 8D closure gate** to the transition that resolves it.
6. **Assignable agent:** in Rovo Studio, turn on the **Work items** surface for the *Nexura Quality Agent*. Set a containment task space (an ordinary, non-service space) in Nexura settings. Then assign a containment task to the agent and approve its draft.
7. **MCP:** Nexura's Rovo actions are also MCP tools. A site admin turns on **"Expose tools to MCP-compatible apps"** in Atlassian Administration, under Rovo settings.

## Built on Atlassian

| Forge feature | Used for |
|---|---|
| JSM request panel, issue context, portal request detail | The escape panel and the customer's tracker |
| Jira global page | Escape list, settings, demo loader |
| `jira:workflowValidator` | The 8D close gate |
| `rovo:agent`, `action`, `rovo:mcp` | Nexura Quality Agent, 11 actions, the same actions as MCP tools |
| Forge SQL | The production register: parts, lots, coils, shipments, stock, customers |
| Forge KVS, queues, scheduled triggers | Drafts and settings, async analysis, the 5-minute clock tick |
| Teamwork Graph (persisted queries) | Company goals at risk and the people involved |
| Jira Assets | Suspect lots link to their Production Lot objects |

**Runs on Atlassian:** the Nexura app makes no external calls (no web triggers, no egress).

The optional **Nexura Photo Inspector** ([agent/](agent/)) is a separate app: a remote Rovo agent that reads complaint photos with Gemini and posts findings only after a person says yes. Nexura works fully without it.

## Permissions

| Scopes | Why |
|---|---|
| `read/write:jira-work`, `read:jira-user`, `read/write:servicedesk-request` | Read complaints, post briefs, create and move containment tasks, post approved customer replies |
| `manage:jira-configuration` | Create the optional "Suspect lots" Assets field |
| `read/write:cmdb-*` | Publish the demo register to Assets and link suspect lots |
| `read:graph:*` | Teamwork Graph goals and people |
| `storage:app`, `report:personal-data` | App storage, and personal data reporting |

See [PRIVACY.md](PRIVACY.md).

## Develop

Node 24, Forge CLI 16.

```bash
npm ci
npm run build -w @nexura/core
npm run typecheck
npm test
```

- `packages/core`: all domain rules in plain TypeScript (parsing, tracing, clocks, scorecard, recurrence, line stop, cost, drafts and 8D rules), with tests.
- `app`: the Forge app (manifest, resolvers, services, UI Kit frontend, Rovo prompt).
- `agent`: the optional Photo Inspector (Forge remote agent and Cloudflare Worker).

Notes: [docs/PLAN.md](docs/PLAN.md), [docs/PROGRESS.md](docs/PROGRESS.md).
