import { AnalyticsLogo } from '@/components/lens/logo';
import { PlatformLogo } from '@/components/erp/logos';
import { JoinForm } from './form';

export const metadata = { title: 'Join a project', robots: { index: false }, icons: { icon: '/brand/madvert-analytics.svg' } };
export default function Join() {
  return <main data-app="lens" className="app-bg grid min-h-screen place-items-center p-4"><div className="w-full max-w-md"><div className="mb-6 flex justify-center"><AnalyticsLogo className="scale-125" /></div><div className="lens-panel !p-7"><JoinForm /></div><div className="mt-6 flex items-center justify-center gap-2"><span className="text-[11px] font-semibold text-muted">Powered by</span><PlatformLogo /></div></div></main>;
}
