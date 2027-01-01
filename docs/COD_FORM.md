# Cash on Delivery order form

The store's own one-page order form. **Buy now** and the cart's checkout button open it over the page; the customer
confirms and the order is created in Shopify without visiting the checkout. ERP, WhatsApp, courier and Klaviyo see a
normal unpaid COD order (tag `COD form`, gateway `Cash on Delivery (COD)`).

| Part | Where |
|---|---|
| Form | Theme: `snippets/cod-form.liquid`, `assets/cod-form.css`, `assets/cod-form.js`, setting group "COD order form" |
| Form source | `storefront/cod-form/` in this repository (copied into the theme's `assets/` and `snippets/`, with the `cod-pack-*.webp` pictures; `layout/theme.liquid` renders the snippet when the setting is on) |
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
- First and last name, Pakistani mobile, email, address and city are required and validated. Links, honeypot hits and forms sent within
  2.5 seconds are refused.
- Refused: the same phone and total within 15 minutes, over 3 orders a day per phone, 12 a day per network, 40 form
  orders in 10 minutes store-wide. The network is stored on the order only as a keyed hash (`cod_net`).
- Discount codes: only active "x% off" or "Rs x off" codes for everyone, on all or on named products; type and value are read
  from Shopify. Each code's own products decide where it works (SHILAJIT10: not the bundle); `NO_CODE` can bar a variant
  from all codes. Usage limits are counted per code, because the emails' personal codes share one discount. Once-per-customer is checked by email **and** phone against the
  orders that used the code; cancelled orders give it back. The phone check covers the latest 250 orders with the code.
- Multi-pack offers are set in `OFFERS` (cod.ts): 2 pieces 10% off, 3 or more 15% off, for Resin and Gummies. The form gets
  them from `cod/start`. Prices are whole rupees. `CODE_ON_OFFERS` says whether a
  code also comes off multi-pack pieces (now: yes, after the offer). One code per order: of the codes the customer has (email link
  `?discount=`, offer box, typed), the form uses the one that takes the most off the chosen packs. The order carries an `offer` attribute.
  Shopify's own checkout does not know these offers, so a customer sent there pays the normal price.
- The app can read only the last 60 days of orders, so a code used longer ago than that is not seen.
- Delivery is free (`SHIPPING_MINOR`). Change it here and in the form if the store's rate changes.
- No personal data in logs or URLs. Attribution is kept as `utm_*` order attributes; values with `@` are dropped.

## Meta Purchase
Shopify's pixel reports only Shopify's checkout, so the form sends `InitiateCheckout` once per visit and `Purchase` once
per order with event id `cod_<order id>`, value in PKR as charged. It respects the store's customer-privacy setting.
Check in Events Manager that no second Purchase arrives for a form order before going live.

## Google Analytics
A finished order publishes `ee_cod_purchase` (order number, total, code, items; no personal data) with `Shopify.analytics`; the
store's Google Analytics custom pixel listens for it.

## Klaviyo reminder for unfinished forms
Off until the theme setting "Klaviyo list ID" is filled. Then the form sends **Started COD Order** at most once per visit, when
the customer closes the form, leaves the page, or stays a minute without ordering. It is sent only if Klaviyo already knows
the visitor, or if the customer ticked the reminder box (unticked by default) and typed a valid email. Without the tick,
nothing typed in the form goes to Klaviyo. A finished order sends **Completed COD Order** for known visitors, because
Shopify's "Placed Order" goes to the order's email, which can be another profile; reminder flows must stop on both. A tick is stored as email consent with source "COD order form".
Uses Klaviyo's public site ID only. Event properties: `$value`, `Items`, `checkout_url`, `line_items` (also under `$extra`,
as in Shopify's event). `checkout_url` reopens the form with the same things (`?cod=<variant>:<quantity>,…`), on any device.
In Klaviyo: a flow on this event with the same filters as the cart flow; the welcome, browse and site flows must also leave
out people with this event, as they do for "Checkout Started". The first event creates the metric.

## Known limits
- People who leave the form do not create a Shopify checkout, so flows on Shopify's "Checkout Started" do not reach them; use
  "Started COD Order" (above).
- "Pay online" (theme setting, off) sends the customer to Shopify's checkout. Turn it on when online payment is live.
- Shopify reads used here are not transactional: two orders with one code at the same second could both pass.
