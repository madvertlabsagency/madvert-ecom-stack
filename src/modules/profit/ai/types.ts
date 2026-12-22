import { z } from 'zod';

/**
 * What a receipt extraction may return. Amounts are decimal TEXT exactly as printed (never floats); the app parses
 * them with parseMoney. Unknown values are null, never guessed. The output is validated again here after the provider's
 * own schema enforcement, and is only ever used to pre-fill a form a person reviews.
 */
export const ReceiptExtraction = z.object({
  document_type: z.enum(['invoice', 'receipt', 'bank_screenshot', 'ad_payment', 'courier_statement', 'other']),
  vendor_name: z.string().max(160).nullable(),
  invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  invoice_number: z.string().max(80).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  subtotal: z.string().max(30).nullable(),
  tax: z.string().max(30).nullable(),
  discount: z.string().max(30).nullable(),
  total: z.string().max(30).nullable(),
  payment_reference: z.string().max(80).nullable(),
  paid: z.enum(['paid', 'unpaid', 'unknown']),
  suggested_category: z.string().max(60).nullable(),
  line_items: z.array(z.object({ description: z.string().max(200), quantity: z.string().max(20).nullable(), unit_price: z.string().max(30).nullable(), amount: z.string().max(30).nullable() })).max(50),
  uncertain_fields: z.array(z.string().max(40)).max(20),
  notes: z.string().max(500).nullable(),
});
export type ReceiptExtractionT = z.infer<typeof ReceiptExtraction>;

const str = (max: number) => ({ type: ['string', 'null'], maxLength: max });
/** JSON Schema for structured outputs (strict: every property required, no extras). */
export const RECEIPT_JSON_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['document_type', 'vendor_name', 'invoice_date', 'invoice_number', 'currency', 'subtotal', 'tax', 'discount', 'total', 'payment_reference', 'paid', 'suggested_category', 'line_items', 'uncertain_fields', 'notes'],
  properties: {
    document_type: { type: 'string', enum: ['invoice', 'receipt', 'bank_screenshot', 'ad_payment', 'courier_statement', 'other'] },
    vendor_name: str(160), invoice_date: { type: ['string', 'null'], description: 'YYYY-MM-DD' }, invoice_number: str(80), currency: { type: ['string', 'null'], description: 'ISO 4217 code, e.g. PKR' },
    subtotal: str(30), tax: str(30), discount: str(30), total: str(30), payment_reference: str(80),
    paid: { type: 'string', enum: ['paid', 'unpaid', 'unknown'] }, suggested_category: str(60),
    line_items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['description', 'quantity', 'unit_price', 'amount'],
      properties: { description: { type: 'string' }, quantity: str(20), unit_price: str(30), amount: str(30) } } },
    uncertain_fields: { type: 'array', items: { type: 'string' } }, notes: str(500),
  },
} as const;

export interface ExtractInput { bytes: Buffer; mimeType: string; categoryKeys: string[] }
export interface ExtractResult { data: ReceiptExtractionT; model: string; provider: string; inputTokens: number; outputTokens: number }

/** Provider-agnostic interface: another model provider can implement this without touching the rest of the app. */
export interface ExtractionProvider { name: string; extractReceipt(input: ExtractInput): Promise<ExtractResult> }
