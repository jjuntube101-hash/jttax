/* @jsx React.createElement */
/* 양도소득세 계산 — 문항 · 세액은 엔진(POST /v1/calc/transfer)이 준 값만 쓴다 + claude 코멘터리 (v3, 261004) */

const { useState: useCgtState } = React;

/* ================================================================
   일시적 2주택 «두 집 모두 조정대상지역» 문항 — 표시 조건·답 저장·기한 연수 (261004)
   순수 함수다(tests_cgt_request.js 가 소스에서 꺼내 실행한다).
   ================================================================ */

/* temp2Zone 문항을 «묻는가». 2주택 + 다른 집을 «사서» 갈아타는 경우 + 새 집 취득일이 2026-08-04 이후.
   날짜는 실제 존재하는 YYYY-MM-DD 일 때만 본다(타이핑 중인 «2026-1» 같은 미완성 값에 문항이 번쩍이지 않게). */
function cgtTemp2Visible(a) {
  return a.assetType === 'house_2' && a.otherHouseSource === 'bought'
    && isValidISODate(a.newHouseDate || '') && a.newHouseDate >= '2026-08-04';
}

/* 답 저장 — 순수 함수(시험 대상). 문항의 «표시 조건»을 이루는 답이 바뀌면 temp2Zone 답을 지운다.
   지우지 않으면 낡은 답이 바뀐 조건의 요청에 다시 실린다(ReportCompare 의 cmpApplyAnswer 와 같은 방식). */
function cgtApplyAnswer(a, id, v) {
  const next = Object.assign({}, a);
  next[id] = v;
  if (id !== 'reviewed' && id !== 'context' && a[id] !== v && next.reviewed) {
    next.reviewed = {...next.reviewed};
    Object.keys(next.reviewed).filter(k=>k.endsWith('Confirmed')).forEach(k=>delete next.reviewed[k]);
  }
  if ((id === 'assetType' || id === 'otherHouseSource' || id === 'newHouseDate') && a[id] !== v) {
    delete next.temp2Zone;
  }
  return next;
}

/* 일시적 2주택 처분 기한 연수(소득세법 시행령 §155①).
   · 새 집 취득일이 2026-08-03 이전이거나 양도일이 2026-09-30 이전이면 3년.
   · 그 밖에는 temp2Zone: yes → 2년, no·contract → 3년.
   · 반환 null = 정해지지 않음 — ①이 규칙이 해당하지 않는 경우(2주택·「사서 갈아탐」·새 집 취득일 입력이 아님)
     ②2년 규칙 구간인데 「모름」(두 기한을 함께 안내해야 한다). 구분이 필요하면 호출 쪽에서 해당 여부를 본다.
   양도일이 비어 있으면 todayIso(없으면 오늘)로 본다 — 요청 변환과 같은 기준이다. */
function cgtTemp2Years(answers, todayIso) {
  if (answers.assetType !== 'house_2' || answers.otherHouseSource !== 'bought') return null;
  const nd = answers.newHouseDate || '';
  if (!isValidISODate(nd)) return null;
  const td = answers.transferDate || todayIso || isoDate(new Date());
  if (nd <= '2026-08-03' || td <= '2026-09-30') return 3;
  if (answers.temp2Zone === 'yes') return 2;
  if (answers.temp2Zone === 'no' || answers.temp2Zone === 'contract') return 3;
  return null;
}

/* 처분 «기한»의 연수. 기한은 새 집 취득일 + 2년(빨라도 2028-08-04)이 지난 양도를 가르는 날이다 — 그 양도는
   언제나 2026-10-01 이후이므로, 지금 입력한 양도일이 2026-09-30 이전이어도 개정 규정으로 센다
   (Codex TASK-261004-022 R1-F1: 기준 양도일로 세면 3년으로 안내해 실제보다 1년 늦은 기한이 나갔다). */
function cgtTemp2DeadlineYears(answers) {
  return cgtTemp2Years(Object.assign({}, answers, { transferDate: '9999-12-31' }));
}

/* 보유기간 시나리오의 «지금» 기준 — 보조 호출의 「지금 양도」가 실패했으면 비교하지 않는다(null).
   첫 미래 시점을 «지금»으로 대신 쓰면 근거 없는 절세액이 만들어진다(Codex TASK-261004-022 R1-F2). */
function cgtScenarioNow(scns) {
  return (Array.isArray(scns) && scns.find(s => s && s.now)) || null;
}

/* 기한 연수 → 안내 문구 조각. 정해지지 않았으면(null) 두 기한을 함께 적는다. */
function cgtTemp2Phrase(years) {
  if (years === 2) return '2년';
  if (years === 3) return '3년';
  return '두 집이 모두 조정대상지역이었다면 2년, 아니면 3년';
}

const CGT_GIFT_REVIEWS = [
  ['same_assessment_confirmed','산출세액과 과세가액이 같은 증여세 과세건의 자료입니다'],
  ['t56_assessed_amount_confirmed','입력 세액은 신고세액공제·기납부 차감 전 증여세 산출세액입니다'],
  ['article47_basis_and_components_complete','과세가액의 현재 재산과 과거 합산 구성을 빠짐없이 입력했습니다'],
  ['target_is_current_gift_asset','양도 자산은 현재 증여재산 목록에 포함된 자산입니다'],
  ['full_single_target_ownership_confirmed','양도 대상 자산 전체를 단독 소유하며 전체를 양도합니다'],
  ['ordinary_spouse_scope_confirmed','배우자 일반 상가 무상증여이며 사망·수용·부담부·감면 등 예외가 없습니다'],
  ['both_acquisition_costs_complete','증여자 취득원가와 수증자 취득가액을 모두 확인했습니다'],
  ['separate_expenses_qualified_and_nonduplicated','별도 필요경비의 적격 증빙과 중복 공제 여부를 확인했습니다'],
  ['same_expenses_apply_to_both_branches','입력 필요경비는 이월과세 적용·미적용 양쪽에 동일하게 적용됩니다'],
  ['gift_tax_not_already_in_costs','입력 취득가액·필요경비에 증여세 상당액이 이미 포함되지 않았습니다'],
  ['no_other_transfers_and_basic_unused','다른 양도가 없고 연간 기본공제를 사용하지 않았습니다']
];
const CGT_COST_ITEMS = [
  ['buyer_paid_seller_cgt','취득 당시 약정에 따라 부담한 종전 매도인의 양도소득세'],
  ['acquisition_tax','취득세'],['registration','등록세·등록면허세'],['legal_registration','등기 법무사비'],['acquisition_brokerage','취득 중개비'],['purchase_incidental','검토한 매입 부대비'],['contract_price_interest','당초 약정 대가에 포함된 이자 (지연이자 제외)'],
  ['materials','자가건설 원재료'],['labor','자가건설 노무비'],['freight','자가건설 운임'],['unloading','자가건설 하역비'],['insurance','자가건설 보험료'],['construction_fees','자가건설 수수료'],['public_charges','자가건설 공과금'],['installation','자가건설 설치비'],['construction_incidental','검토한 자가건설 부대비'],
  ['acquisition_litigation','취득 소유권 쟁송비'],['conversion_improvement','용도변경·개량'],['elevator_hvac','승강기·냉난방 설치'],['evacuation','피난시설'],['disaster_restoration','이용가치 없는 재해자산 복구'],['development_charge','개발부담금'],['reconstruction_charge','재건축부담금'],['value_increasing_repair','내용연수·가치 증가 수선'],['ownership_litigation','취득 후 소유권 쟁송비'],['beneficiary_charge','법정 수익자부담금'],['obstacle_removal','토지 장애철거'],['road_construction','토지 이용 도로 신설'],['erosion_control','사방사업'],['donated_road_land_cost','무상공여 도로 토지의 원래 취득가액'],['transfer_brokerage','양도 중개비'],['return_contract_fee','신고·계약서 작성비'],['notary_stamp','공증비·인지대'],['contract_delivery','계약상 인도의무 명도비'],['statutory_bond_loss','법정채권 매각차손']
];

/* Reviewed facts only: empty inputs never become zero or an eligibility confirmation. */
function cgtReviewedPayload(a) {
  const r = {...(a.reviewed || {}),convertedEnabled:a.assetType==='commercial' && a.costMethod==='converted'}, out = {};
  const cross = r.scope === 'mixed' && (r.parts || []).some(p=>p.kind==='대토보상') && (r.parts || []).some(p=>(p.kind || '').startsWith('수용'));
  const money = (v, label) => {
    if (!/^\d+$/.test(String(v == null ? '' : v)) || !Number.isSafeInteger(Number(v))) throw new Error(label + '을 원 단위 정수로 입력해 주세요.');
    return Number(v);
  };
  const day = (v, label) => { if (!isValidISODate(v || '')) throw new Error(label + '을 확인해 주세요.'); return v; };
  const confirm = (v, label) => { if (v !== true) throw new Error(label + ' 확인이 필요합니다.'); return true; };
  if (r.costLedgerEnabled) {
    if (a.assetType!=='commercial' || a.costMethod!=='actual' || r.expensesEnabled || r.depreciationEnabled || r.giftEnabled || r.reliefEnabled || r.lateEnabled || r.sangsaengEnabled || Number(a.expenses||0)!==0) throw new Error('원자료는 일반 비주택 실가 계산만 지원하며 합계 경비는 0원, 다른 검토 옵션은 꺼야 합니다.');
    if (!['purchase','construction'].includes(r.ledgerMethod)) throw new Error('매입/자가건설 방식을 선택해 주세요.');
    if (r.ledgerMethod==='construction' && (a.nonHouseType!=='building' || Number(a.acquired)!==0)) throw new Error('자가건설은 상가이며 앞 단계 취득가액 0원, 비용 명세로 입력합니다.');
    if (!isValidISODate(a.transferDate||'') || a.transferDate<'2018-04-01' || a.transferDate>'2026-10-27') throw new Error('원자료 검토 범위는 2018-04-01~2026-10-27 양도입니다.');
    const basis=v=>{if(!['whole','transferred'].includes(v))throw new Error('각 금액의 전체/양도지분 귀속 기준을 선택해 주세요.');return v;};
    const text=(v,label)=>{if(!String(v||'').trim() || String(v).length>500)throw new Error(label+'을 500자 이내로 입력해 주세요.');return String(v).trim();};
    confirm(r.ledgerOrdinaryConfirmed,'국내 등기 일반 단일양도·2년 이상·특례 없음');
    confirm(r.ledgerQualifiedConfirmed,'항목별 적격 증빙·법정 요건');
    confirm(r.ledgerAdjustmentsConfirmed,'지분 귀속·기공제·중복·추가 세무조정 없음');
    const n=money(r.ledgerNumerator,'지분 분자'),d=money(r.ledgerDenominator,'지분 분모');
    if(n<1||n>d||d>1e9)throw new Error('지분 분자·분모를 확인해 주세요.');
    if(!Array.isArray(r.ledgerRows)||r.ledgerRows.length<1||r.ledgerRows.length>60)throw new Error('비용 명세 1~60행을 입력해 주세요.');
    out.acquisition_price=0;
    out.housing_count=0;out.is_regulated_area=false;out.regulated_at_acquisition=false;
    out.cost_facts={schema_version:1,method:r.ledgerMethod,base_price:money(a.acquired,'앞 단계 취득가액'),base_basis:basis(r.ledgerBaseBasis),sale_basis:basis(r.ledgerSaleBasis),share_numerator:n,share_denominator:d,ordinary_confirmed:true,qualification_confirmed:true,no_other_adjustments_confirmed:true,source:text(r.ledgerSource,'검토 자료명'),rows:r.ledgerRows.map((v,i)=>{
      if(!CGT_COST_ITEMS.some(([k])=>k===v.category))throw new Error('비용 항목을 선택해 주세요.');
      if(!['yes','no'].includes(v.included))throw new Error('기본 취득가액 포함 여부를 선택해 주세요.');
      const item={id:'cost-'+(i+1),category:v.category,amount:money(v.amount,'지출액'),basis:basis(v.basis),source:text(v.source,'비용 증빙'),included_in_base:v.included==='yes',previously_deducted:money(v.deducted,'기공제액'),qualified_confirmed:true,paid_date:day(v.paid,'지출일')};
      if(v.category==='contract_price_interest') {
        confirm(v.interestConfirmed,'당초 약정 거래대가의 이자·지연이자 아님');
        item.interest={included_in_agreed_price:true,late_payment_interest:false};
      }
      if(v.category==='buyer_paid_seller_cgt') {
        if(r.ledgerMethod!=='purchase')throw new Error('종전 매도인 세금 부담액은 매입 원가에만 입력합니다.');
        for(const [key,label] of [['sellerCgtAgreedConfirmed','취득 당시 약정 거래대가'],['sellerCgtPaidConfirmed','실제 지급'],['sellerCgtConditionalConfirmed','무조건 대신 납부한 증여가 아님'],['sellerCgtPrincipalConfirmed','가산세·지방소득세를 제외한 양도소득세 본세'],['sellerCgtAssetConfirmed','같은 자산의 종전 매도인 세금']])confirm(v[key],label);
        const contracted=day(v.sellerCgtContractDate,'세금 부담 약정일');
        if(!isValidISODate(a.acquiredDate||'') || contracted>a.acquiredDate || contracted>item.paid_date)throw new Error('세금 부담 약정일은 취득일과 지출일보다 늦을 수 없습니다.');
        item.seller_cgt={included_in_agreed_price:true,actually_paid:true,unconditional_payment:false,principal_national_cgt_only:true,previous_seller_same_asset:true,contract_date:contracted,contract_source:text(v.sellerCgtContractSource,'세금 부담 약정 증빙'),payment_source:text(v.sellerCgtPaymentSource,'실제 지급 증빙')};
      }
      if(v.category==='donated_road_land_cost') {
        if(a.nonHouseType!=='land')throw new Error('무상공여 도로 토지 원가는 토지에만 입력합니다.');
        confirm(v.roadConfirmed,'자기 토지의 신설도로·국가 또는 지자체 무상공여·도로 토지 원래 취득가액');
        item.road={new_road_on_own_land:true,state_or_local_recipient:true,basis_is_original_cost:true};
      }
      if(v.category==='statutory_bond_loss') {
        if(!['yes','no'].includes(v.institution))throw new Error('채권 매수 금융기관 여부를 선택해 주세요.');
        confirm(r.ledgerBondConfirmed,'법정 국민주택·토지개발채권 의무매입 및 만기전 매각');
        item.bond={mandatory_confirmed:true,before_maturity_confirmed:true,financial_institution:v.institution==='yes',same_day_institution_loss:money(v.cap,'동일일 금융기관 매각차손')};
      }
      return item;
    })};
  }
  if (r.sangsaengEnabled) {
    if (a.assetType!=='house_1' || !isValidISODate(a.transferDate||'') || a.transferDate<'2022-08-02' || r.giftEnabled || r.reliefEnabled || r.lateEnabled) throw new Error('상생임대 입력은 2022-08-02 이후 일반 1주택 양도의 확인된 범위만 지원합니다.');
    confirm(r.sangsaengConfirmed,'상생임대 특례 자격');
    if (!['none','actual'].includes(r.sangsaengResidence)) throw new Error('실제 거주 여부를 선택해 주세요.');
    out.is_sangsaeng_rental=true;
    if (r.sangsaengResidence==='none') {
      if (a.moveInDate || a.moveOutDate) throw new Error('전혀 거주하지 않았다면 앞 단계의 거주 시작·종료일을 지워 주세요.');
      out.sangsaeng_no_residence=true;
    } else { day(a.moveInDate,'실제 거주 시작일'); }
  }
  if (r.expensesEnabled) {
    if (Number(a.expenses || 0) !== 0) throw new Error('필요경비 상세를 쓰려면 앞 단계의 필요경비 합계를 0원으로 수정해 주세요. 중복 공제하지 않습니다.');
    confirm(r.expensesConfirmed,'필요경비의 적격 증빙·양도분 귀속·중복 제외');
    out.expenses = {};
    for (const key of ['취득세','등기비','법무사비','취득중개비','양도중개비','자본적지출','기타비용']) out.expenses[key] = money(r['expense_'+key],key);
  }
  if (r.depreciationEnabled) {
    if (a.assetType!=='commercial' || a.nonHouseType!=='building' || a.costMethod!=='actual' || r.giftEnabled || r.reliefEnabled || r.lateEnabled) throw new Error('감가상각비 누계 입력은 이 화면에서 일반 상가의 실제 취득가액 단일 양도만 지원합니다.');
    confirm(r.depreciationConfirmed,'필요경비 산입 감가상각비 누계·차감 전 취득가액');
    out.depreciation_recaptured=money(r.depreciation,'감가상각비 누계');
  }
  if ((r.reliefEnabled || r.lateEnabled || r.giftEnabled) && (!isValidISODate(a.transferDate || '') || a.transferDate < '2022-01-01' || a.transferDate > '2026-12-31')) throw new Error('현재 지원하는 양도연도는 2022~2026년입니다.');
  if(r.convertedEnabled) {
    confirm(r.convertedConfirmed,'환산취득가 자격·단순 기준시가');
    if(r.giftEnabled||r.reliefEnabled||r.lateEnabled)throw new Error('환산취득가는 이 화면의 증여·감면·가산세 입력과 함께 신청할 수 없습니다.');
    if(a.assetType!=='commercial')throw new Error('이 화면의 환산취득가 연결은 일반 토지·상가에 한정됩니다.');
    out.use_converted_price=true;
    out.standard_price_at_acq=money(r.convertedAcq,'취득 시 기준시가');
    out.standard_price_at_transfer=money(r.convertedTransfer,'양도 시 기준시가');
    if(!out.standard_price_at_acq||!out.standard_price_at_transfer)throw new Error('기준시가는 양수여야 합니다.');
    if(!['estimate','actual'].includes(r.convertedExpense))throw new Error('환산취득가 필요경비 방식을 선택해 주세요.');
    out.converted_expense_method=r.convertedExpense;
    for(const key of ['convertedAcqSource','convertedTransferSource','convertedNote'])if(!String(r[key]||'').trim()||String(r[key]).length>1000)throw new Error('기준시가 출처와 순차 적용 검토 내용을 입력해 주세요(각 1000자 이내).');
    out.converted_context={actual_acquisition_status:'unavailable_reviewed',comparable_status:'unavailable_reviewed',appraisal_status:'unavailable_reviewed',basis:{acquisition_pre_first_publication:false,new_publication_during_holding:true,special_disposal:false,attribution_confirmed:true,simple_no_adjustment_confirmed:true,acquisition_source:r.convertedAcqSource,transfer_source:r.convertedTransferSource},review_note:r.convertedNote};
  }
  if (r.giftEnabled) {
    out.is_gifted = true; out.is_deferred = true; out.donor_relationship = '배우자';
    out.gift_date = day(r.giftDate, '증여일');
    if (out.gift_date !== a.acquiredDate) throw new Error('배우자 증여일과 취득일이 같아야 합니다.');
    out.donor_acquisition_date = day(r.donorDate, '증여자 취득일');
    out.donor_acquisition_price = money(r.donorCost, '증여자 실제 취득가액');
    out.donor_gift_tax_paid = money(r.giftTax, '증여세 산출세액');
    confirm(r.giftConfirmed, '배우자 관계·증빙·원가 완전성');
    if(out.donor_gift_tax_paid>0) {
      if(a.assetType!=='commercial'||a.nonHouseType!=='building'||r.reliefEnabled||r.lateEnabled||r.depreciationEnabled)throw new Error('양수 증여세 상당액은 일반 상가의 배우자 단일 무상증여만 지원합니다.');
      const ref=(v,label)=>{if(typeof v!=='string'||!v.trim()||v.length>500)throw new Error(label+'을 500자 이내로 입력해 주세요.');return v.trim();};
      const assessment=ref(r.giftAssessment,'증여세 과세건 식별명');
      const target=ref(r.giftTarget,'양도 자산 식별명');
      if(!(r.giftAssets||[]).length)throw new Error('현재 증여재산 목록을 입력해 주세요.');
      if(!['none','list'].includes(r.giftPriorMode))throw new Error('과거 증여 합산 여부를 확인해 주세요.');
      if(r.giftPriorMode==='list'&&!(r.giftPrior||[]).length)throw new Error('과거 합산 명세를 입력해 주세요.');
      const current=r.giftAssets.map(v=>({asset_ref:ref(v.ref,'현재 자산 식별명'),assessment_ref:assessment,taxable_value:money(v.amount,'현재 자산 과세가액')}));
      const prior=r.giftPriorMode==='none'?[]:r.giftPrior.map(v=>({prior_gift_ref:ref(v.ref,'과거 증여 식별명'),gift_date:day(v.date,'과거 증여일'),included_in_assessment_ref:assessment,included_value:money(v.amount,'과거 합산 과세가액')}));
      const ids=[...current.map(v=>v.asset_ref),...prior.map(v=>v.prior_gift_ref)];
      if(new Set(ids).size!==ids.length||!current.some(v=>v.asset_ref===target))throw new Error('재산 식별명은 중복 없이 입력하고 양도 자산을 현재 목록에서 지정해 주세요.');
      if(prior.some(v=>v.gift_date>=out.gift_date))throw new Error('과거 합산 증여일은 현재 증여일보다 빨라야 합니다.');
      const total=money(r.giftV47,'증여세 과세가액');
      if(!total||current.reduce((s,v)=>s+v.taxable_value,0)+prior.reduce((s,v)=>s+v.included_value,0)!==total)throw new Error('현재 재산과 과거 합산 과세가액 합계가 증여세 과세가액과 같아야 합니다.');
      const manual_review={review_reference:ref(r.giftReviewSource,'증여세 검토 자료명')};
      for(const [key,label] of CGT_GIFT_REVIEWS){if(key==='same_expenses_apply_to_both_branches'&&r.giftDifferentExpenses===true){manual_review[key]=false;continue;}confirm(r['gift_'+key+'Confirmed'],label);manual_review[key]=true;}
      let branch_expenses;
      if(r.giftDifferentExpenses===true){const carry=money(r.giftCarryExpenses,'적용 갈래 경비'),noncarry=money(r.giftNoncarryExpenses,'미적용 갈래 경비');if(carry===noncarry)throw Error('같은 경비는 기존 공통 경비 확인을 사용하세요.');const effectiveRegularExpenses=r.expensesEnabled?Object.values(out.expenses).reduce((sum,v)=>sum+v,0):money(a.expenses??'0','앞의 필요경비 합계');if(!Number.isSafeInteger(effectiveRegularExpenses)||effectiveRegularExpenses!==noncarry)throw Error('앞의 필요경비 합계를 미적용 갈래의 실제 경비와 맞춰 주세요.');confirm(r.giftBranchCompleteConfirmed,'양쪽 경비의 적격·원가 비중복');confirm(r.giftTaxExcludedConfirmed,'증여세 상당액 제외');branch_expenses={carryover_amount:carry,noncarryover_amount:noncarry,carryover_evidence:ref(r.giftCarrySource,'적용 경비 근거'),noncarryover_evidence:ref(r.giftNoncarrySource,'미적용 경비 근거'),complete_and_qualified:true,gift_tax_excluded:true};}
      out.carryover_gift_tax_context={...(branch_expenses?{branch_expenses}:{}),schema_version:branch_expenses?2:1,assessment:{assessment_ref:assessment,t56_source_assessment_ref:assessment,v47_source_assessment_ref:assessment,gift_date:out.gift_date,v47_taxable_value:total},target_asset_ref:target,current_assets:current,prior_aggregated_gifts:prior,manual_review};
    }
  }
  if (r.reliefEnabled) {
    if (a.assetType !== 'commercial' || a.nonHouseType !== 'land' || a.landUse !== 'business') throw new Error('이 감면 입력은 일반 사업용 토지를 대상으로 합니다. 자산 종류와 사용현황을 확인해 주세요.');
    if (!['자경농지','축사업용','수용현금','수용채권','수용채권3년','수용채권5년','대토보상'].includes(r.reliefType)) throw new Error('감면 종류를 선택해 주세요.');
    if (!['full','partial','mixed'].includes(r.scope)) throw new Error('감면 대상 범위를 선택해 주세요.');
    confirm(r.eligibleConfirmed, '감면 자격·신청 요건');
    confirm(r.historyConfirmed, '같은 해 및 직전 4개 과세기간 감면 이력');
    confirm(r.noSplitConfirmed, '분할·지분양도 의제 비해당');
    if (!['none','list'].includes(r.historyMode)) throw new Error('과거 감면 이력의 유무를 선택해 주세요.');
    if (r.historyMode === 'list' && !(r.history || []).length) throw new Error('과거 감면 이력을 추가해 주세요.');
    const ctx = { eligibility_confirmed:true, history_complete:true, split_transfer_applicable:false, full_income_eligible:r.scope === 'full', history:[] };
    if (r.historyMode === 'list') ctx.history = r.history.map((h,i) => {
      if (!h.article) throw new Error('이력의 감면 조문을 선택해 주세요.');
      const row = {id:'review-'+(i+1),transfer_date:day(h.date,'이력 양도일'),article:h.article,amount:money(h.amount,'이력 감면세액')};
      if (h.article === '77의3' && Number(a.transferDate.slice(0,4)) >= 2025 && Number(h.date.slice(0,4)) >= Number(a.transferDate.slice(0,4))-4) row.relief_applied_date = day(h.appliedDate,'77조의3 실제 감면 적용일');
      return row;
    });
    if (r.scope === 'partial') ctx.allocation = {eligible_income:money(r.eligibleIncome,'장기보유특별공제 후 감면소득')};
    if (r.scope === 'mixed') {
      confirm(r.sameAssetConfirmed, '동일 자산의 전체 보상명세');
      if (!(r.parts || []).length) throw new Error('보상명세를 추가해 주세요.');
      ctx.allocation = {same_asset_confirmed:true,compensation:r.parts.map(p => {
        if (!['수용현금','수용채권','수용채권3년','수용채권5년','대토보상','감면없음'].includes(p.kind)) throw new Error('보상 종류를 선택해 주세요.');
        return {kind:p.kind,amount:money(p.amount,'보상액')};
      })};
      if (cross) {
        confirm(r.allocationConfirmed,'양쪽 조문의 자격·신청 및 기본공제·한도 배분 검토');
        ctx.allocation.allocation_confirmed = true;
        if (!['reviewed','unique'].includes(r.deductionMode)) throw new Error('조문별 기본공제 배분 방식을 선택해 주세요.');
        if (!['auto','reviewed'].includes(r.capMode)) throw new Error('공통한도 배분 방식을 선택해 주세요.');
        if (r.deductionMode === 'reviewed') {
          ctx.allocation.article_allocations = [
            {article:'77',deduction_weight:money(r.weight77,'77조 기본공제 배분비')},
            {article:'77의2',deduction_weight:money(r.weight772,'77조의2 기본공제 배분비')}
          ];
          if (r.capMode === 'reviewed') {
            ctx.allocation.article_allocations[0].capped_reduction = money(r.cap77,'77조 한도 적용 후 감면액');
            ctx.allocation.article_allocations[1].capped_reduction = money(r.cap772,'77조의2 한도 적용 후 감면액');
          }
        } else if (r.capMode === 'reviewed') throw new Error('한도 감면액을 직접 배분하려면 기본공제 배분비도 함께 입력해 주세요.');
      }
    }
    if (r.reliefType.startsWith('수용') || cross) {
      if (!['yes','no'].includes(r.ruralExempt)) throw new Error('농어촌특별세 비과세 해당 여부를 확인해 주세요.');
      ctx.rural_exempt = r.ruralExempt === 'yes';
    }
    out.reduction_type = r.reliefType; out.reduction_context = ctx;
  }
  if (r.lateEnabled) {
    confirm(r.lateConfirmed,'고지 전 일정 미납원금·중간납부 및 유예 없음');
    out.simulate_penalty = true;
    out.late_payment_context = {unpaid_tax:money(r.unpaid,'미납 양도소득세 본세'),due_date:day(r.due,'법정 납부기한'),payment_date:day(r.paid,'실제 납부일'),ordinary_unpaid_case_confirmed:true};
    if (r.reliefEnabled && (r.reliefType === '대토보상' || cross || (r.reliefType || '').startsWith('수용') && r.ruralExempt === 'no')) {
      confirm(r.ruralPaidConfirmed,'농특세 전액의 법정기한 내 신고·납부');
      out.late_payment_context.rural_surtax_filed_and_paid_by_due_date_confirmed = true;
    }
    if (!['none','ordinary','under','fraud'].includes(r.filing)) throw new Error('신고가산세 구분을 선택해 주세요.');
    if (r.filing !== 'none') {
      confirm(r.filingConfirmed,'신고가산세 유형·감면 없음·기부과 및 경합 없음');
      out.penalty_type = {ordinary:'일반무신고',under:'과소신고',fraud:'부정무신고'}[r.filing];
      out.filing_penalty_context = {filing_tax_base:money(r.filingBase,'신고가산세 대상 본세'),ordinary_domestic_case_confirmed:r.filing!=='fraud',no_filing_relief_confirmed:true,no_prior_filing_penalty_confirmed:true,no_concurrent_penalty_confirmed:true};
      if (r.filing === 'fraud') out.filing_penalty_context.fraudulent_domestic_nonfiling_confirmed = true;
    }
  }
  return out;
}

function CGTReviewedInputs({value,onChange}) {
  const r=value || {};
  const cross = r.scope === 'mixed' && (r.parts || []).some(p=>p.kind==='대토보상') && (r.parts || []).some(p=>(p.kind || '').startsWith('수용'));
  const set=(k,v)=>{ const n={...r,[k]:v}; if (!k.endsWith('Confirmed')) Object.keys(n).filter(x=>x.endsWith('Confirmed')).forEach(x=>delete n[x]); onChange(n); };
  const field=(key,label,type='text')=><label style={{display:'block',margin:'12px 0'}}>{label}<input className="jt-report-q__input" type={type} inputMode={type==='text'?'numeric':undefined} value={r[key] || ''} onChange={e=>set(key,e.target.value)} /></label>;
  const check=(key,label)=><label style={{display:'block',margin:'12px 0',lineHeight:1.6}}><input type="checkbox" checked={r[key]===true} onChange={e=>set(key,e.target.checked)} /> {label}</label>;
  const select=(key,label,opts)=><label style={{display:'block',margin:'12px 0'}}>{label}<select className="jt-report-q__input" value={r[key] || ''} onChange={e=>set(key,e.target.value)}><option value="">선택해 주세요</option>{opts.map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>;
  const kinds=['수용현금','수용채권','수용채권3년','수용채권5년','대토보상','감면없음'];
  const rowChange=(key,i,k,v)=>set(key,(r[key] || []).map((row,j)=>i===j?{...row,[k]:v}:row));
  return <div>
    <p>해당하는 항목만 켜세요. 금액은 원 단위이며, 모르는 사실은 확인으로 표시하지 마세요. 입력을 바꾸면 검토 확인이 해제됩니다.</p>
    {check('costLedgerEnabled','원가·경비 명세와 항목별 지분 입력')}
    {r.costLedgerEnabled && <fieldset><legend>원가·경비 원자료</legend><p>1999년 이후 취득한 일반 토지·상가를 2년 이상 보유하고 2018-04-01~2026-10-27 양도한 단일 거래입니다. 앞 단계 취득가액은 매입 기본가액(자가건설은 0원), 필요경비 합계는 0원으로 입력하세요. 종전 매도인의 세금은 약정·실제 지급을 확인한 본세만 입력합니다. 현재 양도에 따른 본인 세금·포괄 기타 가산·감가상각·특례 결합은 별도 검토가 필요합니다. 자본적지출은 취득 후 2016-02-17 이후분만 받습니다.</p>
      {select('ledgerMethod','원가 방식',[['purchase','매입'],['construction','자가건설']])}
      {field('ledgerNumerator','양도 지분 분자')}{field('ledgerDenominator','양도 지분 분모')}
      {select('ledgerSaleBasis','앞 단계 양도가액 기준',[['whole','전체 재산 금액'],['transferred','이미 양도 지분에 귀속된 금액']])}
      {select('ledgerBaseBasis','앞 단계 취득가액 기준',[['whole','전체 재산 금액'],['transferred','이미 양도 지분에 귀속된 금액']])}
      {field('ledgerSource','원가·귀속 검토 자료명')}
      {(r.ledgerRows||[]).map((v,i)=><fieldset key={i}><legend>{i+1}번 비용</legend>
        <label>비용 항목<select value={v.category||''} onChange={e=>rowChange('ledgerRows',i,'category',e.target.value)}><option value="">선택</option>{CGT_COST_ITEMS.map(([k,t])=><option key={k} value={k}>{t}</option>)}</select></label>
        {[['amount','지출액 (원)'],['deducted','이미 소득금액에서 공제한 쟁송비 (없으면 0)'],['paid','지출일 (YYYY-MM-DD)'],['source','증빙 식별명']].map(([k,t])=><label key={k} style={{display:'block'}}>{t}<input value={v[k]??''} onChange={e=>rowChange('ledgerRows',i,k,e.target.value)}/></label>)}
        <label>비용 금액 기준<select value={v.basis||''} onChange={e=>rowChange('ledgerRows',i,'basis',e.target.value)}><option value="">선택</option><option value="whole">전체 재산 금액</option><option value="transferred">이미 양도 지분 귀속액</option></select></label>
        <label>기본 취득가액에 이미 포함<select value={v.included||''} onChange={e=>rowChange('ledgerRows',i,'included',e.target.value)}><option value="">선택</option><option value="yes">예 (추가 공제 안 함)</option><option value="no">아니오</option></select></label>
        {v.category==='statutory_bond_loss'&&<><label>채권 매수인이 법정 금융기관<select value={v.institution||''} onChange={e=>rowChange('ledgerRows',i,'institution',e.target.value)}><option value="">선택</option><option value="yes">예</option><option value="no">아니오</option></select></label><label>동일일 금융기관 매각차손 (원)<input value={v.cap??''} onChange={e=>rowChange('ledgerRows',i,'cap',e.target.value)}/></label></>}
        {v.category==='contract_price_interest'&&<label><input type="checkbox" checked={v.interestConfirmed===true} onChange={e=>rowChange('ledgerRows',i,'interestConfirmed',e.target.checked)}/>당초 약정 거래대가에 포함된 이자이며 지급기일 지연이자가 아닙니다</label>}
        {v.category==='buyer_paid_seller_cgt'&&<fieldset><legend>종전 매도인의 세금 부담 약정</legend><p>본인이 이 재산을 취득할 당시 부담한 종전 매도인의 세금입니다. 이미 기본 취득가액에 포함했다면 위에서 ‘예’를 선택하세요.</p>
          {[['sellerCgtContractDate','세금 부담 약정일 (YYYY-MM-DD)'],['sellerCgtContractSource','세금 부담 약정 증빙'],['sellerCgtPaymentSource','실제 지급 증빙']].map(([k,t])=><label key={k} style={{display:'block'}}>{t}<input value={v[k]||''} onChange={e=>rowChange('ledgerRows',i,k,e.target.value)}/></label>)}
          {[['sellerCgtAgreedConfirmed','취득 당시 약정한 거래대가에 포함된 부담액입니다'],['sellerCgtPaidConfirmed','약정한 금액을 실제 지급했습니다'],['sellerCgtConditionalConfirmed','약정과 무관하게 무조건 대신 납부한 금액이 아닙니다'],['sellerCgtPrincipalConfirmed','지방소득세·가산세를 제외한 국세 양도소득세 본세입니다'],['sellerCgtAssetConfirmed','이번 양도 자산과 같은 재산의 종전 매도인 세금입니다']].map(([k,t])=><label key={k} style={{display:'block'}}><input type="checkbox" checked={v[k]===true} onChange={e=>rowChange('ledgerRows',i,k,e.target.checked)}/>{t}</label>)}
        </fieldset>}
        {v.category==='donated_road_land_cost'&&<label><input type="checkbox" checked={v.roadConfirmed===true} onChange={e=>rowChange('ledgerRows',i,'roadConfirmed',e.target.checked)}/>자기 토지에 신설한 도로를 국가·지자체에 무상공여했고 도로 토지의 원래 취득가액입니다</label>}
        <button type="button" onClick={()=>set('ledgerRows',r.ledgerRows.filter((_,j)=>i!==j))}>비용 {i+1} 삭제</button>
      </fieldset>)}
      <button type="button" disabled={(r.ledgerRows||[]).length>=60} onClick={()=>set('ledgerRows',[...(r.ledgerRows||[]),{}])}>비용 행 추가</button>
      {check('ledgerOrdinaryConfirmed','국내 거주자·등기 일반 단일양도·2년 이상 보유·사업용이며 비과세·감면·특례·다른 양도가 없습니다')}
      {check('ledgerQualifiedConfirmed','각 비용의 실제 지출 증빙과 항목별 공제 요건을 검토했습니다 (명칭만으로 적격 판정하지 않음)')}
      {check('ledgerAdjustmentsConfirmed','보유지분 내 귀속·기공제·중복 포함을 확인했고 감가상각 등 추가 세무조정이 없습니다')}
      {(r.ledgerRows||[]).some(v=>v.category==='statutory_bond_loss')&&check('ledgerBondConfirmed','국민주택채권·토지개발채권의 법정 의무매입 및 만기 전 양도를 확인했습니다')}
    </fieldset>}
    {check('sangsaengEnabled','자격을 확인한 상생임대주택 특례')}
    {r.sangsaengEnabled && <fieldset><legend>상생임대 자격과 실제 거주</legend>{select('sangsaengResidence','실제 거주 여부',[['none','전혀 거주하지 않음 — 확인 완료'],['actual','실제 거주함 — 앞 단계 날짜 사용']])}{check('sangsaengConfirmed','임대차 자료와 적용시점에 따라 상생임대 특례 자격을 검토했습니다')}<p>거주 요건 면제와 실제 거주기간 공제는 다릅니다. 실제 거주기간을 임의로 늘리지 않습니다.</p></fieldset>}
    {check('expensesEnabled','필요경비를 항목별로 입력')}
    {r.expensesEnabled && <fieldset><legend>필요경비 상세</legend><p>앞 단계의 필요경비 합계는 0원으로 두세요. 양도분에 귀속되는 적격 비용만 입력하며, 없는 항목도 0원을 직접 입력하세요.</p>{['취득세','등기비','법무사비','취득중개비','양도중개비','자본적지출','기타비용'].map(k=><React.Fragment key={k}>{field('expense_'+k,k+' (원)')}</React.Fragment>)}{check('expensesConfirmed','적격 증빙·양도분 귀속을 검토했고 취득가액 또는 다른 비용에 중복 포함하지 않았습니다')}</fieldset>}
    {check('depreciationEnabled','일반 상가의 감가상각비 누계 반영')}
    {r.depreciationEnabled && <fieldset><legend>감가상각비 조정</legend>{field('depreciation','사업소득 필요경비에 산입한 또는 산입할 감가상각비 누계 (원)')}{check('depreciationConfirmed','입력 취득가액은 감가상각비 차감 전 금액이며, 양도분에 귀속되는 산입 누계를 확인했습니다')}<p>이미 차감한 취득가액을 다시 조정하지 마세요. 증여·환산취득가·감면·가산세 결합은 이 화면에서 제외합니다.</p></fieldset>}
    {r.convertedEnabled && <fieldset><legend>환산취득가 확인 자료</legend>{field('convertedAcq','취득 시 기준시가 (원)')}{field('convertedTransfer','양도 시 기준시가 (원)')}{select('convertedExpense','필요경비 방식',[['estimate','개산공제'],['actual','확인한 실제 필요경비 (기존 필요경비 입력칸 사용)']])}{['convertedAcqSource','convertedTransferSource','convertedNote'].map((key,i)=><label key={key} style={{display:'block'}}>{['취득 시 기준시가 출처','양도 시 기준시가 출처','실가·매매사례·감정가를 순서대로 적용할 수 없는 이유'][i]}<textarea value={r[key]||''} maxLength={1000} onChange={e=>set(key,e.target.value)}/></label>)}{check('convertedConfirmed','실가·매매사례·감정가 적용 불가를 검토했고, 최초고시 전 취득·특수처분이 없고 보유 중 신규고시가 있으며 기준시가의 귀속과 별도 조정 불필요를 확인했습니다')}</fieldset>}
    {check('giftEnabled','배우자에게 증여받은 자산의 이월과세 검토')}
    {r.giftEnabled && <fieldset><legend>배우자 증여 원자료</legend>{field('giftDate','증여일','date')}{field('donorDate','증여자의 원래 취득일','date')}{field('donorCost','증여자의 실제 취득가액 (원)')}{field('giftTax','증여세 산출세액 (원, 납부액 아님·0원도 직접 입력)')}{check('giftConfirmed','배우자 관계·증빙·원가 완전성을 검토했습니다')}<p>연도·주택 수·보유기간·증여세액에 따라 지원 범위를 판단합니다.</p>
      {Number(r.giftTax)>0&&<fieldset><legend>증여세 상당액 계산 자료</legend><p>2022~2026년 일반 상가·배우자 단일 무상증여·양쪽 보유기간 2년 이상 경로입니다. 산출세액은 공제·기납부를 차감한 납부액과 다릅니다. 현재 과세건에 합산된 과거 증여도 함께 입력하세요.</p>
        {field('giftAssessment','증여세 과세건 식별명')}{field('giftV47','증여세 과세가액 (원)')}{field('giftTarget','양도 자산 식별명')}
        {(r.giftAssets||[]).map((v,i)=><fieldset key={i}><legend>현재 증여재산 {i+1}</legend><label>현재 자산 식별명<input value={v.ref||''} onChange={e=>rowChange('giftAssets',i,'ref',e.target.value)}/></label><label>현재 자산 과세가액 (원)<input value={v.amount??''} onChange={e=>rowChange('giftAssets',i,'amount',e.target.value)}/></label><button type="button" onClick={()=>set('giftAssets',r.giftAssets.filter((_,j)=>i!==j))}>현재 재산 {i+1} 삭제</button></fieldset>)}
        <button type="button" onClick={()=>set('giftAssets',[...(r.giftAssets||[]),{}])}>현재 증여재산 추가</button>
        {select('giftPriorMode','과거 증여 합산 여부',[['none','합산 없음 — 확인 완료'],['list','합산 있음 — 명세 입력']])}
        {r.giftPriorMode==='list'&&<>{(r.giftPrior||[]).map((v,i)=><fieldset key={i}><legend>과거 합산 증여 {i+1}</legend><label>과거 증여 식별명<input value={v.ref||''} onChange={e=>rowChange('giftPrior',i,'ref',e.target.value)}/></label><label>과거 증여일<input type="date" value={v.date||''} onChange={e=>rowChange('giftPrior',i,'date',e.target.value)}/></label><label>과거 합산 과세가액 (원)<input value={v.amount??''} onChange={e=>rowChange('giftPrior',i,'amount',e.target.value)}/></label><button type="button" onClick={()=>set('giftPrior',r.giftPrior.filter((_,j)=>i!==j))}>과거 증여 {i+1} 삭제</button></fieldset>)}<button type="button" onClick={()=>set('giftPrior',[...(r.giftPrior||[]),{}])}>과거 합산 증여 추가</button></>}
        {check('giftDifferentExpenses','이월과세 적용·미적용 갈래의 적격 경비가 서로 다릅니다')}{r.giftDifferentExpenses&&<fieldset><legend>갈래별 실제 적격 경비 (증여세 상당액 제외)</legend>{field('giftCarryExpenses','적용 갈래 경비 (원)')}{field('giftNoncarryExpenses','미적용 갈래 경비 (원)')}{field('giftCarrySource','적용 갈래 경비 근거')}{field('giftNoncarrySource','미적용 갈래 경비 근거')}{check('giftBranchCompleteConfirmed','양쪽 경비의 적격·취득가액과의 비중복을 확인했습니다')}{check('giftTaxExcludedConfirmed','입력 경비에 증여세 상당액을 넣지 않았습니다')}<p>앞의 필요경비는 미적용 갈래 금액과 같아야 합니다. 증여세 상당액은 적용 갈래에만 엔진이 한 번 더합니다.</p></fieldset>}{field('giftReviewSource','증여세 검토 자료명')}{CGT_GIFT_REVIEWS.filter(([key])=>!r.giftDifferentExpenses||key!=='same_expenses_apply_to_both_branches').map(([key,label])=><React.Fragment key={key}>{check('gift_'+key+'Confirmed',label)}</React.Fragment>)}
      </fieldset>}
    </fieldset>}
    {check('reliefEnabled','토지 양도소득세 감면 신청')}
    {r.reliefEnabled && <fieldset><legend>감면 요건과 한도 이력</legend>
      {select('reliefType','감면 종류',['자경농지','축사업용',...kinds.filter(k=>k!=='감면없음')].map(k=>[k,k]))}
      {select('scope','감면 대상 범위',[['full','전체 소득·단일 감면'],['partial','일부 감면소득'],['mixed','동일 자산의 혼합보상']])}
      {r.scope==='partial' && field('eligibleIncome','장기보유특별공제 후·기본공제 전 감면소득 (원)')}
      {r.scope==='mixed' && <div><p>감면 제외분까지 포함하며, 보상액 합계는 양도가액과 같아야 합니다.</p>{(r.parts || []).map((p,i)=><fieldset key={i}><legend>보상 {i+1}</legend><label>보상 종류<select value={p.kind || ''} onChange={e=>rowChange('parts',i,'kind',e.target.value)}><option value="">선택</option>{kinds.map(k=><option key={k}>{k}</option>)}</select></label><label>보상액 (원)<input inputMode="numeric" value={p.amount || ''} onChange={e=>rowChange('parts',i,'amount',e.target.value)} /></label><button type="button" onClick={()=>set('parts',r.parts.filter((_,j)=>j!==i))}>보상 {i+1} 삭제</button></fieldset>)}<button type="button" onClick={()=>set('parts',[...(r.parts || []),{}])}>보상명세 추가</button>{check('sameAssetConfirmed','같은 자산의 전체 보상명세임을 확인했습니다')}</div>}
      {cross && <fieldset><legend>77조·77조의2 조문별 배분</legend>
        <p>수용 감면과 대토 감면 양쪽의 자격·신청 및 배분을 검토한 값을 입력하세요. 입력 순서는 적용 우선순위가 아닙니다.</p>
        {select('deductionMode','잔여 기본공제 배분',[['reviewed','검토한 조문별 배분비 입력'],['unique','금액상 유일한 경우만 엔진에서 계산']])}
        {r.deductionMode==='reviewed' && <>{field('weight77','77조 기본공제 배분비 (0 이상 정수)')}{field('weight772','77조의2 기본공제 배분비 (0 이상 정수)')}<p>예: 검토 결과 동일 비율이면 1과 1을 입력합니다. 비율을 모르면 임의로 입력하지 마세요.</p></>}
        {r.deductionMode==='unique' && <p>기본공제 잔여가 0이거나 감면소득 전액이 공제되는 경우만 계산합니다. 여러 배분이 가능하면 입력 보완을 요청합니다.</p>}
        {select('capMode','공통한도 적용 후 감면액',[['auto','배분 없이 확정 가능한 경우만 계산'],['reviewed','검토한 조문별 감면액 입력']])}
        {r.capMode==='reviewed' && <>{field('cap77','77조 한도 적용 후 실제 감면액 (원)')}{field('cap772','77조의2 한도 적용 후 실제 감면액 (원)')}</>}
        {check('allocationConfirmed','양쪽 조문의 자격·신청과 기본공제·한도 배분을 세무 검토로 확인했습니다')}
      </fieldset>}
      {((r.reliefType || '').startsWith('수용') || cross) && select('ruralExempt','77조 수용 부분의 농어촌특별세 비과세 요건' ,[['yes','해당함 — 확인 완료'],['no','해당하지 않음 — 확인 완료']])}
      {select('historyMode','같은 해 및 직전 4개 과세기간의 감면 이력',[['none','이력 없음 — 확인 완료'],['list','이력 있음 — 아래 입력']])}
      {r.historyMode==='list' && <div>{(r.history || []).map((h,i)=><fieldset key={i}><legend>감면 이력 {i+1}</legend><label>양도일<input type="date" value={h.date || ''} onChange={e=>rowChange('history',i,'date',e.target.value)} /></label><label>조세특례제한법 조문<select value={h.article || ''} onChange={e=>rowChange('history',i,'article',e.target.value)}><option value="">선택</option>{['33','43','66','67','68','69','69의2','69의3','69의4','70','77','77의2','77의3','85의10','부칙6538_29'].map(k=><option key={k} value={k}>{k==='부칙6538_29'?'법률 제6538호 부칙 제29조':k}</option>)}</select></label>{h.article==='77의3' && <label>실제 감면 적용일 (양도일과 별도)<input type="date" value={h.appliedDate || ''} onChange={e=>rowChange('history',i,'appliedDate',e.target.value)} /></label>}<label>한도 적용 후 감면 국세액 (원)<input inputMode="numeric" value={h.amount || ''} onChange={e=>rowChange('history',i,'amount',e.target.value)} /></label><button type="button" onClick={()=>set('history',r.history.filter((_,j)=>i!==j))}>이력 {i+1} 삭제</button></fieldset>)}<button type="button" onClick={()=>set('history',[...(r.history || []),{}])}>감면 이력 추가</button><p>목록에 없는 과거 감면은 별도 검토가 필요합니다.</p></div>}
      {check('eligibleConfirmed','선택한 감면의 법정 자격·신청 요건을 검토했습니다')}{check('historyConfirmed','해당 기간의 감면 이력을 빠짐없이 확인했습니다')}{check('noSplitConfirmed','분할·지분양도 의제 적용 대상이 아님을 확인했습니다')}
    </fieldset>}
    {check('lateEnabled','신고·납부지연 가산세 계산')}
    {r.lateEnabled && <fieldset><legend>실제 납부 자료</legend>{field('unpaid','미납 양도소득세 본세 (원, 지방세·농특세 제외)')}{field('due','법정 납부기한','date')}{field('paid','실제 납부일','date')}{select('filing','신고가산세 구분',[['none','납부지연만 계산'],['ordinary','일반 무신고'],['under','일반 과소신고'],['fraud','국내 부정 무신고 — 별도 검토 완료']])}{r.filing && r.filing!=='none' && <>{field('filingBase','신고가산세 대상 본세 (원)')}{check('filingConfirmed','신고유형 및 가산세 감면·중복 부과·경합이 없음을 검토했습니다')}</>}{check('lateConfirmed','고지 전 일정 미납원금이며 분납·중간납부·유예·면제·초과환급·이자상당액이 없음을 확인했습니다')}{r.reliefEnabled && check('ruralPaidConfirmed','농특세가 발생하는 경우, 전액을 법정기한 내 신고·납부했습니다')}<p>입력한 기한이 엔진의 법정기한과 다르면 계산을 중단합니다. 지방세 가산세는 포함하지 않습니다.</p></fieldset>}
  </div>;
}


const CGT_QS = [
  {
    id: 'assetType',
    section: '어떤 집을 파나요',
    q: '무엇을 파시려고 하나요?',
    sub: '주택은 세대 전체(본인·배우자·같은 세대원)가 가진 집의 수로 골라 주세요. 비과세·중과는 이 채수로 자동 판정됩니다.',
    opts: [
      ['house_1', '주택 — 1채', '세대 전체가 집 1채 (1세대1주택 비과세 가능성)'],
      ['house_2', '주택 — 2채', '세대 전체가 집 2채'],
      ['house_3', '주택 — 3채 이상', '세대 전체가 집 3채 이상'],
      ['presale', '분양권', '아직 다 안 지어진 새 아파트를 분양받을 권리'],
      ['occupancy_orig', '입주권 (원조합원)', '원래 갖고 있던 내 집·땅이 재개발되며 새 아파트 받을 권리로 바뀐 경우'],
      ['occupancy_succ', '입주권 (승계취득)', '그 입주권을 다른 사람에게서 사 온 경우'],
      ['replacement', '대체주택 (재개발 중 거주용)', '내 집이 재개발되는 동안 살려고 산 다른 집을 파는 경우'],
      ['commercial', '상가·업무용 오피스텔·토지 (비주택)', '집이 아닌 부동산 (비과세 없음) · 실제 살던 주거용 오피스텔은 위의 「주택」으로 선택하세요'],
    ],
  },
  {
    id: 'nonHouseType',
    section: '어떤 집을 파나요',
    q: '어떤 비주택인가요?',
    sub: '비주택은 1세대1주택 비과세가 없고 기본세율·표1 장기보유공제가 적용됩니다.',
    showIf: (a) => a.assetType === 'commercial',
    opts: [
      ['building', '상가·사무실·업무용 오피스텔·건물', '기본세율 · 표1 장특(연 2%·최대 30%)'],
      ['land', '토지·나대지', '기본세율 · 비사업용이면 +10%p 중과(별도 확인)'],
    ],
  },
  {
    id: 'landUse',
    section: '어떤 집을 파나요',
    q: '이 토지를 어떻게 사용해 오셨나요?',
    sub: '세법 용어로 판단하지 마시고, 실제 사용한 사실만 골라 주세요. 답을 바탕으로 비사업용 토지 중과(+10%p) 여부를 계산에 반영합니다.',
    showIf: (a) => a.assetType === 'commercial' && a.nonHouseType === 'land',
    opts: [
      ['business', '직접 농사·축산을 지었거나(인근 거주+자경), 사업장·공장 부지로 계속 썼다', '사업용 토지 — 기본세율'],
      ['non_business', '빈 땅(나대지)·별장 부지였거나 · 멀리 살아 직접 농사 안 지음 · 남에게 빌려줌', '비사업용 토지 — 기본세율 +10%p 중과'],
      ['unsure', '잘 모르겠다 / 시기마다 섞여 있다', '정확한 판정을 위해 우선 비사업용(+10%p)으로 보수 계산 · 상담 권장'],
    ],
  },
  // ───────── 취득 시 정보 ─────────
  {
    id: 'acquiredDate',
    section: '취득 시 정보',
    q: '언제 취득했나요? (잔금일 또는 등기접수일)',
    sub: '보유기간·장기보유특별공제·2년 비과세 요건을 정확히 계산합니다. 보통 잔금 치른 날(잔금일)을 입력하세요 — 등기를 더 먼저 했다면 등기접수일을 입력합니다. 숫자 8자리로 입력하면 자동 정리됩니다 (예: 20180315 → 2018-03-15).',
    date: true,
  },
  {id:'costMethod',section:'취득가액 방식',q:'취득가액 계산 방식을 선택하세요.',showIf:a=>a.assetType==='commercial',opts:[['actual','실제 취득가액','증빙으로 확인한 금액'],['converted','환산취득가','실가·매매사례·감정가 적용 불가 검토 필요']]},
  {
    id: 'acquired', showIf:a=>!(a.assetType==='commercial'&&a.costMethod==='converted'),
    section: '취득 시 정보',
    q: '얼마에 취득했나요? (취득가 · 원)',
    sub: '증빙으로 확인한 실제 취득가액을 입력하세요. 일반 토지·상가에서 실가를 확인할 수 없으면 앞의 환산취득가 방식을 선택하고 검토 자료를 입력하세요.',
    numeric: true,
    placeholder: '예: 500,000,000',
  },
  {
    id: 'expenses',
    section: '취득 시 정보',
    q: '필요경비가 있나요? (선택 — 없으면 비워두기)',
    sub: '취득 시 낸 취득세·법무사비·중개수수료와, 자본적지출(샷시·발코니 확장·보일러 교체 등 가치를 높인 공사비)을 합산. 영수증·계약서로 입증 가능한 금액만. 도배·장판·수리비 등 단순 수선비는 제외됩니다.',
    numeric: true,
    optional: true,
    placeholder: '예: 30,000,000 (없으면 0)',
  },
  // ───────── 양도 시 정보 ─────────
  {
    id: 'transferDate',
    section: '양도 시 정보',
    q: '언제 파시나요? (양도일 · 매도 잔금·등기일 · 오늘로 채워둠)',
    sub: '⚠️ 파는 날짜가 세금을 크게 좌우합니다 — 집을 여러 채 가진 분에게 세금을 더 매기는 규정이 2026.5.10부터 다시 적용되어, 같은 2주택도 그 전후로 세금이 크게 달라집니다. 실제 매도 예정일로 바꿔 비교해 보세요. (예: 20260815)',
    date: true,
    optional: true,
    allowFuture: true,
  },
  {id:'historicalOrdinary',section:'과거 주택 양도 확인',q:'일시적 2주택·상속주택 등 비과세·감면 특례가 없는 일반 양도인가요?',sub:'2018~2021년 일반 다주택 계산에 필요한 확인입니다. 특례가 있거나 모르면 세액을 확정하지 않습니다.',showIf:a=>['house_2','house_3'].includes(a.assetType) && a.transferDate>='2018-01-01' && a.transferDate<'2022-01-01',opts:[['yes','네, 특례가 없는 일반 양도입니다',''],['no','특례가 있거나 확인이 필요합니다','']]},
  {
    id: 'sold',
    section: '양도 시 정보',
    q: '얼마에 파시나요? (양도가·예상 매도가 · 원)',
    sub: '아직 안 파셨다면 받고 싶은 예상 가격을 적어도 됩니다. 숫자를 바꿔 가며 세금을 비교해 볼 수 있어요. 숫자만 입력. ⚠️ 부부·가족 공동명의(지분 소유)라도 본인 지분이 아니라 「집 전체 양도가」를 넣으세요 — 12억 비과세·안분 판정은 집 전체 가격 기준입니다(지분 양도는 상담 권장).',
    numeric: true,
    placeholder: '예: 900,000,000',
  },
  // ───────── 거주 정보 ─────────
  {
    id: 'moveInDate',
    section: '거주 정보',
    q: '언제 전입했나요? (실거주 시작일 · 선택)',
    sub: '1세대 1주택 거주기간 공제용. 대체주택은 「1년 이상 거주」가 비과세 필수 요건이라 전입일을 꼭 입력하세요(시행령 §156의2⑤). 전입신고 후 실제 거주를 시작한 날. 거주하지 않았으면 비워두세요.',
    date: true,
    optional: true,
    showIf: (a) => a.assetType === 'house_1' || a.assetType === 'house_2' || a.assetType === 'house_3' || a.assetType === 'replacement',
  },
  // ───────── 주택 상황 ─────────
  {
    id: 'adjustedZone',
    section: '주택 상황',
    q: '양도 대상은 조정대상지역 소재 주택입니까?',
    sub: '조정대상지역은 집값 과열을 막으려 정부가 따로 지정한 지역으로, 여기 집을 여러 채 가진 분이 팔면 세금이 더 무겁습니다. 지역 지정은 바뀔 수 있으므로 실제 양도일 당시 국토교통부 지정·해제 공고로 확인하세요. 취득 당시 지정 여부는 다음 문항에서 따로 확인합니다. ※ 「예」를 고르면 1세대1주택 비과세에 거주 2년 요건(시행령 §154①)을 보수적으로 적용합니다. 다만 이 요건은 「취득 당시」 조정대상지역이었는지로 결정되며, 취득 당시 비조정지역이었다면(나중에 조정지역으로 지정) 거주요건이 면제되어 비과세될 수 있습니다 — 이 경우 전입일을 입력하시거나 상담으로 확인하세요.',
    showIf: (a) => a.assetType === 'house_1' || a.assetType === 'house_2' || a.assetType === 'house_3',
    opts: [
      ['yes', '네, 조정대상지역입니다', '다주택자 중과세율 적용 대상'],
      ['no', '아니오, 비조정지역입니다', '중과 없음 (기본세율)'],
    ],
  },
  /* ★ 1세대1주택 비과세의 «거주 2년» 요건은 «취득 당시» 조정대상지역이었는지로 갈린다
     (소득세법 시행령 §154①). 현재 지정 여부가 아니다.
     종전엔 현재 지역 답 하나를 취득 당시 값으로도 그대로 써서(`regulated_at_acquisition`),
     취득 당시 비조정이었던 사람에게 거주요건을 씌워 «비과세인데 세금이 나오는» 결과를
     엔진·폴백 양쪽에 만들었다 (260806 Codex A P0). 사실을 따로 묻는다. */
  {
    id: 'acqAdjustedZone',
    section: '주택 상황',
    q: '그 집을 «살 때» 조정대상지역이었나요?',
    sub: '1세대 1주택 비과세에서 「거주 2년」을 요구하는지는 **살 때** 조정대상지역이었는지로 정해집니다(시행령 §154①). 파는 시점 기준이 아닙니다. 2017년 8월 3일 이후에 조정대상지역에서 산 집이면 보유 2년만으로는 부족하고 거주도 2년을 채워야 비과세됩니다. 반대로 살 때는 비조정지역이었다가 나중에 조정지역이 된 경우에는 거주요건이 없습니다.',
    /* ⚠️ «현재» 조정지역일 때만 물으면, 살 때는 조정이었다가 지금 해제된 집을 놓친다.
       그러면 거주요건이 «있는데» 없는 것으로 계산돼 비과세가 잘못 나온다 (260806 Codex R2 P0).
       현재 지정 여부와 무관하게 주택이면 항상 묻는다. */
    showIf: (a) => a.assetType === 'house_1' || a.assetType === 'house_2' || a.assetType === 'house_3',
    opts: [
      ['yes', '네 — 살 때 조정대상지역이었습니다', '보유 2년 + 거주 2년 모두 필요'],
      ['no', '아니오 / 2017.8.3. 이전에 샀습니다', '보유 2년이면 비과세 (거주요건 없음)'],
      ['unsure', '잘 모르겠습니다', '보수적으로 «거주요건 있음»으로 계산합니다'],
    ],
  },
  {
    id: 'otherHouseSource',
    section: '주택 상황',
    q: '지금 파는 집 말고, 보유 중인 다른 집은 어떻게 갖게 되었나요?',
    sub: '비과세 특례(일시적 2주택·상속주택)는 세법 용어를 몰라도 사실관계로 자동 판정됩니다. 편하게 사실만 골라 주세요.',
    showIf: (a) => a.assetType === 'house_2',
    opts: [
      ['bought', '직접 매수·분양 등으로 취득', '이사·갈아타기 포함 — 취득일로 일시적 2주택 자동 판정'],
      ['inherited', '상속·증여로 받음', '상속주택 특례 자동 판정'],
    ],
  },
  {
    id: 'newHouseDate',
    section: '주택 상황',
    q: '그 다른 집은 언제 취득했나요? (취득일)',
    sub: '지금 파는 집과 다른 집의 취득 시점만으로 일시적 2주택 비과세 여부를 자동으로 판정합니다. 모르면 비워두세요. (예: 20240601)',
    date: true,
    optional: true,
    showIf: (a) => a.assetType === 'house_2' && a.otherHouseSource === 'bought',
  },
  /* 261004: 일시적 2주택 «두 집 모두 조정대상지역» 문항. 2026-08-04 이후 취득한 새 집에서만 묻는다.
     표시 조건은 cgtTemp2Visible 한 곳이고, 요청 변환(mapAnswersToTransfer)·기한 연수(cgtTemp2Years)도 같은 함수를 쓴다. */
  {
    id: 'temp2Zone',
    section: '주택 상황',
    q: '새 집을 살 때, 지금 파는 집과 새 집이 「둘 다」 조정대상지역에 있었나요?',
    sub: '2026년 10월 1일부터, 종전 주택이 조정대상지역에 있는 상태에서 조정대상지역의 새 주택을 취득한 경우에는 종전 주택을 새 집 취득일부터 2년 안에 팔아야 일시적 2주택 비과세를 받습니다(그 밖에는 3년, 소득세법 시행령 §155①). 2026년 8월 3일 이전에 새 집을 계약하고 계약금을 낸 경우에는 종전대로 3년입니다(같은 영 부칙 제36737호 §2②). 조정대상지역으로 공고되기 전에 새 집을 취득했거나 계약금을 낸 경우에도 3년입니다(§155①1호). 조정대상지역 여부는 새 집 취득일 기준입니다. 모르면 「모름」을 고르세요 — 2년이 지난 양도는 과세로 계산하고, 결과 화면에서 그 전제를 알려 드립니다.',
    showIf: (a) => cgtTemp2Visible(a),
    opts: [
      ['yes', '네, 둘 다 조정대상지역', '2년 안에 양도'],
      ['no', '아니오', '3년 안에 양도'],
      ['contract', '2026년 8월 3일 이전 또는 조정대상지역 공고일 이전에 계약하고 계약금을 냈습니다', '종전대로 3년'],
      ['unknown', '모름', '2년 기준으로 계산'],
    ],
  },
  {
    id: 'inheritanceDate',
    section: '주택 상황',
    q: '다른 집을 언제 상속받았나요? (상속개시일 · 보통 사망일)',
    sub: '상속주택 비과세는 「상속받기 전부터 보유하던 집」을 팔 때만 적용됩니다(소령 §155②: 일반주택=상속개시 당시 보유한 주택). 입력하신 「파는 집 취득일」과 비교해 자동 판정합니다. 모르면 비워두세요. (예: 20200315)',
    date: true,
    optional: true,
    showIf: (a) => a.assetType === 'house_2' && a.otherHouseSource === 'inherited',
  },
  // ───────── 주택+입주권/분양권 동시보유 (§89② 일시적 특례) ─────────
  {
    id: 'houseConcurrentRight',
    section: '함께 보유한 권리',
    q: '이 집을 파는 지금, 조합원입주권이나 분양권을 함께 보유하고 계신가요?',
    sub: '집과 입주권(또는 분양권)을 함께 가진 채 그 집을 팔면, 1세대1주택 비과세가 원칙적으로 막힙니다(소법 §89②). 다만 「일시적으로」 겹친 경우(집 산 지 1년 후에 권리를 얻고, 권리 얻은 날부터 3년 안에 집을 팖)에는 비과세됩니다(시행령 §156의2③·§156의3②). 세법 판단은 마시고 사실만 골라 주세요.',
    showIf: (a) => a.assetType === 'house_1',
    opts: [
      ['none', '아니오 — 입주권·분양권 없음', '일반 1세대1주택 비과세 판정'],
      ['occupancy', '네 — 조합원입주권을 함께 보유', '§89② 적용 — 일시적 요건 자동 판정(시행령 §156의2③)'],
      ['presale', '네 — 분양권을 함께 보유', '§89② 적용 — 일시적 요건 자동 판정(시행령 §156의3②)'],
    ],
  },
  {
    id: 'houseRightAcqDate',
    section: '함께 보유한 권리',
    q: '그 입주권(또는 분양권)을 언제 취득하셨나요?',
    sub: '입주권은 「관리처분계획 인가일」, 분양권은 「분양계약일」을 넣으세요. 지금 파는 집을 산 지 1년이 지난 뒤에 이 권리를 얻었고, 권리 얻은 날부터 3년 안에 집을 팔면 일시적 특례로 비과세됩니다(시행령 §156의2③·§156의3②). 날짜만 넣으면 자동 판정합니다. 모르면 비워두면 보수적으로 과세 계산합니다. (예: 20240601)',
    date: true,
    optional: true,
    showIf: (a) => a.assetType === 'house_1' && (a.houseConcurrentRight === 'occupancy' || a.houseConcurrentRight === 'presale'),
  },
  // ───────── 입주권 상황 (조합원입주권 비과세 사실관계) ─────────
  {
    id: 'ipjuOtherHouse',
    section: '입주권 상황',
    q: '이 입주권 말고, 양도일 현재 보유한 다른 집이나 분양권이 있나요?',
    sub: '조합원입주권 1세대1주택 비과세는 「입주권 하나만」 보유할 때 적용됩니다(소법 §89①4호가목). 세법 판단은 하지 마시고 사실만 골라 주세요.',
    showIf: (a) => a.assetType === 'occupancy_orig',
    opts: [
      ['none', '없음 — 이 입주권 하나만 보유', '1세대1주택 비과세 1차 요건 충족(가목)'],
      ['has', '있음 — 다른 집/분양권을 함께 보유', '나목(1주택 3년내 양도) 비과세 가능 여부 추가 확인'],
    ],
  },
  {
    id: 'ipjuOtherHouseDetail',
    section: '입주권 상황',
    q: '함께 보유한 것은 정확히 어떤가요?',
    sub: '입주권 하나 + 「집 딱 1채」(분양권 없음)이고 그 집을 산 지 3년 안에 입주권을 팔면 비과세될 수 있습니다(소법 §89①4호나목). 사실만 골라 주세요.',
    showIf: (a) => a.assetType === 'occupancy_orig' && a.ipjuOtherHouse === 'has',
    opts: [
      ['one_house', '집 딱 1채만 (분양권 없음)', '나목 비과세 가능 — 그 집 취득일로 3년 판정'],
      ['multi_or_presale', '집 2채 이상 또는 분양권 보유', '나목 대상 아님 — 과세'],
    ],
  },
  {
    id: 'ipjuOtherHouseDate',
    section: '입주권 상황',
    q: '그 다른 집은 언제 취득했나요? (취득일)',
    sub: '그 집을 산 날부터 3년 이내에 입주권을 팔면 비과세입니다(소법 §89①4호나목). 취득일만 넣으면 3년 요건을 자동 판정합니다. (예: 20240601)',
    date: true,
    showIf: (a) => a.assetType === 'occupancy_orig' && a.ipjuOtherHouse === 'has' && a.ipjuOtherHouseDetail === 'one_house',
  },
  {
    id: 'ipjuFormerHouse',
    section: '입주권 상황',
    q: '재개발·재건축 전 원래 그 집에서, 2년 이상 보유(조정대상지역이었다면 2년 이상 거주)하셨나요?',
    sub: '원조합원 입주권 비과세는 「재개발 전 원래 집」이 1세대1주택 비과세 요건(2년 보유, 조정지역은 2년 거주)을 갖췄어야 합니다(소법 §89①4호·시행령 §154①). 사실만 골라 주세요.',
    showIf: (a) => a.assetType === 'occupancy_orig',
    opts: [
      ['yes', '네, 충족합니다', '비과세 요건 충족'],
      ['no', '아니오, 못 채웠습니다', '비과세 불가 (과세)'],
      ['unsure', '잘 모르겠어요', '보수적으로 과세 계산 · 상담 권장'],
    ],
  },
  {
    id: 'ipjuMgmtDate',
    section: '입주권 상황',
    q: '관리처분계획 인가일이 언제인가요? (선택 — 모르면 비워두기)',
    sub: '입주권의 장기보유특별공제는 「취득일~관리처분계획 인가일」까지만 인정됩니다(소법 §95②·시행령 §166⑤). ⚠️ 사업시행계획 인가일·착공일과는 다른 날짜입니다 — 반드시 「관리처분계획 인가(고시) 통지서」의 인가일(또는 관리처분계획서상 인가일/고시일)을 넣으세요. 인가일을 넣으면 더 정확히 계산합니다. 모르면 비워두세요. (예: 20200315)',
    date: true,
    optional: true,
    showIf: (a) => a.assetType === 'occupancy_orig',
  },
  {
    id: 'ipjuRightsValue',
    section: '입주권 상황',
    q: '권리가액이 얼마인가요? (선택 — 관리처분계획서상 「종전자산 평가액」)',
    sub: '입주권 장기보유특별공제는 「인가 전 차익」(권리가액−취득가)에만 적용됩니다(소법 §95②·시행령 §166①). 관리처분계획서·조합 통지서의 종전자산(기존 집·땅) 평가액을 넣으면 장특을 정확히 계산합니다. 모르면 비워두세요(보수적으로 계산). 청산금이 컸다면 상담을 권합니다. (예: 320,000,000)',
    numeric: true,
    optional: true,
    placeholder: '예: 320,000,000 (모르면 비움)',
    showIf: (a) => a.assetType === 'occupancy_orig' && !!a.ipjuMgmtDate,
  },
  // ───────── 대체주택 상황 (시행령 §156의2⑤) ─────────
  {
    id: 'replApprovalDate',
    section: '대체주택 상황',
    q: '재개발·재건축의 사업시행계획 인가일이 언제인가요?',
    sub: '대체주택 비과세는 「사업시행계획 인가일 이후」에 대체주택을 사야 적용됩니다(시행령 §156의2⑤1호). 내 원래 집이 들어간 재개발의 사업시행인가일을 넣어 주세요. 모르면 조합·구청 정비사업 공고(고시문)로 확인할 수 있고, 비워두면 나머지 사실로 판정 후 상담으로 확정해 드립니다. (관리처분인가일과 다릅니다 · 예: 20220115)',
    date: true,
    showIf: (a) => a.assetType === 'replacement',
  },
  {
    id: 'replCompletionDate',
    section: '대체주택 상황',
    q: '재개발 신축주택의 완공일이 언제인가요? (선택 — 아직 미완공이면 비워두기)',
    sub: '대체주택은 신축주택 「완공 전 또는 완공 후 3년 이내」에 팔아야 비과세됩니다(시행령 §156의2⑤3호). 완공일을 넣으면 기한을 자동 판정합니다. 아직 안 지어졌으면 비워두세요. (예: 20251201)',
    date: true,
    optional: true,
    showIf: (a) => a.assetType === 'replacement',
  },
  {
    id: 'reviewed', section: '감면·증여·가산세', q: '추가로 검토한 계산 조건이 있나요?', reviewed: true,
  },
  {
    id: 'context',
    section: '추가 정보',
    q: '추가로 공유하고 싶은 맥락이 있으면 적어주세요.',
    sub: '선택 사항 · 200자 이내. 취득 경위·이사·재개발 등',
    freeform: true,
  },
];

/* 상담 요청 시 담당 세무사에게 전달할 상세 — 고객 입력 전체 + 계산 결과 + 자동 분석 */
/* 차단 판정 — «렌더»가 아니라 «분석 단계»에서 쓰라고 모듈 스코프로 뺐다.
   화면에서 금액을 가려도 그 전에 AI 프롬프트가 세액을 외부로 보내고 있었다
   (260806 Codex P0). runAnalysis 가 엔진 응답 직후 이 함수로 먼저 판정하고,
   렌더도 같은 함수를 쓴다 — 규칙이 두 벌이 되면 반드시 어긋난다.
   두 층이다: ① 입력 불확정(calc.precise 와 무관) ② 엔진 값 없음(calc.precise 가 거짓이면 항상 한 건).
   261004: 이 화면에는 자체 계산식(폴백)이 없다 — 「폴백이 못 다루는 입력」을 막던 규칙은 함께 지웠다
   (엔진이 직접 계산하거나, 못 하면 ②층이 어떤 입력이든 막는다). */
function cgtFallbackGaps(answers, calc) {
  /* ── ① 엔진이 있어도 «못 메우는» 입력 — precise 여도 막는다 ──────────────
     260806 엔진 실측(POST /v1/calc/transfer, 15억 양도·8억 취득·2018 취득·1주택·거주 0년):
       regulated_at_acquisition=false → 24,845,000 (비과세)
       regulated_at_acquisition=true  → 209,970,000 (과세)   = 8.45배
     지금 「모름」은 true 로 보내진다(보수적). 방향이 «과대»라 안전해 보이지만,
     실제 비조정이었다면 비과세인 사람에게 2억을 «정밀 계산»으로 보여 주는 셈이다.
     팔지 말라는 이유가 되어 의사결정을 바꾼다 — 과소 못지않은 사고다. */
  const unknown = window.jtFallbackGaps([
    { when: answers.assetType === 'house_1' && answers.acqAdjustedZone === 'unsure',
      why: '살 때 조정대상지역이었는지 «모름» — 1세대1주택 비과세의 거주 2년 요건이 이 사실에 따라 달라집니다. 확인 전에는 현재 입력의 세액을 표시하지 않습니다. 등기부·매매계약서의 취득일과 당시 고시를 확인해 주세요.' },
  ]);
  /* ── ② 엔진 값이 없으면 어떤 입력이든 막는다 ──────────────────────────────
     이 화면에는 자체 계산식이 없으므로 «엔진이 준 금액»이 없으면 보여 줄 금액이 없다.
     사유는 «엔진이 거부했다(refused)»와 «연결하지 못했다(down·미지정)» 둘이다. */
  if (calc.precise) return unknown;
  return unknown.concat([calc.engineState === 'refused'
    ? '입력하신 조건은 이 계산기가 금액을 확정할 수 없는 경우입니다 — 세무사 확인이 필요합니다.'
    : '계산 엔진에 연결하지 못했습니다 — 연결되지 않은 상태에서는 금액을 표시하지 않습니다.']);
}

/* 상담 본문용 문장 — 결과 화면이 객체로 들고 있는 안내를 «읽히는 글»로 바꾼다. 종전에는 객체를 문자열에 그대로 이어
   붙여 본문에 「[object Object]」가 찍혔다(Codex TASK-261004-022 R2-F3). 금액은 전부 엔진이 준 값이다. */
function cgtDeadlineWarnText(w) {
  if (!w) return '';
  /* 「모름」(years 없음): 날짜와 세액은 «두 집이 모두 조정대상지역이어서 기한이 2년인 경우»의 것이다 — 조건을 붙여 적는다
     (Codex TASK-261004-022 R3-F1: 조건 없이 적으면 3년 대상자에게도 그 세액이 부과되는 것처럼 읽힌다). */
  if (w.years !== 2 && w.years !== 3) {
    return '일시적 2주택 처분 기한: 두 집이 모두 조정대상지역이었다면 새 집 취득일부터 2년이 되는 ' + w.date
      + ', 아니면 3년 — 2년 기한에 해당하는 경우 이 날을 넘겨 양도하면 예상 세부담 ' + formatWon(w.missedTax);
  }
  return '일시적 2주택 처분 기한 ' + w.date + '(새 집 취득일부터 ' + cgtTemp2Phrase(w.years) + ') — 이 날을 넘겨 양도하면 예상 세부담 '
    + formatWon(w.missedTax);
}
function cgtTimingTipText(t) {
  if (!t) return '';
  return String(t.label || '').split(' — ')[0] + ' 시점(' + t.date + ')에 양도하면 약 ' + formatWon(t.saving) + ' 줄어듦(약 '
    + t.months + '개월 뒤' + (t.exempt ? ', 비과세 요건 충족' : '') + ')';
}
function cgtOrderTipText(o, totalTax) {
  if (!o) return '';
  return '다른 집을 먼저 정리하고 이 집을 마지막(1주택)에 양도하면 ' + formatWon(o.tax) + (o.exempt ? '(비과세)' : '')
    + ' — 지금(' + formatWon(totalTax) + ')보다 약 ' + formatWon(o.saving) + ' 줄어듦';
}

function buildReportDetail(answers, calc, commentary) {
  const L = [];
  L.push('■ 고객 입력 정보');
  CGT_QS.forEach(q => {
    if (q.showIf && !q.showIf(answers)) return;   // 숨겨진 문항의 낡은 답은 상담 메일에 싣지 않는다 (261101)
    const v = answers[q.id];
    if (v === undefined || v === null || v === '') return;
    let val = v;
    if (q.opts) { const o = q.opts.find(x => x[0] === v); if (o) val = o[1]; }
    else if (q.numeric) val = formatWon(Number(v));
    const qlabel = (q.q || q.id).replace(/\s*\([^)]*\)\s*$/, '').trim();
    L.push('  · ' + qlabel + ': ' + val);
  });
  L.push('');
  L.push('■ 계산 결과 (검증 엔진 정밀계산)');
  L.push('  · 양도차익: ' + formatWon(calc.capGain));
  if (calc.nonTaxableMsg) L.push('  · 비과세 판정: ' + calc.nonTaxableMsg);
  L.push('  · 과세대상(비과세 반영 후): ' + formatWon(calc.taxableAfter1House));
  L.push('  · 장기보유특별공제: ' + formatWon(calc.ltDeduction) + (calc.ltRate == null ? '' : ' (' + Math.round(calc.ltRate * 100) + '%)'));
  L.push('  · 과세표준: ' + formatWon(calc.taxBase));
  L.push('  · 양도소득세 본세: ' + formatWon(calc.baseTax));
  L.push('  · 지방소득세: ' + formatWon(calc.localTax));
  if (Number.isFinite(calc.ruralTax)) L.push('  · 농어촌특별세: '+formatWon(calc.ruralTax));
  if (Number.isFinite(calc.penaltyTax)) L.push('  · 국세 가산세: '+formatWon(calc.penaltyTax));
  L.push('  · 총 세부담: ' + formatWon(calc.totalTax) + ' (실효세율 ' + (calc.effectiveRate || 0).toFixed(1) + '%)');
  const notes = [calc.multiHouseNote, calc.temp2Assumption, calc.ipjuCaveat, calc.concurrentRightCaveat, calc.landCaveat, calc.replCaveat, cgtDeadlineWarnText(calc.deadlineWarn)].filter(Boolean);
  const ew = calc.engineWarnings || [];
  if (notes.length || ew.length) {
    L.push('');
    L.push('■ 특이사항·경고');
    notes.forEach(n => L.push('  · ' + n));
    ew.forEach(w => L.push('  · [엔진경고] ' + w));
  }
  if (calc.timingTip || calc.orderTip) {
    L.push('');
    L.push('■ 절세 가능성');
    if (calc.timingTip) L.push('  · 양도시점: ' + cgtTimingTipText(calc.timingTip));
    if (calc.orderTip) L.push('  · 처분순서: ' + cgtOrderTipText(calc.orderTip, calc.totalTax));
  }
  L.push('');
  L.push('■ 자동 분석');
  if (commentary.headline) L.push('  요약: ' + commentary.headline);
  (commentary.cautions || []).forEach(c => L.push('  · [주의] ' + c.title + ': ' + c.detail));
  (commentary.saving_ideas || []).forEach(s => L.push('  · [절세] ' + s.title + ': ' + s.detail));
  const fu = commentary.followup || [];
  if (fu.length) { L.push('  추가 확인 필요 자료:'); fu.forEach(f => L.push('    - ' + f)); }
  return L.join('\n');
}

/* 카톡 전송용 간결 요약 — 고객 입력 + 추정 결과 (채팅창에 붙여넣기 좋게) */
function buildKakaoSummary(answers, calc) {
  const L = ['[JT택스랩 양도세 계산 — 상담 요청]', '', '▶ 입력'];
  CGT_QS.forEach(q => {
    if (q.id === 'context') return;
    const v = answers[q.id];
    if (v === undefined || v === null || v === '') return;
    let val = v;
    if (q.opts) { const o = q.opts.find(x => x[0] === v); if (o) val = o[1]; }
    else if (q.numeric) val = formatWon(Number(v));
    const ql = (q.q || q.id).replace(/\s*\([^)]*\)\s*$/, '').trim();
    L.push('· ' + ql + ': ' + val);
  });
  if (answers.context) L.push('· 추가: ' + answers.context);
  L.push('', '▶ 추정 결과');
  if (calc.nonTaxableMsg) L.push('· ' + calc.nonTaxableMsg);
  L.push('· 총 세부담: ' + formatWon(calc.totalTax) + ' (과세표준 ' + formatWon(calc.taxBase) + ')');
  L.push('', '상담 부탁드립니다.');
  return L.join('\n');
}

/* ────────────────────────────────────────────────────────────────
   단계별계산 표시 단위 보정.
   엔진의 CalcStep.amount는 항목에 따라 원·년·%·채·세대로 의미가 다른데
   (예: '보유기간' amount=12 는 12년, '장특공제율' amount=80 은 80%,
    '다주택 중과' amount=20 은 +20%p), 단위 필드가 없어 모두 원으로
   찍히면 "12원" 처럼 오해를 부른다. 항목명으로 단위를 판별해 표시한다.
   ※ 금액(원)이 대다수이므로 비(非)금액 항목만 분기하고 기본은 원.
   ──────────────────────────────────────────────────────────────── */
function formatStepValue(name, amount) {
  if (typeof amount !== 'number') return amount;
  const label = String(name || '').replace(/^Step\s*[\dA-Za-z-]+\.\s*/, '');
  if (/기간/.test(label)) return `${amount}년`;              // 보유기간·거주기간·단기세율 보유기간
  // 실제 값이 %인 항목은 '장특공제율'류만. '단기양도세율·분양권세율·세율(기본)'은 amount가 산출세액(원)이므로 % 금지.
  if (/공제율|장특.*율/.test(label)) return `${amount}%`;       // 장특공제율(보유+거주율 합계)만 %
  // 그 외 '세율'·'세액' 등 amount가 원 단위인 항목은 금액으로 (아래 기본 formatWon 처리)
  if (/비교|vs/i.test(label)) return '—';  // 수정 260628(CGT-R2-02): '중과 vs 단기 비교' 마커 행(금액 0, 근거는 비고) — '0원' 오해 방지
  if (/미해당|미적용/.test(label) && amount === 0) return '해당 없음';  // '중과 미해당'(0) 등은 %p보다 먼저
  if (/중과(?!가산)/.test(label) && amount !== 0) return `+${amount}%p`;  // 다주택·비사업용 토지 중과(가산율, %p). '중과가산'(금액)·'중과 미해당'(0) 제외
  if (/주택수|임대주택/.test(label)) return `${amount}채`;   // 주택수·임대주택 제외(잔여 주택수)
  if (/세대\s*판정/.test(label)) return `${amount}세대`;     // 양도세 '세대 판정'(주택수)만 — '세대생략 할증'(상속, 금액) 오매칭 방지
  return formatWon(amount);                                   // 그 외 = 금액(원)
}

/* ================================================================
   JT택스랩 정밀 엔진 연결 (FastAPI /v1/calc/transfer)
   - 261004: 자체 계산식(폴백)은 삭제됐다. 금액은 엔진이 준 값만 표시한다(아래 cgtCalcFromEngine).
   - ENGINE_BASE: 운영 시 index.html에서 window.JT_ENGINE_BASE 지정. 기본=로컬 개발.
   ================================================================ */
const ENGINE_BASE = (typeof window !== 'undefined' && window.JT_ENGINE_BASE) || 'http://127.0.0.1:8000';

// 실제 존재하는 날짜인지 검증 (2018-99-99, 2018-02-30 등 차단)
function isValidISODate(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// 두 날짜(YYYY-MM-DD) 사이 연수(만연수 + 잔여비율). 빈 값은 오늘로 대체. 음수 방지.
// 수정 260628(LT-R2-02): 엔진 _years_between과 동일한 달력 만연수 기반. 종전 일수/365.25 근사는
// 정확히 N주년 양도에서 N 미달(3주년→2.998)로 floor가 1 작아져 장특·비과세·단기 경계가 어긋났음.
function yearsBetween(fromStr, toStr) {
  const today = isoDate(new Date());
  const a = new Date((fromStr || today) + 'T00:00:00');
  const b = new Date((toStr || today) + 'T00:00:00');
  if (isNaN(a) || isNaN(b) || b <= a) return 0;
  let y = b.getFullYear() - a.getFullYear();
  const anniv = new Date(a); anniv.setFullYear(a.getFullYear() + y);
  if (anniv > b) { y -= 1; anniv.setFullYear(a.getFullYear() + y); }   // 응당일 미도달 → 만연수 -1
  const next = new Date(a); next.setFullYear(a.getFullYear() + y + 1);
  const frac = next > anniv ? (b - anniv) / (next - anniv) : 0;        // 잔여 비율(표시·시나리오용 소수)
  return Math.max(y + frac, 0);
}

// 7문항 답변 → transfer_tax 요청 본문 (물건속성·시나리오 매핑)
function mapAnswersToTransfer(answers) {
  const assetType = answers.assetType;
  const housingMap = { house_1: 1, house_2: 2, house_3: 3 };
  const isOccupancy = assetType === 'occupancy_orig' || assetType === 'occupancy_succ';
  const propertyType = assetType === 'presale' ? '분양권'
                     : isOccupancy ? '입주권'
                     : assetType === 'commercial'
                       ? (answers.nonHouseType === 'land' ? '토지' : '상가')  // 업무용 오피스텔=상가(주거용 아님)
                     : '주택';  // house_1/2/3 · replacement(대체주택) → 주택
  const housingCount = housingMap[assetType] || 1;
  const today = isoDate(new Date());
  const acqDate = answers.acquiredDate || today;            // 취득일(필수)
  const transferDate = answers.transferDate || today;       // 양도일(미입력=오늘)
  // assetType 전환 시 잔존(stale)한 다른 경로 답변이 엔진에 잘못 전달되지 않도록 적용 자산유형 가드
  const isHouseType = assetType === 'house_1' || assetType === 'house_2' || assetType === 'house_3';
  const usesMoveIn = isHouseType || assetType === 'replacement';  // 거주: 주택·대체주택만 (입주권·분양권·비주택 무관)
  const body = {
    transfer_price: Number(answers.sold) || 0,
    acquisition_price: answers.assetType==='commercial' && answers.costMethod==='converted' ? 0 : Number(answers.acquired) || 0,
    property_type: propertyType,
    transfer_date: transferDate,
    ...(propertyType === '주택' && transferDate >= '2018-01-01' && transferDate < '2022-01-01' ? {historical_ordinary_sale_confirmed: answers.historicalOrdinary === 'yes'} : {}),
    acquisition_date: acqDate,
    housing_count: housingCount,
    // 조정대상지역 중과는 주택만(§104⑦) — 비주택·입주권·분양권에 stale 'yes'가 새지 않도록 주택 한정
    is_regulated_area: isHouseType && answers.adjustedZone === 'yes',
    // 취득 당시 조정지역이면 1세대1주택 비과세에 거주 2년 추가요건(§154①). 보수적으로 현재 조정=취득당시 조정으로 간주
    // (현재 조정인데 취득당시 비조정이면 거주요건 과다적용될 수 있으나, 미적용 시 비과세 과대평가보다 안전)
    /* 취득 당시 조정대상지역 — «현재 지역»으로 대신하면 안 된다(시행령 §154①).
       모르겠다(unsure)는 보수적으로 true. 260806 Codex A P0 */
    regulated_at_acquisition: isHouseType && answers.acqAdjustedZone !== 'no',
    expenses_total: Number(answers.expenses) || 0,
    acquired_from_member: assetType === 'occupancy_succ',  // 승계취득 입주권 → 장특공제 배제(§95②)
  };
  // 토지: 사용현황 사실 → 비사업용 토지 +10%p 중과(§104①8호). '모름'은 보수적으로 비사업용 처리.
  if (propertyType === '토지') {
    body.is_non_business_land = answers.landUse === 'non_business' || answers.landUse === 'unsure';
  }
  // 입주권: 고객 자기분류 대신 사실(인가일·다른집/분양권 보유·기존주택 보유거주)로 엔진이 비과세 자동 판정
  if (isOccupancy) {
    body.is_original_member = assetType === 'occupancy_orig';
    if (answers.ipjuMgmtDate) body.management_approval_date = answers.ipjuMgmtDate;  // 장특 인가전 보유기간(§95②·§166⑤1호)
    if (answers.ipjuRightsValue) body.rights_value = Number(answers.ipjuRightsValue) || 0;  // 장특 인가전차익 정밀안분(§166①)
    if (answers.ipjuOtherHouse) {
      // 양도일 현재 입주권 외 다른 집·분양권 미보유 = 가목 비과세 1차요건(§89①4호가목)
      body.no_other_house_or_presale_at_transfer = answers.ipjuOtherHouse === 'none';
      // 나목(§89①4호나목): 입주권 외 1주택(분양권0) + 그 집 취득 3년내 입주권 양도 → 비과세
      if (answers.ipjuOtherHouse === 'has' && answers.ipjuOtherHouseDetail === 'one_house' && answers.ipjuOtherHouseDate) {
        body.one_house_acquisition_date = answers.ipjuOtherHouseDate;
        body.no_presale_right_at_transfer = true;  // 집 1채만(분양권 없음) 선택 = 분양권 미보유
      }
    }
    // 원조합원만 1세대1주택 비과세 가능(승계취득은 세대정의 미충족 → 엔진이 자동 차단)
    if (assetType === 'occupancy_orig' && answers.ipjuFormerHouse) {
      body.former_house_exemption_qualified = answers.ipjuFormerHouse === 'yes';
    }
  }
  // 대체주택(§156의2⑤): 재개발 중 거주용 대체주택 양도. 사실(인가일·취득일·거주·완공일)로 엔진 자동 판정
  if (assetType === 'replacement') {
    body.exemption_special_type = 'replacement_house';
    if (answers.replApprovalDate) body.project_approval_date = answers.replApprovalDate;  // 사업시행인가일(§156의2⑤1호)
    if (answers.replCompletionDate) body.completion_date = answers.replCompletionDate;     // 신축완공일(§156의2⑤3호)
  }
  // 전입일(표2 거주공제용): 주택·대체주택만 전송(입주권·분양권·비주택은 거주 무관 — stale 차단).
  // 취득일 이후·양도일 이하로 클램프(전입은 취득 후, 거주는 양도 전).
  if (usesMoveIn && answers.moveInDate) {
    let mid = answers.moveInDate;
    if (mid < acqDate) mid = acqDate;
    if (mid > transferDate) mid = transferDate;
    body.move_in_date = mid;
  }
  // 2주택: 고객 자기분류 대신 사실(다른 집 취득경위·취득일·상속개시일)로 엔진이 특례 자동 판정
  if (assetType === 'house_2' && body.historical_ordinary_sale_confirmed !== true) {
    if (answers.otherHouseSource === 'inherited') {
      // 상속주택 특례(§155②)는 일반주택(파는 집)을 상속개시 당시 보유한 경우만 → 취득일 ≤ 상속개시일
      if (answers.inheritanceDate && acqDate <= answers.inheritanceDate) {
        body.inherited_house_count = 1;
        body.inheritance_start_date = answers.inheritanceDate;
      }
    } else if (answers.otherHouseSource === 'bought' && answers.newHouseDate) {
      // 다른 집 취득일만 주면 엔진이 일시적 2주택 요건(1년경과·3년이내·2년보유) 자동 검사
      body.exemption_special_type = 'temporary_2house';
      body.new_house_acquisition_date = answers.newHouseDate;
      /* 261004: 「둘 다 조정대상지역」 답 — 문항이 «보이는» 조건(cgtTemp2Visible)에서만 보낸다. 구 엔진은 이 키를 모르고
         요청 모델이 모르는 키를 422 로 거부하므로, 답하지 않았거나 「모름」이면 키 자체를 보내지 않는다. */
      if (cgtTemp2Visible(answers)) {
        if (answers.temp2Zone === 'yes') body.temp2_both_regulated = true;
        else if (answers.temp2Zone === 'no' || answers.temp2Zone === 'contract') body.temp2_both_regulated = false;
      }
    }
  }
  // 주택(1채) 양도 + 입주권/분양권 동시보유 §89② 일시적 특례 (시령§156의2③·§156의3②)
  // 집과 권리를 함께 가진 채 그 집 양도 → 비과세 배제(과세). 단 일시적(1년경과·3년이내)이면 엔진이 비과세 자동 판정.
  if (assetType === 'house_1' && answers.houseConcurrentRight && answers.houseConcurrentRight !== 'none') {
    body.held_right_type = answers.houseConcurrentRight === 'occupancy' ? '입주권' : '분양권';
    if (answers.houseRightAcqDate) body.right_acquisition_date = answers.houseRightAcqDate;  // 일시적 1·3년 기산
  }
  if (answers.reviewed || answers.costMethod==='converted') Object.assign(body, cgtReviewedPayload(answers));
  return body;
}

async function callTransferEngine(answers) {
  return callEngineBody(mapAnswersToTransfer(answers));
}

async function callEngineBody(body) {
  /* 25초 안에 응답이 없으면 끊는다 — 끊긴 호출은 status 없는 예외라 «연결 실패(down)» 로 분류된다 */
  const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  const to = ctrl ? setTimeout(() => ctrl.abort(), 25000) : null;
  try {
    const res = await fetch(ENGINE_BASE + '/v1/calc/transfer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined,
    });
    if (!res.ok) {
      const _err = new Error('engine ' + res.status); _err.status = res.status;
      if (res.status === 422) _err.engineMessage = '입력 형식 또는 현재 지원하는 입력 항목을 확인해 주세요. 날짜·금액·검토 확인을 점검한 뒤 다시 계산해 주세요.';
      throw _err;
    }
    return await res.json();
  } finally { if (to) clearTimeout(to); }
}

/* ══════════════════════════════════════════════════════════════════════════
   엔진 결과 → calc (261004 오너 방침: 프론트의 자체 계산식(폴백)을 삭제한다 — 취득세 화면과 같은 방식)

   이 화면에는 세액을 «스스로» 계산하는 코드가 없다. 금액은 엔진(`POST /v1/calc/transfer`)이
   준 값뿐이고, 엔진 값이 없으면 금액 필드(totalTax 등)를 아예 두지 않는다. 엔진 호출 결과는 셋이다.
     · 유효 응답  — HTTP 200 + 오류 없음 + calc.상태 가 없거나(구 엔진) 'ok' + 필수 숫자 키가 유한한 실수
                    (window.jtValidCalc) → precise:true 와 각 금액 필드
     · 거부       — HTTP 200 인데 calc.오류 가 있거나 calc.상태 가 있는데 'ok' 가 아님(needs_input·unsupported·
                    error), 또는 HTTP 4xx(408·429 제외) → precise:false, engineState:'refused'
                    («금액이 아니다»라는 엔진의 답이다 — 오류 사유 문구를 사용자에게 그대로 내지 않는다)
     · 연결 실패  — 네트워크 오류·타임아웃·HTTP 5xx·408·429·calc 없음·깨진 응답 → precise:false, engineState:'down'
   보조 호출(보유기간 시나리오·처분순서 비교)도 같은 판정(cgtEngineVerdict)으로만 값을 받는다.
   ══════════════════════════════════════════════════════════════════════════ */
const CGT_ENGINE_REQUIRED = ['과세표준', '세액', '지방소득세', '총세부담', '장기보유특별공제', '기본공제'];
function cgtEngineVerdict(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return 'down';
  /* 공통 검증기(jtValidCalc)가 무효로 보는 명시적 오류 필드(error·detail)도 «거부»다 — 무결성 검사로 넘기면
     「연결 실패」로 잘못 안내된다(Codex TASK-261004-022 R2-F4). */
  if (c['오류'] || c.error || c.errors || c.detail || c.success === false) return 'refused';   // jtValidCalc 의 오류 필드와 같은 목록(R3-F3)
  /* 상태 키는 새 엔진부터 있다. 구 엔진(키 없음)은 «오류 없음 + 유효성 통과»로만 받는다. */
  if (Object.prototype.hasOwnProperty.call(c, '상태') && c['상태'] !== 'ok') return 'refused';
  /* 양도차손(음수)은 정상이라 jtValidCalc(≥0) 대상에서 빼고 유한한 수인지만 본다 */
  if (!window.jtValidCalc(c, CGT_ENGINE_REQUIRED) || !Number.isFinite(c['양도차익'])) return 'down';
  return 'ok';
}
/* 보조 호출용 — 유효한 calc 객체만 돌려주고, 아니면 null (표시하지 않는다) */
function cgtAcceptedCalc(ej) {
  const c = ej && ej.calc;
  return cgtEngineVerdict(c) === 'ok' ? c : null;
}
function cgtCalcFromEngine(ej) {
  const c = ej && ej.calc;
  const verdict = cgtEngineVerdict(c);
  if (verdict === 'down') return { precise:false, engineState:'down' };
  if (verdict !== 'ok') return { precise:false, engineState:verdict,
    engineReason:c && c['상태'], engineMessage:c && typeof c['오류'] === 'string' ? c['오류'] : '' };
  /* 엔진 장특공제율로 동기화: '16.0%'→0.16, '-'(미적용·중과배제)→0. 키가 없으면 null(비율을 말하지 않는다). */
  const ltsd = c['장특공제율'];
  let ltRate = null;
  if (ltsd) {
    const pct = parseFloat(String(ltsd['합계']).replace('%', ''));
    ltRate = isNaN(pct) ? 0 : pct / 100;
  }
  const afterLt = (c['과세표준'] || 0) + (c['기본공제'] || 0);                // 공제 후 금액 = 과세표준 + 기본공제
  const exempt = !!c['비과세여부'];
  /* 비과세 메시지는 엔진 판정이 정본이다.
     ⚠️ 비과세여부=True 이나 세액>0 이면 고가(12억 초과) 안분 과세 — "비과세"만 표시하면 세액과 모순되어 오해 */
  let nonTaxableMsg = null;
  if (exempt && (c['총세부담'] || 0) > 0) {
    nonTaxableMsg = (c['비과세사유'] || '1세대 1주택 비과세')
      + ' — 양도가 12억 초과분에 대해서만 과세됩니다(안분 계산). 아래 「총 세액」은 그 과세분입니다. (정밀 엔진 판정)';
  } else if (exempt) {
    nonTaxableMsg = (c['비과세사유'] || '1세대 1주택 비과세') + ' — 전액 비과세 (정밀 엔진 판정)';
  }
  return {
    precise: true, engineVer: ej.version && ej.version.engine, engineVersion: ej.version || null, calculationReview: ej.review || null,
    capGain: Number.isFinite(c['거래양도차손']) && c['거래양도차손'] < 0 ? c['거래양도차손'] : c['양도차익'],
    taxBase: c['과세표준'], ltDeduction: c['장기보유특별공제'], ltRate,
    basicDeduction: c['기본공제'], baseTax: c['세액'], localTax: c['지방소득세'], totalTax: c['총세부담'],
    ruralTax: c['농어촌특별세'], penaltyTax: c['가산세'], penaltyScope: c['가산세범위'],
    afterLt, taxableAfter1House: afterLt + (c['장기보유특별공제'] || 0),         // 과세대상 = 공제후 + 장특
    effectiveRate: c['양도차익'] > 0 ? (c['총세부담'] / c['양도차익'] * 100) : 0,
    exempt, nonTaxableMsg,
    steps: c['단계별계산'] || [],
    costLedger: c['원가경비명세'] || null,
    engineWarnings: c['경고사항'] || [],  // 엔진 실질 경고(입주권 장특 인가전 한정·청산금 근사·승계취득 비과세 배제 등)
  };
}
/* 호출 자체가 던진 예외 — HTTP 4xx(callEngineBody 가 status 를 달아 던진다)는 엔진의 «거부», 그 밖은 «연결 실패» */
function cgtCalcFromEngineError(e) {
  /* 408(시간 초과)·429(호출 제한)는 입력 문제가 아니라 일시적 상태다 — 다시 시도를 안내한다 */
  return (e && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429)
    ? { precise: false, engineState: 'refused', engineReason:e.status===422?'needs_input':'unsupported', engineMessage:e.engineMessage || '' }
    : { precise: false, engineState: 'down' };
}

/* ================================================================
   "이 집 지금 팔지 말지" — 양도 시점 최적화
   입력 사실(취득일)에서 세금이 떨어지는 미래 양도일을 자동 산출해
   각 시점 세액을 엔진으로 계산·비교 (입력 추가 없음).
   ================================================================ */
function addYears(d, y) { const n = new Date(d); n.setFullYear(n.getFullYear() + y); return n; }
// 로컬(KST) 기준 YYYY-MM-DD. 수정 260627: toISOString()은 UTC라 KST 새벽 -1일 → 시점최적화 2주년 후보일이 하루 당겨져 비과세/세율 경계가 어긋남(V3-1).
function isoDate(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

function buildScenarioDates(answers) {
  if (!answers.acquiredDate) return [];
  const acq = new Date(answers.acquiredDate + 'T00:00:00');
  const today = new Date((answers.transferDate || isoDate(new Date())) + 'T00:00:00');
  if (isNaN(acq) || isNaN(today)) return [];
  const is1House = answers.assetType === 'house_1';
  const heldYears = Math.max((today - acq) / (365.25 * 24 * 3600 * 1000), 0);
  const horizon = 5.5 * 365.25 * 24 * 3600 * 1000;  // 5년 이내 미래만
  const cand = [];
  const push = (d, label) => { if (d > today && (d - today) < horizon) cand.push({ date: isoDate(d), label }); };
  push(addYears(acq, 1), '보유 1년 — 단기세율 종료');
  push(addYears(acq, 2), is1House ? '보유 2년 — 1세대1주택 비과세 요건' : '보유 2년 — 일반세율 적용');
  const nextY = Math.floor(heldYears) + 1;
  push(addYears(acq, nextY), `보유 ${nextY}년 — 장기보유공제 증가`);
  push(addYears(acq, nextY + 1), `보유 ${nextY + 1}년 — 장기보유공제 증가`);
  const seen = new Set(); const out = [];
  for (const c of cand) { if (!seen.has(c.date)) { seen.add(c.date); out.push(c); } }
  return out.slice(0, 4);
}

async function computeScenarios(answers) {
  const base = mapAnswersToTransfer(answers);
  const todayStr = answers.transferDate || isoDate(new Date());
  const plan = [{ date: todayStr, label: '지금 양도', now: true }, ...buildScenarioDates(answers)];
  const results = await Promise.all(plan.map(async (p) => {
    try {
      const c = cgtAcceptedCalc(await callEngineBody({ ...base, transfer_date: p.date }));  // 거부·무효 응답은 표시하지 않는다
      if (!c) return null;
      return { date: p.date, label: p.label, now: !!p.now, tax: c['총세부담'], exempt: c['비과세여부'] };
    } catch (e) { return null; }
  }));
  return results.filter(Boolean);
}

function JTReportCGT({ setRoute, onBack }) {
  const [annualMode, setAnnualMode] = useCgtState(false);
  const [annualDraft, setAnnualDraft] = useCgtState(null);
  const [directMode, setDirectMode] = useCgtState(null);
  const [directDrafts, setDirectDrafts] = useCgtState({});
  const [step, setStep] = useCgtState(0);
  // 양도일은 세액을 크게 좌우(2026.5.10 다주택 중과 복원 전후) → 오늘 날짜로 미리 채워 명시
  const [answers, rawSetAnswers] = useCgtState(() => ({ transferDate: isoDate(new Date()) }));
  const [loading, rawSetLoading] = useCgtState(false);
  const [report, rawSetReport] = useCgtState(null);
  const [err, rawSetErr] = useCgtState(null);
  const inputSession=useJTInputSession(()=>{rawSetReport(null);rawSetLoading(false);rawSetErr(null);});
  const setAnswers=update=>{inputSession.invalidate();rawSetAnswers(update);};
  const setReport=rawSetReport;
  const setLoading=rawSetLoading;
  const setErr=rawSetErr;


  // 조건부 질문(showIf) 반영: 현재 답변에 따라 보이는 질문만 추림 (예: 일시적2주택은 2주택만)
  const historicalOrdinary = answers.historicalOrdinary === 'yes' && answers.transferDate >= '2018-01-01' && answers.transferDate < '2022-01-01';
  const visibleQs = CGT_QS.filter(q => (!q.showIf || q.showIf(answers))
    && !(historicalOrdinary && ['otherHouseSource','newHouseDate','inheritanceDate','temp2Zone'].includes(q.id)));
  const total = visibleQs.length;
  const safeStep = Math.min(step, total - 1);
  const cur = visibleQs[safeStep];
  const isLast = safeStep === total - 1;

  const setAns = (id, v) => setAnswers(a => cgtApplyAnswer(a, id, v));

  let reviewedIssue = '';
  if (cur.reviewed) { try { cgtReviewedPayload(answers); } catch(e) { reviewedIssue=e.message; } }
  const canNext = () => {
    if (cur.reviewed) return !reviewedIssue;
    if (cur.freeform) return true;
    if (cur.numeric) {
      if (cur.optional) return true;             // 선택 항목(필요경비)은 0/공란 허용
      const v = Number(answers[cur.id]);
      return !isNaN(v) && v > 0;
    }
    if (cur.date) {
      const v = answers[cur.id] || '';
      const valid = isValidISODate(v);                  // 실제 존재하는 YYYY-MM-DD
      if (cur.optional) return v === '' || valid;       // 선택: 비우거나 유효한 날짜
      if (!valid) return false;                         // 필수: 유효한 날짜
      const today = isoDate(new Date());
      return cur.allowFuture ? true : v <= today;       // 취득일은 미래 불허
    }
    return !!answers[cur.id];
  };

  const runAnalysis = async () => {
    const inputRequest=inputSession.begin();
    const setReport=inputSession.sink(inputRequest,rawSetReport);
    const setLoading=inputSession.sink(inputRequest,rawSetLoading);
    const setErr=inputSession.sink(inputRequest,rawSetErr);
    setReport(null);

    setLoading(true);
    setErr(null);
    try {
      /* ★ «불확정 입력»은 엔진을 부르기 «전»에 막는다 (260806 Codex R20 P1).
         판정 함수는 2층인데 ①불확정 층은 calc.precise 와 무관하다 — 그래서 여기서
         precise:true 로 불러 ①층만 본다. 못 낼 값이면 요청 자체가 낭비이고,
         「모르겠다」고 답한 사실이 기본값으로 둔갑해 엔진까지 가지도 않는다.
         엔진 응답 직후의 게이트는 그대로 ②엔진 값 없음을 잡는다. */
      if (cgtFallbackGaps(answers, { precise: true }).length > 0) {
        /* precise:true 로 저장하는 이유 — 렌더가 같은 판정 함수를 다시 부르는데,
           precise:false 로 두면 ②엔진 값 없음 사유까지 붙어 «엔진 POST 를 멈춘 이유»와
           다른 항목이 화면에 뜬다 (260806 Codex R21 P2). preEngineBlock 은 그 상태를
           «정밀 계산 성공»과 구분하기 위한 표식이다. */
        /* ⚠️ 종전에 여기 `quick: phase === 'quick'` 와 `setQuickReport(...)` 가 있었다.
           둘 다 이 파일에 «선언이 없는» 식별자다 — 취득세처럼 2단계(빠른→정밀) 위저드를
           쓰는 계산기에서 복사돼 온 잔재다. 양도세는 단일 위저드라 phase 자체가 없다.
           라이브에서 실제로 `ReferenceError: phase is not defined` 가 났다.
           (260808 재현·실증. quick 모드를 양도세에 새로 넣는 것은 별개 작업이다.) */
        const unknownRep = { calc: { precise: true, preEngineBlock: true }, commentary: null, quick: false };
        setReport(unknownRep);
        return;
      }
      // P1-1(코덱스): 취득일이 양도일보다 뒤일 수 없음(동일일 허용) — 엔진 422 전에 안내
      if (answers.acquiredDate && answers.transferDate && answers.acquiredDate > answers.transferDate) {
        setErr('취득일(' + answers.acquiredDate + ')이 양도일(' + answers.transferDate + ')보다 뒤일 수 없습니다. 날짜를 다시 확인해 주세요.');
        setLoading(false);
        return;
      }

      /* ★ 엔진 값이 없으면 금액 필드가 «없는» calc 가 된다(cgtCalcFromEngine 주석) —
         자체 계산식으로 메우지 않는다. 유효 응답이면 precise:true, 거부면 engineState:'refused',
         연결 실패면 engineState:'down'. */
      let calc;
      try {
        calc = cgtCalcFromEngine(await callTransferEngine(answers));
      } catch (engErr) {
        console.warn('양도세 엔진 호출 실패', engErr);
        calc = cgtCalcFromEngineError(engErr);
      }

      /* ★ AI 프롬프트를 만들기 «전»에 막는다. 화면에서 금액을 가려도 이 호출이 먼저 나가면
         세액이 외부로 흘러간다 — 260806 Codex P0 로 실제 그러고 있었다.
         렌더와 «같은 함수»로 판정해야 규칙이 두 벌로 갈라지지 않는다. */
      if (cgtFallbackGaps(answers, calc).length > 0) {
        const blockedRep = { calc, commentary: null, quick: false };
        setReport(blockedRep);
        return;
      }

      if (answers.reviewed && (answers.reviewed.costLedgerEnabled || answers.reviewed.sangsaengEnabled || answers.reviewed.expensesEnabled || answers.reviewed.depreciationEnabled || answers.reviewed.reliefEnabled || answers.reviewed.lateEnabled || answers.reviewed.giftEnabled || answers.costMethod==='converted')) {
        setReport({calc, commentary:{headline:'입력한 검토 자료를 반영한 계산 결과입니다.',cautions:[],saving_ideas:[],followup:[]},quick:false});
        return;
      }
      const acquired = Number(answers.acquired) || 0;
      const sold = Number(answers.sold) || 0;
      // 보유·거주연수 = 실제 날짜 차이(표시용) — 세액 계산이 아니다
      const years = yearsBetween(answers.acquiredDate, answers.transferDate);
      const residenceYears = answers.moveInDate ? yearsBetween(answers.moveInDate, answers.transferDate) : 0;
      const assetType = answers.assetType;
      const is2House = assetType === 'house_2';
      const is3House = assetType === 'house_3';
      const isHouse = assetType === 'house_1' || is2House || is3House;
      // 토지는 사용현황 사실로 비사업용 중과 «안내문»만 만든다(세액은 엔진이 계산).
      const isLand = assetType === 'commercial' && answers.nonHouseType === 'land';
      let landCaveat = null;
      if (isLand) {
        if (answers.landUse === 'non_business') {
          landCaveat = '비사업용 토지로 보아 기본세율에 10%p를 더한 중과세율로 계산했습니다(소법 §104①8호). 장기보유특별공제(표1)는 그대로 적용됩니다. 재촌·자경·보유기간 요건(§104의3)에 따라 결과가 달라질 수 있어 상담으로 확정하시길 권합니다.';
        } else if (answers.landUse === 'unsure') {
          landCaveat = '사업용/비사업용 판단이 불확실하여, 세금이 더 많은 비사업용(기본세율 +10%p)으로 보수적으로 계산했습니다(소법 §104①8호). 실제 사용 사실(재촌·자경·보유기간)에 따라 사업용이면 세금이 줄어들 수 있으니 상담으로 확인하세요.';
        } else {
          landCaveat = '사업용 토지(기본세율)로 계산했습니다. 다만 인근 거주·직접 경작(재촌·자경)이나 보유기간 요건(§104의3)을 충족하지 못하면 비사업용으로 보아 10%p가 더 중과될 수 있습니다(소법 §104①8호).';
        }
      }

      // 주택(1채)+입주권/분양권 동시보유 §89② 일시적 특례 안내
      const hasConcurrentRight = assetType === 'house_1'
        && (answers.houseConcurrentRight === 'occupancy' || answers.houseConcurrentRight === 'presale');
      let concurrentRightCaveat = null;
      if (hasConcurrentRight && !answers.houseRightAcqDate) {
        const rk = answers.houseConcurrentRight === 'occupancy' ? '조합원입주권' : '분양권';
        const art = answers.houseConcurrentRight === 'occupancy' ? '시행령 §156의2③' : '시행령 §156의3②';
        concurrentRightCaveat = `집과 ${rk}을(를) 함께 보유한 채 이 집을 팔면 1세대1주택 비과세가 원칙적으로 배제됩니다(소법 §89②). ${rk} 취득일(입주권=관리처분계획 인가일·분양권=분양계약일)을 입력하시면 일시적 특례(${art}: 집 산 지 1년 후 권리 취득 + 권리 취득 3년 내 집 양도) 비과세 여부를 자동 판정합니다.`;
      }

      // 입주권: 비과세 판정 사실관계에 따른 안내(엔진 판정 보조 설명)
      const isOccupancy = assetType === 'occupancy_orig' || assetType === 'occupancy_succ';
      let ipjuCaveat = null;
      if (isOccupancy) {
        if (assetType === 'occupancy_succ') {
          ipjuCaveat = '승계취득(조합원에게서 산) 입주권은 1세대1주택 비과세 대상이 아닙니다(소법 §89①4호 — 관리처분인가일 현재 기존주택을 보유한 원조합원 세대만 해당). 장기보유특별공제도 배제되어(§95②) 과세 기준으로 계산했습니다.';
        } else { // occupancy_orig 원조합원
          if (answers.ipjuOtherHouse === 'has') {
            if (answers.ipjuOtherHouseDetail === 'multi_or_presale') {
              ipjuCaveat = '입주권 외에 집 2채 이상 또는 분양권을 보유하셔서 1세대1주택 비과세(가목·나목 모두)가 적용되지 않습니다(소법 §89①4호) — 과세로 계산했습니다.';
            } else if (answers.ipjuOtherHouseDetail === 'one_house' && answers.ipjuOtherHouseDate) {
              // 「3년 이내」 = 취득일+3년 당일까지 포함 (엔진과 동일 날짜 직접비교 — 만연수 부동소수 불일치 방지)
              const od = answers.ipjuOtherHouseDate;            // YYYY-MM-DD
              const tdStr = answers.transferDate || isoDate(new Date());
              const [oy, om, odd] = od.split('-').map(Number);
              let deadline = `${oy + 3}-${String(om).padStart(2, '0')}-${String(odd).padStart(2, '0')}`;
              if (om === 2 && odd === 29) {  // 2/29 취득 → 3년 후 비윤년이면 3/1로 보정
                const ny = oy + 3, leap = (ny % 4 === 0 && ny % 100 !== 0) || ny % 400 === 0;
                if (!leap) deadline = `${ny}-03-01`;
              }
              if (tdStr > deadline) {  // ISO 문자열 비교 = 날짜 비교
                ipjuCaveat = `다른 집을 취득한 날부터 3년(${deadline})이 지나 양도하셔서 「3년 이내 입주권 양도」(나목) 요건을 넘겨 과세로 계산했습니다(소법 §89①4호나목). 다만 3년 내 양도가 어려운 부득이한 사유(경매·공매·수용·현금청산 소송 등)에 해당하면 비과세가 가능하니 상담으로 확인하세요.`;
              }
              // 3년 이내면 엔진이 나목 비과세 적용 → nonTaxableMsg가 표시되므로 별도 caveat 불필요
            } else {
              ipjuCaveat = '다른 집의 보유 내역(집 채수·취득일)을 입력하시면 나목(1주택 3년내 양도) 비과세 여부를 자동 판정합니다.';
            }
          } else if (answers.ipjuFormerHouse === 'unsure') {
            ipjuCaveat = '재개발 전 원래 집의 비과세 요건(2년 보유·조정지역이면 2년 거주) 충족 여부가 불확실하여, 우선 과세 기준으로 계산했습니다. 요건을 갖췄다면 비과세가 될 수 있으니 상담으로 확인하세요.';
          } else if (answers.ipjuFormerHouse === 'no') {
            ipjuCaveat = '재개발 전 원래 집이 비과세 요건(2년 보유·조정지역이면 2년 거주)을 못 채워 과세로 계산했습니다(소법 §89①4호).';
          }
          if (!answers.ipjuMgmtDate) {
            ipjuCaveat = (ipjuCaveat ? ipjuCaveat + ' ' : '')
              + '관리처분계획 인가일을 입력하시면 장기보유특별공제(취득일~인가일 기준)를 더 정확히 계산합니다(소법 §95②·시행령 §166⑤).';
          }
        }
      }

      // 대체주택(§156의2⑤): 비과세 시 사후요건 추징 안내, 미충족 시 사유 안내
      let replCaveat = null;
      if (assetType === 'replacement') {
        if (calc.exempt === false) {
          // 엔진이 과세 판정 시 '사후요건 추징' 안내는 모순 → 과세 사유 안내
          replCaveat = '대체주택 비과세 요건(시행령 §156의2⑤: 사업시행인가일 이후 취득·1년 이상 거주·신축 완공 전 또는 완공 후 3년 내 양도)을 충족하지 못해 과세로 계산했습니다. 정확한 적용은 상담으로 확인하세요.';
        } else if (!answers.moveInDate) {
          // 거주개시일 미입력 → 엔진이 '거주 1년 미만'으로 비과세 탈락 → 침묵 탈락 방지 안내
          replCaveat = '⚠️ 대체주택에 「전입(거주 시작)일」을 입력하지 않으면 「1년 이상 거주」 요건(시행령 §156의2⑤1호)을 못 채운 것으로 보아 비과세가 적용되지 않습니다. 실제 1년 이상 거주하셨다면 전입일을 꼭 입력하세요.';
        } else {
          replCaveat = '대체주택 비과세(시행령 §156의2⑤)는 ①사업시행인가일 이후 취득+1년 이상 거주 ②신축 완공 후 3년 내 세대전원 이사+1년 거주 ③신축 완공 전 또는 완공 후 3년 내 양도를 모두 갖춰야 합니다. ②는 양도 이후의 사후 요건으로, 충족하지 못하면 비과세가 취소되어 세금이 추징됩니다(§156의2⑬). 정확한 적용은 상담으로 확인하세요.';
        }
      }

      // 다주택자 안내 — 특례로 비과세된 2주택은 "다주택 비과세 대상 아님" 안내가 모순이라 제거.
      // 2주택 사실기반 자동판정 결과 안내 — 과세 시 "왜 비과세가 안 됐는지" 설명
      let multiHouseNote = (is2House || is3House)
        ? `${is3House ? '3주택 이상' : '2주택'} 다주택자는 1세대 1주택 비과세 대상이 아니며, 양도차익 전액이 과세됩니다.`
        : null;
      if (calc.exempt) multiHouseNote = null;
      else if (is2House && !historicalOrdinary) {
        if (answers.otherHouseSource === 'bought' && answers.newHouseDate) {
          multiHouseNote = `입력하신 취득일 기준, 일시적 2주택 비과세 요건(① 종전 집 취득 1년 후 새 집 취득 ② 새 집 취득 후 ${cgtTemp2Phrase(cgtTemp2Years(answers))} 내 종전 집 양도 ③ 종전 집 2년 이상 보유 — 소득세법 시행령 §155①)을 충족하지 못해 과세됩니다.`;
        } else if (answers.otherHouseSource === 'inherited') {
          if (!answers.inheritanceDate) {
            multiHouseNote = '상속받은 날(상속개시일)을 입력하면 상속주택 비과세 여부를 자동 판정합니다. 미입력 시 일반 2주택으로 과세됩니다.';
          } else if ((answers.acquiredDate || '') > answers.inheritanceDate) {
            multiHouseNote = `지금 파는 집을 상속개시일(${answers.inheritanceDate}) 이후에 취득하여, 상속주택 비과세(소령 §155② — 일반주택을 상속개시 당시 보유) 대상이 아닙니다. 일반 2주택으로 과세됩니다.`;
          } else {
            multiHouseNote = '상속주택 비과세 요건(일반주택 2년 이상 보유 등)을 충족하지 못해 과세됩니다. 정확한 판정은 상담으로 확인해 드립니다.';
          }
        }
      }

      /* 엔진 값(calc) 위에 «사실관계 안내문»과 표시용 날짜 정보만 얹는다 — 금액은 건드리지 않는다 */
      calc.expenses = Number(answers.expenses) || 0;
      calc.multiHouseNote = multiHouseNote;
      calc.landCaveat = landCaveat;
      calc.ipjuCaveat = ipjuCaveat;
      calc.replCaveat = replCaveat;
      calc.concurrentRightCaveat = concurrentRightCaveat;
      /* 「모름」 — 2년 규칙 구간에서 temp2Zone 을 모르면 엔진은 2년 기준으로 계산한다. 그 전제를 결과에 밝힌다. */
      if (is2House && answers.otherHouseSource === 'bought' && cgtTemp2Visible(answers) && cgtTemp2Years(answers) === null) {
        calc.temp2Assumption = '새 집을 살 때 두 집이 모두 조정대상지역이었는지 「모름」으로 답하셨습니다. 이 계산은 두 집이 모두 조정대상지역이었다고 보아, 종전 집을 새 집 취득일부터 2년 안에 팔아야 일시적 2주택 비과세로 계산했습니다(소득세법 시행령 §155①). 그 밖이라면 기한은 3년입니다.';
      }
      calc.acquiredDate = answers.acquiredDate || '';
      calc.transferDate = answers.transferDate || isoDate(new Date());
      calc.holdYears = years;
      calc.residenceYears = residenceYears;

      // ── "이 집 지금 팔지 말지" — 양도 시점 최적화 (분양권 제외: 단일세율이라 시점 효과 적음) ──
      // 양도시점 최적화 제외: 분양권(60/70 단일세율)·입주권(장특 인가전 한정·승계배제로 시점효과 미미)
      // 보조 호출 — 실패(연결·거부·무효 응답)하면 이 부분만 표시하지 않고 본 결과는 유지한다.
      if (calc.precise && assetType !== 'presale' && !isOccupancy) {
        try {
          const scns = await computeScenarios(answers);
          const now = cgtScenarioNow(scns);
          if (now && scns.length > 1) {
            const best = scns.reduce((a, b) => (b.tax < a.tax ? b : a), now);
            // 표에는 "지금 + 절세되는 미래"만 노출 (세금이 늘어나는 미래는 비교가 아니라 혼란 → 제외)
            calc.scenarios = scns.filter(s => s.now || s.tax < now.tax);
            if (!best.now && best.tax < now.tax) {
              const saving = now.tax - best.tax;
              const months = Math.max(1, Math.round((new Date(best.date) - new Date(now.date)) / (30.44 * 24 * 3600 * 1000)));
              calc.timingTip = { saving, months, date: best.date, label: best.label, exempt: best.exempt };
            }
          }
        } catch (e) { /* 시나리오 실패해도 본 결과는 유지 */ }
      }

      // ── 비과세 기한 경고 — 지금 비과세인 일시적 2주택(사서 갈아탐)이면 «처분 기한 다음 날»을 엔진에 직접 물어본다.
      //    보유기간 시나리오(보유 기념일)에 기대면 기한이 그 날짜들보다 뒤일 때 경고가 빠진다(Codex TASK-261004-022 R2-F1).
      //    기한 연수는 cgtTemp2DeadlineYears(소득세법 시행령 §155①). 「모름」(null)이면 엔진과 같은 2년 기준으로 날짜를 잡고
      //    두 기한을 함께 안내한다. 보조 호출이므로 실패하면 이 안내만 생략한다.
      if (calc.precise && calc.totalTax === 0 && is2House && answers.otherHouseSource === 'bought'
          && isValidISODate(answers.newHouseDate || '')) {
        try {
          const deadlineYears = cgtTemp2DeadlineYears(answers);
          const deadline = addYears(new Date(answers.newHouseDate + 'T00:00:00'), deadlineYears || 2);
          const todayD = new Date((answers.transferDate || isoDate(new Date())) + 'T00:00:00');
          /* 기한 «당일»도 포함한다 — 그날이 마지막 비과세 가능일이다(Codex TASK-261004-022 R3-F2) */
          if (deadline >= todayD) {
            const after = new Date(deadline); after.setDate(after.getDate() + 1);
            const ejD = await callEngineBody({ ...mapAnswersToTransfer(answers), transfer_date: isoDate(after) });
            const cD = cgtAcceptedCalc(ejD);
            if (cD && cD['총세부담'] > 0) calc.deadlineWarn = { date: isoDate(deadline), missedTax: cD['총세부담'], years: deadlineYears };
          }
        } catch (e) { /* 기한 안내만 생략 */ }
      }

      // ── 처분 순서 전략 — 다주택(2·3주택)이 과세될 때: 다른 집 먼저 정리 후 이 집을 1주택 비과세로 ──
      // (보유기간 재기산은 2022.5.10 폐지 → 1주택이 되면 당초 보유기간으로 즉시 1세대1주택 판정)
      if (calc.precise && (is2House || is3House) && calc.totalTax > 0) {
        try {
          const oneBody = { ...mapAnswersToTransfer(answers), housing_count: 1 };
          delete oneBody.exemption_special_type; delete oneBody.new_house_acquisition_date; delete oneBody.temp2_both_regulated;
          delete oneBody.inherited_house_count; delete oneBody.inheritance_start_date;
          const ejO = await callEngineBody(oneBody);
          const cO = cgtAcceptedCalc(ejO);
          if (cO && cO['총세부담'] < calc.totalTax) {
            calc.orderTip = { tax: cO['총세부담'], saving: calc.totalTax - cO['총세부담'], exempt: cO['비과세여부'] };
          }
        } catch (e) { /* 무시 */ }
      }

      // claude 코멘터리
      const context = `
사용자 응답:
- 자산 유형: ${CGT_QS[0].opts.find(o => o[0] === assetType)?.[1]}
- 취득가: ${formatWon(acquired)}
- 양도가: ${formatWon(sold)}
- 양도차익(엔진): ${formatWon(calc.capGain)}
- 취득일: ${answers.acquiredDate || '미입력'} / 양도일: ${answers.transferDate || '오늘'}
- 보유기간: 약 ${years.toFixed(1)}년${(isHouse || assetType === 'replacement') && answers.moveInDate ? ` / 거주 약 ${residenceYears.toFixed(1)}년(전입 ${answers.moveInDate})` : ' / 거주정보 없음'}
- 조정대상지역: ${isHouse ? (answers.adjustedZone || '미응답') : '해당없음(비주택)'}
- 추가 맥락: ${answers.context || '(없음)'}

계산 결과(엔진):
- 과세표준: ${formatWon(calc.taxBase)}
- 양도소득세 본세: ${formatWon(calc.baseTax)}
- 지방소득세: ${formatWon(calc.localTax)}
- 총 세액: ${formatWon(calc.totalTax)}
- 실효세율: ${calc.effectiveRate.toFixed(1)}%
${calc.nonTaxableMsg ? '- 특이사항: ' + calc.nonTaxableMsg : ''}
`;

      const prompt = `당신은 한국 세법에 능통한 세무사입니다. 아래 양도소득세 계산 결과에 대해 납세자가 반드시 알아야 할 주의 포인트와 절세 여지를 JSON으로만 응답하세요. 단정적 결론은 피하고 "검토 필요", "가능성" 같은 표현을 사용하세요.

${context}

다음 JSON 스키마로만 응답:
{
  "headline": "한 문장 요약",
  "cautions": [
    {"title": "주의 포인트 제목", "detail": "2~3문장 설명"}
  ],
  "saving_ideas": [
    {"title": "절세 아이디어 제목", "detail": "2~3문장 설명"}
  ],
  "followup": ["추가로 확인할 자료·사실 1", "2", "3"]
}

cautions 3개, saving_ideas 2~3개.`;

      // 코멘터리는 실패해도 calc(엔진 결과)를 유지하도록 별도 try/catch
      let commentary;
      try {
        if (!(window.claude && window.claude.complete)) throw new Error('claude 미가용');
        const txt = await window.claude.complete(prompt);
        const match = txt.match(/\{[\s\S]*\}/);
        if (!match) throw new Error('JSON 추출 실패');
        commentary = JSON.parse(match[0]);
      } catch (cErr) {
        console.warn('코멘터리 생성 실패 — 기본 코멘터리 사용:', cErr);
        commentary = (calc.totalTax === 0 && !calc.exempt) ? {
          headline: calc.capGain < 0 ? '이 거래에는 양도차손이 발생해 예상 납부세액이 0원입니다.' : '입력한 거래의 예상 납부세액은 0원입니다.',
          cautions: [{title: '이 거래의 계산 결과', detail: '같은 해 다른 자산도 양도했다면 연간 신고세액은 달라질 수 있습니다.'}],
          saving_ideas: [],
          followup: ['양도·취득 계약서', '필요경비 증빙'],
        } : (calc.totalTax === 0) ? {
          // 비과세(또는 차익 없음) — 낼 세금 없음. "절세"가 아니라 "비과세 유지"가 핵심
          headline: '계산상 낼 양도소득세가 없습니다(비과세 또는 차익 없음). 비과세 요건을 끝까지 유지하는 것이 핵심입니다.',
          cautions: [
            { title: '비과세 요건 유지', detail: '양도일까지 보유·거주 요건과 1세대 구성, 양도 기한(일시적 2주택의 처분 기한 등)을 그대로 충족해야 비과세가 유지됩니다.' },
            { title: '입증 자료 준비', detail: '주민등록초본·실거래 내역 등 보유·거주·세대를 입증할 자료를 미리 갖춰 두세요.' },
            { title: '다른 주택·12억 초과', detail: '세대 내 다른 주택이 있거나 양도가가 12억을 넘으면 결과가 달라질 수 있어 사실관계 확인이 필요합니다.' },
          ],
          saving_ideas: [],
          followup: ['보유·거주·세대 입증 자료(주민등록초본 등)', '비과세 양도 기한(일시적 2주택 등)', '세대 내 다른 보유주택 여부'],
        } : {
          headline: '검증된 세무 엔진으로 계산한 정밀 결과입니다. 위 「절세 전략」(양도 시점·처분 순서)을 함께 검토하세요.',
          cautions: [
            { title: '정확한 취득일·양도일', detail: '보유기간을 실제 취득일·양도일로 입력하면 장기보유특별공제·중과 판정이 더 정확해집니다.' },
            { title: '다주택 중과·시점', detail: '다주택 중과는 양도 시점(2026.5.10 복원)에 따라 크게 달라집니다. 위 절세 전략을 확인하세요.' },
            { title: '세대·주택수', detail: '세대 구성과 보유 주택수에 따라 중과·비과세 결과가 달라질 수 있어 별도 검토가 필요합니다.' },
          ],
          saving_ideas: [
            { title: '양도 시점·처분 순서', detail: '위 「절세 전략」처럼 양도일을 조정하거나 처분 순서를 바꾸면 세부담이 크게 줄 수 있습니다.' },
            { title: '취득가액·필요경비 입증', detail: '취득세·중개비·자본적지출 등 입증 자료를 갖추면 과세표준을 줄일 수 있습니다.' },
          ],
          followup: ['정확한 취득일·양도일', '필요경비 영수증', '세대 구성·다른 보유주택'],
        };
      }
      setReport({ calc, commentary });
    } catch (e) {
      /* 자체 계산식(폴백)이 없으므로 «예외 → 간이 계산 결과»로 빠지는 길도 없다 — 오류 화면(다시 시도)으로 보낸다 */
      console.error(e);
      setErr(e.message || '분석 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  const goNext = () => { isLast ? runAnalysis() : setStep(s => s + 1); };
  const goPrev = () => { step === 0 ? onBack() : setStep(s => s - 1); };

  // ===== 결과 =====
  /* 로딩을 결과보다 먼저 본다 — 차단 화면의 「다시 시도」 중에 옛 차단 화면이 남아 있지 않게 */
  if (annualMode) return <JTTransferAnnualDirect initialDraft={annualDraft} onBack={draft=>{setAnnualDraft(draft);setAnnualMode(false);}} />;
  if (directMode === 'goodwill' || directMode === 'indirectStock') return <JTH7TaxDirect mode={directMode} initialDraft={directDrafts[directMode]} onBack={draft=>{setDirectDrafts(old=>({...old,[directMode]:draft}));setDirectMode(null);}} />;
  if (directMode === 'otherStock') return <JTH7TaxDirect mode="otherStock" initialDraft={directDrafts.otherStock} onBack={draft=>{setDirectDrafts(old=>({...old,otherStock:draft}));setDirectMode(null);}} />;
  if (directMode === 'facility') return <JTH7TaxDirect mode="facility" initialDraft={directDrafts.facility} onBack={draft=>{setDirectDrafts(old=>({...old,facility:draft}));setDirectMode(null);}} />;
  if (directMode === 'rights') return <JTH7TaxDirect mode="rights" initialDraft={directDrafts.rights} onBack={draft=>{setDirectDrafts(old=>({...old,rights:draft}));setDirectMode(null);}} />;
  if (directMode === 'landValue') return <JTLandStandardValueDirect initialDraft={directDrafts.landValue} onBack={draft=>{setDirectDrafts(old=>({...old,landValue:draft}));setDirectMode(null);}} />;
  if (directMode === 'nonbusiness') return <JTSupportReviewDirect initialMode="annual" initialDraft={directDrafts.nonbusiness} onBack={draft=>{setDirectDrafts(old=>({...old,nonbusiness:draft}));setDirectMode(null);}}/>;
  if (directMode === 'stock') return <JTStockTransferDirect initialDraft={directDrafts.stock} onBack={draft=>{setDirectDrafts(old=>({...old,stock:draft}));setDirectMode(null);}} />;
  if (directMode === 'split') return <JTTransferSplitDirect initialDraft={directDrafts.split} onBack={draft=>{setDirectDrafts(old=>({...old,split:draft}));setDirectMode(null);}} />;
  if (directMode === 'burdened') return <JTBurdenedGiftDirect initialDraft={directDrafts.burdened} onBack={draft=>{setDirectDrafts(old=>({...old,burdened:draft}));setDirectMode(null);}} />;

  if (loading) {
    return (
      <div className="jt-container jt-report-loading">
        <div className="jt-report-loading__spinner" />
        <h2>세액을 계산하고 있습니다</h2>
        <p>기본세율 · 장기보유특별공제 · 지방소득세를 반영합니다.</p>
        <p className="jt-report-loading__privacy" style={{ fontSize: 12.5, opacity: 0.6, marginTop: 10, lineHeight: 1.6 }}>
          {(window.JT_PRIVACY_NOTE || {})['engine'] || (window.JT_PRIVACY_NOTE || {}).engine}
        </p>
      </div>
    );
  }

  if (report && report.notSupported) {
    return (
      <div className="jt-container jt-report-loading">
        <h2>{report.title}</h2>
        <p style={{maxWidth: 580, margin: '12px auto', lineHeight: 1.7, opacity: 0.85}}>{report.message}</p>
        <div style={{marginTop: 24, display: 'flex', gap: 12, justifyContent: 'center'}}>
          <button className="jt-btn jt-btn--primary" onClick={() => { window.jtTrackCta && window.jtTrackCta('booking', 'report_cgt_result'); setRoute && setRoute('booking'); }}>상담 예약 <span className="jt-arrow">→</span></button>
          <button className="jt-btn jt-btn--ghost" data-testid="cgt-edit-result" onClick={() => { setReport(null); setErr(null); setStep(0); }}>입력 수정 후 다시 계산</button>
        </div>
      </div>
    );
  }

  if (report) {
    const { calc, commentary } = report;
    /* 엔진 값이 없거나(down·refused) 입력이 불확정이면 숫자를 내지 않는다 (261004: 자체 계산식 없음) */
    const cgtGaps = cgtFallbackGaps(answers, calc);
    const cgtBlocked = cgtGaps.length > 0;
    /* ★ 차단이면 «결과 화면을 아예 만들지 않는다» — 위 조기 반환과 같은 이유. */
    if (cgtBlocked) {
      /* 사유 구분: ①입력 불확정 → 'input' / 엔진이 거부 → 'refused' / 그 밖(연결 실패·미지정) → 'down' */
      const cgtBlockReason = cgtFallbackGaps(answers, { precise: true }).length > 0 ? 'input' : (calc.engineState === 'refused' ? 'refused' : 'down');
      /* 입력으로 돌아가기 — 답은 그대로 두고 커서만 옮긴다. 입력 불확정이면 그 문항(살 때 조정대상지역)으로 보낸다 */
      const cgtBackToInput = () => {
        setReport(null);
        if (answers.reviewed) { const i=visibleQs.findIndex(q=>q.id==='reviewed'); if(i>=0) setStep(i); }
        if (cgtBlockReason === 'input') {
          const i = visibleQs.findIndex(q => q.id === 'acqAdjustedZone');
          if (i >= 0) setStep(i);
        }
      };
      return (
        <div className="jt-container jt-report-result">
          <div className="jt-report-result__head">
            <button className="jt-report-shell__back" onClick={onBack}>← 세금 계산기</button>
            <div className="jt-report-result__meta"><span className="jt-tag">{cgtBlockReason === 'input' ? '정밀 계산 필요' : (cgtBlockReason === 'refused' ? (calc.engineReason === 'needs_input' ? '입력 보완 필요' : '현재 조건은 지원하지 않음') : '계산 엔진 연결 실패')}</span></div>
          </div>
          {/* 'down'·'refused' 는 패널 본문이 사유를 이미 말한다 — 같은 뜻의 사유 목록을 한 번 더 내지 않는다 */}
          {calc.engineMessage && <div role="alert" style={{padding:16,marginBottom:16,border:'1px solid #d6d6d6',borderRadius:8}}><strong>{calc.engineReason==='needs_input'?'입력을 보완해 주세요':'지원 범위를 확인해 주세요'}</strong><p>{window.jtEngineMessageForDisplay(calc.engineMessage)}</p><p>2027년 이후 양도 등 미지원 연도는 날짜를 임의로 바꾸어 계산하지 마세요.</p></div>}
          <JTFallbackBlocked gaps={cgtBlockReason === 'input' ? cgtGaps : []} onRetry={() => { setReport(null); runAnalysis(); }} reason={cgtBlockReason} />
          <p style={{ margin: '0 0 10px', fontSize: 14, lineHeight: 1.6 }}>지금까지 답하신 내용은 그대로 남습니다.</p>
          <div className="jt-report-q__nav" style={{ marginTop: 16 }}>
            <button className="jt-btn jt-btn--primary" onClick={cgtBackToInput}>입력 수정하러 돌아가기 →</button>
            <button className="jt-btn jt-btn--ghost" onClick={() => { setReport(null); setStep(0); setAnswers({ transferDate: isoDate(new Date()) }); }}>처음부터 다시</button>
          </div>
        </div>
      );
    }
    return (
      <div className="jt-container jt-report-result">
        <div className="jt-report-result__head">
          <button className="jt-report-shell__back" onClick={onBack}>← 세금 계산기</button>
          <div className="jt-report-result__meta">
            <span className="jt-tag">정밀계산</span>
            <span>양도소득세 간이 계산 · {new Date().toLocaleDateString('ko-KR')}</span>
          </div>
        </div>

        {!cgtBlocked && (
        <div className="jt-report-result__grade jt-grade-mid">
          <div className="jt-report-result__grade-label">
            총 세액 · 정밀 계산 (JT택스랩 엔진)
          </div>
          <div className="jt-report-result__grade-val">{formatWon(calc.totalTax)}</div>
          <p style={{fontSize: 13, opacity: 0.75, marginTop: 8, marginBottom: 12, letterSpacing: '0.02em'}}>
            {`※ 검증된 세무 엔진(${calc.engineVer || 'jt-tax-engine'})으로 계산 — 입력한 취득일·양도일·전입일로 보유기간·거주기간·2년 비과세 요건·장기보유특별공제·중과·비과세를 정밀 반영하고 단계별 법조문 근거를 제공합니다.`}
          </p>
          {calc.acquiredDate && (
            <p style={{fontSize: 13, opacity: 0.85, marginTop: 4, marginBottom: 10}}>
              📅 취득 {calc.acquiredDate} ~ 양도 {calc.transferDate} · 보유 {calc.holdYears.toFixed(1)}년
              {calc.residenceYears > 0 ? ` · 거주 ${calc.residenceYears.toFixed(1)}년` : ''}
            </p>
          )}
          <p>{commentary.headline}</p>
          {calc.nonTaxableMsg && <p style={{marginTop: 12, fontWeight: 500}}>{calc.nonTaxableMsg}</p>}
          {(answers.assetType === 'house_1' || answers.assetType === 'house_2') && !answers.moveInDate && calc.totalTax > 0 && (
            <p style={{marginTop: 12, fontWeight: 500, color: '#b8860b'}}>⚠️ 「전입(거주 시작)일」을 입력하지 않아 <strong>거주기간이 0년</strong>으로 계산됐습니다. 실제로 그 집에 사셨다면 전입일을 입력해 보세요 — 조정대상지역 1세대1주택(또는 일시적 2주택)의 <strong>거주 2년 비과세 요건</strong>이나 <strong>장기보유특별공제의 거주공제(보유+거주 최대 80%)</strong>가 적용돼 세금이 크게 줄 수 있습니다.</p>
          )}
          {calc.multiHouseNote && <p style={{marginTop: 12, fontWeight: 500}}>{calc.multiHouseNote}</p>}
          {calc.temp2Assumption && <p style={{marginTop: 12, fontWeight: 500, color: 'var(--color-text-warning, #854F0B)'}}>⚠️ {calc.temp2Assumption}</p>}
          {calc.landCaveat && <p style={{marginTop: 12, fontWeight: 500}}>{calc.landCaveat}</p>}
          {calc.ipjuCaveat && <p style={{marginTop: 12, fontWeight: 500}}>{calc.ipjuCaveat}</p>}
          {calc.concurrentRightCaveat && <p style={{marginTop: 12, fontWeight: 500}}>{calc.concurrentRightCaveat}</p>}
          {calc.replCaveat && <p style={{marginTop: 12, fontWeight: 500}}>{calc.replCaveat}</p>}
          {Array.isArray(calc.engineWarnings) && calc.engineWarnings
            .filter(w => w && ![calc.ipjuCaveat, calc.concurrentRightCaveat, calc.replCaveat, calc.landCaveat, calc.multiHouseNote, calc.temp2Assumption]
              .some(c => c && (c.includes(w) || w.includes(c))))
            .map((w, i) => (
              <p key={`ew${i}`} style={{marginTop: 12, fontWeight: 500, color: 'var(--color-text-warning, #854F0B)'}}>⚠️ {w}</p>
            ))}
          {calc.deadlineWarn && (
            <p style={{marginTop: 12, fontWeight: 500, color: 'var(--color-text-warning, #854F0B)'}}>
              ⚠️ 일시적 2주택 비과세는 기한이 있습니다 — {calc.deadlineWarn.years
                ? <React.Fragment>새 집 취득 후 {calc.deadlineWarn.years}년이 되는 <strong>{calc.deadlineWarn.date}까지</strong> 양도해야 비과세가 유지됩니다. 이 날을 넘기면 약 {formatWon(calc.deadlineWarn.missedTax)}이 부과됩니다.</React.Fragment>
                : <React.Fragment>새 집 취득 후 기한은 {cgtTemp2Phrase(null)}입니다. 2년이 되는 <strong>{calc.deadlineWarn.date}까지</strong> 양도하면 어느 경우에도 비과세가 유지되고, 이 날을 넘기면 두 집이 모두 조정대상지역이었다면 약 {formatWon(calc.deadlineWarn.missedTax)}이 부과됩니다.</React.Fragment>} (소득세법 시행령 §155①)
            </p>
          )}
        </div>
        )}

        {!cgtBlocked && (((calc.scenarios && calc.scenarios.length > 1)) || calc.orderTip) && (
          <section className="jt-report-result__section">
            <h3>이 집, 어떻게 팔면 세금이 줄까요? · 절세 전략</h3>
            {calc.orderTip && (
              <div style={{background: 'var(--color-background-success, #E1F5EE)', border: '1px solid #1D9E75', borderRadius: 8, padding: '12px 14px', marginBottom: 12}}>
                <strong>💡 처분 순서 — 다른 집을 먼저 정리해 이 집을 마지막(1주택)에 팔면: {formatWon(calc.orderTip.tax)}{calc.orderTip.exempt ? ' (비과세)' : ''}</strong>
                <span> — 지금({formatWon(calc.totalTax)})보다 이 집 세금이 약 {formatWon(calc.orderTip.saving)} 줄어듭니다.</span>
                <span style={{display: 'block', fontSize: 12, opacity: 0.75, marginTop: 6}}>※ 먼저 파는 다른 집은 그 집대로 과세되니 두 집을 합산해 비교하세요. 보유기간 재기산은 2022.5.10 폐지(당초 취득일 기산)라 1주택이 되면 즉시 비과세 판정됩니다.</span>
              </div>
            )}
            {calc.timingTip ? (
              <div style={{background: 'var(--color-background-success, #E1F5EE)', border: '1px solid #1D9E75', borderRadius: 8, padding: '12px 14px', marginBottom: 12}}>
                <strong>💡 양도 시점 — {calc.timingTip.label.split(' — ')[0]} 시점({calc.timingTip.date})에 팔면 약 {formatWon(calc.timingTip.saving)} 절세</strong>
                <span> — 지금보다 약 {calc.timingTip.months}개월 뒤{calc.timingTip.exempt ? ' (비과세 요건 충족)' : ''}.</span>
              </div>
            ) : (!calc.orderTip && calc.scenarios && calc.scenarios.length > 1 && (
              <p style={{marginBottom: 12, fontWeight: 500}}>지금 양도가 세금상 가장 유리하거나 비슷합니다. (아래 비교)</p>
            ))}
            {calc.scenarios && calc.scenarios.length > 1 && (
            <table className="jt-report-calc">
              <tbody>
                {calc.scenarios.map((s, i) => (
                  <tr key={i} style={s.tax === Math.min(...calc.scenarios.map(x => x.tax)) ? {fontWeight: 500} : null}>
                    <th>{s.now ? '지금 양도' : s.label}<span style={{display: 'block', fontSize: 12, opacity: 0.6, fontWeight: 400}}>{s.date}{s.exempt ? ' · 비과세' : ''}</span></th>
                    <td>{formatWon(s.tax)}{!s.now && s.tax < (calc.scenarios.find(x => x.now)?.tax ?? s.tax) ? <span style={{display: 'block', fontSize: 12, color: '#0F6E56'}}>− {formatWon((calc.scenarios.find(x => x.now)?.tax ?? s.tax) - s.tax)}</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
            <p style={{fontSize: 12, opacity: 0.7, marginTop: 8}}>※ 세금만 비교한 결과입니다. 시세 변동·자금 사정·보유 비용은 별도로 고려하세요. 정확한 전략은 상담에서.</p>
          </section>
        )}

        {/* 차단 시엔 계산 내역도 감춘다 — 헤드라인만 가리고 표를 남기면 막은 게 아니다 (Codex P0) */}
        {!cgtBlocked && (
        <section className="jt-report-result__section">
          <h3>계산 내역</h3>
          <table className="jt-report-calc">
            <tbody>
              {calc.expenses > 0 && (
                <tr><th>필요경비 (취득세·중개비·자본적지출 등)</th><td>− {formatWon(calc.expenses)}</td></tr>
              )}
              <tr><th>{calc.capGain < 0 ? '양도차손' : '양도차익'} (취득원가·필요경비 반영)</th><td>{formatWon(calc.capGain)}</td></tr>
              {calc.nonTaxableMsg && (
                <tr><th>비과세 반영 후 과세대상</th><td>{formatWon(calc.taxableAfter1House)}</td></tr>
              )}
              <tr><th>장기보유특별공제{calc.ltRate == null ? '' : ` (${(calc.ltRate * 100).toFixed(0)}%)`}</th><td>− {formatWon(calc.ltDeduction)}</td></tr>
              <tr><th>기본공제 적용 대상 금액</th><td>{formatWon(calc.afterLt)}</td></tr>
              <tr><th>기본공제</th><td>− {formatWon(calc.basicDeduction)}</td></tr>
              <tr><th><strong>과세표준</strong></th><td><strong>{formatWon(calc.taxBase)}</strong></td></tr>
              <tr><th>양도소득세 본세 (감면 후)</th><td>{formatWon(calc.baseTax)}</td></tr>
              <tr><th>지방소득세 (10%)</th><td>{formatWon(calc.localTax)}</td></tr>
              {Number.isFinite(calc.ruralTax) && <tr><th>농어촌특별세</th><td>{formatWon(calc.ruralTax)}</td></tr>}
              {Number.isFinite(calc.penaltyTax) && <tr><th>국세 가산세</th><td>{formatWon(calc.penaltyTax)}{calc.penaltyScope && <small style={{display:'block'}}>{calc.penaltyScope}</small>}</td></tr>}
              <tr className="jt-report-calc__total"><th>총 세액</th><td>{formatWon(calc.totalTax)}</td></tr>
              <tr><th>실효세율 (양도차익 대비)</th><td>{calc.effectiveRate.toFixed(1)}%</td></tr>
            </tbody>
          </table>
        </section>
        )}

        {!cgtBlocked && calc.costLedger && <section className="jt-report-result__section"><h3>원가·경비 귀속 명세</h3><p>{calc.costLedger.note}</p><table className="jt-report-calc"><tbody>{calc.costLedger.rows.map(r=><tr key={r.id}><th>{CGT_COST_ITEMS.find(([k])=>k===r.category)?.[1]||r.category} · {r.basis==='whole'?'전체 금액에 지분 적용':'귀속액 그대로'}</th><td>{r.attributed.toLocaleString('ko-KR')}원</td></tr>)}</tbody></table></section>}
        {calc.precise && calc.steps && calc.steps.length > 0 && (
          <section className="jt-report-result__section">
            <h3>단계별 계산 · 법조문 근거</h3>
            <table className="jt-report-calc">
              <tbody>
                {calc.steps.map((s, i) => (
                  <tr key={i}>
                    <th><JTCalculationStepLabel step={s} formatArticle={value =>
                      calc.transferDate.startsWith('2026-') && s['항목'] === 'Step 05. 양도차익'
                        ? '소득세법 제92조제2항제1호·제97조' : value} /></th>
                    <td>{formatStepValue(s['항목'], s['금액'])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <div className={calc.totalTax > 0 ? 'jt-report-result__grid' : ''}>
          <section className="jt-report-result__section">
            <h3>주의 포인트</h3>
            <ol className="jt-report-reasons">
              {(commentary.cautions || []).map((r, i) => (
                <li key={i}>
                  <div className="jt-report-reasons__head">
                    <span className="jt-report-reasons__n">{String(i + 1).padStart(2, '0')}</span>
                    <h4>{r.title}</h4>
                  </div>
                  <p>{r.detail}</p>
                </li>
              ))}
            </ol>
          </section>
          {calc.totalTax > 0 && (commentary.saving_ideas || []).length > 0 && (
            <section className="jt-report-result__section">
              <h3>절세 여지</h3>
              <ol className="jt-report-reasons">
                {commentary.saving_ideas.map((r, i) => (
                  <li key={i}>
                    <div className="jt-report-reasons__head">
                      <span className="jt-report-reasons__n">{String(i + 1).padStart(2, '0')}</span>
                      <h4>{r.title}</h4>
                    </div>
                    <p>{r.detail}</p>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>

        <section className="jt-report-result__section">
          <h3>추가 확인이 필요한 자료</h3>
          <ul className="jt-report-check">
            {(commentary.followup || []).map((c, i) => (
              <li key={i}><span className="jt-report-check__box">☐</span>{c}</li>
            ))}
          </ul>
        </section>

        <JTReportDisclaimer variant="inline" />
        {/* ★ 차단 중에는 «공유·전송»도 막는다 — 화면에서 금액을 가려도
            kakaoSummary·reportSummary·reportDetail 에 폴백 세액이 담겨 클립보드와
            Web3Forms 로 나간다 (260806 Codex P0). 막은 척이 되는 대표 경로다. */}
        {!cgtBlocked && (
        <JTReportConvert engineVersion={calc.engineVersion} calculationReview={calc.calculationReview}
          setRoute={setRoute}
          calcId="cgt"
          completeEligible={true}
          precise={calc.precise}
          reportType="양도소득세 간이 계산"
          reportTag="LEGACY"
          reportSummary={`총 세액 ${formatWon(calc.totalTax)} / 과세표준 ${formatWon(calc.taxBase)} / ${commentary.headline || ''}`}
          reportDetail={buildReportDetail(answers, calc, commentary)}
          kakaoSummary={buildKakaoSummary(answers, calc)}
          urgent={false}
        />
        )}

        <div className="jt-report-result__foot">
          <button type="button" data-testid="result-open-annual" onClick={()=>setAnnualMode(true)}>여러 부동산 연간 합산·정산</button>
          <button className="jt-btn jt-btn--ghost" data-testid="cgt-edit-result" onClick={() => { setReport(null); setErr(null); setStep(0); }}>입력 수정 후 다시 계산</button>
          <button className="jt-btn jt-btn--ghost" onClick={() => window.print()}>PDF / 인쇄</button>
        </div>
      </div>
    );
  }

  if (err) {
    return (
      <div className="jt-container jt-report-loading">
        <h2>일시적인 오류입니다</h2>
        <p>{err}</p>
        <p className="jt-report-loading__privacy" style={{ fontSize: 12.5, opacity: 0.6, marginTop: 10, lineHeight: 1.6 }}>
          {(window.JT_PRIVACY_NOTE || {})['engine'] || (window.JT_PRIVACY_NOTE || {}).engine}
        </p>
        <div style={{marginTop: 24, display: 'flex', gap: 12, justifyContent: 'center'}}>
          <button className="jt-btn jt-btn--primary" onClick={() => { setErr(null); runAnalysis(); }}>다시 시도</button>
          <button className="jt-btn jt-btn--ghost" onClick={onBack}>허브로 돌아가기</button>
        </div>
      </div>
    );
  }

  return (
    <div className="jt-container">
      <JTReportShell inputReview={{questions:visibleQs,answers,onEdit:index=>{inputSession.invalidate();setStep(index);}}}
        title="양도소득세 간이 계산"
        subtitle="취득·양도·보유·거주 정보로 추정 세액을 계산합니다."
        stepIdx={safeStep}
        stepTotal={total}
        onBack={goPrev}
        tag="LIVE"
      >
        <button type="button" onClick={()=>{inputSession.invalidate();setDirectMode('nonbusiness');}}>비사업용 토지만 연간합산</button>
        <button type="button" data-testid="open-annual-direct" onClick={()=>setAnnualMode(true)}>여러 부동산 연간 합산·기신고·납부 정산</button>
        <button type="button" onClick={()=>setDirectMode('goodwill')}>영업권·사업용 부동산 합산</button>
        <button type="button" onClick={()=>setDirectMode('indirectStock')}>기타자산 주식 1단계 간접보유</button>
        <button type="button" data-testid="open-other-stock-direct" onClick={()=>setDirectMode('otherStock')}>기타자산 주식 양도 계산</button>
        <button type="button" data-testid="open-facility-direct" onClick={()=>setDirectMode('facility')}>회원권·시설물이용권 양도 계산</button>
        <button type="button" data-testid="open-rights-direct" onClick={()=>setDirectMode('rights')}>등기 권리 양도 계산</button>
        <button type="button" data-testid="open-stock-direct" onClick={()=>setDirectMode('stock')}>주식 양도 계산</button>
        <button type="button" data-testid="open-land-value-direct" onClick={()=>setDirectMode('landValue')}>최초 공시 전 토지 기준시가</button>
        <button type="button" data-testid="open-split-direct" onClick={()=>setDirectMode('split')}>토지 분할취득 계산</button>
        <button type="button" data-testid="open-burdened-direct" onClick={()=>setDirectMode('burdened')}>부담부증여 원자료 계산</button>
        <div className="jt-report-q">
          {cur.section && (
            <div style={{display: 'inline-block', fontSize: 12, fontWeight: 700, letterSpacing: '0.04em', color: '#fff', background: '#111', borderRadius: 4, padding: '4px 10px', marginBottom: 12}}>
              {cur.section}
            </div>
          )}
          <h2>{cur.q}</h2>
          {cur.sub && <p className="jt-report-q__sub">{cur.sub}</p>}

          {cur.reviewed && <><CGTReviewedInputs value={{...(answers.reviewed||{}),convertedEnabled:answers.assetType==='commercial'&&answers.costMethod==='converted'}} onChange={v=>setAns('reviewed',v)} />{reviewedIssue && <p role="alert" style={{color:'#a62323',marginTop:16}}>{reviewedIssue}</p>}</>}
          {cur.freeform && (
            <textarea
              aria-label={cur.qFor ? cur.qFor(answers) : cur.q} className="jt-report-q__textarea"
              maxLength={200}
              placeholder="예: 조정대상지역이며 분양권을 보유한 상태입니다"
              value={answers[cur.id] || ''}
              onChange={(e) => setAns(cur.id, e.target.value)}
            />
          )}

          {cur.numeric && (
            <JTNumericInput
              aria-label={cur.qFor ? cur.qFor(answers) : cur.q} className="jt-report-q__input"
              type="text"
              inputMode="numeric"
              placeholder={cur.placeholder}
              value={answers[cur.id]}
              onChange={(e) => window.jtSetNumericAns(setAns, cur.id, e.target.value, true)}
            />
          )}

          {cur.date && (
            <input
              aria-label={cur.qFor ? cur.qFor(answers) : cur.q} className="jt-report-q__input"
              type="text"
              inputMode="numeric"
              placeholder="예: 2018-03-15 (숫자 8자리로 입력)"
              value={answers[cur.id] || ''}
              onChange={(e) => {
                // 숫자만 받아 YYYY-MM-DD로 자동 정리 (연도 6자리 넘침 방지)
                let d = e.target.value.replace(/[^0-9]/g, '').slice(0, 8);
                if (d.length > 6) d = d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6);
                else if (d.length > 4) d = d.slice(0, 4) + '-' + d.slice(4);
                setAns(cur.id, d);
              }}
            />
          )}

          {!cur.reviewed && !cur.freeform && !cur.numeric && !cur.date && (
            <div className="jt-report-q__opts">
              {cur.opts.map(([v, label, hint]) => {
                const selected = answers[cur.id] === v;
                return (
                  <button
                    key={v}
                    className={`jt-report-q__opt ${selected ? 'is-selected' : ''}`}
                    onClick={() => setAns(cur.id, v)}
                  >
                    <span className="jt-report-q__opt-bullet">{selected ? '●' : '○'}</span>
                    <span className="jt-report-q__opt-body">
                      <span className="jt-report-q__opt-label">{label}</span>
                      {hint && <span className="jt-report-q__opt-hint">{hint}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="jt-report-q__nav">
          <button className="jt-btn jt-btn--ghost" onClick={goPrev}>
            {step === 0 ? '← 허브' : '← 이전'}
          </button>
          <button className="jt-btn jt-btn--primary" onClick={goNext} disabled={!canNext()}>
            {isLast ? '리포트 생성 →' : '다음 →'}
          </button>
        </div>
      </JTReportShell>
    </div>
  );
}
window.JTReportCGT = JTReportCGT;
