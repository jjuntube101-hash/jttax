// project/calculators/build-calculators.mjs
//
// 계산기 SEO 랜딩 페이지 자동 생성 — Node.js 18+
//
// 사용법:  node project/calculators/build-calculators.mjs
//
// calculators.data.mjs(계산기 정의)를 읽어:
//   1. /calculators/<slug>.html 정적 SEO 페이지 생성 (검색봇이 읽는 진짜 HTML)
//      - 제목·설명·핵심개념·FAQ가 초기 HTML에 들어감 → 구글·네이버·다음 색인 가능
//      - JSON-LD(SoftwareApplication + FAQPage + BreadcrumbList)
//      - "지금 계산하기 →" 버튼 = SPA 계산기 딥링크(/#/report/<sub>)
//   2. 루트 sitemap.xml 갱신 (공유 모듈 — 인사이트+계산기 자동 열거)

import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { insightSlug } from '../_shared/insight-slug.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CALCULATORS } from './calculators.data.mjs';
import { vatQuick } from './vat-quick.mjs';
import { guides } from './calculator-guides.mjs';
import { writeSitemap } from '../_shared/build-sitemap.mjs';
import { GA_HEAD_SNIPPET } from '../_shared/ga-snippet.mjs';
import { footerHtml, stylesHref, ogImageHref, faviconHtml, ORG_REF } from '../_shared/site-meta.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));   // project/calculators
const REPO_ROOT = join(__dirname, '..', '..');               // 사이트 루트
const OUT_DIR = join(REPO_ROOT, 'calculators');
const SITE = 'https://www.jttax.co.kr';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inputGuide(c) {
  const [question, inputs, result] = guides.get(c.sub);
  return `<section id="input-guide" aria-labelledby="guide-heading" style="margin:24px 0;line-height:1.7"><h2 id="guide-heading" style="font-size:19px;margin:0 0 8px">${esc(question)}</h2><p><strong>준비할 자료:</strong> ${esc(inputs)}</p><p>${esc(result)}</p></section>`;
}

function renderCalcPage(c) {
  const url = `${SITE}/calculators/${c.slug}.html`;
  const appUrl = `/#/report/${c.sub}`;
  const fullTitle = `${c.metaTitle} | 제이티 세무법인`;

  const faqLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: (c.faq || []).map(f => ({
      '@type': 'Question', name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };
  const appLd = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: c.h1,
    url,
    applicationCategory: 'FinanceApplication',
    operatingSystem: 'Web',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW' },
    provider: ORG_REF,   // 회사 @id 하나로 묶는다 (261031 SEO 2-4)
    description: c.metaDesc,
    image: ogImageHref(),
  };
  const crumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: '홈', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: '세금 계산기', item: `${SITE}/calculators/` },
      { '@type': 'ListItem', position: 3, name: c.h1, item: url },
    ],
  };

  const li = (arr) => (arr || []).map(x => `      <li>${esc(x)}</li>`).join('\n');
  const conceptsHtml = (c.concepts || []).map(p =>
    `      <div class="jt-cc-card"><h3>${esc(p.term)}</h3><p>${esc(p.desc)}</p></div>`
  ).join('\n');
  const faqHtml = (c.faq || []).map(f =>
    `      <div class="jt-cc-faq"><h3>${esc(f.q)}</h3><p>${esc(f.a)}</p></div>`
  ).join('\n');
  const relatedHtml = (c.related && c.related.length)
    ? `    <section class="jt-cc-sec">
      <h2>관련 세금 가이드</h2>
      <ul class="jt-cc-links">
${c.related.map(r => `        <li><a href="/insights/${r.slug}.html">${esc(r.title)} →</a></li>`).join('\n')}
      </ul>
    </section>`
    : '';
  // «다른 계산기» 칩: 데이터의 chips(주제 클러스터)가 있으면 그 순서대로, 없으면 종전처럼 앞 6개
  // — 배열 앞 6개를 그대로 자르던 종전 방식은 페이지 주제와 무관한 고정 칩을 만들었다(260830 전수감사 L3).
  //   chips 의 슬러그 오타는 조용히 빠지지 않고 빌드를 멈춘다(fail-loud).
  const chipList = (c.chips && c.chips.length)
    ? c.chips.map((s) => {
        const hit = CALCULATORS.find(o => o.slug === s);
        if (!hit) throw new Error(`[chips] ${c.slug}: 알 수 없는 슬러그 "${s}"`);
        return hit;
      })
    : CALCULATORS.filter(o => o.slug !== c.slug).slice(0, 6);
  const otherCalcs = chipList
    .map(o => `        <a class="jt-cc-chip" href="/calculators/${o.slug}.html">${esc(o.h1)}</a>`).join('\n');

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <title>${esc(fullTitle)}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${esc(c.metaDesc)}">
  <meta name="keywords" content="${esc(c.keywords)}">
  <link rel="canonical" href="${url}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${esc(fullTitle)}">
  <meta property="og:description" content="${esc(c.metaDesc)}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${ogImageHref()}">
  <meta property="og:locale" content="ko_KR">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(fullTitle)}">
  <meta name="twitter:description" content="${esc(c.metaDesc)}">
  <meta name="twitter:image" content="${ogImageHref()}">
${faviconHtml()}
  <link rel="stylesheet" href="${stylesHref()}">
${GA_HEAD_SNIPPET}
  <script type="application/ld+json">${JSON.stringify(appLd)}</script>
  <script type="application/ld+json">${JSON.stringify(faqLd)}</script>
  <script type="application/ld+json">${JSON.stringify(crumbLd)}</script>
  <style>
    .jt-cc-wrap{max-width:760px;margin:0 auto;padding:40px 24px 80px;color:#0B0B0F;}
    .jt-cc-crumb{font-size:13px;color:#888;margin-bottom:20px;}
    .jt-cc-crumb a{color:#888;text-decoration:none;}
    .jt-cc-wrap h1{font-size:30px;letter-spacing:-0.02em;margin:0 0 12px;}
    .jt-cc-lede{font-size:18px;color:#5a5a5a;line-height:1.65;margin:0 0 28px;}
    .jt-cc-cta{display:flex;gap:12px;flex-wrap:wrap;margin:0 0 8px;}
    .jt-cc-note{font-size:13px;color:#888;margin:10px 0 40px;}
    .jt-cc-sec{margin:40px 0;}
    .jt-cc-sec h2{font-size:21px;letter-spacing:-0.01em;margin:0 0 16px;padding-bottom:8px;border-bottom:1px solid rgba(0,0,0,.08);}
    .jt-cc-wrap ul{padding-left:20px;line-height:1.85;color:#333;}
    .jt-cc-grid{display:grid;gap:14px;}
    .jt-cc-card{border:1px solid rgba(0,0,0,.1);border-radius:10px;padding:16px 18px;background:#FAFAF8;}
    .jt-cc-card h3{margin:0 0 6px;font-size:16px;}
    .jt-cc-card p{margin:0;font-size:14px;color:#555;line-height:1.6;}
    .jt-cc-faq{padding:16px 0;border-bottom:1px solid rgba(0,0,0,.06);}
    .jt-cc-faq h3{margin:0 0 8px;font-size:16px;}
    .jt-cc-faq p{margin:0;font-size:15px;color:#444;line-height:1.7;}
    .jt-cc-links{list-style:none;padding:0;}
    .jt-cc-links a{color:#1a1a1a;text-decoration:none;border-bottom:1px solid rgba(0,0,0,.15);}
    .jt-cc-chips{display:flex;gap:8px;flex-wrap:wrap;}
    .jt-cc-chip{font-size:13px;border:1px solid rgba(0,0,0,.15);border-radius:999px;padding:7px 13px;text-decoration:none;color:#333;background:#fff;}
    .jt-cc-disc{margin-top:48px;padding:24px;border:1px solid rgba(0,0,0,.1);background:#FAFAF8;border-radius:10px;}
    .jt-cc-disc .l{font-family:ui-monospace,monospace;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:#999;}
    .jt-cc-disc p{font-size:13px;color:#5a5a5a;margin:8px 0 0;line-height:1.7;}
  </style>
</head>
<body style="background:#fff;">
  <header style="border-bottom:1px solid rgba(0,0,0,.08);padding:16px 24px;display:flex;align-items:center;gap:12px;">
    <a href="/" style="display:flex;align-items:center;gap:10px;text-decoration:none;color:#0B0B0F;font-weight:700;letter-spacing:-0.01em;">
      <img src="/project/assets/logo_symbol.png" width="28" alt="제이티 세무법인"/> 제이티 세무법인
    </a>
    <span style="margin-left:auto;font-size:13px;"><a href="/calculators/" style="color:#666;text-decoration:none;">← 모든 계산기</a></span>
  </header>

  <main class="jt-cc-wrap">
    <nav class="jt-cc-crumb"><a href="/">홈</a> › <a href="/calculators/">세금 계산기</a> › ${esc(c.h1)}</nav>
    <h1>${esc(c.h1)}</h1>
    <p class="jt-cc-lede">${esc(c.lede)}</p>${c.notice ? `
    <div style="border:1px solid #e5c98a;background:#FFF8EC;border-radius:10px;padding:14px 18px;margin:0 0 24px;font-size:15px;line-height:1.7;"><strong>${esc(c.notice[0])}</strong> ${esc(c.notice[1])}</div>` : ''}

    <div class="jt-cc-cta">
      ${c.sub === 'vat' ? '<a href="#vat-quick" class="jt-btn jt-btn--primary">거래 한 건 계산하기 ↓</a>\n      ' : ''}<a href="${appUrl}" class="jt-btn ${c.sub === 'vat' ? 'jt-btn--outline' : 'jt-btn--primary'}">${c.sub === 'vat' ? '신고할 부가세 예상하기 →' : '지금 계산하기 →'}</a>
      <a href="/#/booking" class="jt-btn jt-btn--outline" onclick="jtTrackCta('booking','calc_top')">세무사 상담</a>
    </div>
    <p class="jt-cc-note">${c.sub === 'vat' ? '로그인 없이 이용할 수 있습니다. 입력한 거래 금액은 전송하지 않습니다.' : '로그인 없이 이용할 수 있습니다. 계산 화면에서 내 조건에 맞는 항목을 선택하세요.'}</p>${c.sub === 'vat' ? '\n    ' + vatQuick : ''}

    ${inputGuide(c)}

    <section class="jt-cc-sec">
      <h2>이 계산기로 알 수 있는 것</h2>
      <ul>
${li(c.canDo)}
      </ul>
    </section>

    <section class="jt-cc-sec">
      <h2>이런 분께 필요합니다</h2>
      <ul>
${li(c.audience)}
      </ul>
    </section>

    <section class="jt-cc-sec">
      <h2>${esc(c.h1.replace(/\s*계산기$/, '').replace(/\s*시뮬레이터$/, ''))}, 이렇게 계산됩니다</h2>
      <ul>
${li(c.howItWorks)}
      </ul>
    </section>

    <section class="jt-cc-sec">
      <h2>꼭 알아야 할 핵심</h2>
      <div class="jt-cc-grid">
${conceptsHtml}
      </div>
    </section>

    <section class="jt-cc-sec">
      <h2>자주 묻는 질문</h2>
${faqHtml}
    </section>

    <div class="jt-cc-cta" style="margin-top:8px;">
      <a href="${appUrl}" class="jt-btn jt-btn--primary">${c.sub === 'vat' ? '신고할 부가세 예상하기' : esc(c.h1) + '로 계산하기'} →</a>
    </div>

${c.slug === 'acquisition-tax' ? `    <section class="jt-cc-sec">
      <h2>내 경우는 어디에 해당하나</h2>
      <p style="font-size:16px;line-height:1.75;color:#333;">취득한 이유(매매·증여·상속·신축·공매·재산분할)와 물건 종류, 등기 명의에 따라 확인할 것이 달라집니다. 여섯 가지 상황으로 나눠 두었으니 내 경우에 가까운 것을 골라 보세요.</p>
      <div class="jt-cc-chips" style="margin-top:12px;">
        <a class="jt-cc-chip" href="/acquisition-tax/">취득세, 내 상황부터 확인하기 →</a>
      </div>
    </section>
    <section class="jt-cc-sec">
      <h2>이미 납부하셨다면</h2>
      <p style="font-size:16px;line-height:1.75;color:#333;">이 계산기는 입력하신 값을 현재 법으로 계산합니다. 과거에 낸 금액이 계산 결과와 다르더라도, 취득일 당시의 법령·세대 판정·취득 시기·감면 신청 여부에 따라 이유가 있을 수 있어 그 차이를 그대로 더 낸 세금으로 볼 수는 없습니다. 다시 확인해 보고 싶으시면 써 주신 내용만으로 1차 재검토를 접수하실 수 있습니다. 접수 화면은 세액이나 차액을 계산하지 않고, 다시 볼 여지가 있는지 확인하는 절차이며 서류는 자문을 맡기시기로 한 뒤에 필요한 것만 받습니다.</p>
      <div class="jt-cc-chips" style="margin-top:12px;">
        <a class="jt-cc-chip" href="/#/report/acq-check">이미 낸 취득세 1차 재검토 접수 →</a>
        <a class="jt-cc-chip" href="/insights/acquisition-tax-correction-claim-deadline.html">몇 년 전에 낸 취득세도 경정청구를 할 수 있나요</a>
      </div>
    </section>` : ''}

${relatedHtml}

    <section class="jt-cc-sec">
      <h2>다른 세금 계산기</h2>
      <div class="jt-cc-chips">
${otherCalcs}
      </div>
    </section>

    <div class="jt-cc-disc">
      <div class="l">안내</div>
      <p>본 페이지와 계산기는 일반적인 정보 제공을 위한 참고 자료이며, 특정 사안에 대한 확정적 세무 자문이 아닙니다. 세법은 개별 사실관계에 따라 결과가 달라지므로, 정확한 판단은 담당 세무사와의 상담을 통해 진행하시기 바랍니다. 세율·공제 등은 현행 시행 법령 기준입니다.</p>
    </div>

    <div class="jt-cc-cta" style="margin-top:24px;">
      <a href="/#/booking" class="jt-btn jt-btn--primary" onclick="jtTrackCta('booking','calc_bottom')">상담 예약 →</a>
      <a href="https://pf.kakao.com/_CcxlJG" class="jt-btn jt-btn--outline" target="_blank" rel="noopener" onclick="jtTrackCta('kakao','calc_bottom')">카톡 상담</a>
    </div>
  </main>

${footerHtml()}
</body>
</html>`;
}

function renderIndexPage() {
  const url = `${SITE}/calculators/`;
  const groups = [
    { id: 'property', title: '부동산·상속·증여', tools: ['cgt', 'acquisition', 'property', 'comprehensive', 'inheritance', 'gift', 'burden', 'compare'] },
    { id: 'income', title: '사업·급여', tools: ['income', 'vat', 'corporate', 'insurance', 'youthstartup'] },
    { id: 'changes', title: '개정안·가상자산', tools: ['reform-cgt', 'reform-cre', 'crypto'] },
  ];
  const assigned = groups.flatMap(g => g.tools);
  if (new Set(assigned).size !== assigned.length || assigned.length !== CALCULATORS.length ||
      CALCULATORS.some(c => !assigned.includes(c.sub))) throw new Error('계산기 목록의 분류를 확인하세요.');
  const bySub = new Map(CALCULATORS.map(c => [c.sub, c]));
  const itemsLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    image: ogImageHref(),
    itemListElement: assigned.map(sub => bySub.get(sub)).map((c, i) => ({
      '@type': 'ListItem', position: i + 1, name: c.h1, url: `${SITE}/calculators/${c.slug}.html`,
    })),
  };
  const sections = groups.map(group => {
    const cards = group.tools.map(sub => bySub.get(sub)).map(c =>
    `      <a class="jt-ci-card" href="/calculators/${c.slug}.html">
        <h3>${esc(c.h1)}</h3>
        <p>${esc(guides.get(c.sub)[0])}</p>
        <p><strong>준비물</strong> · ${esc(guides.get(c.sub)[1])}</p>
        <span class="jt-ci-go">${c.paused ? '안내 보기' : '계산하기'} →</span>
      </a>`
    ).join('\n');
    return `<section class="jt-ci-group" id="${group.id}" aria-labelledby="title-${group.id}">
      <h2 id="title-${group.id}">${group.title}</h2><div class="jt-ci-grid">${cards}</div>
    </section>`;
  }).join('\n');
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <title>세금 계산기 — 양도소득세·증여세·상속세 등 | 제이티 세무법인</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="양도소득세·증여세·상속세 등 예상 세금과 4대보험을 계산하고, 개인사업자·법인 및 증여 방법별 세금을 비교해 보세요. 결과는 입력 조건에 따른 참고 자료입니다.">
  <meta name="keywords" content="세금 계산기, 양도소득세 계산기, 증여세 계산기, 상속세 계산기, 취득세 계산기, 재산세 계산기, 종합부동산세 계산기, 종합소득세 계산기, 실수령액 계산기">
  <link rel="canonical" href="${url}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="세금 계산기 — 양도소득세·증여세·상속세 등 | 제이티 세무법인">
  <meta property="og:description" content="양도소득세·증여세·상속세 등 예상 세금과 4대보험을 계산하고, 개인사업자·법인 및 증여 방법별 세금을 비교해 보세요. 결과는 입력 조건에 따른 참고 자료입니다.">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${ogImageHref()}">
  <meta property="og:locale" content="ko_KR">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="세금 계산기 — 양도소득세·증여세·상속세 등 | 제이티 세무법인">
  <meta name="twitter:description" content="양도소득세·증여세·상속세 등 예상 세금과 4대보험을 계산하고, 개인사업자·법인 및 증여 방법별 세금을 비교해 보세요. 결과는 입력 조건에 따른 참고 자료입니다.">
  <meta name="twitter:image" content="${ogImageHref()}">
${faviconHtml()}
  <link rel="stylesheet" href="${stylesHref()}">
${GA_HEAD_SNIPPET}
  <script type="application/ld+json">${JSON.stringify(itemsLd)}</script>
  <style>
    .jt-ci-wrap{max-width:860px;margin:0 auto;padding:48px 24px 80px;color:#0B0B0F;}
    .jt-ci-wrap h1{font-size:32px;letter-spacing:-0.02em;margin:0 0 12px;}
    .jt-ci-lede{font-size:18px;color:#5a5a5a;line-height:1.65;margin:0 0 36px;}
    .jt-ci-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px;}
    .jt-ci-card{display:block;border:1px solid rgba(0,0,0,.1);border-radius:12px;padding:20px;text-decoration:none;color:#0B0B0F;background:#fff;transition:box-shadow .15s,transform .15s;}
    .jt-ci-card:hover{box-shadow:0 6px 24px rgba(0,0,0,.08);transform:translateY(-2px);}
    .jt-ci-card h3{font-size:18px;margin:0 0 8px;border:0;padding:0;}
    .jt-ci-wrap [hidden]{display:none!important;}
    .jt-ci-card p{font-size:13.5px;color:#666;line-height:1.55;margin:0 0 12px;}
    .jt-ci-go{font-size:13px;color:#1a1a1a;font-weight:600;}
  </style>
</head>
<body style="background:#fff;">
  <header style="border-bottom:1px solid rgba(0,0,0,.08);padding:16px 24px;display:flex;align-items:center;gap:12px;">
    <a href="/" style="display:flex;align-items:center;gap:10px;text-decoration:none;color:#0B0B0F;font-weight:700;letter-spacing:-0.01em;">
      <img src="/project/assets/logo_symbol.png" width="28" alt="제이티 세무법인"/> 제이티 세무법인
    </a>
    <span style="margin-left:auto;font-size:13px;"><a href="/" style="color:#666;text-decoration:none;">홈 →</a></span>
  </header>
  <main class="jt-ci-wrap">
    <nav style="font-size:13px;color:#888;margin-bottom:20px;"><a href="/" style="color:#888;text-decoration:none;">홈</a> › 세금 계산기</nav>
    <h1>세금 계산기</h1>
    <p class="jt-ci-lede">세금과 4대보험 등 궁금한 항목을 골라 입력 조건에 따른 참고 결과를 확인해 보세요. 개별 사안의 판단이 필요하면 상담으로 이어갈 수 있습니다.</p>
    <nav class="jt-ci-jump" aria-label="계산기 분야">${groups.map(g => `<a href="#${g.id}">${g.title}</a>`).join('')}</nav>
    <div id="calc-finder" hidden style="margin:20px 0"><label for="calc-search"><strong>상황이나 세금 이름으로 찾기</strong></label><br>
      <input id="calc-search" type="search" placeholder="예: 영수증, 부가세, 전세보증금" style="width:100%;max-width:32em;padding:10px;font-size:16px;box-sizing:border-box">
      <span id="calc-count" role="status"></span></div>
    ${sections}
    <script>
      (() => {
        const finder = document.getElementById('calc-finder'), field = document.getElementById('calc-search');
        const norm = s => s.toLowerCase().replace(/\\s+/g,'');
        function filter() {
          const query = norm(field.value); let count = 0;
          for (const group of document.querySelectorAll('.jt-ci-group')) {
            let visible = 0;
            for (const card of group.querySelectorAll('.jt-ci-card')) {
              card.hidden = !norm(card.textContent).includes(query);
              if (!card.hidden) visible++;
            }
            group.hidden = !visible; count += visible;
            document.querySelector('.jt-ci-jump a[href="#'+group.id+'"]').hidden = !visible;
          }
          document.getElementById('calc-count').textContent = count ? '계산기 '+count+'개' : '맞는 계산기가 없습니다. 다른 말로 찾아보세요.';
        }
        finder.hidden = false; field.addEventListener('input', filter); filter();
      })();
    </script>
    <!-- 취득세 허브로 들어오는 링크 (260921) — 계산기 목록은 «계산 의도»,
         허브는 «내 경우가 어디에 해당하는지» 의도를 받는다 -->
    <p style="margin:32px 0 0;font-size:15px;line-height:1.7;color:#444;">
      취득세는 취득한 이유·물건·명의에 따라 확인할 것이 달라집니다 —
      <a href="/acquisition-tax/" style="color:#1a1a1a;border-bottom:1px solid rgba(0,0,0,.25);text-decoration:none;">취득세, 내 상황부터 확인하기 →</a>
    </p>
    <p style="margin:10px 0 0;font-size:15px;line-height:1.7;color:#444;">
      세금 주제별 해설은 <a href="/insights/" style="color:#1a1a1a;border-bottom:1px solid rgba(0,0,0,.25);text-decoration:none;">세금 가이드</a>에 모아 두었습니다.
    </p>
    <div style="margin-top:28px;display:flex;gap:12px;flex-wrap:wrap;">
      <a href="/#/report" class="jt-btn jt-btn--primary">계산기·진단 도구 보기 →</a>
      <a href="/#/booking" class="jt-btn jt-btn--outline" onclick="jtTrackCta('booking','calc_index')">세무사 상담</a>
    </div>
  </main>
${footerHtml()}
</body>
</html>`;
}

/* ⚠️ slug 는 파일 «경로»가 된다. `../index` 같은 값이면 출력 디렉터리를 탈출해
   루트 index.html(홈 SPA)까지 덮어쓴다 (260805 Codex R12 P1). 문자 집합을 강제한다. */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function assertSlug(slug, where) {
  if (!SLUG_RE.test(String(slug || ''))) {
    throw new Error(`[${where}] slug 형식 오류: ${JSON.stringify(slug)} — 소문자·숫자·하이픈만 허용합니다(경로 구분자 금지).`);
  }
  return slug;
}

/* 랜딩 HTML 이 가리키는 인사이트 글(/insights/<slug>.html)이 원고로 실제 있는가.
   템플릿에 직접 적은 링크는 slug 오타·원고 slug 변경이 빌드를 그냥 통과한다(Codex TASK-260921-012 R1-F1).
   원고(md)의 slug 집합과 대조해 없는 글을 가리키면 빌드를 멈춘다. */
function insightSlugSet() {
  const dir = join(__dirname, '..', 'insights');
  const set = new Set();
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.md') || f.startsWith('README')) continue;
    const src = readFileSync(join(dir, f), 'utf8').replace(/\r\n?/g, '\n');
    const m = src.match(/^---\n([\s\S]*?)\n---\n/);
    const sm = m && m[1].match(/^slug:\s*"?([^"\n]+)"?\s*$/m);
    set.add(insightSlug(f, sm ? sm[1].trim() : ''));
  }
  return set;
}
function assertInsightLinks(html, where, have) {
  const dead = [...html.matchAll(/href="\/insights\/([a-z0-9-]+)\.html"/g)].map((m) => m[1]).filter((s) => !have.has(s));
  if (dead.length) throw new Error(`[${where}] 원고가 없는 인사이트 글을 가리킵니다: ${[...new Set(dead)].join(', ')}`);
  return html;
}

/* 계산기 랜딩은 SPA 해시 경로와 별개로 검색봇이 읽을 수 있는 대표 URL이다.
   수기 특화 계산기(custom: true)는 이 생성기가 덮어쓰지 않으므로, 일반 생성 페이지와
   같은 색인 필수 요소를 여기서 함께 검사한다. 새 계산기를 목록에만 추가하거나, 수기
   페이지에서 canonical/구조화 데이터를 빼는 실수를 빌드 단계에서 막는다. */
function assertCalculatorDefinitions() {
  const slugs = new Set();
  const subs = new Set();
  for (const c of CALCULATORS) {
    assertSlug(c.slug, 'calculators.data.mjs');
    if (guides.get(c.sub)?.length !== 3) throw new Error('상황별 입력 안내 누락: ' + c.slug);
    if (slugs.has(c.slug)) throw new Error(`[calculators.data.mjs] 중복 slug: ${c.slug}`);
    if (!/^[a-z0-9-]+$/.test(String(c.sub || ''))) throw new Error(`[calculators.data.mjs] ${c.slug}: sub 형식 오류`);
    if (subs.has(c.sub)) throw new Error(`[calculators.data.mjs] 중복 sub: ${c.sub}`);
    for (const key of ['h1', 'metaTitle', 'metaDesc', 'lede']) {
      if (!String(c[key] || '').trim()) throw new Error(`[calculators.data.mjs] ${c.slug}: ${key}가 비어 있습니다`);
    }
    slugs.add(c.slug);
    subs.add(c.sub);
  }
}

function jsonLdTypes(html, where) {
  const found = [];
  for (const m of html.matchAll(/<script\s+type=["']application\/ld\+json["']>([\s\S]*?)<\/script>/gi)) {
    try {
      found.push(JSON.parse(m[1]));
    } catch (e) {
      throw new Error(`[${where}] JSON-LD 파싱 오류: ${e.message}`);
    }
  }
  return found;
}

function assertCalculatorLandingSeo(c, html, where) {
  const url = `${SITE}/calculators/${c.slug}.html`;
  const required = [
    [/<title>[^<]+<\/title>/i, 'title'],
    [/<meta\s+name=["']description["']\s+content=["'][^"']{20,}["']\s*\/?>/i, 'description'],
    [new RegExp(`<link\\s+rel=["']canonical["']\\s+href=["']${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']\\s*\/?>`, 'i'), 'self canonical'],
    [/<meta\s+property=["']og:url["']\s+content=["']https:\/\/www\.jttax\.co\.kr\/calculators\/[^"']+["']\s*\/?>/i, 'Open Graph URL'],
    [/<h1(?:\s[^>]*)?>[\s\S]*?<\/h1>/i, 'H1'],
    [new RegExp(`href=["']\/#\/report\/${c.closedTo || c.sub}["']`), 'calculator SPA link'],
    [/href=["']\/calculators\/["']/, 'calculator hub link'],
  ];
  for (const [pattern, label] of required) {
    if (!pattern.test(html)) throw new Error(`[${where}] ${label} 누락`);
  }
  if (/<meta\s+name=["']robots["'][^>]*\bnoindex\b/i.test(html)) {
    throw new Error(`[${where}] 색인 대상 랜딩에 noindex가 있습니다`);
  }
  const ld = jsonLdTypes(html, where);
  const app = ld.find((x) => x['@type'] === 'WebApplication');
  if (!app || app.url !== url) throw new Error(`[${where}] canonical과 일치하는 WebApplication JSON-LD가 없습니다`);
  if (!ld.some((x) => x['@type'] === 'BreadcrumbList')) throw new Error(`[${where}] BreadcrumbList JSON-LD 누락`);
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  assertCalculatorDefinitions();
  const haveInsights = insightSlugSet();
  let made = 0, kept = 0;
  for (const c of CALCULATORS) {
    // custom: true → 손으로 쓴 페이지. 덮어쓰면 연도별 비교표가 날아가므로 건드리지 않는다.
    if (c.custom) {
      const path = join(OUT_DIR, `${c.slug}.html`);
      const source = await readFile(path, 'utf8');
      // 수기 원고는 그대로 두고 표시된 안내 영역만 공통 데이터와 동기화한다.
      const region = /<!-- input-guide:start -->[\s\S]*?<!-- input-guide:end -->/;
      if (!region.test(source)) throw new Error('수기 계산기 입력 안내 영역 누락: ' + c.slug);
      const html = source.replace(region, '<!-- input-guide:start -->'+inputGuide(c)+'<!-- input-guide:end -->');
      if (source !== html) await writeFile(path, html);
      assertCalculatorLandingSeo(c, html, `calculators/${c.slug}.html`);
      kept++;
      continue;
    }
    const html = assertInsightLinks(renderCalcPage(c), `calculators/${c.slug}.html`, haveInsights);
    assertCalculatorLandingSeo(c, html, `calculators/${c.slug}.html`);
    await writeFile(join(OUT_DIR, `${c.slug}.html`), html);
    made++;
  }
  await writeFile(join(OUT_DIR, 'index.html'), renderIndexPage());
  console.log(`✓ 계산기 SEO 페이지 ${made}건 생성 + 수기 페이지 ${kept}건 보존 + 인덱스 → /calculators/`);
  const n = await writeSitemap(REPO_ROOT, SITE);
  console.log(`✓ sitemap.xml 갱신 (${n} URL)`);
}

main();
