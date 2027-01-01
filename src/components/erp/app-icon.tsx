import { Boxes, Aperture, Building2, FlaskConical, LayoutDashboard, Megaphone, Truck, Users, Wallet, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

const ICONS: Record<string, LucideIcon> = {
  executive: LayoutDashboard, finance: Wallet, supply: Boxes, marketing: Megaphone, lens: Aperture, customers: Users, research: FlaskConical, logistics: Truck, company: Building2,
};

/** An app's icon on its own colour. The colour comes from `data-app` (globals.css). */
export function AppIcon({ app, className }: { app: string; className?: string }) {
  const Icon = ICONS[app] ?? LayoutDashboard;
  return <span data-app={app} aria-hidden className={cn('grid size-9 shrink-0 place-items-center rounded-xl fill-accent shadow-sm', className)}><Icon className="size-[55%]" strokeWidth={2} /></span>;
}
