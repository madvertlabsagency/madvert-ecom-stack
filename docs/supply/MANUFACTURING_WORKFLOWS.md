# Manufacturing workflows

## BOMs
`kind = manufacture` (raw + packaging → finished product, with yield %) or `kind = kit` (bundle of finished products).
One active BOM per item. Each component: quantity per `output_qty`, unit, scrap/yield applied through the BOM yield.
BOMs carry a `spec_status` (unverified / sample / validated).

## Production order
```
draft → approved → materials_reserved → in_progress → quality_control → released
                                                    └→ cancelled (reserved materials returned)
```
- **Approve** requires a validated specification. In a demo brand a `sample` spec is accepted and labelled as such.
- **Reserve materials** is all-or-nothing: either every component is reserved (FEFO lots) or nothing is, with a message
  naming the short components.
- **Capacity** shows how many units the available materials allow and the limiting component.
- **Complete**: enter good units, rejected units, labour, processing and overhead costs. Materials are consumed FEFO,
  leftovers return to available, the output lot gets cost = (materials + labour + processing + overhead) ÷ good units,
  lot genealogy is recorded (`lot_links`), output goes to `quality_hold` with an inspection, and a `production_cost`
  finance request is created.
- **Release**: only a person with the quality capability, through the QC decision. Approved output moves to available
  and the order becomes `released`. **No automation or AI can release a batch.**

## Not built yet
Work centres and scheduling, MRP across multiple levels of sub-assemblies (BOMs are one level), co-products.
