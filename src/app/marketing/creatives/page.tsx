import { requireGrowth } from '@/modules/growth/context';
import { read, periodFrom } from '@/modules/growth/page-data';
import { creativePerformance } from '@/modules/growth/engine';
import { FORMATS, STAGES } from '@/modules/growth/operations';
import { Button, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Money, MoneyNotice, Pct, Section, Status } from '@/components/growth/ui';
import { createCreativeAction } from '../actions';

export const metadata = { title: 'Creative library' };
const nice = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export default async function Creatives({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const period = periodFrom({ p: sp.p ?? '30' }, staff.today);
  const perf = await read(staff, (tx) => creativePerformance(tx, staff.brand.id, period));
  const q = (sp.q ?? '').toLowerCase();
  const rows = perf.filter((p) => (!q || `${p.creative.code} ${p.creative.name} ${p.creative.hook ?? ''} ${p.creative.angle ?? ''} ${p.creative.tags.join(' ')} ${p.creative.creator ?? ''}`.toLowerCase().includes(q))
    && (!sp.format || p.creative.format === sp.format) && (!sp.status || p.creative.approval_status === sp.status) && (!sp.product || p.creative.product_sku === sp.product));
  const products = [...new Set(perf.map((p) => p.creative.product_sku).filter(Boolean))] as string[];
  return (
    <>
      <PageHeader title="Creative library" description="Every creative with its hook, angle, format, compliance status and results (last 30 days). Rejected creatives stay for learning." />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <form className="mb-4 flex flex-wrap gap-2">
        <Input name="q" defaultValue={sp.q ?? ''} placeholder="Search code, name, hook, angle, tag, creator" className="max-w-xs" />
        <Select name="format" defaultValue={sp.format ?? ''} className="w-40"><option value="">All formats</option>{FORMATS.map((f) => <option key={f} value={f}>{nice(f)}</option>)}</Select>
        <Select name="product" defaultValue={sp.product ?? ''} className="w-40"><option value="">All products</option>{products.map((p) => <option key={p}>{p}</option>)}</Select>
        <Select name="status" defaultValue={sp.status ?? ''} className="w-40"><option value="">Any approval</option>{['draft', 'in_review', 'approved', 'rejected'].map((s) => <option key={s} value={s}>{nice(s)}</option>)}</Select>
        <Button variant="outline">Filter</Button>
      </form>
      <Section title={`${rows.length} creatives`}>
        <Table><thead><tr><Th>Creative</Th><Th>Format</Th><Th>Hook / angle</Th><Th>Compliance</Th><Th className="text-right">Spend</Th><Th className="text-right">CTR</Th><Th className="text-right">Hook rate</Th><Th className="text-right">Orders</Th><Th className="text-right">CPA</Th><Th className="text-right">Contribution after ads</Th></tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.creative.id}><Td><a className="font-semibold text-electric" href={`/marketing/creatives/${p.creative.id}`}>{p.creative.code}</a> {p.creative.name}<div className="text-[11px] text-muted">{p.creative.product_sku ?? ''} · {p.creative.creator ?? 'no creator'} · {p.creative.language}</div></Td>
              <Td className="text-xs">{nice(p.creative.format)}{p.creative.duration_s ? ` · ${p.creative.duration_s}s` : ''}</Td><Td className="max-w-64 text-xs">{p.creative.hook && <>“{p.creative.hook}”</>}<div className="text-muted">{p.creative.angle}</div></Td>
              <Td><Status s={p.creative.approval_status} /></Td><Td className="text-right"><Money v={p.ad.spend || null} cur={cur} hide={hide} /></Td><Td className="text-right"><Pct v={p.ratios.ctr} d={2} /></Td><Td className="text-right"><Pct v={p.ratios.hookRate} d={0} /></Td>
              <Td className="text-right">{p.orders || '—'}</Td><Td className="text-right"><Money v={p.orders ? Math.round(p.ad.spend / p.orders) : null} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={p.ad.spend ? p.contributionAfterAds : null} cur={cur} hide={hide} signed /></Td></tr>
          ))}</tbody></Table>
      </Section>
      <Section title="Add a creative" id="new" description="Files stay where they are (Drive, Frame.io, the Meta library): paste a link. A new creative starts as a draft and must pass compliance review before it can go live.">
        <form action={createCreativeAction} className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
          <Label className="sm:col-span-2">Name<Input name="name" required /></Label>
          <Label>Format<Select name="format">{FORMATS.map((f) => <option key={f} value={f}>{nice(f)}</option>)}</Select></Label>
          <Label>Product SKU<Input name="productSku" placeholder="FG-SHJ-030" /></Label>
          <Label className="sm:col-span-2">Hook (first words / first frame)<Input name="hook" /></Label>
          <Label>Hook type<Select name="hookType"><option value="">—</option>{['question', 'problem', 'curiosity', 'social_proof', 'demonstration', 'offer', 'story', 'routine', 'authority', 'comparison', 'visual'].map((h) => <option key={h} value={h}>{nice(h)}</option>)}</Select></Label>
          <Label>Angle<Input name="angle" placeholder="Origin and sourcing transparency" /></Label>
          <Label>Awareness stage<Select name="awarenessStage"><option value="">—</option>{STAGES.map((s) => <option key={s} value={s}>{nice(s)}</option>)}</Select></Label>
          <Label>Offer<Input name="offer" /></Label><Label>CTA<Input name="cta" defaultValue="Shop now" /></Label>
          <Label>Language<Select name="language"><option value="en">English</option><option value="ur">Urdu</option><option value="roman_ur">Roman Urdu</option><option value="ar">Arabic</option><option value="other">Other</option></Select></Label>
          <Label>Duration (s)<Input name="durationS" inputMode="numeric" /></Label><Label>Aspect ratio<Input name="aspectRatio" placeholder="9:16" /></Label>
          <Label>Creator / editor<Input name="creator" /></Label><Label>Production cost ({cur})<Input name="productionCost" inputMode="decimal" /></Label>
          <Label>Usage rights<Input name="usageRights" placeholder="Paid use until 2027-06" /></Label><Label>Published on<Input name="publishedOn" type="date" /></Label>
          <Label className="sm:col-span-2">Asset link (https)<Input name="assetUrl" type="url" /></Label><Label className="sm:col-span-2">Thumbnail link (https)<Input name="thumbnailUrl" type="url" /></Label>
          <Label>Target audience<Input name="targetAudience" /></Label><Label>Tags (comma separated)<Input name="tags" /></Label><Label>Collection<Input name="collection" /></Label>
          <div className="flex items-end"><Button disabled={!staff.caps.operate}>Add creative</Button></div>
        </form>
      </Section>
    </>
  );
}
