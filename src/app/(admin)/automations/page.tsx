import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { RULES } from '@/modules/track/automations/engine';
import { Badge, Button, Card, CardBody, CardHeader, Input, Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { fmtDate } from '@/lib/utils';
import { saveRule, setEmergencyStop } from '../engage-actions';

export const metadata = { title: 'Automation rules' };

export default async function Automations() {
  const staff = await requireBrand();
  const { rules, runs, brand } = await asUser(staff.userId, async (tx) => ({
    rules: await tx`select * from track.automation_rules where brand_id = ${staff.brand.id}`,
    runs: await tx`select * from track.automation_runs where brand_id = ${staff.brand.id} order by created_at desc limit 50`,
    brand: (await tx`select automations_paused from core.brands where id = ${staff.brand.id}`)[0]!,
  }));
  return (
    <>
      <PageHeader title="Automation rules" description="Deterministic workflows that run on webhooks, courier updates and a 15-minute schedule. No AI is involved." />
      {brand.automations_paused
        ? <Notice tone="bad">Emergency stop is ON: no automation, notification or write-back runs for this brand. <form action={setEmergencyStop} className="mt-2"><input type="hidden" name="paused" value="0" /><Button size="sm">Resume automations</Button></form></Notice>
        : <form action={setEmergencyStop} className="mb-4"><input type="hidden" name="paused" value="1" /><Button size="sm" variant="danger">Emergency stop all automations</Button></form>}
      <div className="grid gap-3 xl:grid-cols-2">
        {RULES.map((r, i) => {
          const row = rules.find((x) => x.rule_key === r.key);
          const enabled = row ? row.enabled : true;
          const cfg = { ...r.defaults, ...(row?.config ?? {}) } as Record<string, number>;
          return (
            <Card key={r.key}>
              <CardHeader title={`${i + 1}. ${r.title}`} description={r.description} action={enabled ? <Badge tone="ok">Active</Badge> : <Badge>Off</Badge>} />
              <CardBody>
                <form action={saveRule} className="flex flex-wrap items-end gap-3 text-xs">
                  <input type="hidden" name="rule_key" value={r.key} />
                  <label className="flex items-center gap-1 font-semibold"><input type="checkbox" name="enabled" defaultChecked={enabled} /> Active</label>
                  {Object.keys(r.defaults).map((k) => <label key={k} className="grid gap-1 font-semibold text-muted">{k.replace(/_/g, ' ')}<Input name={k} type="number" defaultValue={cfg[k]} className="h-8 w-24" /></label>)}
                  <Button size="sm" variant="outline">Save</Button>
                </form>
              </CardBody>
            </Card>
          );
        })}
      </div>
      <Card className="mt-4"><CardHeader title="Execution log" />
        <Table><thead><tr><Th>When</Th><Th>Rule</Th><Th>Outcome</Th><Th>Message</Th><Th>Shipment</Th></tr></thead>
          <tbody>{runs.map((r) => <tr key={r.id}><Td className="text-xs">{fmtDate(r.created_at, staff.brand.timezone)}</Td><Td className="text-xs">{r.rule_key}</Td><Td><Badge tone={r.outcome === 'executed' ? 'ok' : r.outcome === 'failed' ? 'bad' : 'neutral'}>{r.outcome}</Badge></Td><Td className="text-xs">{r.message}</Td><Td>{r.shipment_id && <a className="text-xs text-electric" href={`/shipments/${r.shipment_id}`}>Open</a>}</Td></tr>)}
            {runs.length === 0 && <tr><Td colSpan={5} className="text-center text-xs text-muted">No runs yet.</Td></tr>}</tbody></Table></Card>
    </>
  );
}
