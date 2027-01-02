import type { NavIcon } from '@/components/lens/sidebar';
export interface LensNav { group: string; items: { label: string; href: string; icon: NavIcon }[] }
export const LENS_NAV: LensNav[] = [
  { group: 'Start', items: [{ label: 'Home', href: '/lens', icon: 'home' }, { label: 'What to do next', href: '/lens/insights', icon: 'spark' }] },
  { group: 'Your ads', items: [{ label: 'Reports', href: '/lens/reports', icon: 'chart' }, { label: 'Top creatives', href: '/lens/creatives', icon: 'trophy' }, { label: 'New launches', href: '/lens/launches', icon: 'rocket' }, { label: 'Leaderboard', href: '/lens/leaderboard', icon: 'medal' }] },
  { group: 'Discover', items: [{ label: 'Trending', href: '/lens/trending', icon: 'flame' }, { label: 'Discover ads', href: '/lens/discover', icon: 'search' }, { label: 'Creators', href: '/lens/creators', icon: 'users' }] },
  { group: 'Competitors', items: [{ label: 'Brands', href: '/lens/competitors', icon: 'target' }, { label: 'Message gaps', href: '/lens/gaps', icon: 'grid' }, { label: 'Boards', href: '/lens/boards', icon: 'board' }] },
  { group: 'Create', items: [{ label: 'Creative briefs', href: '/lens/briefs', icon: 'pen' }, { label: 'Production', href: '/lens/production', icon: 'film' }] },
  { group: 'Setup', items: [{ label: 'Ad accounts', href: '/lens/connect', icon: 'plug' }, { label: 'Team', href: '/lens/team', icon: 'key' }, { label: 'Settings', href: '/lens/settings', icon: 'sliders' }, { label: 'My password', href: '/lens/account', icon: 'lock' }] },
];
/** Shown instead of LENS_NAV while the agency looks at all its companies. */
export const AGENCY_NAV: LensNav[] = [{ group: 'Agency', items: [{ label: 'Clients', href: '/lens/agency', icon: 'folder' }, { label: 'Ad credits', href: '/lens/agency/credits', icon: 'coins' }] }];
