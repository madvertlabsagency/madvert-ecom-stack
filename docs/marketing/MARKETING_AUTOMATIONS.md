# Marketing automations

| Job | Schedule | What it does | Writes outside Growth? |
|---|---|---|---|
| `growth-sync` (`/api/cron/growth`) | every 30 min (Supabase Cron), daily fallback on Vercel | Meta sync for each connected account (last 3 days), then alerts and the Sheets queue per brand | No |
| Alerts | with the sync, and "Refresh" on the Alerts page | 27 rules (`src/modules/growth/alerts.ts`), deduplicated per open alert, auto-resolved when the condition clears | No |
| Sheets mirror | with the sync, and "Sync now" | Pushes changed rows to the "Marketing Master" spreadsheet | Google Sheets only (one-way) |

## Never automatic
- Spending money, changing budgets, pausing or creating ads/campaigns: proposals only, approved by a person
  (`approve` capability), applied by a person in the ad platform, then marked applied.
- Publishing ads or content; changing the storefront or theme.
- Approving creatives (compliance review is a person's decision).
- Emergency stop (Settings) blocks approving any spend increase and raises an alert while on.

## Alert rules
CPA above break-even, negative contribution, CPA rising, CTR falling, CPM rising, CVR falling, spend spike, creative
fatigue (confirmed / potential), high RTO, stock short for advertised product, scaling opportunity, attribution
overlap, delivered ROAS below break-even, budget pacing, revenue behind target, store CVR drop, sync stale, sync
error, tracking failed / unverified, missing product cost, spend on unapproved creative, no new creatives, experiment
ready, stale proposals, emergency stop. Thresholds are in `ALERT_RULES` and can be overridden per brand
(`growth.settings.alert_rules`).
