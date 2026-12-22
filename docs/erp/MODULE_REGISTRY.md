# Module registry

Source of truth in code: `src/components/erp/modules.ts`.

**Separate apps, one login.** After sign-in people land on `/apps` and choose an app. Each app has its own name, icon,
menu and colour (`[data-app="<key>"]` in `src/app/globals.css`), and shows no other department in its menu; "All apps"
goes back. Data stays in one database. `/` redirects to `/apps`. Brands, Team and Audit logs belong to the company, not
to an app (`src/app/(company)`).

| Key | Department | Lives at | ERP alias | Schema | Service code | Status |
|---|---|---|---|---|---|---|
| executive | Executive | `/dashboard` | — | (reads others) | `src/modules/erp` | Live |
| logistics | Logistics (Madvert Track) | `/track` and Track admin routes | `/logistics` | `track` | `src/modules/track` | Live (PR 1) |
| finance | Finance (Madvert Profit) | `/profit` | `/finance` | `profit` | `src/modules/profit` | Live (PR 2) |
| supply | Supply chain (Madvert Supply) | `/supply` | `/inventory` | `supply` | `src/modules/supply` | Live (PR 3), see docs/supply/FEATURE_CHECKLIST.md |
| orders | Orders | — | — | — | — | Planned |
| marketing | Growth / Marketing (Madvert Growth) | `/marketing` | `/growth` | `growth` | `src/modules/growth` | Live (PR 4), see docs/marketing/FEATURE_CHECKLIST.md |
| research | Research (Madvert Research) | `/research` | — | `research` | `src/modules/research` | Live (PR 6), see docs/research/FEATURE_CHECKLIST.md |
| customers | Customers (Madvert Engage) | `/customers` | — | `engage` | `src/modules/engage` | Live Phase 1 (PR 5), see docs/engage/FEATURE_CHECKLIST.md |
| intelligence | Intelligence | — | — | — | — | Planned |

Shared platform (`core` schema, `src/lib`, `src/modules/core`): organizations, brands, memberships, invitations,
audit log, integration secrets (encrypted), Shopify connection.

**Adding a module**: new schema + migration with RLS, a `src/modules/<key>` service layer, `src/app/<key>` pages using
`ErpShell`, an entry in `ERP_MODULES` (name, purpose, about), an icon in `app-icon.tsx`, a colour in `globals.css`, a row here, its owned entities in DATA_OWNERSHIP.md and any contract in
INTEGRATION_CONTRACTS.md.
