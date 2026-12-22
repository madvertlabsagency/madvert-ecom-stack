# Growth experiments

Kinds: creative, landing page, pricing, bundle, shipping offer, checkout, email, influencer, positioning, offer.
Each experiment has a code (EX-…), hypothesis, baseline, proposed change, primary metric, guardrails, budget, dates,
design (controlled / observational) and variants.

Statuses: planned → running → completed or stopped. Results: winner, loser, no_difference, inconclusive.
The `experiment_ready` alert fires when every variant reaches the minimum conversions.

Landing page, checkout and pricing experiments touch the storefront: Growth only records them. The change itself is
built on a theme feature branch and an unpublished theme (CRO ticket), never on the live theme.

CRO backlog (`/marketing/cro`): issues with page, area, evidence, impact/evidence/confidence/effort/risk (1–5) and a
priority score; "Create ticket" produces a developer ticket that names the feature-branch workflow.
