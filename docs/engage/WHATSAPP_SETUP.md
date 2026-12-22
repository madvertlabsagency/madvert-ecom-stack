# WhatsApp Business setup (Phase 3 — not connected)

Status: **not connected**. Engage sends nothing on WhatsApp.

Before anything is built or enabled:
1. Confirm the provider: Meta WhatsApp Business Platform (Cloud API) directly, or an authorised BSP. Get the official
   documentation and current pricing for the account's country; do not rely on memory (rules and prices change).
2. Reuse the existing `core.integration_connections` row of kind `whatsapp` used by Madvert Track's notifications, so there is
   one connection and one token (encrypted in `core.integration_secrets`).
3. Templates: transactional templates (order, delivery) belong to Track; marketing templates need Meta approval and
   customer consent recorded in `engage.consent_events` with evidence.
4. Respect the customer-service window rules for free-form replies, opt-outs ("STOP") into `engage.suppressions`, and
   never bulk-send to imported numbers.
5. Live test to a staff number, then a person switches on `messaging_enabled` (not possible from the UI today).

COD confirmation and delivery follow-ups stay in Madvert Track's notification pipeline; Engage will only add consented
promotional and support conversations, with deduplication against Track's sends.
