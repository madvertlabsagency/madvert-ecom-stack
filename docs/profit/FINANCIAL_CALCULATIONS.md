# Financial calculations

Every number is computed from posted journal lines for the brand and period (dates in the brand's time zone,
Asia/Karachi). Amounts are integer minor units; percentages are basis points (1 bp = 0.01%), rounded half away from zero.

## Profit and loss

| Line | Formula |
| --- | --- |
| Gross sales | Credits to Sales + Shipping income |
| Deductions | Discounts + Sales returns |
| **Net sales** | Gross sales − Deductions |
| Cost of goods sold | Product cost of units sold, net of cost reversed by returns |
| **Gross profit** | Net sales − COGS. Gross margin = Gross profit ÷ Net sales |
| Variable costs | Advertising + Logistics (courier, RTO) + Packaging + Payment fees + Write-offs |
| **Contribution profit** | Gross profit − Variable costs |
| Operating expenses | Salaries, operating costs, bank and financial charges, currency gain or loss, tax expense |
| Other income | Other income |
| **Net profit** | Contribution profit − Operating expenses + Other income − Income tax |

## Dashboard

- **Money In:** money received into bank, cash and wallets in the period (operating + investing + financing inflows of the cash flow), excluding transfers between your own accounts.
- **Money Out:** money paid out the same way, excluding transfers.
- **Money Available:** balance of all bank, cash and wallet accounts at the end of the period.
- **Money We Owe:** unpaid supplier bills (accounts payable). **Money Owed to Us:** unpaid sales (receivables).
- **Today's Profit:** the P&L above for today only; provisional if any of today's sales lack a cost.
- **Books balance:** total debits equal total credits across the ledger (trial balance).

## Balance sheet

Assets = Liabilities + Equity, where equity includes profit to date (all income − all expenses since the start).
The page shows the difference if it ever fails; the database makes that impossible for posted entries.

## Cash flow (direct method)

Each movement in a money account is classified by the other side of its entry: sales receipts, supplier payments
and expenses are operating; equipment is investing; capital, withdrawals and loans are financing. Opening money +
net flow = closing money, and the report checks it.

## Worked example (the first demonstration; asserted in `tests/db/profit.test.ts`)

| Date | Event | Amount (Rs) |
| --- | --- | --- |
| 30 Nov | Opening balances: bank 500,000; cash 20,000 | |
| 1 Dec | Owner adds capital to bank | 1,000,000 |
| 1 Dec | Hunza Minerals raw materials bill, unpaid, due 15 Dec | 300,000 |
| 2 Dec | Pay Hunza Minerals from bank | 120,000 |
| 1 Dec | Shilajit 30 g product cost: raw 1,200 + packaging 150 + lab 50 | 1,400 / unit |
| 3 Dec | Sale #1042 (WhatsApp, Ayesha): 10 × 3,000, discount 1,000, shipping 2,000, unpaid | 31,000 |
| 3 Dec | Walk-in sale: 2 × 3,000, paid cash | 6,000 |
| 4–5 Dec | Meta ads bill, then paid from bank | 15,000 |
| 5 Dec | Courier charges, paid from bank | 3,500 |
| 6 Dec | RTO on #1042: 2 units refunded at 2,900 each (1 resalable, 1 damaged), reduces what Ayesha owes | 5,800 |
| 6 Dec | RTO charges, paid from bank | 250 |
| 7 Dec | Ayesha pays the rest into bank | 25,200 |
| 7 Dec | One jar cracked in storage (stock loss) | |

Results for December:

- Gross sales 38,000 (30,000 + 6,000 + 2,000 shipping); deductions 6,800 (discount 1,000 + returns 5,800); **net sales 31,200**.
- COGS: 12 sold × 1,400 = 16,800, less 2 returned × 1,400 = **14,000**. **Gross profit 17,200**, margin 55.13%.
- Variable costs 21,550: ads 15,000 + logistics 3,750 (3,500 + 250) + write-offs 2,800 (damaged return 1,400 + stock loss 1,400).
- **Net profit −4,350.** (The month is unprofitable because ad spend is high against sales.)
- Bank 1,386,450 = 500,000 + 1,000,000 − 120,000 − 15,000 − 3,500 − 250 + 25,200. Cash 26,000.
- Inventory 283,200 = 300,000 − 16,800 + 1,400 (resalable return) − 1,400 (stock loss).
- Assets 1,695,650 = Liabilities 180,000 (Hunza still owed, next due 15 Dec) + Equity 1,515,650 (520,000 opening + 1,000,000 capital − 4,350).
- Cash flow: opening money 520,000 → closing 1,412,450.
