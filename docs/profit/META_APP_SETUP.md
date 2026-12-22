# Meta Marketing API (read-only ad spend)

**Status:** not connected; Phase 4. Until then record Meta invoices as expenses in the Meta Ads category.

## What you will need to give us

1. A Meta developer app named "Madvert Profit" in your Business Manager, with the Marketing API product added.
2. Read-only access to the Earthly Elementals ad account (`ads_read`).
3. A system user token for that app with access to the ad account, and the ad account ID.

Check each step against Meta's current developer documentation when you do it; Meta changes app review and
permission names over time, and we will build the connector against the docs in force then.

## What it will do

Import daily spend per campaign (read-only) into a spend table, compare it with recorded Meta invoices, and feed
ROAS and cost per order. It will never create, edit or pause campaigns or change budgets. The token is stored
encrypted on the server.
