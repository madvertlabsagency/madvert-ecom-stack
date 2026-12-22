import { asUser } from '@/core/db';
import { formatMinor } from '@/modules/profit/money';
import { requireFinance } from '@/modules/profit/context';
import { resolvePeriod } from '@/modules/profit/periods';
import { productCostHistory, products } from '@/modules/profit/queries';
import { productProfitability } from '@/modules/profit/reports';
import { COST_COMPONENTS } from '@/modules/profit/service';
import { Badge, Button, Empty, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Money, Pct, PeriodPicker, Section } from '@/components/profit/ui';
import { saveProductAction, setProductCostAction } from '../actions';

export const metadata = { title: 'Product Profitability' };
const LABEL: Record<string, string> = { raw_material: 'Raw material', manufacturing_labor: 'Manufacturing labor', processing: 'Processing', packaging: 'Packaging', labels: 'Labels',
  lab_testing: 'Lab testing', inbound_transport: 'Inbound transport', import_duties: 'Import duties', nonrecoverable_tax: 'Non-recoverable tax', waste_allowance: 'Waste allowance', other: 'Other' };

export default async function Products({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const period = resolvePeriod(sp, staff.brand.timezone, staff.settings.fiscal_year_start_month);
  const [prods, history, profit] = await asUser(staff.userId, async (tx) => [
    await products(tx, staff.brand.id, staff.today), await productCostHistory(tx, staff.brand.id), await productProfitability(tx, staff.brand.id, period.from, period.to),
  ] as const);
  return (
    <>
      <PageHeader title="Products, costs and profitability" description="Unit cost is set from a date. Sales use the cost in force on their date, so changing a cost never rewrites past profit. A product without a cost shows as missing, never as zero." />
      <Flash sp={sp} />
      <Section title="Profit by product" description="Revenue after discounts and refunds; product cost from the cost snapshot on each sale; damaged returns shown as a loss." action={<PeriodPicker period={period} action="/profit/products" />}>
        {profit.length === 0 ? <Empty title="No product sales in this period" /> : (
          <Table><thead><tr><Th>Product</Th><Th className="text-right">Sold</Th><Th className="text-right">Returned</Th><Th className="text-right">Revenue</Th><Th className="text-right">Product cost</Th><Th className="text-right">Return losses</Th><Th className="text-right">Gross profit</Th><Th className="text-right">Margin</Th></tr></thead>
            <tbody>{profit.map((p) => (
              <tr key={p.id}><Td>{p.name} <span className="text-xs text-muted">{p.sku}</span>{p.costMissing && <Badge tone="warn" className="ml-2">Cost missing: provisional</Badge>}</Td>
                <Td className="text-right">{p.qtySold}</Td><Td className="text-right">{p.qtyReturned}</Td><Td className="text-right"><Money v={p.revenue} cur={cur} /></Td><Td className="text-right"><Money v={p.cost} cur={cur} /></Td>
                <Td className="text-right"><Money v={p.returnLoss} cur={cur} /></Td><Td className="text-right font-bold"><Money v={p.grossProfit} cur={cur} /></Td><Td className="text-right"><Pct bp={p.marginBp} /></Td></tr>
            ))}</tbody></Table>
        )}
      </Section>
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Add or update a product">
          <form action={saveProductAction} className="grid gap-3 p-5 sm:grid-cols-2">
            <Label>SKU<Input name="sku" required placeholder="EE-SHJ-30" /></Label>
            <Label>Name<Input name="name" required placeholder="Pure Himalayan Shilajit Resin 30 g" /></Label>
            <Label>Kind<Select name="kind"><option value="physical">Physical</option><option value="digital">Digital</option><option value="custom">Customized / made to order</option></Select></Label>
            <Label>Usual selling price<Input name="price" inputMode="decimal" /></Label>
            <Button className="sm:w-fit">Save product</Button>
          </form>
        </Section>
        <Section title="Set product cost" description="Cost of one unit, built from its parts. Applies from the date you choose.">
          {prods.length === 0 ? <Empty title="Add a product first" /> : (
            <form action={setProductCostAction} className="grid gap-3 p-5 sm:grid-cols-3">
              <Label>Product<Select name="productId">{prods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Label>
              <Label>Applies from<Input type="date" name="effectiveFrom" defaultValue={staff.today} required /></Label>
              <span />
              {COST_COMPONENTS.map((c) => <Label key={c}>{LABEL[c]} per unit<Input name={c} inputMode="decimal" placeholder="0" /></Label>)}
              <Label className="sm:col-span-2">Notes<Input name="notes" placeholder="e.g. batch B-12, yield 96%" /></Label>
              <Button className="self-end sm:w-fit">Save cost</Button>
            </form>
          )}
        </Section>
      </div>
      <Section title="Current unit costs">
        {prods.length === 0 ? <Empty title="No products yet" /> : (
          <Table><thead><tr><Th>Product</Th><Th>SKU</Th><Th>Kind</Th><Th className="text-right">Price</Th><Th className="text-right">Unit cost today</Th><Th>Since</Th><Th>Breakdown</Th><Th>History</Th></tr></thead>
            <tbody>{prods.map((p) => (
              <tr key={p.id}><Td>{p.name}</Td><Td>{p.sku}</Td><Td>{p.kind}</Td><Td className="text-right"><Money v={p.price} cur={cur} /></Td>
                <Td className="text-right">{p.unitCost === null ? <Badge tone="warn">Missing</Badge> : <Money v={p.unitCost} cur={cur} />}</Td><Td>{p.costFrom ?? '–'}</Td>
                <Td className="text-xs text-muted">{Object.entries(p.components).map(([k, v]) => `${LABEL[k] ?? k} ${formatMinor(v, cur)}`).join(', ')}</Td>
                <Td className="text-xs text-muted">{history.filter((h) => h.productId === p.id).map((h) => `${h.from}: ${formatMinor(h.unitCost, cur)}`).join(' · ')}</Td></tr>
            ))}</tbody></Table>
        )}
      </Section>
    </>
  );
}
