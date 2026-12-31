# Accounting policies

Plain words first, accounting terms in brackets. These are management books for running the business; a qualified
accountant should review them before they are used for tax filings.

## Basis

- **Accrual basis.** A sale counts as revenue on the sale date, whether or not it is paid. An expense counts on the
  bill date, whether or not it is paid. Unpaid amounts sit in Money Owed to Us (receivables) and Money We Owe (payables).
- **One currency per brand for the books** (PKR for Earthly Elementals). Foreign bills are converted at the rate the
  user enters; the original currency and amount are kept on every line.
- **Financial year** starts in July by default (Pakistan), configurable per brand.

## What goes where

| Founder action | Recorded as |
| --- | --- |
| Record Sale | Revenue (gross price) and shipping income; discounts as a deduction from sales (contra revenue); sales tax collected as a liability; product cost moved from stock to cost of goods sold at the cost in force on the sale date |
| Add Expense: stock (raw materials, packaging stock, finished goods) | Inventory, not an expense. It becomes an expense only when the product is sold (cost of goods sold) or written off |
| Add Expense: equipment | Fixed asset, not an expense |
| Add Expense: everything else | Expense in its category (advertising, logistics, packaging, salaries, operating, financial charges, tax) |
| Pay Supplier | Reduces Money We Owe. It is not a second expense |
| Receive Payment | Reduces Money Owed to Us. It is not new revenue |
| Add Capital / Owner Withdrawal | Owner's equity, never revenue or expense |
| Transfer Money | Between bank, cash and wallets. No profit effect |
| Return / RTO | Refund is a deduction from sales; the product cost is reversed. A resalable item goes back to stock; a damaged or lost item is written off as a loss |
| Stock loss | Written off at the current product cost |
| Material write-off from Madvert Supply (raw or packaging wasted, failed QC, expired) | Loss (write-offs), reducing stock at the value Supply recorded |
| Production cost moved to stock (Madvert Supply) | A direct production cost first recorded as an expense (e.g. production labour) is reclassified into stock, so it reaches profit through cost of goods sold when the product sells |
| Overpaying a supplier | Kept as an advance with that supplier (an asset), applied to their next bill |

## Product cost

Product costs are **effective-dated**: a new cost applies from its date forward and never changes past sales. Each
sale line stores the cost used (a snapshot), so reports never silently re-price history. If a product has no cost on
the sale date, the sale is marked **cost missing** and every affected report says **provisional**; the cost is never
assumed to be zero.

**Typical costs** (Accounts & periods) are rates the owner states, such as courier per parcel. They feed only the labelled
estimate on the dashboard and are never posted; once the real cost is recorded in a period its estimate is dropped.

## Taxes

Sales tax collected is a liability (Output tax). Tax on a supplier bill is either recoverable (Input tax asset) or
part of the cost, as the user chooses on the bill. Withholding tax and income tax rules for Pakistan are not
automated; record them as tax expense or liability and confirm treatment with your tax adviser.

## Foreign currency

A foreign bill is booked at the user's rate. When it is paid, the payment is converted at the payment's rate; if the
user marks the bill as settled in full, the difference between the two goes to Currency gain or loss.

## Corrections and closing

Nothing is deleted. A mistaken record is **voided**, which posts an exact reverse entry (dated the original date, or
today if that period is closed) and keeps both for audit. Records that depend on it (payments allocated to it,
returns against it) must be voided first. **Closing the books** through a date blocks any posting on or before it;
reopening needs a reason and is audited.

## Statuses on reports

- **Provisional:** some sales have no product cost, or records are waiting for approval.
- **Unreconciled:** bank and courier settlements have not been matched yet (true until bank import and Track settlement
  sync exist). All current figures are unreconciled management figures.
