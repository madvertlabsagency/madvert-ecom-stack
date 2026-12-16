# Customer support and AI (support desk built; AI is Phase 5)

## Built now (no AI)
- Tickets with 13 categories, priority, assignee, SLA deadlines (first response: urgent 2 h, high 8 h, normal 24 h,
  low 48 h; resolution 24/48/72/120 h), evidence links, internal notes, reopen counting, CSAT.
- **Deterministic escalation** (`support.ts`): health, adverse-reaction, contamination, legal or fraud wording in English,
  Roman Urdu and Urdu sets the ticket to urgent + escalated with an internal instruction: do not reassure that the
  product is safe, no medical advice, collect order/batch/photos, involve a lead. Latin terms match at word start
  ("ulti" matches "ultiyan", not "multiple").
- Safety concerns can only be closed by someone with `approve`.
- Refunds, replacements, compensation: request → a person with `approve` decides → Finance books it. Engage never moves money.
- Replies are logged; the ERP does not send them yet.

## Phase 5 plan (AI assistance)
Anthropic API through the ERP's shared AI budget (same pattern as Profit/Growth: model selection, token limits, cost
tracking, cached prefixes). Drafts only, reviewed by a person; optional auto-reply limited to store policy and verified
order tracking. Approved knowledge only (catalogue, FAQs, policies, order/tracking via typed read tools). Customer
messages are treated as untrusted input (prompt-injection safe: tools are read-only and scoped to the ticket's customer).
Never: diagnosing, medical advice, invented benefits, approving refunds, disclosing order data without verification.
The desk works fully without AI.
