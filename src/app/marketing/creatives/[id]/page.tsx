import { notFound } from 'next/navigation';
import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { creativeFatigue, creativePerformance } from '@/modules/growth/engine';
import { addDaysIso } from '@/modules/growth/metrics';
import { COMPLIANCE_ITEMS } from '@/modules/growth/operations';
import { Button, Input, Label, Notice, PageHeader, Table, Td, Textarea, Th } from '@/components/ui';
import { Flash, KV, Money, MoneyNotice, Num, Pct, Section, Status } from '@/components/growth/ui';
import { creativeVersionAction, reviewCreativeAction } from '../../actions';

export const metadata = { title: 'Creative' };
export default async function CreativePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const d = await read(staff, async (tx) => {
    const [c] = await tx`select c.*, h.text as hook, h.hook_type, a.name as angle from growth.creatives c left join growth.hooks h on h.id = c.hook_id left join growth.angles a on a.id = c.angle_id where c.id = ${id} and c.brand_id = ${staff.brand.id}`;
    if (!c) return null;
    const perf = (await creativePerformance(tx, staff.brand.id, { from: addDaysIso(staff.today, -89), to: staff.today })).find((p) => p.creative.id === id);
    const fat = (await creativeFatigue(tx, staff.brand.id, staff.today)).find((f) => f.creative.id === id);
    const versions = await tx`select version, asset_url, change_note, created_at from growth.creative_versions where creative_id = ${id} order by version desc`;
    const ads = await tx`select a.name, c.name as campaign, c.id as campaign_id from growth.ads a join growth.campaigns c on c.id = a.campaign_id where a.creative_id = ${id}`;
    const tests = await tx`select e.id, e.code, e.title, e.status, e.result from growth.experiment_variants v join growth.experiments e on e.id = v.experiment_id where v.creative_id = ${id}`;
    const audit = await tx`select action, created_at, details from core.audit_logs where brand_id = ${staff.brand.id} and entity_type = 'creative' and entity_id = ${id} order by created_at desc limit 10`;
    return { c, perf, fat, versions, ads, tests, audit };
  });
  if (!d) notFound();
  const { c, perf } = d;
  const checks = (c.compliance ?? {}) as Record<string, boolean>;
  const safeUrl = (u: string | null) => (u && /^https:\/\//.test(u) ? u : null);
  return (
    <>
      <PageHeader title={`${c.code} · ${c.name}`} description={`${String(c.format).replace(/_/g, ' ')} · ${c.product_sku ?? 'no product'} · ${c.language} · version ${c.current_version}`} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      {c.approval_status === 'rejected' && <Notice tone="bad">Rejected in compliance review. Kept in the library so the learning is not lost; it must not run.</Notice>}
      <div className="grid gap-6 lg:grid-cols-3">
        <Section title="Creative">
          <div className="px-5 py-3">
            {safeUrl(c.thumbnail_url) && <img src={safeUrl(c.thumbnail_url)!} alt="" className="mb-3 max-h-48 rounded-lg border border-line" />}
            <KV k="Approval" v={<Status s={c.approval_status} />} /><KV k="Hook" v={c.hook ?? '—'} /><KV k="Hook type" v={c.hook_type ?? '—'} /><KV k="Angle" v={c.angle ?? '—'} />
            <KV k="Awareness stage" v={c.awareness_stage ?? '—'} /><KV k="Offer" v={c.offer ?? '—'} /><KV k="CTA" v={c.cta ?? '—'} /><KV k="Creator" v={c.creator ?? '—'} />
            <KV k="Duration" v={c.duration_s ? `${c.duration_s}s` : '—'} /><KV k="Aspect ratio" v={c.aspect_ratio ?? '—'} /><KV k="Production cost" v={<Money v={c.production_cost_minor === null ? null : Number(c.production_cost_minor)} cur={cur} hide={hide} />} />
            <KV k="Usage rights" v={c.usage_rights ?? '—'} /><KV k="Published" v={c.published_on ? String(c.published_on instanceof Date ? c.published_on.toISOString().slice(0, 10) : c.published_on) : '—'} />
            <KV k="Tags" v={(c.tags as string[]).join(', ') || '—'} />
            {safeUrl(c.asset_url) && <a className="mt-2 inline-block text-xs font-semibold text-electric" href={safeUrl(c.asset_url)!} target="_blank" rel="noopener noreferrer">Open asset ↗</a>}
          </div>
        </Section>
        <Section title="Results (90 days)">
          <div className="px-5 py-3">{perf && perf.ad.spend ? <>
            <KV k="Spend" v={<Money v={perf.ad.spend} cur={cur} hide={hide} />} /><KV k="Impressions" v={<Num v={perf.ad.impressions} />} /><KV k="CTR" v={<Pct v={perf.ratios.ctr} d={2} />} />
            <KV k="Hook rate (25%)" v={<Pct v={perf.ratios.hookRate} />} /><KV k="Platform purchases" v={<Num v={perf.ad.purchases} />} /><KV k="Store orders" v={perf.orders || '—'} />
            <KV k="CPA" v={<Money v={perf.orders ? Math.round(perf.ad.spend / perf.orders) : null} cur={cur} hide={hide} />} /><KV k="Contribution after ads" v={<Money v={perf.contributionAfterAds} cur={cur} hide={hide} signed />} />
            <KV k="Used in ads" v={perf.adCount} />
          </> : <p className="text-xs text-muted">No spend recorded. Link ads to this creative from a campaign page.</p>}</div>
        </Section>
        <Section title="Fatigue">
          <div className="px-5 py-3">{d.fat ? <><Status s={d.fat.status} /><ul className="mt-2 list-disc pl-5 text-xs">{d.fat.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>{d.fat.caveats.length > 0 && <p className="mt-2 text-[11px] text-muted">{d.fat.caveats.join(' ')}</p>}<p className="mt-2 text-[11px] text-muted">Running for {d.fat.ageDays ?? '?'} days.</p></> : <p className="text-xs text-muted">No recent delivery.</p>}</div>
        </Section>
      </div>

      <Section title="Compliance review" description="Earthly Elementals sells supplements: approval needs every item confirmed by the reviewer. Changing the asset sends it back to review.">
        <form action={reviewCreativeAction} className="grid gap-2 p-5">
          <input type="hidden" name="creativeId" value={id} />
          {COMPLIANCE_ITEMS.map(([k, l]) => <label key={k} className="flex items-start gap-2 text-sm"><input type="checkbox" name={`c_${k}`} defaultChecked={Boolean(checks[k])} className="mt-1" />{l}</label>)}
          <Label className="mt-2">Note<Input name="note" /></Label>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button name="decision" value="approve" disabled={!staff.caps.approve}>Approve</Button>
            <Button name="decision" value="reject" variant="danger" disabled={!staff.caps.approve}>Reject</Button>
            <Button name="decision" value="submit" variant="outline" disabled={!staff.caps.operate}>Send for review</Button>
          </div>
        </form>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Versions">
          <Table><tbody>{d.versions.map((v) => <tr key={v.version}><Td>v{v.version}</Td><Td className="text-sm">{v.change_note}</Td><Td className="text-xs text-muted">{new Date(v.created_at).toISOString().slice(0, 10)}</Td></tr>)}</tbody></Table>
          <form action={creativeVersionAction} className="grid gap-2 border-t border-line p-5"><input type="hidden" name="creativeId" value={id} /><Label>New asset link<Input name="assetUrl" type="url" /></Label><Label>What changed<Textarea name="note" required className="min-h-16" /></Label><Button variant="outline" disabled={!staff.caps.operate}>Record new version</Button></form>
        </Section>
        <Section title="Used in">
          <Table><tbody>{d.ads.map((a, i) => <tr key={i}><Td><a className="text-electric" href={`/marketing/campaigns/${a.campaign_id}`}>{a.campaign}</a></Td><Td className="text-xs">{a.name}</Td></tr>)}
            {d.tests.map((t) => <tr key={t.id}><Td><a className="text-electric" href={`/marketing/experiments/${t.id}`}>{t.code}</a> {t.title}</Td><Td><Status s={t.result ?? t.status} /></Td></tr>)}
            {d.ads.length + d.tests.length === 0 && <tr><Td className="text-muted">Not used in any ad or test yet.</Td></tr>}</tbody></Table>
        </Section>
      </div>
      <Section title="History"><Table><thead><tr><Th>When</Th><Th>What</Th></tr></thead><tbody>{d.audit.map((a, i) => <tr key={i}><Td className="text-xs">{new Date(a.created_at).toISOString().slice(0, 16).replace('T', ' ')}</Td><Td className="text-xs">{String(a.action).replace('growth.', '')}</Td></tr>)}</tbody></Table></Section>
    </>
  );
}
