import { requireResearch, read } from '@/modules/research/context';
import { Badge, Button, Empty, PageHeader, Table, Td, Th, Select } from '@/components/ui';
import { Flash, Section, human, F, T, S, Grid, CanNot, Ext, Fictional , dt } from '@/components/research/ui';
import { adToGrowthAction, createAdAction } from '../actions';

export const metadata = { title: 'Advertisement research' };
export default async function Ads({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const platform = sp.platform ?? '';
  const d = await read(staff, async (tx) => ({
    ads: await tx`select a.*, c.name as competitor from research.ad_records a left join research.competitors c on c.id = a.competitor_id where a.brand_id = ${staff.brand.id} and (${platform} = '' or a.platform = ${platform}) order by a.last_seen desc nulls last, a.code desc limit 300`,
    comps: await tx`select id, name from research.competitors where brand_id = ${staff.brand.id} order by name`,
  }));
  const counts = new Map<string, number>();
  for (const a of d.ads) for (const p of a.patterns as string[]) counts.set(p, (counts.get(p) ?? 0) + 1);
  const patterns = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return (
    <>
      <PageHeader title="Advertisement research" description="Public ads recorded by hand (Meta Ad Library, TikTok Creative Center, YouTube, websites). How long an ad has run does not show it is profitable; competitor ROAS and spend are unknown. Use patterns to brief original creative, never to copy." />
      <Flash sp={sp} />
      <Section title="Recurring patterns" description={`Deterministic tags from hooks, offers and formats across ${d.ads.length} recorded ads.`}>
        <div className="flex flex-wrap gap-2 p-5">{patterns.length ? patterns.map(([p, n]) => <Badge key={p} tone={p === 'health_claim_risk' ? 'bad' : 'info'}>{human(p)} · {n}</Badge>) : <span className="text-xs text-muted">No patterns yet.</span>}</div>
      </Section>
      <Section title="Ads" action={<form className="flex gap-2"><Select name="platform" defaultValue={platform} className="w-36"><option value="">All platforms</option>{['meta', 'tiktok', 'youtube', 'google', 'snapchat', 'other'].map((p) => <option key={p} value={p}>{human(p)}</option>)}</Select><Button size="sm" variant="outline">Filter</Button></form>}>
        {d.ads.length === 0 ? <Empty title="No ads recorded" /> : (
          <Table><thead><tr><Th>Code</Th><Th>Advertiser</Th><Th>Platform</Th><Th>Hook / angle</Th><Th>Offer · CTA</Th><Th>Seen</Th><Th>Public status</Th><Th>Patterns</Th><Th /></tr></thead><tbody>
            {d.ads.map((a) => <tr key={a.id}><Td className="text-xs text-muted">{a.code}</Td><Td><span className="text-sm font-semibold">{a.advertiser}</span> <Fictional on={a.is_fictional} /><div className="text-[11px] text-muted">{a.product}</div></Td>
              <Td className="text-xs">{human(a.platform)}<div className="text-muted">{human(a.format)}</div></Td><Td className="max-w-xs text-xs">“{a.hook ?? '—'}”<div className="text-muted">{a.angle}</div></Td><Td className="text-xs">{a.offer ?? '—'}<div className="text-muted">{a.cta}</div></Td>
              <Td className="whitespace-nowrap text-xs">{a.first_seen ? dt(a.first_seen) : '?'} → {a.last_seen ? dt(a.last_seen) : '?'}<div><Ext href={a.ad_url}>ad</Ext> · <Ext href={a.landing_url}>landing</Ext></div></Td>
              <Td className="text-xs">{human(a.public_status)}</Td><Td className="max-w-48 text-[11px]">{(a.patterns as string[]).map(human).join(', ')}</Td>
              <Td>{a.sent_to_growth_at ? <span className="text-[11px] text-muted">Sent to Marketing</span> : staff.caps.operate && <form action={adToGrowthAction}><input type="hidden" name="id" value={a.id} /><Button size="sm" variant="ghost" title="Creates a Growth brief for an ORIGINAL concept from this pattern">Brief original creative</Button></form>}</Td></tr>)}
          </tbody></Table>)}
      </Section>
      <Section id="new" title="Record an ad">
        {!staff.caps.operate ? <CanNot what="record ads" /> : (
          <form action={createAdAction}>
            <Grid cols={4}><S label="Competitor" name="competitorId" options={[['', '— none —'], ...d.comps.map((c) => [c.id, c.name] as [string, string])]} /><F label="Advertiser (as shown)" name="advertiser" required /><F label="Product" name="product" />
              <S label="Platform" name="platform" options={['meta', 'tiktok', 'youtube', 'google', 'snapchat', 'other']} /><S label="Format" name="format" options={[['', '—'], 'static', 'video', 'ugc_video', 'carousel', 'story', 'reel', 'search', 'other']} />
              <F label="Hook (first line / first 3 seconds)" name="hook" className="md:col-span-2" /><F label="Angle" name="angle" /><F label="Offer" name="offer" /><F label="CTA" name="cta" />
              <F label="Ad link (library URL)" name="adUrl" /><F label="Landing page" name="landingUrl" /><F label="First seen" name="firstSeen" type="date" /><F label="Last seen" name="lastSeen" type="date" />
              <S label="Public status" name="publicStatus" options={['unknown', 'active', 'inactive']} /><T label="Notes" name="notes" rows={2} className="md:col-span-3" hint="Do not state ROAS, spend or profitability: they are not observable." /></Grid>
            <div className="border-t border-line px-5 py-4"><Button size="sm">Record ad</Button></div></form>)}
      </Section>
    </>
  );
}
