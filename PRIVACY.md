# Nexura privacy policy

_Last updated: 26 November 2026_

Nexura is an Atlassian Forge app for Jira and Jira Service Management. It keeps a ledger of commitments that your team made to customers in Jira comments and service replies, and warns you when a plan change breaks one. This policy explains what data Nexura processes, where it is kept, and how to remove it.

## Where your data lives
- **Nexura runs entirely on Atlassian's Forge platform** ("Runs on Atlassian"). It has no servers of its own and sends **no data outside Atlassian**.
- Data is stored in Forge storage (Forge SQL and Forge key-value storage) that belongs to your Atlassian site's installation of the app.
- **By default Nexura uses no AI at all**: promises are found by deterministic rules running inside your Forge installation.
- AI-assisted extraction is **optional** and off by default. If an admin turns it on in Nexura's settings, the text of a candidate comment is sent to an **Atlassian-hosted Forge LLM** to propose possible promises; comments that do not look like commitments never reach the model, and Nexura's code still verifies every quote and date. Admins can also block AI for the app in Atlassian Administration.

## What Nexura stores
For each promise it records:
- a **short verbatim quote** of the sentence containing the commitment (not the whole comment or conversation),
- the **Atlassian account ID** of the person who made it, the time it was made, and the ticket key,
- the customer **organization name** from Jira Service Management,
- what it depends on (work item, epic, release), its state and the history of state changes with their reasons.

Nexura also stores a hash of each processed comment (to avoid re-processing), counters for its own statistics, and app settings. It does not store email addresses, attachments, or customer messages.

## What Nexura writes into Jira
Nexura posts **internal notes** (never visible to customers) and comments on work items whose changes affect promises, and sets an issue property named `nexura` with promise counts so teams can search for them. Customer-facing replies are only ever posted **by a person**, after they review a draft and confirm it.

## Access
Nexura only shows a promise to people who can see the Jira ticket it was made on. Its Rovo agent and MCP tools apply the same check.

## Retention and deletion
- Deleting a Jira comment deletes every promise taken from it.
- Jira administrators can delete all Nexura data at any time from **Nexura → Settings → Delete all Nexura data**.
- Uninstalling the app removes its storage according to Atlassian's Forge data retention rules.
- When an Atlassian account is closed, Nexura removes or anonymizes the data it holds about that account (personal data reporting).

## Contact
Questions about privacy: see the support contact on the app's installation page or Marketplace listing.
