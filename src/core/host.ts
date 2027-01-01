/** analytics.<domain> shows Madvert Analytics only as a front door; access rules are the same on every address. */
export const isAnalyticsHost = (host: string | null | undefined) => /^analytics\./i.test(host ?? '');
