/* @jsx React.createElement */
/* 청년창업중소기업 세액감면 자동판단 — 조세특례제한법 §6
   엔진: /v1/calc/youth-startup (판정 트리·감면율) + /v1/lookup/industry (업종→KSIC 적격) + /v1/lookup/price(지역).
   업종(명칭검색/코드입력)·지역(주소 자동판정)을 자동으로 채워 감면 가능여부·감면율을 진단한다.
   공통 헬퍼(formatWon·JTReportShell·JTReportConvert)는 먼저 로드된 파일의 전역 사용. */

const { useState: useYSState } = React;

/* 업종 조회 공통함수 (window.jtLookupIndustry) — 업종코드/명 → KSIC + 감면적격 */
if (typeof window !== 'undefined' && !window.jtLookupIndustry) {
  window.jtLookupIndustry = async function ({ code, keyword, compareCode, signal } = {}) {
    const base = window.JT_ENGINE_BASE || 'http://127.0.0.1:8000';
    const res = await fetch(base + '/v1/lookup/industry', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      signal, body: JSON.stringify({ code: code || '', keyword: keyword || '', compare_code: compareCode || '' }),
    });
    if (!res.ok) throw new Error('industry ' + res.status);
    return res.json();
  };
}

/* 지역 조회 경량함수 (window.jtLookupRegion) — 주소 → 지역규제만(공시가 생략, 렉 해결). RegionInfo 직접 반환 */
if (typeof window !== 'undefined' && !window.jtLookupRegion) {
  window.jtLookupRegion = async function (address, signal) {
    const base = window.JT_ENGINE_BASE || 'http://127.0.0.1:8000';
    const res = await fetch(base + '/v1/lookup/region', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      signal, body: JSON.stringify({ address: address || '' }),
    });
    if (!res.ok) throw new Error('region ' + res.status);
    return res.json();   // RegionInfo (sigungu_code·is_overcrowding·overcrowding_uncertain·is_sudogwon·is_depopulation…)
  };
}

// 연 수입금액 질문의 기준 과세연도(올해). §6⑥ 소규모 특례 한도는 과세연도 개시 시점으로 갈린다 — 2026.1.1 이후 1억4백만원, 그 전 8천만원.
const YS_REVENUE_YEAR = new Date().getFullYear();

const YS_QS = [
  {
    id: 'mode', tier: 'quick', section: '시작하기',
    q: '창업 상태가 어떻게 되나요?',
    sub: '이미 창업하셨다면 감면 가능여부와 감면율을 판정해 드리고, 아직 준비 중이시면 「어떻게 창업하면 감면을 받는지」 조건을 알려드립니다. 창업 전에 미리 설계하면 5년간 세금을 크게 줄일 수 있어요.',
    opts: [
      ['done', '이미 창업했어요', '사업자등록 완료 · 내 감면율 판정'],
      ['prospective', '아직 준비 중이에요', '2026년 안에 창업할 예정'],
    ],
  },
  {
    // 직원 피드백: 사업형태(개인/법인)를 먼저 물어 흐름을 자연스럽게
    id: 'entityType', tier: 'quick', section: '사업 형태',
    q: '개인사업자인가요, 법인인가요?',
    sub: '개인은 소득세, 법인은 법인세를 감면받습니다. 법인은 대표자가 지배주주이면서 최대주주(최대출자자)여야 「청년창업」으로 인정됩니다(시행령 §5①2호) — 정밀 단계에서 확인합니다.',
    opts: [['개인', '개인사업자 · 단독사업', '소득세 감면'], ['공동사업', '개인 공동사업', '동업자와 함께 운영'], ['법인', '법인 · 단독대표', '법인세 감면'], ['공동대표', '법인 공동·각자대표', '대표자가 둘 이상']],
  },
  {
    id: 'foundingDate', tier: 'quick', section: '창업 시기', dateInput: true,
    datePlaceholder: '예: 2026-07-01 (숫자 8자리만 입력하면 -가 자동으로 붙어요)',
    q: '언제 창업하셨나요(또는 창업 예정일)?',
    qP: '창업 예정일은 언제인가요?',
    sub: '이 진단은 2026년 12월 31일까지 창업한 경우를 기준으로 합니다. 2027년 1월 1일 이후 창업은 2026년 12월 22일 공포된 법률에 따라 감면 지역 구분과 비율이 달라져, 이 진단 결과를 적용할 수 없습니다. 2025년 12월 31일 이전 창업과 2026년 1월 1일 이후 창업도 감면율 체계가 다릅니다 — 2026년에는 수도권·인구감소지역을 더 세밀하게 나눠 감면율을 정합니다. 사업자등록일(개인) 또는 법인설립일(법인)을 넣으세요.',
    subP: '2026년 12월 31일까지 창업할 예정이면 날짜를 넣어 주세요. 2027년 1월 1일 이후에 창업하거나 날짜를 정하지 않았다면, 새 법을 반영할 때까지 이 진단은 결과를 보여 드리지 않습니다.',
    optionalP: true,
  },
  {
    id: 'birthDate', tier: 'quick', section: '대표자 나이', dateInput: true,
    q: '대표자(창업자)의 생년월일은 언제인가요?',
    sub: '창업 당시 만 15~34세이면 「청년창업」으로 감면율이 가장 높습니다(시행령 §5①). 병역을 이행했다면 그 기간(최대 6년)을 나이에서 빼고 계산하므로, 병역 마친 분은 만 34세를 넘어도 청년으로 인정될 수 있습니다(정밀 단계에서 병역기간 입력). 만 34세를 넘으면 「일반 창업중소기업」으로 감면율이 낮아지지만, 연 수입 1억 4백만원 이하이면 소규모 특례로 청년과 같은 높은 감면율을 받을 수 있습니다(§6⑥).',
  },
  {
    id: 'industry', tier: 'quick', section: '업종', custom: 'industry',
    q: '어떤 업종인가요?',
    qP: '어떤 업종으로 창업하려고 하세요? (아직 안 정했으면 건너뛰기)',
    sub: '이 감면은 정해진 18개 업종(제조·건설·정보통신·통신판매·음식점·전문과학기술·사회복지 등)만 대상입니다(§6③). 부동산임대업·전문직(변호사·세무사 등)·유흥주점·비디오감상실·가상자산 매매중개 등은 제외됩니다. 업종명으로 찾거나, 사업자등록증의 6자리 업종코드를 직접 넣으면 국세청 업종코드↔한국표준산업분류(KSIC) 연계표로 감면대상 여부를 자동 판정합니다.',
    subP: '감면대상 18개 업종(제조·정보통신·통신판매(온라인쇼핑몰)·음식점·전문과학기술·사회복지 등)이면 감면됩니다. 아직 업종을 안 정했으면 건너뛰세요 — 어떤 업종이 감면대상인지 알려드릴게요. 부동산임대·전문직(변호사·세무사)·유흥주점 등은 제외입니다.',
  },
  {
    id: 'foundingRegion', tier: 'quick', section: '창업 지역', custom: 'region',
    q: '창업(사업장) 주소는 어디인가요?',
    qP: '어느 지역에서 창업할지 고민 중이신가요? (미정이면 건너뛰기)',
    sub: '감면율은 지역에 따라 크게 달라집니다. 주소만 넣으면 수도권과밀억제권역·수도권·인구감소지역 여부를 자동으로 판정합니다. 2026년 창업 기준으로 청년은 수도권 밖·수도권 인구감소지역 100%, 수도권 75%, 과밀억제권역 50%입니다. 인구감소지역인지 스스로 알기 어려운데, 우리는 주소로 자동 판별합니다.',
    subP: '어디서 창업하느냐가 감면율을 좌우합니다. 후보 지역 주소를 넣으면 그 지역 감면율을 판정하고, 미정이면 건너뛰세요 — 지역별로 몇 %인지 비교표를 보여드릴게요.',
  },
  // ── 정밀(detail) ──
  {id:'historyTaxYear', section:'감면 귀속연도', numeric:true, optional:true,
    q:'어느 과세연도의 기본 감면액을 계산할까요?', sub:'그 해의 감면대상 사업소득에 대응하는 산출세액을 뒤에서 입력합니다.', placeholder:'예: 2024', showIf:ysHistorical},
  {id:'historyCalendar', section:'사업연도', q:'12월 말 결산이며 감면기간 중 사업연도 변경이 없나요?',
    opts:[['yes','예'],['no','아니오 또는 모름']], showIf:a=>ysHistorical(a) && a.entityType === '법인'},
  {id:'historyFirst', section:'최초 소득', numeric:true, optional:true, q:'해당 사업에서 최초로 소득이 발생한 연도는 언제인가요?',
    sub:'창업 후 5년이 되는 날이 속하는 연도까지 무소득이었으면 0, 모르면 비워 두세요.', placeholder:'예: 2021', showIf:ysHistorical},
  {id:'historyArea', section:'창업 당시 사업장', q:'창업 당시 지번으로 과밀억제권역 여부를 별도 확인하셨나요?',
    opts:[['auto','주소 판정 사용'],['yes','당시 과밀억제권역으로 확인'],['no','당시 과밀억제권역 밖으로 확인']], showIf:ysHistorical},
  {id:'historyGrowth', section:'신성장서비스업', q:'귀속연도에 수입금액이 가장 큰 사업이 당시 신성장서비스업에 해당하나요?',
    opts:[['unknown','미확인'],['yes','해당함을 확인'],['no','해당하지 않음을 확인']], showIf:a=>ysHistorical(a) && a.foundingDate >= '2018-01-01'},
  {
    id: 'isLargestShareholder', tier: 'detail', section: '법인 최대주주',
    q: '대표자가 이 법인의 최대주주(최대출자자)이자 지배주주인가요?',
    sub: '법인으로 창업한 경우, 대표자가 지배주주등이면서 해당 법인의 최대주주 또는 최대출자자여야 「청년창업중소기업」으로 인정됩니다(시행령 §5①2호). 이 요건을 감면기간 중 잃으면 감면율이 낮아집니다(§5②).',
    showIf: (a) => a.entityType === '법인',
    opts: [['yes', '네, 최대주주이자 지배주주', '청년율 적용'], ['no', '아니오 (최대주주 아님)', '일반율'], ['unknown', '잘 모르겠어요', '확인 시 청년율 가능']],
  },
  {
    // 직원 피드백: 법인은 지분율 등 필요내용 추가(상담 참고). 최대주주 판정은 다른 주주 지분과 비교 필요.
    id: 'ownershipPct', tier: 'detail', section: '법인 지분율', numeric: true, optional: true,
    q: '대표자의 지분율(출자비율)은 몇 %인가요? (선택)',
    sub: '청년창업 인정은 대표자가 지배주주이면서 「최대주주(최대출자자)」여야 합니다(시행령 §5①2호). 지분율만으로 최대주주가 확정되진 않지만(다른 주주 지분과 비교 필요), 50%를 넘으면 대개 최대주주입니다. 정확한 판정은 주주명부로 상담에서 확인합니다.',
    showIf: (a) => a.entityType === '법인',
    placeholder: '예: 60',
  },
  {
    // 직원 피드백 #1·#2: 병역을 1차(quick)로 이동(청년판정에 직접 영향) + 입대일·전역일로 개월 자동계산
    id: 'military', tier: 'quick', section: '병역', custom: 'military', optional: true, optionalP: true,
    q: '병역을 이행하셨나요? (선택)',
    sub: '인정되는 병역 이행기간은 창업 당시 나이에서 최대 6년까지 뺍니다. 병역을 반영하려면 입대일과 전역일을 입력하세요. 복무 중 창업했거나 며칠 차이로 청년 여부가 달라질 수 있으면 병적증명서로 확인합니다.',
  },
  {
    id: 'existingBusinessAdd', tier: 'detail', section: '기존 사업자 여부',
    q: '이미 사업자등록이 있는 상태에서 거기에 업종을 추가하는 건가요?',
    sub: '⚠️ 매우 중요합니다. 기존 사업자등록에 업종을 추가하는 경우는 그 업종이 무엇이든(세분류가 달라도) 「창업」으로 인정되지 않습니다(§6⑩4호). 완전히 별도의 신규 사업자등록을 내야 창업 감면을 받을 수 있습니다. 많은 분들이 여기서 감면을 놓칩니다.',
    opts: [
      ['no', '아니오 — 완전히 새로 사업자등록', '창업 인정 가능'],
      ['yes', '네 — 기존 사업자에 업종추가', '창업 불인정(§6⑩4호)'],
    ],
  },
  {
    id: 'businessType', tier: 'detail', section: '창업 유형',
    q: '창업 형태가 다음 중 어디에 해당하나요?',
    sub: '다음은 「창업으로 보지 않는」 경우입니다(§6⑩): ①법인전환 ②폐업 후 같은 종류 사업 재개 ③다른 사람 사업을 승계·자산인수. 특히 폐업 후 재개는 폐업 전과 한국표준산업분류 「세분류」가 같으면 배제되는데(시행령 §5㉓), 우리는 종전 업종코드와 비교해 자동 판정합니다.',
    opts: [
      ['신규창업', '순수 신규 창업', '문제 없음'],
      ['법인전환', '개인사업을 법인으로 전환', '창업 배제(§6⑩2호)'],
      ['폐업후재개', '폐업 후 다시 사업 시작', '세분류 동일 시 배제'],
      ['사업승계', '기존 사업 승계·자산인수', '동종이면 배제(자산인수 30%↓만 예외)'],
    ],
  },
  {
    id: 'priorBusinessCode', tier: 'detail', section: '종전 업종코드', custom: 'priorindustry',
    q: '종전(폐업·승계)에 하던 사업의 업종코드나 업종명을 알려주세요',
    sub: '폐업 후 재개하거나 사업을 승계한 경우, 종전 사업과 새 사업의 한국표준산업분류 「세분류」가 같으면 창업으로 인정되지 않습니다(§6⑩③·①, 시행령 §5㉓). 종전 업종을 넣으면 신규 업종과 세분류가 같은지 자동으로 비교합니다.',
    showIf: (a) => a.businessType === '폐업후재개' || a.businessType === '사업승계',
    optional: true,
  },
  {
    id: 'annualRevenue', tier: 'detail', section: '연 수입금액', numeric: true, money: true, optional: true,
    q: '올해(' + YS_REVENUE_YEAR + '년) 연 수입금액(매출)은 대략 얼마인가요? (선택, 법인은 이번 사업연도)',
    sub: '청년이 아니어도 그 과세연도의 연 수입금액이 1억 4백만원 이하인 「소규모」 창업이면 청년과 같은 높은 감면율을 받습니다(§6⑥, 소규모 특례 — 2026년 1월 1일 이후 시작하는 과세연도 기준이며, 그 전에 시작한 과세연도는 8천만원). 개인은 올해(' + YS_REVENUE_YEAR + '년) 과세연도 기준으로 판정합니다. 법인은 사업연도 시작일에 따라 기준이 달라 8천만원 초과 구간은 상담에서 확인합니다.',
    placeholder: '예: 80,000,000',
  },
  {
    id: 'employeeCount', tier: 'detail', section: '상시근로자', numeric: true, optional: true,
    q: '상시근로자(직원) 수는 몇 명인가요? (선택)',
    sub: '감면기간 중 상시근로자가 전년보다 늘면 「고용증가 추가감면」을 받을 수 있습니다(§6⑦, 100% 감면 연도는 제외). 광업·제조업·건설업·물류는 10명, 그 밖 업종은 5명이 업종별 기준입니다.',
    placeholder: '예: 3',
  },
  {
    id: 'expectedTax', tier: 'detail', section: '예상 세액', numeric: true, money: true, optional: true,
    q: '예상되는 연간 소득세(법인세) 산출세액이 있으면 넣어주세요 (선택)',
    sub: '감면율에 예상 산출세액을 곱하면 대략의 감면액을 추정할 수 있습니다. 다만 과세연도당 감면 한도는 5억원입니다(§6⑬). 정확한 세액은 소득·비용에 따라 달라지므로, 여기서는 참고용 추정만 제공합니다.',
    placeholder: '예: 20,000,000',
  },
  {
    id: 'context', tier: 'detail', section: '추가 사항', freeform: true, optional: true,
    q: '추가로 알려주실 내용이 있나요? (선택)',
    sub: '동업 여부, 벤처확인, 사업장 이전 계획, 여러 업종 겸업 등 특수한 사정이 있으면 적어주세요. 상담 시 참고합니다.',
    placeholder: '예: 공동대표 2인 / 벤처기업 확인 예정 / 6개월 뒤 지방 이전 계획',
  },
];

const YS_STATUS_META = {
  eligible: { label: '감면 대상 가능', color: '#2a6d4f', bg: '#eaf5ee' },
  conditional: { label: '조건부 — 확인 필요', color: '#b07b3a', bg: '#fdf6ea' },
  ineligible: { label: '현재 기준 대상 아님', color: '#c0392b', bg: '#fdeeec' },
  input_required: { label: '입력 필요', color: '#666', bg: '#f2f2f2' },
};

/* 2027-01-01 이후 창업은 새 법(2026-12-22 공포)의 지역 구분·감면율을 아직 반영하지 않았다. 반영하면 이 두 줄과 쓰는 곳을 지운다. */
const YS_2027_MSG = '2027년 1월 1일 이후 창업은 2026년 12월 22일 공포된 법률에 따라 감면 지역 구분과 비율이 달라집니다. 이 진단은 새 법을 아직 반영하지 못해 결과를 보여 드리지 않습니다.';
function ysAfter2026(a) { return a.foundingDate ? a.foundingDate >= '2027-01-01' : a.mode === 'prospective'; }
function ysHistorical(a) { return !!a.foundingDate && a.foundingDate < '2025-01-01'; }

function ysApplyAnswer(a, id, value) {
  if (a[id] === value) return a;
  const updated = {...a, [id]: value};
  if (['foundingDate', 'entityType', 'mode'].includes(id)) {
    for (const q of YS_QS) if (q.tier !== 'quick') delete updated[q.id];
  } else if (id === 'historyTaxYear') {
    for (const key of ['annualRevenue', 'expectedTax', 'employeeCount', 'historyGrowth']) delete updated[key];
  } else if (id === 'foundingRegion') {
    delete updated.historyArea;
  } else if (id === 'industryCode') {
    delete updated.historyGrowth;
  }
  return updated;
}

function ysValidDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const p = s.split('-').map(Number);
  const dt = new Date(p[0], p[1] - 1, p[2]);
  return dt.getFullYear() === p[0] && dt.getMonth() === p[1] - 1 && dt.getDate() === p[2];
}

// 두 ISO 날짜 사이 만 개월수(병역 입대~전역). 일 미달 시 -1(만 개월).
function ysMonthsBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  let m = (by - ay) * 12 + (bm - am);
  if (bd < ad) m -= 1;
  return Math.max(0, m);
}

function ysMilitaryReview({foundingDate, birthDate, enlistDate, dischargeDate}) {
  if (!foundingDate || !enlistDate || !dischargeDate) return false;
  if (dischargeDate > foundingDate) return true;
  const months = ysMonthsBetween(enlistDate, dischargeDate);
  if (months >= 72 || !birthDate) return false;
  // 일 단위 복무기간이 연령 경계의 결론을 바꿀 수 있는 경우 월 단위 엔진에 넘기지 않는다.
  const ageMonths = ysMonthsBetween(birthDate, foundingDate) - months;
  const upperMonths = (foundingDate < '2018-05-29' ? 30 : 35) * 12;
  return [15 * 12, upperMonths].some(boundary => Math.abs(ageMonths - boundary) <= 1);
}

async function callYouthEngine(body) {
  const base = (typeof window !== 'undefined' && window.JT_ENGINE_BASE) || 'http://127.0.0.1:8000';
  const delays = [1000];
  let lastErr;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(base + '/v1/calc/youth-startup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: ctrl.signal,
      });
      if (!res.ok) { const _err = new Error('engine ' + res.status); _err.status = res.status; throw _err; }
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (e.status >= 400 && e.status < 500) break;
    } finally { clearTimeout(to); }
    if (attempt < delays.length) await new Promise(resolve => setTimeout(resolve, delays[attempt]));
  }
  throw lastErr;
}

function mapAnswersToYouth(answers, industryMatch, region, phase = 'detail') {
  const a = {...answers};
  if (phase === 'quick') {
    for (const q of YS_QS) if (q.tier !== 'quick') delete a[q.id];
  }
  const body = {
    entity_type: a.entityType || '개인',
    business_type_founding: a.businessType || '신규창업',
  };
  if (a.mode === 'prospective') body.prospective = true;
  if (a.foundingDate) body.founding_date = a.foundingDate;
  if (a.birthDate) body.birth_date = a.birthDate;
  // 병역: 입대일·전역일 → 개월수 자동계산(military_months). 둘 다 유효할 때만, 최대 72개월(6년).
  if (a.enlistDate && a.dischargeDate && ysValidDate(a.enlistDate) && ysValidDate(a.dischargeDate)) {
    const mm = ysMonthsBetween(a.enlistDate, a.dischargeDate);
    if (mm > 0) body.military_months = Math.min(mm, 72);
  } else if (Number(a.militaryYears) > 0) {
    body.military_years = Number(a.militaryYears);   // 하위호환(구 입력)
  }
  if (a.entityType === '법인') {
    if (a.isLargestShareholder === 'yes') body.is_largest_shareholder = true;
    else if (a.isLargestShareholder === 'no') body.is_largest_shareholder = false;
    // 'unknown' 또는 미답변 → 필드 생략(None) → 엔진이 '요건 확인 필요(conditional)'로 처리
  }
  if (industryMatch && industryMatch.nts_code) body.industry_code = industryMatch.nts_code;
  if (a.existingBusinessAdd === 'yes') body.has_existing_business_add = true;
  if (a.priorBusinessCode && (a.businessType === '폐업후재개' || a.businessType === '사업승계')) body.prior_business_code = a.priorBusinessCode;
  if (region) {
    body.is_overcrowding = !!region.is_overcrowding;
    body.is_sudogwon = !!region.is_sudogwon;
    body.is_depopulation = !!region.is_depopulation;
    body.overcrowding_uncertain = !!region.overcrowding_uncertain;   // 과밀 부분지정(남양주·시흥·인천 경제자유구역 등)
    if (region.sigungu_code) body.sigungu_code = region.sigungu_code;
  }
  if (a.annualRevenue != null && a.annualRevenue !== '') {
    body.annual_revenue = Number(a.annualRevenue);
    // 개인은 과세기간이 1.1~12.31 이라 «올해»가 곧 과세연도 개시 연도다. 법인은 사업연도가 역년이 아닐 수 있어 보내지 않는다
    // (엔진이 8천만 초과~1억4백만 구간을 보수적으로 판정하고 안내) — §6⑥ 한도는 과세연도 개시 시점으로 갈린다(부칙 제21223호 §2).
    if (a.entityType !== '법인') body.tax_year = YS_REVENUE_YEAR;
  }
  if (a.employeeCount !== undefined && a.employeeCount !== '') body.employee_count = Number(a.employeeCount);
  if (a.expectedTax != null && a.expectedTax !== '') body.expected_annual_tax = Number(a.expectedTax);
  if (ysHistorical(a)) {
    delete body.tax_year;
    if (a.historyTaxYear) body.tax_year = Number(a.historyTaxYear);
    if (a.historyFirst === '0') body.no_income_first_five_years = true;
    else if (a.historyFirst) body.first_income_year = Number(a.historyFirst);
    if (a.entityType === '법인' && a.historyCalendar) body.calendar_tax_period = a.historyCalendar === 'yes';
    if (['yes','no'].includes(a.historyArea)) body.historical_overcrowding = a.historyArea === 'yes';
    if (a.foundingDate >= '2018-01-01' && ['yes','no'].includes(a.historyGrowth)) body.historical_growth_business = a.historyGrowth === 'yes';
  }
  return body;
}

function buildYSDetail(a, calc, industryMatch, region) {
  const L = ['■ 고객 입력 정보'];
  L.push('  · 창업일: ' + (a.foundingDate || '-'));
  L.push('  · 사업형태: ' + (a.entityType || '-'));
  if (a.entityType === '법인' && Number(a.ownershipPct) > 0) L.push('  · 대표 지분율: ' + a.ownershipPct + '% (최대주주 여부는 주주명부 확인)');
  L.push('  · 대표자 생년월일: ' + (a.birthDate || '-') + ((a.enlistDate && a.dischargeDate) ? ` (병역 ${a.enlistDate}~${a.dischargeDate})` : (a.militaryYears ? ` (병역 ${a.militaryYears}년)` : '')));
  if (industryMatch) L.push('  · 업종: ' + industryMatch.name + ' (KSIC ' + industryMatch.ksic5 + ', ' + (industryMatch.status === 'eligible' ? '감면대상' : industryMatch.status === 'review' ? '확인필요' : '대상아님') + ')');
  if (region) L.push('  · 창업지역: ' + (region.sigungu || '') + ' [' + calc.area + ']');
  if (a.businessType && a.businessType !== '신규창업') L.push('  · 창업유형: ' + a.businessType);
  if (a.existingBusinessAdd === 'yes') L.push('  · 기존 사업자 업종추가: 예');
  if (a.annualRevenue != null && a.annualRevenue !== '') L.push('  · 연 수입금액: ' + formatWon(Number(a.annualRevenue)));
  L.push('', '■ 감면 판정 결과');
  if (calc.prospective) {
    L.push('  · [예비창업 진단] 요건 충족 시 최대 감면율: ' + calc.best_case_rate + '%');
    (calc.region_scenarios || []).forEach(s => L.push('  · 지역별 — ' + s.label + ': 청년 ' + s.youth_rate + '% / 일반 ' + s.general_rate + '%'));
    (calc.recommendations || []).forEach(r => L.push('  · [' + ({ ok: '충족', warn: '주의', info: '안내' }[r.status] || '') + '] ' + r.title));
  }
  L.push('  · 판정: ' + (YS_STATUS_META[calc.status] ? YS_STATUS_META[calc.status].label : calc.status));
  L.push('  · 감면율: ' + calc.reduction_rate + '%' + (calc.is_youth ? ' (청년창업)' : (calc.small_scale_applied ? ' (소규모 특례)' : ' (일반)')));
  L.push('  · 감면기간: ' + calc.reduction_period);
  if (calc.estimated_annual_reduction != null) L.push('  · 예상 감면액(연): ' + formatWon(calc.estimated_annual_reduction) + (calc.cap_applied ? ' (5억 한도 적용)' : ''));
  (calc.gates || []).forEach(g => L.push('  · [' + g.name + '] ' + (g.pass === true ? '통과' : g.pass === false ? '미충족' : '확인필요') + ' — ' + g.detail));
  if ((calc.warnings || []).length) { L.push('', '■ 확인·주의'); calc.warnings.forEach(w => L.push('  · ' + w)); }
  L.push('', '근거: ' + (calc.law_refs || []).join(', '));
  return L.join('\n');
}

function buildYSKakao(a, calc, industryMatch) {
  const L = ['[JT택스랩 청년창업 세액감면 진단 — 상담 요청]', '', '▶ 입력'];
  L.push('· 창업일: ' + (a.foundingDate || '-') + ' / ' + (a.entityType || '-'));
  L.push('· 대표자 생년월일: ' + (a.birthDate || '-'));
  if (industryMatch) L.push('· 업종: ' + industryMatch.name);
  L.push('', '▶ 진단', '· ' + (YS_STATUS_META[calc.status] ? YS_STATUS_META[calc.status].label : calc.status) + ' / 감면율 ' + calc.reduction_rate + '%');
  if (calc.estimated_annual_reduction != null) L.push('· 예상 감면액(연): ' + formatWon(calc.estimated_annual_reduction));
  L.push('', '상담 부탁드립니다.');
  return L.join('\n');
}

// 입력을 바꾸면 이전 조회를 취소한다. 늦게 도착한 응답은 현재 선택을 바꾸지 않는다.
function useYSLookup() {
  const active = React.useRef(null);
  const [busy, setBusy] = useYSState(false);
  const [error, setError] = useYSState('');
  const cancel = () => {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setError('');
  };
  React.useEffect(() => () => { active.current?.abort(); active.current = null; }, []);
  const run = async (request, apply) => {
    cancel();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const result = await request(controller.signal);
      if (active.current === controller) apply(result);
    } catch (e) {
      if (active.current === controller) setError('조회 서버의 응답을 받지 못했어요. 잠시 후 다시 조회해 주세요.');
    } finally {
      clearTimeout(timer);
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  };
  return { busy, error, cancel, run };
}

function JTReportYouthStartup({ setRoute, onBack }) {
  const [step, setStep] = useYSState(0);
  const [answers, setAnswers] = useYSState({});
  const [phase, setPhase] = useYSState('quick');
  const [loading, setLoading] = useYSState(false);
  const [report, setReport] = useYSState(null);
  const [quickReport, setQuickReport] = useYSState(null);
  const [err, setErr] = useYSState(null);
  // 업종 조회
  const [indMode, setIndMode] = useYSState('name');
  const [indKw, setIndKw] = useYSState('');
  const indLookup = useYSLookup();
  const indBusy = indLookup.busy;
  const [indCands, setIndCands] = useYSState(null);
  const [industryMatch, setIndustryMatch] = useYSState(null);
  const [indCodeInput, setIndCodeInput] = useYSState('');
  // 종전 업종(세분류 비교)
  const [priorMatch, setPriorMatch] = useYSState(null);
  const [priorKw, setPriorKw] = useYSState('');
  const priorLookup = useYSLookup();
  const priorBusy = priorLookup.busy;
  const [priorCands, setPriorCands] = useYSState(null);
  // 지역 조회
  const [raddr, setRaddr] = useYSState('');
  const rLookup = useYSLookup();
  const rbusy = rLookup.busy;
  const [regionInfo, setRegionInfo] = useYSState(null);
  const [rinfo, setRinfo] = useYSState(null);

  React.useEffect(() => {
    const base = (typeof window !== 'undefined' && window.JT_ENGINE_BASE) || '';
    if (base) { fetch(base + '/health', { method: 'GET' }).catch(function () {}); }
  }, []);

  const allVisible = YS_QS.filter(q => !q.showIf || q.showIf(answers));
  const visibleQs = phase === 'quick' ? allVisible.filter(q => q.tier === 'quick') : allVisible.filter(q => q.tier !== 'quick');
  const total = visibleQs.length;
  const safeStep = Math.min(step, total - 1);
  let cur = visibleQs[safeStep];
  if (cur && ysHistorical(answers)) {
    const labels = {
      birthDate:['창업 당시 대표자의 생년월일은 언제인가요?', '창업일에 적용되는 청년 연령 요건을 따릅니다.'],
      military:['병역을 이행하셨나요? (선택)', '해당되는 병역 이행기간을 창업 당시 연령에서 차감합니다. 최대 6년까지 반영합니다.'],
      existingBusinessAdd:['기존 사업자등록에 업종을 추가했나요?', '기존 사업에 업종을 추가한 경우와 독립적으로 창업한 경우를 구분합니다.'],
      businessType:['어떤 방식으로 창업했나요?', '기존 사업의 전환·승계·재개라면 해당 방식을 골라 주세요.'],
      priorBusinessCode:['종전 사업의 업종은 무엇인가요?', '창업 당시 분류와 실제 사업내용을 확인합니다.'],
      isLargestShareholder:['법인 대표자가 지배주주이면서 최대주주였나요?', '창업 당시 주주명부로 확인하세요.'],
      industry:['어떤 업종인가요?', '사업자등록증의 업종을 선택하면 창업 당시 법령으로 대상 여부를 판정합니다.'],
      foundingRegion:['창업 당시 사업장 주소는 어디인가요?', '현재 주소로 조회됩니다. 창업 당시 권역이 달랐다면 정밀 입력에서 당시 지번 기준으로 정정할 수 있습니다.'],
      annualRevenue:['선택한 귀속연도의 연환산 수입금액은 얼마인가요?', '과세기간이 1년 미만이면 연환산한 금액을 입력하세요. 미확인이면 비워 두세요.'],
      expectedTax:['감면대상 사업소득에 대응하는 해당 연도 산출세액은 얼마인가요?', '해당 연도의 기본 감면율로 감면액을 계산합니다.'],
      employeeCount:['해당 과세연도 상시근로자는 몇 명인가요?', '고용증가 추가감면은 기본 감면액과 별도로 확인합니다.'],
    };
    if (labels[cur.id]) cur = {...cur, q:labels[cur.id][0], sub:labels[cur.id][1]};
  }
  const isLast = safeStep === total - 1;
  const setAns = (id, v) => {
    if (['foundingDate', 'entityType', 'mode'].includes(id) && answers[id] !== v) {
      priorLookup.cancel();
      setPriorKw(''); setPriorMatch(null); setPriorCands(null);
    }
    setAnswers(a => ysApplyAnswer(a, id, v));
  };

  const prospective = answers.mode === 'prospective';

  const canNext = () => {
    if (!cur) return false;
    if (['historyTaxYear','historyFirst'].includes(cur.id) && answers[cur.id]) {
      const val = answers[cur.id];
      return (cur.id === 'historyFirst' && val === '0') || (/^\d{4}$/.test(val) &&
        Number(val) >= Number(answers.foundingDate.slice(0,4)) && Number(val) <= 2100);
    }
    if (cur.custom === 'industry') return !indBusy && (!!industryMatch || (prospective && !(indMode === 'code' ? indCodeInput : indKw).trim()));
    if (cur.custom === 'region') return !rbusy && (!!regionInfo || (prospective && !raddr.trim()));
    if (cur.custom === 'priorindustry') return !priorBusy && (!!priorMatch || !priorKw.trim());
    if (cur.custom === 'military') {
      const { enlistDate, dischargeDate } = answers;
      return (!enlistDate && !dischargeDate) ||
        (ysValidDate(enlistDate) && ysValidDate(dischargeDate) && enlistDate <= dischargeDate &&
          (!answers.birthDate || enlistDate >= answers.birthDate) &&
          (!answers.foundingDate || enlistDate <= answers.foundingDate));
    }
    if (cur.id === 'employeeCount' && answers.employeeCount) return /^\d+$/.test(answers.employeeCount) && Number.isSafeInteger(Number(answers.employeeCount));
    if (cur.id === 'ownershipPct' && answers.ownershipPct) return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(answers.ownershipPct) && Number(answers.ownershipPct) <= 100;
    if (cur.freeform || cur.optional) return true;
    if (prospective && cur.optionalP && !answers[cur.id]) return true;
    if (cur.numeric) { const v = Number(answers[cur.id]); return !isNaN(v) && v > 0; }
    if (cur.dateInput) return ysValidDate(answers[cur.id]) &&
      (cur.id !== 'birthDate' || !answers.foundingDate || answers.birthDate <= answers.foundingDate);
    return !!answers[cur.id];
  };

  const clearIndustry = () => {
    indLookup.cancel();
    setIndCands(null);
    setIndustryMatch(null);
    setAns('industryCode', '');
  };
  const doIndustrySearch = () => {
    if (!indKw.trim()) return;
    clearIndustry();
    indLookup.run(signal => window.jtLookupIndustry({ keyword: indKw.trim(), signal }),
      result => setIndCands(result.candidates || []));
  };
  const doIndustryCode = () => {
    if (!/^\d{6}$/.test(indCodeInput)) return;
    clearIndustry();
    indLookup.run(signal => window.jtLookupIndustry({ code: indCodeInput, signal }), result => {
      if (result.match) pickIndustry(result.match);
      else setIndCands([]);
    });
  };
  const pickIndustry = (m) => { setIndustryMatch(m); setAns('industryCode', m.nts_code); setIndCands(null); };

  const clearPrior = () => {
    priorLookup.cancel();
    setPriorCands(null);
    setPriorMatch(null);
    setAns('priorBusinessCode', '');
  };
  const doPriorSearch = () => {
    if (!priorKw.trim()) return;
    clearPrior();
    const value = priorKw.trim();
    const query = /^\d{6}$/.test(value) ? { code: value } : { keyword: value };
    priorLookup.run(signal => window.jtLookupIndustry({ ...query, signal }), result => {
      if (query.code && result.match) pickPrior(result.match);
      else setPriorCands(result.candidates || []);
    });
  };
  const pickPrior = (m) => { setPriorMatch(m); setAns('priorBusinessCode', m.nts_code); setPriorCands(null); };

  const changeRegion = value => {
    rLookup.cancel();
    setAns('foundingRegion', value);
    setRaddr(value);
    setRegionInfo(null);
    setRinfo(null);
  };
  const doRegionLookup = () => {
    if (!raddr.trim()) return;
    setRinfo(null);
    setRegionInfo(null);
    rLookup.run(signal => window.jtLookupRegion(raddr.trim(), signal), reg => {
      if (reg && (reg.sigungu_code || reg.sigungu)) {
        setRegionInfo(reg);
        const parts = [];
        if (reg.is_overcrowding) parts.push('수도권과밀억제권역');
        else if (reg.overcrowding_uncertain) parts.push('수도권과밀억제권역 부분지정(법정동 확인 필요)');
        else if (reg.is_sudogwon && reg.is_depopulation) parts.push('수도권 인구감소지역');
        else if (reg.is_sudogwon) parts.push('수도권(과밀 외)');
        else parts.push('수도권 외 지역');
        if (!reg.is_sudogwon && reg.is_depopulation) parts.push('인구감소지역');
        setRinfo({ ok: true, msg: `${reg.sido || ''} ${reg.sigungu || ''} — ${parts.join(' · ')}(으)로 자동판정했어요. 감면율은 이 지역을 기준으로 계산됩니다.` });
      } else {
        setRinfo({ ok: false, msg: '이 주소의 지역을 확인하지 못했어요. 도로명/지번 주소를 정확히 넣어 다시 시도해 주세요.' });
      }
    });
  };

  const runAnalysis = async () => {
    if (ysAfter2026(answers)) { setReport({ scopeMessage: YS_2027_MSG, scopeStep: 'foundingDate' }); return; }
    setLoading(true); setErr(null);
    try {
      const body = mapAnswersToYouth(answers, industryMatch, regionInfo, phase);
      const ej = await callYouthEngine(body);
      const calc = ej && ej.calc;
      if (calc && calc.status === 'unsupported') {
        const message = typeof calc.message === 'string' && window.jtEngineMessageForDisplay(calc.message);
        setReport({ scopeMessage: message || '이 조건은 현재 자동 진단 범위를 벗어납니다.' });
        return;
      }
      if (calc && calc.status === 'input_required') {
        setErr(calc.message || '창업일 등 필수 입력을 확인해 주세요.');
        return;
      }
      // 오류 객체나 일부 필드만 받은 응답을 감면 진단 성공으로 표시하지 않는다.
      if (!window.jtValidCalc(calc, ['reduction_rate']) || calc.reduction_rate > 100
        || !['eligible', 'conditional', 'ineligible'].includes(calc.status)
        || typeof calc.eligible !== 'boolean' || !Array.isArray(calc.gates)) throw new Error('판정 결과를 받지 못했습니다.');
      const rep = { calc, quick: phase === 'quick' };
      setReport(rep);
      if (phase === 'quick') setQuickReport(rep);
    } catch (e) {
      console.error(e);
      setErr(e.status === 422 ? '입력 형식을 확인해 주세요. 이전 단계에서 날짜와 숫자를 수정한 뒤 다시 진단할 수 있습니다.' :
        e.status === 429 ? '현재 요청이 많습니다. 잠시 후 다시 진단해 주세요.' :
        '판정 결과를 받지 못했어요. 입력 내용은 유지되어 있으니 다시 진단해 주세요.');
    } finally { setLoading(false); }
  };

  const goDetail = () => { setReport(null); setPhase('detail'); setStep(0); };
  const goNext = () => {
    if (!canNext()) return;
    if (cur.id === 'foundingDate' && ysAfter2026(answers)) {
      setReport({ scopeMessage: YS_2027_MSG, scopeStep: cur.id });
      return;
    }
    if (cur.id === 'entityType' && ['공동사업', '공동대표'].includes(answers.entityType)) {
      const message = answers.entityType === '공동사업'
        ? '개인 공동사업은 창업 당시의 동업계약서와 손익분배비율을 확인해야 합니다. 대표자 한 사람의 정보만으로는 청년창업 감면율을 계산하기 어렵습니다.'
        : '대표자가 여러 명인 법인은 창업 당시 등기사항과 주주명부, 대표자 변경 이력을 함께 확인해야 합니다. 대표자 한 사람의 정보만으로는 청년창업 감면율을 계산하기 어렵습니다.';
      setReport({scopeMessage: message, scopeStep: cur.id});
      return;
    }
    if (cur.id === 'military' && ysMilitaryReview(answers)) {
      setReport({scopeMessage: '창업 당시까지 인정되는 복무기간을 병적증명서로 확인해야 합니다. 입력한 날짜만으로는 청년창업 감면율을 확정하기 어렵습니다.', scopeStep: cur.id});
      return;
    }
    if (isLast) runAnalysis();
    else setStep(s => s + 1);
  };
  const goPrev = () => {
    if (safeStep > 0) { setStep(s => s - 1); return; }
    if (phase === 'detail') { setPhase('quick'); setStep(0); setReport(quickReport); return; }
    onBack();
  };

  if (loading) {
    return (
      <div className="jt-container">
        <JTReportShell title="청년창업 세액감면 진단" subtitle="감면 요건을 판정하고 있어요…" stepIdx={total} stepTotal={total} onBack={() => {}} tag="NEW">
          <div className="jt-report-loading"><div className="jt-report-loading__spinner" />업종·지역·창업요건을 조특법 §6 기준으로 판정하고 있습니다…<br /><span style={{ fontSize: 13, opacity: 0.7 }}>처음 사용 시 엔진을 깨우느라 최대 30초까지 걸릴 수 있어요.</span></div>
        </JTReportShell>
      </div>
    );
  }

  if (report?.scopeMessage) {
    const editInputs = () => {
      setReport(null);
      setPhase('quick');
      setStep(allVisible.filter(q => q.tier === 'quick').findIndex(q => q.id === (report.scopeStep || 'foundingDate')));
    };
    return <div className="jt-container">
      <JTReportShell title="청년창업 감면 자동 진단 범위" subtitle="입력하신 조건의 지원 범위를 확인해 주세요." stepIdx={total} stepTotal={total} onBack={editInputs} tag="NEW">
        <div data-ys-scope role="status"><p>{report.scopeMessage}</p>
          {answers.foundingDate && <p>입력한 창업일 · {answers.foundingDate}</p>}
          <button className="jt-btn jt-btn--ghost" onClick={editInputs}>입력 다시 확인</button>
        </div>
      </JTReportShell>
    </div>;
  }
  if (report?.calc?.historical) {
    const c = report.calc, h = c.historical;
    const edit = () => { setReport(null); setPhase('quick'); setStep(allVisible.filter(q=>q.tier==='quick').findIndex(q=>q.id==='foundingDate')); };
    return <div className="jt-container"><JTReportShell title="청년창업 감면 진단 결과" subtitle="창업 당시 법령에 따른 기본 감면" stepIdx={total} stepTotal={total} onBack={edit} tag="연혁">
      <div className="jt-report-result__section" data-ys-historical>
        <h2>{h.title}</h2><p>{h.founding_date} 창업 · {h.industry_name} · {c.area}</p>
        {h.introduced && <p>{h.age_detail}</p>}
        {Array.isArray(h.period_rates) && <><h3>{h.track} 기본 감면율</h3>
          <p>{h.period_rates.every(v=>v===h.period_rates[0]) ? '1~5차 연도 '+h.period_rates[0]+'%' :
            '1~3차 연도 '+h.period_rates[0]+'% · 4~5차 연도 '+h.period_rates[4]+'%'}</p>
          <p>최초 소득 발생 과세연도부터 적용합니다. 사업 개시 후 5년이 되는 날이 속한 과세연도까지 소득이 없으면 그 연도부터 계산합니다.</p></>}
        {h.annual_rate != null && <p>{h.tax_year}년 귀속 감면율 <strong>{h.annual_rate}%</strong></p>}
        {c.estimated_annual_reduction != null && <p>예상 기본 감면액 <strong>{formatWon(c.estimated_annual_reduction)}</strong></p>}
        {c.warnings?.map((w,i)=><p key={i}>{w}</p>)}
        <p>대표자·사업장·중소기업 요건을 유지한 경우의 기본 감면입니다. 고용증가 추가감면은 별도 확인이 필요합니다.</p>
        {h.introduced && <button className="jt-btn jt-btn--primary" onClick={goDetail}>귀속연도·감면액 입력</button>}
        <button className="jt-btn jt-btn--ghost" onClick={edit}>창업일 다시 입력</button>
      </div></JTReportShell></div>;
  }
  if (report) {
    const { calc } = report;
    const isProspective = !!calc.prospective;
    const meta = isProspective ? YS_STATUS_META.eligible : (YS_STATUS_META[calc.status] || YS_STATUS_META.input_required);
    const isElig = calc.status === 'eligible';
    const isInelig = calc.status === 'ineligible' && !isProspective;
    const RECO_ICON = { ok: '✅', warn: '⚠️', info: '💡' };
    const myAreaIdx = (isProspective && regionInfo) ? ((calc.area === '과밀억제권역' || calc.area === '과밀_확인필요') ? 2 : calc.area === '수도권' ? 1 : 0) : -1;
    return (
      <div className="jt-container">
        <JTReportShell title="청년창업 세액감면 진단 결과" subtitle="조세특례제한법 §6 자동판정" stepIdx={total} stepTotal={total} onBack={() => setReport(null)} tag="NEW">
          {/* 판정 배지 + 감면율 */}
          <div style={{ background: meta.bg, border: `1.5px solid ${meta.color}`, borderRadius: 14, padding: '20px 22px', marginBottom: 18, textAlign: 'center' }}>
            <div style={{ display: 'inline-block', padding: '4px 14px', borderRadius: 999, background: meta.color, color: '#fff', fontWeight: 800, fontSize: 13.5, marginBottom: 10 }}>{isProspective ? '감면받는 법' : meta.label}</div>
            {isProspective ? (
              regionInfo ? (
                <div>
                  <div style={{ fontSize: 13.5, opacity: 0.78, marginBottom: 2 }}>{((regionInfo.sido || '') + ' ' + (regionInfo.sigungu || '')).trim()} · {calc.area} 기준{calc.is_youth ? ' (청년)' : (calc.small_scale_applied ? ' (소규모)' : '')}</div>
                  <div style={{ fontSize: 44, fontWeight: 800, color: meta.color, lineHeight: 1.1 }}>{calc.reduction_rate}%</div>
                  {calc.reduction_rate < calc.best_case_rate ? (
                    <div style={{ fontSize: 13.5, opacity: 0.85, marginTop: 6 }}>이 지역은 <strong>{calc.reduction_rate}%</strong>예요. 수도권 밖이나 인구감소지역(가평·연천·강화·옹진)에서 창업하면 <strong>최대 {calc.best_case_rate}%</strong>까지 받을 수 있어요 — 아래 비교표를 보세요.</div>
                  ) : (
                    <div style={{ fontSize: 13.5, opacity: 0.85, marginTop: 6 }}>가장 유리한 지역 구간이에요. 5년간 소득·법인세를 감면받습니다.</div>
                  )}
                </div>
              ) : (
                <div>
                  <div style={{ display: 'inline-block', padding: '4px 14px', borderRadius: 999, background: meta.color, color: '#fff', fontWeight: 800, fontSize: 13, marginBottom: 8 }}>💡 요건을 갖춰 창업하면 최대</div>
                  <div style={{ fontSize: 52, fontWeight: 800, color: meta.color, lineHeight: 1.05 }}>{calc.best_case_rate}%</div>
                  <div style={{ fontSize: 14, opacity: 0.9, marginTop: 6, lineHeight: 1.6 }}><strong>청년 · 감면대상 업종 · 수도권 밖(또는 인구감소지역)에서 창업</strong>하면 5년간 이만큼 감면받습니다. 아래에서 지역별·조건별로 얼마인지 확인하고, 「어떻게 하면 최대로 받는지」 상담으로 설계하세요.</div>
                </div>
              )
            ) : !isInelig ? (
              <div>
                <div style={{ fontSize: 14, opacity: 0.75, marginBottom: 2 }}>{calc.status === 'conditional' ? '요건 충족 시 예상 감면율 (확인 필요)' : '예상 기본 감면율'}</div>
                <div style={{ fontSize: 44, fontWeight: 800, color: meta.color, lineHeight: 1.1 }}>{(calc.status === 'conditional' && calc.best_if_confirmed != null) ? calc.best_if_confirmed : calc.reduction_rate}%</div>
                <div style={{ fontSize: 13.5, opacity: 0.8, marginTop: 4 }}>
                  {calc.is_youth ? '청년창업중소기업' : (calc.small_scale_applied ? '소규모 창업 특례(§6⑥)' : '일반 창업중소기업')} · {calc.area}
                  {answers.foundingDate?.startsWith('2025-') && calc.area === '수도권' && regionInfo && !regionInfo.overcrowding_uncertain && !regionInfo.is_overcrowding && ' (과밀억제권역 밖)'}
                </div>
                {!calc.is_youth && !calc.small_scale_applied && (
                  <div style={{ fontSize: 12.5, opacity: 0.75, marginTop: 6, lineHeight: 1.5 }}>해당 과세연도 수입금액이 소규모 창업 특례 기준에 해당하면 감면율이 달라질 수 있습니다. 정밀 단계에서 매출을 입력해 주세요.</div>
                )}
                {calc.estimated_annual_reduction != null && (
                  <div style={{ marginTop: 10, fontSize: 15 }}>예상 감면액(연) <strong style={{ color: meta.color }}>{formatWon(calc.estimated_annual_reduction)}</strong>{calc.cap_applied ? ' (5억 한도)' : ''}</div>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 15, lineHeight: 1.6 }}>현재 입력하신 내용으로는 이 감면 요건을 충족하지 못합니다. 아래 사유를 확인하세요 — <strong>다른 절세·감면 방안</strong>이 있을 수 있으니 상담으로 확인해 보세요.</div>
            )}
          </div>

          {report.quick && !isInelig && !isProspective && (
            <div className="jt-report-result__section" style={{ background: 'var(--bg-1,#f7f5f0)', borderLeft: '4px solid var(--accent,#2a6d4f)', padding: '14px 18px', marginBottom: 16 }}>
              <p style={{ margin: '0 0 12px', lineHeight: 1.65 }}><strong>기본 정보로 낸 빠른 판정이에요.</strong> 창업 형태와 수입금액, 산출세액을 입력하면 창업 제외 사유와 예상 감면액을 확인할 수 있습니다.</p>
              <button className="jt-btn jt-btn--primary" onClick={goDetail}>정밀 진단하기 →</button>
            </div>
          )}

          {isProspective && (calc.recommendations || []).length > 0 && (
            <section className="jt-report-result__section">
              <h3>감면받는 법 — 체크리스트</h3>
              <p style={{ fontSize: 12.5, opacity: 0.72, margin: '0 0 10px' }}>아래 조건들을 갖춰 창업하면 감면을 받습니다. 지금까지 알려주신 정보로 확인된 항목은 표시해 두었어요.</p>
              {calc.recommendations.map((r, i) => (
                <div key={i} style={{ display: 'flex', gap: 10, padding: '10px 12px', marginBottom: 8, borderRadius: 8, background: r.status === 'ok' ? '#eaf5ee' : r.status === 'warn' ? '#fdf6ea' : '#f4f6f5', borderLeft: '3px solid ' + (r.status === 'ok' ? '#2a6d4f' : r.status === 'warn' ? '#b07b3a' : '#8a97a0') }}>
                  <span style={{ fontSize: 17, flex: '0 0 auto' }}>{RECO_ICON[r.status]}</span>
                  <div><strong style={{ fontSize: 14.5 }}>{r.title}</strong><div style={{ fontSize: 13, marginTop: 2, lineHeight: 1.55 }}>{r.detail}</div></div>
                </div>
              ))}
            </section>
          )}

          {isProspective && (calc.region_scenarios || []).length > 0 && (
            <section className="jt-report-result__section">
              <h3>어디서 창업하면 몇 %? (같은 조건, 지역만 다를 때)</h3>
              <table className="jt-report-calc">
                <thead><tr><th>창업 지역</th><th style={{ textAlign: 'right' }}>청년창업</th><th style={{ textAlign: 'right' }}>일반</th></tr></thead>
                <tbody>
                  {calc.region_scenarios.map((s, i) => (
                    <tr key={i} style={i === myAreaIdx ? { background: '#eaf5ee' } : null}>
                      <td>{s.label}{i === 0 ? <span style={{ marginLeft: 6, fontSize: 11, color: '#2a6d4f', fontWeight: 700 }}>가장 유리</span> : null}{i === myAreaIdx ? <span style={{ marginLeft: 6, fontSize: 11, color: '#1d6bd8', fontWeight: 700 }}>← 입력하신 지역</span> : null}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: s.youth_rate >= 100 ? '#2a6d4f' : 'inherit' }}>{s.youth_rate}%</td>
                      <td style={{ textAlign: 'right' }}>{s.general_rate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p style={{ fontSize: 12.5, opacity: 0.7, marginTop: 8 }}>※ 2026년에 창업한 경우의 비율입니다. 2027년 1월 1일 이후에 창업하면 지역 구분과 비율이 달라집니다. 수도권 인구감소지역 = 인천 강화·옹진, 경기 가평·연천 (2026년 창업 기준). 청년이 아니어도 연 수입 1억 4백만원 이하 소규모면 청년과 같은 율을 받습니다(2026년 이후 시작하는 과세연도 기준).</p>
            </section>
          )}

          {/* 판정 트리 */}
          <section className="jt-report-result__section">
            <h3>판정 단계별 결과</h3>
            <table className="jt-report-calc">
              <tbody>
                {(calc.gates || []).filter(g => !(report.quick && g.name === '창업정의')).map((g, i) => (
                  <tr key={i}>
                    <th style={{ width: '30%' }}>{g.name}</th>
                    <td>
                      <span style={{ fontWeight: 700, color: g.pass === true ? '#2a6d4f' : g.pass === false ? '#c0392b' : '#b07b3a' }}>
                        {g.pass === true ? '✓ 통과' : g.pass === false ? '✕ 미충족' : '△ 확인필요'}
                      </span>
                      <div style={{ fontSize: 13, opacity: 0.85, marginTop: 3 }}>{g.detail}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {/* 업종 판정 */}
          {calc.industry && (
            <section className="jt-report-result__section" style={{ background: '#f0f7f3', borderLeft: '4px solid #2a6d4f', padding: '12px 16px', borderRadius: 8 }}>
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
                <strong>업종 판정:</strong> {calc.industry.name} (한국표준산업분류 {calc.industry.ksic5}) — {calc.industry.category || calc.industry.reason}
              </p>
            </section>
          )}

          {/* 확인·주의 */}
          {(calc.warnings || []).length > 0 && (
            <section className="jt-report-result__section" style={{ background: '#fff7ea', borderLeft: '4px solid #d08b00', padding: '12px 16px', borderRadius: 8 }}>
              <h3 style={{ marginTop: 0 }}>확인이 필요한 점</h3>
              <ul style={{ margin: 0, paddingLeft: 18 }}>{calc.warnings.map((w, i) => <li key={i} style={{ marginBottom: 4 }}>{w}</li>)}</ul>
            </section>
          )}

          {/* 양방향 상담 유도 */}
          <section className="jt-report-result__section" style={{ background: isInelig ? '#fdf3f2' : '#f0f7f3', borderLeft: `4px solid ${meta.color}`, padding: '14px 18px', borderRadius: 8 }}>
            <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.65 }}>
              {isProspective
                ? '창업 전에 감면 구조를 함께 설계하면 5년간 세금을 크게 아낄 수 있습니다. 업종 선택·창업 지역·시기·사업자등록 방식을 어떻게 잡아야 감면을 최대로 받는지, 세무사가 처음부터 잡아드립니다. 지금 상담하세요.'
                : isInelig
                ? '지금 기준으로는 이 감면 대상이 아니지만, 창업 시기·업종 구성·사업자등록 방식을 조정하면 받을 수 있는 경우가 많고, 다른 창업·중소기업 세제 혜택이 있을 수 있습니다. 포기하기 전에 상담으로 확인하세요.'
                : '감면을 신청하려면 과세표준을 신고할 때 세액감면신청서를 함께 제출하세요. 감면기간 중 대표자나 사업장이 달라진 경우에는 해당 연도의 적용 요건을 다시 확인하세요.'}
            </p>
          </section>

          {(calc.precedents || []).length > 0 && (
            <section className="jt-report-result__section">
              <h3>관련 참고 사례</h3>
              <p style={{ fontSize: 12.5, opacity: 0.72, margin: '0 0 10px' }}>창업 감면의 「창업 인정·업종·요건」 쟁점을 다룬 실제 심판례·판례입니다(유사 쟁점 포함). 사실관계에 따라 결론이 달라질 수 있으니 참고용으로 보시고, 정확한 판단은 상담에서 확인하세요.</p>
              {calc.precedents.map((p, i) => (
                <div key={i} style={{ borderLeft: '3px solid #c9a25e', padding: '8px 12px', marginBottom: 8, background: '#faf7f0', borderRadius: 6 }}>
                  <div style={{ fontSize: 12.5, marginBottom: 3 }}>
                    <strong>{p.case_no}</strong> {p.court ? '· ' + p.court : ''} {p.date ? '· ' + p.date : ''}
                    {p.case_no === '조심2012지0108' && ' · 당시 취득세 감면 사건'}
                    {p.conclusion ? <span style={{ marginLeft: 6, fontWeight: 700, color: p.conclusion === '부적격' ? '#c0392b' : p.conclusion === '적격' ? '#2a6d4f' : '#666' }}>[{p.conclusion}]</span> : null}
                  </div>
                  <div style={{ fontSize: 13, lineHeight: 1.55 }}>{p.summary}</div>
                </div>
              ))}
            </section>
          )}

          <section className="jt-report-result__section" style={{ fontSize: 12.5, opacity: 0.7, lineHeight: 1.55 }}>
            {calc.disclaimer}
          </section>

          {typeof JTReportConvert === 'function' && (
            <JTReportConvert
              calcId="youthstartup"
              completeEligible={!!calc}
              quick={report.quick}
              reportType="청년창업 세액감면"
              reportSummary={`${meta.label} · 감면율 ${calc.reduction_rate}%${calc.estimated_annual_reduction != null ? ' · 예상 ' + formatWon(calc.estimated_annual_reduction) : ''}`}
              reportDetail={buildYSDetail(answers, calc, industryMatch, regionInfo)}
              kakaoSummary={buildYSKakao(answers, calc, industryMatch)}
              setRoute={setRoute}
            />
          )}

          <div className="jt-report-q__nav" style={{ marginTop: 16 }}>
            <button className="jt-btn jt-btn--ghost" onClick={() => { setReport(null); setPhase('quick'); setStep(0); clearIndustry(); clearPrior(); changeRegion(''); setIndMode('name'); setIndKw(''); setIndCodeInput(''); setPriorKw(''); setAnswers({}); setQuickReport(null); setErr(null); }}>처음부터 다시</button>
            <button className="jt-btn jt-btn--ghost" onClick={onBack}>← 세금 계산기</button>
          </div>
        </JTReportShell>
      </div>
    );
  }

  if (!cur) { onBack(); return null; }

  return (
    <div className="jt-container">
      <JTReportShell title="청년창업 세액감면 진단" subtitle={phase === 'quick' ? '창업일·나이·업종·지역만 넣으면 감면 가능여부와 감면율을 바로 보여드려요.' : '창업유형·병역·매출·직원까지 반영해 배제사유와 감면액을 정밀 진단합니다.'} stepIdx={safeStep} stepTotal={total} onBack={goPrev} tag="NEW">
        {err && <div style={{ background: '#fdeeec', borderLeft: '4px solid #c0392b', padding: '12px 16px', marginBottom: 16, borderRadius: 8 }}>{err}</div>}
        <div className="jt-report-q">
          <div className="jt-report-q__section">{cur.section}</div>
          <h2>{(prospective && cur.qP) ? cur.qP : cur.q}</h2>
          {(prospective && cur.subP) ? <p className="jt-report-q__sub">{cur.subP}</p> : (cur.sub && <p className="jt-report-q__sub">{cur.sub}</p>)}

          {cur.opts && (
            <div className="jt-report-q__opts">
              {cur.opts.map(o => (
                <button key={o[0]} className={'jt-report-q__opt' + (answers[cur.id] === o[0] ? ' is-selected' : '')} onClick={() => setAns(cur.id, o[0])}>
                  <span className="jt-report-q__opt-mark">{answers[cur.id] === o[0] ? '●' : '○'}</span>
                  <span><strong>{o[1]}</strong>{o[2] && !ysHistorical(answers) ? <span style={{ opacity: 0.7 }}> · {o[2]}</span> : null}</span>
                </button>
              ))}
            </div>
          )}

          {cur.dateInput && (
            <div>
              <input className="jt-report-q__input" type="text" inputMode="numeric" placeholder={cur.datePlaceholder || '예: 1996-05-01 (숫자 8자리만 입력하면 자동으로 -가 붙어요)'}
                value={answers[cur.id] || ''}
                onChange={e => {
                  let v = e.target.value.replace(/[^0-9]/g, '').slice(0, 8);
                  if (v.length > 6) v = v.slice(0, 4) + '-' + v.slice(4, 6) + '-' + v.slice(6);
                  else if (v.length > 4) v = v.slice(0, 4) + '-' + v.slice(4);
                  setAns(cur.id, v);
                }} />
              {answers[cur.id] && !ysValidDate(answers[cur.id]) && (
                <div style={{ fontSize: 13, color: '#b07b3a', marginTop: 6 }}>
                  {/^\d{4}-\d{2}-\d{2}$/.test(answers[cur.id]) ? '존재하지 않는 날짜예요. 연·월·일을 다시 확인해 주세요.' : '연·월·일 8자리를 모두 입력해 주세요 (예: 19960501 → 1996-05-01).'}
                </div>
              )}
              {cur.id === 'foundingDate' && ysValidDate(answers.foundingDate) && answers.foundingDate >= '2027-01-01' &&
                <p role="alert">2027년 1월 1일 이후 창업은 새 법을 반영하는 중입니다. 이 진단의 감면율은 적용할 수 없으니 참고하지 마세요.</p>}
              {cur.id === 'birthDate' && ysValidDate(answers.birthDate) && answers.foundingDate && answers.birthDate > answers.foundingDate &&
                <p role="alert">대표자 생년월일이 창업일보다 늦습니다. 두 날짜를 확인해 주세요.</p>}
            </div>
          )}

          {/* 업종 조회 UI */}
          {cur.custom === 'industry' && (
            <div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                <button className={'jt-btn ' + (indMode === 'name' ? 'jt-btn--primary' : 'jt-btn--ghost')} onClick={() => { if (indMode !== 'name') { clearIndustry(); setIndMode('name'); } }}>업종명으로 찾기</button>
                <button className={'jt-btn ' + (indMode === 'code' ? 'jt-btn--primary' : 'jt-btn--ghost')} onClick={() => { if (indMode !== 'code') { clearIndustry(); setIndMode('code'); } }}>업종코드로 입력</button>
              </div>
              {indMode === 'name' ? (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input className="jt-report-q__input" style={{ flex: '1 1 200px', margin: 0 }} type="text" placeholder="예: 온라인쇼핑몰, 제조, 음식점, 소프트웨어"
                    value={indKw} onChange={e => { clearIndustry(); setIndKw(e.target.value); }} onKeyDown={e => { if (e.key === 'Enter' && !indBusy) doIndustrySearch(); }} />
                  <button className="jt-btn jt-btn--primary" style={{ flex: '0 0 auto' }} disabled={indBusy || !indKw.trim()} onClick={doIndustrySearch}>{indBusy ? '검색 중…' : '검색'}</button>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input className="jt-report-q__input" style={{ flex: '1 1 160px', margin: 0 }} type="text" inputMode="numeric" placeholder="사업자등록증 업종코드 6자리 (예: 525103)"
                    value={indCodeInput} maxLength={6} onChange={e => { clearIndustry(); setIndCodeInput(e.target.value.replace(/[^0-9]/g, '')); }} onKeyDown={e => { if (e.key === 'Enter' && !indBusy) doIndustryCode(); }} />
                  <button className="jt-btn jt-btn--primary" style={{ flex: '0 0 auto' }} disabled={indBusy || indCodeInput.length !== 6} onClick={doIndustryCode}>{indBusy ? '조회 중…' : '조회'}</button>
                </div>
              )}
              {indLookup.error && <p role="alert">{indLookup.error}</p>}
              {indCands && indCands.length > 0 && (
                <div style={{ marginTop: 12, maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {indCands.map(c => {
                    const badge = c.status === 'eligible' ? { t: '감면대상', c: '#2a6d4f' } : c.status === 'review' ? { t: '확인필요', c: '#b07b3a' } : { t: '대상아님', c: '#c0392b' };
                    return (
                      <button key={c.nts_code} className="jt-report-q__opt" style={{ textAlign: 'left' }} onClick={() => pickIndustry(c)}>
                        {!ysHistorical(answers) && <span style={{ display: 'inline-block', minWidth: 62, padding: '2px 8px', borderRadius: 999, background: badge.c, color: '#fff', fontSize: 11, fontWeight: 700, marginRight: 8 }}>{badge.t}</span>}
                        <strong>{c.name}</strong> <span style={{ opacity: 0.6, fontSize: 12 }}>({c.nts_code} · KSIC {c.ksic5})</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {indCands && indCands.length === 0 && <p style={{ marginTop: 10, fontSize: 13.5, opacity: 0.7 }}>일치하는 업종을 찾지 못했어요. 다른 키워드로 검색하거나 업종코드로 입력해 보세요.</p>}
              {industryMatch && (
                <div style={{ marginTop: 12, padding: '12px 14px', borderRadius: 10, background: industryMatch.status === 'eligible' ? '#eaf5ee' : industryMatch.status === 'review' ? '#fdf6ea' : '#fdeeec', border: '1px solid ' + (industryMatch.status === 'eligible' ? '#2a6d4f' : industryMatch.status === 'review' ? '#b07b3a' : '#c0392b') }}>
                  <strong>선택: {industryMatch.name}</strong> <span style={{ opacity: 0.7, fontSize: 12.5 }}>(KSIC {industryMatch.ksic5})</span>
                  <div style={{ fontSize: 13, marginTop: 4 }}>{ysHistorical(answers) ? '선택한 업종의 창업 당시 요건은 결과에서 확인할 수 있습니다.' : industryMatch.category || industryMatch.reason}</div>
                </div>
              )}
            </div>
          )}

          {/* 종전 업종(세분류 비교) */}
          {cur.custom === 'priorindustry' && (
            <div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input className="jt-report-q__input" style={{ flex: '1 1 200px', margin: 0 }} type="text" placeholder="종전 업종명 또는 업종코드"
                  value={priorKw} onChange={e => { clearPrior(); setPriorKw(e.target.value); }} onKeyDown={e => { if (e.key === 'Enter' && !priorBusy) doPriorSearch(); }} />
                <button className="jt-btn jt-btn--primary" style={{ flex: '0 0 auto' }} disabled={priorBusy || !priorKw.trim()} onClick={doPriorSearch}>{priorBusy ? '검색 중…' : '검색'}</button>
              </div>
              {priorKw.trim() && !priorMatch && !priorBusy && <p>검색 결과에서 종전 업종을 선택하세요. 건너뛰려면 검색어를 지워 주세요.</p>}
              {priorLookup.error && <p role="alert">{priorLookup.error}</p>}
              {priorCands && priorCands.length > 0 && (
                <div style={{ marginTop: 10, maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {priorCands.map(c => (
                    <button key={c.nts_code} className="jt-report-q__opt" style={{ textAlign: 'left' }} onClick={() => pickPrior(c)}>
                      <strong>{c.name}</strong> <span style={{ opacity: 0.6, fontSize: 12 }}>({c.nts_code})</span>
                    </button>
                  ))}
                </div>
              )}
              {priorCands?.length === 0 && <p>일치하는 종전 업종을 찾지 못했어요.</p>}
              {priorMatch && <div style={{ marginTop: 10, fontSize: 13.5 }}>종전 업종: <strong>{priorMatch.name}</strong> — 신규 업종과 세분류가 같으면 창업으로 인정되지 않습니다(자동 비교).</div>}
            </div>
          )}

          {/* 지역 조회 UI */}
          {cur.custom === 'region' && (
            <div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input className="jt-report-q__input" style={{ flex: '1 1 220px', margin: 0 }} type="text" placeholder="예: 경기 화성시 동탄대로 / 강원 홍천군 ○○로"
                  value={raddr} onChange={e => changeRegion(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !rbusy) doRegionLookup(); }} />
                {window.JTAddressPick && <window.JTAddressPick onPick={changeRegion} disabled={rbusy} />}
                <button className="jt-btn jt-btn--primary" style={{ flex: '0 0 auto' }} disabled={rbusy || !raddr.trim()} onClick={doRegionLookup}>{rbusy ? '판정 중…' : '지역 판정'}</button>
              </div>
              {rLookup.error && <p role="alert">{rLookup.error}</p>}
              {rinfo && (
                <div style={{ marginTop: 10, fontSize: 13.5, lineHeight: 1.55, padding: '9px 12px', borderRadius: 8, background: rinfo.ok ? '#eaf5ee' : '#fff7ea', borderLeft: '4px solid ' + (rinfo.ok ? '#2a6d4f' : '#d08b00') }}>{rinfo.msg}</div>
              )}
            </div>
          )}

          {/* 병역 — 입대일·전역일 (자동 개월 계산) */}
          {cur.custom === 'military' && (
            <div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {[['enlistDate', '입대일'], ['dischargeDate', '전역일']].map(([id, lbl]) => (
                  <div key={id} style={{ flex: '1 1 150px' }}>
                    <div style={{ fontSize: 12.5, opacity: 0.7, marginBottom: 4 }}>{lbl}</div>
                    <input className="jt-report-q__input" style={{ margin: 0 }} type="text" inputMode="numeric" placeholder="예: 2015-03-02"
                      value={answers[id] || ''}
                      onChange={e => {
                        let v = e.target.value.replace(/[^0-9]/g, '').slice(0, 8);
                        if (v.length > 6) v = v.slice(0, 4) + '-' + v.slice(4, 6) + '-' + v.slice(6);
                        else if (v.length > 4) v = v.slice(0, 4) + '-' + v.slice(4);
                        setAns(id, v);
                      }} />
                  </div>
                ))}
              </div>
              {!canNext() && <p role="alert">입대일과 전역일을 확인해 주세요. 입대일은 출생일부터 창업일 사이여야 하며, 전역일은 입대일보다 빠를 수 없습니다. 반영할 병역이 없으면 두 칸을 비워 주세요.</p>}
              {answers.enlistDate && answers.dischargeDate && canNext() && !ysMilitaryReview(answers) && (() => {
                const mm = ysMonthsBetween(answers.enlistDate, answers.dischargeDate);
                const y = Math.floor(mm / 12);
                return (
                  <div style={{ marginTop: 10, fontSize: 13.5, padding: '9px 12px', borderRadius: 8, background: '#eaf5ee', borderLeft: '4px solid #2a6d4f' }}>
                    병역 이행기간 <strong>{y ? y + '년 ' : ''}{mm % 12}개월</strong>{mm > 72 ? ' (최대 6년까지 인정)' : ''} — 이 기간을 창업 당시 나이에서 빼고 청년 여부를 판정합니다.
                  </div>
                );
              })()}
            </div>
          )}

          {cur.numeric && !cur.money && !cur.custom && (
            <input key={cur.id} className="jt-report-q__input" type="text" inputMode={cur.id === 'ownershipPct' ? 'decimal' : 'numeric'}
              placeholder={cur.placeholder || ''} value={answers[cur.id] || ''} aria-invalid={!canNext()}
              onChange={e => setAns(cur.id, e.target.value.normalize('NFKC'))} />
          )}
          {cur.numeric && cur.money && !cur.custom && (
            <div>
              <JTNumericInput money={!!cur.money} className="jt-report-q__input" type="text" inputMode="numeric" placeholder={cur.placeholder || ''}
                value={answers[cur.id]}
                onChange={e => window.jtSetNumericAns(setAns, cur.id, e.target.value, !!cur.money)} />
            </div>
          )}

          {cur.id === 'employeeCount' && !canNext() && <p role="alert">직원 수는 0 이상의 정수로 입력해 주세요.</p>}
          {cur.id === 'ownershipPct' && !canNext() && <p role="alert">지분율은 0에서 100 사이로 입력해 주세요.</p>}

          {cur.freeform && (
            <textarea className="jt-report-q__input" rows={3} placeholder={cur.placeholder || ''} value={answers[cur.id] || ''} onChange={e => setAns(cur.id, e.target.value)} />
          )}

          <div className="jt-report-q__nav">
            <button className="jt-btn jt-btn--ghost" onClick={goPrev}>← 이전</button>
            <button className="jt-btn jt-btn--primary" disabled={!canNext()} onClick={goNext}>
              {isLast ? (phase === 'quick' ? '빠른 진단 보기 →' : '정밀 결과 보기 →') : '다음 →'}
            </button>
          </div>
          {cur.optional && canNext() && !answers[cur.id] && !(cur.id === 'military' && (answers.enlistDate || answers.dischargeDate)) &&
            <div style={{ textAlign: 'center', marginTop: 8 }}><button className="jt-btn jt-btn--ghost" style={{ fontSize: 13 }} onClick={goNext}>건너뛰기</button></div>}
        </div>
      </JTReportShell>
    </div>
  );
}

window.JTReportYouthStartup = JTReportYouthStartup;
