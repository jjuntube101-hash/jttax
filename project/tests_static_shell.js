/* 정적 페이지 셸 게이트 (260808 신설 · Codex R1 반영)

   막으려는 사고 두 가지 — 둘 다 실제로 일어나 있었다.

   1) 광고 표시의무 누락 (세무사법 시행령 §33①, 본조신설 2026.6.9)
      광고에는 «사무소명 + 세무사 성명»을 표시해야 한다. SPA 푸터는 지키고 있었지만
      생성된 정적 45 장의 푸터는 `© 2026 JT TAX CORP.` 한 줄이라 둘 다 없었다.
      260711 컴플라이언스 메모가 지적했는데도 260808 까지 그대로 라이브였다.

   2) CSS 캐시가 안 깨지는 문제
      정적 페이지는 `styles.css` 를 «버전 쿼리 없이» 링크하고 있었다. CSS 를 고쳐도
      재방문자는 옛 스타일을 받는다. index.html 만 `?v=` 를 쓰고 있어 둘이 어긋났다.

   ★ 게이트가 «비어 있지» 않게 하는 세 가지 원칙
      - 대상 목록을 손으로 적지 않는다 → 데이터를 실제로 import 해서 뽑는다.
        (숫자를 박아 두면 계산기를 custom 으로 등재하는 순간 그 페이지가 조용히 빠진다.
         youthstartup 이 정확히 그 상태였다 — 라이브인데 데이터엔 없는 고아)
      - 문서 «어딘가»가 아니라 «푸터 안»을 본다. 제목·스크립트에 이름이 있어도
        푸터가 비었으면 표시의무 미충족이다.
      - 법인 정보는 SPA 정본(Data.jsx)과 대조한다. 사본끼리 맞춰 봐야 둘 다 틀리면 못 잡는다.
*/
const fs = require('fs');
const path = require('path');
const url = require('url');
const parser = require('@babel/parser');

const ROOT = path.join(__dirname, '..');

(async () => {
  const bad = [];

  /* ── 정본 값 읽기 ──────────────────────────────────────────────── */
  const meta = await import(url.pathToFileURL(path.join(__dirname, '_shared', 'site-meta.mjs')).href);

  /* SPA 정본 Data.jsx 에서 법인 정보를 읽어 사본(부팅 폴백·에러 경계·site-meta)과 대조한다.
     사본끼리 맞춰 봐야 둘 다 틀리면 못 잡으므로 «정본 한 곳»을 기준으로 삼는다. */
  const dataJsx = fs.readFileSync(path.join(ROOT, 'project', 'src', 'Data.jsx'), 'utf8');

  /** Data.jsx 가 «순수 데이터 계약»을 지키는지 검사하고, 지킬 때만 firm 값을 돌려준다.

      🔑 여기까지 오는 데 일곱 라운드가 걸렸다 (260808 Codex P2a R3~R9). 기록해 둔다 —
        ① 파일 전체 문자열 검색      → firm «밖»의 동명 키에 걸림
        ② 첫 `firm: {` 중괄호 균형   → 주석·문자열 안의 `firm: {` 에 걸림
        ③ AST 첫 매치               → 중첩 scope·재대입·중복 firm
        ④ 최상위 단일 대입 강제      → spread·중복 키가 «뒤에서 덮음»
        ⑤ spread·중복키 차단        → computed·globalThis·별칭 경유가 남음
        ⑥ **vm 으로 실제 실행**      → 값은 정확해졌지만 두 가지가 새로 생겼다:
             · `node:vm` 은 격리 경계가 아니다(Node 공식 경고). 부작용 코드가 그대로 돈다
             · 지연 콜백(`Promise.then`)은 실행 시점엔 반영 전이라 여전히 옛 값을 읽는다
        ⑦ **계약으로 전환** ← 지금. 값을 «추론»하지도 «실행»하지도 않는다.

      계약: Data.jsx 는 순수 데이터여야 한다.
        ① 최상위 문장은 `window.JT_DATA = { … }` **하나뿐**
        ② 그 값은 객체·배열·문자열·숫자·불린·null **리터럴만**
           (함수 호출·spread·계산식·템플릿·식별자 참조·computed 키 전부 금지)

      계약이 서면 지연 콜백도 별칭 재대입도 «존재할 수 없고», 실행하지 않으니 vm 위험도
      없다. 계약이 깨지면 값을 읽지 않고 실패시킨다 — 애매하면 통과가 아니라 실패다.
      (현 Data.jsx 실측: 최상위 문장 1개·비리터럴 0건) */
  function readFirmContract(src) {
    let ast;
    try { ast = parser.parse(src, { sourceType: 'script', plugins: ['jsx'], errorRecovery: true }); }
    catch (e) { return { firm: null, error: '파싱 예외' }; }
    if (ast.errors && ast.errors.length) return { firm: null, error: `문법 오류 ${ast.errors.length}건` };

    const body = ast.program.body || [];
    if (body.length !== 1) {
      return { firm: null, error: `최상위 문장이 ${body.length}개 — 순수 데이터 파일이어야 합니다(계약 위반)` };
    }
    const st = body[0];
    if (st.type !== 'ExpressionStatement' || !st.expression
      || st.expression.type !== 'AssignmentExpression' || st.expression.operator !== '=') {
      return { firm: null, error: '최상위 문장이 window.JT_DATA 대입이 아님' };
    }
    const L = st.expression.left, R = st.expression.right;
    if (!(L.type === 'MemberExpression' && !L.computed
      && L.object && L.object.type === 'Identifier' && L.object.name === 'window'
      && L.property && L.property.name === 'JT_DATA')) {
      return { firm: null, error: '좌변이 window.JT_DATA 가 아님' };
    }
    if (!R || R.type !== 'ObjectExpression') return { firm: null, error: 'JT_DATA 가 객체 리터럴이 아님' };

    /** 리터럴만 허용하며 실제 값으로 환원한다. 하나라도 어긋나면 throw. */
    const LIT = (n) => {
      if (!n) throw new Error('빈 노드');
      switch (n.type) {
        case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': return n.value;
        case 'NullLiteral': return null;
        case 'ArrayExpression':
          // 배열 hole(`[1, , 2]`)은 elements 에 null 이 들어와 값이 모호해진다
          return n.elements.map((el) => { if (!el) throw new Error('배열 hole'); return LIT(el); });
        case 'ObjectExpression': {
          /* ⚠️ 일반 `{}` 를 쓰면 `__proto__` 키가 «프로토타입을 갈아끼워» 값이 상속으로
             읽힌다 — `{firm:{__proto__:{phone:'C'}}}` 는 순수 리터럴이라 통과하면서
             firm.phone 이 'C' 로 읽힌다 (260808 Codex P2a R10 P1).
             ① 키 자체를 거부하고 ② 상속이 아예 없는 null-prototype 객체에 담는다. */
          const o = Object.create(null);
          for (const p of n.properties) {
            if (p.type !== 'ObjectProperty' || p.computed) throw new Error(`${p.type}${p.computed ? '(computed)' : ''}`);
            const k = p.key.name || p.key.value;
            if (k === '__proto__') throw new Error('__proto__ 키(프로토타입 오염)');
            if (Object.prototype.hasOwnProperty.call(o, k)) throw new Error(`중복 키 ${k}`);
            o[k] = LIT(p.value);
          }
          return o;
        }
        default: throw new Error(n.type);
      }
    };
    let data;
    try { data = LIT(R); }
    catch (e) { return { firm: null, error: `순수 리터럴이 아닌 값(${e.message})이 있어 정본을 확정할 수 없음` }; }
    // own-property 로만 확인한다 — 상속으로 생긴 값을 정본으로 읽지 않기 위해
    if (!Object.prototype.hasOwnProperty.call(data, 'firm')) return { firm: null, error: 'JT_DATA.firm 이 없음' };
    if (!data.firm || typeof data.firm !== 'object') return { firm: null, error: 'JT_DATA.firm 이 객체가 아님' };
    return { firm: data.firm, error: null };
  }


  /* ── 정본 = 계약을 지킨 Data.jsx 에서 읽은 리터럴 값 ──────────── */
  const _run = readFirmContract(dataJsx);
  if (!_run.firm) bad.push(`Data.jsx — 정본(window.JT_DATA.firm)을 읽지 못했습니다: ${_run.error}`);
  {
    /* 계약 검사 자체검증 — 「순수 데이터가 아닌 것」은 전부 거부돼야 한다.
       ⚠️ 값을 읽는 게 아니라 «읽기를 거부하는지»가 핵심이다. 계약이 성립하는 파일에서만
          값을 읽으므로, 거부만 확실하면 값의 정확성은 리터럴 환원으로 보장된다. */
    const OKSRC = "window.JT_DATA={firm:{phone:'B'}};";
    const contractCases = [
      ['순수 리터럴', OKSRC, 'B'],
      ['중첩 객체·배열', "window.JT_DATA={firm:{phone:'B',tags:['a','b'],n:1,t:true,z:null}};", 'B'],
      // ↓ 전부 «거부»돼야 한다 (null 기대)
      ['spread', "window.JT_DATA={firm:{phone:'A'},...{firm:{phone:'B'}}};", null],
      ['중복 키', "window.JT_DATA={firm:{phone:'A',phone:'B'}};", null],
      ['computed 후속 변경', OKSRC + "window['JT_DATA'].firm.phone='C';", null],
      ['globalThis 경유', OKSRC + "globalThis.JT_DATA.firm.phone='C';", null],
      ['별칭 변수 경유', OKSRC + "const f=window.JT_DATA.firm;f.phone='C';", null],
      ['Object.assign', OKSRC + "Object.assign(window.JT_DATA.firm,{phone:'C'});", null],
      ['통째 재대입', OKSRC + "window.JT_DATA={firm:{phone:'C'}};", null],
      // ↓ R9 가 제시한 지연 콜백 — 실행 기반이었다면 옛 값을 읽고 통과했을 것
      ['Promise 지연 + 별칭', OKSRC + "Promise.resolve().then(()=>{const f=window.JT_DATA.firm;f.phone='C';});", null],
      ['queueMicrotask 지연', OKSRC + "queueMicrotask(()=>{window.JT_DATA.firm.phone='C';});", null],
      ['setTimeout 조건부', OKSRC + "if(location.search)setTimeout(()=>{window.JT_DATA.firm.phone='C';},0);", null],
      ['함수 호출로 값 생성', "window.JT_DATA={firm:{phone:makePhone()}};", null],
      ['템플릿 리터럴', "window.JT_DATA={firm:{phone:`02-${x}`}};", null],
      ['식별자 참조', "window.JT_DATA={firm:{phone:PHONE}};", null],
      ['계산식', "window.JT_DATA={firm:{phone:'02-'+'554'}};", null],
      ['computed 키', "window.JT_DATA={firm:{['pho'+'ne']:'B'}};", null],
      ['JT_DATA 없음', "const x = 1;", null],
      // ↓ R10 지적 — 프로토타입 오염·비리터럴 값 유형
      ['__proto__ 오염', "window.JT_DATA={firm:{__proto__:{phone:'C'}}};", null],
      ['getter(accessor)', "window.JT_DATA={firm:{get phone(){return 'C';}}};", null],
      ['메서드 축약', "window.JT_DATA={firm:{phone(){return 'C';}}};", null],
      ['배열 hole', "window.JT_DATA={firm:{phone:'B',a:[1,,2]}};", null],
      ['배열 안 spread', "window.JT_DATA={firm:{phone:'B',a:[...[1]]}};", null],
      ['unary 음수', "window.JT_DATA={firm:{phone:'B',n:-1}};", null],
      ['정규식 리터럴', "window.JT_DATA={firm:{phone:'B',r:/x/}};", null],
      ['bigint', "window.JT_DATA={firm:{phone:'B',n:1n}};", null],
      ['undefined 식별자', "window.JT_DATA={firm:{phone:'B',u:undefined}};", null],
    ];
    for (const [label, src, want] of contractCases) {
      const r = readFirmContract(src);
      const got = r.firm ? r.firm.phone : null;
      if (got !== want) {
        bad.push(`정본 계약 자체검증 실패 — 「${label}」은 ${want === null ? '거부돼야' : `'${want}' 여야`} 하는데 '${got}'${r.error ? ` (${r.error})` : ''}`);
      }
    }
  }

  /* ⚠️ 종전엔 여기서 «구조 위생»(extractFirmProps)과 «후속 변경 탐지»(findLateMutations)를
     따로 돌렸다. 계약 검사가 그 둘을 전부 포괄한다 —
       · spread·중복 키 → 리터럴 환원에서 거부
       · 후속 부분 수정·재대입·지연 콜백 → 「최상위 문장 1개」에서 거부
     같은 개념을 두 곳에서 판정하면 규칙이 갈라지므로 계약 하나로 남긴다 (260808 R9). */
  // 정본 값은 «실행 결과»에서 읽는다 — 어떤 문법으로 쓰였든 이게 런타임 값이다
  const pickData = (key) => {
    const v = _run.firm && _run.firm[key];
    return (typeof v === 'string' && v) ? v : null;
  };
  const firmKr = pickData('nameKr');
  const rep = pickData('representative');
  /* 표시의무(시행령 §33①)의 성명은 «광고 담당 지정 소속 세무사»다 — 대표자 표기(3인 공동대표,
     260830 결재 F-3)와 개념이 다르므로 필드를 분리했다. 정적 푸터의 성명은 adAccountant 를 본다. */
  const adAcct = pickData('adAccountant');
  if (!firmKr || !rep || !adAcct) {
    bad.push('Data.jsx — nameKr / representative / adAccountant 를 읽지 못했습니다 (구조 변경?)');
  } else {
    if (meta.FIRM !== firmKr) bad.push(`site-meta.FIRM「${meta.FIRM}」≠ Data.jsx.nameKr「${firmKr}」`);
    if (!meta.TAX_ACCOUNTANT.includes(adAcct)) bad.push(`site-meta.TAX_ACCOUNTANT「${meta.TAX_ACCOUNTANT}」에 Data.jsx.adAccountant「${adAcct}」가 없습니다`);
  }
  const FIRM = firmKr || meta.FIRM;
  const NAME = adAcct || '이현준';

  /* index.html 이 자산 버전의 SSOT */
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const stylesV = /project\/src\/styles\.css\?v=(\d+)/.exec(indexHtml);
  if (!stylesV) bad.push('index.html — styles.css 의 ?v= 를 찾지 못했습니다 (구조 변경?)');
  /* 파서는 site-meta 의 것을 «재사용»한다 — 복제하면 한쪽만 보완되어 어긋난다(Codex R5) */
  const readOgTag = meta.readOgImage;
  const indexOg = readOgTag(indexHtml);
  const ogM = indexOg && /og-image\.png(?:\?v=(\d+))?/.exec(indexOg);
  const ogV = ogM ? (ogM[1] || '') : null;
  if (ogV === null) bad.push('index.html — og:image 를 찾지 못했습니다 (구조 변경?)');
  else if (ogV === '') bad.push('index.html — og:image 에 ?v= 가 없습니다 (SNS 공유 캐시가 안 깨집니다)');
  /* 공유 이미지 3필드(og:image·twitter:image·JSON-LD image)를 한 함수로 검사한다.
     index.html 과 정적 페이지에 «다른 기준»을 쓰면 그 분기가 곧 구멍이 된다(Codex R8).
     세 필드 모두 «없어도 FAIL» — 있으면 검사하는 방식은 지워 버리는 것이 우회로다. */
  const checkShareImages = (rel, html, expected) => {
    const twTag = (html.match(/<meta[^>]*>/gi) || []).find((t) => /(name|property)=["']twitter:image["']/i.test(t));
    const twUrl = twTag && (/content=["']([^"']+)["']/i.exec(twTag) || [])[1];
    if (!twUrl) bad.push(`${rel} — twitter:image 가 없습니다 (트위터·일부 메신저에서 미리보기 누락)`);
    else if (twUrl !== expected) bad.push(`${rel} — twitter:image 가 og:image 와 다릅니다 (${twUrl.slice(0, 70)})`);

    /* JSON-LD 는 «파싱해서» 본다. 문자열만 grep 하면 본문 어디에 있는 `"image"` 도
       통과하고, 깨진 JSON-LD 는 영영 안 잡힌다(Codex R7). */
    const ldBlocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
    if (ldBlocks.length === 0) { bad.push(`${rel} — JSON-LD 블록이 없습니다`); return; }
    const ldImages = [];
    for (const raw of ldBlocks) {
      let obj;
      try { obj = JSON.parse(raw); } catch (e) {
        bad.push(`${rel} — JSON-LD 가 깨졌습니다 (JSON 파싱 실패: ${String(e.message).slice(0, 60)})`);
        continue;
      }
      for (const node of Array.isArray(obj) ? obj : [obj]) {
        if (!node || typeof node.image !== 'string') continue;
        /* Person 은 인물 사진을 쓴다 (261031 SEO 2-5). 사진 폴더 안의 «실제 있는 파일»만 허용하고,
           공유 이미지 대조(og:image)에서는 뺀다. 그 밖의 노드는 지금처럼 공용 OG 와 같아야 한다. */
        if (node['@type'] === 'Person') {
          const peoplePrefix = `https://${meta.SITE_HOST}/project/assets/people/`;
          // `people/../` 같은 경로로 폴더 밖을 가리키지 못하게 URL 을 정규화한 뒤 다시 본다 (Codex R1-F1)
          let normPath = null;
          try { normPath = new URL(node.image).pathname; } catch { /* 아래에서 FAIL */ }
          const rel2 = node.image.startsWith(peoplePrefix) && normPath && normPath.startsWith('/project/assets/people/') && !/%2e|%2f|%5c/i.test(node.image)
            ? decodeURIComponent(normPath.slice(1)) : null;
          if (!rel2 || !fs.existsSync(path.join(ROOT, rel2))) bad.push(`${rel} — Person image 가 인물 사진 폴더의 실제 파일이 아닙니다: ${node.image.slice(0, 80)}`);
          else ldImages.push(null);   // «image 있음»만 표시
          continue;
        }
        ldImages.push(node.image);
      }
    }
    if (ldImages.length === 0) bad.push(`${rel} — JSON-LD 에 image 가 없습니다`);
    else {
      const off = ldImages.find((u) => u !== null && u !== expected);
      if (off) bad.push(`${rel} — JSON-LD image 가 og:image 와 다릅니다: ${off.slice(0, 80)}`);
    }
  };

  if (ogV) checkShareImages('index.html', indexHtml, indexOg);

  /* ── 검사 대상 산출 ─────────────────────────────────────────────── */
  const listHtml = (dir) => {
    const p = path.join(ROOT, dir);
    if (!fs.existsSync(p)) return [];
    return fs.readdirSync(p).filter((f) => f.endsWith('.html')).map((f) => `${dir}/${f}`);
  };

  /* 상업 랜딩(260830 신설): services/experts/about 디렉터리 + 루트 consult.html.
     생성기는 build-commercial.mjs — 여기 등록하지 않으면 신설 페이지의 푸터 표시의무·
     CSS 버전 검사가 통째로 비므로(게이트 공동), 디렉터리를 늘릴 때 이 목록도 같이 늘린다. */
  const commercialDirs = ['services', 'experts', 'about', 'acquisition-tax'];   // 260921 취득세 허브 추가
  const commercialRootSingles = ['consult.html', 'creators.html'];   // 루트 단일 페이지도 같은 셸 게이트를 받는다
  const commercialPages = [
    ...commercialDirs.flatMap((d) => listHtml(d)),
    ...commercialRootSingles.filter((f) => fs.existsSync(path.join(ROOT, f))),
  ];
  const generated = [...listHtml('insights'), ...listHtml('calculators'), ...commercialPages];
  const desk = [...listHtml('desk'), ...listHtml('property-values')];   // 261116 공시가격·기준시가 면도 수기 면

  /* custom:true = 빌더가 «덮어쓰지 않는» 수기 페이지. 정규식으로 소스를 긁지 않고
     데이터 모듈을 실제로 import 한다 — 주석 속 `custom: true` 같은 것에 걸리지 않게. */
  const calcMod = await import(url.pathToFileURL(path.join(__dirname, 'calculators', 'calculators.data.mjs')).href);
  const customSlugs = calcMod.CALCULATORS.filter((c) => c.custom).map((c) => c.slug);
  if (customSlugs.length === 0) bad.push('calculators.data.mjs — custom:true 가 하나도 없습니다 (데이터 구조 확인)');
  const handwritten = [...customSlugs.map((s) => `calculators/${s}.html`), ...desk];

  /* 수기 목록은 생성 목록에서 뺀다 — 같은 파일을 두 기준으로 재지 않는다 */
  const generatedOnly = generated.filter((f) => !handwritten.includes(f));

  /* 데이터 ↔ 산출물 대조: 소스에서 지워도 옛 HTML 이 남아 계속 배포되는 것을 막는다.
     빌더는 «생성만» 하고 지우지 않으며 sitemap 은 디렉터리를 통째로 열거하므로,
     이 대조가 없으면 죽은 페이지가 색인된 채로 남는다. */
  const postsDir = path.join(ROOT, 'project', 'insights');
  const postSlugs = fs.readdirSync(postsDir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}-.+\.md$/.test(f))
    .map((f) => f.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, ''));
  const articleImages = new Map();
  for (const file of fs.readdirSync(postsDir).filter(f => /^\d{4}-\d{2}-\d{2}-.+\.md$/.test(f))) {
    const front = (fs.readFileSync(path.join(postsDir, file), 'utf8').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/) || [])[1] || '';
    const field = key => ((front.match(new RegExp(`^${key}:\\s*(.*)$`, 'm')) || [])[1] || '').trim().replace(/^"|"$/g, '');
    const hero = field('hero');
    if (!hero) continue;
    const slug = field('slug') || file.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, '');
    if (!/^\/project\/assets\/insights\/[a-z0-9-]+\.(png|jpg|webp)$/.test(hero) || !fs.existsSync(path.join(ROOT, hero.slice(1))) || !field('heroAlt') || !field('heroCaption')) {
      bad.push(`${file} — 대표 이미지 파일·alt·캡션이 유효하지 않습니다`);
      continue;
    }
    // 공유 이미지 정본 = heroShare(있으면). hero 는 화면용 WebP 로 줄이고 공유는 원본을 쓴다 (261101 이미지 압축)
    const share = field('heroShare') || hero;
    if (!/^\/project\/assets\/insights\/[a-z0-9-]+\.(png|jpg|webp)$/.test(share) || !fs.existsSync(path.join(ROOT, share.slice(1)))) {
      bad.push(`${file} — 공유용 이미지(heroShare) 파일이 유효하지 않습니다`);
      continue;
    }
    articleImages.set(`insights/${slug}.html`, `https://${meta.SITE_HOST}${share}`);
  }
  /* index 는 원고가 아니라 «허브»다 (260921 신설) — 계산기 허브와 같은 예외 */
  listHtml('insights').map((f) => path.basename(f, '.html'))
    .filter((s) => s !== 'index' && !postSlugs.includes(s))
    .forEach((s) => bad.push(`insights/${s}.html — 대응 원고(.md)가 없습니다. 원고를 지웠다면 HTML 도 지우세요(계속 배포됩니다)`));

  const calcSlugs = calcMod.CALCULATORS.map((c) => c.slug);
  listHtml('calculators').map((f) => path.basename(f, '.html'))
    .filter((s) => s !== 'index' && !calcSlugs.includes(s))
    .forEach((s) => bad.push(`calculators/${s}.html — calculators.data.mjs 에 없는 고아 페이지입니다(허브에서 못 찾는데 색인은 됩니다). 등재하거나 삭제하세요`));

  /* 상업 랜딩도 같은 고아 대조: 데이터에서 지우면 HTML 도 지워야 한다 (sitemap 이 디렉터리를 통째 열거하므로) */
  const commMod = await import(url.pathToFileURL(path.join(__dirname, 'commercial', 'commercial.data.mjs')).href);
  const svcSlugs = commMod.SERVICES.concat(commMod.SERVICE_SUB || []).map((s) => s.slug);   // 261101 SEO 2-2 세목별 하위 면 포함
  const expSlugs = commMod.EXPERTS.map((e) => e.slug);
  if (svcSlugs.length === 0 || expSlugs.length === 0) bad.push('commercial.data.mjs — SERVICES/EXPERTS 가 비어 있습니다 (데이터 구조 확인)');
  listHtml('services').map((f) => path.basename(f, '.html'))
    .filter((s) => s !== 'index' && !svcSlugs.includes(s))
    .forEach((s) => bad.push(`services/${s}.html — commercial.data.mjs 에 없는 고아 페이지입니다. 등재하거나 삭제하세요`));
  listHtml('experts').map((f) => path.basename(f, '.html'))
    .filter((s) => s !== 'index' && !expSlugs.includes(s))
    .forEach((s) => bad.push(`experts/${s}.html — commercial.data.mjs 에 없는 고아 페이지입니다. 등재하거나 삭제하세요`));

  /* 데이터 → 산출물 «역방향» 존재 검사 (260830, 코덱스 017-R1-F2): 빌더 회귀로 데이터의
     slug 가 생성되지 않으면 위의 고아 검사(파일→데이터)로는 못 잡는다 — 반대 방향도 센다. */
  for (const sl of svcSlugs) {
    if (!fs.existsSync(path.join(ROOT, 'services', `${sl}.html`))) bad.push(`services/${sl}.html — 데이터엔 있는데 산출물이 없습니다(빌더 회귀)`);
  }
  for (const sl of expSlugs) {
    if (!fs.existsSync(path.join(ROOT, 'experts', `${sl}.html`))) bad.push(`experts/${sl}.html — 데이터엔 있는데 산출물이 없습니다(빌더 회귀)`);
  }
  for (const req of ['services/index.html', 'experts/index.html', 'about/index.html', 'consult.html', 'creators.html',
                     'acquisition-tax/index.html', 'insights/index.html']) {
    if (!fs.existsSync(path.join(ROOT, req))) bad.push(`${req} — 필수 상업 랜딩 산출물이 없습니다`);
  }

  /* sitemap ↔ 파일시스템 «집합» 대조 (260830, 코덱스 011-R1-F5 → 017-R1-F2 강화):
     개수만 세면 «한쪽에서 빠지고 다른 쪽에서 늘어난» 상쇄를 못 잡는다 — URL 집합을 양방향 비교한다. */
  {
    const SITE_URL = 'https://www.jttax.co.kr';
    const toUrl = (rel) => {
      if (!rel.includes('/')) return `${SITE_URL}/${rel}`;
      const dir = rel.slice(0, rel.indexOf('/'));
      const file = rel.slice(rel.indexOf('/') + 1);
      return file === 'index.html' ? `${SITE_URL}/${dir}/` : `${SITE_URL}/${rel}`;
    };
    /* 색인 제외 면 (261003) — 양식 제출 뒤의 완료 안내 면. sitemap 에 없어야 하고 noindex 여야 한다.
       build-sitemap.mjs 의 SITEMAP_EXCLUDE 와 같은 목록이다. 반대로, 이 목록에 없는 면이 noindex 를
       달면 그 면은 sitemap 에 실린 채 색인만 막히므로(신호 충돌) 그것도 잡는다. */
    const SITEMAP_EXCLUDE = ['desk/thanks.html', 'property-values/thanks.html'];
    const reNoindex = /<meta\b[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i;
    const allStatic = [...listHtml('insights'), ...listHtml('calculators'), ...commercialPages, ...listHtml('desk'), ...listHtml('property-values'), ...listHtml('note')];
    for (const rel of SITEMAP_EXCLUDE) {
      if (!allStatic.includes(rel)) { bad.push(`${rel} — 색인 제외 목록에 있는데 파일이 없습니다`); continue; }
      if (!reNoindex.test(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) bad.push(`${rel} — 색인 제외 면인데 <meta name="robots" content="noindex"> 가 없습니다`);
    }
    for (const rel of allStatic.filter((r) => !SITEMAP_EXCLUDE.includes(r))) {
      if (reNoindex.test(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) bad.push(`${rel} — noindex 인데 sitemap 대상입니다(색인 제외 목록에 넣거나 noindex 를 지우세요)`);
    }
    const expectedSet = new Set([`${SITE_URL}/`,
      ...allStatic.filter((r) => !SITEMAP_EXCLUDE.includes(r)).map(toUrl)]);
    const sm = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
    const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const locSet = new Set(locs);
    for (const u of expectedSet) if (!locSet.has(u)) bad.push(`sitemap.xml — 누락 URL: ${u} (파일은 있는데 sitemap 에 없습니다)`);
    for (const u of locSet) if (!expectedSet.has(u)) bad.push(`sitemap.xml — 유령 URL: ${u} (sitemap 에 있는데 파일이 없습니다)`);
  }

  /* SPA 예약 딥링크 회귀검사 (260830, 코덱스 017-R1-F1): 라우터는 «#/» 접두 해시만 인식한다
     (App.jsx JTRouter.parse). «/#booking» 류(#/ 아님)는 예약 화면이 아니라 홈으로 떨어지는
     죽은 링크 — 실제로 정적 44장이 이 상태로 라이브였다. 정적 산출물 전수에서 금지한다. */
  for (const rel of [...generated, ...desk]) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const badHash = html.match(/href="\/#(?!\/)[^"]*"/);
    if (badHash) bad.push(`${rel} — 라우터가 인식 못 하는 해시 링크 ${badHash[0]} (형식은 «/#/route» — App.jsx JTRouter 참조)`);
  }

  /* ⚠️ 이 아래 방어선 검사들의 «남은 한계» (260808 Codex P2a R4 P1):
     문자열·구조만 본다. 「렌더 오류가 났을 때 실제로 그 화면이 뜨는가」는 브라우저가
     있어야 확인된다. 260808 에 수동 실증은 마쳤다 — Data.jsx 404 → 경계 화면,
     인라인 JSX 문법 오류 → 부팅 폴백(둘 다 전화·카톡·성명 표시 확인).
     그러나 **자동 회귀는 아니다.** Playwright 도입은 Phase 2b 진입 조건으로 남은 P1 이다.
     즉 이 게이트가 못 보는 구멍은 「구조는 통과했는데 실제로는 안 뜬다」이다.

     ── SPA 최후 방어선: 에러 경계 ────────────────────────────────────
     렌더 예외 하나가 나면 React 는 트리 전체를 언마운트한다 = 백지.
     260805 에 실제로 홈이 20분간 백지였고, 그때 사이트에 전화번호조차 남지 않았다.
     계산기가 안 되는 것과 «회사에 연락할 방법이 사라지는 것»은 손해의 크기가 다르다.
     → 경계가 지워지면 조용히 그 상태로 되돌아가므로 게이트로 붙잡는다 (260808). */
  {
    /* ⚠️ 260810 번들 전환: 에러 경계는 index.html 인라인에서 project/src/App.jsx 로 옮겼다.
       (인라인이 남아 있으면 @babel/standalone 3.0MB 를 못 지운다)
       검사 «대상»만 바뀌고 검사 «내용»은 그대로다 — 경계가 지워지면 백지가 되는 건 같다. */
    const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    /* 에러 경계는 App.jsx 에 있고 부팅 폴백은 index.html 에 있다 — 대상을 «따로» 읽는다.
       한 변수로 뭉뚱그렸다가 부팅 폴백 검사가 App.jsx 를 뒤져 「#root 가 비었다」는
       거짓 실패를 냈다(260810 자기수정). */
    const app = fs.readFileSync(path.join(ROOT, 'project', 'src', 'App.jsx'), 'utf8');
    if (!/class JTErrorBoundary/.test(app)) {
      bad.push('App.jsx — JTErrorBoundary 가 없습니다. 렌더 예외 하나로 전 화면이 백지가 됩니다');
    }
    if (!/<JTErrorBoundary>[\s\S]{0,80}<App \/>/.test(app)) {
      bad.push('App.jsx — <App /> 이 JTErrorBoundary 로 감싸여 있지 않습니다(정의만 있고 적용 안 됨)');
    }
    /* 경계 화면에 «연락 수단»이 실제로 남는지 — 경계만 있고 빈 화면이면 의미가 없다.
       ⚠️ 클래스 끝을 «들여쓰기 깊이»로 찾으면 파일로 옮길 때마다 깨진다(인라인 4칸 → 파일 0칸).
       중괄호 짝을 세어 클래스 본문을 정확히 잘라낸다. */
    const eb = (() => {
      const at = app.indexOf('class JTErrorBoundary');
      if (at < 0) return '';
      const open = app.indexOf('{', at);
      if (open < 0) return '';
      let depth = 1, k = open + 1;
      while (k < app.length && depth > 0) {
        if (app[k] === '{') depth++;
        else if (app[k] === '}') depth--;
        k++;
      }
      return app.slice(at, k);
    })();
    if (!/tel:/.test(eb)) bad.push('App.jsx — 에러 경계 화면에 전화 링크가 없습니다');
    if (!/kakao/i.test(eb)) bad.push('App.jsx — 에러 경계 화면에 카카오톡 링크가 없습니다');
    /* 새 창으로 열리는 링크는 그 사실을 알려야 한다(접근성). 부팅 폴백엔 있는데 경계엔
       없어 두 화면이 어긋나 있었다 — 한쪽만 고치는 일이 반복되므로 게이트로 묶는다.
       ⚠️ 「블록 안에 (새 창) 이 하나라도 있으면 통과」로 두면, 표기 없는 _blank 링크를
       하나 더 추가해도 그냥 넘어간다 (260808 Codex P2a R4 P2). 앵커 «하나하나» 본다. */
    const checkBlankLinks = (block, label) => {
      const anchors = block.match(/<a\b[\s\S]*?<\/a>/g) || [];
      anchors.forEach((a, i) => {
        /* ⚠️ `target="_blank"` 한 표기만 보면 변형에 뚫린다 (260808 Codex P2a R5·R6 P1):
             target = "_blank"  ·  target={'_blank'}  ·  target={`_blank`}  ·  target="_BLANK"
             target={'_' + 'blank'}   ← 값이 «리터럴이 아닌» 경우는 정적으로 알 수 없다
           리터럴은 대소문자 무시로 잡고, 비리터럴 target 은 «판정 불가»이므로 fail-closed. */
        /* ⚠️ JSX 는 속성을 spread 로도 넣는다 — `<a {...{target:'_blank'}} href="…">` 는
           실제로 새 창인데 `target=` 문자열이 없어 검사를 통째로 건너뛴다
           (260808 Codex P2a R7 P1). 확신할 수 없으므로 거부한다. */
        if (/\{\s*\.\.\./.test(a)) {
          bad.push(`index.html — ${label}에 속성 spread(\`{...}\`)를 쓴 링크가 있어 새 창 여부를 판정할 수 없습니다`);
          return;
        }
        const tgt = a.match(/target\s*=\s*(\{[^}]*\}|"[^"]*"|'[^']*')/);
        if (!tgt) return;                       // target 자체가 없으면 새 창 아님
        const raw = tgt[1];
        const lit = raw.match(/^\{?\s*["'`]([^"'`]*)["'`]\s*\}?$/);
        if (!lit) {
          // 예: target={cond ? '_blank' : '_self'} — 값을 확정할 수 없으니 통과시키지 않는다
          bad.push(`index.html — ${label}에 target 값이 표현식인 링크가 있어 새 창 여부를 판정할 수 없습니다 (${raw.slice(0, 40)})`);
          return;
        }
        if (lit[1].toLowerCase() !== '_blank') return;
        if (!/\(새 창\)/.test(a)) {
          const href = (a.match(/href\s*=\s*["{]?\s*["'`]?([^"'`\s}]+)/) || [])[1] || `#${i + 1}`;
          bad.push(`index.html — ${label}의 새 창 링크에 「(새 창)」 표기가 없습니다 (${href.slice(0, 40)})`);
        }
      });
    };
    checkBlankLinks(eb, '에러 경계');
    if (!/representative/.test(eb) || !/nameKr/.test(eb)) {
      bad.push('App.jsx — 에러 경계 화면에 사무소명·세무사 성명 표기가 없습니다(§33① 표시의무)');
    }
    /* 경계 화면이 JT_DATA 에 «조건부»로 매달리면, 그 파일이 못 읽힌 것이 실패 원인일 때
       연락처가 통째로 사라진다 — 상수 폴백이 있어야 한다 (260808 Codex P2a P1). */
    if (!/F\.phone \|\| '/.test(eb)) {
      bad.push('App.jsx — 에러 경계의 연락처가 JT_DATA 에만 의존합니다(상수 폴백 없음)');
    }

    /* ── 부팅 폴백: React 가 «실행조차 못 한» 경우의 최후 방어 ──────────
       에러 경계는 React 가 도는 뒤의 예외만 잡는다. 260805 실사고는 그 이전이었다 —
       JSX 문법 오류로 Babel 이 스크립트를 통째로 거부해 경계 코드도 죽었고, 홈이
       20분간 완전한 백지였다(전화번호조차 없었다). CDN 장애·번들 404 도 같은 결과다.
       → #root 안에 «자바스크립트 없이도 남는» HTML 을 둔다. React 마운트 시 교체된다. */
    /* ⚠️ 닫는 태그 짝(`</div></div>`)으로 잘라내면 폴백의 «태그를 바꾸는 순간» 게이트가
       거짓 실패한다(실제로 <div>→<main> 시맨틱 개선에서 4건 오탐). 검사 의도는
       «#root 안에 내용이 있는가»이므로, 여는 태그부터 다음 <script> 앞까지로 잡는다. */
    const rootStart = idx.indexOf('<div id="root">');
    const rootEnd = idx.indexOf('<script', rootStart);
    const rootBlock = (rootStart >= 0 && rootEnd > rootStart)
      ? idx.slice(rootStart + '<div id="root">'.length, rootEnd) : '';
    if (rootBlock.trim().length < 100) {
      bad.push('index.html — #root 가 비어 있습니다. 스크립트가 실행되지 않으면 백지가 됩니다(부팅 폴백 필요)');
    } else {
      if (!/tel:02-554-6405/.test(rootBlock)) bad.push('index.html — 부팅 폴백에 전화 링크가 없습니다');
      if (!/pf\.kakao\.com/.test(rootBlock)) bad.push('index.html — 부팅 폴백에 카카오톡 링크가 없습니다');
      if (!/제이티 세무법인/.test(rootBlock) || !/이현준/.test(rootBlock)) {
        bad.push('index.html — 부팅 폴백에 사무소명·세무사 성명이 없습니다(§33① 표시의무)');
      }
      // JT_DATA 를 참조하면 «그 파일을 못 읽은 상황»에서 무용지물이다
      if (/JT_DATA/.test(rootBlock)) {
        bad.push('index.html — 부팅 폴백이 JT_DATA 를 참조합니다. 스크립트 없이 렌더돼야 합니다');
      }
      checkBlankLinks(rootBlock, '부팅 폴백');
      /* 홈 FAQ 스키마 = 화면 FAQ (261031 SEO 1-5): 구조화 데이터의 문답은 화면에 보이는 문답과 같아야 한다.
         정본 = Data.jsx 의 faq, 화면 = Home.jsx 가 faq 전체를 그린다(일부만 자르면 스키마와 어긋난다). */
      {
        const dataSrc = fs.readFileSync(path.join(__dirname, 'src', 'Data.jsx'), 'utf8');
        const fs0 = dataSrc.indexOf('  faq: [');
        const faqBlock = fs0 >= 0 ? dataSrc.slice(fs0, dataSrc.indexOf('\n  ],', fs0)) : '';
        const unq = (s) => s.replace(/\\'/g, "'").replace(/\\\\/g, '\\');
        const faq = [...faqBlock.matchAll(/\{ q: '((?:[^'\\]|\\.)*)', a: '((?:[^'\\]|\\.)*)' \}/g)].map((m) => ({ q: unq(m[1]), a: unq(m[2]) }));
        const ld = [...idx.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => { try { return JSON.parse(m[1]); } catch (e) { return null; } });
        const faqLd = ld.find((x) => x && x['@type'] === 'FAQPage');
        const ldPairs = faqLd ? faqLd.mainEntity.map((x) => ({ q: x.name, a: x.acceptedAnswer && x.acceptedAnswer.text })) : [];
        // 형식이 다른 항목(큰따옴표 등)이 파싱에서 조용히 빠지지 않게, «q:» 개수와 파싱 개수를 대조한다 (Codex R1-F3)
        const qCount = (faqBlock.match(/\bq:/g) || []).length;
        if (!faq.length) bad.push('Data.jsx — faq 목록을 읽지 못했습니다 (구조 변경?)');
        else if (qCount !== faq.length) bad.push(`Data.jsx — faq 항목 ${qCount}개 중 ${faq.length}개만 읽었습니다 (형식이 다른 항목)`);
        else if (JSON.stringify(ldPairs) !== JSON.stringify(faq)) bad.push(`index.html — FAQPage 스키마(${ldPairs.length}문항)가 화면 FAQ(Data.jsx ${faq.length}문항)와 다릅니다`);
        const homeSrc = fs.readFileSync(path.join(__dirname, 'src', 'Home.jsx'), 'utf8');
        if (!/className="rn-faq">\{D\.faq\.map\(/.test(homeSrc)) bad.push('Home.jsx — 홈 FAQ 가 faq 전체를 그리지 않습니다(스키마 문항과 화면 문항이 어긋남)');
      }
      /* 정적 본문(261031 SEO 1-1): 자바스크립트를 돌리지 않는 수집기가 읽는 유일한 본문이다.
         ① 분량 ② 업무 문단 = SERVICES 정본 그대로 ③ 글 링크 = 실제 글·제목 그대로. */
      const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      const bootText = unesc(rootBlock.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (bootText.length < 1000) bad.push(`index.html — 부팅 폴백 본문이 ${bootText.length}자입니다(1,000자 이상)`);
      for (const s of commMod.SERVICES) {
        const re = new RegExp(`<a href="/services/${s.slug}\\.html"[^>]*>([^<]*)</a></h3>\\s*<p[^>]*>([^<]*)</p>`);
        const m = rootBlock.match(re);
        if (!m) bad.push(`index.html — 부팅 폴백에 ${s.slug} 업무 문단이 없습니다`);
        else if (unesc(m[1]) !== s.kr || unesc(m[2]) !== s.lede) bad.push(`index.html — 부팅 폴백의 ${s.slug} 이름·문단이 SERVICES 정본과 다릅니다`);
      }
      const mdFiles = fs.readdirSync(path.join(__dirname, 'insights')).filter((f) => f.endsWith('.md'));
      const insightLinks = [...rootBlock.matchAll(/<a href="\/insights\/([a-z0-9-]+)\.html"[^>]*>([^<]*)<\/a>/g)];
      const uniqInsights = new Set(insightLinks.map((m) => m[1])).size;   // 같은 글 반복으로 채우지 않게 (Codex R1-F3)
      if (uniqInsights < 5) bad.push(`index.html — 부팅 폴백의 서로 다른 글 링크가 ${uniqInsights}개입니다(5개 이상)`);
      /* data-boot-content 는 «오류» 낱말 검사를 면제받는 표지라, 붙일 수 있는 구역을 둘로 못 박는다 (Codex R1-F1).
         그 구역 안의 링크는 위에서 정본과 대조한 업무·글 링크만 허용하고, 문단은 SERVICES lede 만 허용한다. */
      const bootSections = [...rootBlock.matchAll(/<section data-boot-content\b[^>]*>[\s\S]*?<\/section>/g)].map((m) => m[0]);
      const sectionLabels = bootSections.map((s) => (s.match(/aria-label="([^"]*)"/) || [])[1]);
      const allowedLabels = ['업무 분야 소개', '많이 읽는 세금 가이드'];
      if ((rootBlock.match(/data-boot-content/g) || []).length !== 2
          || sectionLabels.length !== 2 || !allowedLabels.every((l) => sectionLabels.includes(l))) {
        bad.push('index.html — data-boot-content 표지는 «업무 분야 소개»·«많이 읽는 세금 가이드» 두 구역에만 붙일 수 있습니다');
      }
      for (const sec of bootSections) {
        for (const [, href] of sec.matchAll(/<a href="([^"]*)"/g)) {
          const okService = commMod.SERVICES.some((s) => href === `/services/${s.slug}.html`);   // 정본 업무만 (Codex R2)
          if (!okService && !/^\/insights\/([a-z0-9-]+\.html)?$/.test(href)) bad.push(`index.html — 정적 본문 구역에 허용하지 않은 링크가 있습니다 (${href})`);
        }
        for (const [, ptext] of sec.matchAll(/<p[^>]*>([^<]*)<\/p>/g)) {
          if (!commMod.SERVICES.some((s) => s.lede === unesc(ptext))) bad.push(`index.html — 정적 본문 구역에 정본에 없는 문단이 있습니다 (${ptext.slice(0, 30)})`);
        }
        if (/<p[^>]*>[^<]*<(?!\/p>)/.test(sec.replace(/<p[^>]*><a href="\/insights\/"[^>]*>[^<]*<\/a><\/p>/, ''))) bad.push('index.html — 정적 본문 구역의 문단 안에 다른 태그가 있습니다');
      }
      /* 숨긴 본문은 수집기에도 숨김 신호다 — 폴백 전체에 숨김 속성·스타일을 두지 않는다 (Codex R1-F2).
         지연 노출 블록(.jt-boot__late)은 CSS 클래스로 처리하므로 여기 걸리지 않는다. */
      /* 예외 하나(261101 SEO 2-7 선렌더): 글자·숫자 없이 기호(▾·↓·→)만 담은 장식 span 의 aria-hidden 은 본문을 숨기지 않는다. */
      const decorOnly = /<span[^>]*\saria-hidden="true"[^>]*>[^<\p{L}\p{N}]*<\/span>/gu;
      if (/\shidden(\s|>|=)|aria-hidden|display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0|opacity\s*:\s*0(?![.\d])/i.test(rootBlock.replace(/<!--[\s\S]*?-->/g, '').replace(decorOnly, ''))) {
        bad.push('index.html — 부팅 폴백에 숨김 속성·스타일이 있습니다(정적 본문이 수집기에 안 보입니다)');
      }
      for (const [, slug, text] of insightLinks) {
        const f = mdFiles.find((x) => x.endsWith(`-${slug}.md`));
        const tm = f && fs.readFileSync(path.join(__dirname, 'insights', f), 'utf8').match(/^title: (".*")$/m);
        if (!fs.existsSync(path.join(ROOT, 'insights', `${slug}.html`)) || !tm) bad.push(`index.html — 부팅 폴백의 글 링크 ${slug} 에 해당하는 글이 없습니다`);
        else if (unesc(text) !== JSON.parse(tm[1])) bad.push(`index.html — 부팅 폴백의 글 ${slug} 제목이 원고 title 과 다릅니다`);
      }

      /* ── 오류 안내는 «지연» 노출, 연락처는 «즉시» (260810) ──────────────
         이 화면은 오류 화면이 아니라 React 마운트 전까지 보이는 초기 HTML 이다.
         종전엔 첫 문장이 「문제가 생겼습니다 / 잠시 후 다시 시도해 주세요」라,
         정상적으로 기다리는 방문자에게 «고장 난 사이트»로 읽혔다(대표 지적).
         → 처음엔 「불러오는 중」, 6초가 지나도 그대로면 그때 오류 안내.

         ⛔ 이 구조에는 «조용히 망가지는» 실패가 둘 있고 둘 다 여기서 막는다.
            ① 오류 안내가 영영 안 나온다 — JS 가 죽은 진짜 상황에서 방문자가
               무한정 기다리게 된다. 전환은 CSS 여야 하고(JS 는 이미 죽었다),
               fill-mode:forwards 여야 하며, duration 0s 면 실행조차 안 하는
               구현이 있고, 동작 최소화 설정에서 애니메이션이 꺼질 수 있다.
            ② 연락처가 지연 블록 «안»에 들어간다 — 6초 동안 전화번호가 안 보인다.
               이 화면의 존재 이유가 바로 그 연락처다. */
      /* ⚠️ 260810 Codex R2 P1 로 «판정 기준 자체»가 바뀌었다.
         초판 설계는 「숨김이 기본값, 애니메이션으로 보이게」였다. 그러면 애니메이션이
         한 번이라도 안 도는 환경에서 오류 안내가 «영영» 안 나온다 — JS 가 죽은 진짜
         상황에서 방문자가 무한정 「불러오는 중」만 본다. 게다가 게이트가 cascade 순서를
         재현하지 못해(@supports 뒤의 무조건부 선언이 실제로는 이긴다) 그 회귀를
         조용히 통과시킬 수 있었다.
         → 설계를 뒤집었다: «보임»이 기본이고 애니메이션이 처음 6초를 가린다.
           애니메이션이 못 돌면 처음부터 보인다. 그래서 판정도 단순해진다 —
           «무조건부 기본값이 보임인가»가 첫 번째이고, 이것만 지켜지면 뒤에 무엇이
           덮이든 «안 보이는 쪽»으로는 실패하지 않는다. */
      /* ⚠️ 주석을 «같은 길이의 공백»으로 지운 뒤 본다 — 주석 안에 @supports 나 중괄호가
         있으면 at-rule 로 오인해 규칙 추출이 통째로 어긋난다(260810 Codex R3 P2).
         길이를 보존하므로 오프셋·줄 구조는 그대로다. */
      const styleBlocks = (idx.match(/<style>[\s\S]*?<\/style>/g) || []).join('\n')
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n\r]/g, ' '));

      /* at-rule 을 중괄호 짝을 세어 다룬다 — 정규식 [\s\S]*?\}\s*\} 는 중첩에서
         안쪽만 지우고 바깥을 남긴다(Codex R1·R2 P1). 제거·추출 둘 다 이걸로 한다. */
      const atRules = (css) => {
        const out = [];
        let i = 0;
        while (i < css.length) {
          const at = css.indexOf('@', i);
          if (at < 0) break;
          const m = css.slice(at).match(/^@([a-z-]+)([^{]*)\{/i);
          if (!m) { i = at + 1; continue; }
          const open = at + m[0].length - 1;
          let depth = 1, k = open + 1;
          while (k < css.length && depth > 0) {
            if (css[k] === '{') depth++;
            else if (css[k] === '}') depth--;
            k++;
          }
          out.push({ name: m[1].toLowerCase(), cond: m[2].trim(), body: css.slice(open + 1, k - 1), from: at, to: k });
          i = k;
        }
        return out;
      };
      const 무조건부 = (() => {
        let out = '', i = 0;
        for (const r of atRules(styleBlocks)) { out += styleBlocks.slice(i, r.from); i = r.to; }
        return out + styleBlocks.slice(i);
      })();

      const decls = (css) => [...css.matchAll(/\.jt-boot__late\s*\{([^}]*)\}/g)].map((m) => m[1]);
      const 무조건decls = decls(무조건부);

      if (!decls(styleBlocks).length) {
        bad.push('index.html — 부팅 폴백에 지연 노출 규칙(.jt-boot__late)이 없습니다. 정상 대기 중에도 오류 문구가 보입니다');
      } else {
        /* ① 가장 중요 — 애니메이션이 안 도는 환경의 «기본값»이 보임이어야 한다.
           무조건부 선언 중 마지막에 이기는 visibility·opacity 로 판정한다. */
        const 이긴값 = (list, prop) => {
          let v = null;
          for (const d of list) {
            for (const m of d.matchAll(new RegExp(prop + '\\s*:\\s*([^;]+)', 'gi'))) v = m[1].trim();
          }
          return v;
        };
        const baseVis = 이긴값(무조건decls, 'visibility');
        const baseOpa = 이긴값(무조건decls, 'opacity');
        if (!무조건decls.length || /hidden/i.test(baseVis || '') || (baseOpa !== null && parseFloat(baseOpa) === 0)) {
          bad.push('index.html — 애니메이션이 못 도는 환경의 기본값이 «보임»이 아닙니다(visibility:' +
            (baseVis || '없음') + ' / opacity:' + (baseOpa || '없음') + '). 그런 브라우저·설정에서 오류 안내가 영영 안 나옵니다');
        }

        /* ② 가리는 일은 @keyframes 가 한다 — 초기 구간이 hidden, 끝이 visible 이어야 한다.
           opacity 로만 가리면 접근성 트리에 남아 스크린리더가 6초 전에 낭독한다(Codex R1). */
        const kf = (styleBlocks.match(/@keyframes\s+jt-boot-late\s*\{([\s\S]*?)\n\s*\}/) || [])[1] || '';
        if (!kf) {
          bad.push('index.html — @keyframes jt-boot-late 가 없습니다. 오류 안내가 처음부터 보입니다');
        } else {
          if (!/0%[^{]*\{[^}]*visibility\s*:\s*hidden/.test(kf)) {
            bad.push('index.html — @keyframes 의 시작 구간이 visibility:hidden 이 아닙니다. opacity 로만 가리면 스크린리더가 6초 전에 오류 안내를 읽습니다');
          }
          if (!/100%[^{]*\{[^}]*visibility\s*:\s*visible/.test(kf)) {
            bad.push('index.html — @keyframes 의 끝 구간이 visibility:visible 이 아닙니다. 6초 뒤에도 오류 안내가 안 보입니다');
          }
        }

        /* ③ 애니메이션 선언 — @supports 안이 정상이다. duration·fill-mode 를 본다. */
        const supports = atRules(styleBlocks).filter((r) => r.name === 'supports');
        const supDecls = supports.flatMap((r) => decls(r.body));
        /* shorthand 만 보면 longhand 로 쓴 «정상» CSS 를 거짓 실패시킨다(Codex R3 P2).
           animation / animation-name·duration·fill-mode 둘 다 인정한다. */
        const 전체decls = 무조건decls.concat(supDecls);
        const anim = 이긴값(전체decls, 'animation');
        const lhName = 이긴값(전체decls, 'animation-name');
        const lhDur = 이긴값(전체decls, 'animation-duration');
        const lhFill = 이긴값(전체decls, 'animation-fill-mode');
        const 유효 = (anim && !/^\s*none\b/i.test(anim)) || (lhName && !/^\s*none\b/i.test(lhName));
        if (!유효) {
          bad.push('index.html — .jt-boot__late 에 유효한 animation 이 없습니다(shorthand: ' + (anim || '없음') +
            ' / name: ' + (lhName || '없음') + '). 오류 안내가 «처음부터» 보여 정상 대기가 고장으로 읽힙니다');
        } else {
          const fill = lhFill || anim || '';
          if (!/forwards|both/.test(fill)) {
            bad.push('index.html — animation 에 fill-mode:forwards 가 없습니다. 6초 뒤 나타난 안내가 다시 사라집니다');
          }
          const durSrc = lhDur || anim || '';
          const dur = (durSrc.match(/(\d*\.?\d+)m?s/) || [])[1];
          if (dur !== undefined && parseFloat(dur) === 0) {
            bad.push('index.html — animation-duration 이 0 입니다. 0초 애니메이션을 실행하지 않는 구현에서 안내가 처음부터 보입니다');
          }
        }

        /* ④ !important 로 숨김을 고정하면 keyframe 이 못 이긴다 —
           애니메이션이 돌아도 영영 안 보인다(Codex R2 P1). */
        for (const d of 무조건decls.concat(supDecls)) {
          if (/(visibility\s*:\s*hidden|opacity\s*:\s*0)\s*!\s*important/i.test(d)) {
            bad.push('index.html — .jt-boot__late 를 !important 로 숨기고 있습니다. keyframe 이 이길 수 없어 오류 안내가 영영 안 나옵니다');
          }
        }

        /* ⑤ 동작 최소화 — 애니메이션만 끄면 기본값(보임)으로 남는다 */
        const rm = atRules(styleBlocks).filter((r) => r.name === 'media' && /prefers-reduced-motion/.test(r.cond));
        const rmDecls = rm.flatMap((r) => decls(r.body));
        if (!rmDecls.length || !rmDecls.some((d) => /animation\s*:\s*none/.test(d))) {
          bad.push('index.html — 동작 최소화(prefers-reduced-motion)에서 animation:none 규칙이 없습니다. 그 설정에서 애니메이션이 무시되면 값이 어긋납니다');
        }
        for (const d of rmDecls) {
          if (/visibility\s*:\s*hidden|opacity\s*:\s*0/.test(d)) {
            bad.push('index.html — 동작 최소화 규칙이 .jt-boot__late 를 숨깁니다. 그 설정 사용자는 오류 안내를 못 봅니다');
          }
        }

        /* ⑥ style 은 head 에 — body 안은 HTML 표준 위치가 아니다(Codex R1 P2·R2 P2) */
        const headEnd = idx.indexOf('</head>');
        for (const m of idx.matchAll(/<style>/g)) {
          if (headEnd >= 0 && m.index > headEnd) {
            bad.push('index.html — <style> 이 body 안에 있습니다. style 은 metadata content 라 head 에 두어야 합니다');
          }
        }
      }
      const lateBlocks = rootBlock.match(/<[^>]*class="jt-boot__late"[^>]*>[\s\S]*?<\/[a-z]+>/gi) || [];
      for (const b of lateBlocks) {
        if (/tel:|pf\.kakao\.com/.test(b)) {
          bad.push('index.html — 연락처가 지연 노출 블록 안에 있습니다. 6초 동안 전화번호가 안 보입니다');
        }
      }
      /* 즉시 보이는 부분에 오류 표현이 있으면 정상 대기가 고장으로 읽힌다 */
      /* data-boot-content 구역(업무 소개·글 제목)은 상태 안내가 아니라 정본 문구 사본이다 — «계산 오류» 같은 낱말을 걸지 않는다.
         그 구역은 아래 정적 본문 검사가 SERVICES·원고 title 과 글자 단위로 대조한다(261031 SEO 1-1). */
      const 즉시 = lateBlocks.reduce((s, b) => s.replace(b, ''), rootBlock).replace(/<section data-boot-content[\s\S]*?<\/section>/g, '');
      for (const w of ['문제가 생겼', '오류', '실패', '다시 시도해']) {
        if (즉시.indexOf(w) >= 0) {
          bad.push('index.html — 부팅 폴백에서 «즉시» 보이는 부분에 「' + w + '」가 있습니다. 정상 대기 중인 방문자에게 고장으로 읽힙니다');
        }
      }
    }

    /* ── 연락처가 세 곳에 있다: Data.jsx(정본) · 부팅 폴백 · 에러 경계 폴백 ──
       폴백들은 «JT_DATA 를 못 읽은 상황»이 존재 이유라 상수일 수밖에 없다. 그래서
       중복 자체는 없앨 수 없고, 대신 «어긋나면 알아채게» 만든다 (260808 Codex P2a R2 P1).
       전화번호가 바뀌었는데 한 곳만 고치면, 사고가 난 순간 방문자가 «없는 번호»로 전화한다. */
    // 정본은 위에서 잘라 둔 firmBlock 하나만 쓴다 (pickData 와 같은 범위)
    const truth = {
      전화: pickData('phone') || '',
      카톡: pickData('kakaoChannelUrl') || '',
      사무소명: pickData('nameKr') || '',
      대표: pickData('representative') || '',
      주소: pickData('address') || '',
    };
    /* 클래스 «전체»를 잡아야 한다 — 상수 폴백은 render() 안에 있어서, 첫 메서드까지만
       끊으면 값을 못 찾고 게이트가 거짓 실패를 낸다(실측 4건). 마운트 호출 직전까지 본다. */
    /* ⚠️ 260810 번들 전환: 에러 경계는 index.html 인라인 → project/src/App.jsx 로 옮겼다.
       여기서 idx(index.html)를 계속 읽으면 «블록을 못 찾았다»는 거짓 실패가 난다. */
    const appSrc = fs.readFileSync(path.join(ROOT, 'project', 'src', 'App.jsx'), 'utf8');
    const ebStart = appSrc.indexOf('class JTErrorBoundary');
    const ebEnd = appSrc.indexOf('ReactDOM.createRoot', ebStart);
    const ebBlock = (ebStart >= 0 && ebEnd > ebStart) ? appSrc.slice(ebStart, ebEnd) : '';
    if (!ebBlock) bad.push('App.jsx — 에러 경계 블록을 찾지 못했습니다(게이트가 검사할 대상이 없습니다)');
    for (const [label, val] of Object.entries(truth)) {
      if (!val) { bad.push(`Data.jsx — firm.${label} 값을 읽지 못했습니다(게이트가 대조할 정본이 없습니다)`); continue; }
      if (rootBlock.indexOf(val) < 0) {
        bad.push(`index.html 부팅 폴백 — ${label} 이 Data.jsx 와 다릅니다(정본 「${val}」). 연락처를 바꿀 땐 세 곳을 함께 고치세요`);
      }
      // 에러 경계는 주소·영업시간을 싣지 않으므로 연락 3종만 본다
      if (['전화', '카톡', '사무소명', '대표'].includes(label) && ebBlock.indexOf(val) < 0) {
        bad.push(`App.jsx 에러 경계 — ${label} 이 Data.jsx 와 다릅니다(정본 「${val}」)`);
      }
    }
  }

  /* ── 페이지별 검사 ─────────────────────────────────────────────── */
  const checkPage = (rel, { requireShellMarker }) => {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) { bad.push(`${rel} — 파일 없음 (데이터엔 있는데 산출물이 없습니다)`); return; }
    const html = fs.readFileSync(p, 'utf8');

    /* §33① 표시의무 — «푸터 블록 안»에 있어야 한다. 문서 어딘가가 아니라.
       마커도 같은 블록에서 본다: 마커를 head 에 두고 푸터는 비워 두는 식으로
       형식만 맞추는 통과를 막는다(Codex R2). 푸터가 여럿이면 «하나라도»
       조건을 만족하면 되지만, 만족하는 게 하나도 없으면 실패다. */
    const footers = html.match(/<footer[\s\S]*?<\/footer>/gi) || [];
    if (footers.length === 0) {
      bad.push(`${rel} — <footer> 가 없습니다`);
    } else {
      /* 260926: 성명 «두 글자»만 보면 정본(site-meta.TAX_ACCOUNTANT — 「광고책임세무사 이현준 대표세무사」)이 바뀌어도
         수기 HTML(desk·수기 계산기 4장)의 옛 문구 「대표 세무사 이현준」이 그대로 통과했다(실측 4장). 그래서 성명이 아니라
         정본 «문자열 전체»를 요구한다 — 수기 면은 정본을 바꿀 때 함께 고쳐야 통과한다. */
      const ok = footers.find((f) => f.includes(FIRM) && f.includes(meta.TAX_ACCOUNTANT) && /<!--\s*jt-shell v\d+\s*-->/.test(f));
      if (!ok) {
        const missing = [];
        if (!footers.some((f) => f.includes(FIRM))) missing.push(`사무소명 「${FIRM}」`);
        if (!footers.some((f) => f.includes(meta.TAX_ACCOUNTANT))) missing.push(`세무사 표시 「${meta.TAX_ACCOUNTANT}」(site-meta 정본 전체)`);
        if (!footers.some((f) => /<!--\s*jt-shell v\d+\s*-->/.test(f))) missing.push('jt-shell 마커');
        bad.push(`${rel} — 공통 셸 푸터 조건 미충족 (시행령 §33①): ${missing.length ? missing.join(' · ') + ' 없음' : '한 푸터 안에 함께 있지 않음'}`);
      }
    }

    /* 파비콘(260926) — 정적 면이 로고 원본(logo_symbol.png, 가로로 긴 흰 바탕)을 아이콘으로 쓰면 탭에서
       찌그러진다(오너 지적). 정적 면의 아이콘 링크 «집합»(icon·shortcut icon·apple-touch-icon 전부)이
       index.html 의 세트와 정확히 같아야 한다 — 옛 링크가 하나 «더» 남아도, 세트가 하나 빠져도 실패다
       (Codex 033 R1-F3: /favicon.ico 하나만 보면 옆의 shortcut icon 로고를 놓친다). */
    {
      const expected = meta.faviconTags().map((x) => x.href).sort();
      const got = (html.match(/<link\b[^>]*>/gi) || [])
        .map((tg) => meta.readLinkRelHref(tg))
        .filter((x) => meta.isIconRel(x.rels) && x.href)
        .map((x) => meta.absolutizeHref(x.href)).sort();
      if (got.some((h) => /logo_symbol/.test(h))) bad.push(`${rel} — 파비콘이 로고 원본(logo_symbol.png)입니다. site-meta.faviconHtml() 세트를 쓰세요`);
      if (JSON.stringify(got) !== JSON.stringify(expected)) bad.push(`${rel} — 파비콘 세트가 index.html 과 다릅니다 (got ${got.length}: ${got.join(', ')} / want ${expected.length})`);
    }

    /* OG 이미지 — 있으면 검사하는 게 아니라 «있어야» 한다. 태그를 지우거나 다른
       URL 로 바꿔도 통과하면 게이트가 비어 있는 것이다(Codex R3). 버전이 어긋나면
       공유 미리보기가 옛 이미지(구 브랜드 골드 배너)로 굳는다. */
    if (ogV !== null) {
      const ogUrl = readOgTag(html);
      const expectedImage = articleImages.get(rel) || indexOg;
      if (!ogUrl) {
        bad.push(`${rel} — og:image 가 없습니다 (SNS 공유 시 미리보기 이미지 없음)`);
      } else if (ogUrl !== expectedImage) {
        /* 파일명·버전만 보면 `https://cdn.example/og-image.png?v=2` 같은 외부 URL 도
           통과한다(Codex R4). URL «전체»를 index.html 과 대조한다. */
        bad.push(`${rel} — og:image 가 원고 또는 공통 이미지 정본과 다릅니다: ${ogUrl.slice(0, 90)}`);
      }
      /* index.html 에만 요구하고 정적 47장은 봐주면 그게 구멍이다(Codex R6).
         «같은 함수»로 검사한다 — 기준이 갈리면 그 분기가 곧 구멍이다(R8). */
      checkShareImages(rel, html, expectedImage);
    }

    /* CSS 캐시 버전 — index.html 과 같은 번호여야 한다 */
    if (stylesV) {
      const m = /\/project\/src\/styles\.css(\?v=(\d+))?/.exec(html);
      if (!m) bad.push(`${rel} — styles.css 링크 없음`);
      else if (!m[2]) bad.push(`${rel} — styles.css 에 ?v= 가 없습니다 (캐시가 안 깨집니다)`);
      else if (m[2] !== stylesV[1]) bad.push(`${rel} — styles.css?v=${m[2]} 인데 index.html 은 ?v=${stylesV[1]} 입니다`);
    }

    /* 버전 없는 로컬 CSS 링크가 더 있으면 알린다 */
    const reAnyCss = /<link[^>]+href=["']([^"']*\/project\/src\/[^"']+\.css)(\?v=\d+)?["']/gi;
    let c;
    while ((c = reAnyCss.exec(html)) !== null) {
      if (!c[2]) bad.push(`${rel} — 버전 없는 CSS 링크: ${c[1]}`);
    }
    void requireShellMarker; /* 마커는 이제 전 페이지 공통 요구 */
  };

  generatedOnly.forEach((f) => checkPage(f, { requireShellMarker: true }));
  handwritten.forEach((f) => checkPage(f, { requireShellMarker: true }));

  /* ── 검색 메타 빈칸 (261031) ─────────────────────────────────────
     빌더의 head 인자 줄이 주석에 먹혀 전문가 3장의 description 이 비고 canonical 이 "undefined" 가 됐는데
     위 검사는 모두 통과했다. 생성 페이지마다 제목·설명·canonical 이 실제 값인지 본다. */
  for (const rel of generatedOnly) {
    const h = fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/<!--[\s\S]*?-->/g, '');   // 주석 속 태그는 메타가 아니다 (Codex R1-F3)
    const title = (h.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
    const desc = (h.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
    const canon = (h.match(/<link rel="canonical" href="([^"]*)"/) || [])[1] || '';
    const page = rel.endsWith('/index.html') ? rel.slice(0, -'index.html'.length) : rel;
    if (!title.trim() || /undefined|null/.test(title)) bad.push(`${rel} — <title> 이 비었거나 undefined 입니다`);
    if (desc.trim().length < 20 || /undefined|null/.test(desc)) bad.push(`${rel} — meta description 이 비었거나 너무 짧습니다`);
    if (canon !== `https://www.jttax.co.kr/${page}`) bad.push(`${rel} — canonical 이 이 페이지 주소가 아닙니다: "${canon.slice(0, 80)}"`);
  }

  /* ── 지도 (261031 SEO 1-6) ──────────────────────────────────────
     회사 스키마의 hasMap 과 화면 지도 링크가 정본(commercial.data CONSULT.location)과 같은지 본다.
     네이버 링크가 주소 검색으로 돌아가면 플레이스(상호·리뷰)가 아니라 검색 목록이 열린다. */
  {
    const dataSrc = fs.readFileSync(path.join(ROOT, 'project/commercial/commercial.data.mjs'), 'utf8');
    const kakaoMap = (dataSrc.match(/kakaoMapUrl:\s*'([^']+)'/) || [])[1] || '';
    const naverMap = (dataSrc.match(/naverMapUrl:\s*'([^']+)'/) || [])[1] || '';
    if (!/^https:\/\/place\.map\.kakao\.com\/\d+$/.test(kakaoMap)) bad.push(`commercial.data kakaoMapUrl 이 카카오맵 장소 주소가 아닙니다: "${kakaoMap}"`);
    if (!/^https:\/\/map\.naver\.com\/p\/entry\/place\/\d+$/.test(naverMap)) bad.push(`commercial.data naverMapUrl 이 네이버 플레이스 주소가 아닙니다: "${naverMap}"`);
    // 장소 번호는 정본과 따로 고정한다 — 세 파일이 같은 틀린 번호로 함께 바뀌어도 잡히도록 (261031 라이브 확인값)
    const PLACE_IDS = { kakao: '1776119720', naver: '1319293073' };
    if (!kakaoMap.endsWith('/' + PLACE_IDS.kakao)) bad.push(`kakaoMapUrl 장소 번호가 확인값 ${PLACE_IDS.kakao} 과 다릅니다 — 장소를 옮겼다면 라이브 확인 뒤 PLACE_IDS 도 고치세요`);
    if (!naverMap.endsWith('/' + PLACE_IDS.naver)) bad.push(`naverMapUrl 장소 번호가 확인값 ${PLACE_IDS.naver} 과 다릅니다 — 장소를 옮겼다면 라이브 확인 뒤 PLACE_IDS 도 고치세요`);
    const appData = fs.readFileSync(path.join(ROOT, 'project/src/Data.jsx'), 'utf8');
    for (const [k, v] of [['kakaoMapUrl', kakaoMap], ['naverMapUrl', naverMap]]) {
      if (!appData.includes(`${k}: '${v}'`)) bad.push(`Data.jsx ${k} 가 commercial.data 와 다릅니다`);
    }
    const ldHasMap = (html) => {
      const out = [];
      for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
        try { const j = JSON.parse(m[1]); if (j['@type'] === 'AccountingService') out.push(j.hasMap); } catch { /* JSON 오류는 다른 검사가 잡는다 */ }
      }
      return out;
    };
    for (const rel of ['index.html', 'about/index.html', 'consult.html']) {
      const h = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const maps = ldHasMap(h);
      if (maps.length !== 1) { bad.push(`${rel} — AccountingService 스키마가 ${maps.length}개입니다 (1개여야 함)`); continue; }
      if (JSON.stringify(maps[0]) !== JSON.stringify([kakaoMap, naverMap])) bad.push(`${rel} — hasMap 이 정본 지도 주소 [카카오맵, 네이버 플레이스]와 다릅니다`);
    }
    const consult = fs.readFileSync(path.join(ROOT, 'consult.html'), 'utf8');
    if (!consult.includes(`href="${kakaoMap}"`) || !consult.includes(`href="${naverMap}"`)) bad.push('consult.html — 오시는 길에 카카오맵·네이버 플레이스 링크가 없습니다');
  }

  /* ── 회사·인물 @id (261031 SEO 2-4·2-5) ────────────────────────────
     ① 홈(수기)·회사소개·상담 면의 AccountingService 가 site-meta 공통값(@id·좌표·영업시간·sameAs)과 같은지 본다.
     ② 모든 면의 JSON-LD 를 끝까지 내려가며, 법인 이름을 단 Organization·AccountingService 는 회사 @id 를,
        /experts/ 주소를 단 Person 은 그 사람의 @id 를 갖는지 본다 — 한 면만 @id 를 빠뜨려도 엔티티가 둘로 갈린다. */
  {
    const want = { '@id': meta.ORG_ID, geo: meta.ORG_GEO, openingHoursSpecification: meta.ORG_HOURS, priceRange: meta.ORG_PRICE_RANGE, sameAs: meta.ORG_SAME_AS };
    for (const rel of ['index.html', 'about/index.html', 'consult.html']) {
      const h = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      for (const m of h.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
        let j; try { j = JSON.parse(m[1]); } catch { continue; }
        if (j['@type'] !== 'AccountingService') continue;
        for (const [k, v] of Object.entries(want)) {
          if (JSON.stringify(j[k]) !== JSON.stringify(v)) bad.push(`${rel} — AccountingService ${k} 가 site-meta 공통값과 다릅니다`);
        }
      }
    }
    const SKIP = new Set(['node_modules', 'project', '.git', 'dist', '_site']);
    const htmlFiles = [];
    const walk = (dir) => {
      for (const ent of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = dir ? `${dir}/${ent.name}` : ent.name;
        if (ent.isDirectory()) { if (!SKIP.has(ent.name) && !ent.name.startsWith('.')) walk(rel); }
        else if (ent.name.endsWith('.html')) htmlFiles.push(rel);
      }
    };
    walk('');
    let orgNodes = 0;
    const visit = (rel, node) => {
      if (Array.isArray(node)) { node.forEach((n) => visit(rel, n)); return; }
      if (!node || typeof node !== 'object') return;
      const types = [].concat(node['@type'] || []);   // 배열형 @type 도 본다 (Codex R1-F2)
      const t = types.join(',');
      if ((types.includes('Organization') || types.includes('AccountingService')) && node.name === meta.FIRM) {
        orgNodes++;
        if (node['@id'] !== meta.ORG_ID) bad.push(`${rel} — 법인 ${t} 에 회사 @id 가 없습니다 (${meta.ORG_ID})`);
      }
      const em = types.includes('Person') && typeof node.url === 'string' && /\/experts\/([a-z-]+)\.html$/.exec(node.url);
      if (em && node['@id'] !== meta.personId(em[1])) bad.push(`${rel} — Person ${node.name} 에 @id ${meta.personId(em[1])} 가 없습니다`);
      for (const v of Object.values(node)) if (v && typeof v === 'object') visit(rel, v);
    };
    for (const rel of htmlFiles) {
      const h = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      for (const m of h.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
        try { visit(rel, JSON.parse(m[1])); } catch { /* JSON 오류는 공유 이미지 검사가 잡는다 */ }
      }
    }
    if (orgNodes < 50) bad.push(`법인 스키마 노드가 ${orgNodes}개뿐입니다 — HTML 열거가 깨졌는지 확인하세요`);
  }

  /* ── 업무 면 상세 (261031 SEO 2-1) ─────────────────────────────────
     업무 1~5 면에 쟁점·준비 서류·기간·보수 요인·FAQ 다섯 절이 있고 본문(main)이 공백 포함 2,000자 이상인지 본다.
     보수 절에는 금액을 쓰지 않는다(0-3 결재: 보수 비공개) — 숫자+원 표기가 있으면 실패. */
  {
    const SVC_DETAIL_SLUGS = ['asset-transfer', 'tax-audit', 'bookkeeping', 'consulting', 'tax-refund',
      'capital-gains-tax', 'inheritance-tax', 'gift-tax'];   // 261101 SEO 2-2 세목별 하위 면도 같은 기준
    const SVC_DETAIL_H2 = ['주로 살펴보는 쟁점', '준비하시면 좋은 서류', '기간과 기한', '보수에 영향을 주는 요인', '자주 묻는 질문'];
    for (const slug of SVC_DETAIL_SLUGS) {
      const rel = `services/${slug}.html`;
      const h = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const main = (h.match(/<main[\s\S]*?<\/main>/) || [''])[0];
      const text = main.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (text.length < 2000) bad.push(`${rel} — 본문이 ${text.length}자입니다 (공백 포함 2,000자 이상이어야 함)`);
      for (const t of SVC_DETAIL_H2) if (!main.includes(`<h2>${t}</h2>`)) bad.push(`${rel} — «${t}» 절이 없습니다`);
      // 새 상세 다섯 절만 따로 센다 — CTA·담당자 카드·관련 링크로 main 이 부풀어도 상세가 빈약하면 잡는다 (Codex R1-F2)
      const detail = SVC_DETAIL_H2.map((t) => (main.match(new RegExp(`<h2>${t}</h2>([\\s\\S]*?)</section>`)) || ['', ''])[1]).join(' ')
        .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (detail.length < 1000) bad.push(`${rel} — 상세 다섯 절이 ${detail.length}자입니다 (공백 포함 1,000자 이상이어야 함)`);
      const fee = (main.match(/<h2>보수에 영향을 주는 요인<\/h2>([\s\S]*?)<\/section>/) || ['', ''])[1];
      if (/\d[\d,.]*\s*(만\s*)?원|[₩￦]\s*\d/.test(fee.replace(/<[^>]+>/g, ''))) bad.push(`${rel} — 보수 절에 금액 표기가 있습니다 (보수 비공개 결재 0-3)`);
    }
  }

  /* ── 결과 ───────────────────────────────────────────────────────── */
  const total = generatedOnly.length + handwritten.length;
  console.log(`대상: 생성 ${generatedOnly.length}장 + 수기 ${handwritten.length}장 (custom ${customSlugs.length} + desk ${desk.length}) · 원고 ${postSlugs.length}건`);
  if (total < 20) bad.push(`검사 대상이 ${total}장뿐입니다 — 열거가 깨졌는지 확인하세요 (정상은 45장 이상)`);

  bad.forEach((b) => console.log('FAIL  ' + b));
  console.log(`${bad.length ? '' : 'PASS  '}정적 셸 정합 (푸터 표시의무·셸 마커·CSS 버전·원고 대조)`);
  console.log(`\n════════════════════\n정적 셸 게이트 실패 ${bad.length}건`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => {
  console.log('FAIL  게이트 자체 오류 — ' + (e && e.message ? e.message : e));
  console.log('\n════════════════════\n정적 셸 게이트 실패 1건');
  process.exit(1);
});
