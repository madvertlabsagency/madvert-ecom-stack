import { FIELDS, OPS, type Group, type Rule } from '@/modules/engage/segments';
import { Button, Input, Label, Select } from '@/components/ui';
import { saveSegmentAction } from '../actions';

/** Server-rendered builder: up to 3 groups of 4 conditions. Within a group: all/any; between groups: all/any. */
export function SegmentBuilder({ initial, id, name, description, channel, disabled }: { initial?: Group; id?: string; name?: string; description?: string | null; channel?: string | null; disabled?: boolean }) {
  const groups: Group[] = initial ? (initial.rules.every((r) => 'match' in r) ? (initial.rules as Group[]) : [initial]) : [{ match: 'all', rules: [] }];
  const outer = initial && initial.rules.every((r) => 'match' in r) ? initial.match : 'all';
  return (
    <form action={saveSegmentAction} className="space-y-4 p-5">
      {id && <input type="hidden" name="id" value={id} />}
      <div className="grid gap-3 md:grid-cols-3">
        <div><Label>Name</Label><Input name="name" defaultValue={name} required minLength={2} maxLength={120} /></div>
        <div><Label hint="optional">Description</Label><Input name="description" defaultValue={description ?? ''} maxLength={300} /></div>
        <div><Label hint="for promotional use">Only customers with consent for</Label><Select name="channel" defaultValue={channel ?? ''}><option value="">No consent filter (analysis only)</option><option value="email">Email marketing</option><option value="whatsapp">WhatsApp marketing</option><option value="sms">SMS marketing</option></Select></div>
      </div>
      <div className="flex items-center gap-2 text-sm">Customers must match <Select name="outer" defaultValue={outer} className="w-28"><option value="all">all</option><option value="any">any</option></Select> of the groups below.</div>
      {[0, 1, 2].map((g) => { const grp = groups[g]; return (
        <fieldset key={g} className="rounded-lg border border-line p-3">
          <legend className="px-1 text-xs font-semibold">Group {g + 1} {g > 0 && <span className="font-normal text-muted">(optional)</span>}</legend>
          <div className="mb-2 flex items-center gap-2 text-xs">Match <Select name={`g${g}match`} defaultValue={grp?.match ?? 'all'} className="h-8 w-24"><option value="all">all (AND)</option><option value="any">any (OR)</option></Select> of these conditions</div>
          {[0, 1, 2, 3].map((r) => { const rule = grp?.rules[r] as Rule | undefined; return (
            <div key={r} className="mb-2 grid gap-2 md:grid-cols-[1.4fr_0.8fr_1fr]">
              <Select name={`g${g}r${r}field`} defaultValue={rule?.field ?? ''} aria-label="Field"><option value="">— condition —</option>{Object.entries(FIELDS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</Select>
              <Select name={`g${g}r${r}op`} defaultValue={rule?.op ?? 'eq'} aria-label="Operator">{Object.entries(OPS).map(([k, o]) => <option key={k} value={k}>{o}</option>)}</Select>
              <Input name={`g${g}r${r}value`} defaultValue={rule?.value === undefined ? '' : String(rule.value)} aria-label="Value" placeholder="value (lists: comma separated)" />
            </div>); })}
        </fieldset>); })}
      <p className="text-xs text-muted">Values: lifecycle stages are prospect, new, returning, vip, at_risk, inactive. Consent values are granted, denied, withdrawn, unknown. Revenue is in whole currency units. Opted-out and suppressed customers are always removed when a consent channel is chosen.</p>
      <Button disabled={disabled}>{id ? 'Save segment' : 'Create segment'}</Button>
    </form>
  );
}
