/* @jsx React.createElement */
/* 재산세 계산 — 주택/건축물/토지 + 공시가격·1세대1주택 특례·도시지역분·세부담상한
   엔진: /v1/calc/property (지방세법 §110~§112, 1세대1주택 특례 §111의2). 엔진 값이 없으면 금액을 내지 않는다(261010: 자체 계산식 삭제).
   공통 헬퍼(formatWon·JTReportShell·JTReportConvert)는 먼저 로드된 파일의 전역 사용. */

const { useState: usePropState } = React;

const PROP_CIRCLED = ['', '①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫', '⑬', '⑭', '⑮'];
function propFmtArticle(s) {
  if (!s) return '';
  return String(s).replace(/SS/g, '§').replace(/\((\d{1,2})\)/g, (m, n) => PROP_CIRCLED[Number(n)] || m);
}
/* 단계별 '비율'(0.43 등 0~1 실수)은 %로, 그 외는 금액(원). */
function propFormatStepValue(name, amount) {
  if (typeof amount !== 'number') return amount;
  if (amount > 0 && amount < 1) return (Math.round(amount * 1000) / 10) + '%';   // 공정시장가액비율 0.43 → 43%
  return formatWon(amount);
}

const PROP_QS = [
  {
    id: 'propertyKind',
    tier: 'quick',
    section: '무엇의 재산세',
    q: '어떤 부동산의 재산세인가요?',
    sub: '재산세는 매년 6월 1일 기준 소유자에게, 공시가격을 기준으로 부과됩니다(지방세법 §107·§114). 종류에 따라 세율·공정시장가액비율이 다릅니다.',
    opts: [
      ['주택', '주택 (아파트·빌라·단독)', '0.1~0.4% 누진 · 1세대1주택 특례'],
      ['건축물', '건축물 (상가·사무실·공장)', '0.25% (공장·골프장은 다름)'],
      ['토지', '토지', '종합/별도/분리 합산'],
    ],
  },
  {
    id: 'standardValue',
    tier: 'quick',
    section: '공시가격',
    q: '공시가격은 얼마인가요? (원)',
    sub: '재산세는 「공시가격 × 공정시장가액비율」을 과세표준으로 합니다. 실거래가가 아니라 정부가 매년 고시하는 공시가격이며, 부동산공시가격알리미(realtyprice.kr)나 위택스에서 조회됩니다.',
    numeric: true, money: true,
    placeholder: '예: 600,000,000',
  },
  /* 주택 과세표준상한(§110③)은 «작년 공시가격»으로 갈린다 — 짐작으로 채우면 틀린 금액에 「정밀 계산」 딱지가 붙으므로
     「모름」·미응답은 엔진을 부르지 않는다. 「직접 입력」을 고르면 같은 화면에 금액 칸(amountId)이 나타난다. */
  {
    id: 'priorYearStandardValue',
    tier: 'quick',
    section: '작년 공시가격',
    q: '작년(2025년) 공시가격은 얼마였나요?',
    sub: '주택 과세표준은 「작년 공시가격 × 공정시장가액비율 + 올해 과세표준의 5%」를 넘지 못합니다(지방세법 §110③ 과세표준상한, 2024년 시행). 공시가격이 5% 넘게 올랐다면 세금이 줄어드니 꼭 넣어 주세요. 부동산공시가격알리미(realtyprice.kr)에서 연도별로 조회됩니다.',
    showIf: (a) => a.propertyKind === '주택',
    amountId: 'priorYearStandardValueAmount', amountWhen: 'input',
    opts: [
      ['input', '작년 공시가격을 직접 입력', '금액 입력'],
      ['none', '작년에는 공시가격이 없던 주택', '신축·신규 공시 등'],
      ['unknown', '모름', '계산할 수 없음 — 조회 후 다시'],
    ],
  },
  /* 2024년 전부터 재산세가 과세된 주택은 2028년까지 종전 세부담 상한이 적용된다(부칙) — 「모름」은 차단이 아니라 «상한 없이 계산 + 엔진 고지» 다. */
  {
    id: 'housingTaxedBefore2024',
    tier: 'quick',
    section: '종전 세부담 상한',
    q: '이 주택은 2023년(또는 그 전)에도 재산세가 부과되던 주택인가요?',
    sub: "2024년 이후에 매수했더라도 그 전부터 있던 주택이면 '네'입니다. 2024년 이후 신축·최초 공시된 주택만 '아니오'입니다. 2024년부터 주택 세부담 상한이 폐지됐지만, 그 전부터 재산세가 과세된 주택은 2028년까지 종전 상한(공시가격 3억 이하 105%·6억 이하 110%·초과 130%)이 적용됩니다(지방세법 부칙 제15조). 공시가격이 많이 올랐다면 세금이 크게 줄 수 있습니다.",
    showIf: (a) => a.propertyKind === '주택',
    opts: [
      ['yes', '네, 그 전부터 있던 주택', '종전 세부담 상한 적용'],
      ['no', '아니오, 2024년 이후 신축·최초 과세', '상한 없음'],
      ['unknown', '모름', '상한 없이 계산 (세금이 많게 나올 수 있음)'],
    ],
  },
  {
    id: 'buildingType',
    tier: 'quick',
    section: '건축물 종류',
    q: '건축물의 종류는 무엇인가요?',
    sub: '건축물은 종류에 따라 세율이 갈립니다. 종류를 모르면 계산하지 않고 안내만 드립니다.',
    showIf: (a) => a.propertyKind === '건축물',
    opts: [
      ['일반', '일반 건축물 (상가·사무실 등)', '0.25%'],
      ['공장_주거지역', '시 지역 주거지역 등의 공장용 건축물', '0.5% (지방세법 §111①2호나)'],
      ['골프장_고급오락장', '회원제 골프장·고급오락장용 건축물', '4%'],
    ],
  },
  {"id": "ownerType", "section": "추가 계산 조건", "q": "주택의 소유자는 누구인가요?", "opts": [["person", "개인", ""], ["corporate", "법인", ""]], "tier": "quick", showIf:a=>a.propertyKind==='주택'},
  {
    id: 'isOneHouse',
    tier: 'quick',
    section: '1세대 1주택',
    q: '1세대가 가진 유일한 주택인가요?',
    sub: '1세대 1주택이면 낮은 공정시장가액비율(43~45%)이 적용됩니다 — 공시가격 9억원을 초과하는 1세대 1주택도 포함됩니다(지방세법 시행령 §109). 여기에 더해 공시 9억원 이하이면 특례세율(0.05~0.35%, 지방세법 §111의2)까지 적용돼 세금이 더 줄어듭니다. 다주택이면 일반 비율(60%)·일반세율(0.1~0.4%)입니다.',
    showIf: (a) => a.propertyKind === '주택' && a.ownerType !== 'corporate',
    opts: [
      ['yes', '네, 1세대 1주택', '공정비율·세율 특례'],
      ['no', '아니오 (다주택 등)', '일반 비율·세율'],
    ],
  },
  {
    id: 'landType',
    tier: 'quick',
    section: '토지 종류',
    q: '토지의 종류는 무엇인가요?',
    sub: '토지는 종류에 따라 세율이 완전히 다릅니다. 나대지·잡종지 등은 종합합산(0.2~0.5%), 상가·공장의 부속토지는 별도합산(0.2~0.4%), 전·답·과수원·임야 등은 분리과세(0.07%)입니다.',
    showIf: (a) => a.propertyKind === '토지',
    opts: [
      ['종합합산', '나대지·잡종지 등 (종합합산)', '0.2~0.5% 누진'],
      ['별도합산', '사업용 건물의 부속토지 (별도합산)', '0.2~0.4%'],
      ['분리전답', '전·답·과수원·목장·임야 (분리과세)', '0.07%'],
      ['분리기타', '공장용지 등 기타 (분리과세)', '0.2%'],
    ],
  },
  {
    id: 'isUrbanArea',
    section: '도시지역',
    q: '도시지역(도시계획구역 안)에 있나요?',
    sub: '도시지역(국토계획법상 도시계획구역)에 있으면 「도시지역분」(과세표준 × 0.14%)이 추가됩니다(지방세법 §112). 대부분의 시·읍 지역 부동산이 해당됩니다. 모르면 「네/모름」을 고르세요(대부분 해당).',
    opts: [
      ['yes', '네 / 모름', '도시지역분 추가'],
      ['no', '아니오 (비도시지역)', '도시지역분 없음'],
    ],
  },
  /* 비주택: 상세 단계의 선택 입력. 주택은 「2023년에도 냈다」일 때만 보이고 «필수»이며 빠른 계산 단계에서 묻는다(quickIf·requiredIf). */
  {
    id: 'priorYearTax',
    section: '전년도 재산세',
    q: '작년 재산세 본세(도시지역분·지방교육세 제외)를 알려 주세요 (토지·건축물은 선택)',
    sub: '토지·건축물은 작년 세액의 150%를 넘지 못합니다(§122). 2024년 전부터 재산세가 과세된 주택은 종전 상한(105·110·130%)이 적용되므로 작년 본세가 꼭 필요합니다(부칙 제15조). 본세와 도시지역분에 각각 적용됩니다. 토지·건축물은 모르면 비워두세요.',
    showIf: (a) => a.propertyKind !== '주택' || a.housingTaxedBefore2024 === 'yes',
    quickIf: (a) => a.propertyKind === '주택',
    requiredIf: (a) => a.propertyKind === '주택',
    numeric: true, money: true, optional: true,
    placeholder: '예: 500,000',
  },
  {
    id: 'priorYearUrbanTax',
    section: '전년도 도시지역분',
    q: '작년 도시지역분은 얼마였나요? (원, 선택)',
    sub: '도시지역분에도 세부담 상한이 따로 적용됩니다(§122). 작년 고지서의 도시지역분을 넣으면 반영하고, 비우면 도시지역분에는 상한 없이 계산합니다.',
    showIf: (a) => a.propertyKind !== '주택' || a.housingTaxedBefore2024 === 'yes',
    quickIf: (a) => a.propertyKind === '주택',
    numeric: true, money: true, optional: true,
    placeholder: '예: 300,000',
  },
  {
    id: 'context',
    section: '추가 사항',
    q: '추가로 알려주실 내용이 있나요? (선택)',
    sub: '여러 채 합산, 임대주택 감면, 재개발·멸실, 6월 1일 전후 매매 등 특수한 사정이 있으면 적어주세요. 상담 시 참고합니다.',
    freeform: true, optional: true,
    placeholder: '예: 6월 1일 직전에 매수 / 임대사업자 등록 주택 등',
  },
];

/* answers → 엔진 요청 바디 (/v1/calc/property). 모르는 사실은 «보내지 않는다»가 아니라 «요청을 만들지 않는다»(null) —
   엔진이 기본값으로 확정하지 않게 하고, 호출 전 게이트(propFallbackGaps ①층)가 먼저 막는다.
   · 주택: 작년 공시가격 — 직접 입력 → prior_year_standard_value:<원> / 작년에 없던 주택 → no_prior_year_standard_value:true
     / 모름·미응답·금액 미입력 → null (과세표준상한 §110③ 을 판정할 수 없다)
   · 건축물: building_type(일반·공장_주거지역·골프장_고급오락장) — 미응답이면 null
   · 주택의 종전 세부담 상한: 2023년에도 과세 → housing_taxed_before_2024:true + prior_year_tax(필수, 없으면 null)·prior_year_urban_tax(양수일 때) /
     아니오 → housing_taxed_before_2024:false / 모름·미응답 → 키 없음(차단 아님 — 엔진이 상한 없이 계산하고 고지)
   · 비주택: 전년도 본세·도시지역분은 양수일 때만 prior_year_tax·prior_year_urban_tax 로 */
const PROP_BUILDING_TYPES = ['일반', '공장_주거지역', '골프장_고급오락장'];
function mapAnswersToProperty(a) {
  const kind = a.propertyKind;
  let category = '주택';
  if (kind === '건축물') category = '건축물';
  else if (kind === '토지') {
    if (a.landType === '별도합산') category = '토지_별도합산';
    else if (a.landType === '분리전답' || a.landType === '분리기타') category = '토지_분리과세';
    else category = '토지_종합합산';
  }
  const body = {
    standard_value: Number(a.standardValue) || 0,
    category,
    is_urban_area: a.isUrbanArea !== 'no',   // 기본 true(도시지역)
  };
  // 분리과세 토지 세부유형: 전·답·과수원·임야=0.07%, 기타=0.2% (지§111①1호다)
  if (category === '토지_분리과세') body.land_divided_type = a.landType === '분리전답' ? '전답과수원' : '기타분리';
  if (category === '주택') {
    // 1세대1주택 특례(§111의2)는 주택만
    if (a.ownerType === 'corporate') body.owner_is_corporation = true;
    else if (a.isOneHouse === 'yes') body.is_one_house = true;
    // 과세표준상한(§110③) — 작년 공시가격을 짐작으로 채우지 않는다
    if (a.priorYearStandardValue === 'input') {
      const py = Number(a.priorYearStandardValueAmount);
      if (!(py > 0)) return null;
      body.prior_year_standard_value = py;
    } else if (a.priorYearStandardValue === 'none') body.no_prior_year_standard_value = true;
    else return null;                                   // 모름·미응답
    // 종전 세부담 상한(부칙 제15조) — yes 는 작년 본세 필수, no 는 false, 모름·미응답은 키를 보내지 않는다(엔진이 상한 없이 계산하고 고지)
    if (a.housingTaxedBefore2024 === 'yes') {
      const pt = Number(a.priorYearTax);
      if (!(pt > 0)) return null;
      body.housing_taxed_before_2024 = true;
      body.prior_year_tax = pt;
      if (Number(a.priorYearUrbanTax) > 0) body.prior_year_urban_tax = Number(a.priorYearUrbanTax);
    } else if (a.housingTaxedBefore2024 === 'no') body.housing_taxed_before_2024 = false;
  } else {
    if (category === '건축물') {
      if (PROP_BUILDING_TYPES.indexOf(a.buildingType) < 0) return null;   // 종류 미응답 — 세율이 갈린다
      body.building_type = a.buildingType;
    }
    // 세부담 상한(전년 세액)은 토지·건축물만 의미 있음(주택은 2023~ 폐지). 본세와 도시지역분은 각각 상한을 받는다
    if (Number(a.priorYearTax) > 0) body.prior_year_tax = Number(a.priorYearTax);
    if (Number(a.priorYearUrbanTax) > 0) body.prior_year_urban_tax = Number(a.priorYearUrbanTax);
  }
  return body;
}

/* 차단 판정 — «렌더»가 아니라 «분석 단계»에서 쓰라고 모듈 스코프로 뺐다.
   화면에서 금액을 가려도 그 전에 AI 프롬프트가 세액을 외부로 보내고 있었다
   (260806 Codex P0). runAnalysis 가 엔진 응답 직후 이 함수로 먼저 판정하고,
   렌더도 같은 함수를 쓴다 — 규칙이 두 벌이 되면 반드시 어긋난다.
   두 층이다: ① 입력 불확정(calc.precise 와 무관) ② 엔진 값 없음(calc.precise 가 거짓이면 항상 한 건).
   261010: 이 화면에는 자체 계산식(폴백)이 없다 — 엔진 값이 없으면 어떤 입력이든 막는다.
   ①층은 mapAnswersToProperty 가 null 을 돌려주는 입력과 «같은 규칙»이어야 한다.
   ⚠️ 이 함수는 자기완결이어야 한다(tests_fallback_block.js 가 함수 본문만 꺼내 실행한다) — 다른 모듈 함수를 부르지 않는다. */
function propFallbackGaps(answers, calc) {
  const house = answers.propertyKind !== '건축물' && answers.propertyKind !== '토지';   // 매퍼와 같은 분류 — 미응답도 주택 쪽
  const py = answers.priorYearStandardValue;
  const pyResolved = py === 'none' || (py === 'input' && Number(answers.priorYearStandardValueAmount) > 0);
  const unknown = window.jtFallbackGaps([
    { when: house && !pyResolved,
      why: '작년 공시가격을 모르면 과세표준상한(§110③)을 판정할 수 없어 세액을 확정할 수 없습니다 — 부동산공시가격알리미에서 조회해 넣어 주세요.' },
    { when: house && answers.housingTaxedBefore2024 === 'yes' && !(Number(answers.priorYearTax) > 0),
      why: '2024년 전부터 재산세가 과세된 주택은 작년 재산세 본세가 있어야 종전 세부담 상한(부칙 제15조)을 적용할 수 있습니다 — 작년 고지서의 본세를 입력해 주세요.' },
    { when: answers.propertyKind === '건축물' && ['일반', '공장_주거지역', '골프장_고급오락장'].indexOf(answers.buildingType) < 0,
      why: '건축물의 종류(일반·공장용·골프장/고급오락장용)가 정해지지 않았습니다 — 종류에 따라 세율이 달라 짐작으로 채울 수 없습니다.' },
  ]);
  /* ── ② 엔진 값이 없으면 어떤 입력이든 막는다 ──────────────────────────────
     사유는 «엔진이 거부했다(refused: 입력 부족·지원 안 함)»와 «연결하지 못했다(down·미지정)» 둘이다.
     거부 사유는 엔진이 준 문구(calc.engineMessage)를 그대로 보인다. */
  if (calc.precise) return unknown;
  return unknown.concat([calc.engineState === 'refused'
    ? '입력이 더 필요합니다 — ' + (window.jtEngineMessageForDisplay(calc.engineMessage) || '이 계산기가 금액을 확정할 수 없는 조건입니다. 「← 이전」으로 돌아가 답을 보완하시거나 상담으로 확인해 주세요.')
    : '계산 엔진에 연결하지 못했습니다 — 연결되지 않은 상태에서는 금액을 표시하지 않습니다.']);
}

/* 입력 요약 줄 — 상담 전송(상세·카카오)이 같이 쓴다. 금액 칸(amountId)이 붙은 선택지는 금액으로 보인다 */
function propAnswerLines(answers, prefix, skipId) {
  const L = [];
  PROP_QS.forEach(q => {
    if (q.id === skipId) return;
    if (q.showIf && !q.showIf(answers)) return;
    const val = answers[q.id];
    if (val === undefined || val === null || val === '') return;
    let v = val;
    if (q.opts) {
      const o = q.opts.find(x => x[0] === val); if (o) v = o[1];
      if (q.amountId && val === q.amountWhen && Number(answers[q.amountId]) > 0) v = formatWon(Number(answers[q.amountId]));
    }
    else if (q.numeric && q.money) v = formatWon(Number(val));
    const ql = (q.q || q.id).replace(/\s*\([^)]*\)\s*$/, '').trim();
    L.push(prefix + ql + ': ' + v);
  });
  return L;
}

function buildPropDetail(answers, calc, commentary) {
  const L = ['■ 고객 입력 정보'].concat(propAnswerLines(answers, '  · ', null));
  L.push('', '■ 계산 결과 (검증 엔진)');
  L.push('  · 과세표준: ' + formatWon(calc.taxBase) + ' (공시가격 × 공정시장가액비율 ' + (calc.fairRatio || '') + ')');
  const cap = calc.baseCap || {};
  if (cap['적용']) L.push('  · 과세표준상한액 적용(§110③): 상한 전 ' + formatWon(cap['상한전과세표준']) + ' → 상한 ' + formatWon(cap['상한액']));
  L.push('  · 재산세 본세: ' + formatWon(calc.mainTax));
  L.push('  · 지방교육세: ' + formatWon(calc.eduTax));
  if (calc.urbanTax > 0) L.push('  · 도시지역분: ' + formatWon(calc.urbanTax));
  if (calc.burdenApplied) {
    const b = calc.burden || {};
    if (b['본세적용']) L.push('  · 세부담 상한 적용(본세): ' + formatWon(b['상한전본세']) + ' → ' + formatWon(calc.mainTax));
    if (b['도시지역분적용']) L.push('  · 세부담 상한 적용(도시지역분): ' + formatWon(b['상한전도시지역분']) + ' → ' + formatWon(calc.urbanTax));
    if (!b['본세적용'] && !b['도시지역분적용']) L.push('  · 세부담 상한 적용됨');
    if (typeof b['근거'] === 'string' && b['근거']) L.push('  · 세부담 상한 근거: ' + b['근거']);
  }
  if (calc.smallExempt) L.push('  · 재산세 2천원 미만이라 징수하지 않음(§119)');
  L.push('  · 총 납부세액: ' + formatWon(calc.totalTax));
  if (calc.firstHalf > 0 && calc.secondHalf > 0) L.push('  · 납부시기: 7월 ' + formatWon(calc.firstHalf) + ' + 9월 ' + formatWon(calc.secondHalf) + ' (반분)');
  else if (calc.firstHalf > 0) L.push('  · 납부시기: 7월 ' + formatWon(calc.firstHalf) + ' (전액)');
  else if (calc.secondHalf > 0) L.push('  · 납부시기: 9월 ' + formatWon(calc.secondHalf) + ' (전액)');
  const ew = calc.engineWarnings || [];
  if (ew.length) { L.push('', '■ 경고'); ew.forEach(w => L.push('  · ' + w)); }
  L.push('', '■ 자동 분석');
  if (commentary.headline) L.push('  요약: ' + commentary.headline);
  (commentary.cautions || []).forEach(c => L.push('  · [주의] ' + c.title + ': ' + c.detail));
  return L.join('\n');
}

function buildPropKakao(answers, calc) {
  const L = ['[JT택스랩 재산세 계산 — 상담 요청]', '', '▶ 입력'].concat(propAnswerLines(answers, '· ', 'context'));
  if (answers.context) L.push('· 추가: ' + answers.context);
  L.push('', '▶ 계산 결과', '· 총 납부세액: ' + formatWon(calc.totalTax), '', '상담 부탁드립니다.');
  return L.join('\n');
}

/* ══════════════════════════════════════════════════════════════════════════
   엔진 결과 → calc (261010 오너 방침: 프론트의 자체 계산식(폴백)을 삭제한다 — 증여세·양도세·취득세·상속세 화면과 같은 방식)

   재산세 화면에는 세액을 «스스로» 계산하는 코드가 없다. 금액은 엔진(`POST /v1/calc/property`)이 준 값뿐이고,
   엔진 값이 없으면 금액 필드(totalTax 등)를 아예 두지 않는다. 엔진 호출 결과는 셋이다.
     · 유효 응답  — HTTP 200 + 오류 없음 + calc.상태 가 'ok'(상태 키가 없으면 유효 응답이 아니다) + 필수 숫자 키(세액·재산세본세·지방교육세·도시지역분·과세표준)가 유한한 실수
                    (window.jtValidCalc) → precise:true 와 각 금액 필드. «소방분»은 엔진이 계산하지 않아 항상 null — 필수 키가 아니다
     · 거부       — HTTP 200 인데 calc.오류 가 있거나 calc.상태 가 'ok' 가 아님(needs_input·unsupported)·상태 키가 없음(형식 오류 — 연결 장애가 아니다), 또는 HTTP 4xx(408·429 제외)
                    → precise:false, engineState:'refused', engineMessage(엔진이 준 오류 문구 — «입력이 더 필요합니다» 안내에 그대로 보인다)
     · 연결 실패  — 네트워크 오류·타임아웃·HTTP 5xx·408·429·calc 없음·깨진 응답·상태 'error'(엔진 내부 실패) → precise:false, engineState:'down'
   ══════════════════════════════════════════════════════════════════════════ */
const PROP_NO_STATUS_MESSAGE = '엔진 응답 형식이 맞지 않습니다(상태 없음) — 잠시 후 다시 시도하거나 상담을 이용하세요';
const PROP_ENGINE_REQUIRED = ['세액', '재산세본세', '지방교육세', '도시지역분', '과세표준'];
function propEngineVerdict(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return 'down';
  /* 새 엔진은 항상 «상태» 를 낸다 — 상태 키가 없는 응답은 금액으로 받지 않는다. 연결은 됐고 «형식이 맞지 않는» 것이므로
     연결 장애(down)가 아니라 거부(refused)로 분류한다(propCalcFromEngine 이 PROP_NO_STATUS_MESSAGE 를 안내한다).
     error = 엔진 내부 실패(입력 탓이 아니다 → 다시 시도), 그 밖에 ok 가 아니면(needs_input·unsupported 등) 거부. */
  if (!Object.prototype.hasOwnProperty.call(c, '상태')) return 'refused';
  if (c['상태'] !== 'ok') return c['상태'] === 'error' ? 'down' : 'refused';
  /* 공통 검증기(jtValidCalc)가 무효로 보는 명시적 오류 필드(error·detail 등)도 «거부»다 — 무결성 검사로 넘기면
     「연결 실패」로 잘못 안내된다. */
  if (c['오류'] || c.error || c.errors || c.detail || c.success === false) return 'refused';
  if (!window.jtValidCalc(c, PROP_ENGINE_REQUIRED)) return 'down';
  return 'ok';
}
function propCalcFromEngine(ej) {
  const c = ej && ej.calc;
  const verdict = propEngineVerdict(c);
  if (verdict === 'refused') {
    if (!Object.prototype.hasOwnProperty.call(c, '상태')) return { precise: false, engineState: 'refused', engineMessage: PROP_NO_STATUS_MESSAGE };
    const msg = [c['오류'], c.error].find(x => typeof x === 'string' && x.trim());
    return { precise: false, engineState: 'refused', engineMessage: msg ? msg.trim() : '' };
  }
  if (verdict !== 'ok') return { precise: false, engineState: verdict };
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x)) ? x : {};
  const np = obj(c['납부시기']);
  return {
    precise: true, engineVer: ej.version && ej.version.engine, engineVersion: ej.version || null, calculationReview: ej.review || null,
    totalTax: c['세액'], mainTax: c['재산세본세'], eduTax: c['지방교육세'], urbanTax: c['도시지역분'] || 0,
    taxBase: c['과세표준'], appliedRate: c['적용세율'], fairRatio: c['공정시장가액비율'],
    burdenApplied: c['세부담상한적용'] === true, burden: obj(c['세부담상한']), baseCap: obj(c['과세표준상한']),
    smallExempt: c['소액징수면제'] === true,
    firstHalf: np['7월'] || 0, secondHalf: np['9월'] || 0,
    steps: c['단계별계산'] || [],
    engineWarnings: c['경고사항'] || [],   // 엔진이 알리는 가정·경고(소방분 미계산·조례 가감 등) — 결과 화면에 그대로 보인다
  };
}
/* ── 작년 공시가격 자동 채움의 «출처 표식» 상태 전이 (순수 함수 — tests_property_request.js 가 vm 에서 그대로 돌린다) ─────────────
   auto = { opt, amt } — opt: 선택지 'input' 이 자동 채움이 둔 것, amt: 금액이 자동 채움이 둔 것(사용자가 손대면 해당 표식이 꺼진다).
   · 새 주소 조회가 시작되면 표식이 있는 값만 지운다(주소를 바꿨는데 이전 주소의 작년 금액이 되살아나지 않게). 표식 없는 값(사용자 값)은 보존한다.
   · 응답이 도착했을 때 사용자 값이 이미 있으면 덮어쓰지 않는다. */
function propPriorAutoUser(auto, what) {
  const a = auto || {};
  return what === 'amount' ? { opt: false, amt: false } : { opt: false, amt: !!a.amt };
}
function propPriorAutoReset(answers, auto) {
  const a = { ...answers }, cur = auto || {};
  if (cur.amt) delete a.priorYearStandardValueAmount;
  if (cur.opt) delete a.priorYearStandardValue;
  return { answers: a, auto: { opt: false, amt: false } };
}
function propPriorAutoApply(answers, auto, priorAmt) {
  const cur = auto || {};
  const userOwns = !!((answers.priorYearStandardValue && !cur.opt) || (answers.priorYearStandardValueAmount && !cur.amt));
  if (!(priorAmt > 0) || userOwns) return { answers, auto: cur, userOwns, filled: false };
  return { answers: { ...answers, priorYearStandardValue: 'input', priorYearStandardValueAmount: String(priorAmt) }, auto: { opt: true, amt: true }, userOwns: false, filled: true };
}
/* 올해·작년 조회가 «같은 세대» 인가 — 공동주택은 단지·동·호가 모두 같고 동·호가 비어 있지 않아야 한다(둘 다 비면 어느 세대인지 알 수 없다).
   개별주택은 단지·동·호가 비는 것이 정상이므로 올해·작년 종류(kind)가 같을 때만 본다(두 조회는 같은 주소·같은 동호 입력으로 부른다). */
function propPriorSameUnit(r, r2) {
  if (!r || !r2 || !r.kind || r.kind !== r2.kind) return false;
  if (r.kind === '개별주택') return true;
  if (r.kind !== '공동주택') return false;
  const m1 = r.matched, m2 = r2.matched;
  if (!m1 || !m2 || typeof m1 !== 'object' || typeof m2 !== 'object') return false;
  const sameStr = (x, y) => String(x == null ? '' : x).trim() === String(y == null ? '' : y).trim();
  const sameUn = (x, y) => (typeof window !== 'undefined' && window.jtUnitSame) ? window.jtUnitSame(x, y) : sameStr(x, y);
  if (!m1.dong || !m1.ho || !m2.dong || !m2.ho) return false;
  return sameStr(m1.complex, m2.complex) && sameUn(m1.dong, m2.dong) && sameUn(m1.ho, m2.ho);
}
/* 호출 자체가 던진 예외 — HTTP 4xx(callPropEngine 이 status 를 달아 던진다)는 엔진의 «거부», 그 밖은 «연결 실패» */
function propCalcFromEngineError(e) {
  /* 408(시간 초과)·429(호출 제한)는 입력 문제가 아니라 일시적 상태다 — 다시 시도를 안내한다 */
  return (e && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429)
    ? { precise: false, engineState: 'refused', engineMessage: '' }
    : { precise: false, engineState: 'down' };
}

async function callPropEngine(body) {
  const base = (typeof window !== 'undefined' && window.JT_ENGINE_BASE) || 'http://127.0.0.1:8000';
  const delays = [1000, 2000, 4000, 8000];
  let lastErr;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const to = ctrl ? setTimeout(() => ctrl.abort(), 25000) : null;
      const res = await fetch(base + '/v1/calc/property', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: ctrl ? ctrl.signal : undefined,
      });
      if (to) clearTimeout(to);
      if (!res.ok) { const _err = new Error('engine ' + res.status); _err.status = res.status; throw _err; }
      return await res.json();
    } catch (e) { lastErr = e; if (e && e.status >= 400 && e.status < 500) break; if (attempt < delays.length) await new Promise(r => setTimeout(r, delays[attempt])); }
  }
  throw lastErr;
}

/* 주소→공시가격 자동조회 (/v1/lookup/price) — 전 계산기 공통(window.jt*, 중복선언 방지).
   window.jtLookupPublicPrice(주소, 종류): 원본 응답. window.jtLookupHousePrice(주소): 주택 총액.
   주택은 공동주택 먼저→없으면 개별주택 폴백. 반환 {amount(총액 원), year, kind} 또는 null.
   (토지는 원/㎡ 단가라 면적 곱셈 필요 → 자동조회 미지원) */
if (typeof window !== 'undefined' && !window.jtLookupPublicPrice) {
  window.jtLookupPublicPrice = async function (address, housingKind, unit) {
    const base = window.JT_ENGINE_BASE || 'http://127.0.0.1:8000';
    const body = { address, housing_kind: housingKind };
    // 260720: 세대 특정. PNU는 **필지** 단위라 아파트 단지 전체가 한 PNU다.
    //   동·호가 없으면 엔진이 금액을 주지 않고 needs_unit_selection으로 되묻는다.
    //   (종전 엔진은 말없이 단지 최고가 세대를 반환했다 — 트리마제 기준 70억 오차)
    if (unit && unit.dong) body.dong = String(unit.dong);
    if (unit && unit.ho) body.ho = String(unit.ho);
    body.stdr_year = String((unit && unit.year) || new Date().getFullYear());
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    try {
    const res = await fetch(base + '/v1/lookup/price', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: ctrl.signal,
    });
    if (!res.ok) throw new Error('lookup ' + res.status);
    return await res.json();
    } finally { clearTimeout(timer); }
  };

  /* 주택 공시가격 조회 — 공동주택 먼저, 없으면 개별주택 폴백.
     반환 status:
       'ok'          금액 확정. matched(단지·동·호·면적)를 화면에 함께 띄워 "이 집이 맞습니까?"를 물을 것
       'needs_unit'  이 주소에 세대가 여럿이다. **금액을 쓰지 말고** 동·호를 되물어야 한다
       'region_only' 공시가격은 못 찾았지만 지역규제 판별은 유효(상가·오피스텔·신축 등)
       'none'        아무것도 못 찾음
     ⚠️ 하위호환: 어느 경우에도 `amount` 키를 채운다(확정 아니면 0). 기존 호출부의
        `r.amount > 0` 검사가 그대로 안전하게 동작하도록. */
  /* 동·호 표기 정규화 — **엔진의 _keys와 같은 2키 방식**이어야 한다.
       ① exact  : NFKC·대문자·구분자 제거·꼬리 동/호 제거   '103동'→'103'  'C'→'C'
       ② digits : 숫자만 + 앞의 0 제거                      '0103'→'103'
     하나라도 겹치면 같은 세대로 본다.
     ⚠️ 처음엔 ①만 비교했다가 **엔진이 매칭에 성공한 정상 결과를 프론트가 거부**했다
        (사용자 '0103' vs 엔진 반환 '103'). 검증이 과하면 기능이 죽는다 — 엔진과 규칙을 맞춘다. */
  window.jtNormUnit = function (v) {
    return String(v == null ? '' : v).normalize('NFKC').trim().toUpperCase()
      .replace(/[\s\-_.·]/g, '').replace(/(동|호)$/, '');
  };
  /* 비교용 정규형 — 앞자리 0만 없애고 **나머지는 그대로 둔다.**
       '0103'→'103'  'B0101'→'B101'  'B101'→'B101'(유지)  'C'→'C'  '１０３'→'103'
     ⚠️ "숫자만 뽑아 비교"하면 안 된다. 지하 'B101'과 지상 '101'이 둘 다 '101'이 되어
        **층이 다른 남의 집을 같은 집으로 본다.** 엔진에서 고친 오매칭을 프론트가
        되살리는 셈이라, 실제로 그 버그를 여기서 한 번 만들었다가 테스트로 잡았다.
        (DB 실측: 호 'B101' 2,549건 · 지하 'B01' 18,539건) */
  window.jtUnitKey = function (v) {
    return window.jtNormUnit(v).replace(/^([^0-9]*)0+(\d)/, '$1$2');
  };
  window.jtUnitSame = function (a, b) {
    const ka = window.jtUnitKey(a), kb = window.jtUnitKey(b);
    return !!ka && !!kb && ka === kb;
  };

  window.jtLookupHousePrice = async function (address, unit) {
    let lastRegion = null;
    for (const kind of ['공동주택', '개별주택']) {
      try {
        const r = await window.jtLookupPublicPrice(address, kind, unit);
        if (r && ['pending', 'upstream_error', 'not_configured', 'busy'].includes(r.status)) {
          const err = new Error(r.note || '자료 조회가 완료되지 않았습니다. 잠시 후 다시 조회하세요.');
          err.lookupStatus = r.status;
          err.retryAfter = r.retry_after;
          throw err;
        }
        if (r && r.region) lastRegion = r.region;

        // ⚠️ 260720 (Codex P1): needs_unit_selection을 **금액보다 먼저** 본다.
        //    엔진이 두 필드를 함께 돌려주는 순간(스키마 변경·부분 구현 등) 종전 순서로는
        //    "되물어야 하는데 금액이 확정"되어 최고가 반환 결함이 되살아난다.
        if (r && r.needs_unit_selection) {
          // 공동주택으로 확인된 주소다 — 개별주택 폴백을 시도하지 않는다
          return {
            status: 'needs_unit', amount: 0, kind, region: r.region || lastRegion,
            complex: r.matched_complex || '',
            unitCount: Number(r.unit_count) || 0,
            priceMin: Number(r.price_min) || 0,
            priceMax: Number(r.price_max) || 0,
            candidates: Array.isArray(r.unit_candidates) ? r.unit_candidates : [],
            note: r.note || '',
          };
        }

        const v = (r && r.valuations && r.valuations[0]) || null;
        if (r && !r.manual_input_required && v && Number(v.amount) > 0) {
          // ⚠️ 260720 (Codex): 서버가 돌려준 동·호가 **내가 요청한 것과 같은지** 확인한다.
          //    엔진이 유사 매칭하거나 식별값을 비워 보내면 남의 집 금액을 그대로 받는다.
          //    엔진에도 완전일치 규칙이 있지만, 프론트가 한 번 더 본다 — 여기가 마지막 방어선이다.
          // ⚠️ 260720 2차: **프론트가 자체 규칙으로 재검증하지 않는다.**
          //    처음엔 여기서 matched_dong/ho를 직접 대조했는데, 그 규칙이 엔진보다 엄격해
          //    **정상 매칭을 죽였다.** 실데이터에 괄호표기 호 '(201)' 6,650건·
          //    앞자리0 '001호' 10,431건이 있어, 사용자가 '201'을 치면 엔진은 맞다고
          //    확정하는데 프론트가 "표기가 다르다"며 거부하는 상황이 실제로 발생했다.
          //    → 판정은 엔진이 한다(exact/loose). 프론트는 **사용자에게 알리는 역할**만.
          //    'loose'면 금액은 채우되 입력값과 찾은 세대를 나란히 보여 확인을 받는다.
          const quality = r.match_quality || '';
          if (unit && (unit.dong || unit.ho) && quality === 'loose') {
            return {
              status: 'ok', amount: Number(v.amount), year: v.as_of_year || '', kind,
              region: r.region || lastRegion, loose: true, matchQuality: 'loose',
              asked: { dong: unit.dong || '', ho: unit.ho || '' },
              matched: {
                complex: r.matched_complex || '', dong: r.matched_dong || '',
                ho: r.matched_ho || '', area: Number(r.matched_area_m2) || 0,
              },
            };
          }
          return {
            status: 'ok', amount: Number(v.amount), year: v.as_of_year || '', kind,
            region: r.region || lastRegion, matchQuality: r.match_quality || '',
            matched: {
              complex: r.matched_complex || '', dong: r.matched_dong || '',
              ho: r.matched_ho || '', area: Number(r.matched_area_m2) || 0,
            },
          };
        }

        // 동·호를 줬는데 그 세대를 못 찾은 경우.
        // ⚠️ note 문자열 매칭은 취약하다(Codex P1) — 엔진이 문구를 바꾸면 깨진다.
        //    엔진에 error_code를 넣는 게 정답이나 스키마 변경이라 별건으로 남긴다.
        //    당장은 **문자열이 안 맞아도 폴백으로 새지 않게** 조건을 넓혀 둔다:
        //    동·호를 준 조회에서 공동주택이 금액을 못 주면 그 자체로 '세대 못 찾음'이다.
        if (kind === '공동주택' && unit && (unit.dong || unit.ho)) {
          return {
            status: 'unit_not_found', amount: 0, kind, region: r && r.region ? r.region : lastRegion,
            note: (r && r.note) || '입력하신 동·호를 이 단지에서 찾지 못했습니다. 다시 확인해 주세요.',
          };
        }
      } catch (e) { throw e; }
    }
    return lastRegion ? { status: 'region_only', amount: 0, region: lastRegion } : { status: 'none', amount: 0 };
  };

  /* 조회 결과를 사람이 확인할 수 있게 만드는 문구 — 3개 계산기가 동일하게 쓴다.
     금액만 보여주면 그게 내 집 값인지 알 수 없다. 반드시 무엇을 맞췄는지 함께 띄운다. */
  window.jtMatchedLabel = function (m) {
    if (!m) return '';
    const parts = [];
    if (m.complex) parts.push(m.complex);
    if (m.dong) parts.push(m.dong + '동');
    if (m.ho) parts.push(m.ho + '호');
    if (m.area > 0) parts.push(m.area.toFixed(1) + '㎡');
    return parts.join(' ');
  };
}

/* 무료 주소 검색 — 선택 주소와 동·호는 별도로 유지한다. */
window.JTAddressPick = function JTAddressPick({ onPick, disabled }) {
  const [open, setOpen] = React.useState(false);
  const [err, setErr] = React.useState('');
  const host = React.useRef(null);
  const trigger = React.useRef(null);
  const close = () => { setOpen(false); if (trigger.current) trigger.current.focus(); };
  React.useEffect(() => {
    if (!open) return;
    let active = true;
    const escape = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', escape);
    const sdk = window.kakao && window.kakao.Postcode ? Promise.resolve() : new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const timer = setTimeout(() => { script.remove(); reject(new Error('timeout')); }, 12000);
      script.src = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
      script.onload = () => { clearTimeout(timer); resolve(); };
      script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error('load')); };
      document.head.appendChild(script);
    });
    sdk.then(() => {
      if (!active || !host.current) return;
      new window.kakao.Postcode({ width: '100%', height: '100%', oncomplete: (data) => {
        if (!active) return;
        onPick(data.roadAddress || data.jibunAddress || data.address);
        close();
      }}).embed(host.current);
    }).catch(() => { if (active) setErr('주소 검색을 불러오지 못했습니다. 주소를 직접 입력해 주세요.'); });
    return () => { active = false; document.removeEventListener('keydown', escape); };
  }, [open]);
  return <>
    <button ref={trigger} type="button" className="jt-btn jt-btn--ghost" disabled={disabled}
      onClick={() => { setErr(''); setOpen(true); }}>주소 검색·선택</button>
    {open && <div style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,.5)', display: 'grid', placeItems: 'center' }}>
      <div role="dialog" aria-modal="true" aria-label="주소 검색" style={{ width: 'min(520px,95vw)', background: '#fff', padding: 12, borderRadius: 8 }}>
        <button type="button" autoFocus className="jt-btn jt-btn--ghost" onClick={close}>닫기</button>
        {err ? <p role="alert">{err}</p> : <div ref={host} style={{ height: 'min(520px,75vh)' }} />}
      </div>
    </div>}
  </>;
};

/* ═══ 동·호 되묻기 (공용) ═══════════════════════════════════════════════
   이 주소에 세대가 여럿일 때 뜬다. 재산세·취득세·종부세 계산기가 동일하게 쓴다.
   왜 되묻나: PNU는 **필지** 단위라 아파트 단지 전체가 한 PNU다. 동·호 없이는
   어느 집인지 특정할 수 없고, 종전 엔진은 그럴 때 말없이 단지 최고가 세대를
   반환했다(트리마제 기준 5.16억짜리 집에 75.03억 — 70억 오차).
   금액을 추측해 채우느니 한 번 더 묻는다. */
if (typeof window !== 'undefined' && !window.JTUnitAsk) {
  window.JTUnitAsk = function JTUnitAsk({ info, busy, onPick, commercial = false }) {
    const [d, setD] = React.useState('');
    const [h, setH] = React.useState('');
    if (!info) return null;
    // 앱 전역 formatWon("5억 1,600만원")을 쓴다. 없으면 원 단위로 폴백.
    // ⚠️ `jtFormatWon`이라는 전역은 존재하지 않는다(실측) — 그걸 기대하면 조용히 폴백만 탄다.
    const won = (n) => (typeof window.formatWon === 'function'
      ? window.formatWon(Number(n))
      : Number(n).toLocaleString('ko-KR') + '원');
    const submit = () => { if (d.trim() || h.trim()) onPick({ dong: d.trim(), ho: h.trim() }); };
    const inputStyle = {
      width: '100%', padding: '10px 12px', fontSize: 15, border: '1px solid rgba(0,0,0,.22)',
      borderRadius: 6, boxSizing: 'border-box',
    };
    return (
      <div style={{
        marginTop: 12, padding: '16px 18px', background: '#FFFDF5',
        border: '1px solid #C9A227', borderRadius: 8,
      }}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>
          {commercial ? '조회할 호를 입력해 주세요' : '어느 집인지 알려주세요'}
        </div>
        <p style={{ margin: '0 0 12px', fontSize: 13.5, color: '#5a5a5a', lineHeight: 1.65 }}>
          {info.complex ? <strong>{info.complex}</strong> : '이 주소'}에 {commercial ? '고시된 호가' : '세대가'}{' '}
          <strong>{info.unitCount.toLocaleString('ko-KR')}곳</strong> 있습니다
          {info.priceMin > 0 && info.priceMax > 0 && (
            <> — 공시가격이 {won(info.priceMin)}부터 {won(info.priceMax)}까지 다릅니다</>
          )}.
          <br />{commercial ? '동·호를 입력하면 해당 호의 기준시가 참고액을 조회합니다.' : <>동·호를 넣으시면 <strong>그 집의 공시가격</strong>을 정확히 찾아 드립니다.</>}
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 110px', minWidth: 100 }}>
            <label style={{ fontSize: 12, color: '#777', display: 'block', marginBottom: 4 }}>동</label>
            <input style={inputStyle} value={d} onChange={e => setD(e.target.value)}
              placeholder="예: 101 (없으면 비워두세요)" inputMode="text"
              onKeyDown={e => { if (e.key === 'Enter') submit(); }} />
          </div>
          <div style={{ flex: '1 1 110px', minWidth: 100 }}>
            <label style={{ fontSize: 12, color: '#777', display: 'block', marginBottom: 4 }}>호</label>
            <input style={inputStyle} value={h} onChange={e => setH(e.target.value)}
              placeholder="예: 1203" inputMode="text"
              onKeyDown={e => { if (e.key === 'Enter') submit(); }} />
          </div>
        </div>
        <div style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="jt-btn jt-btn--primary" style={{ borderRadius: 0 }}
            disabled={busy || !(d.trim() || h.trim())} onClick={submit}>
            {busy ? '찾는 중…' : commercial ? '이 호로 조회' : '이 세대로 조회'}
          </button>
          <span style={{ fontSize: 12, color: '#888' }}>
            {commercial ? '동이 없으면 호만 입력하세요.' : "'101동'·'0101'처럼 적으셔도 됩니다. 모르시면 공시가격을 직접 입력하셔도 돼요."}
          </span>
        </div>
      </div>
    );
  };
}

function JTReportProperty({ setRoute, onBack }) {
  const [step, setStep] = usePropState(0);
  const [answers, rawSetAnswers] = usePropState({});
  const [loading, rawSetLoading] = usePropState(false);
  const [report, rawSetReport] = usePropState(null);
  const [err, rawSetErr] = usePropState(null);
  const [phase, setPhase] = usePropState('quick');
  const [quickReport, rawSetQuickReport] = usePropState(null);
  const inputSession=useJTInputSession(()=>{rawSetReport(null);rawSetLoading(false);rawSetErr(null);rawSetQuickReport(null);});
  const setAnswers=update=>{inputSession.invalidate();rawSetAnswers(update);};
  const setReport=rawSetReport;
  const setLoading=rawSetLoading;
  const setErr=rawSetErr;
  const setQuickReport=rawSetQuickReport;

  // 주소→공시가격 자동조회 상태 (주택 standardValue 단계)
  const [laddr, setLaddr] = usePropState('');
  const [lbusy, setLbusy] = usePropState(false);
  const [linfo, setLinfo] = usePropState(null); // {ok:bool, msg:string}
  const [unitAsk, setUnitAsk] = usePropState(null); // 260720: 세대 여럿 → 동·호 되묻기
  // ⚠️ 260720 (Codex P0): 비동기 경합 방어. 주소 A 조회 뒤 B를 조회하면 A의 늦은 응답이
  //    B의 화면(되묻기·금액·안내문)을 덮는다. 요청마다 번호를 매기고 **최신 것만** 반영한다.
  const jtReqSeq = React.useRef(0);
  // ⚠️ 260720 2차 (Codex P0): seq만으로는 부족하다. 요청 도중 사용자가 **주소를 고치면**
  //    seq는 그대로라 옛 응답이 새 주소 화면에 그대로 적용된다.
  //    최신 주소를 ref로 들고, 응답 시점에 조회 당시 주소와 다르면 버린다.
  const jtAddrRef = React.useRef('');
  // ⚠️ 260720 3R (Codex P0): 종전엔 useEffect로 ref를 갱신했는데, effect는 **렌더 이후**에
  //    돌기 때문에 "주소 변경 렌더 ~ effect 실행" 사이에 응답이 도착하면 ref가 아직 옛 주소다.
  //    → 옛 응답이 반영되거나(위험) 최신 응답이 버려진다. 입력 시점에 **동기로** 갱신한다.
  const cancelLookup = () => {
    ++jtReqSeq.current;
    setLbusy(false);
    setLinfo(null);
    setUnitAsk(null);
  };
  React.useEffect(() => () => { ++jtReqSeq.current; }, []);
  const lookupAuto = React.useRef({ standardValue: false, isUrbanArea: false });
  const resetLookupValues = () => {
    const prior = priorAutoRef.current;
    const auto = lookupAuto.current;
    if (!prior.opt && !prior.amt && !auto.standardValue && !auto.isUrbanArea) return;
    const next = propPriorAutoReset(answersRef.current, prior);
    if (auto.standardValue) delete next.answers.standardValue;
    if (auto.isUrbanArea) delete next.answers.isUrbanArea;
    priorAutoRef.current = next.auto;
    lookupAuto.current = { standardValue: false, isUrbanArea: false };
    answersRef.current = next.answers;
    setAnswers(next.answers);
  };
  const setLaddrSync = (v) => {
    cancelLookup();
    if (v.trim() !== jtAddrRef.current.trim()) resetLookupValues();
    jtAddrRef.current = v;
    setLaddr(v);
  };
  // 주소 조회가 «작년 공시가격»을 자동으로 채웠는지 — 사용자가 손대면 꺼진다. 다른 주소 조회에서 작년 값을 못 찾았을 때
  // 자동으로 채운 낡은 값만 치우기 위한 표식이다(사용자가 직접 넣은 값은 건드리지 않는다).
  const priorAutoRef = React.useRef({ opt: false, amt: false });
  // 비동기 응답이 도착했을 때의 «최신» 답 — 조회를 기다리는 동안 사용자가 작년 공시가격을 직접 넣었는지 본다
  const answersRef = React.useRef({});

  React.useEffect(() => {
    const base = (typeof window !== 'undefined' && window.JT_ENGINE_BASE) || '';
    if (base) { fetch(base + '/health', { method: 'GET' }).catch(function () {}); }
  }, []);

  answersRef.current = answers;
  const allVisible = PROP_QS.filter(q => !q.showIf || q.showIf(answers));
  /* quickIf: 답에 따라 빠른 계산 단계에 올라오는 문항(주택 + 2023년 과세 → 작년 본세) */
  const isQuickQ = (q) => q.tier === 'quick' || !!(q.quickIf && q.quickIf(answers));
  const visibleQs = phase === 'quick' ? allVisible.filter(isQuickQ) : allVisible.filter(q => !isQuickQ(q));
  const total = visibleQs.length;
  const safeStep = Math.min(step, total - 1);
  const cur = visibleQs[safeStep];
  const isLast = safeStep === total - 1;
  const setAns = (id, v) => setAnswers(a => ({ ...a, [id]: v }));

  const canNext = (cur = visibleQs[safeStep]) => {
    if (!cur) return false;
    if (cur.freeform) return true;
    if (cur.numeric) { if (cur.optional && !(cur.requiredIf && cur.requiredIf(answers))) return true; const v = Number(answers[cur.id]); return !isNaN(v) && v > 0; }
    /* 금액 칸이 붙은 선택지(작년 공시가격 「직접 입력」)는 금액이 있어야 다음으로 간다 */
    if (cur.amountId && answers[cur.id] === cur.amountWhen) { const v = Number(answers[cur.amountId]); return !isNaN(v) && v > 0; }
    return !!answers[cur.id];
  };

  const setAutoAnswer = (id, value) => {
    lookupAuto.current[id] = true;
    setAns(id, value);
  };
  const doAddrLookup = async (unit) => {
    if (!laddr.trim()) return;
    const addrNow = laddr.trim();
    // 되묻기 제출인데 그 사이 주소가 바뀌었으면 폐기 — 이전 주소의 동·호가 새 주소로 가면 안 된다
    if (unit && unitAsk && unitAsk.addr && unitAsk.addr !== addrNow) { setUnitAsk(null); return; }
    const mySeq = ++jtReqSeq.current;
    // 두 갈래로 나눈다:
    //   seqStale : 더 새 요청이 시작됨 → busy 해제 판단용(이걸로 막으면 busy가 영구히 남는다)
    //   stale    : seq가 낡았거나 **그 사이 주소가 바뀜** → 화면 상태 반영 금지
    const seqStale = () => jtReqSeq.current !== mySeq;
    const stale = () => seqStale() || (jtAddrRef.current || '').trim() !== addrNow;
    setLbusy(true); setLinfo(null);
    /* 새 주소 조회가 시작되면 자동 채움 표식이 있는 작년 값(이전 주소의 것)을 지운다 — 사용자가 직접 넣은 값은 보존한다 */
    resetLookupValues();
    if (!unit) setUnitAsk(null);   // 주소를 새로 조회하면 이전 되묻기는 닫는다
    try {
      let r;
      const deadline = Date.now() + 60000;
      for (;;) {
        try {
          r = await window.jtLookupHousePrice(addrNow, unit);
          break;
        } catch (error) {
          if (stale()) return;
          if (error.lookupStatus !== 'pending') throw error;
          const seconds = Math.max(2, Number(error.retryAfter) || 5);
          if (Date.now() + seconds * 1000 > deadline) {
            setLinfo({ ok: false, msg: '아직 자료를 받지 못했어요. 공시가격을 직접 입력하거나 잠시 후 다시 조회해 주세요.' });
            return;
          }
          setLinfo({ ok: true, msg: '해당 연도 자료를 준비 중입니다. ' + seconds + '초 후 자동으로 다시 조회합니다. 공시가격을 직접 입력하셔도 됩니다.' });
          await new Promise(resolve => setTimeout(resolve, seconds * 1000));
          if (stale()) return;
        }
      }
      if (stale()) return;
      setLinfo(null);
      // 260720: 이 주소에 세대가 여럿 — 금액을 채우지 않고 동·호를 되묻는다
      if (r && r.status === 'needs_unit') {
        setUnitAsk({ ...r, addr: addrNow });
        const reg = r.region;
        if (reg && reg.urban_area_likely === true) setAutoAnswer('isUrbanArea', 'yes');
        else if (reg && reg.urban_area_likely === false) setAutoAnswer('isUrbanArea', 'no');
        return;
      }
      if (r && (r.status === 'unit_not_found' || r.status === 'unit_mismatch')) {
        setLinfo({ ok: false, msg: r.note || '입력하신 동·호를 찾지 못했어요. 다시 확인해 주세요.' });
        return;
      }
      // ⚠️ 260720 3R (Codex P1): 금액만 보고 반영하지 않는다. 응답 계약을 확인한다 —
      //    상태가 'ok'이고, 유한한 양수이며, match_quality가 허용값일 때만.
      //    (업무 규칙 재검증이 아니라 계약 검증이다 — 이건 프론트가 해야 한다)
      const contractOk = r && r.status === 'ok'
        && Number.isFinite(Number(r.amount)) && Number(r.amount) > 0
        && ['', 'exact', 'loose'].indexOf(r.matchQuality === undefined ? '' : r.matchQuality) >= 0;
      if (contractOk) {
        /* 같은 주소·동·호의 «작년» 공시가격을 한 번 더 찾는다(과세표준상한 §110③). 못 찾으면 조용히 두고 사용자가 입력한다.
           await 뒤에는 다시 stale 을 본다 — 그 사이 주소가 바뀌었으면 이 응답 전체를 버린다. */
        let priorAmt = 0;
        try {
          const priorYear = new Date().getFullYear() - 1;
          const r2 = await window.jtLookupHousePrice(addrNow, { ...(unit || {}), year: String(priorYear) });
          /* 채우는 조건 — 응답이 «작년» 것임을 스스로 밝히고(year), 올해 조회와 «같은 세대» 일 때만(propPriorSameUnit:
             공동주택은 단지·동·호가 모두 같고 동·호가 비어 있지 않아야 하며, 개별주택은 종류가 같을 때). */
          const sameUnit = propPriorSameUnit(r, r2);
          if (sameUnit && r2 && r2.status === 'ok' && Number(r2.amount) > 0 && r2.year && String(r2.year) === String(priorYear)) priorAmt = Number(r2.amount);
        } catch (pe) { priorAmt = 0; }
        if (stale()) return;
        setUnitAsk(null);
        setAutoAnswer('standardValue', String(r.amount));
        /* 조회를 기다리는 사이 사용자가 작년 공시가격을 직접 골랐거나 넣었다면(자동 채움 표식이 없는 값) 덮어쓰지 않는다.
           올해 공시가격이 자동 조회로 «바뀌었는데» 작년 값이 사용자 것이면 다시 확인하라고 알린다. */
        const prevThis = (answersRef.current || {}).standardValue;
        const ap = propPriorAutoApply(answersRef.current || {}, priorAutoRef.current, priorAmt);
        if (ap.filled) {
          setAns('priorYearStandardValue', 'input'); setAns('priorYearStandardValueAmount', String(priorAmt));
          priorAutoRef.current = ap.auto; answersRef.current = ap.answers;
        } else priorAmt = 0;
        const recheckPrior = ap.userOwns && String(prevThis || '') !== String(r.amount);
        const kindLabel = r.kind === '공동주택' ? '아파트·연립·다세대' : '단독·다가구주택';
        const ml = window.jtMatchedLabel && window.jtMatchedLabel(r.matched);
        // ⚠️ 금액만 보여주면 그게 내 집 값인지 알 수 없다. 무엇을 맞췄는지 반드시 함께.
        // 260720: 엔진이 'loose'(숫자는 같은데 표기가 다름)로 맞춘 경우 그 차이를 드러낸다.
        //   실데이터에 '(201)'·'001호' 같은 표기가 있어 정상적으로 발생한다. 거부하지 않고 알린다.
        const looseNote = r.loose
          ? ` (입력하신 ${[r.asked.dong && r.asked.dong + '동', r.asked.ho && r.asked.ho + '호'].filter(Boolean).join(' ')} → 찾은 세대 ${[r.matched.dong && r.matched.dong + '동', r.matched.ho && r.matched.ho + '호'].filter(Boolean).join(' ')} — 표기가 조금 다릅니다)`
          : '';
        let msg = ml
          ? `${ml} — ${r.year ? r.year + '년 ' : ''}공시가격 ${formatWon(r.amount)}을 자동 입력했어요.${looseNote} 이 집이 맞는지 확인해 주세요. ⚠️ 대단지 아파트는 동·호에 따라 공시가격이 크게 다릅니다 — 부동산공시가격알리미(realtyprice.kr)에서 내 세대 금액을 꼭 대조하세요.`
          : `${r.year ? r.year + '년 ' : ''}공시가격 ${formatWon(r.amount)}을 자동 입력했어요 (${kindLabel}). ⚠️ 대단지 아파트는 동·호에 따라 공시가격이 크게 다릅니다 — 부동산공시가격알리미(realtyprice.kr)에서 내 세대 금액을 꼭 대조하세요.`;
        // 도시지역 자동선택(근사) — 주소 기준. 재산세 도시지역분(0.14%) 판정용
        const reg = r.region;
        if (reg && reg.urban_area_likely === true) { setAutoAnswer('isUrbanArea', 'yes'); msg += ` ${reg.sigungu || '해당 지역'}은 도시지역으로 자동판단했어요(다르면 뒤 단계에서 수정).`; }
        else if (reg && reg.urban_area_likely === false) { setAutoAnswer('isUrbanArea', 'no'); msg += ' 비도시지역으로 자동판단했어요(다르면 수정).'; }
        if (priorAmt > 0) msg += ` 작년 공시가격 ${formatWon(priorAmt)}도 찾았어요.`;
        else if (recheckPrior) msg += ' ⚠️ 올해 공시가격이 바뀌었으니 앞서 넣으신 작년 공시가격을 다시 확인하세요.';
        msg += ' 값이 맞는지 확인하고 다음으로 진행하세요.';
        setLinfo({ ok: true, msg });
      } else if (r && r.region) {
        // 공시가격은 못 찾았지만 지역판별은 됨
        const reg = r.region;
        if (reg.urban_area_likely === true) setAutoAnswer('isUrbanArea', 'yes');
        else if (reg.urban_area_likely === false) setAutoAnswer('isUrbanArea', 'no');
        setLinfo({ ok: false, msg: '이 주소의 공시가격은 찾지 못했어요(상가·오피스텔·신축 등). 공시가격은 직접 입력하시고, 도시지역 여부는 자동판단했어요.' });
      } else {
        setLinfo({ ok: false, msg: '이 주소의 공시가격을 찾지 못했어요(상가·오피스텔·신축 등은 미수록일 수 있어요). 공시가격을 직접 입력해 주세요.' });
      }
    } catch (e) {
      // ⚠️ 260720 2차 (Codex P0): 여기에 가드가 없으면 **먼저 쏜 요청이 늦게 실패**했을 때
      //    이미 성공한 최신 화면을 '오류'로 덮어쓴다.
      if (!stale()) setLinfo({ ok: false, msg: e.lookupStatus ? e.message : '조회 중 오류가 발생했어요. 잠시 후 다시 시도하거나 직접 입력해 주세요.' });
    } finally { if (!seqStale()) setLbusy(false); }   // 주소가 바뀌어도 busy는 반드시 해제
  };

  const runAnalysis = async () => {
    const missing = visibleQs.findIndex(q => !canNext(q));
    if (missing >= 0) { inputSession.invalidate(); setStep(missing); return; }
    const inputRequest=inputSession.begin();
    const setReport=inputSession.sink(inputRequest,rawSetReport);
    const setLoading=inputSession.sink(inputRequest,rawSetLoading);
    const setErr=inputSession.sink(inputRequest,rawSetErr);
    const setQuickReport=inputSession.sink(inputRequest,rawSetQuickReport);
    setReport(null);

    setLoading(true); setErr(null);
    try {
      /* ★ «불확정 입력»은 엔진을 부르기 «전»에 막는다 (260806 Codex R20 P1).
         판정 함수는 2층인데 ①불확정 층은 calc.precise 와 무관하다 — 그래서 여기서
         precise:true 로 불러 ①층만 본다. 못 낼 값이면 요청 자체가 낭비이고,
         「모르겠다」고 답한 사실이 기본값으로 둔갑해 엔진까지 가지도 않는다.
         엔진 응답 직후의 게이트는 ②엔진 값 없음(거부·연결 실패)을 잡는다. */
      if (propFallbackGaps(answers, { precise: true }).length > 0) {
        /* precise:true 로 저장하는 이유 — 렌더가 같은 판정 함수를 다시 부르는데,
           precise:false 로 두면 ②폴백 한계 사유까지 붙어 «엔진 POST 를 멈춘 이유»와
           다른 항목이 화면에 뜬다 (260806 Codex R21 P2). preEngineBlock 은 그 상태를
           «정밀 계산 성공»과 구분하기 위한 표식이다. */
        const unknownRep = { calc: { precise: true, preEngineBlock: true }, commentary: null, quick: phase === 'quick' };
        setReport(unknownRep);
        if (phase === 'quick') setQuickReport(unknownRep);
        return;
      }
      /* ★ 엔진 값이 없으면 금액 필드가 «없는» calc 가 된다(propCalcFromEngine 주석) — 자체 계산식으로 메우지 않는다.
         유효 응답이면 precise:true, 거부면 engineState:'refused', 연결 실패면 engineState:'down'. */
      let calc;
      const reqBody = mapAnswersToProperty(answers);
      if (!reqBody) {
        /* 위 ①층 게이트가 먼저 막으므로 여기까지 오지 않는다 — 요청을 만들 수 없는 불확정 입력이면 엔진을 부르지 않는다(방어) */
        calc = { precise: false, engineState: 'refused', engineMessage: '' };
      } else {
        try {
          calc = propCalcFromEngine(await callPropEngine(reqBody));
        } catch (e) {
          console.warn('재산세 엔진 호출 실패', e);
          calc = propCalcFromEngineError(e);
        }
      }

      /* ★ AI 프롬프트를 만들기 «전»에 막는다. 화면에서 금액을 가려도 이 호출이 먼저 나가면
         폴백 세액이 외부로 흘러간다 — 260806 Codex P0 로 실제 그러고 있었다.
         렌더와 «같은 함수»로 판정해야 규칙이 두 벌로 갈라지지 않는다. */
      if (propFallbackGaps(answers, calc).length > 0) {
        const blockedRep = { calc, commentary: null, quick: phase === 'quick' };
        setReport(blockedRep);
        if (phase === 'quick') setQuickReport(blockedRep);
        return;
      }

      if(answers.ownerType==='corporate') {
        const rep={calc,commentary:{headline:'확인한 법인 유형과 입력 사실에 따른 계산입니다.',cautions:[],saving_ideas:[],followup:['주택별 공시가격','법인 유형 확인 자료','전년도 고지서']},quick:phase==='quick'};
        setReport(rep);if(phase==='quick')setQuickReport(rep);return;
      }
      let commentary;
      try {
        if (!(window.claude && window.claude.complete)) throw new Error('claude 미가용');
        const prompt = `너는 한국 세무사다. 아래 재산세 계산을 보고 JSON으로만 답하라.\n종류:${answers.propertyKind} 공시가격:${formatWon(Number(answers.standardValue) || 0)} 총세액:${formatWon(calc.totalTax)}\n{"headline":"한줄요약","cautions":[{"title":"","detail":""}],"saving_ideas":[{"title":"","detail":""}],"followup":["필요자료"]}`;
        const txt = await window.claude.complete(prompt);
        commentary = JSON.parse(txt.match(/\{[\s\S]*\}/)[0]);
      } catch (cErr) {
        commentary = {
          headline: '재산세는 매년 6월 1일 소유자에게, 공시가격 기준으로 부과됩니다.',
          cautions: [
            { title: '과세기준일 6월 1일', detail: '6월 1일 현재 소유자가 그 해 재산세를 전부 냅니다. 6월 1일 직전 매도/직후 매수가 유리합니다(지방세법 §114).' },
            { title: '납부 시기', detail: '주택 재산세는 7월과 9월에 절반씩 나눠 냅니다(20만원 이하는 지자체 조례에 따라 7월에 한꺼번에 부과될 수 있음). 건축물은 7월, 토지는 9월.' },
            { title: '공시가격 기준', detail: '실거래가가 아니라 정부 고시 공시가격 × 공정시장가액비율이 과세표준입니다.' },
          ],
          saving_ideas: [
            { title: '1세대 1주택 특례', detail: '공시 9억 이하 1세대 1주택은 특례세율과 낮은 공정시장가액비율로 세금이 크게 줄어듭니다(§111의2).' },
          ],
          followup: ['공시가격(부동산공시가격알리미)', '재산세 고지서(전년도)', '주민등록등본(세대·주택 수)'],
        };
      }

      const rep = { calc, commentary, quick: phase === 'quick' };
      setReport(rep);
      if (phase === 'quick') setQuickReport(rep);
    } catch (e) { console.error(e); setErr(e.message || '계산 중 오류가 발생했습니다.'); }
    finally { setLoading(false); }
  };

  const goDetail = () => { setReport(null); setPhase('detail'); setStep(0); };
  const goNext = () => { if (cur?.id === 'standardValue') cancelLookup(); if (isLast) runAnalysis(); else setStep(s => s + 1); };
  const goPrev = () => {
    if (cur?.id === 'standardValue') cancelLookup();
    if (safeStep > 0) { setStep(s => s - 1); return; }
    if (phase === 'detail') { setPhase('quick'); setStep(0); setReport(quickReport); return; }
    onBack();
  };

  const editQuestion = index => {
    cancelLookup();
    inputSession.invalidate();
    setStep(index);
  };

  if (loading) {
    return (
      <div className="jt-container">
        <JTReportShell inputReview={{questions:visibleQs,answers,onEdit:editQuestion}} title="재산세 계산" subtitle="검증 엔진으로 계산 중…" stepIdx={total} stepTotal={total} onBack={() => {}} tag="LIVE">
          <div className="jt-report-loading"><div className="jt-report-loading__spinner" />검증된 세금 엔진으로 계산하고 있습니다…<br /><span style={{ fontSize: 13, opacity: 0.7 }}>처음 사용 시 엔진을 깨우느라 최대 30초까지 걸릴 수 있어요.</span></div>
        </JTReportShell>
      </div>
    );
  }

  if (report) {
    const { calc, commentary } = report;
    /* 엔진 값이 없거나(down·refused) 입력이 불확정이면 숫자를 내지 않는다 (261010: 자체 계산식 없음). */
    const propGaps = propFallbackGaps(answers, calc);
    const propBlocked = propGaps.length > 0;
    /* ★ 차단이면 «결과 화면을 아예 만들지 않는다».
       가릴 것을 하나씩 세는 방식은 새 표현이 늘 때마다 샜다(260806: 계산표·공유버튼·
       AI 코멘터리·절세전략 문구가 차례로 발견). 조기 반환은 «세지 않아도» 안전하다. */
    if (propBlocked) {
      /* 사유 구분: ①입력 불확정 → 'input' / 엔진이 거부(입력 부족·지원 안 함) → 'refused' / 그 밖(연결 실패·미지정) → 'down' */
      const propBlockReason = propFallbackGaps(answers, { precise: true }).length > 0 ? 'input' : (calc.engineState === 'refused' ? 'refused' : 'down');
      const propBlockTag = propBlockReason === 'input' ? '정밀 계산 필요' : (propBlockReason === 'refused' ? '입력이 더 필요합니다' : '계산 엔진 연결 실패');
      return (
        <div className="jt-container">
          <JTReportShell inputReview={{questions:visibleQs,answers,onEdit:editQuestion}} title="재산세 계산 결과" subtitle={propBlockTag} stepIdx={total} stepTotal={total} onBack={() => setReport(null)} tag="LIVE">
            {/* 'down' 은 패널 본문이 사유를 이미 말한다 — 같은 뜻의 사유 목록을 한 번 더 내지 않는다 */}
            <JTFallbackBlocked gaps={propBlockReason === 'down' ? [] : propGaps} onRetry={runAnalysis} reason={propBlockReason} />
            <div className="jt-report-q__nav" style={{ marginTop: 16 }}>
              <button className="jt-btn jt-btn--ghost" onClick={() => { setReport(null); setPhase('quick'); setStep(0); setAnswers({}); }}>처음부터 다시</button>
            </div>
          </JTReportShell>
        </div>
      );
    }
    return (
      <div className="jt-container">
        <JTReportShell inputReview={{questions:visibleQs,answers,onEdit:editQuestion}} title="재산세 계산 결과" subtitle="재산세 정밀 계산" stepIdx={total} stepTotal={total} onBack={() => setReport(null)} tag="LIVE">
          <div className="jt-report-result__grade jt-grade-mid">
            <div className="jt-report-result__grade-label">{report.quick ? '빠른 예상 재산세(연간 총액)' : '재산세·부가세목 계산 소계 (지원 범위 확인 필요)'}</div>
            <div className="jt-report-result__grade-val">{formatWon(calc.totalTax)}</div>
          </div>

          {report.quick && calc.appliedRate && (
            <p style={{ textAlign: 'center', margin: '0 0 16px', fontSize: 14, opacity: 0.8 }}>
              {answers.propertyKind} · 공시가격 {formatWon(Number(answers.standardValue) || 0)} 기준, 적용세율 약 {calc.appliedRate}로 계산했어요.
            </p>
          )}

          {report.quick && (
            <div className="jt-report-result__section" style={{ background: 'var(--bg-1,#f7f5f0)', borderLeft: '4px solid var(--accent,#2a6d4f)', padding: '14px 18px', marginBottom: 16 }}>
              <p style={{ margin: '0 0 12px', lineHeight: 1.65 }}>
                <strong>기본 정보로 낸 빠른 예상치예요.</strong> 더 정확히 하면 세액이 달라질 수 있어요. <strong>도시지역분(0.14%)은 「도시지역」으로 가정해 이미 포함</strong>했으니, 비도시지역이면 그만큼 줄어듭니다 —<br />
                {answers.propertyKind === '주택'
                  ? '여러 채 합산 등. 1세대1주택이면 낮은 공정비율(43~45%)이 반영됐어요 — 공시 9억 이하면 세율 특례까지, 9억 초과면 공정비율만 적용됩니다.'
                  : answers.propertyKind === '토지'
                  ? '토지 종류(종합/별도/분리)·세부담 상한(전년세액).'
                  : '세부담 상한(전년세액).'}
              </p>
              <button className="jt-btn jt-btn--primary" onClick={goDetail}>더 정확히 계산하기 →</button>
            </div>
          )}

          <section className="jt-report-result__section">
            <h3>세금 구성</h3>
            <table className="jt-report-calc">
              <tbody>
                <tr><th>과세표준 (공시가격 × 공정비율 {calc.fairRatio})</th><td>{formatWon(calc.taxBase)}</td></tr>
                <tr><th>적용세율</th><td>{calc.appliedRate}</td></tr>
                <tr><th>재산세 본세</th><td>{formatWon(calc.mainTax)}</td></tr>
                <tr><th>지방교육세 (본세의 20%)</th><td>{formatWon(calc.eduTax)}</td></tr>
                {calc.urbanTax > 0 && <tr><th>{calc.burden && calc.burden['도시지역분적용'] ? '도시지역분 (세부담 상한 적용 후)' : '도시지역분 (과표 × 0.14%)'}</th><td>{formatWon(calc.urbanTax)}</td></tr>}
                <tr><th><strong>연간 총 납부세액</strong></th><td><strong>{formatWon(calc.totalTax)}</strong></td></tr>
              </tbody>
            </table>
            {(calc.firstHalf > 0 || calc.secondHalf > 0) && (
              <div style={{ background: 'var(--bg-1,#f7f5f0)', padding: '10px 16px', marginTop: 10, borderRadius: 8, fontSize: 14 }}>
                <strong>납부 시기:</strong> {calc.firstHalf > 0 && calc.secondHalf > 0
                  ? `7월 ${formatWon(calc.firstHalf)} + 9월 ${formatWon(calc.secondHalf)} (절반씩 나눠 납부)`
                  : calc.firstHalf > 0
                  ? `7월 ${formatWon(calc.firstHalf)} (전액)`
                  : `9월 ${formatWon(calc.secondHalf)} (전액)`} <span style={{ opacity: 0.7 }}>(지방세법 §115)</span>
              </div>
            )}
            {calc.baseCap && calc.baseCap['적용'] && (
              <div style={{ background: 'var(--bg-1,#f7f5f0)', padding: '10px 16px', marginTop: 10, borderRadius: 8, fontSize: 14 }}>
                <strong>과세표준상한액 적용(§110③):</strong> 공시가격 × 비율 {formatWon(calc.baseCap['상한전과세표준'])} → 상한 {formatWon(calc.baseCap['상한액'])}
              </div>
            )}
            {calc.burdenApplied && (
              <div style={{ background: '#fff7ea', borderLeft: '4px solid #d08b00', padding: '12px 16px', marginTop: 12, borderRadius: 8 }}>
                ⚠️ 세부담 상한이 적용되어, 전년 대비 일정 한도까지만 올랐습니다(지방세법 §122).
                {calc.burden && typeof calc.burden['근거'] === 'string' && calc.burden['근거'] && <div>근거: {calc.burden['근거']}{typeof calc.burden['상한율'] === 'string' && calc.burden['상한율'] ? ` · 상한율 ${calc.burden['상한율']}` : ''}</div>}
                {calc.burden && calc.burden['본세적용'] && <div>본세 {formatWon(calc.burden['상한전본세'])} → {formatWon(calc.mainTax)}</div>}
                {calc.burden && calc.burden['도시지역분적용'] && <div>도시지역분 {formatWon(calc.burden['상한전도시지역분'])} → {formatWon(calc.urbanTax)}</div>}
              </div>
            )}
            {calc.smallExempt && (
              <div style={{ background: 'var(--bg-1,#f7f5f0)', padding: '10px 16px', marginTop: 10, borderRadius: 8, fontSize: 14 }}>
                2천원 미만이라 징수하지 않습니다(§119)
              </div>
            )}
          </section>

          {calc.steps && calc.steps.length > 0 && (
            <section className="jt-report-result__section">
              <h3>단계별 계산 (법조문 근거)</h3>
              <table className="jt-report-calc">
                <tbody>
                  {calc.steps.map((s, i) => (
                    <tr key={i}><th><JTCalculationStepLabel step={s} formatArticle={propFmtArticle} /></th><td>{propFormatStepValue(s['항목'], s['금액'])}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {calc.engineWarnings && calc.engineWarnings.length > 0 && (
            <section className="jt-report-result__section" style={{ background: '#fff7ea', borderLeft: '4px solid #d08b00', padding: '12px 16px', borderRadius: 8 }}>
              <h3 style={{ marginTop: 0 }}>확인이 필요한 점</h3>
              <ul style={{ margin: 0, paddingLeft: 18 }}>{calc.engineWarnings.map((w, i) => <li key={i} style={{ marginBottom: 4 }}>{w}</li>)}</ul>
            </section>
          )}

          <section className="jt-report-result__section" style={{ background: '#f0f7f3', borderLeft: '4px solid #2a6d4f', padding: '12px 16px', borderRadius: 8 }}>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
              재산세는 <strong>매년 6월 1일 기준 소유자</strong>에게 그 해 전액 부과됩니다(지방세법 §114). 6월 1일 직전 매도·직후 매수가 그 해 재산세 부담 면에서 유리합니다. 공시가격은 부동산공시가격알리미(realtyprice.kr)에서 확인하세요.
            </p>
          </section>

          {commentary && commentary.headline && (
            <section className="jt-report-result__section">
              <h3>자동 분석</h3>
              <p style={{ fontWeight: 600 }}>{commentary.headline}</p>
              {(commentary.cautions || []).map((c, i) => (
                <div key={i} style={{ marginBottom: 8 }}><strong>· {c.title}</strong> — {c.detail}</div>
              ))}
            </section>
          )}

          {/* ★ 차단 중에는 «공유·전송»도 막는다 — 화면에서 금액을 가려도
              kakaoSummary·reportSummary·reportDetail 에 폴백 세액이 담겨 클립보드와
              Web3Forms 로 나간다 (260806 Codex P0). 막은 척이 되는 대표 경로다. */}
          {typeof JTReportConvert === 'function' && !propBlocked && (
            <JTReportConvert engineVersion={calc.engineVersion} calculationReview={calc.calculationReview}
              calcId="property"
              completeEligible={true}
              precise={calc.precise}
              quick={report.quick}
              reportType="재산세"
              reportSummary={`${answers.propertyKind} 공시 ${formatWon(Number(answers.standardValue) || 0)} → 연 ${formatWon(calc.totalTax)}`}
              reportDetail={buildPropDetail(answers, calc, commentary)}
              kakaoSummary={buildPropKakao(answers, calc)}
              setRoute={setRoute}
            />
          )}

          <div className="jt-report-q__nav" style={{ marginTop: 16 }}>
            <button className="jt-btn jt-btn--ghost" onClick={() => { setReport(null); setPhase('quick'); setStep(0); setAnswers({}); }}>처음부터 다시</button>
            <button className="jt-btn jt-btn--ghost" onClick={onBack}>← 세금 계산기</button>
          </div>
        </JTReportShell>
      </div>
    );
  }

  if (!cur) { onBack(); return null; }

  return (
    <div className="jt-container">
      <button className="jt-btn jt-btn--ghost" onClick={() => { window.location.hash = "/report/workspace"; }}>보유세 사건 입력·저장 작업대 열기</button>
      <JTReportShell inputReview={{questions:visibleQs,answers,onEdit:editQuestion}} title="재산세 계산" subtitle={phase === 'quick' ? '종류·공시가격만 넣으면 예상 재산세를 바로 보여드려요.' : '도시지역·세부담 상한까지 반영해 더 정확히 계산합니다.'} stepIdx={safeStep} stepTotal={total} onBack={goPrev} tag="LIVE">
        <JTVWorldAttributes propertyKind={answers.propertyKind} onApplyValue={value => { cancelLookup(); resetLookupValues(); setAns('standardValue', String(value)); }} />
        {err && <div style={{ background: '#fdeeec', borderLeft: '4px solid #c0392b', padding: '12px 16px', marginBottom: 16, borderRadius: 8 }}>{err}</div>}
        <div className="jt-report-q">
          <div className="jt-report-q__section">{cur.section}</div>
          <h2>{cur.q}</h2>
          {cur.sub && <p className="jt-report-q__sub">{cur.sub}</p>}

          {cur.opts && (
            <div className="jt-report-q__opts">
              {cur.opts.map(o => (
                <button key={o[0]} className={'jt-report-q__opt' + (answers[cur.id] === o[0] ? ' is-selected' : '')} onClick={() => { if (cur.id === 'isUrbanArea') lookupAuto.current.isUrbanArea = false;
                  if (cur.id === 'propertyKind' && answers.propertyKind !== o[0]) { cancelLookup(); resetLookupValues(); setLaddr(''); jtAddrRef.current = ''; }
                  if (cur.amountId) priorAutoRef.current = propPriorAutoUser(priorAutoRef.current, 'option'); setAns(cur.id, o[0]); }}>
                  <span className="jt-report-q__opt-mark">{answers[cur.id] === o[0] ? '●' : '○'}</span>
                  <span><strong>{o[1]}</strong>{o[2] ? <span style={{ opacity: 0.7 }}> · {o[2]}</span> : null}</span>
                </button>
              ))}
            </div>
          )}

          {cur.amountId && answers[cur.id] === cur.amountWhen && (
            <div style={{ marginTop: 12 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 4 }}>작년 공시가격 (원)</label>
              <JTNumericInput money className="jt-report-q__input" type="text" inputMode="numeric" placeholder="예: 550,000,000"
                value={answers[cur.amountId]}
                onChange={e => { priorAutoRef.current = propPriorAutoUser(priorAutoRef.current, 'amount'); window.jtSetNumericAns(setAns, cur.amountId, e.target.value, true); }} />
              {Number(answers[cur.amountId]) > 0 && (
                <div style={{ fontSize: 14, color: 'var(--accent,#2a6d4f)', marginTop: 6 }}>= {propKoreanAmountOrWon(Number(answers[cur.amountId]))}</div>
              )}
            </div>
          )}

          {cur.id === 'standardValue' && answers.propertyKind === '주택' && (
            <div style={{ background: 'var(--bg-1,#f7f5f0)', border: '1px solid #dfe3dc', borderRadius: 10, padding: '14px 16px', marginBottom: 14 }}>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>🔎 주소로 공시가격 자동조회 <span style={{ fontWeight: 400, opacity: 0.7, fontSize: 13 }}>(선택 — 아파트·빌라·단독주택)</span></div>
              <p style={{ margin: '0 0 10px', fontSize: 13, opacity: 0.8, lineHeight: 1.55 }}>주소를 넣으면 국토교통부 공시가격을 찾아 아래 칸에 자동으로 채워드려요. 직접 입력하셔도 됩니다.</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <window.JTAddressPick onPick={setLaddrSync} disabled={lbusy} />
                <input className="jt-report-q__input" style={{ flex: '1 1 220px', margin: 0 }} type="text"
                  placeholder="예: 서울 종로구 자하문로36길 16-14"
                  value={laddr} onChange={e => setLaddrSync(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !lbusy) doAddrLookup(); }} />
                {/* ⚠️ onClick={doAddrLookup} 로 두면 React가 **이벤트 객체를 첫 인자**로 넘겨
                    doAddrLookup(unit)의 unit 자리에 들어간다. 반드시 화살표로 감쌀 것. */}
                <button className="jt-btn jt-btn--primary" style={{ flex: '0 0 auto' }} disabled={lbusy || !laddr.trim()} onClick={() => doAddrLookup()}>
                  {lbusy ? '조회 중…' : '공시가격 조회'}
                </button>
              </div>
              {linfo && (
                <div style={{ marginTop: 10, fontSize: 13.5, lineHeight: 1.55, padding: '9px 12px', borderRadius: 8,
                  background: linfo.ok ? '#eaf5ee' : '#fff7ea', borderLeft: '4px solid ' + (linfo.ok ? '#2a6d4f' : '#d08b00') }}>
                  {linfo.msg}
                </div>
              )}
              {/* JTUnitAsk는 ReportProperty.jsx에 정의된다. 이 파일이 먼저 로드될 수 있고,
                  정의가 실패하면 window.JTUnitAsk가 undefined라 렌더가 통째로 죽는다 —
                  되묻기가 필요 없는 평시에도. 존재 확인 후에만 렌더한다. */}
              {unitAsk && window.JTUnitAsk && (
                <window.JTUnitAsk info={unitAsk} busy={lbusy} onPick={(u) => doAddrLookup(u)} />
              )}
            </div>
          )}

          {cur.numeric && (
            <div>
              <JTNumericInput money={!!cur.money} className="jt-report-q__input" type="text" inputMode="numeric" placeholder={cur.placeholder || ''}
                value={answers[cur.id]}
                onChange={e => {
                  if (cur.id === 'standardValue') { cancelLookup(); lookupAuto.current.standardValue = false; }
                  window.jtSetNumericAns(setAns, cur.id, e.target.value, !!cur.money);
                }} />
              {cur.money && Number(answers[cur.id]) > 0 && (
                <div style={{ fontSize: 14, color: 'var(--accent,#2a6d4f)', marginTop: 6 }}>= {propKoreanAmountOrWon(Number(answers[cur.id]))}</div>
              )}
            </div>
          )}

          {cur.freeform && (
            <textarea className="jt-report-q__input" rows={3} placeholder={cur.placeholder || ''}
              value={answers[cur.id] || ''} onChange={e => setAns(cur.id, e.target.value)} />
          )}

          <div className="jt-report-q__nav">
            <button className="jt-btn jt-btn--ghost" onClick={goPrev}>← 이전</button>
            <button className="jt-btn jt-btn--primary" disabled={!canNext()} onClick={goNext}>
              {isLast ? (phase === 'quick' ? '빠른 결과 보기 →' : '결과 보기 →') : '다음 →'}
            </button>
          </div>
        </div>
      </JTReportShell>
    </div>
  );
}

/* 금액 한글 보조(억/만) — 공통 헬퍼 없으면 간단 표기 */
function propKoreanAmountOrWon(n) {
  if (typeof acqKoreanAmount === 'function') return acqKoreanAmount(n);
  if (!n || n <= 0) return '';
  const units = [[1_0000_0000_0000, '조'], [1_0000_0000, '억'], [1_0000, '만'], [1, '']];
  let rest = n, s = '';
  for (const [u, label] of units) { const q = Math.floor(rest / u); if (q > 0) { s += q.toLocaleString('ko-KR') + label + ' '; rest -= q * u; } }
  return s.trim() + '원';
}

window.JTReportProperty = JTReportProperty;

/* 공개 자료를 선택해 조회한다. 원자료 금액은 세액·시가로 자동 반영하지 않는다. */
window.jtLookupVWorld = async function (payload) {
  const base = window.JT_ENGINE_BASE || '';
  if (!base) throw new Error('조회 서비스 연결 설정이 필요합니다.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(base + (payload ? '/v1/lookup/vworld-attributes' : '/v1/lookup/vworld-catalog'), {
      method: payload ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' },
      ...(payload ? { body: JSON.stringify(payload) } : {}), signal: controller.signal,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : '조회 조건 또는 서비스 연결을 확인해 주세요.');
    return data;
  } finally { clearTimeout(timer); }
};

window.jtVWorldPriceInput = function (apiId, parameters, result, propertyKind) {
  if (propertyKind !== '주택' || ![28, 31].includes(apiId) || result?.status !== 'ok' || result.total_count !== 1 || result.items?.length !== 1) return null;
  const row = result.items[0];
  if (!/^[0-9]{19}$/.test(parameters.pnu || '') || parameters.stdrYear !== '2026' || row.pnu !== parameters.pnu || String(row.stdrYear) !== parameters.stdrYear) return null;
  if (apiId === 31 && (!parameters.dongNm || !parameters.hoNm || !window.jtUnitSame(row.dongNm, parameters.dongNm) || !window.jtUnitSame(row.hoNm, parameters.hoNm))) return null;
  const value = Number(apiId === 28 ? row.housePc : row.pblntfPc);
  return Number.isSafeInteger(value) && value > 0 && value < 1e15 ? value : null;
};

function JTVWorldAttributes({ propertyKind, onApplyValue }) {
  const [catalog, setCatalog] = React.useState(null);
  const [apiId, setApiId] = React.useState(3);
  const [parameters, setParameters] = React.useState({});
  const [result, setResult] = React.useState(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const generation = React.useRef(0);
  const locked = React.useRef(false);
  React.useEffect(() => () => { ++generation.current; }, []);
  const definitions = catalog?.operations || [];
  const definition = definitions.find(item => item.id === apiId);
  const rows = Array.isArray(result?.items) ? result.items : [];
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))];
  const labels = result?.field_labels || {};
  const priceInput = window.jtVWorldPriceInput(apiId, parameters, result, propertyKind);
  const statuses = { ok: '조회됨', no_data: '자료 없음', pending: '국내 자료 수집 중입니다. 잠시 후 다시 조회하세요.', busy: '국내 자료 수집 대기', upstream_error: '제공기관 조회 실패', not_configured: '자료 연결 설정 필요' };
  function invalidate() { ++generation.current; setResult(null); setError(''); }
  async function loadCatalog() {
    if (locked.current || catalog) return;
    locked.current = true; setBusy(true); setError('');
    const current = ++generation.current;
    try {
      const data = await window.jtLookupVWorld();
      if (current === generation.current) setCatalog(data);
    } catch (e) { if (current === generation.current) setError(e.message || '자료 목록을 불러오지 못했습니다.'); }
    finally { locked.current = false; setBusy(false); }
  }
  async function lookup(page = 1) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError(''); setResult(null);
    const current = ++generation.current;
    try {
      const data = await window.jtLookupVWorld({ api_id: apiId, parameters, page, rows: 100 });
      if (current === generation.current) setResult(data);
    } catch (e) { if (current === generation.current) setError(e.message || '자료 조회에 실패했습니다.'); }
    finally { locked.current = false; setBusy(false); }
  }
  return <details style={{ marginBottom: 20, border: '1px solid #dfe3dc', borderRadius: 10, padding: 16 }} onToggle={event => { if (event.currentTarget.open) loadCatalog(); }}>
    <summary style={{ cursor: 'pointer', fontWeight: 600 }}>토지·건물·통계 자료 조회 46종</summary>
    <p>세무 검토·강의·연구에 필요한 공개 원자료를 선택하세요. 자료의 기준시점과 단위를 확인한 뒤 사용하세요.</p>
    {error && <p role="alert">{error} <button type="button" disabled={busy} onClick={loadCatalog}>목록 다시 불러오기</button></p>}
    {catalog && <form onSubmit={event => { event.preventDefault(); lookup(); }}>
      <label style={{ display: 'block', marginBottom: 12 }}>조회 자료
        <select value={apiId} disabled={busy} onChange={event => { invalidate(); setApiId(Number(event.target.value)); setParameters({}); }} style={{ display: 'block', width: '100%', padding: 10 }}>
          {definitions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <p>{definition?.description}</p>
      {definition?.parameters.map(parameter => <label key={parameter.name} style={{ display: 'block', marginBottom: 12 }}>
        {parameter.description || parameter.name} · {parameter.required ? '필수' : '선택'}
        <input required={parameter.required} maxLength={100} value={parameters[parameter.name] || ''} disabled={busy}
          onChange={event => { invalidate(); setParameters(prior => ({ ...prior, [parameter.name]: event.target.value })); }} style={{ display: 'block', width: '100%', padding: 10 }} />
      </label>)}
      <button type="submit" disabled={busy}>{busy ? '조회 중…' : '자료 조회하기'}</button>
    </form>}
    {!catalog && busy && <p role="status">자료 목록을 불러오는 중입니다.</p>}
    {result && <div aria-live="polite">
      <h3>{statuses[result.status] || '응답 확인 필요'}</h3>
      <p>{result.note || result.error}</p>
      {result.source && <p>출처: {result.source}</p>}
      {result.total_count != null && <p>전체 {Number(result.total_count).toLocaleString('ko-KR')}건 · {result.page}페이지 · 이번 조회 {rows.length}건</p>}
      {rows.length > 0 && <div style={{ overflowX: 'auto' }}><table><thead><tr>{columns.map(key => <th key={key}>{labels[key] || key}</th>)}</tr></thead><tbody>
        {rows.map((row, index) => <tr key={index}>{columns.map(key => <td key={key}>{String(row[key] ?? '—')}</td>)}</tr>)}
      </tbody></table></div>}
      {Number(result.page) > 1 && <button type="button" disabled={busy} onClick={() => lookup(result.page - 1)}>이전 페이지</button>}
      {result.has_more && <button type="button" disabled={busy} onClick={() => lookup(result.page + 1)}>다음 페이지</button>}
      {priceInput != null && <button type="button" disabled={busy} onClick={() => onApplyValue(priceInput)}>확인한 주택 공시가격을 재산세 입력에 반영</button>}
      <p>현재 조회 자료는 과거 이력을 대신하지 않습니다. 조회 실패를 0원이나 자료 없음으로 바꾸지 않으며 확정 세액·시가로 자동 입력하지 않습니다.</p>
    </div>}
  </details>;
}
