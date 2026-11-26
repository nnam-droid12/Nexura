// Nexura demo scenario. Fictional companies and people only (example.* domains, RFC 2606).
//
// Hero moment: epic "Bulk export v2" targets Q1 2027. Three customers were told Q1-ish dates
// for work under it, by two different agents. A PM moves the epic's due date into Q2, and
// Nexura flags three broken promises to three customers within seconds.

export const LABEL = 'nexura-demo';

export const CUSTOMERS = [
  { key: 'northwind', org: 'Northwind Logistics', name: 'Dana Whitfield', email: 'dana.whitfield@northwind-logistics.example' },
  { key: 'acme', org: 'Acme Health', name: 'Priya Raman', email: 'priya.raman@acme-health.example' },
  { key: 'brightline', org: 'Brightline Retail', name: 'Marco Silva', email: 'marco.silva@brightline-retail.example' },
];

export const VERSIONS = [
  { name: '3.2', releaseDate: '2026-12-15' },
  { name: '3.3', releaseDate: '2027-01-26' },
  { name: '3.4', releaseDate: '2027-03-09' },
];

// Product work. `epic: true` items are epics; children reference them by `parent` ref.
export const WORK = [
  { ref: 'E-export', epic: true, summary: 'Bulk export v2', duedate: '2027-03-12', description: 'New export engine: no row limits, scheduled exports, column mapping. Target: Q1 2027.' },
  { ref: 'E-sso', epic: true, summary: 'SSO & SCIM hardening', duedate: '2027-01-20' },
  { ref: 'E-audit', epic: true, summary: 'Audit log API', duedate: '2027-02-27' },

  // Hero children: no own due date or fix version, so they inherit the epic's plan.
  { ref: 'S-csv', parent: 'E-export', summary: 'CSV export times out above 50k rows' },
  { ref: 'S-s3', parent: 'E-export', summary: 'Scheduled exports to customer S3 buckets' },
  { ref: 'S-mapping', parent: 'E-export', summary: 'Export column mapping UI' },

  { ref: 'S-saml', parent: 'E-sso', summary: 'SAML login loop on Safari', fixVersion: '3.2' },
  { ref: 'S-scim', parent: 'E-sso', summary: 'SCIM deprovisioning is delayed by up to 24h', fixVersion: '3.3' },
  { ref: 'S-actor', parent: 'E-audit', summary: 'Audit log: filter by actor', fixVersion: '3.4' },
  { ref: 'S-dash', parent: 'E-audit', summary: 'Dashboard slow with 200+ widgets' },
  { ref: 'S-webhook', summary: 'Webhook retries deliver duplicate events', fixVersion: '3.2', duedate: '2026-12-11' },
  { ref: 'S-push', summary: 'Mobile push notifications', duedate: '2027-05-29' },
  { ref: 'S-rounding', summary: 'PDF invoice rounding error on multi-currency totals', fixVersion: '3.3' },
];

// Support requests. `agent: 2` uses the optional second agent account (falls back to agent 1).
// `public: false` = internal note. `promise` documents what Nexura should do (used by the checks).
export const REQUESTS = [
  // ---- the hero three: all ride on epic "Bulk export v2" ----
  { ref: 'R-1', customer: 'northwind', agent: 1, links: ['S-csv'], summary: 'Large shipment exports keep failing',
    description: 'Our nightly export of shipments fails every time we go over ~50k rows. This blocks month-end reporting.',
    reply: "Thanks Dana, I've confirmed this with the product team. The new bulk export engine ships in Q1, and it removes the 50k row limit entirely.",
    promise: 'quarter → 2027-03-31; hero' },
  { ref: 'R-2', customer: 'acme', agent: 2, links: ['S-s3'], summary: 'Need scheduled exports to our S3 bucket',
    description: 'Compliance wants exports delivered to our own S3 bucket on a schedule instead of manual downloads.',
    reply: 'Good news, Priya: scheduled S3 exports are part of the export overhaul, which is planned for Q1 2027.',
    promise: 'quarter → 2027-03-31; hero' },
  { ref: 'R-3', customer: 'brightline', agent: 1, links: ['S-mapping'], summary: 'Can we choose which columns are exported?',
    description: 'We only need 6 of the 40 columns and our BI team re-maps them by hand every week.',
    reply: "Marco, column mapping is coming with the new export experience, and we'll have it in your hands by the end of March.",
    promise: 'month → 2027-03-31; hero' },

  // ---- version promises ----
  { ref: 'R-4', customer: 'acme', agent: 1, links: ['S-saml'], summary: 'Staff stuck in a login loop on Safari',
    description: 'About a third of our clinicians use Safari and get bounced back to the login page.',
    reply: 'This is fixed in the 3.2 release, which is scheduled for mid-December. Chrome works as a workaround until then.',
    promise: 'version 3.2' },
  { ref: 'R-5', customer: 'northwind', agent: 2, links: ['S-scim'], summary: 'Deprovisioned users can still log in for hours',
    description: 'When we remove someone in Okta they keep access for most of a day.',
    reply: "The SCIM fix will be in 3.3. If you need a stopgap, we'll send you a manual deprovisioning script by Friday.",
    promise: 'two promises: version 3.3 + by Friday' },
  { ref: 'R-6', customer: 'brightline', agent: 1, links: ['S-actor'], summary: 'Filter the audit log by user',
    description: 'Our auditors need to see everything one admin did.',
    reply: 'Filtering the audit log by actor is planned for version 3.4.',
    promise: 'version 3.4' },
  { ref: 'R-7', customer: 'brightline', agent: 2, links: ['S-webhook'], summary: 'We receive every webhook twice',
    description: 'Duplicate order events are creating duplicate shipments downstream.',
    reply: 'We expect the retry fix to be live by December 18. In the meantime, de-duplicating on the event id is safe.',
    promise: 'date 2026-12-18' },
  { ref: 'R-8', customer: 'acme', agent: 1, links: ['S-push'], summary: 'Push notifications for the mobile app?',
    description: 'Our on-call staff miss alerts because the app has no push notifications.',
    reply: 'Push notifications should land in Q2.',
    promise: 'quarter → 2027-06-30 (soft wording)' },
  { ref: 'R-9', customer: 'northwind', agent: 1, links: ['S-rounding'], summary: 'Invoice totals off by a cent',
    description: 'Multi-currency invoices are sometimes off by 0.01.',
    reply: 'If QA signs off this week, the rounding fix will go out in the 3.3 release.',
    promise: 'conditional, version 3.3' },
  { ref: 'R-10', customer: 'acme', agent: 2, links: [], summary: 'Can you raise our API rate limit?',
    description: 'We hit 429s during our nightly sync.',
    reply: "We'll have an answer on the rate-limit increase within 2 business days.",
    promise: 'relative, 2 business days, no linked work (same issue)' },
  { ref: 'R-11', customer: 'brightline', agent: 1, links: [], summary: 'EU data residency',
    description: 'Legal is asking whether our data can stay in the EU.',
    reply: 'Hopefully we can offer EU data residency in H1.',
    promise: 'hedged → possible promise (needs confirmation)' },

  // ---- tricky non-promises: must NOT become promises ----
  { ref: 'R-12', customer: 'acme', agent: 1, links: ['S-dash'], summary: 'Dashboard takes 30s to load',
    description: 'Our ops dashboard has ~250 widgets and is very slow.',
    reply: "Thanks for the details and the HAR file. We'll look into the dashboard performance and get back to you.",
    promise: 'none: no time or version' },
  { ref: 'R-13', customer: 'northwind', agent: 2, links: [], summary: 'Password reset emails arrive late',
    description: 'Reset emails take 10+ minutes.',
    reply: "I've passed this to the team, sorry for the trouble. Could you tell us whether it happens on Fridays too?",
    promise: 'none' },
  { ref: 'R-14', customer: 'brightline', agent: 1, links: [], summary: 'SSO for the store app', public: false,
    description: 'Store managers want SSO in the handheld app.',
    reply: "Internal: eng says SSO for the handheld app won't happen before Q3. Don't share a date yet.",
    promise: 'none: internal note' },
  { ref: 'R-15', customer: 'acme', agent: 1, links: ['S-saml'], summary: 'Was the Safari fix in 3.1?',
    description: 'Checking whether we need to upgrade.',
    reply: 'That fix was not in 3.1, which released in October.',
    promise: 'none: past tense' },

  // ---- ordinary support traffic (no promises) ----
  ...[
    ['northwind', 'How do I add a new depot?', 'You can add depots under Settings → Locations. Here is the guide.'],
    ['acme', 'Invite link expired', "I've sent a fresh invite to your admin. Invites are valid for 7 days."],
    ['brightline', 'Change billing contact', 'Done. Invoices will now go to the new address.'],
    ['northwind', 'Export button greyed out', 'That button needs the Exporter role. Your admin can grant it from the Users page.'],
    ['acme', 'Where is the API key?', 'API keys live under Settings → Developer. Only admins can see them.'],
    ['brightline', 'Two-factor for contractors', 'You can require 2FA per group under Security settings.'],
    ['northwind', 'Timezone shows UTC', 'Each user can set their own timezone in their profile.'],
    ['acme', 'Can we rename a workspace?', 'Yes. Workspace owners can rename it from the workspace menu.'],
    ['brightline', 'Bulk-archive old orders', 'Use the filter + Select all, then Archive. It runs in the background.'],
    ['northwind', 'Mobile app login', 'Please update to the latest app version from the store and try again.'],
  ].map(([customer, summary, reply], i) => ({ ref: `R-f${i + 1}`, customer, agent: (i % 2) + 1, links: [], summary, description: summary, reply, promise: 'none' })),
];

// What the PM does live in the demo.
export const HERO_CHANGE = { epic: 'E-export', from: '2027-03-12', to: '2027-05-21' };
