# Product validation

## Stages and gates (`moveStage`, `stageGaps`)

Idea → Initial research → Demand validation → Competitor analysis → Unit economics → Supplier validation → Samples →
Customer testing → Compliance review → Approved (or Rejected at any point, with a reason).

Moving forward is one stage at a time and checks the gate of the stage being left:

| Leaving | Needs |
|---|---|
| Idea | Customer problem described |
| Initial research | Category set |
| Demand validation | Demand evidence |
| Competitor analysis | Competition evidence |
| Unit economics | Saved base feasibility scenario |
| Supplier validation | At least one non-rejected supplier candidate |
| Customer testing | Customer evidence |
| Compliance review | Signed compliance note by a person with `compliance`; no evidence pending review; verdict not "insufficient evidence" |

Approve/reject need `approve` and a person. Going back is always allowed; a rejected item reopens only as an idea. Every
move is in `research.stage_events` and the audit log.

## Validation questions

Fifteen questions (problem, demand, trend, alternatives, complaints, differentiation, sourcing, landed cost, price,
profitability, repeat, compliance, inventory, launch budget, demand test), each answered yes / partial / no / unknown with
its source. "Unknown" is a valid answer.

## Financial feasibility (`feasibility.ts`)

Per placed order. Landed = raw material + manufacturing + packaging + inbound. Gross = price − discount; net = gross ÷
(1 + tax); revenue = net × delivered share (1 − RTO); fees = payment fee on delivered gross; product cost = landed ×
delivered share + landed × damage rate; logistics = courier + RTO × return cost; contribution = revenue − fees − product
cost − logistics − CPA. Break-even CPA = contribution + CPA; break-even orders = one-off launch costs ÷ contribution;
inventory = MOQ × landed; working capital = inventory + one-off costs + planned orders × cash-cycle months × (CPA +
courier). Warnings flag zero landed cost, no CPA, 0% RTO, loss per order and MOQ above six months of sales.

Scenarios: conservative (price −10%, CPA +30%, RTO +5 pts, unit costs +10%, volume −30%) and optimistic (CPA −20%, RTO
−3 pts, unit costs −5%, volume +30%). Hand-checked figures in the unit tests. Prefills come from Profit product costs and
Growth unit-economics settings and are labelled. These are estimates, never actual results.

## Validation report

`/research/opportunities/<id>/report` and `/research/export?report=validation&id=<id>&format=pdf|xlsx|csv`: score and
explanation, answers, scenarios (money hidden without `finance`), evidence with sources and dates, suppliers, markets.
