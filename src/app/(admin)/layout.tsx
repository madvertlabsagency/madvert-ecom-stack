import { requireStaff } from '@/core/auth';
import { asUser } from '@/core/db';
import { ErpShell } from '@/components/erp/shell';
import { NAV } from './nav';

export const metadata = { title: { default: 'Madvert Track', template: '%s · Madvert Track' } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  const unread = staff.brand
    ? Number((await asUser(staff.userId, (tx) => tx`select count(*)::int as n from track.staff_notifications where brand_id = ${staff.brand!.id} and read_at is null`))[0]?.n ?? 0)
    : 0;
  return (
    <ErpShell staff={staff} module="logistics" title="Madvert Track" tagline="Orders and delivery tracking" nav={NAV}
      search={{ action: '/shipments', placeholder: 'Search order, tracking number, city' }}
      actions={<a href="/notifications" className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold">Inbox{unread > 0 && <span className="ml-1.5 rounded-full bg-electric px-1.5 text-navy">{unread}</span>}</a>}>
      {children}
    </ErpShell>
  );
}
