# Madvert Research — project status (2026-12-16)

Branch `feature/madvert-research`, stacked on Madvert Growth (PR 4). Built in parallel with Madvert Engage.

## Phases

| Phase | Scope | State |
|---|---|---|
| 1 | Schema, permissions, opportunities, scoring, validation, feasibility, evidence | Done |
| 2 | Competitors, price/offer history, ads, page monitor | Done (manual entry; homepage collector) |
| 3 | Voice of customer, improvements, avatars, markets, suppliers | Done |
| 4 | Development pipeline, handoffs to Supply and Growth, reports | Done |
| 5 | Agents (bounded, resumable), alerts, schedules | Done for the Anthropic API provider; Managed Agents not built |
| 6 | Research assistant, knowledge base, Sheets workbook, platform adapters | Not built |

## Verification

- Unit: 111 pass (all departments; Research 16). Database: 96 pass (all departments; Research 20), including
  cross-tenant isolation and role checks.
- Browser (production build): all 32 pass (Research 10, Growth, Profit, Supply, Track). Run with `THEME_DIR` pointing at a theme checkout that has
  `templates/page.tracking.json` (the Track harness needs it).
- `next build` succeeds.

## Needs from the business

- `ANTHROPIC_API_KEY` and an owner choosing the Anthropic API provider, if agents should run.
- Google Ads developer token / YouTube API key if those adapters are wanted; Google Trends API early-access application.
- A compliance reviewer granted the `compliance_reviewer` role.

## Real data

No real research has been entered. Everything in the demo workspace is fictional and labelled as such.
