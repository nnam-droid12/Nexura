# Security and incident response

Owner and security contact: the app's publisher (address on the Marketplace listing).

## What we protect

- Customer complaint text and replies, the production register, 8D records, account IDs and approver names. All of it is kept in Atlassian Forge storage for that customer's site.
- The right to act in Jira. Nexura writes as the app, so each action a person starts is first checked against that person's own Jira permissions.
- The developer, source code and publishing accounts.

## Everyday practice

- Every Marketplace release runs the type checker, the test suite and a library vulnerability scan (`npm audit`) first. A failed test stops the release. Library warnings are reviewed before publishing.
- No secrets in the code. The main app needs none.
- Logs hold ticket keys, lot numbers, counts and error messages only.
- Permissions are reviewed before each release, and unused ones are removed.

## When something goes wrong

1. **Notice.** Reports come from the support address, the Atlassian Ecosystem portal, library warnings or our own logs. Write down the time and what was reported.
2. **Assess, within one working day.** Which versions, sites and data are affected? Is it still happening? Use Atlassian's severity levels.
3. **Contain.** Publish a fixed or reduced version. If that is not possible quickly, ask Atlassian to hide the listing, and tell customers to uninstall for now. Change the password and sign-in method of any account involved and end its sessions.
4. **Tell people.** Report to Atlassian through the Ecosystem support portal without delay, using their incident template. Tell affected customers what happened, what data was involved, what we did and what they should do.
5. **Fix.** Correct the cause, add a test for it, and publish within the times set by Atlassian's security bug fix policy.
6. **Learn.** Within two weeks, record the cause, the timeline and what changes so it does not happen again.

Review this page every six months, and after any incident.
