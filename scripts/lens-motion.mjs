// Turns saved Motion "get_inspo_creatives" results into Lens collector batches and sends them.
//   LENS_KEY=lens_… node scripts/lens-motion.mjs <https://app> <YYYY-MM-DD today> <result.json>…
// A file holding every running ad of its brand may be passed as complete:<file>; only then are missing ads marked stopped.
import fs from 'node:fs';

const [app, asOf, ...files] = process.argv.slice(2);
if (!process.env.LENS_KEY || !app || !asOf || !files.length) { console.error('usage: LENS_KEY=… node scripts/lens-motion.mjs <app> <date> <file>…'); process.exit(1); }
const day = (v) => (v ? String(v).slice(0, 10) : undefined);
const FORMAT = { image: 'image', video: 'video', carousel: 'carousel' };
for (const arg of files) {
  const complete = arg.startsWith('complete:'), json = JSON.parse(fs.readFileSync(arg.replace(/^complete:/, ''), 'utf8'));
  for (const b of json.data) {
    const d = b.brandDetails, ads = b.creatives.filter((c) => c.creativeDetails?.platformId && c.creativeDetails.launchDate).map((c) => {
      const x = c.creativeDetails, format = FORMAT[c.creativeAssetFormat] ?? 'other', active = x.status === 'active', partner = c.brandedContentPage?.name ?? c.brandedContentPage?.pageName;
      return { id: String(x.platformId), format, status: active ? 'active' : 'inactive', launchedOn: day(x.launchDate), pausedOn: active ? undefined : day(x.pauseDate), seenOn: active ? new Date(Date.parse(day(x.launchDate)) + (Math.max(x.daysActive || 1, 1) - 1) * 86400000).toISOString().slice(0, 10) : undefined, rank: active && x.impressionRank > 0 ? x.impressionRank : undefined,
        headline: x.headline, text: x.primaryCopy, cta: x.CTA, landingUrl: x.landingPageUrl, mediaUrl: c.creativeFile?.fileUrl, thumbUrl: c.creativeFile?.thumbnailUrl, partner };
    });
    // Motion's "days active" shows the last day it saw each running ad; the newest of them is how far its data goes.
    const through = ads.map((a) => a.seenOn).filter(Boolean).sort().at(-1) ?? asOf;
    const activeIds = complete ? ads.filter((a) => a.status === 'active').map((a) => a.id) : undefined;
    const competitor = { pageId: String(d.platformId), name: d.name, logoUrl: d.logoUrl, followers: d.totalFollowersCount };
    for (let i = 0; i < Math.max(ads.length, 1); i += 200) {
      const last = i + 200 >= ads.length;
      const r = await fetch(`${app}/api/lens/ingest`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.LENS_KEY}` }, body: JSON.stringify({ kind: 'competitor', source: 'Motion', asOf: through, competitor, ads: ads.slice(i, i + 200), ...(last && activeIds ? { activeIds } : {}) }) });
      const out = await r.text();
      (r.ok ? console.log : console.error)(d.name, i, r.status, out);
      if (!r.ok) process.exit(1);
    }
  }
}
