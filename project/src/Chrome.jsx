/* global React */
const { useEffect, useState } = React;

/* ⚠️ 라우팅 링크가 href 없는 <a> 라 «키보드로 조작할 수 없었다» — Tab 포커스가
   안 가고 Enter 도 안 먹었다 (260805 Codex R12 P1).
   경로가 setRoute 호출이라 정적 href 를 붙일 수 없는 곳이 섞여 있어,
   tabIndex·role=link 와 함께 Enter/Space 를 클릭으로 옮겨 준다. */
function jtKeyActivate(e) {
  if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
    e.preventDefault();
    if (e.currentTarget && e.currentTarget.click) e.currentTarget.click();
  }
}
window.jtKeyActivate = jtKeyActivate;

/* 실링크(<a href>) 위에서 SPA 라우팅을 우선하는 클릭 핸들러 팩토리 (260830 상업 랜딩).
   보조키(새 탭)·중클릭이면 href 로 정적 페이지에 가게 두고, 일반 클릭만 SPA 로 돌린다
   — 홈 계산기 CTA(Home.jsx, 260830 SEO 파일럿 확정 #1)와 같은 패턴의 공용화. */
function jtNavGo(fn) {
  return function (e) {
    if (e && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0)) return;
    if (e && e.preventDefault) e.preventDefault();
    fn();
  };
}
window.jtNavGo = jtNavGo;



// 카톡 상담 링크 — 모바일은 1:1 채팅 바로 열기, PC는 채널 홈으로(로그인 에러 화면 회피)
window.jtKakaoUrl = function () {
  const D = window.JT_DATA.firm;
  const isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '');
  return isMobile ? D.kakaoChatUrl : (D.kakaoChannelUrl || D.kakaoChatUrl);
};

// ============ GA4 상담 CTA 통일 계측 ============
// 모든 상담 지점(PC·모바일)에서 표준 이벤트 cta_click 1개로 발화한다.
//   channel : 'call' | 'kakao' | 'booking' | 'email'
//   location: 'sticky' | 'nav' | 'hero' | 'channels' | 'contact' | 'footer' | 'cta_band'
//             | 'proof' | 'faq' | 'home_report' | 'services' | 'booking_top' | 'booking_confirm'
//             | 'report_hub' | 'report_result' | 'report_banner' | 'report_slots' ...
// 기존 이벤트(mcta_* 등)는 과거 데이터 연속성을 위해 그대로 두고, cta_click을 추가 발화한다.
// gtag 미로드 환경(로컬 실행·광고차단)에서는 조용히 무시 — 에러를 내지 않는다.
window.jtTrackCta = function (channel, location, extra) {
  /* 260906 C0 — 예약 CTA 를 누른 «최초» 위치를 세션에 남긴다(booking_origin).
     booking_submit 에 동봉해 «어느 버튼에서 온 예약인가»를 GA4 에서 셀 수 있게 한다.
     계측이 본업을 망치지 않게 별도 try 로 감싼다. */
  try { if (channel === 'booking' && window.jtBookingOrigin) window.jtBookingOrigin.record(location); } catch (_e0) {}
  try {
    if (typeof window.gtag === 'function') {
      window.gtag('event', 'cta_click', Object.assign({ channel: channel, location: location }, extra || {}));
    }
  } catch (_e) {}
};

/* ============ 안전한 GA4 이벤트 발화 ============
   ⚠️ 왜 래퍼가 필요한가 (260808 Codex R1 P1):
     리드 폼에서 전환 이벤트를 «전송 성공 뒤»로 옮기면서 try 블록 «안»에 들어갔다.
     그런데 gtag 는 광고차단기·확장프로그램·CSP 환경에서 throw 할 수 있다. 그러면 —
       fetch 성공 → gtag throw → catch → 「전송에 실패했습니다」
     즉 «사무소에는 접수됐는데 방문자에게는 실패로 보이는» 최악의 조합이 된다.
     계측이 본업(리드 접수)을 망치면 안 된다 — 삼키고 조용히 지나간다. */
window.jtEvent = function (name, params) {
  try {
    if (typeof window.gtag === 'function') window.gtag('event', name, params || {});
  } catch (_e) {}
};

// ============ 예약 유래 (booking_origin) — 260906 C0 계측 ============
/* 왜 필요한가: booking_submit 은 topic·channel 만 보내 «홈에서 시작한 예약»을 셀 수 없었다
   (개편계획_v2_260906 A-7 · Codex R2-F4). 홈 개편(C3+C4) 전후 «홈 유래 예약률» 기준선을
   재려면 예약 CTA 를 누른 위치(location)와 그때의 route 를 세션 최초 1회 고정해 둔다.
   설계 원칙 — ①jtAttribution 과 같은 «최초 1회 고정·덮어쓰기 금지» ②location 은 소스의
   jtTrackCta('booking', …) 리터럴 폐집합(ALLOWED)만, 밖의 값은 'other' ③금액·개인정보 없음
   ④전역 UI(nav·sticky·footer)는 모든 화면에 뜨므로 route 로 홈 유래를 가른다. */
window.jtBookingOrigin = (function () {
  var KEY = 'jt_booking_origin_v1';
  // ⚠️ 폐집합 — tests_booking_origin.js 가 소스의 jtTrackCta('booking', '…') 리터럴 전수와 대조한다
  var ALLOWED = ['contact', 'cta_band', 'faq', 'footer', 'hero', 'home_report', 'nav', 'proof',
    'report_banner', 'report_cgt_result', 'report_hub', 'report_result', 'report_slots', 'services', 'sticky'];
  /* route 도 폐집합 — App.jsx JT_KNOWN_ROUTES 와 같은 목록(App 은 ORDER 상 뒤에 로드되므로 여기 복제,
     tests_booking_origin.js 가 두 목록의 일치를 검사). ⚠️ hash 의 첫 조각을 그대로 보내면
     '#/person@example.com' 같은 조작 URL 의 문자열이 GA4 로 나간다(Codex R1-F1) → 목록 밖은 'unknown'. */
  var ROUTES = ['home', 'services', 'team', 'about', 'insights', 'report', 'contact', 'booking', 'privacy', 'terms'];
  var mem = null;
  function route() {
    try {
      var h = String(window.location.hash || '');
      if (h.indexOf('#/') !== 0) return 'home';
      var p = h.replace(/^#\//, '').split('/').filter(Boolean);
      var r = p[0] || 'home';
      return ROUTES.indexOf(r) >= 0 ? r : 'unknown';
    } catch (_e) { return 'unknown'; }
  }
  // 저장소에서 복원한 값도 폐집합으로 재검증한다 — 저장소를 손으로 고쳐 넣은 값이 GA4 로 새지 않게
  function sanitize(p) {
    if (!p || p.v !== 1) return null;
    var loc = ALLOWED.indexOf(p.location) >= 0 ? p.location : 'other';
    var rt = ROUTES.indexOf(p.route) >= 0 ? p.route : 'unknown';
    return { v: 1, location: loc, route: rt, at: String(p.at || '').slice(0, 30) };
  }
  function read() {
    if (mem) return mem;
    try {
      var raw = sessionStorage.getItem(KEY);
      if (raw) { var p = sanitize(JSON.parse(raw)); if (p) { mem = p; return mem; } }
    } catch (_e) {}
    return null;
  }
  return {
    ALLOWED: ALLOWED,
    record: function (location) {
      if (read()) return;                                   // 세션 최초 1회 고정 — 덮어쓰지 않는다
      var loc = ALLOWED.indexOf(location) >= 0 ? location : 'other';
      var rec = { v: 1, location: loc, route: route(), at: new Date().toISOString() };
      mem = rec;
      try { sessionStorage.setItem(KEY, JSON.stringify(rec)); } catch (_e) {}
    },
    get: function () { return read(); },
    // booking_submit 에 동봉할 파라미터 — 기록이 없으면(정적 페이지·직접 진입) 'none'
    params: function () {
      var o = read();
      return o ? { booking_origin: o.location, booking_origin_route: o.route || 'unknown' }
               : { booking_origin: 'none', booking_origin_route: 'unknown' };
    }
  };
})();

// ============ 유입 출처 보존 (attribution) ============
/* 왜 필요한가 (260808):
     리드 payload 에 주제·연락처·문의내용만 담겨 있어, «어느 채널이 실제로 상담을
     만들었는지»를 사후에 알 수 없었다. CTA 클릭 이벤트에는 location 이 있지만
     제출 payload 와 연결되지 않아 둘을 이어붙일 키가 없다.

   설계 원칙 3가지 —
     ① «최초 진입 1회»만 고정한다. 사이트 안에서 라우트를 옮겨 다니면 referrer 가
        자기 도메인으로 덮이고 utm 도 사라진다. 그러면 광고로 들어온 사람이
        「직접 유입」으로 기록된다. sessionStorage 에 처음 값을 박아 두고 이후엔 읽기만.
     ② 세션 ID 를 함께 남긴다. 전송 실패 후 재시도하면 같은 사람이 2건으로 세어져
        전환이 부풀려진다. 접수 메일에 같은 ID 가 보이면 중복임을 사무소가 안다.
     ③ ⛔ 금액·계산값은 절대 넣지 않는다. 이 함수가 담는 것은 «어디서 왔는가»뿐이다.
        (계산 입력값은 동의를 받은 경로로만 전송한다 — ReportConvert 의 confirm 참조)

   sessionStorage 를 쓰는 이유: 탭을 닫으면 사라진다 = 다음 방문은 새 유입으로 잡힌다.
   localStorage 로 하면 몇 달 전 광고가 오늘 상담의 공로를 계속 가져간다. */
window.jtAttribution = (function () {
  var KEY = 'jt_attribution';
  var SCHEMA_V = 2;   // 1: pathname+search·referrer 경로 포함 / 2: pathname 만·referrer origin 만
  var cached = null;

  function capture() {
    var params = {};
    try {
      var sp = new URLSearchParams(window.location.search || '');
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'fbclid'].forEach(function (k) {
        var v = sp.get(k);
        if (v) params[k] = String(v).slice(0, 120);
      });
    } catch (_e) {}

    var ref = '';
    try {
      ref = document.referrer || '';
      /* 자기 도메인에서 넘어온 것은 «유입»이 아니라 내부 이동이다.
         ⚠️ 문자열 prefix 비교로는 `https://jttax.co.kr.evil.com` 도 내부로 오분류된다
         (260808 Codex R2 P2). origin 을 파싱해 «정확히 같을 때»만 내부로 본다. */
      if (ref) {
        try { if (new URL(ref).origin === window.location.origin) ref = ''; }
        catch (_e0) { ref = ''; }   // 파싱 불가한 referrer 는 신뢰하지 않는다
      }
      /* ⚠️ referrer 는 «도메인만» 남긴다 — 경로도 query 도 버린다 (260808 Codex R2→R3).
         처음엔 query 만 버렸는데(R2), 경로 자체에 개인정보가 실릴 수 있다는 지적을 받았다:
           https://cafe.naver.com/xxx/member/홍길동  ← 제3자 계정명이 경로에 들어간다
         그 상태로 동의문에 「개인 식별 정보는 포함하지 않습니다」라고 쓰면 거짓이 된다.
         유입 분석에 필요한 것은 «어느 사이트에서 왔는가»이지 «그 사이트의 어느 페이지»가
         아니다. 필요 이상을 받아 두면 그 순간부터 우리가 그 정보의 보관 책임을 진다. */
      if (ref) {
        try { ref = new URL(ref).origin; } catch (_e2) { ref = ''; }
      }
    } catch (_e) {}

    /* 세션 ID — 암호학적 용도가 아니라 «같은 접수인지» 구분용이다.
       crypto.randomUUID 가 없는 구형 브라우저를 위해 폴백을 둔다. */
    var sid = '';
    try {
      sid = (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID().slice(0, 8)
        : Math.random().toString(36).slice(2, 10);
    } catch (_e) { sid = Math.random().toString(36).slice(2, 10); }

    return {
      /* 스키마 버전 — 형식이 바뀌면 올린다 (260808 Codex R3 P1).
         sessionStorage 에 남아 있던 «옛 형식» 값을 그대로 재사용하면, 코드를 고쳐도
         이미 열려 있는 탭은 옛 규칙대로 계속 전송한다. 버전이 다르면 버리고 다시 잡는다. */
      v: SCHEMA_V,
      sid: sid,
      utm: params,
      referrer: ref.slice(0, 200),
      /* ⚠️ 랜딩은 «경로만» 남긴다 — query string 은 통째로 버린다 (260808 Codex R2 P1).
         종전엔 `pathname + search` 를 그대로 실었는데, URL 파라미터에 무엇이 붙어 들어올지
         우리가 정할 수 없다(외부 링크·광고·공유 도구가 임의 키를 붙인다). 그 상태로
         「개인 식별 정보는 포함하지 않습니다」라고 고지하면 지킬 수 없는 약속이 된다.
         우리가 실제로 필요한 유입 정보는 위 utm 화이트리스트로 이미 받고 있다. */
      landing: (function () {
        try { return String(window.location.pathname || '/').slice(0, 200); } catch (_e) { return ''; }
      })(),
      firstSeen: new Date().toISOString(),
    };
  }

  return function () {
    if (cached) return cached;
    try {
      var raw = sessionStorage.getItem(KEY);
      if (raw) {
        var prev = JSON.parse(raw);
        /* ⚠️ «옛 형식은 신뢰하지 않는다» (260808 Codex R3 P1).
           v 가 없거나 다르면 그 값은 지금 규칙보다 넓은 정보를 담고 있을 수 있다
           (예: v1 의 landing 에는 query 가, referrer 에는 경로가 들어 있다).
           고친 규칙이 «이미 열려 있는 탭»에도 적용되도록 버리고 다시 잡는다. */
        if (prev && prev.v === SCHEMA_V) { cached = prev; return cached; }
      }
    } catch (_e) {}
    cached = capture();
    try { sessionStorage.setItem(KEY, JSON.stringify(cached)); } catch (_e) {}
    return cached;
  };
})();

/* 리드 payload 에 붙일 «사람이 읽는» 한 줄로 정리한다.
   사무소 담당자가 접수 메일에서 바로 알아볼 수 있어야 하므로 한글 키를 쓴다. */
window.jtAttributionFields = function (ctaLocation) {
  try {
    var a = window.jtAttribution();
    var u = a.utm || {};
    var src = u.utm_source
      ? (u.utm_source + (u.utm_medium ? ' / ' + u.utm_medium : '') + (u.utm_campaign ? ' / ' + u.utm_campaign : ''))
      : (a.referrer ? a.referrer : '직접 유입');
    return {
      접수ID: a.sid,
      유입경로: src,
      유입상세: a.referrer || '—',
      랜딩페이지: a.landing || '/',
      제출위치: ctaLocation || '—',
    };
  } catch (_e) { return {}; }
};

// ============ Scroll reveal hook ============
function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll('.reveal:not(.is-visible)');
    if (!('IntersectionObserver' in window)) {
      els.forEach(e => e.classList.add('is-visible'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting) {
          e.target.classList.add('is-visible');
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -40px 0px' });
    els.forEach(e => io.observe(e));
    return () => io.disconnect();
  });
}
window.useReveal = useReveal;

// ============ Count-up hook ============
function useCountUp(target, ms = 1600) {
  const [val, setVal] = useState(0);
  const [ref, setRef] = useState(null);
  useEffect(() => {
    if (!ref) return;
    let started = false;
    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting && !started) {
          started = true;
          const start = performance.now();
          const tick = (t) => {
            const p = Math.min(1, (t - start) / ms);
            const eased = 1 - Math.pow(1 - p, 3);
            setVal(Math.round(target * eased));
            if (p < 1) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
          io.disconnect();
        }
      });
    }, { threshold: 0.4 });
    io.observe(ref);
    return () => io.disconnect();
  }, [ref, target, ms]);
  return [val, setRef];
}
window.useCountUp = useCountUp;

// One live position/velocity survives every retarget; exact critically damped integration.
function jtListenMedia(media, listener) {
  if (media.addEventListener) {
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }
  media.addListener(listener);
  return () => media.removeListener(listener);
}

function useJTMenuMotion(open, onOpenChange) {
  const panel = React.useRef(null), clip = React.useRef(null), trigger = React.useRef(null);
  const api = React.useRef(null), change = React.useRef(onOpenChange);
  change.current = onOpenChange;
  React.useLayoutEffect(() => {
    const el=panel.current, box=clip.current, media=window.matchMedia('(prefers-reduced-motion: reduce)');
    let height=el.offsetHeight, x=-height, v=0, target=-height, frame=0, last=0, drag=null, wanted=false, dragged=false;
    const paint=()=>{ el.style.transform=`translate3d(0,${x}px,0)`; box.style.height=`${Math.max(0,height+x)}px`; };
    const tick=time=>{
      const dt=Math.min((time-last)/1000,0.04); last=time;
      const omega=22, y=x-target, c=v+omega*y, decay=Math.exp(-omega*dt);
      x=target+(y+c*dt)*decay; v=(v-omega*c*dt)*decay;
      if(Math.abs(x-target)<0.1 && Math.abs(v)<1){ x=target;v=0;frame=0;paint();return; }
      paint();frame=requestAnimationFrame(tick);
    };
    const start=()=>{ if(!frame){last=performance.now();frame=requestAnimationFrame(tick);} };
    const set=open=>{
      wanted=open; target=open?0:-height;
      el.querySelectorAll('a, button:not(.jt-menu-grip)').forEach(item=>item.inert=!open);
      handle.tabIndex=open?0:-1;
      if(!open && el.contains(document.activeElement)) trigger.current?.focus();
      if(media.matches){window.cancelAnimationFrame(frame);frame=0;x=target;v=0;paint();}else start();
    };
    const down=e=>{
      if(e.button!==0 || !e.isPrimary)return;
      window.cancelAnimationFrame(frame);frame=0;
      dragged=false;
      drag={id:e.pointerId,y:e.clientY,x,history:[{y:e.clientY,t:e.timeStamp}]};
      e.currentTarget.setPointerCapture(e.pointerId);
    };
    const move=e=>{
      if(!drag||e.pointerId!==drag.id)return;
      if(Math.abs(e.clientY-drag.y)>8)dragged=true;
      const raw=drag.x+e.clientY-drag.y;
      x=Math.max(-height,Math.min(0,raw));
      drag.history.push({y:e.clientY,t:e.timeStamp});drag.history=drag.history.filter(p=>e.timeStamp-p.t<90);
      paint();
    };
    const end=e=>{
      if(!drag||e.pointerId!==drag.id)return;
      const h=drag.history, a=h[0], z=h[h.length-1];
      v=e.type==='pointercancel'||e.timeStamp-z.t>90?0:(z.y-a.y)/Math.max(1,z.t-a.t)*1000;
      if((x>=0&&v>0)||(x<=-height&&v<0))v=0;
      const next=e.type==='pointercancel'?wanted:x+v*0.18>-height/2;
      drag=null;set(next);change.current(next);
    };
    const handle=el.querySelector('.jt-menu-grip');
    const click=e=>{if(dragged){e.preventDefault();e.stopPropagation();dragged=false;}};
    handle.addEventListener('click',click,true);
    handle.addEventListener('pointerdown',down);handle.addEventListener('pointermove',move);
    handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end);
    const measure=()=>{const next=el.offsetHeight;if(next!==height){const delta=next-height;height=next;if(!wanted){x-=delta;target=-height;}paint();}};
    const resize=window.ResizeObserver?new window.ResizeObserver(measure):null;
    if(resize)resize.observe(el);else window.addEventListener('resize',measure);
    const reduce=()=>set(wanted), stopReduce=jtListenMedia(media,reduce);
    const desktop=window.matchMedia('(min-width: 1025px)'), closeDesktop=()=>{if(desktop.matches){set(false);change.current(false);}};
    const stopDesktop=jtListenMedia(desktop,closeDesktop);
    api.current={set};set(false);
    return ()=>{window.cancelAnimationFrame(frame);if(resize)resize.disconnect();else window.removeEventListener('resize',measure);stopReduce();stopDesktop();handle.removeEventListener('click',click,true);handle.removeEventListener('pointerdown',down);handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',end);handle.removeEventListener('pointercancel',end);};
  }, []);
  React.useLayoutEffect(()=>api.current?.set(open),[open]);
  return {panel,clip,trigger};
}

// ============ Nav ============
function JTNav({ route, setRoute }) {
  const [scrolled, setScrolled] = useState(false);
  const [svcOpen, setSvcOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const motion = useJTMenuMotion(menuOpen, setMenuOpen);
  const closeTimer = React.useRef(null);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const openSvc = () => { if (closeTimer.current) clearTimeout(closeTimer.current); setSvcOpen(true); };
  const closeSvc = () => { closeTimer.current = setTimeout(() => setSvcOpen(false), 150); };
  const services = (window.JT_DATA && window.JT_DATA.services) || [];
  return (
    <header className={`jt-nav ${scrolled ? 'jt-nav--scrolled' : ''} ${menuOpen ? 'jt-nav--menu-open' : ''}`} onKeyDown={e => { if(e.key === 'Escape'){ const target=e.currentTarget.querySelector(menuOpen ? '.jt-nav__burger' : '.jt-nav__dd-trigger'); setMenuOpen(false); setSvcOpen(false); target?.focus(); } }}>
      <a href="/#/" tabIndex={0} role="link" onKeyDown={jtKeyActivate} className="jt-nav__brand" onClick={jtNavGo(() => setRoute('home'))} aria-label="제이티 세무법인 홈">
        <img src="project/assets/logo_symbol.png" alt="" style={{ height: 26 }} />
        <span style={{ fontWeight: 700, letterSpacing: '-0.01em', marginLeft: 8 }}>제이티 세무법인</span>
      </a>
      {/* 크롤러용 실링크 + 사용자는 SPA (260830 상업 랜딩 — 계산기 CTA와 같은 «실링크+JS 우선» 패턴).
          jtGo(href 보존 조건: 보조키·중클릭)는 아래 jtNavGo 헬퍼로 통일한다. */}
      <nav className="jt-nav__links">
        <a href="/about/" tabIndex={0} role="link" onKeyDown={jtKeyActivate} className={route === 'about' ? 'active' : ''} onClick={jtNavGo(() => setRoute('about'))}>제이티 소개</a>
        <div className="jt-nav__dd-wrap" onMouseEnter={openSvc} onMouseLeave={closeSvc} onBlur={e => { if(!e.currentTarget.contains(e.relatedTarget)) setSvcOpen(false); }}>
          <a href="/services/" tabIndex={0} role="link" onKeyDown={e => { if(e.key === 'ArrowDown'){ e.preventDefault(); openSvc(); requestAnimationFrame(() => document.querySelector('.jt-nav__dd-item')?.focus()); } else jtKeyActivate(e); }}
            className={`jt-nav__dd-trigger ${route === 'services' ? 'active' : ''}`}
            aria-haspopup="true"
            aria-expanded={svcOpen}
          >
            업무분야 <span className="jt-nav__dd-caret" aria-hidden="true">▾</span>
          </a>
          {svcOpen && (
            <div className="jt-nav__dd" onMouseEnter={openSvc} onMouseLeave={closeSvc}>
              {services.map((s) => (
                <a href={s.href || (s.slug ? `/services/${s.slug}.html` : '/services/')} tabIndex={0} role="link" onKeyDown={jtKeyActivate} key={s.num} className="jt-nav__dd-item" onClick={() => setSvcOpen(false)}>
                  <span className="jt-nav__dd-num">{s.num}</span>
                  <span className="jt-nav__dd-label">
                    <span className="jt-nav__dd-kr">{s.kr}</span>
                    <span className="jt-nav__dd-en">{s.en}</span>
                  </span>
                </a>
              ))}
              <div className="jt-nav__dd-sep" role="separator"></div>
              <a href="/desk/" className="jt-nav__dd-item jt-nav__dd-item--all" onClick={() => setSvcOpen(false)}>
                <span className="jt-nav__dd-all-label">법무사·중개사 협업 문의</span>
                <span className="jt-arrow" aria-hidden="true">→</span>
              </a>
              <a href="/services/" tabIndex={0} role="link" onKeyDown={jtKeyActivate} className="jt-nav__dd-item jt-nav__dd-item--all">
                <span className="jt-nav__dd-all-label">전체 업무분야 보기</span>
                <span className="jt-arrow">→</span>
              </a>
            </div>
          )}
        </div>
        <a href="/calculators/" tabIndex={0} role="link" onKeyDown={jtKeyActivate} className={route === 'report' ? 'active' : ''} onClick={jtNavGo(() => setRoute('report'))}>세금 계산기</a>
        {/* 260921: 인사이트 정적 허브(/insights/)가 생겨 실 href 를 붙였다 —
            종전엔 href 가 없어 크롤러가 따라갈 수 없었고 보조키·중클릭도 안 먹었다 */}
        <a href="/insights/" tabIndex={0} role="link" onKeyDown={jtKeyActivate} className={route === 'insights' ? 'active' : ''} onClick={jtNavGo(() => setRoute('insights'))}>세금 가이드</a>
        <a href="/note/">제이티 노트</a>
        {/* 261116: 공시가격·기준시가 면도 정적 면(/property-values/)이라 핸들러 없는 실링크 */}
        <a href="/property-values/">공시가격·기준시가</a>
        <a href="/#/contact" tabIndex={0} role="link" onKeyDown={jtKeyActivate} className={route === 'contact' ? 'active' : ''} onClick={jtNavGo(() => setRoute('contact'))}>상담 안내</a>
      </nav>
      <div className="jt-nav__cta">
        <span className="jt-nav__phone">T. {window.JT_DATA.firm.phone}</span>
        <button className="jt-btn jt-btn--primary jt-btn--sm jt-nav__book" onClick={() => { window.jtTrackCta('booking', 'nav'); setRoute('booking'); }}>
          상담 신청 <span className="jt-arrow">→</span>
        </button>
        <button ref={motion.trigger} className="jt-nav__burger" aria-label={menuOpen ? '메뉴 닫기' : '메뉴 열기'} aria-expanded={menuOpen} aria-controls="jt-mobile-menu" onClick={() => setMenuOpen(value => !value)}>
          <span></span><span></span><span></span>
        </button>
      </div>
      <div ref={motion.clip} className="jt-menu-clip">
        <nav ref={motion.panel} aria-label="모바일 주 메뉴" aria-hidden={!menuOpen} className="jt-navmenu jt-menu-panel" id="jt-mobile-menu">
          <button type="button" className="jt-menu-grip" aria-label="메뉴 닫기. 위로 밀어서 닫을 수도 있습니다" onClick={() => setMenuOpen(false)}><span aria-hidden="true" /><small>위로 밀어 닫기</small></button>
          {[['about', '제이티 소개', '/about/'], ['services', '업무분야', '/services/'], [null, '법무사·중개사 협업 문의', '/desk/'], ['report', '세금 계산기', '/calculators/'], ['insights', '세금 가이드', '/insights/'], [null, '제이티 노트', '/note/'], [null, '공시가격·기준시가', '/property-values/'], ['contact', '상담 안내', '/#/contact']].map(([r, l, h]) => (
            !r || r === 'services'
              ? <a href={h} key={h}>{l}</a>
              : h
              ? <a href={h} tabIndex={0} role="link" onKeyDown={jtKeyActivate} key={r} className={route === r ? 'is-active' : ''} onClick={jtNavGo(() => { setRoute(r); setMenuOpen(false); })}>{l}</a>
              : <a tabIndex={0} role="link" onKeyDown={jtKeyActivate} key={r} className={route === r ? 'is-active' : ''} onClick={() => { setRoute(r); setMenuOpen(false); }}>{l}</a>
          ))}
          <a className="jt-navmenu__phone" href={`tel:${window.JT_DATA.firm.phone}`} onClick={() => window.jtTrackCta('call', 'nav')}>T. {window.JT_DATA.firm.phone}</a>
          <button className="jt-btn jt-btn--primary" onClick={() => { window.jtTrackCta('booking', 'nav'); setRoute('booking'); setMenuOpen(false); }}>상담 신청 <span className="jt-arrow">→</span></button>
        </nav>
      </div>
    </header>
  );
}
window.JTNav = JTNav;

// ============ Mobile Sticky CTA Bar (전화·카톡·예약) ============
// Animate the existing content node, never remount forms to produce a transition.
function useJTContentMotion(identity) {
  const ref = React.useRef(null);
  React.useLayoutEffect(() => {
    const node = ref.current;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!node || !node.animate || media.matches) return;
    node.dataset.jtContentMotion = '';
    // Child layout effects run first. Let the outer page own initial entry;
    // later child-only tab/step updates still animate independently.
    node.querySelectorAll('[data-jt-content-motion]').forEach(child => {
      if(child.getAnimations)child.getAnimations().forEach(animation => animation.cancel());
    });
    const animation = node.animate([
      { opacity: .72, transform: 'translateY(10px)' },
      { opacity: 1, transform: 'translateY(0)' }
    ], { duration: 360, easing: 'cubic-bezier(.16,1,.3,1)' });
    const stop = () => { if (media.matches) animation.cancel(); };
    const stopMedia = jtListenMedia(media, stop);
    return () => { animation.cancel(); stopMedia(); };
  }, [identity]);
  return ref;
}
window.useJTContentMotion = useJTContentMotion;

function JTSitIcon({ name }) {
  const p = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  switch (name) {
    case 'home': // 양도·상속·증여 — 집/재산
      return <svg {...p}><path d="M3 10.5 12 4l9 6.5" /><path d="M5 9.5V20h14V9.5" /><path d="M10 20v-5h4v5" /></svg>;
    case 'corp': // 법인·사업 운영 — 건물
      return <svg {...p}><rect x="5" y="3" width="14" height="18" rx="1" /><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2" /></svg>;
    case 'audit': // 세무조사 — 서류/조사
      return <svg {...p}><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4" /><path d="M10 13l1.6 1.6L15 11.5" /></svg>;
    case 'refund': // 경정·환급 — 되돌림
      return <svg {...p}><path d="M4 8h11a5 5 0 0 1 0 10H8" /><path d="M7 5 4 8l3 3" /></svg>;
    case 'consult': // 세금 컨설팅 — 나침반/전략
      return <svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="m15 9-3.4 1.6L10 14l3.4-1.6z" /></svg>;
    case 'chat': // 일반 상담 — 말풍선
      return <svg {...p}><path d="M5 5h14v10H9l-4 3.5z" /><path d="M9 9h6M9 11.5h4" /></svg>;
    case 'phone': // 전화
      return <svg {...p}><path d="M5 4h3l1.6 4-2 1.4a11 11 0 0 0 5 5l1.4-2 4 1.6V19a2 2 0 0 1-2 2A15 15 0 0 1 4 6a2 2 0 0 1 1-2z" /></svg>;
    case 'mail': // 이메일
      return <svg {...p}><rect x="3" y="5" width="18" height="14" rx="1.5" /><path d="m3.5 6.5 8.5 6 8.5-6" /></svg>;
    default:
      return null;
  }
}
window.JTSitIcon = JTSitIcon;
window.JTIcon = JTSitIcon;

function JTMobileCta({ setRoute, route }) {
  const D = window.JT_DATA.firm;
  const Icon = window.JTSitIcon;
  // 예약/리포트 내부에서는 숨김 (중복 방지)
  if (route === 'booking') return null;
  return (
    <div className="jt-mcta" role="navigation" aria-label="빠른 상담">
      {/* ⚠️ raw gtag 를 직접 부르면 광고차단기 환경에서 throw 해 «그 다음 줄»이 실행되지 않는다.
          특히 예약 버튼은 setRoute('booking') 까지 막혀 «눌러도 아무 일도 안 나는» 상태가 된다
          (260808 Codex R2 P2). 계측은 jtEvent 로 감싸 삼킨다. */}
      <a className="jt-mcta__btn" href={`tel:${D.phone}`} onClick={() => { window.jtEvent('mcta_call'); window.jtTrackCta('call', 'sticky'); }}>
        <span className="jt-mcta__ico" aria-hidden="true">{Icon ? <Icon name="phone" /> : '☏'}</span>
        <span>전화</span>
      </a>
      <a className="jt-mcta__btn" href={D.kakaoChatUrl} target="_blank" rel="noopener" onClick={() => { window.jtEvent('mcta_kakao'); window.jtTrackCta('kakao', 'sticky'); }}>
        <span className="jt-mcta__ico" aria-hidden="true">{Icon ? <Icon name="chat" /> : '💬'}</span>
        <span>카톡</span>
      </a>
      <button className="jt-mcta__btn jt-mcta__btn--primary" onClick={() => { window.jtEvent('mcta_booking'); window.jtTrackCta('booking', 'sticky'); setRoute('booking'); }}>
        <span>상담 신청 →</span>
      </button>
    </div>
  );
}
window.JTMobileCta = JTMobileCta;

// ============ SEO 동적 메타 업데이트 ============
let __jtLastGaPath = null; // GA4 page_view 중복 발화 방지(같은 path는 1회만) — apply() 직접호출 + hashchange 동시 발화 흡수
function useSeoMeta(route) {
  useEffect(() => {
    const apply = () => {
      const seo = window.JT_DATA.seo;
      // 현재 화면 키 = route, 단 계산기는 해시(#/report/cgt)의 sub까지 반영 → 'report:cgt'
      let key = route, sub = '';
      try {
        const r = window.JTRouter && window.JTRouter.parse();
        if (r && r.router && r.route) { key = r.route; sub = r.sub; }
      } catch (e) {}
      let metaKey = key;
      if (key === 'about' && sub === 'team') metaKey = 'team';
      if (key === 'report' && sub && sub !== 'hub') metaKey = 'report:' + sub;
      const meta = (seo.pageMeta && (seo.pageMeta[metaKey] || seo.pageMeta[key])) || {};
      const title = meta.titleFull || (meta.title ? `${meta.title} | ${window.JT_DATA.firm.nameKr}` : seo.titleDefault);
      const desc = meta.desc || seo.description;
      document.title = title;
      const setMeta = (name, content, attr = 'name') => {
        let el = document.querySelector(`meta[${attr}="${name}"]`);
        if (!el) {
          el = document.createElement('meta');
          el.setAttribute(attr, name);
          document.head.appendChild(el);
        }
        el.setAttribute('content', content);
      };
      setMeta('description', desc);
      setMeta('og:title', title, 'property');
      setMeta('og:description', desc, 'property');
      const hashPath = (window.JTRouter ? window.JTRouter.build(key, sub) : (key === 'home' ? '#/' : '#/' + key));
      // Google은 fragment canonical을 지원하지 않는다. 계산 화면의 대표 URL은
      // 실제 200 HTML인 검색용 랜딩으로 연결한다(목록과의 정합은 SEO 테스트에서 검사).
      const calculatorLandings = {
        cgt: 'capital-gains-tax', gift: 'gift-tax', inheritance: 'inheritance-tax',
        acquisition: 'acquisition-tax', property: 'property-tax', comprehensive: 'comprehensive-real-estate-tax',
        income: 'income-tax', vat: 'value-added-tax', corporate: 'incorporation-simulator',
        insurance: 'net-salary', compare: 'disposal-comparison', burden: 'burdened-gift-simulator',
        youthstartup: 'youthstartup', crypto: 'crypto-tax-2027',
        'reform-cgt': '2026-tax-reform-capital-gains', 'reform-cre': '2026-tax-reform-property-tax',
      };
      const canonicalUrl = key === 'report'
        ? `${seo.siteUrl}/calculators/${calculatorLandings[sub] ? calculatorLandings[sub] + '.html' : ''}`
        : `${seo.siteUrl}/${hashPath === '#/' ? '' : hashPath}`;
      setMeta('og:url', canonicalUrl, 'property');
      try {
        let can = document.querySelector('link[rel="canonical"]');
        if (!can) { can = document.createElement('link'); can.setAttribute('rel', 'canonical'); document.head.appendChild(can); }
        can.setAttribute('href', canonicalUrl);
      } catch (e) {}
      setMeta('twitter:title', title);
      setMeta('twitter:description', desc);
      // GA4 page_view — 계산기 단위 측정(/report/cgt). path가 바뀔 때만 1회(중복 발화 방지).
      const gaPath = '/' + metaKey.replace(':', '/');
      if (gaPath !== __jtLastGaPath) {
        __jtLastGaPath = gaPath;
        /* GA4 표준 필드는 page_location(전체 URL)·page_title 이다.
           page_path 는 UA 시절 필드라 GA4 에선 경로 분류가 안 잡힌다 (260805 Codex R12 P1).
           jtEvent 로 감싸 계측 예외가 이 effect 의 나머지(메타·canonical 갱신)를 막지 않게 한다. */
        window.jtEvent('page_view', {
          page_location: (function () { try { return location.origin + '/' + gaPath.replace(/^\//, ''); } catch (e) { return gaPath; } })(),
          page_title: title,
        });
      }
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, [route]);
}
window.useSeoMeta = useSeoMeta;
function JTFooter({ setRoute }) {
  const D = window.JT_DATA.firm;
  return (
    <footer className="jt-footer">
      <div className="jt-footer__contents wrap">
      <div className="jt-footer__grid">
        <div>
          <div className="jt-footer__brand">
            <img src="project/assets/logo_symbol_white.png" alt="" style={{ height: 36 }} />
            <div style={{ marginTop: 8, fontWeight: 700 }}>제이티 세무법인 <span style={{ opacity: .85, fontWeight: 400 }}>· JT TAX CORP.</span></div>
          </div>
          <div className="jt-footer__addr">
            {D.address}<br />
            {D.representative && (
              <>
                대표 {D.representative}
                {D.businessNumber && <> · 사업자등록번호 {D.businessNumber}</>}
                <br />
              </>
            )}
            {/* 260926 오너 확정 — 광고책임세무사 = 이현준 대표세무사 «지정»(세무사회 광고규정 §2②·§3②,
                시행령 §33①). 공동대표 3인 표시는 그대로 두고 그 아래 한 줄로 표시한다(v7 R절). */}
            {D.adAccountant && <>광고책임세무사 {D.adAccountant} 대표세무사<br /></>}
            T. <a href={`tel:${D.phone}`} onClick={() => window.jtTrackCta('call', 'footer')}>{D.phone}</a><br />
            E. <a href={`mailto:${D.email}`} onClick={() => window.jtTrackCta('email', 'footer')}>{D.email}</a>
          </div>
        </div>
        <div className="jt-footer__col">
          <h4>제이티</h4>
          <a href="/about/" tabIndex={0} role="link" onKeyDown={jtKeyActivate} onClick={jtNavGo(() => setRoute('about'))}>제이티 소개</a>
          <a href="/experts/" tabIndex={0} role="link" onKeyDown={jtKeyActivate} onClick={jtNavGo(() => setRoute('about', 'team'))}>대표세무사 소개</a>
          <a href="/calculators/" tabIndex={0} role="link" onKeyDown={jtKeyActivate} onClick={jtNavGo(() => setRoute('report'))}>세금 계산기</a>
          {/* 260921: 내비와 같은 이유로 푸터의 인사이트에도 실 href 를 붙였다 (정적 허브 신설) */}
          <a href="/insights/" tabIndex={0} role="link" onKeyDown={jtKeyActivate} onClick={jtNavGo(() => setRoute('insights'))}>세금 가이드</a>
          <a href="/desk/">법무사·중개사</a>
          <a href="/property-values/">공시가격·기준시가</a>
        </div>
        <div className="jt-footer__col">
          <h4>업무분야</h4>
          <a href="/services/asset-transfer.html" tabIndex={0} role="link" onKeyDown={jtKeyActivate}>양도·상속·증여</a>
          <a href="/services/tax-audit.html" tabIndex={0} role="link" onKeyDown={jtKeyActivate}>세무조사 대응</a>
          <a href="/services/bookkeeping.html" tabIndex={0} role="link" onKeyDown={jtKeyActivate}>세무기장·세금 신고</a>
          <a href="/services/consulting.html" tabIndex={0} role="link" onKeyDown={jtKeyActivate}>세금 종합 컨설팅</a>
          <a href="/services/tax-refund.html" tabIndex={0} role="link" onKeyDown={jtKeyActivate}>경정청구</a>
          {/* 260922: 취득세·크리에이터 — 정적 허브로 바로(SPA 라우트 없음) */}
          <a href="/acquisition-tax/">취득세</a>
          <a href="/creators.html">유튜버·크리에이터 세무</a>
        </div>
        <div className="jt-footer__col">
          <h4>상담 안내</h4>
          <a tabIndex={0} role="link" onKeyDown={jtKeyActivate} onClick={() => { window.jtTrackCta('booking', 'footer'); setRoute('booking'); }}>상담 신청</a>
          <a href="/#/contact" tabIndex={0} role="link" onKeyDown={jtKeyActivate} onClick={jtNavGo(() => setRoute('contact'))}>상담 안내</a>
          <a href={`tel:${D.phone}`} onClick={() => window.jtTrackCta('call', 'footer')}>전화 문의</a>
          {/* 260922: 카카오톡 채널 — 오너 제공 QR(pf.kakao.com/_CcxlJG) */}
          <a href={D.kakaoChannelUrl} target="_blank" rel="noopener" onClick={() => window.jtTrackCta('kakao', 'footer')}>카카오톡 채널</a>
          <a href={D.kakaoChannelUrl} target="_blank" rel="noopener" className="jt-footer__kqr" onClick={() => window.jtTrackCta('kakao', 'footer_qr')} style={{ display: 'inline-block', marginTop: 6 }}>
            <img src="/project/assets/kakao-qr.png" alt="제이티 세무법인 카카오톡 채널 QR 코드" width="72" height="72" loading="lazy" style={{ width: 72, height: 72, borderRadius: 6, background: '#fff' }} />
          </a>
        </div>
      </div>
      <div className="jt-footer__bar">
        <span>© 2026 JT TAX CORP. — {D.domain}</span>
        <span>
          <a href="/#/privacy" tabIndex={0} role="link" onKeyDown={jtKeyActivate} onClick={jtNavGo(() => setRoute('privacy'))} style={{cursor: 'pointer'}}>개인정보처리방침</a>
          {' · '}
          <a href="/#/terms" tabIndex={0} role="link" onKeyDown={jtKeyActivate} onClick={jtNavGo(() => setRoute('terms'))} style={{cursor: 'pointer'}}>이용약관</a>
        </span>
      </div>
      </div>
    </footer>
  );
}
window.JTFooter = JTFooter;
