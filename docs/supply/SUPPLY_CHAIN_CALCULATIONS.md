# Supply chain calculations

All in `src/modules/supply/planning.ts`, `bom.ts`, `insight.ts`; tested in `tests/unit/supply-math.test.ts`.

## Demand forecast
Weighted moving average of daily demand: 50 % × last 7 days + 30 % × last 28 + 20 % × last 90. Windows without enough
history are dropped and the weights renormalised. **Stockout days are excluded** (zero sales while out of stock is not
zero demand). Conservative/optimistic = base × (1 ∓ spread), spread = max(15 %, σ / mean / √7).
Data sufficiency: none (0 days) · low (< 28) · fair (< 90) · good. A manual override (with reason) replaces the base.
Dependent demand: sales of a bundle (kit BOM) become demand for its components; demand for a manufactured product
becomes demand for its raw and packaging materials through the active manufacture BOM (per-unit quantity incl. yield).
Approved and in-progress production orders count as arrivals of the finished product on their planned end date.

## Safety stock and reorder point
- Days method: safety = safety days × daily demand.
- Statistical (service level set and ≥ 56 days history): safety = z(service level) × σ_daily × √lead days.
- Reorder point = daily demand × lead days + safety (or a manual override).
- Target stock = daily demand × (lead days + target cover days) + safety.
Lead days = policy override, else the preferred supplier's lead time for the item, else 14 days (finished goods) or
21 days (materials). Stock in quality hold is assumed usable 2 days after the projection starts.

## Inventory position and order quantity
Position = available + quality hold + own in-transit + supplier in-transit + on order (not dispatched) + in production − backorders.
Recommended qty = 0 if position > reorder point; else target − position, raised to MOQ, rounded up to pack size,
capped by max qty.

## Projection
Day by day: stock − daily demand, plus each arrival on its expected date (plus inspection days). Gives the first
stockout date, units short before the next arrival (`lostUnitsBeforeNextArrival`) and the latest order date.

## BOM
Raw per finished unit = qty per output ÷ output qty ÷ (yield ÷ 100). Example (demo): 30 g jar at 75 % yield needs 40 g raw.
Capacity = min over components of floor(available ÷ per-unit); the minimum is the **limiting component**.

## Landed cost
Inbound transport on a dispatch is allocated across its lines by dispatched value. Lot unit cost = (PO price × qty +
allocated transport) ÷ qty. Production batch cost per good unit = (consumed material cost + labour + processing +
overhead) ÷ good units.

## Other
ABC by annual consumption value (A 80 %, B 15 %, C 5 %). EOQ = √(2DS/H), advisory only. Both are implemented and unit-tested but not yet shown in the UI.
What-if simulator: demand multiplier, supplier delay days, yield factor; re-runs the plan without saving anything.
