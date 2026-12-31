import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { afterSignIn, LIVE_APPS } from '@/components/erp/modules';
import { activeHref } from '@/components/erp/nav-links';

describe('Madvert apps', () => {
  it('gives every live app its own name, address and colour', () => {
    const css = readFileSync('src/app/globals.css', 'utf8');
    expect(new Set(LIVE_APPS.map((a) => a.name)).size).toBe(LIVE_APPS.length);
    expect(new Set(LIVE_APPS.map((a) => a.href)).size).toBe(LIVE_APPS.length);
    const colours = LIVE_APPS.filter((a) => a.key !== 'executive').map((a) => css.match(new RegExp(`\\[data-app="${a.key}"\\] \\{ --app-accent: (#\\w{6})`))?.[1]);
    expect(colours).not.toContain(undefined);
    expect(new Set(colours).size).toBe(colours.length);
    for (const a of LIVE_APPS) expect(a.purpose && a.about, a.key).toBeTruthy();
  });

  it('opens the apps screen after sign-in unless a page was asked for', () => {
    expect(afterSignIn('/')).toBe('/apps');
    expect(afterSignIn('')).toBe('/apps');
    expect(afterSignIn('/profit/reports')).toBe('/profit/reports');
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example']) expect(afterSignIn(bad)).toBe('/apps');
  });
});

describe('left menu', () => {
  const hrefs = ['/profit', '/profit/reports', '/shipments', '/shipments?view=delivered', '/profit#x'];
  it('marks the open page, or the closest parent page', () => {
    expect(activeHref(hrefs, '/profit', '/profit', '')).toBe('/profit');
    expect(activeHref(hrefs, '/profit', '/shipments', 'view=delivered')).toBe('/shipments?view=delivered');
    expect(activeHref(hrefs, '/profit', '/shipments', 'view=other')).toBe('/shipments');
    expect(activeHref(hrefs, '/profit', '/profit/reports/2026', '')).toBe('/profit/reports');
  });
  it('marks nothing rather than the home page for a page outside the menu', () => {
    expect(activeHref(hrefs, '/profit', '/profit/other', '')).toBeNull();
    expect(activeHref(hrefs, '/profit', '/shipments-old', '')).toBeNull();
  });
});
