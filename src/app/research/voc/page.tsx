import { requireResearch, read } from '@/modules/research/context';
import { SOURCE_KINDS } from '@/modules/research/operations';
import { THEMES, themeFrequency, themeLabel } from '@/modules/research/text';
import { Button, Empty, Notice, PageHeader, Table, Td, Th, Select } from '@/components/ui';
import { Flash, Section, human, F, T, S, Grid, CanNot, Ext, Fictional, Status } from '@/components/research/ui';
import { ThemeBars } from '@/components/research/charts';
import { addReviewAction, createImprovementAction, importReviewsAction } from '../actions';

export const metadata = { title: 'Voice of customer' };
const SCOPES: [string, string][] = [['internal', 'Our customers'], ['competitor', 'Competitor customers'], ['market', 'Market discussions']];
export default async function Voc({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const scope = SCOPES.some(([k]) => k === sp.scope) ? sp.scope! : 'internal';
  const theme = THEMES.some((t) => t.key === sp.theme) ? sp.theme! : '';
  const sku = (sp.sku ?? '').trim().toUpperCase();
  const d = await read(staff, async (tx) => ({
    rows: await tx`select r.id, r.text, r.themes, r.sentiment, r.scope, r.rating, r.source_kind, r.source_name, r.source_url, r.product_sku, r.product_label, r.observed_on::text as on, r.language, r.is_fictional, c.name as competitor
      from research.review_observations r left join research.competitors c on c.id = r.competitor_id where r.brand_id = ${staff.brand.id} and r.scope = ${scope} and (${sku} = '' or r.product_sku = ${sku}) order by r.observed_on desc nulls last limit 2000`,
    comps: await tx`select id, name from research.competitors where brand_id = ${staff.brand.id} order by name`,
    skus: await tx`select distinct product_sku from research.review_observations where brand_id = ${staff.brand.id} and product_sku is not null order by 1`,
  }));
  const f = themeFrequency(d.rows.map((r) => ({ id: r.id, text: r.text, themes: r.themes, sentiment: r.sentiment, scope: r.scope })));
  const list = theme ? d.rows.filter((r) => (r.themes as string[]).includes(theme)) : d.rows;
  return (
    <>
      <PageHeader title="Voice of customer" description="Reviews, support notes and public discussions tagged into themes by fixed keyword rules (English, Urdu and Roman Urdu). Personal data is masked on entry. Our own customers are kept apart from competitor and market research. Quotes shown are verbatim; none are generated." />
      <Flash sp={sp} />
      <div className="mb-4 flex flex-wrap gap-2">{SCOPES.map(([k, l]) => <a key={k} href={`/research/voc?scope=${k}`} className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${k === scope ? 'border-electric bg-electric text-navy' : 'border-line bg-surface'}`}>{l}</a>)}
        {d.skus.length > 0 && <form className="flex gap-1"><input type="hidden" name="scope" value={scope} /><Select name="sku" defaultValue={sku} className="h-8 w-40 text-xs"><option value="">All products</option>{d.skus.map((s) => <option key={s.product_sku} value={s.product_sku}>{s.product_sku}</option>)}</Select><Button size="sm" variant="outline">Filter</Button></form>}</div>
      <Notice tone="info">{f.caveat}</Notice>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Theme frequency">{f.themes.length ? <div className="p-3"><ThemeBars data={f.themes.slice(0, 12)} /></div> : <Empty title="No observations in this scope" />}</Section>
        <Section title="Themes with evidence">
          {f.themes.length === 0 ? <Empty title="Nothing yet" /> : (
            <Table><thead><tr><Th>Theme</Th><Th>Mentions</Th><Th>Share</Th><Th>Negative</Th></tr></thead><tbody>
              {f.themes.map((t) => <tr key={t.key}><Td><a href={`/research/voc?scope=${scope}&theme=${t.key}${sku ? `&sku=${sku}` : ''}`} className="text-xs font-semibold text-electric hover:underline">{t.label}</a></Td><Td className="text-xs">{t.count}</Td><Td className="text-xs">{Math.round(t.share * 100)}%</Td><Td className="text-xs">{t.negative}</Td></tr>)}
            </tbody></Table>)}
        </Section>
      </div>
      <Section title={theme ? `“${themeLabel(theme)}” (${list.length})` : `Latest observations (${list.length})`} action={theme ? <a href={`/research/voc?scope=${scope}`} className="text-xs text-electric">Clear theme</a> : undefined}>
        {list.length === 0 ? <Empty title="Nothing recorded" /> : (
          <Table><thead><tr><Th>Observed</Th><Th>Text (masked)</Th><Th>Rating</Th><Th>Themes</Th><Th>Product</Th><Th>Source</Th></tr></thead><tbody>
            {list.slice(0, 100).map((r) => <tr key={r.id}><Td className="whitespace-nowrap text-xs">{r.on ?? '—'}</Td><Td className="max-w-lg text-xs">“{r.text}” <Fictional on={r.is_fictional} /></Td><Td className="text-xs">{r.rating ?? '—'} {r.sentiment && <Status s={r.sentiment === 'negative' ? 'warning' : r.sentiment === 'positive' ? 'passed' : 'not_checked'} />}</Td>
              <Td className="max-w-48 text-[11px]">{(r.themes as string[]).map(themeLabel).join(', ')}</Td><Td className="text-xs">{r.product_sku ?? r.product_label ?? '—'}{r.competitor && <div className="text-muted">{r.competitor}</div>}</Td><Td className="text-xs">{human(r.source_kind)}{r.source_url && <> · <Ext href={r.source_url}>link</Ext></>}</Td></tr>)}
          </tbody></Table>)}
      </Section>
      {scope === 'internal' && staff.caps.operate && (
        <Section title="Propose an improvement" description="Turns a recurring internal theme into a hypothesis for Supply to investigate. It is an observation from customers, not a confirmed manufacturing defect; it needs approval before it is sent.">
          <form action={createImprovementAction}><Grid cols={4}>
            <S label="Theme" name="theme" options={THEMES.map((t) => [t.key, t.label] as [string, string])} defaultValue={theme || 'packaging'} /><F label="Product SKU" name="productSku" defaultValue={sku} /><F label="Title" name="title" required placeholder="e.g. Investigate jar lid leakage" />
            <S label="Request" name="requestKind" options={['packaging_investigation', 'supplier_investigation', 'formulation_review', 'messaging_review', 'other']} />
            <T label="Hypothesis to investigate" name="hypothesis" rows={2} required className="md:col-span-4" /></Grid>
            <div className="border-t border-line px-5 py-4"><Button size="sm">Propose improvement</Button></div></form>
        </Section>)}
      {!staff.caps.operate ? <CanNot what="add or import observations" /> : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Section id="import" title="Import a CSV" description='Columns: text (required), rating, product, sku, source_url, date, language. Name and email columns are ignored; personal data inside the text is masked. Duplicates are skipped.'>
            <form action={importReviewsAction}><Grid cols={2}>
              <S label="Scope" name="scope" options={SCOPES} defaultValue={scope} /><S label="Source kind" name="sourceKind" options={SOURCE_KINDS} /><F label="Source name" name="sourceName" placeholder="Shopify product reviews export" />
              <S label="Competitor (for competitor reviews)" name="competitorId" options={[['', '—'], ...d.comps.map((c) => [c.id, c.name] as [string, string])]} />
              <F label="CSV file" name="file" type="file" accept=".csv,text/csv" className="md:col-span-2" /></Grid>
              <div className="border-t border-line px-5 py-4"><Button size="sm">Import</Button></div></form>
          </Section>
          <Section title="Add one observation">
            <form action={addReviewAction}><Grid cols={2}>
              <S label="Scope" name="scope" options={SCOPES} defaultValue={scope} /><S label="Source kind" name="sourceKind" options={SOURCE_KINDS} /><F label="Product SKU (ours)" name="productSku" /><F label="Product (theirs)" name="productLabel" />
              <S label="Competitor" name="competitorId" options={[['', '—'], ...d.comps.map((c) => [c.id, c.name] as [string, string])]} /><F label="Rating 1–5" name="rating" type="number" min="1" max="5" />
              <S label="Language" name="language" options={[['en', 'English'], ['ur', 'Urdu'], ['roman_ur', 'Roman Urdu'], ['ar', 'Arabic'], ['other', 'Other']]} /><F label="Observed on" name="observedOn" type="date" />
              <F label="Source link" name="sourceUrl" className="md:col-span-2" /><T label="Text (verbatim)" name="text" rows={3} required className="md:col-span-2" /></Grid>
              <div className="border-t border-line px-5 py-4"><Button size="sm">Add</Button></div></form>
          </Section>
        </div>)}
    </>
  );
}
