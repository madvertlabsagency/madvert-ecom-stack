# Integration contracts

Rules every connector in Madvert Profit follows.

1. **Built from official documentation only.** No invented endpoints, fields or sample responses. A connector without
   documentation and credentials stays "Not connected" or "Waiting for access".
2. **Connected means verified.** A connection is shown as connected only after an authenticated request succeeded
   (for example Google Sheets reads the workbook title). Configured-but-untested is shown as "Configured".
3. **Secrets stay on the server**, in environment variables or AES-256-GCM encrypted in `core.integration_secrets`.
4. **Imports are idempotent.** Every imported record has `source_system` + `source_ref` (unique per brand), so a
   retried job cannot post twice. Sales also carry `external_order_ref` so a manual sale and an imported Shopify order
   cannot both count.
5. **Imports post through the same service functions** as manual entries, so the same validation and posting
   templates apply, and they write `core.synchronization_logs`.
6. **Webhooks:** verify the signature on the raw body, store the event (deduplicated), queue it, answer 200; process later.
7. **Corrections from a source** (a refund, a changed settlement) become new records or reversals, never edits to posted entries.
8. **Read-only by default.** Ad and marketing connectors never change campaigns, budgets or messages.
