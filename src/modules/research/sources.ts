/**
 * Research source registry (docs/research/RESEARCH_SOURCE_REGISTRY.md). One entry per source the department may use,
 * with what is officially available as last checked, how we use it today, and what is needed to go further.
 *
 * Rules: nothing here is "connected" until an authenticated call succeeds and research.source_status says so. Where no
 * suitable official API exists, the source is manual-only: a person researches it in a browser and records what they
 * saw (with URL and date) or imports an export. No scraping behind logins, no CAPTCHA bypass, no access workarounds.
 */
export type Availability = 'official_api' | 'limited_api' | 'no_general_api' | 'internal';
export type DefaultMode = 'manual_only' | 'awaiting_credentials';
export interface SourceDef {
  key: string; name: string; group: 'Search & demand' | 'Marketplaces' | 'Advertising' | 'Social & community' | 'Sourcing' | 'Internal' | 'Web';
  availability: Availability; officialNote: string; docs?: string; checkedOn: string; mode: DefaultMode;
  useToday: string; nextStep: string; env?: string[];
}
const CHECKED = '2026-12-15';

export const SOURCES: SourceDef[] = [
  { key: 'google_trends', name: 'Google Trends', group: 'Search & demand', availability: 'limited_api', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'Google announced an official Trends API in alpha (July 2025) with early access by application only.', docs: 'https://developers.google.com/search/apis/trends',
    useToday: 'Export CSV from trends.google.com and save it as demand evidence (link, date, region, time range).', nextStep: 'Apply for the alpha; build the adapter only from the API documentation Google provides with access.' },
  { key: 'google_keyword_planner', name: 'Google Keyword Planner', group: 'Search & demand', availability: 'official_api', checkedOn: CHECKED, mode: 'awaiting_credentials',
    officialNote: 'Keyword ideas and historical metrics are available through the Google Ads API (KeywordPlanIdeaService) with a developer token and an Ads account.', docs: 'https://developers.google.com/google-ads/api/docs/keyword-planning/generate-keyword-ideas',
    useToday: 'Export keyword ideas from Keyword Planner and import them as demand evidence. Volumes are Google ranges/estimates and are labelled as such.', nextStep: 'Reuse the Google Ads connection planned in Madvert Growth (developer token approval required).', env: ['GOOGLE_ADS_DEVELOPER_TOKEN'] },
  { key: 'google_search', name: 'Google Search', group: 'Search & demand', availability: 'limited_api', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'The Custom Search JSON API is closed to new customers and Google has announced it ends on 1 January 2027. No general replacement for new projects.', docs: 'https://developers.google.com/custom-search/v1/overview',
    useToday: 'Search manually and save result pages as evidence (URL + date). Research agents may use an authorised search tool from the AI provider instead.', nextStep: 'None planned; use the agent provider\'s web search tool where enabled.' },
  { key: 'google_shopping', name: 'Google Shopping', group: 'Search & demand', availability: 'no_general_api', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'Merchant Center APIs cover your own products only; there is no official API for other merchants\' Shopping listings.',
    useToday: 'Record observed competitor prices manually in the Pricing Monitor (URL + date).', nextStep: 'Consider a permitted third-party data provider after reviewing its terms.' },
  { key: 'amazon', name: 'Amazon listings and reviews', group: 'Marketplaces', availability: 'limited_api', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'Product Advertising API 5.0 is being replaced by the Creators API for Associates (eligibility rules apply); neither returns review text.', docs: 'https://affiliate-program.amazon.com/creatorsapi/docs/en-us/paapiv5-deprecation',
    useToday: 'Record listings and paste representative public reviews (no reviewer names) with the listing URL and date.', nextStep: 'Only if the brand qualifies as an Associate: Creators API for listing metadata.' },
  { key: 'daraz', name: 'Daraz', group: 'Marketplaces', availability: 'no_general_api', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'The Daraz Open Platform is for sellers managing their own shop; it does not provide other sellers\' listings or reviews.',
    useToday: 'Manual observations of listings, prices and reviews with URL and date.', nextStep: 'If Earthly Elementals sells on Daraz, connect the seller account for our own reviews.' },
  { key: 'meta_ad_library', name: 'Meta Ad Library', group: 'Advertising', availability: 'limited_api', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'The Ad Library API returns social-issue/political ads globally and ads delivered to the EU; commercial ads shown only in Pakistan or the GCC are visible in the web library but not via the API.', docs: 'https://www.facebook.com/ads/library/api',
    useToday: 'Browse facebook.com/ads/library and save ad links and screenshots in Advertisement Research.', nextStep: 'API only helps for EU-delivered ads; requires identity confirmation and an access token.' },
  { key: 'tiktok_creative_center', name: 'TikTok Creative Center', group: 'Advertising', availability: 'no_general_api', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'Creative Center is a web tool without a general public API. TikTok\'s Commercial Content API covers ads shown in Europe for approved users.',
    useToday: 'Browse Creative Center and record trends, hooks and ad links manually.', nextStep: 'None for Pakistan/GCC ads.' },
  { key: 'youtube', name: 'YouTube', group: 'Social & community', availability: 'official_api', checkedOn: CHECKED, mode: 'awaiting_credentials',
    officialNote: 'YouTube Data API v3 supports search and public video/comment metadata with an API key and daily quota.', docs: 'https://developers.google.com/youtube/v3',
    useToday: 'Save video links and representative public comments manually.', nextStep: 'Add a YouTube API key (server-side) and build a read-only adapter from the official docs.', env: ['YOUTUBE_API_KEY'] },
  { key: 'reddit', name: 'Reddit', group: 'Social & community', availability: 'limited_api', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'The Reddit Data API requires registration and agreement to its terms; commercial use needs Reddit\'s approval.', docs: 'https://redditinc.com/policies/data-api-terms',
    useToday: 'Record discussion links and short excerpts (no usernames) as voice-of-customer observations.', nextStep: 'Apply for commercial access if review mining from Reddit becomes important.' },
  { key: 'public_social', name: 'Public social media content', group: 'Social & community', availability: 'no_general_api', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'Instagram/Facebook/TikTok APIs give access to your own accounts; other accounts\' content is not available for research through them.',
    useToday: 'Manual observations with links. No personal data about commenters.', nextStep: '—' },
  { key: 'competitor_websites', name: 'Public competitor websites', group: 'Web', availability: 'internal', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'Public pages can be checked by a polite collector that obeys robots.txt, stores a hash, title and visible prices only, and never logs in.',
    useToday: 'Watchlist snapshots (Competitor Monitoring) plus manual observations.', nextStep: 'Enable the watchlist collector schedule in Research settings.' },
  { key: 'alibaba', name: 'Alibaba', group: 'Sourcing', availability: 'no_general_api', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'No general public product-search API for buyers.', useToday: 'Record supplier candidates with listing URLs; contact only after approval.', nextStep: '—' },
  { key: 'research_providers', name: 'Authorised product research providers', group: 'Web', availability: 'limited_api', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'Third-party tools (sales estimators, ad intelligence) are subscriptions with their own terms; their figures are estimates.',
    useToday: 'Import exports; every figure is stored with reliability "third-party estimate".', nextStep: 'Choose a provider, review terms, then add an adapter.' },
  { key: 'surveys', name: 'Customer surveys', group: 'Internal', availability: 'internal', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'Our own survey exports (Google Forms, Typeform…) with consent.', useToday: 'CSV import into Voice of Customer (internal scope).', nextStep: '—' },
  { key: 'shopify_internal', name: 'Our Shopify data', group: 'Internal', availability: 'internal', checkedOn: CHECKED, mode: 'manual_only',
    officialNote: 'Orders and products come from the existing Shopify connection (Madvert Track / core.stores). Product reviews live in the review app, not Shopify core.',
    useToday: 'Review exports from the review app are imported into Voice of Customer (internal scope).', nextStep: 'Connect the review app\'s official API once chosen.' },
];
export const sourceByKey = (k: string) => SOURCES.find((s) => s.key === k);
export const AVAILABILITY_LABEL: Record<Availability, string> = { official_api: 'Official API', limited_api: 'Limited / restricted API', no_general_api: 'No general API', internal: 'Internal / own data' };
