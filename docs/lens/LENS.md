# Madvert Analytics (internal name: Lens)

Creative analytics for our own ads and a research library of competitors' public ads. Routes `/lens`, schema `lens`, code `src/modules/lens`.
It is an original product by Madvert Labs: general creative-analytics features, our own name, design and wording.

## Who owns what

| Data | Owner | Notes |
| --- | --- | --- |
| Our ad results (spend, impressions, purchases) | `growth.insights_daily` | Lens only reads. `importAdRows` in Growth stores collector rows as source `csv` and never replaces an `api` row. |
| Text and picture links of our ads | `lens.own_ads` | From the Meta sync (`meta-creatives.ts`) or a collector. |
| Competitor brands, ads, sightings | `lens.competitors`, `competitor_ads`, `sightings` | Public facts. Full text and transcript are kept as private reference for signed-in people of the project, always shown with the brand's name; they are never copied into our briefs. |
| Boards, labels, saved reports, marks, outreach | `lens.*` | Written through `lensAction`. |
| Briefs, hooks, scripts, production cards, ad accounts, targets | `growth.*` | Lens has its own pages for them and writes through Growth's functions. The detailed plan is `growth.briefs.body.plan`. |
| Brands to follow, creators | `lens.directory`, `lens.creators` | Public facts, the same for every project, each with source page and date. |

## Sources

- **Own ads**: connect Meta in `/lens/connect`. Google Ads and TikTok come in by CSV. The Growth job reads results, then Lens reads pictures and text. Facebook picture links expire, so each sync replaces them.
- **Competitors**: "Get new ads" (`refresh.ts`) collects public Meta Ad Library ads through the data service in `adlib.ts` (ScrapeCreators today). It runs only when a person with `operate` presses it (a daily cron only resumes a run whose next step got lost), one run at a time for a company, and spends that service's prepaid credits. The key is checked with a real call, stored encrypted in `core.integration_secrets`, and the button appears only while it works. To change the service, write another `AdSource`.
  `/api/lens/refresh` is internal (`CRON_SECRET`), works in steps and starts its own next step. An ad that is missing from a complete list is marked stopped on the day it was last seen; an incomplete list stops nothing.
- Checked 2027-01-01: Meta's official [Ad Library API](https://developers.facebook.com/docs/graph-api/reference/ads_archive/) returns commercial ads only when they reached the EU or UK, so it cannot cover ads shown only in Pakistan. Meta's [terms](https://developers.facebook.com/docs/development/terms-and-policies/automated-data-collection/) forbid automated collection without permission: the service does it on its own account, never with our login, and it may stop working.
- **Collector endpoint** `/api/lens/ingest` (key from `/lens/settings`, agency only, because `GET` lists the brands of all clients) still takes ads from any other source. `scripts/lens-motion.mjs` sent the saved Motion results; Motion access ends in January 2027 and nothing in the app calls it.
- **Pictures and videos**: links of every source expire, so `media.ts` has the Worker `workers/media/worker.js` copy each file into the R2 bucket `madvert-analytics-media`, served from `media.madvertlabs.com/m/<id>`. Needs `MEDIA_URL` and `MEDIA_SECRET`; the Worker holds only the key's SHA-256 (`KEEP_HASH`). Without them the original links stay. A kept copy (`media_kept`) is never replaced by a link.
- A source can lag. `data_through` is the last day the source checked a brand, and `last_seen_on` the last day it saw the ad. Days are counted to that day, never to today.

## People and projects

- A company (**project**) is a brand. The **agency view** `/lens/agency` (cap `admin`, a core owner or admin) lists them, adds a client with its company name, login email and password, resets passwords and sets credit limits. Signing in to Analytics lands there; anybody else is sent on to their own company.
- `lens.members` gives a person this app and the chosen companies only. Levels: client (reads), creator (team member), manager, owner (the client's head: everything in their company and its team, cap `people`); `see_money` is separate. `lens.can(brand, cap)` joins these with the core roles. Only the agency makes, changes or removes an owner.
- A login made by the agency is an ordinary account with no core role. An address that already has an account keeps its password. The agency can reset a password only when that account serves nothing but companies it manages (`resetPassword`); people change their own under `/lens/account`. Passwords are never stored in a cookie, link or log.
- **First-time setup** `/lens/setup`: company, competitors, ad account, goals. Home sends an owner there until it is finished or a competitor exists (`settings.setup_done_at`).
- **Ad credits**: one agency key serves all clients (`/lens/agency/credits`). `settings.monthly_credits` (null = no limit) and `credits_per_brand` are enforced in `refresh.ts`; with a limit the brands run one after another. Checked 2027-01-02 on two Pakistani brands: 315 running ads for 29 credits.
- Every page uses `requireLens()`, every write `lensAction()`. Members have no core role, so every other app and its RLS keeps refusing them; `requireStaff()` sends them to `/lens`.
- **Invites** are single-use links for one email, 7 days, stored as a hash. The token travels in the URL fragment of `/join`. A new person chooses a password; an address that already has an account must sign in and its password is never touched.
- `analytics.madvertlabs.com` opens `/lens` and shows Analytics branding at sign-in. Permissions are the same on every address.

## Creators

Two sources, never mixed silently: partner pages found on collected ads (real, counted from `competitor_ads.creator`) and public creator lists with a link and date. Reel views, engagement and followers are the list's figures on that date. What a creator earns or what a brand paid them is not public and is never shown; the quoted rate is what our own team typed after asking.

## Briefs and scripts

`playbook.ts` writes the first draft from fixed kits that follow the performance creative framework (stop, hold, persuade, convert). No AI, no health promise, no invented proof; unknown facts are `[BRACKETS]`. `briefChecks` warns about open brackets, claim words, and a script that repeats more than 12% of the reference ad's three-word runs. A person ticks every compliance point to approve.

## Rules (`rules.ts`, no AI)

- **Days run**: launch day to stop day (or last seen day), both included.
- **Signal 0 to 100**: 60 for days run (full at the winner mark), 15 for running when last seen, up to 15 for impression rank among the running ads, up to 10 for relaunching the same message.
- **Likely winner**: ran for at least the winner mark (default 30 days). It is a signal. Spend, sales and ROAS of competitors are not public, and Lens never shows or estimates them.
- **Message (concept)**: ads with the same first 90 letters and digits. **Angle, hook, offer, language**: word rules on the public text. A video that says little in its text lands in "Other".
- **Own ads**: totals are added before any rate is worked out. Scores are percentiles in the current report; a row needs the minimum impressions and four comparable rows.
- **Launch analysis**: uses Growth's minimum spend and targets. Without a target nothing is called a winner.

## Collector endpoint

`POST /api/lens/ingest` with `Authorization: Bearer lens_…`. Bodies: `kind: "competitor"` (up to 500 ads), `"own"` (rows and creatives), `"transcripts"` or `"public"` (brands and creators), see `ingest.ts`. Repeating a request changes nothing.
Send `activeIds` only with every running ad of the brand: ads missing from it are marked stopped. An empty list stops nothing. `GET` lists the brands to collect, including requested ones, and the videos somebody asked a transcript for, for all projects of the organization.
Keys are stored as a hash, belong to one brand, can only add ad data, and can be revoked.

## Not built, because no honest source exists or it is not connected yet

Creator earnings and partnership spend, themes in ad comments, live Google Ads, TikTok and GA4 connections (CSV works), public share links without sign-in.

Tests: `tests/unit/lens.test.ts`, `tests/unit/lens-adlib.test.ts`, `tests/db/lens.test.ts`, `tests/e2e/lens.spec.ts`.
