# AI Accountant (receipt reading)

**Status:** receipt inbox and AI extraction are built; **needs `ANTHROPIC_API_KEY`** to run. Without a key, receipts
can still be uploaded and entered by hand.

## Flow

1. Upload a receipt or invoice (PDF, JPG, PNG, WebP, up to 10 MB) in **Receipt inbox**. Files go to the private
   `finance-documents` bucket. The same file uploaded twice is detected by its SHA-256 hash.
2. If AI is on for the brand and the monthly budget is not used up, the file is sent to the model with a strict JSON
   schema (vendor, date, invoice number, currency, amounts as decimal strings, line items, suggested category, confidence).
3. The result is validated again on our side. It is a **suggestion**: a person reviews and edits it, and sees any
   possible duplicate (same vendor, amount and date) before anything is posted. Nothing is posted automatically.
4. The posted expense is linked to the document for audit.

## Settings

- `ANTHROPIC_API_KEY` (server only).
- `PROFIT_AI_EXTRACTION_MODEL`, default `claude-haiku-5-5` (cheaper model for extraction).
- Per brand on **Accounts & periods**: AI on/off and a monthly budget in USD. Every call is logged in
  `profit.ai_usage` with tokens and cost; AI stops for the month when the budget is reached.

## Safety

Documents are treated as untrusted data: the system prompt tells the model to ignore any instructions inside a
receipt. Output must match the schema or it is rejected. The model never posts entries, never sees other brands'
data, and has no tools.

## Not built yet (Phase 2+)

AI Advisor (questions about your numbers), anomaly detection, daily briefing text, health score narrative.
