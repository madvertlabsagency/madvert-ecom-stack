# Creative intelligence

## Library (`/marketing/creatives`)
Each creative has a code (CR-0001…), format, product SKU, hook (shared `growth.hooks`), angle (`growth.angles`),
awareness stage, language, offer, CTA, creator, production cost, usage rights, tags and versions
(`growth.creative_versions`; a new version of an approved creative goes back to review).

Ads are linked to creatives on the campaign page; performance (spend, CTR, hook rate, hold rate, CPA, orders,
delivered ROAS, contribution) is rolled up from ad-level insights and attributed store orders.

## Compliance review (Earthly Elementals rules)
Approval requires the reviewer to confirm all eight items: no medical/therapeutic/disease claims, no guaranteed
results, no before/after health comparisons, every factual claim backed by a document, real consented testimonials
only (no invented quotes), accurate pricing, platform policy for supplements, creator consent and usage rights.
Spend on an unapproved creative raises a critical alert. Templates and the assistant never write health claims.

## Insights (`/marketing/creatives/insights`)
Performance grouped by hook, angle, format, awareness stage, creator and language, with minimum-spend filters so
small samples are labelled rather than ranked.

## Fatigue (`/marketing/creatives/fatigue`)
See MARKETING_METRICS.md#creative-fatigue. Each result lists its signals, p-value and caveats.

## Briefs and production
Briefs (`/marketing/briefs`) can start from a deterministic template per product, format and objective; approval
creates production tasks. The production board (`/marketing/production`) has 11 stages from idea to live/archived;
moving a task to "ready to test" or "live" needs an approved creative.
