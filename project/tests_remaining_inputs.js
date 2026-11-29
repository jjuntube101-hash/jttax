const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert/strict'),esbuild=require('esbuild');
function load(name,functions){const s=fs.readFileSync(path.join(__dirname,'src/Report'+name+'.jsx'),'utf8'),env=vm.createContext({React:{useState(){},createElement(){}},Date,Number,String,Object,Math,JSON,window:{jtLaw:(_k,v)=>v,jtFallbackGaps:r=>r.filter(x=>x.when).map(x=>x.why)}});vm.runInContext(esbuild.transformSync(s,{loader:'jsx'}).code+'\nglobalThis.api={'+functions.join(',')+'}',env);return env.api;}
const inh=load('Inheritance',['mapAnswersToInheritance']),prop=load('Property',['mapAnswersToProperty','propFallbackGaps']),comp=load('Comprehensive',['mapAnswersToComprehensive','compFallbackGaps','COMP_QS']),cgt=load('CGT',['mapAnswersToTransfer','cgtReviewedPayload','CGT_QS']),acq=load('Acquisition',['mapAnswersToAcquisition','acqNormalizeAnswers','mapAcqBasisInputs']);
let checks=0;const rows=[];const plain=x=>JSON.parse(JSON.stringify(x));function test(n,f){f();checks++;console.log('PASS '+n);}
function add(name,endpoint,a,fn){rows.push({name,endpoint,answers:a,request:plain(fn(a))});}
const ia={estateValue:2000000000,isResident:'yes',hasSpouse:'no',numChildren:'2',reinherit:'yes',reinheritYears:3,priorInheritanceTax:20000000,priorEstate:1000000000,reInherited:500000000};
for(const years of [1,3,10])add('reinherit-'+years,'inheritance',{...ia,reinheritYears:years},inh.mapAnswersToInheritance);
for(const key of ['reinheritYears','priorInheritanceTax','priorEstate','reInherited'])test('missing '+key,()=>assert.throws(()=>inh.mapAnswersToInheritance({...ia,[key]:''})));
test('reinherit off drops stale fields',()=>assert.equal(inh.mapAnswersToInheritance({...ia,reinherit:'no'}).prior_estate_value,undefined));
test('reinherit ratio over 100 blocked',()=>assert.throws(()=>inh.mapAnswersToInheritance({...ia,reInherited:1100000000})));
const pa={propertyKind:'주택',standardValue:500000000,ownerType:'corporate',isOneHouse:'yes',priorYearStandardValue:'input',priorYearStandardValueAmount:450000000,housingTaxedBefore2024:'yes',priorYearTax:100000,priorYearUrbanTax:50000};
add('property-corporate','property',pa,prop.mapAnswersToProperty);
test('corporate house does not use personal single-home relief',()=>{const b=prop.mapAnswersToProperty(pa);assert.equal(b.owner_is_corporation,true);assert.notEqual(b.is_one_house,true);});
test('corporate house retains prior-value requirement',()=>{assert.equal(prop.mapAnswersToProperty({...pa,priorYearStandardValue:''}),null);assert(prop.propFallbackGaps({...pa,priorYearStandardValue:''},{precise:true}).length);});
test('switch to individual omits corporation',()=>assert.equal(prop.mapAnswersToProperty({...pa,ownerType:'person'}).owner_is_corporation,undefined));
const ca={ownerType:'corporate',corporateType:'일반',corporateHouseCount:2,totalValue:2000000000,housingCount:'one',ownership:'joint',ownShare:50,ownerAge:75,holdingYears:20};
for(const type of ['일반','공익법인_직접사용','공공주택사업자등','공익법인_기타'])add('comprehensive-'+type,'comprehensive',{...ca,corporateType:type},comp.mapAnswersToComprehensive);
test('corporate ignores all stale personal relief',()=>{const b=comp.mapAnswersToComprehensive(ca);assert.equal(b.is_one_house,false);for(const k of ['ownership_share','owner_age','holding_years','one_house_exceptions'])assert.equal(b[k],undefined);assert.equal(comp.compFallbackGaps(ca,{precise:true}).length,0);});
for(const patch of [{corporateType:''},{corporateHouseCount:''},{corporateHouseCount:1.5},{priorYearTotalTax:-1}])test('corporate missing/invalid facts',()=>{assert.equal(comp.mapAnswersToComprehensive({...ca,...patch}),null);assert(comp.compFallbackGaps({...ca,...patch},{precise:true}).length);});
const ta={assetType:'commercial',nonHouseType:'land',landUse:'business',acquiredDate:'2015-01-01',transferDate:'2026-01-01',sold:800000000,acquired:123456,costMethod:'converted',expenses:10000000,reviewed:{convertedAcq:100000000,convertedTransfer:400000000,convertedExpense:'estimate',convertedAcqSource:'합성 취득 기준시가 증빙',convertedTransferSource:'합성 양도 기준시가 증빙',convertedNote:'합성 순차적용 불가 검토',convertedConfirmed:true}};
for(const mode of ['estimate','actual'])add('converted-'+mode,'transfer',{...ta,expenses:mode==='actual'?400000000:10000000,nonHouseType:mode==='actual'?'commercial':'land',reviewed:{...ta.reviewed,convertedExpense:mode}},cgt.mapAnswersToTransfer);
test('converted ignores stale actual acquisition price',()=>assert.equal(cgt.mapAnswersToTransfer(ta).acquisition_price,0));
test('converted missing review blocked',()=>assert.throws(()=>cgt.mapAnswersToTransfer({...ta,reviewed:{...ta.reviewed,convertedConfirmed:false}})));
test('converted off omits all basis fields',()=>assert.equal(cgt.mapAnswersToTransfer({...ta,costMethod:'actual'}).converted_context,undefined));
test('converted skips actual price question',()=>assert.equal(cgt.CGT_QS.find(q=>q.id==='acquired').showIf(ta),false));
test('converted missing source blocked',()=>assert.throws(()=>cgt.mapAnswersToTransfer({...ta,reviewed:{...ta.reviewed,convertedAcqSource:''}})));
const aa={acquisitionType:'증여',propertyType:'상가사무실',propertyValue:100000000,giftBaseChoice:'standard',giftChoiceDate:'2026-06-01',giftWholeStandard:80000000,giftPartStandard:40000000};
add('acquisition-standard','acquisition',aa,acq.mapAnswersToAcquisition);
test('gift standard whole threshold enforced',()=>assert.throws(()=>acq.mapAnswersToAcquisition({...aa,giftWholeStandard:100000001})));
test('gift standard type change removes stale election',()=>assert.equal(acq.mapAnswersToAcquisition({...aa,acquisitionType:'매매'}).gift_tax_base_choice,undefined));
const share={acquisitionType:'매매',propertyType:'주택',propertyValue:400000000,exclusiveArea:84,acquirerType:'person',housingCount:1,isRegulatedArea:'no',wholeHouseValue:800000000};
add('acquisition-share','acquisition',share,acq.mapAnswersToAcquisition);
test('whole house cannot be below share consideration',()=>assert.throws(()=>acq.mapAnswersToAcquisition({...share,wholeHouseValue:300000000})));
test('corporate hides stale personal questions and summaries',()=>{for(const id of ['housingCount','deemedOneHouse','secondValue','ownership','ownShare','ownerAge','holdingYears'])assert.equal(comp.COMP_QS.find(q=>q.id===id).showIf(ca),false);});
test('gift date missing blocked',()=>assert.throws(()=>acq.mapAnswersToAcquisition({...aa,giftChoiceDate:''})));
const ba={mode:'original_standard',date:'2026-10-21',owner:'individual',propertyType:'상가사무실',standardValue:'100000000',actualValue:'999999999',basisConfirmed:true,scopeConfirmed:true};
test('original standard maps exact verified contract, never stale actual value',()=>assert.deepEqual(plain(acq.mapAcqBasisInputs(ba)),{acquisition_type:'원시취득',property_type:'상가사무실',is_housing:false,is_corporate:false,acquisition_date:'2026-10-21',property_value:0,standard_value:100000000,original_tax_base_context:'noncorporate_building_construction_unverifiable'}));
for(const patch of [{mode:''},{owner:''},{owner:'corporate'},{date:''},{date:'2025-10-21'},{date:'2027-01-01'},{date:'2026-02-30'},{date:'2026-1-1'},{propertyType:'토지'},{basisConfirmed:false},{basisConfirmed:'true'},{scopeConfirmed:false},...['',0,-1,0.5,'NaN','9007199254740992'].map(standardValue=>({standardValue}))])test('original incomplete/out-of-scope facts block '+JSON.stringify(patch),()=>assert.throws(()=>acq.mapAcqBasisInputs({...ba,...patch})));
test('switch standard to actual omits stale standard context',()=>{const p=acq.mapAcqBasisInputs({...ba,mode:'original_actual',actualValue:'120000000'});assert.equal(p.property_value,120000000);assert.equal(p.standard_value,undefined);assert.equal(p.original_tax_base_context,undefined);});
test('housing requires positive area',()=>{assert.throws(()=>acq.mapAcqBasisInputs({...ba,propertyType:'주택'}));assert.equal(acq.mapAcqBasisInputs({...ba,propertyType:'주택',area:'84.4'}).exclusive_area,84.4);});
test('land drops stale original/corporate/housing data and preserves actual day',()=>assert.deepEqual(plain(acq.mapAcqBasisInputs({...ba,mode:'land_purchase',date:'2025-07-15',actualValue:'300000000',owner:'corporate',area:100})),{acquisition_type:'유상취득',property_type:'토지',is_housing:false,property_value:300000000,acquisition_date:'2025-07-15'}));
for(const [name,patch] of [['original-standard',{}],['original-standard-edit',{standardValue:'200000000'}],['original-actual',{mode:'original_actual',actualValue:'120000000'}],['land-dated',{mode:'land_purchase',date:'2025-07-15',actualValue:'300000000'}],['original-unsupported-year',{mode:'original_actual',date:'2025-10-21',actualValue:'120000000'}]])add(name,'acquisition',{...ba,...patch},acq.mapAcqBasisInputs);
if(process.env.WEB_REMAINING_REQUESTS)fs.writeFileSync(process.env.WEB_REMAINING_REQUESTS,JSON.stringify(rows,null,2));
console.log('PASS '+checks+' checks; '+rows.length+' mapped HTTP cases');

test('prior date replaces stale manual years',()=>{const b=inh.mapAnswersToInheritance({...ia,deathDate:'2026-10-10',priorInheritanceDate:'2025-10-09',reinheritYears:99});assert.equal(b.prior_inheritance_date,'2025-10-09');assert.equal(b.years_since_prior,undefined);});
for(const d of ['2027-01-01','2026-10-10','2025-02-30'])test('invalid prior date '+d,()=>assert.throws(()=>inh.mapAnswersToInheritance({...ia,deathDate:'2026-10-10',priorInheritanceDate:d})));
test('prior date requires current date',()=>assert.throws(()=>inh.mapAnswersToInheritance({...ia,priorInheritanceDate:'2025-01-01'})));
test('past reinheritance not silently calculated',()=>assert.throws(()=>inh.mapAnswersToInheritance({...ia,deathDate:'2019-10-10',historicalChildAges:'30,35'})));
test('reinherit off discards stale date',()=>assert.equal(inh.mapAnswersToInheritance({...ia,reinherit:'no',priorInheritanceDate:'2027-01-01'}).prior_inheritance_date,undefined));

for(let year=2020;year<=2025;year++)test('historical reinheritance date '+year,()=>{const b=inh.mapAnswersToInheritance({...ia,deathDate:year+'-10-10',historicalChildAges:'30,35',priorInheritanceDate:(year-1)+'-10-10',burialFacilityExpenses:'0'});assert.equal(b.prior_inheritance_date,(year-1)+'-10-10');assert.equal(b.short_term_re_inheritance,true);});
test('historical reinheritance requires exact prior date',()=>assert.throws(()=>inh.mapAnswersToInheritance({...ia,deathDate:'2020-10-10',historicalChildAges:'30,35',priorInheritanceDate:''})));

const youth = load('YouthStartup', ['mapAnswersToYouth', 'ysApplyAnswer', 'ysMilitaryReview']);
const historyAnswers = {foundingDate:'2017-06-01', entityType:'개인', birthDate:'1994-04-17',
  historyTaxYear:'2017', historyFirst:'2017', annualRevenue:'200000000', expectedTax:'600000000',
  industryCode:'722000', historyArea:'yes', historyGrowth:'yes'};
test('startup date edit clears filing facts and preserves founder and industry', () => {
  const a = youth.ysApplyAnswer(historyAnswers, 'foundingDate', '2024-06-01');
  for (const key of ['historyTaxYear','historyFirst','annualRevenue','expectedTax','historyArea','historyGrowth']) assert.equal(a[key], undefined);
  assert.equal(a.birthDate, historyAnswers.birthDate);
  assert.equal(a.industryCode, historyAnswers.industryCode);
  assert.equal(youth.ysApplyAnswer(historyAnswers,'foundingDate',historyAnswers.foundingDate), historyAnswers);
});
test('startup quick calculation never submits hidden detail answers', () => {
  for (const foundingDate of ['2024-06-01','2025-06-01']) {
    const b = youth.mapAnswersToYouth({...historyAnswers,foundingDate}, undefined, undefined, 'quick');
    for (const key of ['tax_year','first_income_year','expected_annual_tax','annual_revenue','historical_overcrowding']) assert.equal(b[key], undefined);
  }
});
test('startup filing-year edit retains first income but clears that year’s tax', () => {
  const a = youth.ysApplyAnswer(historyAnswers,'historyTaxYear','2020');
  assert.equal(a.historyFirst,'2017');
  assert.equal(a.annualRevenue,undefined);
  assert.equal(a.expectedTax,undefined);
  assert.equal(a.historyGrowth,undefined);
});
test('startup military service overlapping founding or close to age cutoff requires records', () => {
  const a = {foundingDate:'2024-06-01',birthDate:'1987-06-01',enlistDate:'2005-03-01',dischargeDate:'2007-03-02'};
  assert(youth.ysMilitaryReview(a));
  assert(youth.ysMilitaryReview({...a,dischargeDate:'2025-01-01'}));
  assert(!youth.ysMilitaryReview({...a,birthDate:'1990-06-01'}));
  assert(!youth.ysMilitaryReview({...a,enlistDate:'',dischargeDate:''}));
});
test('youth request distinguishes zero revenue and tax from blank fields', () => {
  const paid = youth.mapAnswersToYouth({annualRevenue: '0', expectedTax: '0'});
  assert.equal(paid.annual_revenue, 0);
  assert.equal(paid.expected_annual_tax, 0);
  const blank = youth.mapAnswersToYouth({annualRevenue: '', expectedTax: ''});
  assert.equal(blank.annual_revenue, undefined);
  assert.equal(blank.expected_annual_tax, undefined);
});
test('youth request only includes the previous industry for applicable business types', () => {
  for (const businessType of ['폐업후재개', '사업승계', '신규창업', '법인전환']) {
    const request = youth.mapAnswersToYouth({businessType, priorBusinessCode: '525103'});
    assert.equal(request.prior_business_code, ['폐업후재개', '사업승계'].includes(businessType) ? '525103' : undefined);
  }
});
