import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isAnalyticsHost } from '@/core/host';

/** The front door is the apps screen; the analytics address opens Madvert Analytics directly. */
export default async function Home() { redirect(isAnalyticsHost((await headers()).get('host')) ? '/lens' : '/apps'); }
