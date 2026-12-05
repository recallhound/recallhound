// Site-wide settings. Ads stay off until ADSENSE_CLIENT is set (after Google approves the site).
export default {
  origin: process.env.SITE_ORIGIN || 'https://recallbeagle.com',
  name: 'RecallBeagle',
  contactEmail: process.env.CONTACT_EMAIL || 'hello@recallbeagle.com',
  adsenseClient: process.env.ADSENSE_CLIENT || '', // e.g. ca-pub-1234567890123456
  adSlotDetail: process.env.ADSENSE_SLOT_DETAIL || '',
  adSlotList: process.env.ADSENSE_SLOT_LIST || '',
  // Cloudflare Web Analytics beacon token (public by design; no cookies). Empty = no counter.
  cfAnalyticsToken: process.env.CF_ANALYTICS_TOKEN ?? 'd4778cea1c9c434baea5112d9805da1c',
  pageSize: 50,
  // IndexNow key (public by design): published as /<key>.txt; scripts/indexnow.py uses the same value in the workflow.
  indexNowKey: 'c58f74e3949f48ec30c262e7faf96559',
};
