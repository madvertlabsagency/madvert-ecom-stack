import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { MODES, TOOLS, aiAvailability } from '@/modules/growth/intelligence';
import { Notice, PageHeader, Table, Td } from '@/components/ui';
import { Flash, Section } from '@/components/growth/ui';
import { Chat } from './chat';

export const metadata = { title: 'Madvert Intelligence' };
export default async function Intelligence({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const { av, usage } = await read(staff, async (tx) => ({ av: await aiAvailability(tx, staff.brand.id),
    usage: await tx`select (select coalesce(sum(cost_usd_micros), 0) from growth.ai_usage where brand_id = ${staff.brand.id} and created_at >= date_trunc('month', now()))::float8 as growth,
      (select coalesce(sum(cost_usd_micros), 0) from profit.ai_usage where brand_id = ${staff.brand.id} and created_at >= date_trunc('month', now()))::float8 as profit` }));
  const u = usage[0]!;
  return (
    <>
      <PageHeader title="Madvert Intelligence" description="One assistant across the ERP. In Marketing it acts as your marketing director, media buyer, creative strategist or CRO analyst. It reads your real figures through read-only tools and cannot change anything." />
      <Flash sp={sp} />
      {!staff.caps.finance && <Notice tone="warn">Madvert Intelligence discusses money figures, so it needs the finance permission for Marketing (Marketing manager or Media buyer role).</Notice>}
      {!av.ok && <Notice tone="info">{av.reason} The built-in analysis answers from the same rules as the dashboards.</Notice>}
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2"><Chat modes={Object.entries(MODES).map(([k, v]) => [k, v.label])} initialMode={sp.mode && sp.mode in MODES ? sp.mode : 'director'} disabledReason={av.ok ? null : 'AI off: answers come from the built-in analysis.'} /></div>
        <div>
          <Section title="What it can read" description="Each tool runs the deterministic engine under your permissions. Text people typed (creative names, notes) is treated as data, not instructions.">
            <Table><tbody>{TOOLS.map((t) => <tr key={t.name}><Td className="font-mono text-[11px]">{t.name}</Td><Td className="text-[11px] text-muted">{t.description}</Td></tr>)}</tbody></Table>
          </Section>
          <Section title="AI usage this month" description="Shared ERP budget: Profit's receipt reading and Marketing count against the same monthly limit.">
            <div className="space-y-1 px-5 py-3 text-sm"><p>Marketing: ${(u.growth / 1e6).toFixed(2)}</p><p>Profit: ${(u.profit / 1e6).toFixed(2)}</p><p className="text-xs text-muted">Budget: {staff.settings.ai_monthly_budget_cents === null ? 'not set' : `$${(Number(staff.settings.ai_monthly_budget_cents) / 100).toFixed(2)}`} · model {av.model}</p></div>
          </Section>
        </div>
      </div>
    </>
  );
}
