# Consent and messaging

1. **Consent ledger** (`engage.consent_events`): append-only (a trigger refuses updates/deletes except during erasure).
   Current state = latest row per customer and channel (`engage.consent_current`).
2. Sources: Shopify's email-marketing checkbox on each order (time-ordered, so an older order never overrides a newer
   record); staff records with mandatory evidence; customer requests; imports; demo.
3. **Suppression wins**: `engage.suppressions` holds hashed emails/phones (opt-out, bounce, complaint, legal, erasure).
   Withdrawing consent adds a suppression automatically. Granting consent is refused while a suppression exists.
   A later Shopify "subscribed" does not lift a suppression. Erasure suppressions cannot be removed.
4. **Marketing segments** include only `granted` and unsuppressed active customers; "no record" means no consent.
5. **Transactional vs promotional**: order and delivery updates (Track) do not need marketing consent; promotions do.
6. **Messaging is off** (`messaging_enabled=false`) and cannot be enabled from the UI. Enabling needs: a connected and
   verified provider, approved templates, consent checks wired in, rate limits, deduplication with Track's notifications,
   and a live test. The emergency stop (Settings) blocks all customer automation.
7. Never: unsolicited mass messages, bulk sends to imported numbers, purchased lists, bypassing unsubscribe.
