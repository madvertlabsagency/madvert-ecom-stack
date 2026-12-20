import type { ThemeSettingsT } from '@/modules/track/theme';
import { PROGRESS_STEPS } from '@/modules/track/status';

/** Designer preview with sample data (the live page on the storefront renders the same structure in Liquid). */
export function TrackingPreview({ t, brand, width }: { t: ThemeSettingsT; brand: { name: string }; width: number }) {
  const primary = t.primary_color || '#7a5b2e', bg = t.background_color || '#fbf8f3', secondary = t.secondary_color || '#1d1a16';
  const font = t.font === 'serif' ? 'Georgia, serif' : 'system-ui, sans-serif';
  const stage = 3;
  return (
    <div style={{ width, background: bg, color: secondary, fontFamily: font }} className="overflow-hidden rounded-xl border border-line text-[13px]">
      <div className={`flex items-center gap-2 border-b border-black/10 px-4 py-3 ${t.header_layout === 'centered' ? 'justify-center' : ''}`}>
        {t.logo_url ? <span className="text-xs">[logo]</span> : null}<b>{brand.name}</b><span className="ml-auto text-[10px] opacity-60">storefront header</span>
      </div>
      {t.banner_text && <div style={{ background: primary }} className="px-4 py-2 text-center text-[12px] text-white">{t.banner_text}</div>}
      <div className="grid gap-3 p-4">
        <p className="text-[11px] uppercase tracking-widest opacity-60">Order #1042 · sample</p>
        <p className="text-lg font-bold">In transit</p>
        {t.progress_style === 'bar'
          ? <div className="h-2 rounded-full bg-black/10"><div style={{ width: `${(stage / 5) * 100}%`, background: primary }} className="h-2 rounded-full" /></div>
          : <ol className="flex justify-between gap-1">{PROGRESS_STEPS.map((s) => <li key={s.stage} className="grid flex-1 justify-items-center gap-1 text-center text-[10px]"><span style={{ background: s.stage <= stage ? primary : '#d6d3ce' }} className="h-3 w-3 rounded-full" />{s.label}</li>)}</ol>}
        <p className="text-[11px] opacity-70">Estimated delivery: awaiting courier confirmation</p>
        {t.delivery_message && <p className="rounded-lg bg-black/5 p-2 text-[12px]">{t.delivery_message}</p>}
        <ul className="grid gap-2 border-l-2 pl-3" style={{ borderColor: primary }}>
          <li><b>In transit</b> · Lahore hub<br /><span className="opacity-60">Today 09:12</span></li>
          <li><b>Picked up by courier</b><br /><span className="opacity-60">Yesterday 17:40</span></li>
        </ul>
        <div className="flex flex-wrap gap-2">
          {t.show_support && <span style={{ borderColor: primary, color: primary }} className="rounded-full border px-3 py-1">{t.support_label}</span>}
          <span style={{ background: primary }} className="rounded-full px-3 py-1 text-white">{t.storefront_link_label}</span>
        </div>
        {t.show_recommendations && <div><p className="font-semibold">{t.recommendations_title}</p><div className="mt-1 grid grid-cols-3 gap-2">{[1, 2, 3].map((i) => <div key={i} className="h-14 rounded bg-black/10" />)}</div></div>}
        {t.footer_note && <p className="text-[11px] opacity-70">{t.footer_note}</p>}
        {t.show_powered_by && <p className="text-center text-[10px] opacity-50">Powered by Madvert Track</p>}
      </div>
    </div>
  );
}
