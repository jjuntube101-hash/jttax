// Check the published HTML, including the routes that also need to work without JavaScript.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const base = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(base, file), 'utf8');
const origin = 'https://www.jttax.co.kr';
const sitemap = read('sitemap.xml');
const pages = [
  'index.html', 'customer.html', 'partner.html',
  'moving-budget.html', 'next-appointment.html',
];
const canon = file => '/note/' + (file === 'index.html' ? '' : file);
const hub = read('note/index.html');
const analytics = read('note/analytics.js');

function entry(pathname, host = origin, privateMode = false) {
  const scripts = [];
  const win = {};
  const dom = {
    title: '제이티 노트',
    referrer: 'https://example.com/visitor/private?data=redacted',
    addEventListener() {},
    createElement() { return {}; },
    head: {append(el) { scripts.push(el); }},
  };
  vm.runInNewContext(analytics, {
    window: win, document: dom, navigator: {globalPrivacyControl:privateMode},
    location: new URL(pathname + '?private=redacted#private', host), URL, URLSearchParams
  });
  return {count:scripts.length, events:win.dataLayer || []};
}

for (const name of pages) {
  const address = canon(name);
  const html = read('note/' + name);
  const url = origin + address;
  assert.equal(html.split('<h1').length - 1, 1, name);
  assert(html.includes('rel="canonical" href="' + url + '"'), name);
  assert.equal(sitemap.split('<loc>' + url + '</loc>').length - 1, 1, name);
  assert(!/noindex/i.test(html), name);
  assert(!/사무소|수첩|가족 비교|신고 맡기기/.test(html), name);
  const preview = html.match(/property="og:image" content="([^"]+)"/)[1];
  assert(preview.startsWith(origin + '/note/img/'), name);
  const structured = JSON.parse(html.match(/type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(structured.url, url);
  assert.equal(structured.image, preview);
  assert.equal(structured.publisher['@id'], origin + '/#organization');
  assert(html.includes('name="twitter:image" content="' + preview + '"'));
  assert(html.includes('광고 담당 세무사'), name);
  if (name !== 'index.html') assert(hub.includes('href="' + name + '"'), name);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, name + ' duplicate fragment');
  for (const m of html.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
    const dest = new URL(m[1], url);
    if (dest.origin !== origin) continue;
    const file = dest.pathname.substring(1) + (dest.pathname.endsWith('/') ? 'index.html' : '');
    assert(fs.existsSync(path.join(base,file)), file);
    if (dest.pathname.startsWith('/note/') && dest.hash) {
      assert(read(file).includes('id="' + dest.hash.slice(1) + '"'), m[1]);
    }
  }
  const live = entry(address);
  assert.equal(live.count, 1, address);
  const views = live.events.filter(e => e[1] === 'page_view');
  assert.equal(views.length, 1, name);
  assert.equal(views[0][2].page_location, url);
  assert.equal(views[0][2].page_referrer, 'https://example.com');
  assert.equal(entry(address,origin,true).count, 0);
  assert.equal(entry(address,'http://localhost:8080').count, 0);
}
assert.equal(entry('/note/unlisted.html').count, 0);
assert(!sitemap.includes('https://note.jttax.co.kr/'));
for (const id of ['customer','partner','guides','stories']) assert(hub.includes('id="' + id + '"'));
for (const link of ['/desk/', 'https://note.jttax.co.kr/mine','https://note.jttax.co.kr/signup','https://note.jttax.co.kr/#partner']) {
  assert(hub.includes('href="' + link + '"'),link);
}
// The prerendered homepage mounts its dropdown and mobile menu in React.
const homeHeader = read('index.html').match(/<header\b[\s\S]*?<\/header>/i)[0];
for (const url of ['/note/', '/services/']) assert(homeHeader.includes('href="' + url + '"'), url);
const chrome = read('project/src/Chrome.jsx');
const mobile = chrome.match(/<nav[^>]*id="jt-mobile-menu"[\s\S]*?<\/nav>/i)[0];
for (const url of ['/desk/', '/note/']) {
  assert(mobile.includes("'" + url + "'"), url + ' mobile home navigation');
  assert(chrome.slice(0, chrome.indexOf(mobile)).includes('href="' + url + '"'), url + ' desktop home navigation');
}
for (const page of ['services/index.html','desk/index.html','insights/index.html','calculators/index.html']) {
  const html = read(page);
  const header = html.match(/<header\b[\s\S]*?<\/header>/i)[0];
  assert(header.match(/href="\/note\/"/g)?.length >= 2, page + ' desktop and mobile navigation');
  assert(header.includes('href="/desk/"'), page + ' partner inquiries');
}
for (const role of ['broker','scrivener']) {
  assert(read('desk/index.html').includes('/desk/' + role + '.html'));
}
console.log('PASS JT Note: 5 public pages, canonical & sitemap, navigation, fragments, metadata, analytics privacy');
