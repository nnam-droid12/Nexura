# Nexura privacy policy

_Last updated: 3 December 2026_

Nexura is an Atlassian Forge app that helps automotive suppliers handle customer quality complaints in Jira Service Management.

## Where your data lives
- Nexura runs entirely on Atlassian's Forge platform. It has no servers of its own and sends no data outside Atlassian.
- Data is kept in Forge SQL and Forge key-value storage for your site. Parts, lots and shipments can also be published to your own Jira Assets.
- The analysis uses fixed rules, not AI. Label photos are read inside the Forge function and the photos themselves are not stored by Nexura. The optional Rovo agent runs on Atlassian's Rovo.

## What Nexura stores
- For each complaint: the request's summary and description text, the reporter's email address when Jira provides it, the facts found (part, lots, quantity, defect), barcode values read from label photos, deadlines, containment task keys and the 8D record you enter.
- The traceability register: parts, lots, shipments, stock, and customers with their requirements and email domains.
- An activity log, with the Atlassian account ID of the person who recorded a milestone or an 8D change.

## What Nexura writes into Jira
Internal notes on complaints (not visible to customers), containment tasks, links, and status changes on complaints. It does not send messages to customers.

## Access
The ticket panel and the Rovo actions about a ticket check that you can see that ticket. Register data and the escapes list on the Nexura page are visible to everyone who can open Nexura.

## Deletion
- Jira administrators can delete all Nexura data in **Nexura > Settings > Delete all Nexura data**.
- Uninstalling the app removes its storage under Atlassian's Forge data retention rules.
- When Atlassian reports an account as closed, Nexura removes that account ID.

## Contact
See the support contact on the app's installation page or Marketplace listing.
