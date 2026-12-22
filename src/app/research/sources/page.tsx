import { requireResearch, read } from '@/modules/research/context';
import { SOURCES, AVAILABILITY_LABEL } from '@/modules/research/sources';
import { Badge, Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { Section, human, Ext, Status } from '@/components/research/ui';

export const metadata = { title: 'Data sources' };
const TONE = { official_api: 'ok', limited_api: 'warn', no_general_api: 'neutral', internal: 'info' } as const;
export default async function Sources() {
  const staff = await requireResearch();
  const st = await read(staff, (tx) => tx`select source_key, status, verified_at, last_error from research.source_status where brand_id = ${staff.brand.id}`);
  const by = Object.fromEntries(st.map((s) => [s.source_key as string, s]));
  const groups = [...new Set(SOURCES.map((s) => s.group))];
  return (
    <>
      <PageHeader title="Data sources" description="Every research source with its real availability, checked against the platform's own documentation on the date shown. Nothing here is connected automatically, and no source is scraped behind a login, paywall or CAPTCHA." />
      <Notice tone="info">“Manual” means: export or record the data yourself (CSV, screenshots, links) and add it as evidence or observations. A source shows “connected” only after an authenticated test call succeeds; no source adapter has been built yet, so none is connected.</Notice>
      {groups.map((g) => (
        <Section key={g} title={g}>
          <Table><thead><tr><Th>Source</Th><Th>Availability</Th><Th>What the platform offers</Th><Th>Use today</Th><Th>Next step</Th><Th>Status</Th></tr></thead><tbody>
            {SOURCES.filter((s) => s.group === g).map((s) => { const x = by[s.key]; return (
              <tr key={s.key}>
                <Td className="font-semibold">{s.name}{s.docs && <div className="text-[11px] font-normal"><Ext href={s.docs}>official docs</Ext></div>}<div className="text-[10px] font-normal text-muted">checked {s.checkedOn}</div></Td>
                <Td><Badge tone={TONE[s.availability]}>{AVAILABILITY_LABEL[s.availability]}</Badge></Td>
                <Td className="max-w-sm text-xs">{s.officialNote}</Td><Td className="max-w-xs text-xs">{s.useToday}</Td>
                <Td className="max-w-xs text-xs">{s.nextStep}{s.env && <div className="mt-1 text-[10px] text-muted">Server settings: {s.env.join(', ')}</div>}</Td>
                <Td><Status s={x?.status === 'manual_only' ? 'not_checked' : x?.status ?? 'not_checked'} /><div className="text-[11px] text-muted">{human(x?.status ?? 'manual_only')}</div>{x?.last_error && <div className="text-[11px] text-red-600">{x.last_error}</div>}</Td>
              </tr>); })}
          </tbody></Table>
        </Section>))}
    </>
  );
}
