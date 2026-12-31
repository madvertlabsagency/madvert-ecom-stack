# Cash on Delivery order form

The store's own one-page order form. **Buy now** and the cart's checkout button open it over the page; the customer
confirms and the order is created in Shopify without visiting the checkout. ERP, WhatsApp, courier and Klaviyo see a
normal unpaid COD order (tag `COD form`, gateway `Cash on Delivery (COD)`).

| Part | Where |
|---|---|
| Form | Theme: `snippets/cod-form.liquid`, `assets/cod-form.css`, `assets/cod-form.js`, setting group "COD order form" |
| Server | `src/modules/track/lean/cod.ts`, through the App Proxy: `/apps/track/cod/{start,code,order}` |
| Tests | `tests/unit/cod.test.ts` |

## Before it can take orders
1. "Madvert Track" app scopes: add `write_orders`, `read_products`, `read_discounts`, then release and approve in the store.
   Protected customer data access (name, email, phone, address) must be on for the app.
2. Deploy this server. 3. Place a real order from an unpublished theme and check it in Shopify, ERP, WhatsApp and Meta.
4. Only then publish a theme with "Use the COD order form" on.

## Turning it off
- Theme setting "Use the COD order form" off: every button goes to Shopify's checkout again, at once.
- `MT_COD_FORM_OFF=1` on the server: no orders are accepted; the form offers Shopify's checkout.
- If the script does not load, or the cart holds something the form can't sell, the buttons use Shopify's checkout.

## Rules the server applies
- Browser prices are never used. Price, stock and discount come from Shopify; the total the customer saw must match.
- A signed ticket (6 hours) makes one form fill create at most one order, also after a retry on a dropped connection.
- Order creation is never blindly repeated after a 5xx; the server looks for the order first.
- Name, Pakistani mobile, email, address and city are required and validated. Links, honeypot hits and forms sent within
  2.5 seconds are refused.
- Refused: the same phone and total within 15 minutes, over 3 orders a day per phone, 12 a day per network, 40 form
  orders in 10 minutes store-wide. The network is stored on the order only as a keyed hash (`cod_net`).
- Discount codes: only active "x% off everything" codes. Once-per-customer is checked by email **and** phone against the
  orders that used the code; cancelled orders give it back. The phone check covers the latest 250 orders with the code.
- Delivery is free (`SHIPPING_MINOR`). Change it here and in the form if the store's rate changes.
- No personal data in logs or URLs. Attribution is kept as `utm_*` order attributes; values with `@` are dropped.

## Meta Purchase
Shopify's pixel reports only Shopify's checkout, so the form sends `InitiateCheckout` once per visit and `Purchase` once
per order with event id `cod_<order id>`, value in PKR as charged. It respects the store's customer-privacy setting.
Check in Events Manager that no second Purchase arrives for a form order before going live.

## Known limits
- People who leave the form do not create a Shopify checkout, so abandoned-checkout reminders do not reach them.
- "Pay online" (theme setting, off) sends the customer to Shopify's checkout. Turn it on when online payment is live.
- Shopify reads used here are not transactional: two orders with one code at the same second could both pass.
