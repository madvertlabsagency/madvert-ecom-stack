# Customer data ownership

| Entity | Owner | Where | Others |
|---|---|---|---|
| Customer record, identities, contact details | Engage | `engage.customers`, `identities`, `customer_contacts` | Track keeps its own minimal order contact fields for verification and transactional messages |
| Orders, items, shipments, delivery events | Track | `track.*` | Engage links by `engage.order_links` and reads through `engage.commerce.v1` |
| Marketing consent ledger, suppression list | Engage | `engage.consent_events`, `engage.suppressions` | Track's transactional notifications do not need marketing consent |
| Segments, duplicate reviews, notes | Engage | `engage.segments`, `merge_candidates`, `customer_notes` | — |
| Support tickets and messages | Engage | `engage.tickets`, `ticket_messages` | Refund/replacement approvals are decisions only; Profit books money |
| Ad spend, CAC, attribution | Growth | `growth.*` | Engage reads CAC from Growth's engine |
| Product cost, refunds booked, influencer payments | Profit | `profit.*` | Not read in Phase 1 |
| Stock (including future gifting movements) | Supply | `supply.*` | Gifting (Phase 4) will request movements from Supply |

## Identity rules

1. Deterministic keys only: Shopify customer id, email hash, phone hash (same normalisation as Track:
   lower-cased trimmed email; last 10 digits of the phone). **Names are never a key.**
2. Match order: Shopify id → email → phone. A weaker match is **refused** when the order carries a stronger key of a
   kind the candidate already has with a different value (another Shopify account or email). Families in Pakistan often
   share one phone, so a shared phone alone never joins two people who are otherwise different.
3. A key owned by another customer is never moved silently: the pair becomes a **merge candidate** for a person with
   `approve`. Merging moves orders, identities, notes, tickets, suppressions and consent history (copied, keeping times);
   the loser stays as `merged` with a pointer.
4. Staff-added customers (offline, WhatsApp, Instagram, wholesale, marketplace) are refused if their email/phone already
   belongs to a customer.

## Privacy

- Pseudonymous by default: lists, segments and exports show code, first name, city, stage; contact details only on the
  profile for roles with `contact`, and viewing them is audited. Exports never contain email, phone or address.
- Erasure (Shopify `customers/redact` or staff "Erase"): contact details, identities, notes and message text deleted;
  name replaced by the code; consent evidence cleared; hashed suppressions kept so the person is never marketed to again.
  Orders themselves follow Track's and Shopify's retention.
- No health information is stored or inferred. Notes say so; segments have no health fields.
