/**
 * Shopify order/fulfillment payloads -> one internal shape.
 * Webhooks deliver REST-style JSON; the importer uses GraphQL Admin API 2026-10. Both map here.
 */
import type { OrderAmounts } from '@/modules/profit/shopify';
import { emailHash, phoneHash, phoneLast4 } from '@/core/crypto';

export interface TrackingRef { company: string | null; number: string; url: string | null }
export interface FulfillmentInput {
  externalId: string;
  name: string | null;
  status: string | null;          // Shopify FulfillmentStatus
  displayStatus: string | null;   // shipment_status (REST) / displayStatus (GraphQL)
  tracking: TrackingRef[];
  estimatedDeliveryAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}
export interface OrderInput {
  externalId: string;
  name: string;
  customerId: string | null;
  firstName: string | null;
  email: string | null;
  phone: string | null;
  marketingConsent: boolean | null;
  city: string | null;
  province: string | null;
  country: string | null;
  currency: string | null;
  total: string | null;
  gateways: string[];
  financialStatus: string | null;
  fulfillmentStatus: string | null;
  cancelledAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string | null;
  items: { externalId: string; productId: string | null; variantId: string | null; title: string; variantTitle: string | null; quantity: number; imageUrl: string | null }[];
  fulfillments: FulfillmentInput[];
  /** Money breakdown for Madvert Profit (current quantities). Only the GraphQL import fills it. */
  amounts?: OrderAmounts | null;
}

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const str = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));
const gidTail = (v: unknown): string | null => {
  const s = str(v);
  return s ? s.replace(/^gid:\/\/shopify\/\w+\//, '') : null;
};

export const isCodGateway = (gateways: string[]) => gateways.some((g) => /cash on delivery|\bcod\b/i.test(g));

function restTracking(f: J): TrackingRef[] {
  const numbers: string[] = Array.isArray(f.tracking_numbers) && f.tracking_numbers.length ? f.tracking_numbers : f.tracking_number ? [f.tracking_number] : [];
  const urls: string[] = Array.isArray(f.tracking_urls) ? f.tracking_urls : f.tracking_url ? [f.tracking_url] : [];
  return numbers.filter(Boolean).map((n, i) => ({ company: str(f.tracking_company), number: String(n).trim(), url: str(urls[i]) }));
}

export function fulfillmentFromRest(f: J): FulfillmentInput {
  return {
    externalId: String(f.id),
    name: str(f.name),
    status: str(f.status)?.toUpperCase() ?? null,
    displayStatus: str(f.shipment_status)?.toUpperCase() ?? null,
    tracking: restTracking(f),
    estimatedDeliveryAt: str(f.estimated_delivery_at),
    createdAt: str(f.created_at),
    updatedAt: str(f.updated_at),
  };
}

export function orderFromRest(o: J): OrderInput {
  const ship = o.shipping_address ?? {};
  const cust = o.customer ?? {};
  return {
    externalId: String(o.id),
    name: String(o.name ?? `#${o.order_number ?? o.id}`),
    customerId: str(cust.id),
    firstName: str(ship.first_name) ?? str(cust.first_name),
    email: str(o.contact_email) ?? str(o.email) ?? str(cust.email),
    phone: str(o.phone) ?? str(ship.phone) ?? str(cust.phone),
    marketingConsent: cust.email_marketing_consent ? cust.email_marketing_consent.state === 'subscribed' : null,
    city: str(ship.city),
    province: str(ship.province),
    country: str(ship.country_code) ?? str(ship.country),
    currency: str(o.currency),
    total: str(o.current_total_price) ?? str(o.total_price),
    gateways: Array.isArray(o.payment_gateway_names) ? o.payment_gateway_names.map(String) : [],
    financialStatus: str(o.financial_status),
    fulfillmentStatus: str(o.fulfillment_status),
    cancelledAt: str(o.cancelled_at),
    closedAt: str(o.closed_at),
    createdAt: String(o.created_at ?? new Date().toISOString()),
    updatedAt: str(o.updated_at),
    items: (o.line_items ?? []).map((li: J) => ({
      externalId: String(li.id), productId: str(li.product_id), variantId: str(li.variant_id), title: String(li.title ?? li.name ?? 'Item'),
      variantTitle: str(li.variant_title), quantity: Number(li.quantity ?? 1), imageUrl: null,
    })),
    fulfillments: (o.fulfillments ?? []).map(fulfillmentFromRest),
  };
}

const money = (v: J | null | undefined): string | null => str(v?.shopMoney?.amount);

function amountsFromGraphql(o: J): OrderAmounts | null {
  const total = money(o.currentTotalPriceSet), shipping = money(o.currentShippingPriceSet);
  if (total === null || shipping === null) return null;
  return {
    total, shipping, tax: money(o.currentTotalTaxSet) ?? '0', taxesIncluded: Boolean(o.taxesIncluded),
    lines: (o.lineItems?.nodes ?? []).map((l: J) => ({
      title: String(l.title), sku: str(l.sku), variantId: gidTail(l.variant?.id), quantity: Number(l.currentQuantity ?? l.quantity ?? 0),
      unitPrice: money(l.originalUnitPriceSet) ?? '0', discountedUnitPrice: money(l.discountedUnitPriceAfterAllDiscountsSet) ?? money(l.originalUnitPriceSet) ?? '0',
    })),
  };
}

export function orderFromGraphql(o: J): OrderInput {
  const ship = o.shippingAddress ?? {};
  return {
    externalId: gidTail(o.id)!,
    name: String(o.name),
    customerId: gidTail(o.customer?.id),
    firstName: str(ship.firstName) ?? str(o.customer?.firstName),
    email: str(o.email),
    phone: str(o.phone) ?? str(ship.phone),
    marketingConsent: null,
    city: str(ship.city),
    province: str(ship.province),
    country: str(ship.countryCodeV2) ?? str(ship.country),
    currency: str(o.currencyCode),
    total: str(o.currentTotalPriceSet?.shopMoney?.amount) ?? str(o.totalPriceSet?.shopMoney?.amount),
    gateways: (o.paymentGatewayNames ?? []).map(String),
    financialStatus: str(o.displayFinancialStatus)?.toLowerCase() ?? null,
    fulfillmentStatus: str(o.displayFulfillmentStatus)?.toLowerCase() ?? null,
    cancelledAt: str(o.cancelledAt),
    closedAt: str(o.closedAt),
    createdAt: String(o.createdAt),
    updatedAt: str(o.updatedAt),
    items: (o.lineItems?.nodes ?? []).map((li: J) => ({
      externalId: gidTail(li.id)!, productId: gidTail(li.product?.id), variantId: gidTail(li.variant?.id), title: String(li.title),
      variantTitle: str(li.variantTitle), quantity: Number(li.quantity ?? 1), imageUrl: str(li.image?.url),
    })),
    fulfillments: (o.fulfillments ?? []).map((f: J) => ({
      externalId: gidTail(f.id)!,
      name: str(f.name),
      status: str(f.status),
      displayStatus: str(f.displayStatus),
      tracking: (f.trackingInfo ?? []).filter((t: J) => t.number).map((t: J) => ({ company: str(t.company), number: String(t.number).trim(), url: str(t.url) })),
      estimatedDeliveryAt: str(f.estimatedDeliveryAt),
      createdAt: str(f.createdAt),
      updatedAt: str(f.updatedAt),
    })),
    amounts: amountsFromGraphql(o),
  };
}

export function verificationFields(o: OrderInput) {
  return {
    email_hash: o.email ? emailHash(o.email) : null,
    phone_hash: o.phone ? phoneHash(o.phone) : null,
    phone_last4: o.phone ? phoneLast4(o.phone) : null,
  };
}

/**
 * Order fields the app may read. Order.customer needs read_customers; LineItem.product/variant need read_products.
 * Asking for a field without its scope makes Shopify reject the whole query, so those are left out when not granted.
 */
export const orderFieldsGql = (scopes: string[]) => {
  const can = (r: string) => scopes.includes(`read_${r}`) || scopes.includes(`write_${r}`);
  return `
  id name createdAt updatedAt cancelledAt closedAt email phone
  displayFinancialStatus displayFulfillmentStatus currencyCode paymentGatewayNames
  currentTotalPriceSet { shopMoney { amount } } currentShippingPriceSet { shopMoney { amount } } currentTotalTaxSet { shopMoney { amount } } taxesIncluded
  ${can('customers') ? 'customer { id firstName }' : ''}
  shippingAddress { firstName city province countryCodeV2 phone }
  lineItems(first: 50) { nodes { id title variantTitle quantity currentQuantity sku originalUnitPriceSet { shopMoney { amount } } discountedUnitPriceAfterAllDiscountsSet { shopMoney { amount } } ${can('products') ? 'product { id } variant { id }' : ''} image { url } } }
  fulfillments(first: 20) { id name status displayStatus createdAt updatedAt estimatedDeliveryAt trackingInfo(first: 10) { company number url } }
`;
};
