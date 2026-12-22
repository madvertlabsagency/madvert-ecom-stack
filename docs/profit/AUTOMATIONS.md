# Automations

| Automation | Status | Where |
| --- | --- | --- |
| Google Sheets sync every 5 minutes | Built | `/api/cron/profit-sheets`: every 5 minutes via Supabase Cron (`scripts/supabase-cron.sql`), daily safety net in `vercel.json` (Vercel Hobby allows daily crons only) |
| Sheet row queued on every post/void (same transaction) | Built | `sheets/outbox.ts` |
| Duplicate receipt detection on upload | Built | `receipts.ts` |
| Duplicate order protection (order number, idempotency keys) | Built | database unique indexes |
| AI receipt extraction on upload (when enabled and within budget) | Built | `receipts/actions.ts` |
| Approval queue for bills above a limit | Partly: bills can be saved as "waiting for approval" and approved; automatic limits not built | `service.ts` |
| Supplier due-date reminders, overdue receivables alerts | Not built (Phase 2) | |
| Daily briefing (yesterday's sales, spend, profit, money available) | Not built (Phase 2) | |
| Shopify orders booked as sales every 15 minutes; edits, cancellations and late product costs correct the sale by reversal | Built | `shopify.ts`, job `profit.shopify_sales` |
| Shopify payouts | Not built (Phase 3) | |
| Track courier charges and COD settlements | Contract only (Phase 3) | MADVERT_TRACK_INTEGRATION.md |
| Meta daily spend import | Not built (Phase 4) | |
| Month-end close checklist | Manual close/reopen built; checklist not built | Accounts & periods |

Scheduled jobs authenticate with `CRON_SECRET` (Vercel Cron sends it).
