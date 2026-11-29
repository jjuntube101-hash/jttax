/* 폴백 «차단» 회귀 — 엔진이 죽었을 때 틀린 숫자를 내놓지 않는지 지킨다.

   배경(260806): 각 계산기의 간이 폴백은 엔진보다 단순해 특정 사실관계에서 세액이 크게
   어긋난다(상속 1.8억 과소 · 취득 4,670만 과대 · 양도 5.8억 과소 등). 프론트에 다시
   구현하면 «엔진을 한 벌 더 만드는 것»이라 새 오류를 낳으므로, 감당 못 하는 입력이면
   숫자를 내지 않는다.

   ⚠️ 이 파일이 지키는 것은 세 층이다 — 셋 중 하나만 빠져도 «막은 척»이 된다.
     ① 판정 규칙   : 어떤 입력을 막는가 (그리고 «막지 않는가» — 과잉 차단도 결함이다)
     ② 게이트 순서 : 차단이 외부 전송(AI 프롬프트)보다 «먼저» 오는가
     ③ 화면 내용   : 차단 시 반환되는 서브트리에 금액을 만드는 표현이 없는가

   ①만 검사하던 시절에 계산표가 샜고, ①+③만 검사하던 시절에 AI 프롬프트가 샜다. */
const fs = require('fs'), path = require('path');
const SRC = (f) => path.join(__dirname, 'src', f);

/* 공용 판정기 추출 (Report.jsx) — 마커가 사라지면 조용히 통과하지 않고 죽는다 */
const rs = fs.readFileSync(SRC('Report.jsx'), 'utf8');
const a = rs.indexOf('window.jtFallbackGaps = function');
if (a < 0) throw new Error('Report.jsx 의 jtFallbackGaps 를 찾지 못했습니다.');
const end = rs.indexOf('\n};', a);
if (end < 0) throw new Error('jtFallbackGaps 끝을 찾지 못했습니다.');
global.window = {};
eval(rs.slice(a, end + 3));
const GAPS = window.jtFallbackGaps;
/* 표시용 문구 변환기(261011) — 각 계산기의 FallbackGaps 가 호출한다 */
const dm = rs.match(/window\.jtEngineMessageForDisplay = function[\s\S]*?\n};/);
if (!dm) throw new Error('Report.jsx 의 jtEngineMessageForDisplay 를 찾지 못했습니다.');
eval(dm[0]);

let fails = 0;
function eq(label, got, want) {
  const ok = String(got) === String(want); if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}\n      got=${JSON.stringify(got)}  want=${JSON.stringify(want)}`);
}

console.log('════ 판정기 자체 ════');
eq('조건이 참인 것만 모은다', GAPS([{ when: true, why: 'A' }, { when: false, why: 'B' }]).join(','), 'A');
eq('전부 거짓이면 빈 배열 → 차단 안 함', GAPS([{ when: false, why: 'A' }]).length, 0);
eq('빈 입력 방어', GAPS().length + GAPS([]).length + GAPS([null]).length, 0);

/* ── ① 판정 규칙: 각 계산기의 «실제 판정 함수»를 소스에서 통째로 꺼내 실행한다 ─────
   조각(배열 리터럴)만 뽑아 재조립하던 종전 방식은, 함수 안의 전제(비거주자·면적 환산)를
   테스트가 흉내 내야 해서 «테스트가 본 규칙»과 «앱이 쓰는 규칙»이 갈라질 수 있었다.
   이제 함수 전체를 eval 해서 앱과 완전히 같은 것을 돌린다. */
function loadGapFn(file, fnName) {
  const s = fs.readFileSync(SRC(file), 'utf8');
  const head = `function ${fnName}(answers, calc) {`;
  const i = s.indexOf(head);
  if (i < 0) throw new Error(`${file} 에서 ${fnName} 을 찾지 못했습니다 — 차단 배선이 사라졌는지 확인하세요.`);
  let d = 1, j = i + head.length;
  while (j < s.length && d > 0) {
    const ch = s[j];
    if (ch === '{') d++; else if (ch === '}') d--;
    j++;
  }
  // eslint-disable-next-line no-eval
  return eval(`(${s.slice(i, j)})`);
}

const inhPriorGiftDropped = eval('('+fs.readFileSync(SRC('ReportInheritance.jsx'),'utf8').match(/function inhPriorGiftDropped\(a\) {[\s\S]*?\n}/)[0]+')');
const inhFallbackGaps = loadGapFn('ReportInheritance.jsx', 'inhFallbackGaps');
const giftSource = fs.readFileSync(SRC('ReportGift.jsx'),'utf8');
const giftAmount = eval('('+giftSource.match(/function giftAmount[^\n]+/)[0]+')');
const giftPriorDedGiven = eval('('+giftSource.match(/function giftPriorDedGiven\(a\) {[\s\S]*?\n}/)[0]+')');
const mapAnswersToGift = eval('('+giftSource.match(/function mapAnswersToGift\(a\) {[\s\S]*?\n}/)[0]+')');
const giftFallbackGaps = loadGapFn('ReportGift.jsx', 'giftFallbackGaps');
const acqFallbackGaps = loadGapFn('ReportAcquisition.jsx', 'acqFallbackGaps');
const propFallbackGaps = loadGapFn('ReportProperty.jsx', 'propFallbackGaps');
const cgtFallbackGaps = loadGapFn('ReportCGT.jsx', 'cgtFallbackGaps');
/* 종소세·법인전환은 «간이 폴백»이 없어 ②층이 필요 없다.
   시그니처는 (answers, calc) 로 통일했다 — 다르면 테스트 규약에서 빠져 구멍이 된다
   (260806 Codex R18 P1: 법인전환이 1인자라 두 테스트 목록에서 누락돼 있었다). */
const incSmallFinancialTotal = eval('('+fs.readFileSync(SRC('ReportIncome.jsx'),'utf8').match(/function incSmallFinancialTotal\(answers\) \{[\s\S]*?\n\}/)[0]+')');
const incFallbackGaps = loadGapFn('ReportIncome.jsx', 'incFallbackGaps');
const corpFallbackGaps = loadGapFn('ReportCorporate.jsx', 'corpFallbackGaps');
const compFallbackGaps = loadGapFn('ReportComprehensive.jsx', 'compFallbackGaps');

const DOWN = { precise: false };            // 엔진 장애
const OK = { precise: true };               // 엔진 정상
const REFUSED = { precise: false, engineState: 'refused' };   // 엔진이 계산을 거부 (취득세 — 261004)
/* ★ 상속세도 261010 에 자체 계산식(폴백)을 삭제했다 — 증여세와 같다. 입력별 시험은 «엔진 값이 있을 때(OK)에도 남는 ①층»뿐이다. */
const INH = (x) => inhFallbackGaps(x, OK);
/* ★ 증여세도 261004 에 자체 계산식(폴백)을 삭제했다 — 양도세·취득세와 같다. 입력별 시험은 «엔진 값이 있을 때(OK)에도 남는 ①층»뿐이다. */
const GIFT = (x) => giftFallbackGaps(x, OK);
/* ★ 취득세는 261004 에 자체 계산식(폴백)을 삭제했다 — «엔진 값이 없으면(DOWN·REFUSED) 입력과 무관하게 항상 막고»,
   입력별 판정은 «엔진 값이 있을 때(OK)에도 남는 ①층(입력 불확정)»뿐이다. 그래서 입력별 시험은 OK 로 부른다. */
const ACQ = (x) => acqFallbackGaps(x, OK);
/* ★ 재산세도 261010 에 자체 계산식(폴백)을 삭제했다 — 상속세와 같다. 입력별 시험은 «엔진 값이 있을 때(OK)에도 남는 ①층»뿐이다. */
const PROP = (x) => propFallbackGaps(x, OK);
const PROP_HOUSE = { propertyKind: '주택', priorYearStandardValue: 'input', priorYearStandardValueAmount: '400000000' };
/* ★ 양도세도 261004 에 자체 계산식(폴백)을 삭제했다 — 취득세와 같다. 입력별 시험은 «엔진 값이 있을 때(OK)에도 남는 ①층»뿐이라 OK 로 부른다. */
const CGT = (x) => cgtFallbackGaps(x, OK);
/* ⚠️ 거주자 여부는 «yes 로 확인된» 경우만 통과한다(260806 하드닝) — 미입력도 막는다.
   빠른 계산에서 이 문항이 안 나와 undefined 로 새던 P0 를 닫은 결과다.
   그래서 상속·증여의 «통과» 케이스에는 isResident:'yes' 를 반드시 넣는다. */
const RES = { isResident: 'yes' };

console.log('\n════ 상속세 ════');
/* 평범한 입력 — 거주자 확인 + 배우자 있음(법정상속분대로) + 자녀 2명 */
const INH_BASE = { ...RES, hasSpouse: 'yes', numChildren: '2', spouseActual: 'legal' ,priorGiftDate:'2021-10-10',priorGiftDeduction:'50000000',priorGiftAssessed:'5000000'};
/* ① 입력 불확정 층 — 엔진 값이 있어도(OK) 막는다 */
eq('비거주자 → 차단', INH({ ...INH_BASE, isResident: 'no' }).length > 0, true);
eq('거주자 미확인(미입력) → 차단', INH({ ...INH_BASE, isResident: undefined }).length > 0, true);
eq('배우자 실제 상속 «모름» → 차단 (배우자공제가 5억~30억으로 갈린다)', INH({ ...INH_BASE, spouseActual: 'unsure' }).length > 0, true);
eq('배우자 있음인데 상속 방식 미응답 → 차단', INH({ ...INH_BASE, spouseActual: undefined }).length > 0, true);
eq('배우자 직접 입력인데 금액 없음 → 차단', INH({ ...INH_BASE, spouseActual: 'amount' }).length > 0, true);
eq('배우자 직접 입력 + 전체 재산 이내 금액 → 통과', INH({ ...INH_BASE, estateValue: '2000000000', spouseActual: 'amount', spouseInheritanceAmount: '1000000000' }).length, 0);
eq('배우자 상속 «받지 않음» → 통과', INH({ ...INH_BASE, spouseActual: 'none' }).length, 0);
eq('배우자 없음 → 낡은 «모름» 답이 남아도 통과', INH({ ...INH_BASE, hasSpouse: 'no', spouseActual: 'unsure' }).length, 0);
eq('자녀 7명↑인데 정확인원 없음 → 차단', INH({ ...INH_BASE, numChildren: 'many' }).length > 0, true);
eq('자녀 7명↑ + 정확인원 입력 → 통과', INH({ ...INH_BASE, numChildren: 'many', numChildrenExact: '9' }).length, 0);
eq('사전증여 «그 외 친족» + 상속인 여부 미응답 → 차단', INH({ ...INH_BASE, priorGiftHas: 'yes', priorGiftOneRecipient: 'one', priorGiftRelation: '기타' }).length > 0, true);
eq('사전증여 받은 사람이 «여러 명» → 차단', INH({ ...INH_BASE, priorGiftHas: 'yes', priorGiftOneRecipient: 'many' }).length > 0, true);
eq('사전증여 «한 명/여러 명» 미응답 → 차단', INH({ ...INH_BASE, priorGiftHas: 'yes' }).length > 0, true);
eq('자녀 7명↑ + 인원 7 미만 → 차단', INH({ ...INH_BASE, numChildren: 'many', numChildrenExact: '3' }).length > 0, true);
eq('사전증여 «그 외 친족» + 상속인 → 통과', INH({ ...INH_BASE, priorGiftHas: 'yes', priorGiftOneRecipient: 'one', priorGiftValue: '100000000', priorGiftRelation: '기타', priorGiftHeir: 'yes' }).length, 0);
eq('평범한 입력 → 통과(숫자 표시)', INH(INH_BASE).length, 0);
/* 종전 ②층(간이 폴백 한계: 배우자 비수령·사전증여·금융재산·동거주택)은 삭제됐다 — 엔진 값이 있으면 이 입력들은 막지 않는다.
   (다시 이 목록이 생기면 «폴백이 되살아난» 것이므로 여기서 울린다.) */
eq('순금융재산 + 엔진 값 있음 → 통과', INH({ ...INH_BASE, netFinancialAssets: '500000000' }).length, 0);
eq('동거주택 + 엔진 값 있음 → 통과', INH({ ...INH_BASE, hasCohabitationHouse: 'yes' }).length, 0);
eq('사전증여(직계비속) + 엔진 값 있음 → 통과', INH({ ...INH_BASE, priorGiftHas: 'yes', priorGiftOneRecipient: 'one', priorGiftValue: '100000000',priorGiftDate:'2021-10-10',priorGiftDeduction:'50000000',priorGiftAssessed:'5000000', priorGiftRelation: '직계비속' }).length, 0);
eq('사전증여 «있음·한 명» + 관계 비움 → 차단', INH({ ...INH_BASE, priorGiftHas: 'yes', priorGiftOneRecipient: 'one', priorGiftValue: '100000000' }).length > 0, true);
eq('사전증여 «있음·한 명» + 금액 비움 → 차단', INH({ ...INH_BASE, priorGiftHas: 'yes', priorGiftOneRecipient: 'one', priorGiftRelation: '직계비속' }).length > 0, true);
eq('배우자 비수령 + 엔진 값 있음 → 통과', INH({ ...INH_BASE, spouseActual: 'none' }).length, 0);
/* ② 엔진 값이 없으면 입력과 무관하게 항상 사유 한 건 */
const INH_REFUSED = { precise: false, engineState: 'refused', engineMessage: '배우자 실제 상속액이 필요합니다' };
for (const ans of [INH_BASE, { ...INH_BASE, spouseActual: 'none' }, { ...INH_BASE, priorGiftHas: 'yes', priorGiftOneRecipient: 'one', priorGiftValue: '100000000',priorGiftDate:'2021-10-10',priorGiftDeduction:'50000000',priorGiftAssessed:'5000000', priorGiftRelation: '직계비속' }, { ...INH_BASE, netFinancialAssets: '500000000' }]) {
  eq('엔진 연결 실패(DOWN) → 어떤 입력이든 사유 1건: ' + JSON.stringify(ans), inhFallbackGaps(ans, DOWN).length, 1);
  eq('엔진 거부(REFUSED) → 어떤 입력이든 사유 1건: ' + JSON.stringify(ans), inhFallbackGaps(ans, INH_REFUSED).length, 1);
}
eq('DOWN 사유는 연결 실패 문구', inhFallbackGaps(INH_BASE, DOWN)[0].startsWith('계산 엔진에 연결하지 못했습니다'), true);
eq('engineState 미지정도 연결 실패 문구', inhFallbackGaps(INH_BASE, { precise: false })[0].startsWith('계산 엔진에 연결하지 못했습니다'), true);
eq('REFUSED 사유는 «입력이 더 필요합니다» + 엔진 오류 문구', inhFallbackGaps(INH_BASE, INH_REFUSED)[0], '입력이 더 필요합니다 — 배우자 실제 상속액이 필요합니다');
eq('비거주자 + 엔진 실패 → ①사유와 ②사유 둘', inhFallbackGaps({ ...INH_BASE, isResident: 'no' }, DOWN).length, 2);

console.log('\n════ 증여세 ════');
/* ① 입력 불확정 층 — 엔진 값이 있어도(OK) 막는다 */
eq('비거주자 → 차단', GIFT({ isResident: 'no' }).length > 0, true);
eq('거주자 미확인(미입력) → 차단', GIFT({ relationship: '직계존속' }).length > 0, true);
eq('평범한 입력 → 통과', GIFT({ ...RES, relationship: '직계존속' }).length, 0);
/* 종전 ②층(간이 폴백 한계: 세대생략·혼인출산공제·사전증여)은 삭제됐다 — 엔진 값이 있으면 이 입력들은 막지 않는다.
   (다시 이 목록이 생기면 «폴백이 되살아난» 것이므로 여기서 울린다.) */
eq('세대생략 + 엔진 값 있음 → 통과', GIFT({ ...RES, genSkip: 'yes' }).length, 0);
eq('혼인공제 + 엔진 값 있음 → 통과', GIFT({ ...RES, marriageDed: 'yes' }).length, 0);
eq('출산공제 + 엔진 값 있음 → 통과', GIFT({ ...RES, childbirthDed: 'yes' }).length, 0);
eq('사전증여 + 엔진 값 있음 → 통과', GIFT({ ...RES, priorGiftHas: 'yes', priorGiftValue: '100000000' }).length, 0);
/* ② 엔진 값이 없으면 입력과 무관하게 항상 사유 한 건 */
for (const ans of [{ ...RES, relationship: '직계존속' }, { ...RES, genSkip: 'yes' }, { ...RES, priorGiftHas: 'yes', priorGiftValue: '100000000' }, { ...RES, marriageDed: 'yes' }]) {
  eq('엔진 연결 실패(DOWN) → 어떤 입력이든 사유 1건: ' + JSON.stringify(ans), giftFallbackGaps(ans, DOWN).length, 1);
  eq('엔진 거부(REFUSED) → 어떤 입력이든 사유 1건: ' + JSON.stringify(ans), giftFallbackGaps(ans, REFUSED).length, 1);
}
eq('DOWN 사유는 연결 실패 문구', giftFallbackGaps(RES, DOWN)[0].startsWith('계산 엔진에 연결하지 못했습니다'), true);
eq('engineState 미지정도 연결 실패 문구', giftFallbackGaps(RES, { precise: false })[0].startsWith('계산 엔진에 연결하지 못했습니다'), true);
eq('REFUSED 사유는 확정 불가 문구', giftFallbackGaps(RES, REFUSED)[0].startsWith('입력하신 조건은 이 계산기가 금액을 확정할 수 없는 경우입니다'), true);
eq('비거주자 + 엔진 실패 → ①사유와 ②사유 둘', giftFallbackGaps({ isResident: 'no' }, DOWN).length, 2);

console.log('\n════ 취득세 ════');
const ACQ_BASE = { propertyType: '주택', acquisitionType: '매매', exclusiveArea: '84', reduction: 'none', housingCount: '1' };
/* ① 입력 불확정 층 — 엔진 값이 있어도(OK) 막는다 */
eq('면적 미입력(주택 매매) → 차단', ACQ({ ...ACQ_BASE, exclusiveArea: '' }).length > 0, true);
eq('85㎡ 이하·면적 입력·감면없음 → 통과', ACQ(ACQ_BASE).length, 0);
/* 260806 Codex 지적으로 넓힌 조건들 — 다시 좁아지면 여기서 잡힌다 */
eq('증여 주택 + 면적 미입력 → 차단 (종전엔 매매만 봐서 샜다)',
   ACQ({ propertyType: '주택', acquisitionType: '증여', isRegulatedArea: 'no' }).length > 0, true);
eq('조정지역 «모르겠어요» + 다주택 → 차단 (종전엔 no 와 한 칸이라 그냥 통과했다)',
   ACQ({ ...ACQ_BASE, housingCount: '2', isRegulatedArea: 'unsure', temporaryTwoHouse: 'no' }).length > 0, true);
eq('증여 주택 + 조정 «모름» → 차단 (시가표준 3억↑면 12% 중과라 3배 갈린다)',
   ACQ({ propertyType: '주택', acquisitionType: '증여', exclusiveArea: '84', isRegulatedArea: 'unsure' }).length > 0, true);
eq('일시적2주택 «예» + 2주택 → 통과 (엔진이 1주택으로 계산한다)',
   ACQ({ ...ACQ_BASE, housingCount: '2', isRegulatedArea: 'yes', temporaryTwoHouse: 'yes' }).length, 0);
/* 시행령 §28의5① 은 «종전 주택등 1개 보유» 세대만 — 3주택 이상엔 특례가 없다 (Codex P1) */
eq('3주택인데 일시적2주택 «예» → 차단 (특례 대상이 아닌데 주택수를 1로 줄이면 안 된다)',
   ACQ({ ...ACQ_BASE, housingCount: '3', isRegulatedArea: 'yes', temporaryTwoHouse: 'yes' }).length > 0, true);
/* ② 종전 «간이 폴백 한계» 층은 삭제됐다 — 엔진 값이 있으면(OK) 아래 입력은 더 이상 이 함수가 막지 않는다.
   (엔진이 직접 계산한다. 다시 이 목록이 생기면 «폴백이 되살아난» 것이므로 여기서 울린다.) */
console.log('\n════ 취득세 — 종전 ②층(간이 폴백 한계) 삭제 확인: 엔진 값이 있으면 막지 않는다 ════');
[['생애최초 감면', { ...ACQ_BASE, reduction: 'first' }],
 ['85㎡ 초과', { ...ACQ_BASE, exclusiveArea: '86' }],
 ['토지', { propertyType: '토지' }],
 ['주택 상속', { acquisitionType: '상속', propertyType: '주택', exclusiveArea: '84' }],
 ['다주택 + 일시적2주택 미응답 (조정 «예»)', { ...ACQ_BASE, housingCount: '2', isRegulatedArea: 'yes' }],
 ['공매', { acquisitionType: '공매', propertyType: '상가' }],
 ['재산분할', { acquisitionType: '재산분할', propertyType: '상가' }],
 ['농지', { acquisitionType: '매매', propertyType: '농지' }],
 ['오피스텔', { acquisitionType: '매매', propertyType: '오피스텔_주거용' }],
 ['법인 명의', { ...ACQ_BASE, acquirerType: 'corporate' }],
 ['출산양육 감면', { ...ACQ_BASE, reduction: 'childbirth' }],
].forEach(([name, ans]) => eq(`${name} · 엔진 값이 있으면 이 함수는 막지 않는다`, ACQ(ans).length, 0));

console.log('\n════ 취득세 — 엔진 값이 없으면 «모든 입력»이 막힌다 (자체 계산식 없음, 261004) ════');
[['평범한 1주택 매매', ACQ_BASE],
 ['증여 주택(비조정)', { propertyType: '주택', acquisitionType: '증여', exclusiveArea: '84', isRegulatedArea: 'no' }],
 ['상속 주택', { acquisitionType: '상속', propertyType: '주택', exclusiveArea: '84', inheritOneHouse: 'yes' }],
 ['신축 상가', { acquisitionType: '신축', propertyType: '상가' }],
 ['빈 입력', {}],
].forEach(([name, ans]) => {
  eq(`${name} · 엔진 연결 실패(precise:false) → 차단`, acqFallbackGaps(ans, DOWN).length > 0, true);
  eq(`${name} · engineState:down → 차단`, acqFallbackGaps(ans, { precise: false, engineState: 'down' }).length > 0, true);
  eq(`${name} · engineState:refused → 차단, 사유에 「세무사 확인」`, acqFallbackGaps(ans, REFUSED).some((g) => g.includes('세무사 확인')), true);
  eq(`${name} · 연결 실패 사유에 「연결하지 못했습니다」`, acqFallbackGaps(ans, DOWN).some((g) => g.includes('연결하지 못했습니다')), true);
});

console.log('\n════ 재산세 ════');
eq('종합합산 토지 → 엔진 값이 있으면 통과(엔진이 계산한다)', PROP({ propertyKind: '토지', landType: '종합합산' }).length, 0);
eq('별도합산 토지 → 엔진 값이 있으면 통과', PROP({ propertyKind: '토지', landType: '별도합산' }).length, 0);
eq('전년도 세액 입력(토지) → 엔진 값이 있으면 통과', PROP({ propertyKind: '토지', priorYearTax: '100000' }).length, 0);
eq('건축물 + 종류 → 엔진 값이 있으면 통과', PROP({ propertyKind: '건축물', buildingType: '일반' }).length, 0);
eq('건축물 종류 미응답 → 차단(①층)', PROP({ propertyKind: '건축물' }).length > 0, true);
eq('주택 + 작년 공시가격 입력 → 통과', PROP({ ...PROP_HOUSE, isOneHouse: 'yes' }).length, 0);
eq('주택 + 작년 공시가격 모름 → 차단(①층)', PROP({ propertyKind: '주택', priorYearStandardValue: 'unknown' }).length > 0, true);
eq('주택 + 작년 공시가격 미응답 → 차단(①층)', PROP({ propertyKind: '주택', isOneHouse: 'yes' }).length > 0, true);
eq('엔진 연결 실패(DOWN) → 어떤 입력이든 차단', [PROP_HOUSE, { propertyKind: '토지' }, { propertyKind: '건축물', buildingType: '일반' }].every((x) => propFallbackGaps(x, DOWN).length > 0), true);

console.log('\n════ 양도세 — ①입력 불확정 층 (엔진 값이 있어도 막는다) ════');
eq('취득당시 조정지역 «모름» → 차단 (1주택)', CGT({ assetType: 'house_1', acqAdjustedZone: 'unsure' }).length > 0, true);
/* 취득 당시 조정지역은 1주택 거주요건에만 쓰인다 — 2·3주택까지 막으면 과잉 차단 (Codex P2) */
eq('2주택 + 취득당시 «모름» → 통과 (세액에 영향이 없다)',
   CGT({ assetType: 'house_2', acqAdjustedZone: 'unsure' }).length, 0);
eq('평범한 1주택 → 통과',
   CGT({ assetType: 'house_1', acqAdjustedZone: 'no', acquiredDate: '2015-01-01', moveInDate: '2015-06-01' }).length, 0);
eq('상가(비주택) → 통과', CGT({ assetType: 'commercial' }).length, 0);

console.log('\n════ 양도세 — 종전 ②층(간이 폴백 한계) 삭제 확인: 엔진 값이 있으면 막지 않는다 ════');
/* 아래는 종전에 «간이 계산이 못 다뤄서» 막던 입력이다. 이제 엔진이 직접 계산하므로 이 함수는 막지 않는다.
   다시 이 목록이 막히기 시작하면 «폴백이 되살아난» 것이므로 여기서 울린다. */
[['승계취득 입주권', { assetType: 'occupancy_succ' }],
 ['원조합원 입주권', { assetType: 'occupancy_orig' }],
 ['조정 1주택 + 입주권 동시보유', { assetType: 'house_1', houseConcurrentRight: 'occupancy', adjustedZone: 'yes', acqAdjustedZone: 'no' }],
 ['비조정 1주택 + 분양권 동시보유', { assetType: 'house_1', houseConcurrentRight: 'presale', adjustedZone: 'no', acqAdjustedZone: 'no' }],
 ['전입일이 취득일보다 앞섬', { assetType: 'house_1', acqAdjustedZone: 'no', acquiredDate: '2020-01-01', moveInDate: '2010-01-01' }],
 ['분양권', { assetType: 'presale' }],
 ['토지(비사업용)', { assetType: 'commercial', nonHouseType: 'land', landUse: 'non_business' }],
 ['대체주택', { assetType: 'replacement' }],
].forEach(([name, ans]) => eq(`${name} · 엔진 값이 있으면 이 함수는 막지 않는다`, CGT(ans).length, 0));

console.log('\n════ 양도세 — 엔진 값이 없으면 «모든 입력»이 막힌다 (자체 계산식 없음, 261004) ════');
[['평범한 1주택', { assetType: 'house_1', acqAdjustedZone: 'no', acquiredDate: '2015-01-01', moveInDate: '2015-06-01' }],
 ['상가', { assetType: 'commercial' }],
 ['2주택', { assetType: 'house_2' }],
 ['빈 입력', {}],
].forEach(([name, ans]) => {
  eq(`${name} · 엔진 연결 실패(precise:false) → 차단`, cgtFallbackGaps(ans, DOWN).length > 0, true);
  eq(`${name} · engineState:down → 차단, 사유에 「연결하지 못했습니다」`, cgtFallbackGaps(ans, { precise: false, engineState: 'down' }).some((g) => g.includes('연결하지 못했습니다')), true);
  eq(`${name} · engineState:refused → 차단, 사유에 「세무사 확인」`, cgtFallbackGaps(ans, REFUSED).some((g) => g.includes('세무사 확인')), true);
});

/* ── «불확정 입력»은 엔진이 살아 있어도 막는다 ──────────────────────────────
   사용자가 「모른다」고 한 사실을 그대로 보내면 엔진은 필드가 없다는 이유로 조용히
   한쪽을 가정하고, 그 값에 「정밀 계산」 딱지가 붙는다 — 폴백보다 더 믿기 때문에 더 위험하다.
   아래 배수는 260806 에 실제 엔진을 호출해 얻은 값이다(추정 아님). */
console.log('\n════ «모른다»고 답한 입력은 엔진이 살아 있어도 막는다 ════');
eq('취득세 · 증여 + 조정 «모름» → precise 여도 차단 (실측 3,040만 ↔ 9,920만 = 3.26배)',
   acqFallbackGaps({ propertyType: '주택', acquisitionType: '증여', exclusiveArea: '84', isRegulatedArea: 'unsure' }, OK).length > 0, true);
eq('취득세 · 다주택 매매 + 조정 «모름» → precise 여도 차단',
   acqFallbackGaps({ ...ACQ_BASE, housingCount: '2', isRegulatedArea: 'unsure', temporaryTwoHouse: 'no' }, OK).length > 0, true);
eq('취득세 · 면적 미입력 → precise 여도 차단 (엔진은 농특세를 0 으로 둔다 — 실측 100㎡면 160만원)',
   acqFallbackGaps({ ...ACQ_BASE, exclusiveArea: '' }, OK).length > 0, true);
eq('취득세 · 3주택 + 일시적2주택 「예」 잔존 → precise 여도 차단 (실측 2,050만 ↔ 6,720만 = 3.3배)',
   acqFallbackGaps({ ...ACQ_BASE, housingCount: '3', isRegulatedArea: 'yes', temporaryTwoHouse: 'yes' }, OK).length > 0, true);
eq('양도세 · 취득당시 조정 «모름» → precise 여도 차단 (실측 2,484만 ↔ 2억 997만 = 8.45배)',
   cgtFallbackGaps({ assetType: 'house_1', acqAdjustedZone: 'unsure' }, OK).length > 0, true);
/* 엔진이 «받지도 않는» 사실 — 보내 봐야 무시된다. 260806 실측: /v1/calc/inheritance 에
   is_resident:false / resident:false / 필드없음 셋 다 127,416,380 으로 동일했다.
   증여세 payload(mapAnswersToGift)에는 거주자 필드 자체가 없다. */
eq('상속세 · 비거주자 → precise 여도 차단 (엔진이 is_resident 를 무시한다)',
   inhFallbackGaps({ isResident: 'no', hasSpouse: 'yes', numChildren: '2' }, OK).length > 0, true);
eq('증여세 · 비거주자 → precise 여도 차단 (payload 에 거주자 필드가 없다)',
   giftFallbackGaps({ isResident: 'no', relationship: '직계존속' }, OK).length > 0, true);
eq('상속세 · 거주자면 precise 에서 통과',
   inhFallbackGaps({ isResident: 'yes', hasSpouse: 'yes', numChildren: '2', spouseActual: 'legal' }, OK).length, 0);
eq('상속세 · 배우자 «모름» → precise 여도 차단 (배우자공제가 5억~30억으로 갈려 엔진도 확정하지 못한다)',
   inhFallbackGaps({ isResident: 'yes', hasSpouse: 'yes', numChildren: '2', spouseActual: 'unsure' }, OK).length > 0, true);
eq('증여세 · 거주자면 precise 에서 통과',
   giftFallbackGaps({ isResident: 'yes', relationship: '직계존속' }, OK).length, 0);
/* 반대 방향도 고정한다 — «답한» 입력까지 막으면 정상 이용자를 쫓아낸다 */
eq('취득세 · 조정을 «아니오»로 답하면 precise 에서 통과',
   acqFallbackGaps({ ...ACQ_BASE, housingCount: '2', isRegulatedArea: 'no', temporaryTwoHouse: 'no' }, OK).length, 0);
eq('양도세 · 취득당시 조정을 «아니오»로 답하면 precise 에서 통과',
   cgtFallbackGaps({ assetType: 'house_1', acqAdjustedZone: 'no' }, OK).length, 0);

console.log('\n════ 엔진 성공(precise)이면 «폴백 한계»로는 막지 않는다 — 정상 이용자를 막는 게 더 큰 사고다 ════');
/* ⚠️ 여기 입력에 «비거주자»를 넣으면 안 된다 — 그건 폴백 한계가 아니라 엔진 미지원이라
   precise 에서도 막는 게 «의도»다. 위 «모른다» 블록에서 따로 고정한다. */
[['상속세', inhFallbackGaps, { ...RES, hasSpouse: 'yes', numChildren: '2', spouseActual: 'none', priorGiftHas: 'yes', priorGiftOneRecipient: 'one', priorGiftValue: '100000000',priorGiftDate:'2021-10-10',priorGiftDeduction:'50000000',priorGiftAssessed:'5000000', priorGiftRelation: '직계비속' }],
 ['증여세', giftFallbackGaps, { ...RES, genSkip: 'yes', priorGiftHas: 'yes', priorGiftValue: '100000000' }],
 ['취득세', acqFallbackGaps, { propertyType: '토지', reduction: 'first' }],
 ['재산세', propFallbackGaps, { propertyKind: '건축물', buildingType: '일반' }],
 ['양도세', cgtFallbackGaps, { assetType: 'occupancy_succ' }]].forEach(([name, fn, ans]) => {
  eq(`${name} · 차단 입력 + 엔진 실패 → 막는다`, fn(ans, DOWN).length > 0, true);
  eq(`${name} · 같은 입력이라도 엔진 성공 → 안 막는다`, fn(ans, OK).length, 0);
});

console.log('\n════ 종합소득세 — 배당 Gross-up (엔진 실측 최대 1,160만원 차이) ════');
/* 260806 실측(POST /v1/calc/income): 사업 5억 + 배당 2억 →
     grossup 240,160,000 / 미적용 251,760,000. 배당 단독이면 차이 0(공제가 전액 상쇄)이지만
     다른 소득이 있으면 갈린다. 종전엔 문항 없이 «무조건 국내 배당»으로 보냈다. */
eq('국내 배당 → 통과', incFallbackGaps({ dividendIncome: '50000000', dividendType: 'domestic' }, OK).length, 0);
/* 처음엔 «외국은 grossup 만 빼면 정확하다»고 통과시켰다. 확인해 보니 반쪽이었다 —
   엔진이 외국납부세액공제(§57)를 받지 않아(실측: foreign_tax_paid/credit 어느 이름으로도
   결과 128,190,000 불변) 현지 원천세만큼 «많게» 나온다. */
eq('외국 배당 → 차단 (엔진이 외국납부세액공제 §57 을 지원하지 않는다)',
   incFallbackGaps({ dividendIncome: '50000000', dividendType: 'foreign' }, OK).length > 0, true);
eq('국내·외국 «혼합» → 차단 (금액을 못 나눈다)',
   incFallbackGaps({ dividendIncome: '50000000', dividendType: 'mixed' }, OK).length > 0, true);
eq('배당 유형 «모름» → 차단', incFallbackGaps({ dividendIncome: '50000000', dividendType: 'unsure' }, OK).length > 0, true);
eq('배당 유형 «미입력» → 차단 (문항이 빠져도 새지 않게)',
   incFallbackGaps({ dividendIncome: '50000000' }, OK).length > 0, true);
eq('배당 0이면 유형과 무관하게 통과', incFallbackGaps({ dividendIncome: '0' }, OK).length, 0);

/* ── 과잉 차단 방지: «평범한 이용자»는 8개 어디서도 막히지 않는다 ────────────
   차단을 넓힐 때마다 이 목록을 돌린다. 정상 이용자를 쫓아내는 건 틀린 숫자를 보여 주는
   것과 다른 종류의, 그러나 똑같이 실재하는 사고다. 「막았다」에 취해 여기를 안 보면
   계산기가 아무에게도 답을 안 주는 물건이 된다. */
console.log('\n════ 과잉 차단 방지 — 평범한 입력은 8개 어디서도 안 막힌다 ════');
[['상속 · 거주자·배우자(법정상속분)·자녀2', inhFallbackGaps, { isResident: 'yes', hasSpouse: 'yes', numChildren: '2', spouseActual: 'legal' }],
 ['증여 · 거주자·직계존속', giftFallbackGaps, { isResident: 'yes', relationship: '직계존속' }],
 ['취득 · 1주택 매매 84㎡', acqFallbackGaps, { propertyType: '주택', acquisitionType: '매매', exclusiveArea: '84', housingCount: '1', reduction: 'none' }],
 ['취득 · 2주택 비조정·일시적 아님', acqFallbackGaps, { propertyType: '주택', acquisitionType: '매매', exclusiveArea: '84', housingCount: '2', isRegulatedArea: 'no', temporaryTwoHouse: 'no', reduction: 'none' }],
 ['재산 · 일반 주택', propFallbackGaps, { ...PROP_HOUSE, isOneHouse: 'yes' }],
 ['양도 · 1주택 비조정', cgtFallbackGaps, { assetType: 'house_1', acqAdjustedZone: 'no', acquiredDate: '2015-01-01', moveInDate: '2015-06-01' }],
 ['양도 · 상가', cgtFallbackGaps, { assetType: 'commercial' }],
 ['소득 · 배당 없음', incFallbackGaps, { dividendIncome: '0' }],
 ['소득 · 국내 배당', incFallbackGaps, { dividendIncome: '50000000', dividendType: 'domestic' }],
 ['법인 · 급여 ≤ 이익', corpFallbackGaps, { businessIncome: '100000000', ownerSalary: '50000000' }],
 ['종부 · 단독명의', compFallbackGaps, { housingCount: 'one', ownership: 'single' }],
 ['종부 · 공동명의 지분 50%', compFallbackGaps, { housingCount: 'one', ownership: 'joint', ownShare: '50' }],
].forEach(([name, fn, ans]) => {
  eq(`${name} · 엔진 정상이면 통과`, fn(ans, OK).length ? fn(ans, OK)[0].slice(0, 40) : 0, 0);
  /* ⚠️ 「통과」로 못 박는 것이 «차단을 약화»시키지 않는지 같이 본다 —
     엔진이 죽어도 폴백이 감당하는 조합이어야 안심하고 통과시킬 수 있다.
     ②층에 걸리는 입력을 여기 넣으면 그건 「엔진 없으면 막아야 할 것」을 통과 목록에
     올린 셈이라, 나중에 조건이 흔들릴 때 이 줄이 먼저 울린다.
     ★ 취득세·양도세·증여세는 261004 에, 종부세는 261011 에 폴백을 삭제해 «엔진이 죽으면 항상 막는다» — 그래서 취득세 줄은
        아래에서 «엔진 죽음 → 막힘»으로 따로 확인한다(여기서는 DOWN 통과를 요구하지 않는다). */
  if (fn === acqFallbackGaps || fn === cgtFallbackGaps || fn === giftFallbackGaps || fn === inhFallbackGaps || fn === propFallbackGaps || fn === compFallbackGaps) eq(`${name} · 엔진이 죽으면 막힌다 (폴백 없음)`, fn(ans, DOWN).length, 1);
  else eq(`${name} · 엔진이 죽어도 폴백이 감당한다`, fn(ans, DOWN).length, 0);
});

/* ── 엔진 전 게이트가 «①불확정 층만» 거르는가 ────────────────────────────────
   runAnalysis 맨 앞에서 `fn(answers, { precise: true })` 로 부른다. precise 를 참으로
   주면 ②폴백 한계는 빠지고 ①층만 남는다 — 그래서 엔진을 부르기 전에 쓸 수 있다.
   이 성질이 깨지면(②층이 precise 를 안 보게 되면) 엔진이 멀쩡한데도 막아 버린다.
   반대로 ①층이 precise 를 보게 되면 불확정 값이 엔진으로 다시 새어 나간다. */
console.log('\n════ 엔진 전 게이트: precise=true 면 ①불확정 층만 남는가 ════');
[['상속 · 비거주자', inhFallbackGaps, { isResident: 'no' }, 1],
 ['상속 · 배우자 모름', inhFallbackGaps, { isResident: 'yes', hasSpouse: 'yes', spouseActual: 'unsure' }, 1],
 ['상속 · 사전증여(엔진이 계산 — ①층 아님)', inhFallbackGaps, { isResident: 'yes', priorGiftHas: 'yes', priorGiftOneRecipient: 'one', priorGiftValue: '100000000',priorGiftDate:'2021-10-10',priorGiftDeduction:'50000000',priorGiftAssessed:'5000000', priorGiftRelation: '직계비속' }, 0],
 ['증여 · 비거주자', giftFallbackGaps, { isResident: 'no' }, 1],
 ['증여 · 세대생략(엔진이 계산 — ①층 아님)', giftFallbackGaps, { isResident: 'yes', genSkip: 'yes' }, 0],
 ['취득 · 조정 모름', acqFallbackGaps, { propertyType: '주택', acquisitionType: '증여', exclusiveArea: '84', isRegulatedArea: 'unsure' }, 1],
 ['취득 · 토지(①층 아님 — 엔진 값 없음 층은 precise=true 에서 빠진다)', acqFallbackGaps, { propertyType: '토지', exclusiveArea: '84' }, 0],
 ['양도 · 취득당시 모름', cgtFallbackGaps, { assetType: 'house_1', acqAdjustedZone: 'unsure' }, 1],
 ['양도 · 입주권(폴백 한계)', cgtFallbackGaps, { assetType: 'occupancy_succ' }, 0],
 ['재산 · 주택 작년 공시가격 모름', propFallbackGaps, { propertyKind: '주택', priorYearStandardValue: 'unknown' }, 1],
 ['재산 · 건축물 종류 미응답', propFallbackGaps, { propertyKind: '건축물' }, 1],
 ['재산 · 건축물 종류 응답(①층 아님)', propFallbackGaps, { propertyKind: '건축물', buildingType: '일반' }, 0],
 ['종부 · 지분 미입력', compFallbackGaps, { housingCount: 'one', ownership: 'joint' }, 1],
 ['종부 · 2채 의제 «모름»', compFallbackGaps, { housingCount: 'two', deemedOneHouse: 'unknown' }, 1],
 ['종부 · 2채 의제 일시적 + 특례 대상 공시가격 없음', compFallbackGaps, { housingCount: 'two', deemedOneHouse: 'temp', totalValue: '2000000000' }, 1],
 ['종부 · 2채 의제 일시적 + 합계 > 특례 대상(①층 아님)', compFallbackGaps, { housingCount: 'two', deemedOneHouse: 'temp', totalValue: '2000000000', secondValue: '600000000' }, 0],
].forEach(([name, fn, ans, want]) => {
  eq(`${name} · precise=true 판정`, fn(ans, OK).length > 0 ? 1 : 0, want);
});
/* 증여세 engineErr 는 precise 와 «무관»하게 잡혀야 한다 — 부담부 엔진 실패는
   precise 여부가 아니라 응답 무결성 실패라서 그렇다. 엔진 전 게이트에서는
   engineErr 가 아직 undefined 라 통과하고, 엔진 후 게이트가 잡는다. */
eq('증여 · engineErr 는 precise=true 여도 잡는다',
   giftFallbackGaps({ isResident: 'yes' }, { precise: true, engineErr: true }).length > 0, true);
eq('증여 · 엔진 전(engineErr 미정)에는 통과',
   giftFallbackGaps({ isResident: 'yes' }, OK).length, 0);

console.log('\n════ 종부세 — 공동명의 지분 (엔진 실측 2.4배 차이) ════');
/* 260806 실측(POST /v1/calc/comprehensive, 공시 20억·1주택): 50% 655,200 / 30% 1,593,000.
   한때 «고지만 하고 계산은 한다»로 갔다가 되돌렸다 — 「정밀 계산」 딱지가 붙은 숫자는
   노란 경고 한 줄로 상쇄되지 않는다 (Codex R19 P1). */
eq('공동명의 + 지분 미입력 → precise 여도 차단',
   compFallbackGaps({ housingCount: 'one', ownership: 'joint' }, OK).length > 0, true);
eq('공동명의 + 지분 50 → 통과',
   compFallbackGaps({ housingCount: 'one', ownership: 'joint', ownShare: '50' }, OK).length, 0);
eq('공동명의 + 지분 0 → 차단 (0<지분<100 이어야 한다)',
   compFallbackGaps({ housingCount: 'one', ownership: 'joint', ownShare: '0' }, OK).length > 0, true);
eq('공동명의 + 지분 100 → 차단',
   compFallbackGaps({ housingCount: 'one', ownership: 'joint', ownShare: '100' }, OK).length > 0, true);
eq('단독명의 → 지분과 무관하게 통과',
   compFallbackGaps({ housingCount: 'one', ownership: 'single' }, OK).length, 0);
/* 2주택으로 바꾸면 계산이 지분을 안 쓴다 — state 에 joint 가 남아도 막으면 안 된다 (R19 P2) */
eq('2주택인데 joint 잔존 → 통과 (계산이 지분을 쓰지 않는다)',
   compFallbackGaps({ housingCount: 'two', ownership: 'joint' }, OK).length, 0);

console.log('\n════ 종부세 — 1세대 1주택 의제(§8④) 문항 (261011) ════');
{
  const C = (a, c = OK) => compFallbackGaps(a, c);
  const base = { housingCount: 'two', totalValue: '2000000000' };
  eq('일반 2주택(no) → 통과', C({ ...base, deemedOneHouse: 'no' }).length, 0);
  eq('빠른 계산 단계(문항 미응답) → 일반 2주택으로 통과', C(base).length, 0);
  eq('모름 → 차단(공제 12억/9억·세액공제가 갈린다)', C({ ...base, deemedOneHouse: 'unknown' }).length, 1);
  eq('… 안내 문구', C({ ...base, deemedOneHouse: 'unknown' })[0].includes('1세대 1주택 의제 여부에 따라 해당 연도의 공제액과 세액공제가 갈립니다'), true);
  eq('목록 밖의 값 → 차단', C({ ...base, deemedOneHouse: 'auto' }).length, 1);
  for (const t of ['temp', 'inherit', 'rural', 'land']) {
    eq(t + ' + 특례 대상 공시가격 없음 → 차단', C({ ...base, deemedOneHouse: t }).length, 1);
    eq(t + ' + 특례 대상 공시가격 0 → 차단', C({ ...base, deemedOneHouse: t, secondValue: '0' }).length, 1);
    eq(t + ' + 합계 ≤ 특례 대상 → 차단(모순)', C({ ...base, deemedOneHouse: t, secondValue: '2000000000' }).length, 1);
    eq(t + ' + 합계 > 특례 대상 → 통과', C({ ...base, deemedOneHouse: t, secondValue: '600000000' }).length, 0);
  }
  for (const k of ['temp', 'inherit', 'rural', 'land']) {
    eq(k + ' + 부부 공동명의 → 차단(엔진이 지원하지 않는다 — 단독으로 확정하지 않는다)', C({ ...base, deemedOneHouse: k, secondValue: '600000000', ownership: 'joint' }).length, 1);
    eq(k + ' + 단독명의 → 통과', C({ ...base, deemedOneHouse: k, secondValue: '600000000', ownership: 'single' }).length, 0);
  }
  eq('일반 2주택 + 낡은 joint → 통과', C({ ...base, deemedOneHouse: 'no', ownership: 'joint' }).length, 0);
  eq('2채가 아니면(3채) 낡은 «모름» 답이 남아도 통과', C({ housingCount: 'three', totalValue: '3000000000', deemedOneHouse: 'unknown' }).length, 0);
  eq('1채면 낡은 «모름» 답이 남아도 통과', C({ housingCount: 'one', totalValue: '3000000000', deemedOneHouse: 'unknown' }).length, 0);
  /* ②층: 엔진 상태별 사유 문구 */
  const NI = { precise: false, engineState: 'needs_input', engineMessage: '주택 수를 확정할 수 없다' };
  eq('needs_input → «입력이 더 필요합니다 — » + 엔진 문구', C({ housingCount: 'three', totalValue: '1' }, NI)[0], '입력이 더 필요합니다 — 주택 수를 확정할 수 없다');
  eq('unsupported → «세무사 확인이 필요한 조건입니다 — » + 엔진 문구', C({ housingCount: 'three', totalValue: '1' }, { precise: false, engineState: 'unsupported', engineMessage: '지원하지 않는 연도' })[0], '세무사 확인이 필요한 조건입니다 — 지원하지 않는 연도');
  eq('refused(형식 오류·4xx) → «세무사 확인이 필요한 조건입니다 — »', C({ housingCount: 'three', totalValue: '1' }, { precise: false, engineState: 'refused', engineMessage: '' })[0].startsWith('세무사 확인이 필요한 조건입니다 — '), true);
  eq('down → 연결 실패 문구', C({ housingCount: 'three', totalValue: '1' }, { precise: false, engineState: 'down' })[0].startsWith('계산 엔진에 연결하지 못했습니다'), true);
  eq('엔진 상태 미지정(DOWN) → 연결 실패 문구', C({ housingCount: 'three', totalValue: '1' }, DOWN)[0].startsWith('계산 엔진에 연결하지 못했습니다'), true);
  eq('불확정 + 엔진 실패 → ①사유와 ②사유 둘', C({ ...base, deemedOneHouse: 'unknown' }, DOWN).length, 2);
}

console.log('\n════ 법인 전환 — 입력값을 말없이 바꾸지 않는다 ════');
eq('대표급여 ≤ 사업이익 → 통과',
   corpFallbackGaps({ businessIncome: '100000000', ownerSalary: '50000000' }, OK).length, 0);
eq('대표급여 > 사업이익 → 차단 (종전엔 Math.min 으로 조용히 깎아 다른 시나리오를 계산했다)',
   corpFallbackGaps({ businessIncome: '50000000', ownerSalary: '100000000' }, OK).length > 0, true);
eq('같으면 통과', corpFallbackGaps({ businessIncome: '50000000', ownerSalary: '50000000' }, OK).length, 0);

/* ── ② 게이트 순서: 차단이 «외부 전송»보다 먼저인가 ─────────────────────────
   렌더 단계의 조기 반환만 검사하면 이 누설을 못 잡는다. 실제로 260806 에
   window.claude.complete 프롬프트가 폴백 총세액을 담아 조기 반환보다 «먼저»
   외부로 나가고 있었고, 종전 검사는 그걸 전부 통과시켰다(Codex P0). */
console.log('\n════ 차단 게이트가 외부 전송보다 «먼저» 오는가 ════');
/* ⚠️ 새 판정 함수를 만들면 여기와 tests_gate_ast.js 의 TARGETS 에 «둘 다» 등록한다.
   빠뜨리면 판정 규칙 테스트만 통과하고 누설 회귀는 안 잡힌다 (260806 Codex R18 P1). */
const FILES = [
  ['ReportInheritance.jsx', 'inhFallbackGaps', 'inhBlocked'],
  ['ReportGift.jsx', 'giftFallbackGaps', 'giftBlocked'],
  ['ReportAcquisition.jsx', 'acqFallbackGaps', 'acqBlocked'],
  ['ReportProperty.jsx', 'propFallbackGaps', 'propBlocked'],
  ['ReportCGT.jsx', 'cgtFallbackGaps', 'cgtBlocked'],
  ['ReportIncome.jsx', 'incFallbackGaps', 'incBlocked'],
  ['ReportCorporate.jsx', 'corpFallbackGaps', 'corpBlocked'],
  ['ReportComprehensive.jsx', 'compFallbackGaps', 'compBlocked'],
];
FILES.forEach(([f, fn]) => {
  const src = fs.readFileSync(SRC(f), 'utf8');
  /* 인자 형태는 파일마다 다르다 — «부르는가»만 본다(구문 검증은 tests_gate_ast.js 담당) */
  const gate = src.indexOf(`if (${fn}(`);
  const ai = src.indexOf('window.claude.complete(');
  eq(`${f} · runAnalysis 안에 차단 게이트가 있다`, gate >= 0, true);
  /* 종합소득세처럼 AI 호출이 없는 계산기도 있다 — 없으면 순서를 볼 대상이 없다 */
  eq(`${f} · 차단 게이트가 window.claude.complete 보다 앞이다`,
     ai < 0 ? 'AI 호출 없음' : (gate >= 0 && gate < ai), ai < 0 ? 'AI 호출 없음' : true);
  /* 「규칙이 한 벌인가」는 tests_gate_ast.js 가 실제 CallExpression 으로 센다.
     여기서 문자열로 또 세면 `fn (a)` 처럼 공백만 넣어도 깨지고, 주석 속 `fn(` 은
     잘못 센다 (260806 Codex R19 P2). 같은 것을 두 곳에서 다르게 세지 않는다. */
  /* 판정 배열이 «판정 함수 밖»에 있으면 그건 두 번째 규칙이다 — 반드시 어긋난다.
     함수 안에 여러 개인 것은 정상이다(불확정 입력 층 + 폴백 한계 층). */
  const fnStart = src.indexOf(`function ${fn}(answers, calc) {`);
  let depth = 1, fnEnd = fnStart + `function ${fn}(answers, calc) {`.length;
  while (fnEnd < src.length && depth > 0) {
    const ch = src[fnEnd];
    if (ch === '{') depth++; else if (ch === '}') depth--;
    fnEnd++;
  }
  const outside = [];
  const rx = /window\.jtFallbackGaps\(\[/g;
  let m;
  while ((m = rx.exec(src))) if (m.index < fnStart || m.index > fnEnd) outside.push(m.index);
  eq(`${f} · 판정 배열이 ${fn} 밖에 없다`, outside.length, 0);
});

/* ── ③ 화면 내용: 차단 시 반환되는 서브트리에 금액이 없는가 ────────────────
   가릴 것을 «세는» 방식은 표현이 늘 때마다 샌다. 반대로 «차단 화면에 무엇이 들었나»만
   보면, 가려야 할 대상이 앞으로 늘어도 이 검사는 그대로 유효하다. */
console.log('\n════ 차단 시 반환되는 화면에 금액이 없는가 ════');
function earlyReturnBody(src, blockVar) {
  const head = `if (${blockVar}) {`;
  const i = src.indexOf(head);
  if (i < 0) return null;
  let d = 1, j = i + head.length;
  while (j < src.length && d > 0) {
    const ch = src[j];
    if (ch === '{') d++; else if (ch === '}') d--;
    j++;
  }
  return src.slice(i, j);
}
/* 금액을 화면·클립보드·전송·외부 AI 로 내보내는 표현들 */
const LEAK_TARGETS = [
  { pat: 'JTReportConvert', what: '공유·카카오 전송' },
  { pat: 'formatWon', what: '금액 포맷 호출' },
  { pat: 'totalTax', what: '세액 값 참조' },
  { pat: 'commentary', what: 'AI 코멘터리' },
  /* 아래 4종은 260806 전수 스캔 때 «지금은 없다»를 확인하고 회귀로 못 박은 것들이다.
     화면에 금액이 없어도 이 경로 중 하나가 열리면 밖으로 나간다 (Codex R20 질문 5). */
  { pat: 'claude.complete', what: '외부 AI 호출' },
  { pat: 'navigator.clipboard', what: '클립보드 복사' },
  { pat: 'web3forms', what: 'Web3Forms 전송' },
  { pat: 'gtag(', what: '분석 이벤트' },
];
FILES.forEach(([f, , v]) => {
  const src = fs.readFileSync(SRC(f), 'utf8');
  const body = earlyReturnBody(src, v);
  if (body === null) { eq(`${f} 에 if (${v}) 조기 반환이 있다`, false, true); return; }
  const declEnd = src.indexOf(`const ${v} = `);
  const guardAt = src.indexOf(`if (${v}) {`);
  const mainReturn = src.indexOf('return (', declEnd);
  eq(`${f} · 조기 반환이 결과 화면 return 보다 앞에 있다`,
     declEnd >= 0 && guardAt > declEnd && guardAt < mainReturn, true);
  eq(`${f} · 차단 화면이 JTFallbackBlocked 를 렌더한다`, /<JTFallbackBlocked\b/.test(body), true);
  const hits = LEAK_TARGETS.filter(({ pat }) => body.includes(pat)).map((t) => t.what);
  eq(`${f} · 차단 화면에 금액 표현이 없다`, hits.length ? `누설: ${hits.join(' / ')}` : '없음', '없음');
});

/* ── JTFallbackBlocked 의 reason 별 «실제 렌더 결과» (261004) ──────────────────
   JSX 를 esbuild 로 변환해 가짜 React.createElement 로 실행하고, 나온 트리의 «글자»와 «버튼»을 본다.
   문자열만 grep 하면 분기가 어긋나도(예: refused 에 버튼이 붙음) 못 잡는다.
   ⚠️ 'input'·'engine' 은 다른 계산기가 쓰므로 종전 문구·동작이 «그대로»인지를 같이 고정한다. */
console.log('\n════ JTFallbackBlocked — reason 별 렌더 결과 ════');
{
  const esbuild = require('esbuild');
  const parser = require('@babel/parser');
  const ast = parser.parse(rs, { sourceType: 'script', plugins: ['jsx'] });
  const decl = ast.program.body.find((n) => n.type === 'FunctionDeclaration' && n.id && n.id.name === 'JTFallbackBlocked');
  if (!decl) throw new Error('Report.jsx 에서 JTFallbackBlocked 를 찾지 못했습니다.');
  const js = esbuild.transformSync(rs.slice(decl.start, decl.end), { loader: 'jsx', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment' }).code;
  const React = {
    Fragment: 'Fragment',
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  };
  // eslint-disable-next-line no-new-func
  const Blocked = new Function('React', js + '\nreturn JTFallbackBlocked;')(React);
  const textOf = (n) => (n == null || n === false || n === true ? '' : Array.isArray(n) ? n.map(textOf).join('')
    : typeof n === 'object' ? textOf(n.children) : String(n));
  const find = (n, pred, out = []) => {
    if (n == null || typeof n !== 'object') return out;
    if (Array.isArray(n)) { n.forEach((x) => find(x, pred, out)); return out; }
    if (pred(n)) out.push(n);
    find(n.children, pred, out);
    return out;
  };
  const view = (reason, withRetry = true, inputEditLabel) => {
    const tree = Blocked({ gaps: ['사유A', '사유B'], onRetry: withRetry ? () => {} : undefined, reason, inputEditLabel });
    return {
      text: textOf(tree),
      title: textOf(find(tree, (n) => n.type === 'strong' && n.props.style && n.props.style.display === 'block')[0]),
      buttons: find(tree, (n) => n.type === 'button').map(textOf),
      items: find(tree, (n) => n.type === 'li').map(textOf),
    };
  };
  const down = view('down'), refused = view('refused'), input = view('input'), engine = view('engine'), dflt = view(undefined);

  eq("reason='down' · 제목", down.title, '지금은 금액을 계산할 수 없습니다');
  eq("reason='down' · 본문", down.text.includes('계산 엔진에 연결하지 못했습니다. 이 계산기는 엔진이 계산한 값만 보여 드리므로 금액을 표시하지 않습니다.'), true);
  eq("reason='down' · 하단 안내", down.text.includes('잠시 후 다시 시도를 눌러 주세요. 계속 안 되면 상담으로 정확히 확인해 드립니다.'), true);
  eq("reason='down' · 재시도 버튼 「다시 시도 →」", down.buttons.join('|'), '다시 시도 →');
  eq("reason='down' · 사유 목록을 그대로 보인다", down.items.join('|'), '사유A|사유B');
  eq("reason='down' · onRetry 가 없으면 버튼도 없다", view('down', false).buttons.length, 0);

  eq("reason='refused' · 제목", refused.title, '세무사 확인이 필요한 조건입니다');
  eq("reason='refused' · 본문", refused.text.includes('입력하신 조건은 이 계산기가 금액을 확정할 수 없는 경우입니다. 틀린 금액을 보여 드리지 않기 위해 금액을 표시하지 않습니다.'), true);
  eq("reason='refused' · 하단 안내", refused.text.includes('입력을 다시 확인하시거나 상담으로 문의해 주세요.'), true);
  eq("reason='refused' · 재시도 버튼이 없다 (onRetry 를 줘도)", refused.buttons.length, 0);
  eq("reason='refused' · 사유 목록을 그대로 보인다", refused.items.join('|'), '사유A|사유B');

  const review = view('review');
  eq('계산 기준 검토 대기 제목', review.title, '계산 기준 검토가 필요한 조건입니다');
  eq('검토 대기는 입력 보완으로 해제된다고 약속하지 않는다', /채워 주|확인해 주시면 금액/.test(review.text), false);
  eq('같은 계산 재시도로 보류가 해제되지 않음을 안내한다', review.text.includes('같은 계산을 반복해도 이 보류는 해제되지 않습니다'), true);
  eq('감면 선택은 실제 요건에 맞게 유지하도록 안내한다', review.text.includes('감면 선택은 실제 요건에 맞게 유지해 주세요'), true);
  eq('검토 대기에도 실제 사유 목록을 유지한다', review.items.join('|'), '사유A|사유B');
  eq('검토 대기는 onRetry가 있어도 재시도를 권하지 않는다', review.buttons.length, 0);
  const acqSource = fs.readFileSync(SRC('ReportAcquisition.jsx'),'utf8');
  const reasonExpression = acqSource.match(/const acqBlockReason = ([^\n]+);/)[1];
  const acqReason = new Function('calc','answers','acqFallbackGaps','ruralLimit','return ('+reasonExpression+');');
  const heldCalc = {engineState:'review',calculationReview:{issues:[{code:'ACQ_PARTIAL_FIXED_EDUCATION'}]}};
  eq('교육세 산식 HOLD를 입력 누락으로 분류하지 않는다', acqReason(heldCalc,{},()=>[]), 'review');
  eq('추가 사실 누락이 함께 있어도 산식 HOLD를 숨기지 않는다', acqReason(heldCalc,{},()=>['면적 확인']), 'review');
  eq('일반 입력 누락은 기존 수정 안내를 유지한다', acqReason({engineState:'review',calculationReview:{issues:[]}}, {},()=>[]), 'input');

  eq('농특세 자료 적용 범위를 벗어나면 입력 반복보다 별도 검토를 안내한다',
    acqReason({engineState:'review',calculationReview:{issues:[]}}, {},()=>[], '농특세 지원 범위'), 'refused');
  eq('농특세 자료 지원 범위와 교육세 산식 보류가 겹쳐도 산식 보류를 알린다',
    acqReason(heldCalc,{},()=>[], '농특세 지원 범위'), 'review');

  const giftInput = view('input', true, '입력 수정·재계산');
  eq('증여 차단 안내는 실제 입력 수정 버튼명을 사용한다', giftInput.text.includes('입력 수정·재계산으로 돌아가'), true);
  eq('증여 차단 안내는 없는 이전 버튼을 가리키지 않는다', giftInput.text.includes('← 이전'), false);
  eq('증여 차단 화면에서 맞춤 수정 안내를 전달한다', /reason=\{giftBlockReason\} inputEditLabel="입력 수정·재계산"/.test(fs.readFileSync(SRC('ReportGift.jsx'), 'utf8')), true);

  /* 종전 두 reason 은 문구·동작 불변 (다른 계산기가 쓴다) */
  eq("reason='input' · 제목 불변", input.title, '아래를 확인해 주시면 금액을 계산해 드릴게요');
  eq("reason='input' · 본문 불변", input.text.includes('세액이 크게 갈리는 항목이 아직 정해지지 않았습니다. 짐작으로 채워 계산하면 틀린 금액을 「정밀 계산」처럼 보여 드리게 되어, 금액을 표시하지 않습니다.'), true);
  eq("reason='input' · 하단 안내 불변", input.text.includes('← 이전으로 돌아가 위 항목을 채워 주세요. 확인이 어려우면 상담으로 정확히 안내해 드립니다.'), true);
  eq("reason='input' · 재시도 버튼 없음 (불변)", input.buttons.length, 0);
  eq("reason='engine' · 제목 불변", engine.title, '이 조건은 간이 계산으로 금액을 낼 수 없습니다');
  eq("reason='engine' · 본문 불변", engine.text.includes('정밀 계산 엔진 연결이 지연됐는데, 입력하신 조건은 간이 계산이 다루지 못하는 항목을 포함합니다. 틀린 금액을 보여 드리느니 알려 드리는 편이 낫다고 판단해 금액을 표시하지 않습니다.'), true);
  eq("reason='engine' · 하단 안내 불변", engine.text.includes('잠시 후 정밀 계산 다시 시도를 눌러 주세요. 계속 안 되면 상담으로 정확히 확인해 드립니다.'), true);
  eq("reason='engine' · 버튼 「정밀 계산 다시 시도 →」 불변", engine.buttons.join('|'), '정밀 계산 다시 시도 →');
  eq('reason 미지정 · 기본값은 engine 과 같다', JSON.stringify(dflt), JSON.stringify(engine));
  eq('down·refused 문구는 input·engine 문구와 겹치지 않는다', [down.title, refused.title].every((t) => t !== input.title && t !== engine.title), true);
}

console.log(`\n════════════════════\n실패 ${fails}건`);
process.exit(fails ? 1 : 0);
