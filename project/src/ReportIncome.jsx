/* @jsx React.createElement */
/* 종합소득세 계산기 — 사업·근로·금융·연금 소득 합산 → 검증 엔진 /v1/calc/income(소득세법 §55).
   인적·자녀·연금저축 세액공제·§59 근로소득세액공제 반영. 추계 vs 장부 비교는 상담 영역(엔진 미보유 경비율 환각 방지).
   엔진 다운 시 폴백 세액을 만들지 않고 '정밀 계산 필요'로 안내(잘못된 세액 방지).
   공통 헬퍼(formatWon·JTReportShell·JTReportConvert·acqKoreanAmount)는 먼저 로드된 파일의 전역 사용. */

const { useState: useIncState } = React;

const INC_QS = [
  {
    id: 'businessIncome',
    tier: 'quick',
    section: '사업·프리랜서 소득',
    q: '2026년 사업·프리랜서 「소득금액」이 얼마인가요? (원)',
    sub: '이 계산기는 2026년 귀속 기준입니다. 같은 해 매출(수입)에서 확인된 필요경비를 뺀 「순이익」을 넣어 주세요. 직장 급여만 있으면 0으로 두세요. 경비를 모르면 장부·증빙을 확인한 뒤 계산해 주세요.',
    numeric: true, money: true, optional: true,
    placeholder: '예: 60,000,000 (없으면 0)',
  },
  {
    id: 'salaryIncome',
    tier: 'quick',
    section: '근로소득',
    q: '직장 급여(근로소득) 총급여는 얼마인가요? (원)',
    sub: '직장에서 받은 1년 총급여(세전 연봉). 사업·프리랜서만 있으면 0으로 두세요. 사업소득과 근로소득이 둘 다 있으면 합산해 종합소득세를 계산합니다.',
    numeric: true, money: true, optional: true,
    placeholder: '예: 0 (없으면 0)',
  },
  {
    id: 'spouse',
    section: '부양가족',
    q: '배우자가 있나요? (기본공제 대상)',
    sub: '소득요건(연 100만원 이하 등)을 충족하는 배우자가 있으면 1인당 150만원 인적공제를 받습니다(소득세법 §50).',
    opts: [['yes', '네, 있습니다', '본인+배우자 공제'], ['no', '아니오', '본인만']],
  },
  {
    id: 'dependents',
    section: '부양가족',
    q: '본인·배우자 외 부양가족(부모·자녀 등)은 몇 명인가요?',
    sub: '소득요건을 충족하는 부양가족 수(부모·20세 이하 자녀 등). 1인당 150만원 인적공제(소득세법 §50). 없으면 0.',
    numeric: true, optional: true,
    placeholder: '예: 2 (없으면 0)',
  },
  {
    id: 'children',
    section: '부양가족',
    q: window.jtLaw('childTaxCredit.question2026', '2026년 귀속 자녀세액공제 대상 자녀·손자녀는 몇 명인가요?'),
    sub: window.jtLaw('childTaxCredit.guidance2026', '2026년 기본공제대상인 자녀(입양자·위탁아동 포함)와 손자녀 중 2016년 12월 31일 이전 출생자로 공제요건을 확인한 인원만 입력하세요. 부칙상 2026년은 9세 이상이지만 2017년 출생자는 연령단계 특례에서 제외됩니다. 기본공제의 소득·나이·장애인 예외 등 요건도 확인하세요. 출산·입양 추가공제 인원과 구별합니다. 없으면 0.'),
    numeric: true, optional: true,
    placeholder: '예: 1 (없으면 0)',
  },
  {
    id: 'interestIncome',
    tier: 'quick',
    section: '금융소득',
    q: '이자소득이 있나요? 연 합계 금액 (원)',
    sub: '예금·적금·채권 이자 등 1년 합계. 이자+배당이 연 2,000만원을 넘으면 종합과세됩니다(소득세법 §62 비교과세). 사업·근로 없이 금융소득만 있어도 계산됩니다. 없으면 0.',
    numeric: true, money: true, optional: true,
    placeholder: '예: 0 (없으면 0)',
  },
  {
    id: 'dividendIncome',
    tier: 'quick',
    section: '금융소득',
    q: '배당소득이 있나요? 연 합계 금액 (원)',
    sub: '주식·펀드 배당 등 1년 합계. 국내 법인 배당은 Gross-up 가산 후 배당세액공제로 상쇄됩니다(§17③·§56). 이자+배당이 2,000만원을 넘으면 종합과세. 없으면 0.',
    numeric: true, money: true, optional: true,
    placeholder: '예: 0 (없으면 0)',
  },
  {
    id: 'ordinaryWithholding', tier: 'quick', section: '금융소득 원천징수',
    q: '입력한 이자·배당은 모두 국내에서 일반세율로 원천징수된 조건부 종합과세 금융소득인가요?',
    sub: '금융기관 원천징수 내역을 기준으로 확인해 주세요. 국내에서 원천징수되지 않은 소득이나 별도 특례가 적용되는 소득은 따로 검토해야 합니다.',
    opts: [['yes', '예, 모두 확인했습니다'], ['unknown', '아니오 또는 확인이 필요합니다']],
    showIf: a => incSmallFinancialTotal(a),
  },
  {
    id: 'dividendType',
    tier: 'quick',
    section: '금융소득',
    q: '그 배당은 어디에서 받은 것인가요?',
    /* 260806 엔진 실측(POST /v1/calc/income): 다른 소득이 있으면 Gross-up 여부로 세액이 갈린다.
         사업 5억 + 배당 2억 → grossup 240,160,000 / 미적용 251,760,000 (1,160만원)
         사업 3억 + 배당 1억 → 122,190,000 / 128,190,000 (600만원)
       종전엔 이 문항 없이 «무조건 국내 배당»으로 보내 외국 배당이 «적게» 나왔다. */
    sub: '국내 배당도 모두 Gross-up 대상은 아닙니다. 원천징수영수증의 배당가산 대상 여부를 확인해 주세요. 일반 공모펀드·ETF 분배금은 보통 비대상이고, 일부 집합투자기구는 예외가 있습니다. 외국 배당은 외국납부세액공제까지 확인해야 합니다.',
    showIf: (a) => (Number(a.dividendIncome) || 0) > 0,
    opts: [
      ['domestic', 'Gross-up 대상 국내 배당만', '원천징수영수증으로 대상 여부 확인'],
      ['domestic_other', 'Gross-up 비대상 국내 배당만', '일반 공모펀드·ETF 등 — 대상 여부 확인'],
      ['mixed_grossup', '국내 대상·비대상 배당이 섞여 있음', '대상 금액 직접 입력'],
      ['foreign', '외국 법인 배당만 (해외주식·해외 ETF)', '외국납부세액공제 — 상담'],
      ['mixed', '국내·외국이 섞여 있음', '금액 분리 필요 — 상담'],
      ['unsure', '모르겠어요', '상담 안내'],
    ],
  },
  {
    id: 'nationalPension',
    section: '공제 항목',
    q: '2026년 국민연금 납입액은 얼마인가요? (소득공제)',
    sub: '1년간 낸 국민연금 보험료(전액 소득공제, 소득세법 §51의3). 모르면 0으로 두고 상담에서 확인하세요.',
    numeric: true, money: true, optional: true,
    placeholder: '예: 3,000,000 (없으면 0)',
  },
  {
    id: 'pensionSavings',
    section: '공제 항목',
    q: '연금저축 납입액은 얼마인가요? (세액공제)',
    sub: '개인연금저축계좌에 넣은 1년 금액. 연 600만원까지 12~15% 세액공제로 세금을 줄여줍니다(소득세법 §59의3). 사업자·프리랜서가 가장 흔히 놓치는 절세 항목. 없으면 0.',
    numeric: true, money: true, optional: true,
    placeholder: '예: 6,000,000 (없으면 0)',
  },
  {
    id: 'irp',
    section: '공제 항목',
    q: 'IRP·퇴직연금 납입액은 얼마인가요? (세액공제)',
    sub: 'IRP(개인형 퇴직연금)에 넣은 1년 금액. 위 연금저축과 합쳐 연 900만원까지 12~15% 세액공제를 받습니다(소득세법 §59의3). 없으면 0.',
    numeric: true, money: true, optional: true,
    placeholder: '예: 3,000,000 (없으면 0)',
  },
  {"id": "pensionIncome", "section": "추가 계산 입력", "q": "종합과세 대상 공적연금 총연금액 (원)", "sub": "비과세분을 제외한 과세 대상 총연금액입니다. 사적연금 분리과세 선택은 이 입력으로 계산하지 않습니다.", "numeric": true, "money": true, "optional": true, "tier": "quick"},
  {"id": "grossupEligible", "section": "추가 계산 입력", "q": "국내 배당 중 배당가산 대상 금액 (원)", "sub": "대상·비대상 합계가 아닌 대상 금액만 입력하세요. 원천징수영수증으로 확인한 0원도 입력할 수 있습니다.", "numeric": true, "money": true, "optional": true, "tier": "quick", showIf: (a) => Number(a.dividendIncome)>0 && a.dividendType==='mixed_grossup'},
  {"id": "dividendPaidYear", "section": "추가 계산 입력", "q": "배당 지급연도", "sub": "배당가산 대상 배당의 실제 지급연도를 입력하세요. 연도별 배당이 섞이면 따로 검토해야 합니다.", "numeric": true, "money": false, "optional": true, "tier": "quick", showIf: (a) => Number(a.dividendIncome)>0 && ['domestic','mixed_grossup'].includes(a.dividendType)},
  {"id": "elderlyDependents", "section": "추가 계산 입력", "q": "기본공제 대상 중 경로우대 대상 인원", "sub": "본인을 제외하고 위에서 입력한 배우자·부양가족 중 해당 인원만 입력하세요.", "numeric": true, "money": false, "optional": true},
  {"id": "disabledDependents", "section": "추가 계산 입력", "q": "기본공제 대상 중 장애인 인원", "sub": "본인을 제외하고 위에서 입력한 배우자·부양가족 중 해당 인원만 입력하세요.", "numeric": true, "money": false, "optional": true},
  {"id": "healthInsurance", "section": "추가 계산 입력", "q": "소득공제 대상 건강보험료 납입액 (원)", "sub": "필요경비에 이미 반영한 금액은 중복 입력하지 마세요. 소득공제 대상 여부를 확인한 금액만 입력하세요.", "numeric": true, "money": true, "optional": true},
  {
    id: 'context',
    section: '추가 사항',
    q: '추가로 알려주실 내용이 있나요? (선택)',
    sub: '업종, 노란우산공제, 중소기업특별세액감면, 의료비·기부금·교육비 등 특별세액공제 대상이 있으면 적어주세요(이 항목들은 본 계산에 미반영 — 상담에서 반영).',
    freeform: true, optional: true,
    placeholder: '예: 음식점업 / 노란우산 연 300만 납입 / 의료비 500만',
  },
];

/* 불확정 입력 차단 — 종소세는 «간이 폴백»이 없어 ②층(폴백 한계)이 필요 없다.
   여기 있는 건 «엔진이 있어도 못 메우는» 것뿐이다. 다른 계산기와 시그니처를 맞춰
   같은 규약(runAnalysis 게이트 + 렌더 조기 반환)으로 쓴다. */
function incSmallFinancialTotal(answers) {
  const total = (Number(answers.interestIncome) || 0) + (Number(answers.dividendIncome) || 0);
  return total > 0 && total <= 20000000;
}

function incFallbackGaps(answers, calc) {
  const dividend = Number(answers.dividendIncome) || 0;
  return window.jtFallbackGaps([
    { when: incSmallFinancialTotal(answers) && answers.ordinaryWithholding !== 'yes',
      why: '금융소득의 국내 원천징수 여부와 적용 세율을 확인해야 분리과세 여부를 판단할 수 있습니다.' },
    { when: dividend > 0 && answers.dividendType === 'mixed_grossup' && (answers.grossupEligible == null || String(answers.grossupEligible).trim() === '' || !Number.isSafeInteger(Number(answers.grossupEligible)) || Number(answers.grossupEligible) < 0 || Number(answers.grossupEligible) > dividend),
      why: '배당가산 대상·비대상 국내 배당의 금액을 나눠야 합니다. 원천징수영수증을 확인하고 배당가산 대상 금액을 입력해 주세요.' },
    /* ★ foreign 도 막는다 — 260806 엔진 실측: foreign_tax_paid·foreign_tax_credit 어느 이름으로
       보내도 결과가 128,190,000 으로 «동일»했다. 즉 엔진이 외국납부세액공제(§57)를 받지 않는다.
       외국 배당은 현지 원천세가 이미 떼여 있는데 그게 공제되지 않아 세금이 «많게» 나온다.
       처음엔 「외국은 grossup 만 빼면 정확하다」고 봤는데, 확인해 보니 반쪽이었다. */
    { when: dividend > 0 && answers.dividendType === 'foreign',
      why: '외국 법인 배당입니다 — Gross-up 대상이 아닌 것까지는 반영되지만, 현지에서 이미 떼인 세금을 빼 주는 외국납부세액공제(소득세법 §57)를 계산 엔진이 아직 지원하지 않아 세금이 «많게» 나옵니다. 상담에서 정확히 반영해 드립니다.' },
    { when: dividend > 0 && answers.dividendType === 'mixed',
      why: '국내·외국 배당이 섞여 있습니다 — 국내분만 Gross-up(§17③) 대상이라 금액을 나눠야 계산됩니다. 섞인 채로는 세금이 «적게» 나옵니다(실측: 사업 5억+배당 2억이면 1,160만원 차이).' },
    { when: dividend > 0 && (answers.dividendType === 'unsure' || !answers.dividendType),
      why: '배당을 어디에서 받았는지 확인되지 않았습니다 — 국내 법인 배당인지에 따라 Gross-up·배당세액공제가 갈립니다(실측 최대 1,160만원 차이).' },
  ]);
}

function incomeExtraInputs(a) {
  const out = {};
  const read = (key, label) => {
    if (a[key] == null || String(a[key]).trim() === '') return undefined;
    const n = Number(a[key]);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error(label + '은 0 이상의 정수로 입력해 주세요.');
    return n;
  };
  for (const [key, field, label] of [['pensionIncome','pension_income','총연금액'],['elderlyDependents','elderly_dependents','경로우대 인원'],['disabledDependents','disabled_dependents','장애인 인원'],['healthInsurance','health_insurance','건강보험료']]) {
    const n=read(key,label); if(n!==undefined) out[field]=n;
  }
  const count=(Number(a.dependents)||0)+(a.spouse==='yes'?1:0);
  if ((out.elderly_dependents||0)>count || (out.disabled_dependents||0)>count) throw new Error('추가공제 인원은 기본공제 대상 배우자·부양가족 수를 넘을 수 없습니다.');
  if (Number(a.dividendIncome)>0 && ['domestic','mixed_grossup'].includes(a.dividendType)) {
    const y=read('dividendPaidYear','배당 지급연도');
    if (y!==undefined) { if(y<2000 || y>2026) throw new Error('배당 지급연도를 확인해 주세요(2000~2026).'); out.dividend_paid_year=y; }
    if(a.dividendType==='mixed_grossup') {
      const n=read('grossupEligible','배당가산 대상 금액');
      if(n===undefined || n>Number(a.dividendIncome)) throw new Error('배당가산 대상 금액을 전체 배당 이내로 입력해 주세요.');
      out.grossup_eligible_dividend=n;
    }
  }
  return out;
}

async function callIncomeEng(body) {
  const base = (typeof window !== 'undefined' && window.JT_ENGINE_BASE) || 'http://127.0.0.1:8000';
  const delays = [1000, 2000, 4000, 8000];
  let lastErr;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const to = ctrl ? setTimeout(() => ctrl.abort(), 25000) : null;
      const res = await fetch(base + '/v1/calc/income', {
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

function incKoreanAmount(n) {
  if (typeof acqKoreanAmount === 'function') return acqKoreanAmount(n);
  if (!n || n <= 0) return '';
  const units = [[1_0000_0000_0000, '조'], [1_0000_0000, '억'], [1_0000, '만'], [1, '']];
  let rest = n, s = '';
  for (const [u, label] of units) { const q = Math.floor(rest / u); if (q > 0) { s += q.toLocaleString('ko-KR') + label + ' '; rest -= q * u; } }
  return s.trim() + '원';
}

/* 계산이 반영하지 못한 것 — 접수 메일 위쪽에 따로 찍힌다 (261101). 직원이 결과 금액을
   그대로 안내하지 않도록, 화면의 ※ 안내와 같은 내용을 메일에도 싣는다. */
function buildIncomeCaveats(answers, calc) {
  if (calc?.separateOnly) return ['입력한 금융소득에 대한 일반 원천징수 예상액입니다.'];
  const C = ['총 세부담은 이미 낸 세금(근로소득 원천징수·3.3% 원천징수·중간예납) 차감 전 금액 — 실제 추가 납부·환급액은 다름'];
  if ((Number(answers.businessIncome) || 0) > 0) C.push('사업소득은 고객이 입력한 «소득금액(수입−경비)»을 그대로 썼음 — 매출 총액을 넣었는지 확인 필요');
  if (String(answers.context || '').trim()) C.push('고객 메모의 업종·공제·감면 항목(노란우산공제·기부금 등)은 계산에 반영 안 됨');
  return C;
}

/* 엔진에는 고객이 넣은 소득금액을 «총수입, 필요경비 0»으로 넘긴다 — 메일에 그 이름 그대로
   찍으면 고객이 매출을 넣은 것처럼 읽힌다. 메일에서는 입력값 이름으로 바꿔 적는다. */
const INC_STEP_MAIL_LABEL = { '사업소득 총수입': '사업소득금액(고객 입력값)' };
const INC_STEP_MAIL_SKIP = ['사업소득 필요경비', '사업소득금액'];

function buildIncomeDetail(answers, calc) {
  const L = ['■ 고객 입력 정보'];
  INC_QS.forEach(q => {
    if (q.showIf && !q.showIf(answers)) return;   // 숨겨진 문항(예: 배당 0원인데 배당 종류)의 낡은 답은 싣지 않는다
    if (q.freeform) return;                       // 자유 입력은 메일 위쪽 «고객메모»에 따로 싣는다
    const val = answers[q.id];
    if (val === undefined || val === null || val === '') return;
    let v = val;
    if (q.opts) { const o = q.opts.find(x => x[0] === val); if (o) v = o[1]; }
    else if (q.numeric && q.money) v = formatWon(Number(val));
    const ql = (q.q || q.id).replace(/\s*\([^)]*\)\s*$/, '').trim();
    L.push('  · ' + ql + ': ' + v);
  });
  if (calc.precise) {
    L.push('', '■ 계산 결과 (검증 엔진)');
    if (calc.separateOnly) {
      L.push('  · 금융소득 원천징수 (소득세): ' + formatWon(calc.determined));
      L.push('  · 지방소득세: ' + formatWon(calc.local));
      L.push('  · 예상 원천징수 합계: ' + formatWon(calc.total));
      return L.join('\n');
    }
    L.push('  · 과세표준: ' + formatWon(calc.taxBase));
    L.push('  · 산출세액: ' + formatWon(calc.calculated) + (calc.rate ? ' (' + calc.rate + ')' : ''));
    L.push('  · 결정세액(세액공제 반영): ' + formatWon(calc.determined));
    L.push('  · 지방소득세(10%): ' + formatWon(calc.local));
    L.push('  · 총 세부담: ' + formatWon(calc.total) + ' (이미 낸 세금 차감 전)');
    L.push('', '■ 단계별 계산');
    (calc.steps || []).forEach(s => {
      if (!s || !s.항목 || INC_STEP_MAIL_SKIP.includes(s.항목)) return;
      L.push('    - ' + (INC_STEP_MAIL_LABEL[s.항목] || s.항목) + ': ' + formatWon(s.금액) + (s.조문 ? ' [' + s.조문 + ']' : ''));
    });
  }
  return L.join('\n');
}

function buildIncomeKakao(answers, calc) {
  const L = ['[JT택스랩 종합소득세 계산 — 상담 요청]', '', '▶ 입력'];
  L.push('· 사업·프리랜서 소득금액: ' + formatWon(Number(answers.businessIncome) || 0));
  L.push('· 근로 총급여: ' + formatWon(Number(answers.salaryIncome) || 0));
  if (calc.precise) {
    L.push('', '▶ 결과(추정)');
    if (calc.separateOnly) L.push('· 금융소득 원천징수 예상액(지방소득세 포함): ' + formatWon(calc.total));
    else {
      L.push('· 과세표준: ' + formatWon(calc.taxBase));
      L.push('· 예상 총 세부담(종소세+지방세): ' + formatWon(calc.total));
    }
  }
  L.push('', '상담 부탁드립니다.');
  return L.join('\n');
}

function IncomeTaxShare({calc}) {
  const nationalLabel = calc.separateOnly ? '원천징수 소득세' : '종합소득세';
  const share = calc.total > 0 ? Math.max(0, Math.min(100, calc.determined / calc.total * 100)) : 0;
  const label = calc.total > 0 ? Math.round(share) + '%' : '0원';
  return (
    <figure className="jt-income-share">
      <svg viewBox="0 0 280 238" role="img" aria-label={`예상 총세부담 ${formatWon(calc.total)} 중 ${nationalLabel} ${formatWon(calc.determined)}, 지방소득세 ${formatWon(calc.local)}`}>
        <rect width="280" height="238" fill="#e8ede6" />
        <circle cx="140" cy="119" r="82" fill="none" stroke={calc.total > 0 ? '#b67b40' : '#c9d4cc'} strokeWidth="28" />
        {share > 0 && <circle cx="140" cy="119" r="82" fill="none" stroke="#245648" strokeWidth="28"
          pathLength="100" strokeDasharray={share + ' ' + (100 - share)} transform="rotate(-90 140 119)" />}
        <text x="140" y="113" textAnchor="middle" className="jt-chart-label">{calc.total > 0 ? nationalLabel + ' 비중' : '총세부담'}</text>
        <text x="140" y="145" textAnchor="middle" className="jt-chart-value">{label}</text>
      </svg>
      <dl><div><dt>{nationalLabel}</dt><dd>{formatWon(calc.determined)}</dd></div><div><dt>지방소득세</dt><dd>{formatWon(calc.local)}</dd></div></dl>
    </figure>
  );
}

function IncomeTaxStages({calc}) {
  const rows = [
    ['산출세액', calc.calculated], ['결정세액', calc.determined], ['지방소득세', calc.local],
  ];
  const maximum = Math.max(1, ...rows.map(([,amount]) => Math.abs(amount)));
  return (
    <figure className="jt-income-stages">
      <svg viewBox="0 0 420 220" role="img" aria-label={rows.map(([label,amount]) => label + ' ' + formatWon(amount)).join(', ')}>
        <rect width="420" height="220" fill="#e8ede6" />
        {rows.map(([label,amount], index) => {
          const y = 36 + index * 66;
          return <g key={label}>
            <text x="20" y={y} className="jt-chart-label">{label}</text>
            <text x="400" y={y} textAnchor="end" className="jt-chart-label">{formatWon(amount)}</text>
            <rect x="20" y={y + 12} width="380" height="12" fill="#d1dcd3" />
            <rect x="20" y={y + 12} width={380 * Math.abs(amount) / maximum} height="12" fill={index === 2 ? '#b67b40' : '#245648'} />
          </g>;
        })}
      </svg>
    </figure>
  );
}

function JTReportIncome({ setRoute, onBack }) {
  const [creditMode,setCreditMode]=useIncState(false);

  const [step, setStep] = useIncState(0);
  const [answers, rawSetAnswers] = useIncState({});
  const [loading, rawSetLoading] = useIncState(false);
  const [report, rawSetReport] = useIncState(null);
  const [err, rawSetErr] = useIncState(null);
  const [phase, setPhase] = useIncState('quick');
  const [quickReport, rawSetQuickReport] = useIncState(null);
  const inputSession=useJTInputSession(()=>{rawSetReport(null);rawSetLoading(false);rawSetErr(null);rawSetQuickReport(null);});
  const setAnswers=update=>{inputSession.invalidate();rawSetAnswers(update);};
  const setReport=rawSetReport;
  const setLoading=rawSetLoading;
  const setErr=rawSetErr;
  const setQuickReport=rawSetQuickReport;


  React.useEffect(() => {
    if (!report?.calc?.precise) return;
    let opened = [];
    const expand = () => {
      for (const detail of document.querySelectorAll('[data-income-print]:not([open])')) {
        detail.open = true;
        opened.push(detail);
      }
    };
    const restore = () => { opened.forEach(detail => { detail.open = false; }); opened = []; };
    window.addEventListener('beforeprint', expand);
    window.addEventListener('afterprint', restore);
    return () => {
      window.removeEventListener('beforeprint', expand);
      window.removeEventListener('afterprint', restore);
    };
  }, [report]);

  React.useEffect(() => {
    const base = (typeof window !== 'undefined' && window.JT_ENGINE_BASE) || '';
    if (base) { fetch(base + '/health', { method: 'GET' }).catch(function () {}); }
  }, []);

  const visibleQs = phase === 'quick' ? INC_QS.filter(q => q.tier === 'quick' && (!q.showIf || q.showIf(answers))) : INC_QS.filter(q => q.tier !== 'quick' && (!q.showIf || q.showIf(answers)));
  const total = visibleQs.length;
  const safeStep = Math.min(step, total - 1);
  const cur = visibleQs[safeStep];
  const isLast = safeStep === total - 1;
  const setAns = (id, v) => setAnswers(a => {
    if (a[id] === v) return a;
    const next = {...a, [id]: v};
    if (id === 'interestIncome' || id === 'dividendIncome') delete next.ordinaryWithholding;
    return next;
  });

  const canNext = () => {
    if (!cur) return false;
    if (cur.freeform) return true;
    if (cur.numeric) { if (cur.optional) return true; const v = Number(answers[cur.id]); return !isNaN(v) && v > 0; }
    return !!answers[cur.id];
  };

  const runAnalysis = async (targetPhase) => {
    const inputRequest=inputSession.begin();
    const setReport=inputSession.sink(inputRequest,rawSetReport);
    const setLoading=inputSession.sink(inputRequest,rawSetLoading);
    const setErr=inputSession.sink(inputRequest,rawSetErr);
    const setQuickReport=inputSession.sink(inputRequest,rawSetQuickReport);
    setReport(null);

    setLoading(true); setErr(null);
    try {
      // 엔진은 정수·음수불가(ge=0) 필드 → 소수·지수·음수 입력 방지(견고성: 음수→0 클램프)
      const clamp = (x) => Math.max(0, Math.round(Number(x) || 0));
      const biz = clamp(answers.businessIncome);
      const salary = clamp(answers.salaryIncome);
      const interest = clamp(answers.interestIncome);
      const dividend = clamp(answers.dividendIncome);
      const fin = interest + dividend;   // 이자+배당 합계(2천만 종합과세 임계 판정·유효성 체크)
      const np = clamp(answers.nationalPension);
      const ps = clamp(answers.pensionSavings);
      const irp = clamp(answers.irp);
      const spouse = answers.spouse === 'yes';
      const deps = clamp(answers.dependents);
      const kids = clamp(answers.children);

      const extra = incomeExtraInputs(answers);
      if (biz + salary + fin + (extra.pension_income || 0) <= 0) {
        setErr('사업·근로·금융 소득 중 하나 이상을 입력해 주세요.');
        setLoading(false);
        return;
      }
      // P1-1(코덱스): 자녀 수는 부양가족 수를 초과할 수 없음(자녀도 부양가족에 포함) — 엔진 422 전에 안내
      if (kids > deps) {
        setErr('자녀 수(' + kids + '명)가 부양가족 수(' + deps + '명)를 초과할 수 없습니다. 자녀도 부양가족 수에 포함해 입력해 주세요.');
        setLoading(false);
        return;
      }

      let calc = { precise: false };
      /* ★ 엔진을 부르기 전에 막는다 — 못 낼 값이면 요청 자체가 낭비다 */
      if (incFallbackGaps(answers, calc).length > 0) {
        const blockedRep = { calc, quick: phase === 'quick' };
        setReport(blockedRep);
        if (phase === 'quick') setQuickReport(blockedRep);
        return;
      }
      try {
        const body = {
          tax_year: 2026,
          business_revenue: biz, business_expenses: 0,
          salary_income: salary,
          is_salary_earner: salary > 0,    // 근로소득 있으면 근로자(표준공제 13만·§59), 없으면 사업자(7만)
          interest_income: interest,       // 이자소득(분리)
          dividend_income: dividend,       // 배당소득(분리) — §17③ Gross-up·§56 배당세액공제 (수정 260629 INCOME-R2-03)
          // «국내 법인 배당일 때만» Gross-up. 종전엔 배당이 있으면 무조건 true 라
          //   외국 배당이 국내 배당으로 계산돼 세금이 적게 나왔다 (260806 Codex P1).
          ...(incSmallFinancialTotal(answers) && answers.ordinaryWithholding === 'yes' ? {ordinary_withholding_confirmed: true} : {}),
          is_dividend_grossup: dividend > 0 && (answers.dividendType === 'domestic' || answers.dividendType === 'mixed_grossup'),
          spouse, dependents: deps, children_count: kids,
          national_pension: np,
          pension_savings: ps,
          irp_contribution: irp,
          ...extra,
        };
        const j = await callIncomeEng(body);
        const c = j && j.calc;
        // 수정 260628(INCOME-R2-01): 엔진 오류바디/부분응답 검증(세액0 거짓표시 방지).
        if (window.jtValidCalc(c, ['과세표준', '산출세액', '결정세액', '지방소득세', '총세부담'])) {
          calc.taxBase = c['과세표준'] || 0;
          calc.separateOnly = c['비과세여부'] === true && incSmallFinancialTotal(answers);
          calc.calculated = c['산출세액'] || 0;
          calc.determined = c['결정세액'] || 0;
          calc.local = c['지방소득세'] || 0;
          calc.total = c['총세부담'] || 0;
          calc.rate = c['적용세율'];
          calc.refund = c['환급여부'];
          calc.steps = c['단계별계산'] || [];
          calc.detail = c['주요내역'] || {};
          calc.engineWarnings = c['경고사항'] || [];
          calc.precise = true;
          calc.engineVer = j.version && j.version.engine; calc.engineVersion = j.version || null; calc.calculationReview = j.review || null;
        } else if (c) { calc.engineReason = ['needs_input','unsupported'].includes(c['상태']) ? window.jtEngineMessageForDisplay(c['오류'] || c['메시지'] || c['사유'] || '입력 요건 또는 지원 범위를 확인해 주세요.') : ''; calc.engineErr = true; console.warn('종소세 엔진 응답 무결성 실패', c); }
      } catch (e) { console.warn('종소세 엔진 연결 실패', e); calc.engineErr = true; }

      const rep = { calc, quick: (targetPhase || phase) === 'quick' };
      setReport(rep);
      if ((targetPhase || phase) === 'quick') setQuickReport(rep);
    } catch (e) { console.error(e); setErr(e.message || '계산 중 오류가 발생했습니다.'); }
    finally { setLoading(false); }
  };
  if(creditMode)return <JTCreditSettlementDirect initialKind="income" onBack={()=>setCreditMode(false)}/>;


  const goDetail = () => { setReport(null); setPhase('detail'); setStep(0); };
  const goNext = () => { if (isLast) runAnalysis(); else setStep(s => s + 1); };
  const goPrev = () => {
    if (safeStep > 0) { setStep(s => s - 1); return; }
    if (phase === 'detail') { setPhase('quick'); setStep(0); setReport(quickReport); return; }
    onBack();
  };

  if (loading) {
    return (
      <div className="jt-container">
        <JTReportShell extraActions={<button type="button" className="jt-btn jt-btn--ghost" onClick={()=>{inputSession.invalidate();setCreditMode(true);}}>공제·이월 원장 계산</button>} inputReview={{questions:visibleQs,answers,onEdit:index=>{inputSession.invalidate();setStep(index);}}} title="종합소득세 계산기" subtitle="검증 엔진으로 계산 중…" stepIdx={total} stepTotal={total} onBack={() => {}} tag="BOOKKEEPING">
          <div className="jt-report-loading"><div className="jt-report-loading__spinner" />소득을 합산해 종합소득세를 계산하고 있습니다…<br /><span style={{ fontSize: 13, opacity: 0.7 }}>처음 사용 시 엔진을 깨우느라 최대 30초까지 걸릴 수 있어요.</span></div>
        </JTReportShell>
      </div>
    );
  }

  if (report) {
    const { calc } = report;
    const incGaps = incFallbackGaps(answers, calc);
    const incBlocked = incGaps.length > 0;
    /* 차단이면 결과 화면을 아예 만들지 않는다 — 다른 계산기와 같은 규약 */
    if (incBlocked) {
      return (
        <div className="jt-container">
          <JTReportShell extraActions={<button type="button" className="jt-btn jt-btn--ghost" onClick={()=>{inputSession.invalidate();setCreditMode(true);}}>공제·이월 원장 계산</button>} inputReview={{questions:visibleQs,answers,onEdit:index=>{inputSession.invalidate();setStep(index);}}} title="종합소득세 계산 결과" subtitle="정밀 계산 필요" stepIdx={total} stepTotal={total} onBack={() => setReport(null)} tag="BOOKKEEPING">
            <JTFallbackBlocked gaps={incGaps} onRetry={() => runAnalysis()} reason={incFallbackGaps(answers, { precise: true }).length > 0 ? 'input' : 'engine'} />
            <div className="jt-report-q__nav" style={{ marginTop: 16 }}>
              <button className="jt-btn jt-btn--ghost" onClick={() => { setReport(null); setPhase('quick'); setStep(0); setAnswers({}); }}>처음부터 다시</button>
            </div>
          </JTReportShell>
        </div>
      );
    }
    if (!calc.precise) {
      return (
        <div className="jt-container">
          <JTReportShell title="종합소득세 계산 결과" subtitle="정밀 계산 필요" stepIdx={total} stepTotal={total} onBack={() => setReport(null)} tag="BOOKKEEPING"
            inputReview={{questions: visibleQs, answers, onEdit: index => { inputSession.invalidate(); setStep(index); }}}
            extraActions={<button type="button" className="jt-btn jt-btn--ghost" onClick={() => { inputSession.invalidate(); setCreditMode(true); }}>공제·이월 원장 계산</button>}>
            <div style={{ background: '#fdeeec', borderLeft: '4px solid #c0392b', padding: '14px 18px', marginBottom: 16, borderRadius: 8, lineHeight: 1.6 }}>
              {calc.engineReason && <p role="alert">{calc.engineReason}</p>}<strong>정밀 계산이 필요합니다.</strong> 종합소득세는 여러 소득·공제를 정확히 합산해야 해서, 간이 추정으로는 세액을 잘못 안내할 수 있습니다. 입력 보완 안내가 있으면 해당 항목을 수정하고, 연결 오류라면 잠시 후 다시 시도해 주세요.
              <div style={{ marginTop: 8 }}><button className="jt-btn jt-btn--ghost" onClick={() => runAnalysis()}>정밀 계산 다시 시도 →</button></div>
            </div>
          </JTReportShell>
        </div>
      );
    }
    return (
      <>
        <section className="jt-income-summary" aria-labelledby="jt-income-result-title">
          <div className="jt-income-wrap wrap">
            <div className="hero-text jt-income-cover">
              <div className="jt-income-intro">
                <h1 id="jt-income-result-title">종합소득세 계산 결과</h1>
                {/* 수정 260628(INCOME-R2-02): 엔진 경고사항 화면 노출(가정·계산 알림) */}
                {calc.engineWarnings && calc.engineWarnings.length > 0 && (
                  <div style={{ background: '#fff7ea', borderLeft: '4px solid #d08b00', padding: '12px 16px', marginBottom: 16, borderRadius: 8 }}>
                    <strong>확인이 필요한 점</strong>
                    <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>{calc.engineWarnings.map((w, i) => <li key={i} style={{ marginBottom: 4 }}>{w}</li>)}</ul>
                  </div>
                )}
                <div className="jt-report-result__grade jt-grade-mid">
                  <div className="jt-report-result__grade-label">{calc.separateOnly ? '금융소득 예상 원천징수세액 (지방소득세 포함)' : '1년치 예상 종합소득세 (지방소득세 포함)'}</div>
                  <div className="jt-report-result__grade-val">{formatWon(calc.total)}</div>
                  {!calc.separateOnly && <p>과세표준 {formatWon(calc.taxBase)} · 적용세율 {calc.rate || '-'}</p>}
                  {incSmallFinancialTotal(answers) && <p>{calc.separateOnly ? '입력한 금융소득은 원천징수로 과세가 끝납니다.' : '일반 원천징수 금융소득과 그 원천징수세액은 위 종합소득세 금액에서 제외했습니다.'}</p>}
                  {!calc.separateOnly && <div style={{ marginTop: 8, fontSize: 13, lineHeight: 1.55, color: '#b8860b' }}>프리랜서 원천징수·중간예납·연말정산 등으로 이미 낸 세금을 빼기 전의 연간 산정액입니다.</div>}
                </div>

                {report.quick && !calc.separateOnly && <p>소득금액만으로 계산한 예상 세액입니다. 부양가족과 공제를 입력하면 이를 반영해 다시 계산합니다.</p>}
                <div className="jt-income-actions">
                  {report.quick && <button className="jt-btn jt-btn--primary" onClick={goDetail}>{calc.separateOnly ? '추가 소득·공제 입력 →' : '공제 넣어 정확히 계산 →'}</button>}
                  <button className="jt-btn jt-btn--ghost" onClick={() => document.getElementById('jt-income-breakdown').focus()}>계산 내역 보기</button>
                </div>
              </div>
              <IncomeTaxShare calc={calc} />
            </div>
          </div>
        </section>
        <section className="jt-income-calculation" aria-labelledby="jt-income-breakdown">
          <div className="jt-income-wrap wrap">
            <h2 id="jt-income-breakdown" tabIndex={-1}>계산 내역</h2>
            <div className="jt-income-reading">
              <div className="jt-income-options">
                <details className="jt-income-detail" data-income-print><summary>계산 항목별 금액 보기</summary>
                  <table className="jt-report-calc" aria-labelledby="jt-income-breakdown">
                    <tbody>
                      {calc.separateOnly ? <React.Fragment>
                        <tr><th>원천징수 소득세</th><td>{formatWon(calc.determined)}</td></tr>
                        <tr><th>지방소득세</th><td>{formatWon(calc.local)}</td></tr>
                        <tr><th>예상 원천징수 합계</th><td>{formatWon(calc.total)}</td></tr>
                      </React.Fragment> : <React.Fragment>
                      {['연금소득금액','추가공제','보험료공제','배당세액공제'].map(key => typeof (calc.detail || {})[key] === 'number' ? <tr key={key}><th>{key}</th><td>{formatWon(calc.detail[key])}</td></tr> : null)}
                      <tr><th>과세표준</th><td>{formatWon(calc.taxBase)}</td></tr>
                      <tr><th>산출세액 {calc.rate ? `(${calc.rate})` : ''}</th><td>{formatWon(calc.calculated)}</td></tr>
                      <tr><th>결정세액 (세액공제 반영)</th><td>{formatWon(calc.determined)}</td></tr>
                      <tr><th>지방소득세 (10%)</th><td>{formatWon(calc.local)}</td></tr>
                      <tr style={{ background: '#f0f7f3' }}><th><strong>총 세부담</strong></th><td><strong>{formatWon(calc.total)}</strong></td></tr>
                      </React.Fragment>}
                    </tbody>
                  </table>
                </details>

                {(calc.steps && calc.steps.length > 0) && (
                  <details className="jt-income-detail" data-income-print><summary>단계별 계산과 적용 근거 보기</summary>
                    <table className="jt-report-calc">
                      <tbody>
                        {calc.steps.map((s, i) => (
                          <tr key={i}>
                            <th style={{ fontWeight: 400 }}><JTCalculationStepLabel step={s} /></th>
                            <td>{typeof s.금액 === 'number' ? formatWon(s.금액) : (s.금액 || '')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                )}


                {!calc.separateOnly && <details className="jt-income-detail" data-income-print><summary>추가로 확인할 공제 항목</summary>
                  <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7, fontSize: 14 }}>
                    <li><strong>연금저축·IRP</strong>: 위에 입력하셨으면 이미 반영됐습니다. 미가입이면 연 900만원까지 12~15% 세액공제(소득세법 §59의3) — 사업자·프리랜서에게 효과가 가장 큰 절세입니다.</li>
                    <li><strong>노란우산공제</strong>: 소상공인·사업자 소득공제(소득 구간별 한도). 본 계산에는 미반영 — 상담에서 반영.</li>
                    <li><strong>의료비·기부금·교육비·중소기업특별세액감면</strong>: 요건 충족 시 추가 절세. 본 계산에는 미반영이니 상담에서 확인하세요.</li>
                    <li><strong>장부 작성(기장)</strong>: 장부 없이 추계신고하면 무기장가산세가 붙을 수 있고, 간편장부대상자가 복식부기로 기장하면 기장세액공제(산출세액 20%·한도 100만)를 받습니다(소득세법 §56의2). 업종별 경비율·기장 유불리는 상담에서 따져 드립니다.</li>
                  </ul>
                </details>}

                {calc.engineVersion && (!calc.calculationReview || calc.calculationReview.can_share === true) && (
                  <details className="jt-income-detail" data-income-print>
                    <summary>적용한 계산 규칙과 버전</summary>
                    <JTCalculationEvidence engineVersion={calc.engineVersion} />
                  </details>
                )}
                <JTInputReview questions={visibleQs} answers={answers} onEdit={index => { inputSession.invalidate(); setStep(index); }} />
                <button type="button" className="jt-btn jt-btn--ghost" onClick={() => { inputSession.invalidate(); setCreditMode(true); }}>공제·이월 원장 계산</button>
                <p className="jt-report-shell__privacy">{window.JT_PRIVACY_NOTE.engine}</p>
              </div>
              {!calc.separateOnly && <IncomeTaxStages calc={calc} />}
            </div>
          </div>
        </section>
        <section className="jt-income-followup" aria-labelledby="jt-income-next">
          <div className="jt-income-wrap wrap">
            <h2 id="jt-income-next">결과 저장·상담</h2>
            {calc.precise && typeof JTReportConvert === 'function' && (
              <JTReportConvert engineVersion={calc.engineVersion} calculationReview={calc.calculationReview}
                calcId="income"
                completeEligible={true}
                precise={calc.precise}
                quick={report.quick}
                reportType="종합소득세 계산"
                reportTag="BOOKKEEPING"
                reportSummary={calc.separateOnly ? `금융소득 예상 원천징수세액 (지방소득세 포함) ${formatWon(calc.total)}` : `과세표준 ${formatWon(calc.taxBase)} · 예상 총부담 ${formatWon(calc.total)} (이미 낸 세금 차감 전)`}
                reportDetail={buildIncomeDetail(answers, calc)}
                reportNotes={answers.context}
                reportCaveats={buildIncomeCaveats(answers, calc)}
                kakaoSummary={buildIncomeKakao(answers, calc)}
                setRoute={setRoute}
              />
            )}

            <div className="jt-report-q__nav" style={{ marginTop: 16 }}>
              <button className="jt-btn jt-btn--ghost" onClick={() => { setReport(null); setPhase('quick'); setStep(0); setAnswers({}); }}>처음부터 다시</button>
              <button className="jt-btn jt-btn--ghost" onClick={onBack}>← 세금 계산기</button>
            </div>
          </div>
        </section>
      </>
    );
  }

  if (!cur) { onBack(); return null; }

  return (
    <div className="jt-container">
      <JTReportShell extraActions={<button type="button" className="jt-btn jt-btn--ghost" onClick={()=>{inputSession.invalidate();setCreditMode(true);}}>공제·이월 원장 계산</button>} inputReview={{questions:visibleQs,answers,onEdit:index=>{inputSession.invalidate();setStep(index);}}} title="종합소득세 계산기" subtitle={phase === 'quick' ? '사업·근로·금융 소득을 넣으면 예상 종합소득세를 바로 계산해요.' : '부양가족·공제 항목까지 반영해 더 정확히 계산합니다.'} stepIdx={safeStep} stepTotal={total} onBack={goPrev} tag="BOOKKEEPING">
        {err && <div style={{ background: '#fdeeec', borderLeft: '4px solid #c0392b', padding: '12px 16px', marginBottom: 16, borderRadius: 8 }}>{err}</div>}
        <div className="jt-report-q">
          <div className="jt-report-q__section">{cur.section}</div>
          <h2>{cur.q}</h2>
          {cur.sub && <p className="jt-report-q__sub">{cur.sub}</p>}

          {cur.opts && (
            <div className="jt-report-q__opts">
              {cur.opts.map(o => (
                <button key={o[0]} className={'jt-report-q__opt' + (answers[cur.id] === o[0] ? ' is-selected' : '')} onClick={() => setAns(cur.id, o[0])}>
                  <span className="jt-report-q__opt-mark">{answers[cur.id] === o[0] ? '●' : '○'}</span>
                  <span><strong>{o[1]}</strong>{o[2] ? <span style={{ opacity: 0.7 }}> · {o[2]}</span> : null}</span>
                </button>
              ))}
            </div>
          )}

          {cur.numeric && (
            <div>
              <JTNumericInput money={!!cur.money} className="jt-report-q__input" type="text" inputMode="numeric" placeholder={cur.placeholder || ''}
                value={answers[cur.id] || ''} onChange={e => setAns(cur.id, e.target.value)} />
              {cur.money && Number(answers[cur.id]) > 0 && (
                <div style={{ fontSize: 14, color: 'var(--accent,#2a6d4f)', marginTop: 6 }}>= {incKoreanAmount(Number(answers[cur.id]))}</div>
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
              {isLast ? (phase === 'quick' ? '빠른 계산 보기 →' : '결과 보기 →') : '다음 →'}
            </button>
          </div>
        </div>
      </JTReportShell>
    </div>
  );
}
window.JTReportIncome = JTReportIncome;
