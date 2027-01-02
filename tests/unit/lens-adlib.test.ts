import { describe, expect, it } from 'vitest';
import { scrapeCreators, toAd } from '@/modules/lens/adlib';
import { sentences } from '@/modules/lens/refresh';
import { mp4Seconds, videoSeconds } from '@/modules/lens/video-length';
import example from './adlib-example.json';

const json = (b: object, status = 200) => new Response(JSON.stringify(b), { status });
describe('Ad Library source', () => {
  it('reads the published example', () => {
    expect(toAd(example, '2025-06-20', 1)!.ad).toMatchObject({ id: '1212560900568826', format: 'video', status: 'active', launchedOn: '2025-06-17', seenOn: '2025-06-20', rank: 1, headline: 'Look de invierno activado', cta: 'Learn more', mediaUrl: 'https://video.xx.fbcdn.net/video_sd_url', thumbUrl: 'https://video.xx.fbcdn.net/video_preview_image_url' });
    expect(toAd({ nope: 1 }, '2025-06-20', 1)).toBeNull();
  });
  it('uses the cards of a carousel and skips catalogue placeholders', () => {
    const s = { ...example.snapshot, body: { text: '{{product.brand}}' }, title: '{{product.name}}', videos: [], display_format: 'CAROUSEL', cards: [{ title: 'One', body: 'Real words', resized_image_url: 'https://a.fbcdn.net/1.jpg' }, { title: 'Two' }] };
    expect(toAd({ ...example, snapshot: s }, '2025-06-20', 2)!.ad).toMatchObject({ format: 'carousel', headline: 'One', text: 'Real words', mediaUrl: 'https://a.fbcdn.net/1.jpg' });
  });
  it('follows the cursor, counts credits and knows when a list is not complete', async () => {
    const seen: string[] = [], f = (async (u: string, o: RequestInit) => { seen.push(`${o.method} ${new URL(u).pathname}`); expect(u).not.toContain('KEY'); return json({ credits_charged: 1, results: [{ ...example, ad_archive_id: `90000${seen.length}` }], cursor: seen.length < 3 ? `c${seen.length}` : null }); }) as typeof fetch;
    expect(await scrapeCreators('KEY', { fetch: f }).brandAds('1', '2025-06-20')).toMatchObject({ complete: true, credits: 3, name: 'Nike', ads: [{ rank: 1 }, { rank: 2 }, { rank: 3 }] });
    expect(seen).toEqual(['GET', 'POST', 'POST'].map((m) => `${m} /v1/facebook/adLibrary/company/ads`));
    seen.length = 0; expect(await scrapeCreators('KEY', { fetch: f, pages: 2 }).brandAds('1', '2025-06-20')).toMatchObject({ complete: false });
  });
  it('explains a refused key and used-up credits, and never picks between two pages of one name', async () => {
    const at = (status: number, b: object = {}) => scrapeCreators('KEY', { fetch: (async () => json(b, status)) as typeof fetch });
    await expect(at(401).balance()).rejects.toMatchObject({ kind: 'key' }); await expect(at(402).balance()).rejects.toMatchObject({ kind: 'credits' });
    expect(await at(200, { searchResults: [{ page_id: '11111', name: 'Xara' }, { page_id: '22222', name: 'xara' }] }).findPage('Xara')).toMatchObject({ page: null });
    expect(await at(200, { searchResults: [{ page_id: '11111', name: 'Xara' }, { page_id: '22222', name: 'Xara Foods' }] }).findPage('xara')).toMatchObject({ page: { id: '11111' } });
  });
  it('reads a video length from the header and only from known hosts', async () => {
    const b = Buffer.alloc(60); b.write('mvhd', 10); b.writeUInt32BE(1000, 26); b.writeUInt32BE(15250, 30);
    expect(mp4Seconds(b)).toBe(15.3); expect(mp4Seconds(Buffer.alloc(60))).toBeNull();
    expect(await videoSeconds('https://evil.example/fbcdn.net/a.mp4', (async () => { throw new Error('called'); }) as typeof fetch)).toBeNull();
  });
  it('splits a transcript without losing words', () => { const t = 'Salam doston. Kya haal hai? ' + 'lafz '.repeat(200); expect(sentences(t).map((x) => x.t).join(' ').replace(/\s+/g, '')).toBe(t.replace(/\s+/g, '')); });
});
