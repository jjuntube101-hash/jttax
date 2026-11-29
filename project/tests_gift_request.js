/* 증여세 — 화면 답 → 엔진 요청 변환·엔진 응답 판정을 «실행»으로 고정한다 (261004).

   소스(ReportGift.jsx)에서 순수 함수 본문을 AST 범위로 꺼내 vm 에서 그대로 돌린다(tests_cgt_request.js 와 같은 방식 —
   테스트가 흉내 낸 규칙과 앱이 쓰는 규칙이 갈라지지 않게). 선언이 사라지거나 이름이 바뀌면 조용히 통과하지 않고 여기서 죽는다.

   고정하는 것
   · mapAnswersToGift — relationship(답한 값 그대로·없으면 생략), donee_age(나이 문항에 답한 경우에만·is_minor 는 안 보냄),
     is_generation_skip(문항에 답한 경우에만 — 빠른 단계에서는 생략)·donor_child_deceased, 혼인·출산공제,
     gift_history(합계 1건 · total_deduction_used 는 입력란을 채운 경우에만 · 세대생략 플래그)
   · giftEngineVerdict 의 세 갈래(ok · refused · down) — 상태 키 없는 구 엔진 응답은 «오류 없음 + 필수 키 유효»이면 ok
   · giftCalcFromEngine 이 엔진 값을 그대로 옮기는지, 거부·연결 실패에는 금액 필드가 없는지
   · giftCalcFromEngineError(·callGiftEngine 경유) 의 HTTP 422·503·네트워크 실패·시간 초과 분류
   · 자체 계산식(폴백)이 소스에 남아 있지 않은지
   · (261011) mapAnswersToBurdenedGift — 모름·미응답을 사실(false·0·직계존속)로 바꿔 보내지 않는다(키 생략), giftBurdenedStatus 의 상태 분류,
     부담부 응답이 giftFallbackGaps 로 엔진 안내 문구와 함께 차단되는지 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('node:assert/strict');
const parser = require('@babel/parser');

const SRC = path.join(__dirname, 'src', 'ReportGift.jsx');
const code = fs.readFileSync(SRC, 'utf8');
const commonSrc = fs.readFileSync(path.join(__dirname, 'src', 'Report.jsx'), 'utf8');

let checks = 0;
const eq = (a, b, label) => { assert.deepEqual(a, b, label); checks++; };
const ok = (v, label) => { assert.ok(v, label); checks++; };
/* vm 안에서 만든 객체는 프로토타입이 달라 deepStrictEqual 이 어긋난다 — JSON 으로 옮겨 비교한다 */
const plain = (v) => JSON.parse(JSON.stringify(v));

/* ── 소스에서 «최상위 선언»을 이름으로 꺼낸다 ── */
function loadDecls(src, names) {
  const ast = parser.parse(src, { sourceType: 'script', plugins: ['jsx'] });
  const want = new Set(names), found = new Set(), chunks = [];
  for (const n of ast.program.body) {
    if (n.type === 'FunctionDeclaration' && n.id && want.has(n.id.name)) { found.add(n.id.name); chunks.push(src.slice(n.start, n.end)); }
    else if (n.type === 'VariableDeclaration') {
      const ids = n.declarations.map((d) => (d.id && d.id.name) || '');
      if (ids.some((x) => want.has(x))) { ids.forEach((x) => want.has(x) && found.add(x)); chunks.push(src.slice(n.start, n.end)); }
    }
  }
  const missing = names.filter((n) => !found.has(n));
  if (missing.length) throw new Error('ReportGift.jsx 에서 최상위 선언을 찾지 못했습니다: ' + missing.join(', '));
  return chunks.join('\n');
}
const validCalcSrc = commonSrc.match(/window\.jtValidCalc = function[\s\S]*?\n  };/)[0];
const gapsSrc = commonSrc.match(/window\.jtFallbackGaps = function[\s\S]*?\n};/)[0];
const dispSrc = commonSrc.match(/window\.jtEngineMessageForDisplay = function[\s\S]*?\n};/)[0];   // 표시용 문구 변환기(261011)
/* isValidISODate 는 ReportCGT.jsx 의 공통 헬퍼다(전역 공유) — 같은 본문을 꺼내 쓴다 */
const isoSrc = fs.readFileSync(path.join(__dirname, 'src', 'ReportCGT.jsx'), 'utf8').match(/function isValidISODate\(v\) \{[\s\S]*?\n\}\r?\n/)[0];

const DECLS = ['GIFT_QS', 'buildGiftDetail', 'buildGiftKakao', 'giftAmount', 'giftPriorDedGiven', 'mapAnswersToGift', 'mapAnswersToBurdenedGift', 'giftApplyAnswer', 'giftTodayISO', 'giftBurdenedHouse', 'giftAsksZoneAtAcq', 'callGiftEngine',
  'GIFT_ENGINE_REQUIRED', 'GIFT_BURDENED_REQUIRED', 'giftEngineVerdict', 'giftBurdenedStatus', 'giftCalcFromEngine', 'giftCalcFromEngineError', 'giftFallbackGaps'];
const declSrc = loadDecls(code, DECLS);
const EXPORTS = '\nglobalThis.__e = { buildGiftDetail, buildGiftKakao, mapAnswersToGift, mapAnswersToBurdenedGift, giftAsksZoneAtAcq, giftApplyAnswer, giftTodayISO, giftBurdenedStatus, giftEngineVerdict, giftCalcFromEngine, giftCalcFromEngineError, giftFallbackGaps, callGiftEngine };';

function makeEnv(fetchImpl, timers) {
  const e = vm.createContext({
    window: { JT_ENGINE_BASE: 'https://engine.test' }, Date, Number, Object, Math, JSON, Promise, Error, TypeError, String, Array, AbortController,
    fetch: fetchImpl, formatWon: n => String(n) + '원',
    /* 재시도 사이의 대기(≤8초)는 즉시 흘려보내고, 한 시도의 시간 제한(25초) 타이머만 모아 둔다 */
    setTimeout: (fn, ms) => { if (ms <= 8000) { fn(); return 0; } if (timers) timers.push({ fn, ms }); return 1; },
    clearTimeout: () => {},
  });
  vm.runInContext(validCalcSrc, e);
  vm.runInContext(gapsSrc, e);
  vm.runInContext(dispSrc, e);
  vm.runInContext(isoSrc, e);
  vm.runInContext(declSrc + EXPORTS, e);
  return e.__e;
}

const F = makeEnv(null);
const body = (a) => plain(F.mapAnswersToGift(a));

/* 기준 답 — 현금 1억, 직계존속에게서 받음 */
const BASE = { assetType: 'cash', giftValueCash: '100000000', relationship: '직계존속' };

// ───────────────────────── 관계·금액 ─────────────────────────
console.log('════ relationship · value ════');
for (const rel of ['배우자', '직계존속', '직계비속', '기타친족', '기타']) {
  eq(body({ ...BASE, relationship: rel }).relationship, rel, '관계 그대로: ' + rel);
}
eq(body({ ...BASE }).value, 100000000, '현금 금액');
eq(body({ assetType: 'realestate', giftValue: '800000000', relationship: '배우자' }).value, 800000000, '부동산 평가액');
{
  const b = body({ assetType: 'cash', giftValueCash: '100000000' });
  ok(!('relationship' in b), '관계 답이 없으면 키를 생략한다(기본값 «직계존속» 을 넣지 않는다)');
  ok(!('donee_age' in b) && !('is_minor' in b) && !('is_generation_skip' in b) && !('donor_child_deceased' in b) && !('gift_history' in b),
    '답이 없는 사실은 하나도 보내지 않는다');
}

// Editing asset kind must never reuse the hidden kind's amount or share its answers.
{
  const property = { ...BASE, assetType: 'realestate', giftValue: '800000000', reType: '공동주택', reAddress: '숨겨진 이전 주소', priorGiftHas: 'no', priorGiftValue: '777000000' };
  const cash = plain(F.giftApplyAnswer(F.giftApplyAnswer(property, 'assetType', 'cash'), 'giftValueCash', '100000000'));
  eq(body(cash).value, 100000000, '부동산→현금 수정은 현금 1억원만 요청');
  eq(body({...cash, giftValueCash: ''}).value, 0, '현금 빈칸을 숨겨진 부동산 금액으로 채우지 않음');
  eq(body({...cash, giftValueCash: '0'}).value, 0, '현금 명시 0도 부동산 금액으로 대체하지 않음');
  const back = plain(F.giftApplyAnswer(cash, 'assetType', 'realestate'));
  eq(body(back).value, 800000000, '현금→부동산 전환은 보존한 부동산 금액 사용');
  eq(body({...back, giftValue: ''}).value, 0, '부동산 빈칸을 숨겨진 현금 금액으로 채우지 않음');
  eq(F.mapAnswersToBurdenedGift({...back, isBurdened:'yes'}).property_value, 800000000, '부담부 경로도 선택한 부동산 금액 사용');
  const calc = {giftValue:100000000,totalTax:4850000,taxBase:50000000,calcTax:5000000,filingCredit:150000};
  for(const [label,summary] of [['email',F.buildGiftDetail(cash,calc,{})],['kakao',F.buildGiftKakao(cash,calc)]]) {
    ok(summary.includes('100000000원'), label+' 활성 금액 표시');
    ok(!summary.includes('800000000원')&&!summary.includes('숨겨진 이전 주소')&&!summary.includes('777000000원'), label+' 숨겨진 재산·이력 답변 제외');
  }
}

// ───────────────────────── 나이 ─────────────────────────
console.log('════ donee_age · is_minor ════');
eq(body({ ...BASE, doneeAge: '30' }).donee_age, 30, '나이 답 → 숫자');
eq(body({ ...BASE, doneeAge: '15' }).donee_age, 15, '미성년 나이 답도 나이만 보낸다');
for (const age of ['', undefined, null, '  ']) ok(!('donee_age' in body({ ...BASE, doneeAge: age })), '나이 미응답(' + JSON.stringify(age) + ') → 키 생략(30 기본값 없음)');
for (const age of ['5', '15', '30']) ok(!('is_minor' in body({ ...BASE, doneeAge: age })), 'is_minor 는 보내지 않는다(엔진이 나이로 판정): ' + age);
ok(!('donee_age' in body({ ...BASE, relationship: '배우자', doneeAge: '30' })), '나이 문항이 안 보이는 관계(배우자)에서는 낡은 나이 답을 보내지 않는다');

// ───────────────────────── 세대생략 ─────────────────────────
console.log('════ is_generation_skip · donor_child_deceased ════');
{
  const quick = body({ ...BASE });
  ok(!('is_generation_skip' in quick) && !('donor_child_deceased' in quick), '빠른 단계(문항 없음) → is_generation_skip 생략');
  const yesAlive = body({ ...BASE, genSkip: 'yes', childDeceased: 'no' });
  eq([yesAlive.is_generation_skip, yesAlive.donor_child_deceased], [true, false], '세대생략 yes · 자녀 생존 → true / false');
  const yesDead = body({ ...BASE, genSkip: 'yes', childDeceased: 'yes' });
  eq([yesDead.is_generation_skip, yesDead.donor_child_deceased], [true, true], '세대생략 yes · 자녀 사망(대습) → true / true');
  const no = body({ ...BASE, genSkip: 'no' });
  eq(no.is_generation_skip, false, '세대생략 no → false');
  ok(!('donor_child_deceased' in no), '세대생략 no → donor_child_deceased 를 보내지 않는다');
  const noStale = body({ ...BASE, genSkip: 'no', childDeceased: 'yes' });
  ok(!('donor_child_deceased' in noStale), '세대생략 no 인데 낡은 childDeceased=yes 가 남아 있어도 보내지 않는다');
  const other = body({ ...BASE, relationship: '직계비속', genSkip: 'yes', childDeceased: 'yes' });
  ok(!('is_generation_skip' in other) && !('donor_child_deceased' in other), '문항이 안 보이는 관계(직계비속)의 낡은 세대생략 답은 보내지 않는다');
}

// ───────────────────────── 혼인·출산공제 ─────────────────────────
console.log('════ marriage_deduction · childbirth_deduction ════');
eq([body({ ...BASE, marriageDed: 'yes' }).marriage_deduction, body({ ...BASE, marriageDed: 'no' }).marriage_deduction, body({ ...BASE }).marriage_deduction], [true, false, false], '혼인공제 yes/no/미응답');
eq([body({ ...BASE, childbirthDed: 'yes' }).childbirth_deduction, body({ ...BASE, childbirthDed: 'no' }).childbirth_deduction, body({ ...BASE }).childbirth_deduction], [true, false, false], '출산공제 yes/no/미응답');
eq([body({ ...BASE, relationship: '배우자', marriageDed: 'yes' }).marriage_deduction, body({ ...BASE, relationship: '직계비속', childbirthDed: 'yes' }).childbirth_deduction], [false, false], '직계존속이 아니면 낡은 혼인·출산공제 답은 false');
/* 문항이 보이지 않는 관계(직계존속이 아님)에서는 낡은 답을 보내지 않는다 */
eq([body({ ...BASE, relationship: '배우자', marriageDed: 'yes' }).marriage_deduction, body({ ...BASE, relationship: '기타친족', childbirthDed: 'yes' }).childbirth_deduction], [false, false], '혼인·출산공제 — 직계존속이 아니면 false');

// ───────────────────────── gift_history ─────────────────────────
console.log('════ gift_history ════');
{
  const P = { ...BASE, priorGiftHas: 'yes', priorGiftValue: '100000000' };
  const noDed = body(P);
  eq(noDed.gift_history, [{ value: 100000000, is_generation_skip: false, donor_child_deceased: false }], '공제액 입력란이 비면 공제 키를 하나도 보내지 않는다(합계 1건)');
  ok(!('deduction_used' in noDed.gift_history[0]) && !('total_deduction_used' in noDed.gift_history[0]) && !('is_minor' in noDed.gift_history[0]), '공제 키·is_minor(나이 미응답) 모두 없다');
  for (const blank of ['', undefined, null, '   ']) ok(!('total_deduction_used' in body({ ...P, priorGiftDed: blank }).gift_history[0]), '공제액 입력란 비어 있음(' + JSON.stringify(blank) + ') → 키 생략');
  const given = body({ ...P, priorGiftDed: '50000000' }).gift_history[0];
  eq(given.total_deduction_used, 50000000, '입력한 공제액 → total_deduction_used');
  ok(!('deduction_used' in given), 'deduction_used 는 함께 보내지 않는다(둘 다 보내면 엔진이 거부)');
  eq(body({ ...P, priorGiftDed: '0' }).gift_history[0].total_deduction_used, 0, '0 을 명시 입력하면 0 을 보낸다(존중)');
  const skip = body({ ...P, genSkip: 'yes', childDeceased: 'no' });
  eq([skip.gift_history[0].is_generation_skip, skip.gift_history[0].donor_child_deceased], [true, false], '세대생략이면 이력 항목도 세대생략(같은 증여자)');
  const skipDead = body({ ...P, genSkip: 'yes', childDeceased: 'yes' });
  eq([skipDead.gift_history[0].is_generation_skip, skipDead.gift_history[0].donor_child_deceased], [true, true], '대습이면 이력 항목도 donor_child_deceased true');
  const skipNo = body({ ...P, genSkip: 'no', childDeceased: 'yes' });
  eq([skipNo.gift_history[0].is_generation_skip, skipNo.gift_history[0].donor_child_deceased], [false, false], '세대생략 no 면 이력 항목 둘 다 false');
  // 지금 19세 미만이면 사전증여 당시에도 미성년 — 항목에 is_minor:true (성년·나이 미응답이면 키 없음)
  const minorSkip = body({ ...P, doneeAge: '18', genSkip: 'yes', childDeceased: 'no' });
  eq(minorSkip.gift_history[0], { value: 100000000, is_generation_skip: true, is_minor: true, donor_child_deceased: false }, '18세 + 세대생략 + 사전증여 → 항목 is_minor:true');
  ok(!('is_minor' in minorSkip), '최상위에는 여전히 is_minor 를 보내지 않는다(엔진이 나이로 판정)');
  eq(body({ ...P, doneeAge: '30', genSkip: 'yes', childDeceased: 'no' }).gift_history[0], { value: 100000000, is_generation_skip: true, donor_child_deceased: false }, '30세 → 항목에 is_minor 키 없음');
  ok(!('is_minor' in body({ ...P, genSkip: 'yes' }).gift_history[0]), '나이 미응답 → 항목에 is_minor 키 없음');
  ok(body({ ...P, doneeAge: '18' }).gift_history[0].is_minor === true, '세대생략 문항에 답하지 않아도 18세면 is_minor:true');
  ok(!('is_minor' in body({ ...P, doneeAge: '19' }).gift_history[0]), '19세(성년 경계) → 키 없음');
  ok(!('is_minor' in body({ ...P, relationship: '배우자', doneeAge: '15' }).gift_history[0]), '나이 문항이 안 보이는 관계 → 낡은 나이 답으로 is_minor 를 만들지 않는다');
  ok(!('gift_history' in body({ ...BASE, priorGiftHas: 'no', priorGiftValue: '100000000' })), '사전증여 없음 → 이력 없음');
  assert.throws(() => body({ ...BASE, priorGiftHas: 'yes', priorGiftValue: '0' }), /사전증여/, '있음 + 0은 이력 없음으로 바꾸지 않는다');
  assert.throws(() => body({ ...BASE, priorGiftHas: 'yes' }), /사전증여/, '있음 + 미입력은 계산 요청 차단');
}

// ───────────────────────── 엔진 응답 판정 ─────────────────────────
console.log('════ giftEngineVerdict — 세 갈래 ════');
const OKCALC = { 과세표준: 450000000, 산출세액: 85000000, 세액: 82450000, 신고세액공제: 2550000, 세대생략할증: 0, 비과세여부: false,
  주요공제: { 증여재산가액: 500000000, 납부세액공제: 0 }, 단계별계산: [{ 항목: '과세표준', 금액: 450000000 }], 경고사항: [] };
const V = (c) => F.giftEngineVerdict(c);
eq(V({ ...OKCALC, 상태: 'ok' }), 'ok', '상태 ok → ok');
eq(V({ ...OKCALC }), 'ok', '상태 키가 없는 구 엔진 응답(오류 없음 + 필수 키 유효) → ok');
eq(V({ ...OKCALC, 과세표준: 0, 산출세액: 0, 세액: 0, 신고세액공제: 0, 세대생략할증: 0 }), 'ok', '정상 0원 → ok');
eq(V({ 과세표준: 1, 산출세액: 1, 세액: 1 }), 'down', '신고세액공제·세대생략할증 키가 없는 응답 → down(없는 값을 0원으로 메우지 않는다)');
for (const st of ['needs_input', 'unsupported', '', null, 'OK', true]) eq(V({ ...OKCALC, 상태: st }), 'refused', '상태 ' + String(st) + ' → refused(금액이 아니다)');
eq(V({ ...OKCALC, 상태: 'needs_input' }), 'refused', '상태 needs_input → refused(입력 부족 — 거부)');
eq(V({ ...OKCALC, 상태: 'error' }), 'down', '상태 error → down(엔진 내부 실패 — 다시 시도)');
eq(V({ ...OKCALC, 상태: 'error', 오류: '내부 오류' }), 'down', '상태 error + 오류 → down(상태 키가 먼저다)');
eq(V({ ...OKCALC, 상태: 'unsupported', 오류: '지원 안 함' }), 'refused', '상태 unsupported + 오류 → refused');
eq(V({ ...OKCALC, 상태: 'needs_input', 오류: '관계를 알 수 없습니다' }), 'refused', 'needs_input + 오류 → refused');
eq(V({ ...OKCALC, 오류: '계산 실패' }), 'refused', '오류 키 → refused');
eq(V({ ...OKCALC, 상태: 'ok', 오류: '계산 실패' }), 'refused', '상태가 ok 여도 오류가 있으면 refused');
eq(V({ ...OKCALC, error: 'unsupported' }), 'refused', '영문 error → refused');
eq(V({ ...OKCALC, errors: ['x'] }), 'refused', 'errors → refused');
eq(V({ ...OKCALC, detail: 'x' }), 'refused', 'detail → refused');
eq(V({ ...OKCALC, success: false }), 'refused', 'success:false → refused');
for (const k of ['과세표준', '산출세액', '세액', '신고세액공제', '세대생략할증']) {
  const c = { ...OKCALC }; delete c[k];
  eq(V(c), 'down', '필수 키 누락(' + k + ') → down');
  eq(V({ ...OKCALC, [k]: NaN }), 'down', '필수 키 NaN(' + k + ') → down');
  eq(V({ ...OKCALC, [k]: '0' }), 'down', '필수 키 문자열(' + k + ') → down');
  eq(V({ ...OKCALC, [k]: -1 }), 'down', '필수 키 음수(' + k + ') → down');
}
for (const c of [null, undefined, {}, [], 'x', 3]) eq(V(c), 'down', '깨진 calc ' + JSON.stringify(c) + ' → down');

// ───────────────────────── giftCalcFromEngine ─────────────────────────
console.log('════ giftCalcFromEngine — 엔진 값을 그대로 옮긴다 ════');
{
  const calc = plain(F.giftCalcFromEngine({ calc: { ...OKCALC, 상태: 'ok', 세대생략할증: 12000000, 비과세여부: false,
    주요공제: { 증여재산가액: 500000000, 납부세액공제: 4850000, 증여재산공제: 50000000, 혼인출산공제: 0, 가산한사전증여: 0, 채무공제: 0 },
    경고사항: ['[확인 필요] 세대생략 여부를 알 수 없어 «아님»으로 가정했습니다.'] }, version: { engine: 'e1' } }, 1));
  eq(calc, {
    precise: true, engineVer: 'e1', engineVersion: {engine:'e1'}, calculationReview:null, taxBase: 450000000, calcTax: 85000000, genSkipSurcharge: 12000000, filingCredit: 2550000, totalTax: 82450000,
    giftValue: 500000000, giftCredit: 4850000, nonTaxableMsg: null, steps: [{ 항목: '과세표준', 금액: 450000000 }],
    engineWarnings: ['[확인 필요] 세대생략 여부를 알 수 없어 «아님»으로 가정했습니다.'],
  }, '유효 응답 → 금액 필드 전체(엔진 값 그대로)');
  const bare = plain(F.giftCalcFromEngine({ calc: { 과세표준: 0, 산출세액: 0, 세액: 0, 신고세액공제: 0, 세대생략할증: 0, 비과세여부: true } }, 30000000));
  eq([bare.precise, bare.totalTax, bare.genSkipSurcharge, bare.filingCredit, bare.giftCredit, bare.giftValue, bare.steps, bare.engineWarnings],
    [true, 0, 0, 0, 0, 30000000, [], []], '선택 키(납부세액공제·단계·경고)가 없으면 0·빈 목록, 증여재산가액은 입력 금액으로 대신한다');
  const noCredit = plain(F.giftCalcFromEngine({ calc: { 과세표준: 1, 산출세액: 1, 세액: 1 } }, 1));
  eq([noCredit.precise, noCredit.engineState, 'filingCredit' in noCredit, 'genSkipSurcharge' in noCredit], [false, 'down', false, false], '신고세액공제·세대생략할증이 없으면 0 으로 메우지 않고 연결 실패(down)');
  eq(bare.nonTaxableMsg, '과세표준이 0원이어서 납부할 증여세가 없습니다.', '과세표준 0원 안내');
  for (const base of [1000, 499999, 500000]) {
    const result = F.giftCalcFromEngine({ calc: { ...OKCALC, 과세표준: base, 비과세여부: base < 500000 } }, 50000000 + base);
    eq(String(result.nonTaxableMsg).includes('50만원 미만'), base < 500000, '과세최저한 안내 ' + base);
  }
  for (const c of [{ ...OKCALC, 상태: 'needs_input', 오류: '입력 부족' }, { ...OKCALC, 상태: 'unsupported' }, { ...OKCALC, 오류: 'x' }]) {
    const r = plain(F.giftCalcFromEngine({ calc: c }, 1));
    eq([r.precise, r.engineState, 'totalTax' in r, 'taxBase' in r, 'giftValue' in r], [false, 'refused', false, false, false], '거부 응답에는 금액 필드가 없다');
  }
  for (const ej of [null, undefined, {}, { calc: {} }, { calc: { ...OKCALC, 세액: NaN } }]) {
    const r = plain(F.giftCalcFromEngine(ej, 1));
    eq([r.precise, r.engineState, 'totalTax' in r], [false, 'down', false], '깨진 응답 → down, 금액 필드 없음: ' + JSON.stringify(ej));
  }
}

// ───────────────────────── 차단 판정과의 연결 ─────────────────────────
console.log('════ 엔진 값 → 차단 판정 ════');
{
  const RES = { isResident: 'yes' };
  eq(F.giftFallbackGaps(RES, F.giftCalcFromEngine({ calc: OKCALC }, 1)).length, 0, '엔진 값이 있으면 차단하지 않는다');
  eq(F.giftFallbackGaps(RES, F.giftCalcFromEngine({ calc: { ...OKCALC, 상태: 'unsupported' } }, 1)).length, 1, '거부 → 사유 1건');
  eq(F.giftFallbackGaps(RES, F.giftCalcFromEngine(null, 1)).length, 1, '연결 실패 → 사유 1건');
}

// ───────────────────────── 호출 → 판정 (fetch 대역) ─────────────────────────
console.log('════ 엔진 호출 → 판정 세 갈래 (fetch 대역) ════');
(async () => {
  /* runAnalysis 가 하는 일과 같은 두 줄 — 호출 → 판독, 던지면 분류 */
  async function judge(env, answers) {
    try { return plain(env.giftCalcFromEngine(await env.callGiftEngine(env.mapAnswersToGift(answers), '/v1/calc/gift'), 1)); }
    catch (e) { return plain(env.giftCalcFromEngineError(e)); }
  }
  const resp = (status, json) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => json });
  const A = { ...BASE, genSkip: 'no' };

  const sent = [];
  const okEnv = makeEnv(async (url, init) => { sent.push({ url, init }); return { ok: true, status: 200, json: async () => ({ calc: { ...OKCALC, 상태: 'ok' }, version: { engine: 'e1' } }) }; });
  const r1 = await judge(okEnv, A);
  eq([r1.precise, r1.totalTax, r1.engineVer], [true, 82450000, 'e1'], '200 + 상태 ok → 금액');
  eq(sent[0].url, 'https://engine.test/v1/calc/gift', '요청은 POST /v1/calc/gift');
  eq(sent[0].init.method, 'POST', 'POST');
  eq(JSON.parse(sent[0].init.body), { value: 100000000, relationship: '직계존속', is_generation_skip: false, marriage_deduction: false, childbirth_deduction: false }, '요청 본문(모르는 사실은 키 없음)');

  eq((await judge(makeEnv(resp(200, { calc: { ...OKCALC } })), A)).precise, true, '200 + 상태 없음(구 엔진) → 금액');
  for (const c of [{ ...OKCALC, 상태: 'unsupported', 오류: '지원하지 않는 유형', 세액: 0 }, { ...OKCALC, 상태: 'needs_input', 오류: '입력 부족' }, { ...OKCALC, 오류: '계산 실패' }, ]) {
    const r = await judge(makeEnv(resp(200, { calc: c })), A);
    eq([r.precise, r.engineState, 'totalTax' in r], [false, 'refused', false], '200 인데 거부 응답 → refused, 금액 없음: ' + (c.상태 || '오류'));
  }
  {
    const r = await judge(makeEnv(resp(200, { calc: { ...OKCALC, 상태: 'error' } })), A);
    eq([r.precise, r.engineState, 'totalTax' in r], [false, 'down', false], '200 + 상태 error → down(엔진 내부 실패), 금액 없음');
  }
  for (const s of [400, 422]) {
    const r = await judge(makeEnv(resp(s, { detail: 'x' })), A);
    eq([r.precise, r.engineState, 'totalTax' in r], [false, 'refused', false], 'HTTP ' + s + ' → refused');
  }
  for (const s of [408, 429, 500, 503]) {
    const r = await judge(makeEnv(resp(s, {})), A);
    eq([r.precise, r.engineState, 'totalTax' in r], [false, 'down', false], 'HTTP ' + s + ' → down');
  }
  const net = await judge(makeEnv(async () => { throw new TypeError('Failed to fetch'); }), A);
  eq([net.precise, net.engineState], [false, 'down'], '네트워크 실패 → down');
  const broken = await judge(makeEnv(async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } })), A);
  eq([broken.precise, broken.engineState], [false, 'down'], '깨진 본문 → down');
  const noCalc = await judge(makeEnv(resp(200, { version: {} })), A);
  eq([noCalc.precise, noCalc.engineState], [false, 'down'], 'calc 없는 200 → down');

  // 시간 초과 — 한 시도마다 걸린 25초 타이머를 직접 불러 경과를 흉내 낸다. 끊긴 호출은 status 없는 예외 → down
  const timers = [];
  const hangEnv = makeEnv((url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  }), timers);
  const pending = judge(hangEnv, A);
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setImmediate(r));
    eq(timers[timers.length - 1].ms, 25000, '시도마다 시간 제한 25초 타이머가 걸린다');
    timers[timers.length - 1].fn();
  }
  const to = await pending;
  eq([to.precise, to.engineState], [false, 'down'], '시간 초과 → down');

  // ───────────────────────── 부담부증여(단건) — 모름을 사실로 보내지 않는다 (261011) ─────────────────────────
  console.log('════ mapAnswersToBurdenedGift · giftBurdenedStatus (261011) ════');
  {
    const bb = (a) => plain(F.mapAnswersToBurdenedGift(a));
    const B0 = { assetType: 'realestate', reType: '공동주택', giftValue: '1000000000', debtAssumed: '300000000', acqPrice: '400000000', relationship: '직계존속',
      debtObjective: 'objective', regulatedArea: 'no', donorHouseCount: '1', acqDate: '2016-09-03', isBurdened: 'yes' };
    eq(bb(B0), { property_value: 1000000000, debt_assumed: 300000000, acquisition_price: 400000000, acquisition_date: '2016-09-03', relationship: '직계존속', donee_age: 30,
      is_objective_debt: true, property_type: '주택', is_generation_skip: false, donor_child_deceased: false, is_regulated_area: false, donor_other_house_count: 1 },
    '기준 답 → 요청');
    // 조정대상지역: 예·아니오만 보낸다. 모름·미응답·비주택은 키가 없다
    eq(bb({ ...B0, regulatedArea: 'yes' }).is_regulated_area, true, '조정대상지역 예 → true');
    eq(bb({ ...B0, regulatedArea: 'no' }).is_regulated_area, false, '조정대상지역 아니오 → false');
    for (const v of ['unknown', undefined, '']) ok(!('is_regulated_area' in bb({ ...B0, regulatedArea: v })), '조정대상지역 ' + JSON.stringify(v) + ' → 키 없음(false 로 바꿔 보내지 않는다)');
    ok(!('is_regulated_area' in bb({ ...B0, reType: '토지', regulatedArea: 'yes' })), '토지는 묻지 않는 문항 — 낡은 답이 있어도 보내지 않는다');
    // 증여자 다른 주택 수: 숫자를 입력한 경우에만(0 포함). 비움은 0채로 바꾸지 않는다
    eq(bb({ ...B0, donorHouseCount: '0' }).donor_other_house_count, 0, '0 을 입력하면 0 으로 간다');
    eq(bb({ ...B0, donorHouseCount: 3 }).donor_other_house_count, 3, '숫자 3');
    for (const v of [undefined, null, '', '  ', 'abc', '-1']) ok(!('donor_other_house_count' in bb({ ...B0, donorHouseCount: v })), '증여자 다른 주택 수 ' + JSON.stringify(v) + ' → 키 없음(0채로 바꿔 보내지 않는다)');
    ok(!('donor_other_house_count' in bb({ ...B0, reType: '상가', donorHouseCount: '2' })), '상가는 묻지 않는 문항 — 낡은 답이 있어도 보내지 않는다');
    // 관계: 답한 값 그대로, 없으면 «직계존속» 으로 채우지 않는다
    eq(bb({ ...B0, relationship: '배우자' }).relationship, '배우자', '관계 그대로');
    ok(!('relationship' in bb({ ...B0, relationship: undefined })), '관계 미응답 → 키 없음(직계존속 기본값 대체 삭제)');
    // 문항 구조
    ok(/'unknown', '모름'/.test(code.slice(code.indexOf("id: 'regulatedArea'"), code.indexOf("id: 'context'"))), '조정대상지역 문항에 「모름」 선택지가 따로 있다');
    ok(!/\['no', '아니오\/모름'/.test(code), '「아니오/모름」 합친 선택지가 소스에 없다');

    // 객관적 채무(§47③): 답한 경우에만 보낸다 — 미응답을 «아니오(false)» 로 바꿔 보내지 않는다 (261011 Codex R1)
    eq(bb({ ...B0, debtObjective: 'objective' }).is_objective_debt, true, '네 → true');
    eq(bb({ ...B0, debtObjective: 'subjective' }).is_objective_debt, false, '아니오 → false');
    for (const v of [undefined, '', 'unknown']) ok(!('is_objective_debt' in bb({ ...B0, debtObjective: v })), '객관적 채무 ' + JSON.stringify(v) + ' → 키 없음');
    {
      const g = F.giftFallbackGaps({ isResident: 'yes', ...B0, debtObjective: 'unknown' }, { precise: true });
      ok(g.length === 1 && /객관적으로 확인되는지 모르면 세무사 확인/.test(g[0]), '객관적 채무 모름 → 엔진 호출 전 차단');
      ok(/'unknown', '모름'/.test(code.slice(code.indexOf("id: 'debtObjective'"), code.indexOf("id: 'donorHouseCount'"))), '객관적 채무 문항에 「모름」 선택지');
    }
    // 세대생략: 직계존속일 때만 보낸다 — 관계를 바꾼 뒤 숨겨진 낡은 답이 실리지 않는다
    for (const rel of ['배우자', '직계비속', '기타친족', '기타']) {
      const r = bb({ ...B0, relationship: rel, genSkip: 'yes', childDeceased: 'yes' });
      ok(!('is_generation_skip' in r) && !('donor_child_deceased' in r), rel + ' + 낡은 세대생략 답 → 두 키 모두 없음');
    }
    eq([bb({ ...B0, genSkip: 'yes' }).is_generation_skip, bb({ ...B0, genSkip: 'yes', childDeceased: 'yes' }).donor_child_deceased], [true, true], '직계존속 + 세대생략 → 그대로');
    eq([bb({ ...B0, genSkip: 'no', childDeceased: 'yes' }).donor_child_deceased], [false], '세대생략 아님 + 낡은 사망 답 → false');
    // 취득 당시 조정대상지역·전입일: 증여자 1주택·주택·취득일 ≥ 2017-08-03 일 때만 묻고, 답한 값만 보낸다
    {
      const Z = { ...B0, donorHouseCount: '0', acqDate: '2020-01-01', regulatedAtAcq: 'yes' };
      eq(F.giftAsksZoneAtAcq(Z), true, '표시 조건: 부담부 주택 + 다른 주택 0 + 2020 취득');
      for (const [over, label] of [[{ donorHouseCount: '1' }, '다른 주택 1채'], [{ donorHouseCount: '' }, '다른 주택 수 비움'], [{ donorHouseCount: undefined }, '다른 주택 수 미입력'],
        [{ acqDate: '2017-08-02' }, '기준일 전 취득'], [{ acqDate: '' }, '취득일 없음'], [{ reType: '토지' }, '토지'], [{ reType: '상가' }, '상가'],
        [{ isBurdened: 'no' }, '부담부 아님'], [{ assetType: 'cash' }, '현금']]) {
        ok(!F.giftAsksZoneAtAcq({ ...Z, ...over }), label + ' → 묻지 않는다');
        ok(!('regulated_at_acquisition' in bb({ ...Z, ...over })), label + ' + 낡은 답 → 보내지 않는다');
      }
      eq(F.giftAsksZoneAtAcq({ ...Z, acqDate: '2017-08-03' }), true, '경계일 2017-08-03 은 묻는다');
      eq(bb(Z).regulated_at_acquisition, true, '예 → true');
      eq(bb({ ...Z, regulatedAtAcq: 'no' }).regulated_at_acquisition, false, '아니오 → false');
      for (const v of ['unknown', undefined]) ok(!('regulated_at_acquisition' in bb({ ...Z, regulatedAtAcq: v })), '취득 당시 ' + JSON.stringify(v) + ' → 키 없음');
      const gz = (a) => F.giftFallbackGaps({ isResident: 'yes', ...a }, { precise: true });
      eq(gz(Z).length, 0, '답했으면 차단 없음');
      eq(gz({ ...Z, regulatedAtAcq: 'unknown' }).length, 0, '모름은 차단하지 않는다(엔진이 갈리는지 판정)');
      eq(gz({ ...Z, regulatedAtAcq: undefined }).length, 1, '묻는 경우인데 답이 없으면 차단 사유');
      eq(gz({ ...Z, donorHouseCount: '1', regulatedAtAcq: undefined }).length, 0, '묻지 않는 경우엔 답이 없어도 차단하지 않는다');
      // 전입일
      eq(bb({ ...Z, moveInDate: '2020-03-01' }).move_in_date, '2020-03-01', '전입일 입력 → 그대로');
      for (const v of [undefined, '', '2019-12-31', '2020-02-30', 'abc']) ok(!('move_in_date' in bb({ ...Z, moveInDate: v })), '전입일 ' + JSON.stringify(v) + ' → 키 없음');
      ok(!('move_in_date' in bb({ ...Z, reType: '토지', moveInDate: '2020-03-01' })), '토지는 전입일을 보내지 않는다');
      eq(gz({ ...Z, moveInDate: '2020-03-01' }).length, 0, '전입일이 취득일 이후면 차단 없음');
      eq(gz({ ...Z, moveInDate: '2019-12-31' }).length, 1, '전입일이 취득일보다 앞서면 차단 사유');
      eq(gz({ ...Z, moveInDate: '2020-02-30' }).length, 1, '없는 전입일은 차단 사유');
      eq(gz({ ...Z, moveInDate: '' }).length, 0, '전입일 비움 = 거주하지 않음(차단 없음)');
      const order = [...code.matchAll(/^    id: '(\w+)',$/gm)].map((m) => m[1]);
      ok(order.indexOf('donorHouseCount') < order.indexOf('regulatedAtAcq') && order.indexOf('regulatedAtAcq') < order.indexOf('moveInDate') && order.indexOf('acqDate') < order.indexOf('donorHouseCount'),
        '문항 순서: 취득일 → 증여자 다른 주택 수 → 취득 당시 지역 → 전입일');
    }

    // 답 저장: 앞 문항이 바뀌면 딸린 답을 지운다 (261011 Codex R2)
    {
      const S = { ...B0, donorHouseCount: '0', acqDate: '2020-01-01', regulatedAtAcq: 'no', moveInDate: '2020-03-01' };
      const ap = (id, v) => plain(F.giftApplyAnswer(S, id, v));
      for (const [id, v] of [['acqDate', '2021-01-01'], ['donorHouseCount', '1'], ['isBurdened', 'no'], ['assetType', 'cash']]) {
        const r = ap(id, v);
        ok(!('regulatedAtAcq' in r) && !('moveInDate' in r) && r[id] === v && r.debtAssumed === S.debtAssumed, id + ' 변경 → 취득 당시 지역·전입일 삭제, 나머지 보존');
      }
      // 바뀐 사실로는 낡은 답이 요청에 실리지 않는다 — 취득일을 2020 → 2021 로 바꾸면 다시 답해야 한다
      const r2 = ap('acqDate', '2021-01-01');
      ok(!('regulated_at_acquisition' in plain(F.mapAnswersToBurdenedGift(r2))), '취득일 변경 후 낡은 «아니오» 가 전송되지 않는다');
      ok(F.giftFallbackGaps({ isResident: 'yes', ...r2 }, { precise: true }).length === 1, '취득 당시 지역을 다시 답해야 한다(차단 사유 1건)');
      const same = plain(F.giftApplyAnswer(S, 'acqDate', '2020-01-01'));
      ok(same.regulatedAtAcq === 'no' && same.moveInDate === '2020-03-01', '같은 값을 다시 고르면 지우지 않는다');
      ok(ap('giftValue', '5').regulatedAtAcq === 'no' && ap('relationship', '배우자').moveInDate === '2020-03-01', '무관한 문항 변경은 건드리지 않는다');
      const d = plain(F.giftApplyAnswer(S, 'debtAssumed', '1'));
      ok(!('debtObjective' in d) && d.acqDate === '2020-01-01', '인수 채무액 변경 → 객관적 채무 답 삭제');
      ok(plain(F.giftApplyAnswer(S, 'debtAssumed', S.debtAssumed)).debtObjective === 'objective', '같은 채무액이면 유지');
      ok(S.regulatedAtAcq === 'no', '원본 답 객체를 바꾸지 않는다');
      const setAnswerBody = code.match(/const setAns = \(id, v\) => \{([\s\S]*?)\n  };/);
      ok(setAnswerBody && setAnswerBody[1].includes('setAnswers(a => giftApplyAnswer(a, id, v))'), '화면의 setAns 가 giftApplyAnswer 를 쓴다');
    }
    // 주소가 바뀌면 그 부동산에 딸린 답을 지운다 (261011 Codex R3)
    {
      const S = { ...B0, reAddress: '서울 A', donorHouseCount: '0', acqDate: '2020-01-01', regulatedAtAcq: 'no', moveInDate: '2020-03-01', regulatedArea: 'yes' };
      const r = plain(F.giftApplyAnswer(S, 'reAddress', '서울 B'));
      const PROP_KEYS = ['regulatedAtAcq', 'moveInDate', 'regulatedArea', 'acqDate', 'acqPrice', 'donorHouseCount', 'giftValue', 'debtAssumed', 'debtObjective'];
      for (const k of PROP_KEYS) ok(!(k in r), '주소 변경 → ' + k + ' 삭제(그 부동산의 사실)');
      ok(r.reAddress === '서울 B' && r.relationship === S.relationship && r.assetType === S.assetType && r.isBurdened === 'yes', '주소 변경 → 부동산에 딸리지 않은 답(관계·자산 종류·부담부 여부)은 보존');
      // 동·호·유형 변경도 같은 삭제 — 부동산을 가리키는 모든 답
      for (const [id, v] of [['reDong', '101'], ['reHo', '1203'], ['reType', '개별주택']]) {
        const x = plain(F.giftApplyAnswer(S, id, v));
        ok(x[id] === v && PROP_KEYS.every((k) => !(k in x)) && x.relationship === S.relationship, id + ' 변경 → 부동산에 딸린 답 삭제');
        const y = plain(F.giftApplyAnswer({ ...S, [id]: v }, id, v));
        ok(PROP_KEYS.every((k) => k in y || S[k] === undefined), id + ' 같은 값을 다시 고르면 유지');
      }
      ok(plain(F.giftApplyAnswer(S, 'reYear', '2024')).giftValue === S.giftValue, '공시가격 기준 연도 변경은 지우지 않는다');
      const same = plain(F.giftApplyAnswer(S, 'reAddress', '서울 A'));
      ok(same.acqDate === '2020-01-01' && same.acqPrice === S.acqPrice && same.donorHouseCount === '0' && same.regulatedArea === 'yes', '같은 주소를 다시 고르면 지우지 않는다');
      ok(F.giftFallbackGaps({ isResident: 'yes', ...r }, { precise: true }).length === 2, '주소 변경 뒤에는 취득일·취득가액을 다시 답해야 한다(차단 사유 2건)');
      ok(!('regulated_at_acquisition' in plain(F.mapAnswersToBurdenedGift(r))) && !('donor_other_house_count' in plain(F.mapAnswersToBurdenedGift(r))), '낡은 답이 요청에 실리지 않는다');
    }
    // 증여자 «세대» 기준 문항
    {
      const dq = code.slice(code.indexOf("id: 'donorHouseCount'"), code.indexOf("id: 'regulatedAtAcq'"));
      ok(/「세대」가 이 부동산 외에 보유한 주택/.test(dq) && /같은 세대의 배우자 등이 가진 주택까지/.test(dq), '증여자 다른 주택 수 문항은 «세대» 기준으로 묻는다');
      ok(!/증여하는 분이 이 집 외에 보유한/.test(dq), '개인 기준 문구 삭제');
    }
    // 전입일: 오늘 이후는 보내지 않고 차단 사유
    {
      const Z = { ...B0, donorHouseCount: '0', acqDate: '2020-01-01', regulatedAtAcq: 'no' };
      const today = F.giftTodayISO();
      ok(/^\d{4}-\d{2}-\d{2}$/.test(today), 'giftTodayISO 형식');
      const gz = (a) => F.giftFallbackGaps({ isResident: 'yes', ...a }, { precise: true });
      eq(plain(F.mapAnswersToBurdenedGift({ ...Z, moveInDate: today })).move_in_date, today, '오늘 전입 → 보낸다');
      for (const f of ['2999-01-01']) {
        ok(!('move_in_date' in plain(F.mapAnswersToBurdenedGift({ ...Z, moveInDate: f }))), '미래 전입일 ' + f + ' → 보내지 않는다');
        const g = gz({ ...Z, moveInDate: f });
        ok(g.length === 1 && /취득일부터 오늘 사이/.test(g[0]), '미래 전입일 → 차단 사유');
      }
      eq(gz({ ...Z, moveInDate: today }).length, 0, '오늘 전입은 차단하지 않는다');
    }

    // 증여자 취득일·취득가액: 답한 경우에만 보내고, 모름(빈칸·0·없는 날짜)은 엔진을 부르기 전에 막는다 (261011)
    eq(bb({ ...B0, acqDate: '2020-02-29' }).acquisition_date, '2020-02-29', '취득일 그대로');
    for (const v of [undefined, '', '2016-09', '2019-02-30', 'abc']) ok(!('acquisition_date' in bb({ ...B0, acqDate: v })), '취득일 ' + JSON.stringify(v) + ' → 키 없음');
    for (const v of [undefined, '', '0', '-5', 'x']) ok(!('acquisition_price' in bb({ ...B0, acqPrice: v })), '취득가액 ' + JSON.stringify(v) + ' → 키 없음(0 을 보내지 않는다)');
    {
      const gaps = (a) => F.giftFallbackGaps({ isResident: 'yes', ...a }, { precise: true });
      eq(gaps(B0).length, 0, '취득일·취득가액을 모두 답하면 차단 사유 없음');
      for (const v of [undefined, '', '2019-02-30', '2016-09']) {
        const g = gaps({ ...B0, acqDate: v });
        ok(g.length === 1 && /취득일을 모르면 세무사 확인/.test(g[0]) && /장기보유특별공제/.test(g[0]), '취득일 ' + JSON.stringify(v) + ' → 차단(보유기간이 세율·장특·비과세를 가른다)');
      }
      for (const v of [undefined, '', '0', 'x']) {
        const g = gaps({ ...B0, acqPrice: v });
        ok(g.length === 1 && /환산취득가액 등 확인이 필요/.test(g[0]), '취득가액 ' + JSON.stringify(v) + ' → 차단(환산취득가액 확인 필요)');
      }
      eq(gaps({ ...B0, acqDate: '', acqPrice: '' }).length, 2, '둘 다 모르면 사유 2개');
      // 부담부증여가 아니면 묻지 않는다 — 일반 증여·현금은 영향 없음
      eq(gaps({ ...B0, isBurdened: 'no', acqDate: '', acqPrice: '' }).length, 0, '부담부 아님 → 차단 없음');
      eq(gaps({ ...B0, assetType: 'cash', acqDate: '', acqPrice: '' }).length, 0, '현금 증여 → 차단 없음');
    }
    const aq = code.slice(code.indexOf("id: 'acqDate'"), code.indexOf("id: 'debtObjective'"));
    ok(/date: true/.test(aq) && /showIf: \(a\) => a\.isBurdened === 'yes'/.test(aq), '취득일 문항: 날짜 형식, 부담부증여일 때만');
    ok(!/optional: true/.test(aq) && /blockOnBlank: true/.test(aq), '취득일·취득가액 문항은 선택이 아니다(비우면 통과하되 결과 단계에서 차단)');
    ok(code.indexOf("id: 'acqDate'") < code.indexOf("id: 'acqPrice'"), '문항 순서: 취득일 → 취득가액');

    // 상태 분류
    const G = { 상태: 'ok', 총세부담: 100, 증여세: 50, 양도세: 30, 취득세: 20, 채무비율: 0.3, 경고사항: [] };
    const st = (c) => F.giftBurdenedStatus(plain(c));
    eq(st(G), 'ok', '상태 ok + 필수 키 유효 → ok');
    eq(st({ ...G, 총세부담: 0, 증여세: 0, 양도세: 0, 취득세: 0 }), 'down', '전부 0원은 계산 실패 신호(부동산 부담부증여는 취득세가 항상 양수) → down');
    eq(st({ ...G, 총세부담: 101 }), 'down', '총세부담이 세목 합계와 다르면 down');
    eq(st({ ...G, 총세부담: -50, 증여세: -50, 양도세: 0, 취득세: 0 }), 'down', '음수 → down');
    eq(st({ ...G, 총세부담: 20, 증여세: 0, 양도세: 0, 취득세: 20 }), 'ok', '증여세·양도세가 0 이어도 취득세가 있으면 ok');
    { const { 상태, ...x } = G; eq(st(x), 'refused', '상태 키 없음 → 거부(금액이 있어도)'); }
    eq(st({}), 'refused', '빈 객체 → 거부');
    eq(st({ ...G, 상태: 'needs_input', 오류: '증여자 취득일 필요' }), 'needs_input', 'needs_input');
    eq(st({ ...G, 상태: 'unsupported' }), 'unsupported', 'unsupported');
    eq(st({ ...G, 상태: 'error' }), 'down', '상태 error → down(금액이 있어도 재시도)');
    for (const s of ['OK', '', null, true, 'x']) eq(st({ ...G, 상태: s }), 'refused', '알 수 없는 상태 ' + JSON.stringify(s) + ' → 거부');
    eq(st({ ...G, 오류: '실패' }), 'refused', 'ok 인데 오류 필드 → 거부');
    eq(st({ ...G, 취득세: NaN }), 'down', '필수 키 무효 → down');
    eq(st({ ...G, 총세부담: undefined }), 'down', '필수 키 누락 → down');
    for (const bad of [null, undefined, [], 'x']) eq(F.giftBurdenedStatus(bad), 'down', '객체가 아닌 calc → down');

    // 거부 응답은 차단 화면의 사유(엔진 안내 문구)가 된다 — 금액 필드 없는 calc
    const blocked = { mode: 'burdened', giftValue: 1, totalTax: 0, precise: false, engineState: 'refused', engineMessage: '증여자 취득일이 필요합니다' };
    const gaps = F.giftFallbackGaps({ isResident: 'yes' }, blocked);
    ok(gaps.length === 1 && /엔진 안내: 증여자 취득일이 필요합니다/.test(gaps[0]), '부담부 needs_input → 차단 사유에 엔진 안내 문구');
    const noMsg = F.giftFallbackGaps({ isResident: 'yes' }, { ...blocked, engineMessage: '' });
    ok(noMsg.length === 1 && /세무사 확인이 필요합니다/.test(noMsg[0]), '안내 문구가 없으면 종전 문구');
    // 화면 배선
    ok(/const bst = giftBurdenedStatus\(c\);/.test(code) && /bst === 'needs_input' \|\| bst === 'unsupported' \|\| bst === 'refused'/.test(code), '부담부 경로가 응답 상태를 읽는다');
    ok(/else if \(bst === 'down'\)/.test(code), '상태 error·불완전한 응답은 다시 시도 안내');
  }

  // ───────────────────────── 소스에 폴백이 없다 ─────────────────────────
  console.log('════ 소스에 자체 계산식(폴백)이 없다 ════');
  for (const name of ['calcGiftBaseTax', 'GIFT_BRACKETS', 'giftDeduction', 'priorGiftDeductionUsed']) {
    ok(!code.includes(name), '소스에 ' + name + ' 가 남아 있지 않다');
  }
  ok(!/간이 추정|정밀 엔진 연결이 지연되어/.test(code), '「간이 추정」 배너·문구가 소스에 없다');
  ok(!/0\.03|\* 0\.1|Math\.round\(baseTax/.test(code), '화면이 세율·신고세액공제율을 곱하는 식이 없다');
  ok(!/is_minor\s*:/.test(code.slice(code.indexOf('function mapAnswersToGift('), code.indexOf('function mapAnswersToBurdenedGift('))), 'mapAnswersToGift 는 is_minor 를 만들지 않는다');
  ok(!/\|\|\s*30\b/.test(code.slice(code.indexOf('function mapAnswersToGift('), code.indexOf('function mapAnswersToBurdenedGift('))), 'mapAnswersToGift 에 나이 30 기본값이 없다');

  console.log(`\nOK gift request: ${checks} checks`);
})().catch((e) => { console.error(e); process.exit(1); });
