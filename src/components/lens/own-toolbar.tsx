import { GROUPS, type GroupBy } from '@/modules/lens/queries';
import { METRICS, type MetricKey, type Sp } from '@/modules/lens/metrics';
import { lengthLabel, nice } from '@/modules/lens/rules';
import { ChoiceMenu, FilterMenu, MetricMenu, PeriodMenu, Toolbar, ViewSwitch } from './ui';

const LABEL: Record<string, string> = { format: 'Format', hook: 'Hook', angle: 'Angle', offer: 'Offer', campaign: 'Campaign', landing: 'Landing page', length: 'Video length', persona: 'Persona', visual: 'Visual style', theme: 'Message theme', delivery: 'Status' };
export function OwnToolbar({ path, sp, period, rep, metrics, view }: { path: string; sp: Sp; period: string; rep: { g: GroupBy; sort: MetricKey; options: Record<string, string[]> }; metrics?: MetricKey[]; view?: string }) {
  return <Toolbar>
    <PeriodMenu path={path} sp={sp} current={period} />
    <ChoiceMenu path={path} sp={sp} param="g" label="Group by" options={GROUPS} current={rep.g} />
    <FilterMenu path={path} sp={sp} search="Ad, campaign or words" filters={Object.entries(rep.options).map(([key, v]) => ({ key, label: LABEL[key]!, options: v.map((x) => ({ value: x, label: ['campaign', 'landing'].includes(key) ? x.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60) : key === 'length' ? lengthLabel(x) : nice(x.toLowerCase()) })) }))} />
    <ChoiceMenu path={path} sp={sp} param="s" label="Sort by" icon="sort" options={Object.fromEntries(Object.entries(METRICS).map(([k, m]) => [k, m.label]))} current={rep.sort} />
    {metrics && <MetricMenu sp={sp} picked={metrics} />}
    {view && <ViewSwitch path={path} sp={sp} current={view} />}
  </Toolbar>;
}
export const NoOwn = () => <>Results arrive automatically once your Meta ad account is <a className="font-semibold text-electric" href="/lens/connect">connected here</a>. You can also choose longer dates above.</>;
