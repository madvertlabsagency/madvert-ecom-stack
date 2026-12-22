# Shopify and Supply

**Status: inventory sync is not built.** Settings shows `Shopify sync: off`.

What exists: `supply.items` has Shopify product/variant/inventory-item id columns, warehouses have
`fulfillment_enabled`, and `supply.settings.shopify_sync_mode` (`off` / `read_only` / `push_finished_goods`) is stored.
The core Shopify connection (Track) is reused when sync is built; no new credentials are needed.

Before enabling sync it must: map each fulfilment warehouse to a Shopify location; push only `available` of finished
goods; never run for demo brands; be verified against a development store first. Until then Shopify inventory is
managed in Shopify as today.
