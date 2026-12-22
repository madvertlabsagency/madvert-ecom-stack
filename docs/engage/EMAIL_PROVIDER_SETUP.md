# Email provider setup (Phase 3 — not connected)

Status: **not connected**. The email marketing platform currently in use for Earthly Elementals has **not been
confirmed**. Candidates: Shopify Messaging (Shopify Email), Klaviyo, Omnisend, Brevo, Mailchimp. Growth already accepts
email results by CSV (`growth.email_stats`).

Steps when the platform is confirmed:
1. Read the provider's official API docs; build a read-first adapter (lists, campaigns, flows, events, unsubscribes).
2. Store keys in `core.integration_secrets`; mark connected only after an authenticated call succeeds.
3. Sync consented segments as audiences (never unconsented contacts); import unsubscribes into `engage.suppressions`.
4. Campaign performance goes to Growth (`growth.email_stats`), provider cost to Profit.
5. Deliverability checklist: sending domain, SPF, DKIM, DMARC (check DNS records; show pass/fail, never assume).

If the provider cannot create campaigns by API, Engage prepares content and setup steps for a person to paste.
