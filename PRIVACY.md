# Nexura privacy policy

_Last updated: 16 December 2026_

Nexura is an Atlassian Forge app that helps automotive suppliers handle customer quality complaints in Jira Service Management.

## Where your data lives
- Nexura runs entirely on Atlassian's Forge platform. It has no servers of its own and sends no data outside Atlassian.
- Data is kept in Forge SQL and Forge key-value storage for your site. Parts, lots and shipments can also be published to your own Jira Assets.
- The analysis uses fixed rules, not AI. Label photos are read inside the Forge function and the photos themselves are not stored by Nexura. The optional Rovo agent runs on Atlassian's Rovo.

## What Nexura stores
- For each complaint: the request's summary and description text, the domain of the reporter's email address (not the address itself), the facts found (part, lots, quantity, defect), barcode values read from label photos, deadlines, containment task keys and the 8D record you enter.
- The traceability register: parts, lots, shipments, stock, and customers with their requirements and email domains.
- An activity log, with the Atlassian account ID of the person who recorded a milestone or an 8D change.
- For an approved draft, the name and Atlassian account ID of the person who approved it.

## What Nexura writes into Jira
- Internal notes on complaints (not visible to customers), containment tasks, links, and status changes on complaints.
- Replies to the customer on their own complaint, in two cases only: when a person approves a drafted reply, and when a person closes a complaint whose 8D report is complete (the closure letter). Jira Service Management may also email these replies to the customer.
- A read-only containment page on the customer's own request in the customer portal.

## Access
The ticket panel and the Rovo actions about a ticket check that you can see that ticket. Changing a complaint through Nexura needs permission to edit it, and the escapes list shows only complaints that person can open. Register data on the Nexura page is visible to everyone who can open Nexura.

## Deletion
- Jira administrators can delete all Nexura data in **Nexura > Settings > Delete all Nexura data**.
- Uninstalling the app removes its storage under Atlassian's Forge data retention rules.
- When Atlassian reports an account as closed, Nexura removes that account ID and the name kept with it.

## Contact
See the support contact on the app's installation page or Marketplace listing.
