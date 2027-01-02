# Module registry

Source of truth in code: `src/components/erp/modules.ts`.

**Separate apps, one login.** After sign-in people land on `/apps` and choose an app. Each app has its own name, icon,
menu and colour (`[data-app="<key>"]` in `src/app/globals.css`), and shows no other department in its menu; "All apps"
goes back. Data stays in one database. `/` redirects to `/apps`. Connections, Brands, Team and Audit logs belong to the company, not
to an app (`src/app/(company)`).

| Key | Department | Lives at | ERP alias | Schema | Service code | Status |
|---|---|---|---|---|---|---|
| executive | Executive | `/dashboard` | — | (reads others) | `src/modules/erp` | Live |
| logistics | Logistics (Madvert Track) | `/track` and Track admin routes | `/logistics` | `track` | `src/modules/track` | Live (PR 1) |
| finance | Finance (Madvert Profit) | `/profit` | `/finance` | `profit` | `src/modules/profit` | Live (PR 2) |
| supply | Supply chain (Madvert Supply) | `/supply` | `/inventory` | `supply` | `src/modules/supply` | Live (PR 3), see docs/supply/FEATURE_CHECKLIST.md |
| orders | Orders | — | — | — | — | Planned |
| marketing | Growth / Marketing (Madvert Growth) | `/marketing` | `/growth` | `growth` | `src/modules/growth` | Live (PR 4), see docs/marketing/FEATURE_CHECKLIST.md |
| lens | Madvert Analytics (creative analytics, competitors, creators, briefs) | `/lens` | — | `lens` | `src/modules/lens` | Live, see docs/lens/LENS.md |
| research | Research (Madvert Research) | `/research` | — | `research` | `src/modules/research` | Live (PR 6), see docs/research/FEATURE_CHECKLIST.md |
| customers | Customers (Madvert Engage) | `/customers` | — | `engage` | `src/modules/engage` | Live Phase 1 (PR 5), see docs/engage/FEATURE_CHECKLIST.md |
| intelligence | Intelligence | — | — | — | — | Planned |

**Connections** (`/connections`, `src/modules/erp/connections.ts`): an owner or admin pastes the Shopify app credentials,
the InstaWorld API key and a Klaviyo private key once. Each is tested with a real authenticated call before it is saved,
stored encrypted in `core.integration_secrets` and never shown again. All three only read. The 15-minute sweep
(`queueImports`) then pulls changed Shopify orders and InstaWorld parcels and re-reads Klaviyo flow statuses; new orders flow on to Engage (`customers.sync`).

**Look**: `globals.css` holds the theme (page glow, `fill-accent`, `text-gradient`, `side`/`nav-section`, `lift`), all tinted
from `--app-accent`. Light is the default; dark is the person's choice. Logos are in `public/brand` and rendered by
`components/erp/logos.tsx`: the brand's emblem first, Madvert Labs as the platform.

Shared platform (`core` schema, `src/lib`, `src/modules/core`): organizations, brands, memberships, invitations,
audit log, integration secrets (encrypted), Shopify connection.

**Adding a module**: new schema + migration with RLS, a `src/modules/<key>` service layer, `src/app/<key>` pages using
`ErpShell`, an entry in `ERP_MODULES` (name, purpose, about), an icon in `app-icon.tsx`, a colour in `globals.css`, a row here, its owned entities in DATA_OWNERSHIP.md and any contract in
INTEGRATION_CONTRACTS.md.
