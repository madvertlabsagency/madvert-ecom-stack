// Turns saved Motion "get_inspo_creatives" results into Lens collector batches and sends them.
//   LENS_KEY=lens_… node scripts/lens-motion.mjs <https://app> <YYYY-MM-DD today> <result.json>…
// Optional facts next to the ads: LENS_DURATIONS=<json {adId: seconds}>, LENS_INSPIRATION=<page ids, comma separated> for brands outside our niche.
// LENS_INDUSTRY=<json {pageId: industry}> corrects an industry the source clearly has wrong (checked by a person).
// Files of the form {"kind":"transcripts"|"public", …} are sent as they are, in parts.
// A file holding every running ad of its brand may be passed as complete:<file>; only then are missing ads marked stopped.
import fs from 'node:fs';

const [app, asOf, ...files] = process.argv.slice(2);
if (!process.env.LENS_KEY || !app || !asOf || !files.length) { console.error('usage: LENS_KEY=… node scripts/lens-motion.mjs <app> <date> <file>…'); process.exit(1); }
const day = (v) => (v ? String(v).slice(0, 10) : undefined);
const lengths = process.env.LENS_DURATIONS ? JSON.parse(fs.readFileSync(process.env.LENS_DURATIONS, 'utf8')) : {}, industry = process.env.LENS_INDUSTRY ? JSON.parse(fs.readFileSync(process.env.LENS_INDUSTRY, 'utf8')) : {}, outside = (process.env.LENS_INSPIRATION ?? '').split(',');
const send = async (label, body) => {
  const r = await fetch(`${app}/api/lens/ingest`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.LENS_KEY}` }, body: JSON.stringify(body) }), out = await r.text();
  (r.ok ? console.log : console.error)(label, r.status, out);
  if (!r.ok) process.exit(1);
};
const FORMAT = { image: 'image', video: 'video', carousel: 'carousel' };
for (const arg of files) {
  const complete = arg.startsWith('complete:'), json = JSON.parse(fs.readFileSync(arg.replace(/^complete:/, ''), 'utf8'));
  if (json.kind === 'transcripts') { for (let i = 0; i < json.items.length; i += 50) await send('transcripts', { ...json, items: json.items.slice(i, i + 50) }); continue; }
  if (json.kind === 'public') { await send('public', json); continue; }
  for (const b of json.data) {
    const d = b.brandDetails, ads = b.creatives.filter((c) => c.creativeDetails?.platformId && c.creativeDetails.launchDate).map((c) => {
      const x = c.creativeDetails, format = FORMAT[c.creativeAssetFormat] ?? 'other', active = x.status === 'active', both = c.brandedContentPage, creator = both && c.page?.name && c.page.name !== d.name ? c.page.name : undefined;
      return { id: String(x.platformId), format, status: active ? 'active' : 'inactive', launchedOn: day(x.launchDate), pausedOn: active ? undefined : day(x.pauseDate), seenOn: active ? new Date(Date.parse(day(x.launchDate)) + (Math.max(x.daysActive || 1, 1) - 1) * 86400000).toISOString().slice(0, 10) : undefined, rank: active && x.impressionRank > 0 ? x.impressionRank : undefined,
        headline: x.headline, text: x.primaryCopy, cta: x.CTA, landingUrl: x.landingPageUrl, mediaUrl: c.creativeFile?.fileUrl, thumbUrl: c.creativeFile?.thumbnailUrl, creator, sourceRef: c._id, durationS: lengths[x.platformId] || undefined };
    });
    // Motion's "days active" shows the last day it saw each running ad; the newest of them is how far its data goes.
    const through = ads.map((a) => a.seenOn).filter(Boolean).sort().at(-1) ?? asOf;
    const activeIds = complete ? ads.filter((a) => a.status === 'active').map((a) => a.id) : undefined;
    const competitor = { pageId: String(d.platformId), name: d.name, logoUrl: d.logoUrl, followers: d.totalFollowersCount, domain: d.domain, industry: industry[d.platformId] ?? d.industry, motionId: d._id ?? d.id, kind: outside.includes(String(d.platformId)) ? 'inspiration' : 'competitor' };
    for (let i = 0; i < Math.max(ads.length, 1); i += 200) {
      const last = i + 200 >= ads.length;
      await send(`${d.name} ${i}`, { kind: 'competitor', source: 'Motion', asOf: through, competitor, ads: ads.slice(i, i + 200), ...(last && activeIds ? { activeIds } : {}) });
    }
  }
}
