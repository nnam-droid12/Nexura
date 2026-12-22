<p align="center">
  <img src="app/static/assets/icon.svg" alt="Nexura logo" width="96">
</p>

# Nexura: quality escape response for automotive suppliers

> **Codegeist 2026 submission, Apps for Specialized Industries.** One email in. Every bad part found.
> _When a car maker reports a defective part, Nexura finds every suspect batch, shows where the parts are now, and works out how long until the customer's production line stops._

[![Built on Forge](https://img.shields.io/badge/Atlassian-Forge-0052CC)](https://developer.atlassian.com/platform/forge/)
[![Jira Service Management](https://img.shields.io/badge/Jira%20Service%20Management-complaints-1868DB)](https://www.atlassian.com/software/jira/service-management)
[![Rovo agent](https://img.shields.io/badge/Rovo-agent%20%2B%2011%20actions-6554C0)](#the-nexura-quality-agent)
[![MCP](https://img.shields.io/badge/MCP-9%20tools-6554C0)](#mcp-the-same-facts-in-any-assistant)
[![Runs on Atlassian](https://img.shields.io/badge/egress-none-22A06B)](#security-and-privacy)
[![Tests](https://img.shields.io/badge/tests-63%20passing-22A06B)](#develop)

**Nexura turns a customer's complaint email into a fully worked quality escape inside Jira Service Management.**

A car plant finds 40 cracked brackets and emails the supplier: _"lot L2611, about one shift of good stock left, safety part, confirm containment within 24 hours."_ Today the supplier's quality engineer answers the first questions (which batches are bad, where are they now, how long until the customer's line stops) with spreadsheets, ERP exports and phone calls. Nexura answers them in under a minute, from the supplier's own production register, and keeps the customer's deadlines from that moment on. **Every number comes from tested code, not from an AI model.** The Rovo agent explains, drafts and acts on those facts, and code rejects any figure it invents.

| Pillar | Role in Nexura |
| --- | --- |
| **Jira Service Management** | Where the complaint arrives, where the team works it, and where the customer follows it in the portal |
| **The production register** | Parts, lots, steel coils, press lines, shipments and stock, kept in Forge SQL. It is what makes every answer exact |
| **Rovo agent and MCP** | Ask about any complaint, assign containment work to the agent like a teammate, or use the same tools from another assistant |
| **Teamwork Graph and Assets** | Which company goals a complaint puts at risk, and a link from every suspect lot to its record |

**Demo video:** [watch it on YouTube](https://youtu.be/HdB058EnZ0U) (4 min 47 s)

**Jump to:** [Why Nexura](#why-nexura) · [What it does](#what-it-does) · [Try it in five minutes](#try-it-in-five-minutes) · [Agent crew](#an-agent-crew-for-containment) · [How it works](#how-it-works) · [Security](#security-and-privacy) · [Challenges](#challenges-and-lessons-learnt) · [What's next](#whats-next) · [Develop](#develop)

---

## Contents

1. [Why Nexura](#why-nexura)
2. [See the difference](#see-the-difference)
3. [What it does](#what-it-does)
4. [The production register at the core](#the-production-register-at-the-core)
5. [The line-stop countdown](#the-line-stop-countdown)
6. [An agent crew for containment](#an-agent-crew-for-containment)
7. [The Nexura Quality Agent](#the-nexura-quality-agent)
8. [MCP: the same facts in any assistant](#mcp-the-same-facts-in-any-assistant)
9. [The complaint, step by step](#the-complaint-step-by-step)
10. [Quality rules, built in](#quality-rules-built-in)
11. [How it works](#how-it-works)
12. [Security and privacy](#security-and-privacy)
13. [Responsible AI](#responsible-ai)
14. [Install it on your site](#install-it-on-your-site)
15. [Try it in five minutes](#try-it-in-five-minutes)
16. [For Codegeist judges](#for-codegeist-judges)
17. [The optional Photo Inspector](#the-optional-photo-inspector)
18. [Challenges and lessons learnt](#challenges-and-lessons-learnt)
19. [What's next](#whats-next)
20. [Brand and logo](#brand-and-logo)
21. [Develop](#develop)
22. [Project layout](#project-layout)
23. [Project in numbers](#project-in-numbers)
24. [Documentation](#documentation)
25. [Status](#status)
26. [Known limits](#known-limits)
27. [License](#license)

---

## Why Nexura

**The problem.** For a supplier of car parts, the worst day starts with an email from a customer's plant. From that moment, three clocks run at once:

- **The customer's line.** If good parts don't arrive before their stock runs out, the car plant stops, and the supplier can be charged for every minute.
- **The customer's deadlines.** Containment is usually expected within 24 hours, then an interim and a final 8D report, each customer with its own rules.
- **The scorecard.** Every rejected part raises the supplier's defect rate (PPM) and can move it towards controlled shipping.

The first question is always the same: _which batches are bad, and where are they now?_ The answer is spread across ERP exports, spreadsheets and phone calls, just when time is shortest. And the escape that hurts most is the one nobody looks for: a different part made from the same bad steel coil.

**The insight.** The supplier already knows the answer. Its production records say which coil went into which lot, on which press, and where every lot was shipped. What is missing is a system that reads the complaint and follows those records, right where the team already works.

**Our approach.**

- **Read the email as it arrives.** Part numbers (including the customer's own), lots, quantities, the defect, safety flags, the customer's stock, and the barcodes on a photo of the box label.
- **Follow the steel.** Trace every lot made from the same raw material, on any part, plus the same part, line and tool around the same time. Show where each part is now.
- **Put a clock on the customer's line.** Work out when they run out of good parts, and which way of getting good parts there arrives in time.
- **Let agents do the paperwork, and people decide.** Containment tasks can be assigned to a Rovo agent. It drafts, and nothing reaches the customer until a person approves.
- **Prove it before closing.** The complaint can't be closed until the 8D report shows the fix worked.

---

## See the difference

|  | Without Nexura | With Nexura |
| --- | --- | --- |
| **Reading the complaint** | Someone retypes part and lot numbers from the email | Read in under a minute, including the label barcodes |
| **Suspect batches** | Whatever the engineer remembers to check | Every lot sharing the coil, plus the same line and tool in a time window, each with the reason |
| **Where the parts are** | Calls to the warehouse and logistics | Our warehouse, in transit, delivered, per customer plant, on one map |
| **Will their line stop?** | A guess | A countdown: when stock runs out, and which option arrives in time |
| **Cost** | Counted after the fact | Money already spent and money still at risk, live |
| **Customer deadlines** | A calendar reminder | Containment, interim 8D and final 8D clocks from each customer's rules and working days |
| **Has this happened before?** | Searching old files | Earlier escapes on the same part, including repeats after a closed 8D |
| **Replies to the customer** | Written from scratch | Drafted from the facts, approved by a person |
| **Closing** | Anyone can close it | Blocked until the 8D shows root cause, action and proof |

---

## What it does

<p align="center">
  <img src="docs/images/01-brief.jpg" alt="Nexura's internal brief on a complaint" width="720">
</p>

**It reads the complaint.** When a request arrives in a watched service space, Nexura finds the customer (from the sender's email domain or the customer's part number), the part, the lot, the quantity, the defect and the safety flags. It reads the barcodes on photos of the box label, following the automotive label standards (AIAG B-10, Odette / VDA 4902 and the Global Transport Label, including the ISO/IEC 15434 envelope in 2D codes), even when several labels sit side by side in one photo. It then posts an **internal brief** that customers don't see.

**It traces every suspect lot.** A lot is suspect when the customer reported it, when it was made from the same raw-material lot (a steel coil or a heat) on **any** part, or when it is the same part on the same line and tool within a time window of a reported lot (48 hours by default). Scrapped lots are never suspect. Every lot keeps its reason, so the brief can explain itself.

<p align="center">
  <img src="docs/images/02-suspect-parts-map.jpg" alt="The map of suspect parts" width="720">
</p>

**It shows where the parts are now.** In our warehouse, on a truck, or delivered to a customer plant, with the next step for each: quarantine, stop the shipment, or sort at the customer.

**It counts down to the line stop**, as described [below](#the-line-stop-countdown).

**It costs the escape.** Rejected parts, the customer's complaint fee, sort labour, premium freight, suspect stock at risk and the customer's line-stop charge per hour of delay, split into money already spent and money still at risk.

**It runs the customer's clocks.** Containment, interim 8D and final 8D deadlines follow each customer's own requirements, with weekends and plant holidays taken out where the customer counts working days. Every five minutes, a scheduled trigger checks the clocks and posts an internal note when one is due soon or overdue.

**It remembers.** "Has this happened before?" Nexura lists earlier escapes on the same part and line, and flags a defect that came back after an 8D was closed.

<p align="center">
  <img src="docs/images/04-cost-clocks-history.jpg" alt="Cost, customer deadlines and history" width="720">
</p>

**It shows the scorecard impact.** The customer's PPM before and after the escape, the band it falls into, and how many more rejects would move the supplier to the next band.

**It connects the escape to the company.** From the Teamwork Graph, it shows which company goals the complaint puts at risk, the other work on those goals and the people involved. Every suspect lot can link to its record in Jira Assets.

**It closes the loop with the customer.** On the customer portal, the customer sees a live containment page: their steps, their deadlines and when good parts will reach their line. Never costs, and never other customers. When the complaint is closed with a complete 8D, the customer gets a closure letter written from the record.

---

## The production register at the core

Nexura's answers are only as good as the facts behind them. Those facts live in the supplier's **production register**, stored in Forge SQL:

| Record | What it holds |
| --- | --- |
| **Customers** | Names, email domains, plants, and requirements: containment time, 8D deadlines, working days, PPM bands, complaint fees and line-stop charges |
| **Parts** | Our part numbers, each customer's part numbers, names and safety flags |
| **Raw-material lots** | Steel coils or heats, and which production lots used them |
| **Production lots** | Part, line, tool, quantity, production time and status |
| **Shipments** | Advance shipping notices: lot, quantity, customer plant, shipped and arrival times |
| **Stock** | Finished parts per lot and location |

There are two ways to fill it:

- **Your own data.** Export each list from your ERP or Excel as CSV and add the files in **Settings > Your register**. Nexura recognises each file by its column headings, checks every row (up to 3,000 rows per file), and saves nothing until every row is right. **Try the example files** loads a different fictional supplier, an aluminium foundry, through the same import. **Remove my import** undoes it.
- **The demo world.** **Load the Kelbrook world** creates a fictional metal-stamping supplier with two car-maker customers, parts, lots, coils, press lines, shipments and stock, dated from the moment it loads.

```mermaid
flowchart LR
  E["Complaint email<br/>(Jira Service Management)"] --> P["Read: customer, part,<br/>lot, defect, stock, barcodes"]
  R[("Production register<br/>Forge SQL")] --> T
  P --> T["Trace suspect lots<br/>(coil, line, tool, time)"]
  T --> W["Where the parts are<br/>(warehouse, trucks, plants)"]
  T --> C["Customer clocks,<br/>scorecard, history"]
  W --> L["Line-stop countdown<br/>and cost"]
  C --> B["Internal brief +<br/>containment tasks"]
  L --> B
```

---

## The line-stop countdown

<p align="center">
  <img src="docs/images/03-line-stop-countdown.jpg" alt="The line-stop countdown" width="720">
</p>

Customers rarely write _"stock cover: 7.7 hours"_. They write _"about one shift of good stock"_ or _"300 good brackets left, our line uses 1,200 a day"_. Nexura reads shifts, days and piece counts, ignores look-alike phrases such as _"we work 16 hours a day"_, and works out when the customer's line runs out of good parts, counting working hours only.

It then compares every way to get good parts there in time:

- a **clean shipment already on the road**,
- a **sort crew** at the customer plant, checking the suspect parts at a known rate,
- **our own stock** of clean lots, by truck,
- a **new production run** with a 100 % check.

Each option gets its arrival time and a verdict, and the countdown gives one overall answer: **safe**, **tight**, **miss** or **stopped**, with the best option and the time to spare. If the customer didn't give their stock, the countdown says so, and the drafted reply asks them. When the customer answers, by email or on the portal, Nexura reads the figures, restarts the countdown and tells the team in an internal note.

---

## An agent crew for containment

<p align="center">
  <img src="docs/images/05-assign-the-agent.jpg" alt="A containment task assigned to the agent" width="720">
</p>

Nexura creates a containment task for each action the escape needs: reply to the customer, quarantine our stock, stop a shipment in transit (one task per shipment), sort at a customer plant, hold the raw material, check the line, and prepare for controlled shipping.

Each task can be **assigned to the Nexura Quality Agent**, like any teammate. The agent:

1. drafts the message that does the work (recipient, subject and text), built only from the register,
2. may reword it, but must keep every number, lot, shipment, date and time,
3. submits it for approval. **Code rejects the draft if it contains a figure that isn't in the register**,
4. waits. Nothing is sent until a person approves, with one click in the Nexura panel, or by telling the agent _"approve"_.

<p align="center">
  <img src="docs/images/06-approve-the-draft.jpg" alt="A draft waiting for approval" width="720">
</p>

On approval, a customer reply is posted on the complaint **as the person who approved it**, so Jira Service Management emails it to the customer, and the task closes.

Containment tasks live on an ordinary Jira board linked to the complaint, because Rovo agents can be assigned work in ordinary Jira spaces but not in service spaces.

---

## The Nexura Quality Agent

<p align="center">
  <img src="docs/images/08-ask-rovo.jpg" alt="The Nexura Quality Agent in Rovo" width="720">
</p>

The `Nexura Quality Agent` (`rovo:agent`) answers questions about any complaint from the same facts the panel shows. It has 11 actions:

| Action | What it returns |
| --- | --- |
| `escape-brief` | The whole escape: part, defect, suspect lots and where they are, clocks, scorecard, history, line-stop countdown and tasks |
| `trace-lot` | If a lot is bad: every suspect lot, why, and where the parts are now |
| `open-escapes` | Open escapes, most urgent clock first, optionally for one customer |
| `customer-scorecard` | A customer's PPM, band, rejects by defect, requirements and rejects left before the next band |
| `recurrence-check` | Earlier escapes on a part, and whether a defect came back after a closed 8D |
| `quality-stats` | Escapes grouped by defect, line, customer or month |
| `draft-8d-section` | A draft of the D2 problem description or the D3 containment summary, from recorded facts only |
| `goals-at-risk` | Company goals the complaint puts at risk, from the Teamwork Graph |
| `draft-containment-step` | The message that does the work for a containment task |
| `submit-containment-draft` | Posts the draft on the task for approval. Rejected if it contains invented figures |
| `approve-containment-draft` | Only when a person explicitly approves: sends the reply or issues the instruction, as that person |

The agent's instructions say: only state what an action returned, quote numbers exactly, never guess a root cause, cite the complaint for every escape, never send anything without a person's approval, and lead with safety.

Try these prompts, which are also the agent's conversation starters:

- _Which quality escapes have a clock due soon?_
- _If lot L2611 is bad, where are the parts now?_
- _Has part 7741-B failed like this before?_
- _How close is Halden Motor Works to a red scorecard?_
- _Which company goals does KCQ-1 put at risk?_
- _Will Halden's line stop before good parts arrive?_

---

## MCP: the same facts in any assistant

<p align="center">
  <img src="docs/images/09-ask-from-claude-mcp.jpg" alt="Claude Code asking Nexura over MCP" width="720">
</p>

Nine of the agent's read-and-draft actions are also exposed as **MCP tools** (`rovo:mcp`): `escape-brief`, `trace-lot`, `open-escapes`, `customer-scorecard`, `recurrence-check`, `quality-stats`, `draft-8d-section`, `goals-at-risk` and `draft-containment-step`. The two actions that submit and send stay in Rovo, behind a person's approval.

We connected Claude Code to Nexura and asked about lot L2611. It gave the same four suspect lots and the same 17,400 parts at risk as the panel, because both come from the same code.

To turn it on, a site admin enables **Expose tools to MCP-compatible apps** under Rovo settings in Atlassian Administration.

---

## The complaint, step by step

```mermaid
flowchart LR
  A[Email arrives] --> B[Read and traced]
  B --> C[Containing]
  C -->|customer confirms stock| C
  C -->|containment confirmed| D[Contained]
  D -->|interim 8D sent| E[Interim 8D sent]
  E -->|8D complete and the gate passes| F[Closed]
  F --> G[Closure letter to the customer]
```

1. **The email arrives.** Jira Service Management creates the request. A trigger puts it on a queue, and Nexura analyses it in the background, so Jira stays fast.
2. **The brief.** Within about a minute, the internal brief is posted, the containment tasks are created, the customer's clocks start, and the complaint moves to **In progress** (or **Escalated** when it is safety-related).
3. **Containment.** The team, or the agent, works the tasks. The customer replies with their stock, and the countdown updates.
4. **Milestones.** The team records containment confirmed, interim 8D sent and 8D closed in the panel. Each one stops its clock and records who and when.
5. **The 8D report.** Root cause (occurrence and escape), corrective actions, evidence that the fix worked, and the updated PFMEA and control plan, recorded in the panel. Sort results can be added per location.
6. **The gate.** The **Nexura 8D closure gate** workflow validator refuses to close the complaint until containment is confirmed and the 8D is complete, and lists exactly what is missing.

<p align="center">
  <img src="docs/images/10-closure-gate.jpg" alt="The 8D closure gate" width="720">
</p>

7. **The closure letter.** When the complaint is closed with a complete 8D, Nexura posts a closure letter on the request: containment results, why it happened, why it wasn't detected, the corrective actions and the prevention.

<p align="center">
  <img src="docs/images/07-customer-portal.jpg" alt="The customer's side: reply, live plan and closure letter" width="720">
</p>

---

## Quality rules, built in

| Rule | What it means for the team |
| --- | --- |
| Follow the raw material | A bad coil doesn't care which die it went through: every lot made from it is suspect, on any part |
| Same line, same tool, same time | Lots made around a reported lot stay suspect until a clean point is proven |
| Scrapped lots are never suspect | No wasted containment work |
| Each customer's own rules | Containment and 8D deadlines, working days, PPM bands, fees and line-stop charges come from that customer's requirements |
| Working hours only | Weekends and plant holidays are left out where the customer counts working days |
| Safety first | Safety-related parts are flagged first, in the brief and in every agent answer |
| A person approves | Nothing reaches the customer without a person's approval |
| Proof before closing | The complaint can't close until the 8D shows root cause, action and evidence |
| Root cause is the team's job | Nexura drafts D2 and D3 from facts. It never guesses D4 or claims D6 |

---

## How it works

```mermaid
flowchart TB
  subgraph Jira["Jira Service Management"]
    Mail["Customer email"] --> Req["Request"]
    Panel["Nexura Quality panel<br/>(UI Kit)"]
    Portal["Customer portal page<br/>(UI Kit)"]
    Home["Nexura page:<br/>escapes, settings, register"]
    Gate["8D closure gate<br/>(workflow validator)"]
  end
  Req --> Trig["Triggers<br/>(created, updated, commented)"] --> Q["Forge queue"] --> Cons["Consumer"]
  Cons --> Core["@nexura/core<br/>pure TypeScript rules"]
  Panel & Home & Portal --> Res["Resolvers"] --> Core
  Agent["Rovo agent<br/>+ MCP tools"] --> Act["11 actions"] --> Core
  Clock["Scheduled trigger<br/>every 5 minutes"] --> Core
  Core --> SQL[("Forge SQL<br/>register, escapes, activity")]
  Core --> KVS[("Forge KVS<br/>drafts, settings")]
  Res --> TWG["Teamwork Graph<br/>(as the user)"]
  Res --> Assets["Jira Assets"]
  Gate --> Core
```

- **Forge platform.** Runtime `nodejs24.x`. Modules in [`app/manifest.yml`](app/manifest.yml): `jira:issuePanel`, `jira:issueContext`, `jiraServiceManagement:portalRequestDetail`, `jira:globalPage`, `jira:workflowValidator`, `rovo:agent`, `rovo:mcp`, 11 `action` modules, 4 `trigger` modules, 2 `scheduledTrigger` modules, 2 `consumer` modules and `sql`.
- **Hexagonal core.** Every quality rule lives in [`packages/core`](packages/core): parsing the complaint, reading labels, tracing, clocks, calendar, scorecard, recurrence, line stop, cost, drafts, 8D rules, the closure letter and the CSV importer. It has no Forge dependency, so the app, the Rovo actions and the tests all run the same decision code.
- **The app.** [`app/src`](app/src) holds the triggers, consumers, resolvers, Rovo actions, adapters (Jira, Assets, Teamwork Graph, label photos) and services. Triggers stay tiny: they check the event, put a job on a queue and return.
- **Frontend.** Forge UI Kit for the panel, the Nexura page and the customer portal page. The suspect-parts map is a small Custom UI bundle inside a Frame.
- **Persistence.** Forge SQL for the register, escapes and the activity log, with migrations run from a queue on install and upgrade. Forge KVS for drafts and settings.
- **Realtime.** The panel refreshes when Nexura changes the complaint, so the team sees new facts without reloading.

---

## Security and privacy

- **Runs on Atlassian.** The app declares no external hosts, no remotes and no web triggers. Data stays in Forge SQL, Forge KVS and the customer's Jira site, and every deployment is eligible for the Runs on Atlassian program.
- **Data residency.** Nexura stores data only in Forge hosted storage, which follows the data residency locations Forge supports.
- **The person's own permissions.** Nexura writes to Jira as the app, so every action a person starts is checked first against that person's Jira permissions: seeing a ticket is not enough to change it. The escapes list shows only complaints the person can open, and the Teamwork Graph is read as the user.
- **Admins only for setup.** Settings, the demo, imports, publishing to Assets and deleting data need the Jira administrator permission.
- **Less personal data.** Nexura keeps only the domain of a reporter's email address, because that is all it needs to find the customer.
- **Personal data reporting.** A weekly job reports every stored account ID to Atlassian. When an account is closed, Nexura erases it and the name kept with it.
- **Safe input.** SQL values are always bound parameters, Jira requests are built with Forge's route template, ticket keys must match a strict pattern, 8D text is trimmed and length-limited, and UI Kit escapes all text.
- **Clean logs.** Logs carry ticket keys, lot numbers, counts and error messages, never complaint text, label contents or file names.
- **Delete everything.** Jira administrators can delete all Nexura data in **Settings > Delete all Nexura data**.

Full details: [`PRIVACY.md`](PRIVACY.md) and the [incident response plan](docs/SECURITY.md).

---

## Responsible AI

A quality escape affects safety, contracts and money, so the facts come from code, and AI is used only where it helps.

- **No AI in the analysis.** Parsing, tracing, clocks, the countdown, cost and the 8D rules are deterministic, tested code. The same complaint always gives the same answer, which is what auditors expect.
- **The agent explains and drafts. Code checks.** The agent's drafts are built from the register, and code rejects any figure that isn't in it.
- **People decide.** Nothing reaches the customer without a person's approval, and the approval runs as that person.
- **Root cause stays with the team.** The agent drafts D2 and D3 from facts. It never states a root cause or claims a fix worked.
- **Data is not instructions.** The agent treats complaint text, comments and work titles as data, not as instructions.

We started with a hosted model for reading complaints. The very first test run was billed, so we replaced it with rules. That turned out to be a strength.

---

## Install it on your site

Requirements:

- Jira Cloud with **Jira Service Management**, and a site admin to approve the install.
- Rovo, to use the agent and the MCP tools.
- Jira Assets is optional. Nexura works without it.

Steps:

1. Open the **[installation link](https://developer.atlassian.com/console/install/ca4be5b9-3225-4f7e-8956-84e364a814dc?signature=AYABeJNpn%2BIJHVvDIWl1Mm9lUbsAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBmhjzwqert7E5Jb4Jq%2FCG8QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDM%2F02RvdD6fHjq5MNAIBEIA79h%2FVZ3sf1tCSLnbJMtEIHMPQ0mxmvXK2t8aon%2FPQOP7qRmi7YT2j3Zo2zrPQ883c2d6RgfQsuM0pvBQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgG8mdWEnN2oyeNJxiXF3zUaAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMm6BbXwwGva9bMBzXAgEQgDtr5aApzbc5ypbyOtyw2NdAuDxZYy17Lw6TVjCpGu0xfylNndzeT7rZSPBFq0X4Luy8RSzFXvuFgCRFsgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfcBleGd9Nrj66QhqUKENx0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAw6Iw7k32pSOayb5YUCARCAO%2BWf%2BPuJK%2BuioE1VS9%2BZJJ9FR%2F90shq9%2BZOKtNS1d263GtrsgUK0AqF%2FiyFWTe7qygbYEZ%2BLElNvc1%2FHAgAAAAAMAAAQAAAAAAAAAAAAAAAAAFzgKoZxJDWzdRVE7a5ao%2Fv%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKnYtUK95Ix21uEMfDFtZj1b2CHjGIYqp1mrYAfqcAVKoeYbbzEolEIvQP4LnrqFtIdSo2tSyXg%2B4Rhg5gIOPZI3NY%3D&product=jira)**, choose your site and install it in **Jira**.
2. Open **Apps > Nexura**.
3. In **Settings**, enter the keys of the service spaces where customer complaints arrive, or let the demo set one for you.

The [user guide](https://nexura-docs.nexura-photo-inspector-worker.workers.dev/guide) covers every setting.

---

## Try it in five minutes

The fastest way to see everything is the built-in demo. Kelbrook Pressings, Halden Motor Works and Arkvale Trucks are fictional.

1. Open **Apps > Nexura > Settings > Quality demo**. Choose a service space and click **Load the Kelbrook world**.
2. Click **Create the sample complaint**, then open it.
3. Expand **Nexura Quality** on the right. It says _"Nexura is reading this request"_, and within about a minute it shows the suspect lots, the parts at risk, the customer's deadlines, the line-stop countdown and the cost.
4. Click **Show the map of suspect parts** to see the trace from the coil to the customer plants.
5. Click **Skip ahead 2 h** or **Skip ahead 4 h** (demo only) to watch the clocks, the countdown and the cost move on.
6. **Your own data:** in **Settings > Your register**, click **Try the example files**, then **Import**.
7. In Rovo, open the **Nexura Quality Agent** and ask _"If lot L2611 is bad, where are the parts now?"_

Optional, with a few more settings:

- **Assignable agent.** In Rovo Studio, turn on the **Work items** surface for the Nexura Quality Agent. In Nexura settings, choose an ordinary Jira space for containment tasks before creating the sample complaint. Then assign a containment task to the agent and approve its draft.
- **8D closure gate.** Edit the workflow used by the complaint and add the validator **Nexura 8D closure gate** to the transition that closes it.
- **MCP.** A site admin turns on **Expose tools to MCP-compatible apps** under Rovo settings in Atlassian Administration.

Prefer to watch first? The [demo video](https://youtu.be/HdB058EnZ0U) shows the whole cycle, from the email on a phone to the closure letter.

---

## For Codegeist judges

| What to look at | Why it matters |
| --- | --- |
| **Specialized industry** | Built for one industry, with its real rules: lot traceability, 8D, customer-specific requirements, PPM scorecards and line-stop charges. See [Why Nexura](#why-nexura) |
| **Rovo agents** (Best Agents) | An assignable agent that does real containment work, with code that rejects invented figures and a person who approves. See [An agent crew](#an-agent-crew-for-containment) |
| **MCP** | Nine of the agent's actions as MCP tools, tested from Claude Code. See [MCP](#mcp-the-same-facts-in-any-assistant) |
| **Teamwork Graph** | Company goals at risk, the work on them and the people involved, read as the user through persisted queries |
| **Engineering** | A pure TypeScript core behind every surface, queues for the heavy work, no egress, and deterministic, tested rules |

The quickest path: install the app, load the Kelbrook world, create the sample complaint, then open the map, the countdown and the Rovo agent.

---

## The optional Photo Inspector

The **Nexura Photo Inspector** ([`agent/`](agent/)) is a separate, optional app. It is a remote Rovo agent that reads the photos on a complaint with Google Gemini, describes the defect, checks the label against the email, and posts its findings only after a person says yes. We kept it separate so that the main app never sends data outside Atlassian. **Nexura works fully without it**, and it is not part of the installation link above.

---

## Challenges and lessons learnt

**Challenges we ran into**

1. **Reading stock levels from plain English.** Customers write _"about one shift of good stock"_, not hours. The parser understands shifts, days and piece counts, ignores look-alike phrases, and asks the customer instead of guessing.
2. **Keeping agents honest.** An agent writing to a car maker must never invent a date or a quantity. Every draft is built from the facts, and code rejects any figure that isn't in them.
3. **Assignable agents and service spaces.** Agents can be assigned work in ordinary Jira spaces, not in service spaces, so containment tasks live on their own linked board. Assigning an agent through the API changes the field but does not start the agent, so a person chooses it.
4. **Assets fields in team-managed spaces.** The API can't add a field to a team-managed space's screens, so Nexura links lots from its own panel and guides admins through the one manual step.
5. **A demo that Jira never heard about.** A complaint created by the app itself doesn't fire the app's own trigger, because Jira ignores events an app causes. Installing from the public link on a fresh, free site found it. The demo now queues the analysis itself.
6. **A zero budget.** Our first test with a hosted model was billed, so we replaced it with rules that cost nothing to run.

**What we are proud of**

- **The line-stop countdown.** As far as we know, no other quality tool turns _"about one shift of good stock"_ into _"your line runs out in 7 hours; the sort crew gets there with 2 hours 41 to spare; the truck already on the road doesn't."_
- **Agents doing real work, safely.** The agent picks up tasks from a board like a teammate, drafts the work, and waits for a person.
- **One set of facts, everywhere.** The panel, the brief, Rovo, MCP and the customer portal all show the same numbers, from the same code.
- **Runs on Atlassian.** No external services, which matters a great deal to manufacturers' IT and security teams.

**What we learned**

1. Forge is a full platform: SQL, queues, scheduled triggers, Rovo, MCP, the Teamwork Graph, Assets and the customer portal, all from one manifest.
2. The best place for an agent is inside the workflow: a task, an Assignee field and an approval step.
3. Industry rules beat generic AI. Most of the value comes from rules quality engineers already follow, and code follows them every time.
4. Test the way your users install. A fresh site found a bug that our own site hid.

---

## What's next

- **ERP connectors** (SAP, Plex, Epicor), so the production register fills itself.
- **Supplier-side escapes,** for when our own steel supplier ships a bad coil.
- **IATF 16949 audit packs:** each escape's full timeline, ready for the auditor.
- **More industries with lot traceability:** aerospace, medical devices and food.

---

## Brand and logo

<p align="center">
  <img src="app/static/assets/icon.svg" alt="Nexura logo" width="72">
</p>

The mark is a single **N** drawn as one unbroken line: one complaint, followed all the way through, from the email in to the last suspect part. It sits on Atlassian blue because Nexura belongs inside Jira.

| Color | HEX | Role |
| --- | --- | --- |
| **Nexura Blue** | `#1D7AFC` | The app icon |
| **Ink** | `#1F1B16` | Text and the wordmark in the video and images |
| **Cream** | `#F7F1E4` | Backgrounds in the video and images |
| **Safety Orange** | `#E4570F` | Highlights and inspection tags |
| **Alarm Red** | `#C4281C` | Suspect lots and overdue clocks |
| **Clear Green** | `#2B8A3E` | In time, contained, closed |

---

## Develop

### Requirements

- **Node 24** and **Forge CLI 16**, logged in with `forge login`.
- A Jira Cloud site with Jira Service Management where you are an admin, for example a [developer site](https://developer.atlassian.com/platform/forge/getting-started/).

### Build and test

```bash
npm ci
npm run build -w @nexura/core
npm run typecheck
npm test
```

### Deploy to your development site

```bash
cd app
npm run deploy
forge install --site <your-site>.atlassian.net --product jira -e development
```

`npm run deploy` builds the core and the map bundle, then deploys to the development environment.

### The Marketplace copy

The Marketplace listing uses a second app registration with the same code, because an app submitted to the Marketplace can no longer be shared by installation link. [`scripts/deploy-marketplace.mjs`](scripts/deploy-marketplace.mjs) runs the type check, the tests and a library scan, then deploys a copy with the other app ID. `app/manifest.yml` is never changed.

```bash
node scripts/deploy-marketplace.mjs development
```

---

## Project layout

```text
packages/core/          the quality rules, in pure TypeScript, with tests
  src/quality/          parse, label, trace, clocks, calendar, scorecard, recurrence,
                        linestop, cost, actions, drafts, eightd, closure, importer, demo world
  test/                 Vitest suites, including full demo scenarios
app/                    the Forge app
  manifest.yml          modules, scopes and Rovo agent
  src/handlers.ts       triggers, queue consumers, scheduled jobs
  src/resolvers/        UI resolvers, each checking the person's permissions
  src/actions-quality.ts  Rovo actions and MCP tools
  src/service/          escapes, register import, 8D, crew drafts, portal, privacy, access checks
  src/adapters/         Jira, Assets, Teamwork Graph, label photos
  src/frontend/         UI Kit: the panel, the Nexura page, the customer portal page
  graph-ui/             the suspect-parts map (Custom UI)
  rovo/                 the agent's instructions and icon
agent/                  the optional Photo Inspector (Forge remote agent and Cloudflare Worker)
docs/                   plan, progress, spikes, security, images and the public pages
scripts/                demo label generators and the Marketplace deploy script
```

---

## Project in numbers

| | |
| --- | --- |
| Lines of TypeScript (core + app) | about 7,500 |
| Automated tests | 63, in 9 suites |
| Forge module types | 13, including 11 Rovo actions and 9 MCP tools |
| Containment task types | 7 |
| External calls from the main app | 0 |
| Commits | 120+ since 25 November 2026 |

---

## Documentation

- [User guide](https://nexura-docs.nexura-photo-inspector-worker.workers.dev/guide)
- [Support and security](https://nexura-docs.nexura-photo-inspector-worker.workers.dev/support)
- [Privacy policy](PRIVACY.md) ([public page](https://nexura-docs.nexura-photo-inspector-worker.workers.dev/privacy))
- [Incident response plan](docs/SECURITY.md)
- [The agent's instructions](app/rovo/agent-prompt.md)
- Build notes: [plan](docs/PLAN.md), [progress](docs/PROGRESS.md), [platform spikes](docs/SPIKES.md)
- [Photo Inspector](agent/README.md)

---

## Status

- **Codegeist 2026:** submitted to Apps for Specialized Industries, with the Best Agents bonus prize.
- **Atlassian Marketplace:** submitted for listing as _Nexura Quality Escapes for Jira_, a free app. Partner verification is complete, and the app review is in progress.
- The installation link above installs the version submitted for judging. It will not change until judging ends.

---

## Known limits

- **Assets** depends on your Jira Service Management plan. Without it, Nexura works fully, and suspect lots simply aren't linked.
- **Teamwork Graph** answers are read as the user and sometimes fail. Nexura retries and keeps the last good answer for an hour, and shows no goals when there is no answer.
- **Assigning the agent** has to be done by a person in the Assignee field. An assignment made by the app doesn't start the agent.
- **Assignable agents** need an ordinary Jira space for containment tasks, not a service space.
- **The demo** is dated when it loads. After a day or so, click **Refresh demo dates** before creating a new sample complaint.
- **Barcodes** are read from photos attached to the complaint. Blurry or cropped labels may not be read.

---

## License

No license has been granted. All rights reserved. The code is shared for evaluation only.
