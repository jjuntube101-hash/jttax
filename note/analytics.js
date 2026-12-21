(() => {
  const measurementId = 'G-ETRXTFKLFE';
  const liveOrigin = 'https://www.jttax.co.kr';
  const publicPaths = ['/note/', '/note/customer.html', '/note/partner.html',
    '/note/moving-budget.html', '/note/next-appointment.html'];
  if (location.origin !== liveOrigin || !publicPaths.includes(location.pathname) ||
      window['ga-disable-' + measurementId] ||
      ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl)) return;

  const campaignParams = new URLSearchParams(location.search);
  const entry = new URL(location.pathname, liveOrigin);
  const source = campaignParams.get('utm_source');
  const medium = { naver_blog: 'organic_social', kakao_channel: 'messaging' }[source];
  const content = campaignParams.get('utm_content');
  if (typeof medium === 'string' && campaignParams.get('utm_medium') === medium &&
      campaignParams.get('utm_campaign') === 'jt_note_launch' &&
      ['customer', 'partner'].includes(content)) {
    entry.search = new URLSearchParams({
      utm_source: source, utm_medium: medium, utm_campaign: 'jt_note_launch', utm_content: content
    }).toString();
  }

  const referrer = document.referrer ? new URL(document.referrer) : null;
  const pageData = {
    page_location: entry.href,
    page_referrer: referrer && ['https:', 'http:'].includes(referrer.protocol) ? referrer.origin : '',
    page_title: document.title
  };
  /** @type {Window & {dataLayer?: IArguments[]}} */
  const analyticsWindow = window;
  const dataLayer = analyticsWindow.dataLayer = analyticsWindow.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }
  gtag('js', new Date());
  gtag('config', measurementId, {
    ...pageData,
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false
  });
  gtag('event', 'page_view', pageData);

  const callsToAction = new Map([
    ['https://note.jttax.co.kr/mine', 'customer_start'],
    ['https://note.jttax.co.kr/signup', 'partner_signup']
  ]);
  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest('a');
    if (!link) return;
    const action = callsToAction.get(link.href);
    if (action) gtag('event', 'note_cta_click', { ...pageData, note_action: action });
  });

  const tag = document.createElement('script');
  tag.async = true;
  tag.referrerPolicy = 'origin';
  tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId;
  document.head.append(tag);
})();
