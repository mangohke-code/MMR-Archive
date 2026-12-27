// 전역 데이터 캐시 (구조는 예전 Apps Script 버전과 동일하게 유지 — 탭별 렌더 로직은 그대로 재사용)
const APP_DATA = {
  ready: false,
  main: null,
  pickup: null,
  costume: null,
  souvenir: null,
  stage: null,
  codex: null,
  nikkeImg: null,
  iconImg: null,
  chapImg: null,
  soloraid: null,
};
// 기간이 지나면 다시 안 나오는 한정 니케. 카드에 '한정' 배지를 붙일지 정하는 데 쓴다.
// 메인 페이지와 픽업 기록이 같은 기준으로 봐야 해서 여기 한 군데에 둔다 - 예전에는
// main.js 와 pickup.js 에 따로 복사돼 있어서 시즌이 늘 때 한쪽만 고쳐질 수 있었다.
// (두 파일 다 최상위 스크립트라 같은 이름을 각자 const 로 선언하면 아예 안 돈다.)
const LIMITED_SEASONS = ['콜라보', '여름', '크리스마스'];

// 로드 완료 후 실행할 콜백 목록
const _onReadyCallbacks = [];

function onAppDataReady(fn) {
  if (APP_DATA.ready) {
    fn();
  } else {
    _onReadyCallbacks.push(fn);
  }
}

// 새로고침해도 보던 탭이 그대로 남도록 주소에 탭 이름을 적는다. 깃허브 페이지는
// 서버 쪽 라우팅을 못 하므로 경로(/stage)가 아니라 # 뒤에 붙인다. 경로로 적으면
// 새로고침이 404 가 난다. 메인은 # 없이 깔끔하게 둔다.
function tabUrl(tabName) {
  return tabName === 'main' ? location.pathname + location.search : '#' + tabName;
}
// 주소의 # 가 실제로 있는 탭을 가리킬 때만 그 이름을 돌려준다.
function tabFromHash() {
  const name = String(location.hash || '').replace(/^#/, '');
  if (!/^[a-z0-9_-]+$/i.test(name)) return null;
  return document.querySelector('.tab-btn[data-tab="' + name + '"]') ? name : null;
}

// 탭 이동은 방문 기록을 쌓지 않는다(주소의 # 만 갈아 끼운다).
//
// 예전에는 탭마다 기록을 쌓아서, 메인->픽업->유니크 로 옮긴 뒤 뒤로 가기를 누르면
// 유니크->픽업->메인 으로 탭이 되돌아갔다. 보던 탭 안에서 뒤로 가려던 사람에게는
// 갑자기 다른 탭으로 튀는 셈이라 어리둥절하다. 이제 기록은 탭 "안"에서 연 것
// (보스 상세, 코스튬 상세, 도감 상세)만 쌓는다. 그래서 뒤로 가기는 늘 지금
// 보고 있는 탭 안에서만 움직인다.
//
// pushHistory 는 이름을 남겨 둔다 - 부르는 곳이 여럿이고, false 면 주소도 안 건드린다.
function switchTab(tabName, pushHistory = true) {
  // 다른 탭으로 옮기면 맨 위에서 시작한다. 탭들이 한 페이지라 스크롤 위치가 그대로 남아서,
  // 픽업 기록을 내려 본 채 옮기면 다음 탭도 한참 아래에서 열렸다(사용자 지적, 2026-10-05).
  // 카드 찾아가기(jumpToPickupNikke 등)는 이 뒤에 제 위치로 스크롤하므로 그대로 된다.
  const prevTab = (document.querySelector('.tab-content.active') || {}).id;
  if (prevTab && prevTab !== `tab-${tabName}`) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });

  document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));
  const tabBtn = document.querySelector(`.tab-btn[data-tab="${tabName}"]`);
  tabBtn.classList.add('active');
  // 서브 페이지(픽업 예측)는 탭 줄에 안 보이므로 부모 탭(픽업 기록)을 켜 둔다
  if (tabBtn.dataset.parent) {
    const parentBtn = document.querySelector(`.tab-btn[data-tab="${tabBtn.dataset.parent}"]`);
    if (parentBtn) parentBtn.classList.add('active');
  }
  closeTabSubmenu();
  document.getElementById(`tab-${tabName}`).classList.add('active');

  // 솔로 레이드는 3D 뷰어가 화면을 꽉 채우는 전용 배치를 쓴다. 헤더/푸터를 접고
  // 탭 바만 얇게 남긴다. 다른 탭으로 나가면 원래 배치로 돌아온다.
  document.body.classList.toggle('app-mode', tabName === 'soloraid');
  // 메인을 뺀 나머지 탭도 탭 바를 얇게 쓴다(내용 볼 자리를 더 준다)
  document.body.classList.toggle('compact-nav', tabName !== 'main');

  // 지금 어느 탭인지를 body 에 적어 둔다. 탭마다 다르게 굴어야 하는 것(맨위/맨아래
  // 버튼처럼)을 CSS 만으로 가를 수 있다.
  document.body.className = document.body.className
    .split(/\s+/).filter(c => c && !c.startsWith('tab-')).join(' ');
  document.body.classList.add('tab-' + tabName);

  // 제목 구역이 접히는 탭에서는 테마 버튼을 탭 바 오른쪽 끝으로 옮긴다.
  // 숨기는 게 아니라 버튼을 통째로 옴겨야 헤더를 접어도 살아있다.
  const themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    const host = tabName === 'main'
      ? document.querySelector('header')
      : document.getElementById('tab-nav');
    if (host && themeBtn.parentElement !== host) host.appendChild(themeBtn);
    themeBtn.classList.toggle('in-nav', tabName !== 'main');
  }

  if (pushHistory) {
    // 탭 안에서 열어 둔 단계(mmrStep)는 그대로 들고 간다. 안 그러면 보스를 열어
    // 둔 채 다른 탭에 갔다 오면 그 기록이 지워져서 뒤로 가기가 목록이 아니라
    // 사이트 밖으로 나가 버린다.
    const prev = history.state || {};
    history.replaceState({ ...prev, tab: tabName }, '', tabUrl(tabName));
  }

  // 탭이 바뀐 것을 알린다. 솔로 레이드의 전용 BGM 처럼, 안 보이는 곳에서 계속
  // 돌면 안 되는 것들이 이걸 듣고 멈춘다.
  // prev - 옮기기 전 탭(메인에서 오면 탭 바가 줄어드는 중이라 그걸 기다려야 하는 곳이 있다)
  document.dispatchEvent(new CustomEvent('mmr:tab-change', {
    detail: { tab: tabName, prev: prevTab ? prevTab.replace(/^tab-/, '') : null },
  }));
}

// ===== 탭 서브 메뉴 =====
// 서브 페이지가 있는 탭(픽업 기록 -> 픽업 기록 · 픽업 예측)은 누르면 그 단추 바로 아래에 고르는 메뉴를 띄운다.
// 메뉴 항목은 data-sub 에 적힌 탭 이름 순서대로, 이름표는 그 탭 단추의 data-menu-label(없으면 단추 글자)을 쓴다.
// 대분류 단추는 "픽업" 이고 그 안의 첫 페이지 이름은 "픽업 기록" 이라 둘을 가른다.
function closeTabSubmenu() {
  const menu = document.getElementById('tab-submenu');
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  document.querySelectorAll('.tab-btn[data-sub]').forEach(b => b.setAttribute('aria-expanded', 'false'));
}

function toggleTabSubmenu(btn, focusFirst = false) {
  const menu = document.getElementById('tab-submenu');
  if (!menu) { switchTab(btn.dataset.tab); return; }
  if (!menu.hidden && menu.dataset.owner === btn.dataset.tab) { closeTabSubmenu(); return; }
  const current = currentTabName();
  menu.innerHTML = btn.dataset.sub.split(/\s+/).map(name => {
    const src = document.querySelector(`.tab-btn[data-tab="${name}"]`);
    const label = src ? (src.dataset.menuLabel || src.textContent.trim()) : name;
    return `<button type="button" role="menuitem" data-go="${name}"${name === current ? ' class="is-current"' : ''}>${label}</button>`;
  }).join('');
  menu.dataset.owner = btn.dataset.tab;
  // 탭 줄은 CSS zoom 으로 줄어들어(compact-nav) 그 안에 두면 화면 좌표가 그 배율만큼 어긋난다 - body 로 꺼내 둔다
  if (menu.parentElement !== document.body) document.body.appendChild(menu);
  // 지금 보는 페이지를 고르면 다시 옮기지 않고 닫기만 한다
  menu.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.go === currentTabName()) closeTabSubmenu();
    else switchTab(b.dataset.go);
  }));
  // 탭 줄은 화면 위에 붙어 있으므로 단추 자리 바로 아래에 고정으로 띄운다.
  // 메인에서 넘어오면 탭 줄이 0.26초 동안 줄어들어(zoom) 단추 자리가 움직이므로 그동안 따라간다.
  const place = () => {
    if (menu.hidden && menu.dataset.owner !== btn.dataset.tab) return;
    const r = btn.getBoundingClientRect();
    menu.style.left = `${Math.round(r.left)}px`;
    menu.style.top = `${Math.round(r.bottom + 4)}px`;
    menu.style.minWidth = `${Math.round(r.width)}px`;
  };
  place();
  const until = performance.now() + 400;
  const follow = () => { place(); if (!menu.hidden && performance.now() < until) requestAnimationFrame(follow); };
  requestAnimationFrame(follow);
  // 탭을 옮기면 맨 위로 굴러가는데, 그 스크롤에 메뉴가 닫히지 않게 잠깐 무시한다
  menu.dataset.openedAt = String(Date.now());
  menu.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  if (focusFirst) {
    const first = menu.querySelector('.is-current') || menu.querySelector('button');
    if (first) first.focus({ preventScroll: true });
  }
}

// 뒤로 가기는 탭을 바꾸지 않는다. 탭 이동이 기록을 안 쌓으므로, 기록에 적힌
// tab 값은 그때 찍힌 흔적일 뿐이고 그걸 따라가면 엉뚱한 탭으로 튄다.
// 탭 안에서 연 단계를 닫는 일은 각 탭의 popstate 처리가 맡는다.

// ===== 탭 안에서만 도는 뒤로가기 =====
//
// 탭 안에서 뭔가를 열 때(보스 상세·코스튬 상세·도감 상세) 기록을 하나 쌓아 두고,
// 뒤로 가기로 그 기록이 빠지면 닫는다. 탭 이동은 기록을 안 쌓으므로 뒤로 가기가
// 탭을 넘나들지 않는다.
//
// key 는 상태를 알아보는 이름이다. 같은 단계를 두 번 쌓지 않도록, 지금 항목이 이미
// 그 단계면 아무것도 안 한다.
function pushInTabState(key) {
  try {
    if (history.state && history.state.mmrStep === key) return false;
    history.pushState({ tab: tabFromHash() || 'main', mmrStep: key }, '', location.href);
    return true;
  } catch (e) { return false; }
}

// 열려 있던 단계를 우리 쪽에서 닫을 때(닫기 단추). 쌓아 둔 기록이 지금 항목이면
// 그것만 물린다. 탭을 오간 뒤라도 탭 이동은 기록을 안 쌓으므로 엉뚱한 데로 안 간다.
function popInTabState(key) {
  try {
    if (history.state && history.state.mmrStep === key) { history.back(); return true; }
  } catch (e) {}
  return false;
}

// 뒤로 가기가 사이트 밖으로 나가지 않도록 여분 항목을 하나 얹어 둔다.
//
// 탭 이동이 기록을 안 쌓게 한 뒤로도, 탭 안에서 연 것이 없으면 뒤로 가기 한 번에
// 사이트를 떠나 버렸다(브라우저가 그 전에 보던 페이지로 간다). 바닥에 도달하면
// 같은 자리를 다시 얹어서 그 탭에 머물게 한다.
let _backGuardArmed = false;

function currentTabName() {
  const el = document.querySelector('.tab-content.active');
  return el ? el.id.replace(/^tab-/, '') : 'main';
}

function armBackGuard() {
  if (_backGuardArmed) return;
  try {
    _backGuardArmed = true;
    const tab = currentTabName();
    history.pushState({ tab, mmrGuard: true }, '', tabUrl(tab));
  } catch (e) { _backGuardArmed = false; }
}

window.addEventListener('popstate', e => {
  const st = e.state || {};
  if (st.mmrStep) return;          // 탭 안에서 연 단계가 남아 있다
  _backGuardArmed = false;
  // 각 탭의 popstate 처리(상세 닫기 등)가 먼저 돌 시간을 준 뒤 되민다
  setTimeout(armBackGuard, 0);
});

function onError(err) {
  console.error('데이터 로드 실패:', err);
}

// 전체 페이지 공통: 이미지 드래그/우클릭(컨텍스트 메뉴) 방지
document.addEventListener('dragstart', e => {
  if (e.target.tagName === 'IMG') e.preventDefault();
});
document.addEventListener('contextmenu', e => {
  if (e.target.tagName === 'IMG') e.preventDefault();
});

// 전체 페이지 공통: 마우스를 따라다니는 툴팁 (data-tooltip 속성이 있는 요소에 호버 시 표시)
(function () {
  const tooltip = document.getElementById('hover-tooltip');
  if (!tooltip) return;
  let currentTarget = null;

  document.addEventListener('mouseover', e => {
    const target = e.target.closest('[data-tooltip]');
    if (target && target.closest('[data-tooltip-off]')) return;
    // 툴팁을 끈 구역(보스 서랍 목록처럼 촘촘한 곳)에서는 안 띄운다.
    if (target && target.closest('[data-tooltip-off]')) return;
    if (!target || !target.dataset.tooltip) return;
    currentTarget = target;
    tooltip.textContent = target.dataset.tooltip;
    tooltip.classList.remove('hidden');
  });

  document.addEventListener('mousemove', e => {
    if (!currentTarget) return;
    tooltip.style.left = e.clientX + 'px';
    tooltip.style.top = e.clientY + 'px';
  });

  document.addEventListener('mouseout', e => {
    const target = e.target.closest('[data-tooltip]');
    if (!target) return;
    if (e.relatedTarget && target.contains(e.relatedTarget)) return;
    currentTarget = null;
    tooltip.classList.add('hidden');
  });
})();

// 스파인 플레이어를 확실히 버린다.
//
// spine-player 의 dispose() 는 WebGL 문맥을 놓아 주지 않는다. 캔버스가 쓰레기 수거될
// 때까지 문맥이 살아 있는데, 브라우저는 한 탭에 문맥을 16개까지만 쥐여 준다(크롬 기준).
// 넘으면 브라우저가 제일 오래된 것부터 끊어 버리고, 그 자리는 하얗게 남는다.
//
// 코스튬 뷰어를 켜 둔 채 캐릭터 도감에서 여러 명 넘겨 보면 딱 이 일이 난다 —
// 도감 쪽에서 한 명 볼 때마다 문맥이 하나씩 쌓이다가, 한도를 넘는 순간 제일 오래된
// 코스튬 뷰어의 문맥이 끊긴다. 돌아가 보면 하얗다.
// (실측: 17번째 문맥을 만드는 순간 첫 webglcontextlost 가 떴다.)
//
// 그래서 버릴 때 WEBGL_lose_context 로 그 자리에서 문맥까지 놓아 준다.
function disposeSpinePlayer(player) {
  if (!player) return;
  let gl = null;
  try { gl = (player.context && player.context.gl) || null; } catch (e) {}
  try { player.dispose(); } catch (e) {}
  try {
    if (gl && !gl.isContextLost()) {
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    }
  } catch (e) {}
}

// ===== 주소는 있는데 파일이 없는 이미지는 문구로 (사용자 요청, 2026-12-27) =====
// 표에 이미지 주소를 먼저 적어 두고 파일은 나중에 올리는 일이 있다. 그동안 깨진 그림 표시 대신 '이미지 준비 중'을 띄운다.
// error 는 위로 올라오지 않아서 내려가는 단계(capture)에서 한 번에 받는다. 새 카드를 만들 때 따로 할 일은 없고,
// 그림이 칸을 통째로 채우는 곳이면 아래 목록에 넣는다. 글자 옆 작은 아이콘은 넣지 않는다.
const IMG_MISSING_BOXES = '.costume-portrait-img, .group-nikke-portrait, .nikke-img, .codex-card-portrait, .variation-portrait, '
  + '.souvenir-strip-img, .soloraid-item-img, .predict-cand-img, .gp-img, .gf-img, .event-card, .pickup-card';
document.addEventListener('error', ev => {
  const img = ev.target;
  if (!(img instanceof HTMLImageElement) || !img.getAttribute('src')) return;
  // 솔로 레이드 작은 그림은 원본으로 한 번 더 시도한다. 그것까지 실패했을 때만 바꾼다
  if (img.dataset.full && img.getAttribute('src') !== img.dataset.full) return;
  if (!img.parentElement || !img.parentElement.matches(IMG_MISSING_BOXES)) return;
  const note = document.createElement('span');
  note.className = `${img.className} img-missing`.trim();
  note.innerHTML = '<span>이미지<br>준비 중</span>';
  img.replaceWith(note);
}, true);

// ===== 보고 있지 않으면 그리지 않기 (사용자 지적, 2026-11-09) =====
// 사이트 창이 화면에 떠 있기만 해도 다른 창의 유튜브 · 치지직이 버퍼링에 걸렸다.
// 실측(앱 안 브라우저, 144Hz, 다른 창을 보는 상태): 메인 페이지 '진행 중' 점 애니메이션만으로 GPU 0.3% → 4~8%,
// 코스튬 L2D 는 5.4%, 다른 탭으로 옮겨도 4.8% 가 남았다(플레이어가 안 보이는 데서 계속 그림).
// 3D 뷰어(soloraid3d.js)와 같은 기준으로, 이 창을 보고 있지 않으면(다른 창 · 다른 프로그램 · 숨은 탭)
// CSS 애니메이션(html.page-idle, style.css)과 그리기 루프를 멈춘다.
// hasFocus 는 페이지 안 iframe(솔로 레이드 BGM 유튜브)에 포커스가 있어도 true 라 BGM 을 눌러도 안 멈춘다.
function isPageActive() {
  return !document.hidden && document.hasFocus();
}
(function watchPageActive() {
  const sync = () => document.documentElement.classList.toggle('page-idle', !isPageActive());
  window.addEventListener('focus', sync);
  // 포커스가 페이지 안 iframe 으로 옮겨 갈 때도 blur 가 온다. 옮겨 간 뒤에 다시 잰다.
  window.addEventListener('blur', () => setTimeout(sync, 0));
  document.addEventListener('visibilitychange', sync);
  sync();
})();

// Spine 플레이어는 만들어진 뒤로 안 보이는 탭에 있어도, 멈춤 상태여도 매 프레임 다시 그린다.
// 창을 보고 있지 않거나 캔버스가 화면에 없으면 다음 프레임을 예약하지 않고 재운다.
// 1/4초마다 확인해서 다시 보이면 이어서 그린다. 재우는 동안 흐른 시간은 플레이어가 한 프레임 0.064초로 자른다.
(function gateSpinePlayers() {
  if (!window.spine || !spine.SpinePlayer) return;
  const proto = spine.SpinePlayer.prototype;
  const draw = proto.drawFrame;
  if (typeof draw !== 'function' || proto.__gated) return;
  proto.__gated = true;
  const asleep = new Set();
  let timer = 0;
  // display:none 인 탭 안에 있거나 visibility:hidden(스킬 컷신이 모델을 덮을 때)이면 안 보이는 것으로 본다
  const onScreen = p => {
    const c = p.canvas;
    if (!c) return false;
    return c.checkVisibility ? c.checkVisibility({ visibilityProperty: true }) : c.getClientRects().length > 0;
  };
  const wake = () => {
    if (isPageActive()) {
      asleep.forEach(p => {
        if (p.disposed || p.error) { asleep.delete(p); return; }
        if (!onScreen(p)) return;
        asleep.delete(p);
        draw.call(p);   // 그리고 다음 프레임을 다시 예약한다
      });
    }
    if (!asleep.size && timer) { clearInterval(timer); timer = 0; }
  };
  proto.drawFrame = function (requestNext = true) {
    // 불러오는 중(skeleton 없음)에는 그대로 둔다. 뼈대 불러오기와 success 콜백이 이 안에서 돈다.
    if (requestNext && this.skeleton && !(isPageActive() && onScreen(this))) {
      asleep.add(this);
      if (!timer) timer = setInterval(wake, 250);
      return;
    }
    return draw.call(this, requestNext);
  };
  window.addEventListener('focus', wake);
})();

// 그 스켈레톤에 실제로 들어 있는 것 중에서 대기용 애니메이션을 고른다.
//
// 'idle' 을 못 박아 넘기면 그 이름이 없는 스켈레톤에서 "Animation does not exist in
// skeleton" 예외가 나면서 뷰어가 통째로 안 뜬다.
//
// action 하나만 든 _action.skel 코스튬(나유타 무위 · 목단 화중지왕 · 리틀 머메이드
// 어비스 플라워) 때문에 만든 장치인데, 그 셋은 2026-09-19 까지 전부 완전판으로 갈아
// 끼웠다. 지금 idle 이 없는 것은 코스튬 추가 파츠의 배경·전경 층뿐이다 — 이쪽은
// 'bg_idle' 처럼 이름이 다르다(쉘 프린세스 앞뒤, 스타 스타라이트 뒤, 드리밍 레이크 뒤).
function pickSpineAnimation(skeletonData) {
  if (!skeletonData || !skeletonData.animations || !skeletonData.animations.length) return undefined;
  const names = skeletonData.animations.map(a => a.name);
  return names.includes('idle') ? 'idle' : names[0];
}

// 스파인 파일은 전부 4.1.20 판이어야 한다. 잉크(c928)만 4.0.47 로 나와서
// 못 읽었는데(4.0 에는 없는 "sequence" 표시 한 바이트를 런타임이 더 읽어 어긋났다),
// 2026-09-19 에 파일 자체를 4.1.20 배치로 고쳐 넣었다. 다시 4.0 짜리가 들어오면
// "Could not load skeleton binary." 가 나니, 그때는 런타임을 늘리지 말고 파일을
// 고치는 쪽으로 간다 — 방법은 tools/spine40to41.md 에 적어 뒀다.

// ── 뷰포트 상자 ────────────────────────────────────────────────────────
// 스켈레톤 앞머리에 적힌 상자(data.x/y/width/height)는 스파인에서 내보낼 때
// 적어 둔 값이라, 실제로는 한 번도 안 보이는 부속까지 들어가 터무니없이 큰
// 경우가 있다. 그대로 뷰포트로 쓰면 그만큼 멀찍이 잡혀서 캐릭터가 작게 나온다.
// 그래서 대기 동작을 몇 프레임 찍어 실제 크기를 재 보고, 적힌 높이가 잰 높이의
// 두 배를 넘으면 잰 값으로 바꾼다.
//
// 86개를 전부 재 본 결과 (잰 높이 ÷ 적힌 높이)
//     리버린 0.34   <- 이 하나만 두 배를 넘는다
//     이브 스킨 슈트 0.62 · 아스카 0.75 · 마르차나 스쿨 데이즈 0.82 · 온리 원 0.83
//     나머지 81개 0.9 이상
// 경계를 0.5 로 둔 건 리버린만 걸리게 하려는 것이다. 나머지는 지금 화면 그대로 둔다.
const SPINE_BOX_TRUST_LIMIT = 0.5;

function spineMeasuredBounds(player, steps) {
  try {
    const skeleton = player && player.skeleton;
    const state = player && player.animationState;
    const data = skeleton && skeleton.data;
    if (!skeleton || !state || !data || !data.animations.length) return null;

    const name = pickSpineAnimation(data);
    const anim = data.animations.find(a => a.name === name);
    if (!anim || !(anim.duration > 0)) return null;

    // getBounds 는 결과를 offset.set(...) 으로 돌려준다. 그냥 객체를 넘기면
    // set 이 없어서 터진다.
    const offset = new spine.Vector2();
    const size = new spine.Vector2();
    const frames = steps || 24;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    state.setAnimation(0, anim.name, true);
    for (let i = 0; i <= frames; i++) {
      skeleton.setToSetupPose();
      state.update(i === 0 ? 0 : anim.duration / frames);
      state.apply(skeleton);
      skeleton.updateWorldTransform();
      skeleton.getBounds(offset, size, []);
      if (!isFinite(size.x) || !isFinite(size.y) || size.x <= 0 || size.y <= 0) continue;
      minX = Math.min(minX, offset.x);
      minY = Math.min(minY, offset.y);
      maxX = Math.max(maxX, offset.x + size.x);
      maxY = Math.max(maxY, offset.y + size.y);
    }
    if (!isFinite(minX) || maxX <= minX || maxY <= minY) return null;
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  } catch (e) {
    return null;
  }
}

// 뷰포트로 쓸 상자. 웬만하면 적힌 값 그대로다.
function spineViewportBox(player) {
  const data = player.skeleton.data;
  const head = { x: data.x, y: data.y, width: data.width, height: data.height };
  const measured = spineMeasuredBounds(player);
  if (!measured || !(head.height > 0)) return head;
  if (measured.height / head.height >= SPINE_BOX_TRUST_LIMIT) return head;
  console.warn('[L2D] 스켈레톤에 적힌 상자가 실제보다 너무 큽니다 — 잰 값으로 바꿉니다.', head, '->', measured);
  return measured;
}

// L2D 파츠(스킨) on/off 토글 UI — costume.js/codex.js 공용
// skins: default를 제외한 spine.Skin 배열, enabledSet: 현재 켜져있는 스킨 이름 Set
// opts.style 이 'button' 이면 스위치 줄 대신 버튼 칩으로 그린다. 항목이 한둘뿐인
// 곳(코스튬 추가 파츠)은 줄 하나씩 차지하는 스위치보다 칩이 자리를 덜 먹는다.
function renderPartsToggle(containerId, skins, enabledSet, onChange, opts) {
  const container = document.getElementById(containerId);
  if (!container) return;

  if (!skins.length) {
    container.innerHTML = '';
    container.classList.add('hidden');
    return;
  }

  // 3D 뷰어에는 이름이 겹치는 메쉬가 있는 보스가 있어서(앨트루이아 helm_01~09 등)
  // 이름 대신 partKey 로 구분한다. Spine 쪽 호출부는 partKey 가 없으니 이름으로 떨어진다.
  const keyOf = skin => skin.partKey || skin.name;
  const asButton = !!(opts && opts.style === 'button');

  container.classList.remove('hidden');
  container.classList.toggle('is-button-style', asButton);
  container.innerHTML = skins.map(skin => asButton
    ? `<button type="button" class="anim-btn part-toggle-item${enabledSet.has(keyOf(skin)) ? ' active' : ''}" data-skin="${keyOf(skin)}">${skin.label || skin.name}</button>`
    : `<div class="toggle-switch-wrap part-toggle-item${enabledSet.has(keyOf(skin)) ? ' active' : ''}" data-skin="${keyOf(skin)}">
      <div class="toggle-switch"></div>
      <span class="toggle-label">${skin.label || skin.name}</span>
    </div>`
  ).join('');

  container.querySelectorAll('.part-toggle-item').forEach(el => {
    el.addEventListener('click', () => {
      const name = el.dataset.skin;
      const isActive = el.classList.toggle('active');
      if (isActive) enabledSet.add(name); else enabledSet.delete(name);
      onChange();
    });
  });
}

// L2D 뷰어(유니크 코스튬·캐릭터 도감)의 왼쪽 조작판 접기. 솔로 레이드 뷰어와 같은 감각으로
// 손잡이 하나만 남기고 판을 접는다. 판이 그림 칸의 형제라서 접으면 그림이 그만큼 넓어진다.
// ===== 검색창 공용 비교 (한글 초성 검색: 사용자 요청, 2026-10-11) =====
// 띄어쓰기 · 대소문자는 무시하고, 이름 어디든 들어 있으면 맞는 걸로 본다.
// 검색어의 자음(ㄱ~ㅎ)은 그 자리 글자의 첫소리와 같으면 맞는다: "ㄹㅍ" · "ㄹ피" -> "라피".
const SEARCH_CHOSUNG = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
function normSearch(s) { return String(s || '').replace(/\s+/g, '').toLowerCase(); }
function searchMatches(text, query) {
  const q = normSearch(query);
  if (!q) return true;
  const t = normSearch(text);
  if (t.includes(q)) return true;
  if (!/[ㄱ-ㅎ]/.test(q)) return false;
  const same = (tc, qc) => {
    if (tc === qc) return true;
    const cho = SEARCH_CHOSUNG.indexOf(qc);
    if (cho < 0) return false;
    const code = tc.charCodeAt(0) - 0xAC00; // 가 ~ 힣: 첫소리 하나에 588 글자씩
    return code >= 0 && code < 11172 && Math.floor(code / 588) === cho;
  };
  for (let i = 0; i + q.length <= t.length; i++) {
    let j = 0;
    while (j < q.length && same(t[i + j], q[j])) j++;
    if (j === q.length) return true;
  }
  return false;
}

// ===== 정렬 바꿀 때 애니메이션 (사용자 요청, 2026-10-10) =====
// 기기에서 "동작 줄이기"를 켠 사람과 폰 폭에서는 애니메이션 없이 바로 바꾼다(폰은 사용자 요청).
const REDUCE_MOTION_MQ = window.matchMedia('(prefers-reduced-motion: reduce)');
const SORT_ANIM_OFF_MQ = window.matchMedia('(max-width: 640px)');
const sortAnimOff = () => REDUCE_MOTION_MQ.matches || SORT_ANIM_OFF_MQ.matches;

// 카드가 원래 자리에서 새 자리로 미끄러진다(FLIP). render 가 목록을 통째로 다시 그려도 keyOf 로 같은 카드를 찾는다.
// 한 페이지 안에서는 모든 카드가 같은 움직임이다 - 멀리 가는 카드만 따로 흐려지게 하던 것을 걷었다(사용자 요청).
function animateReorder(selector, keyOf, render, duration = 380) {
  if (sortAnimOff()) { render(); return; }
  const before = new Map();
  document.querySelectorAll(selector).forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width || r.height) before.set(keyOf(el), r);
  });
  render();
  document.querySelectorAll(selector).forEach(el => {
    const r = el.getBoundingClientRect();
    const old = before.get(keyOf(el));
    if (!old || (!r.width && !r.height)) return;
    const dx = old.left - r.left;
    const dy = old.top - r.top;
    if (!dx && !dy) return;
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
      { duration, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  });
}

// 목록이 통째로 흐려졌다가 새 순서로 살짝 내려오며 나타난다(카드가 아주 많은 목록 - 픽업 기록).
function animateSwap(container, render, duration = 320) {
  render();
  if (sortAnimOff() || !container) return;
  container.animate([{ opacity: 0, transform: 'translateY(-12px)' }, { opacity: 1, transform: 'none' }],
    { duration, easing: 'ease-out' });
}

// 폰 폭에서는 위 그림 · 아래 가로 탭(조작 · 상세 정보)으로 나눈다(CSS). 판을 그림 위에 겹쳐 띄우면
// 그림이 거의 다 가려졌다(사용자 요청, 2026-10-20). 탭 하나는 늘 열려 있다 - 손잡이 대신 탭이 판을 고른다.
const L2D_MOBILE_MQ = window.matchMedia('(max-width: 640px)');
function setupL2dSideToggle(wrapId, toggleId, infoToggleId) {
  const wrap = document.getElementById(wrapId);
  const btn = document.getElementById(toggleId);
  const info = infoToggleId && document.getElementById(infoToggleId);
  const setSide = open => {
    wrap.classList.toggle('is-side-closed', !open);
    if (!btn) return;
    btn.setAttribute('aria-expanded', String(open));
    btn.title = open ? '조작판 접기' : '조작판 펴기';
  };
  const setInfo = open => {
    wrap.classList.toggle('is-info-open', open);
    if (!info) return;
    info.setAttribute('aria-expanded', String(open));
    info.title = open ? '정보 접기' : '정보 펴기';
  };
  const tabs = wrap ? [...wrap.querySelectorAll('.l2d-tabs [data-l2d-tab]')] : [];
  const setTab = name => {
    setSide(name === 'side');
    setInfo(name === 'info');
    tabs.forEach(t => t.setAttribute('aria-expanded', String(t.dataset.l2dTab === name)));
  };
  if (wrap && tabs.length && !wrap.dataset.tabsWired) {
    wrap.dataset.tabsWired = '1';
    tabs.forEach(t => t.addEventListener('click', () => setTab(t.dataset.l2dTab)));
    // 폭이 바뀌면 배치를 다시 맞춘다. 넓은 화면으로 가면 왼쪽 조작판은 기본(펼침)으로 돌린다.
    L2D_MOBILE_MQ.addEventListener('change', () => {
      if (L2D_MOBILE_MQ.matches) setTab(wrap.classList.contains('is-info-open') ? 'info' : 'side');
      else setSide(true);
    });
    if (L2D_MOBILE_MQ.matches) setTab('side');
  }
  if (wrap && btn && !btn.dataset.wired) {
    btn.dataset.wired = '1';
    btn.addEventListener('click', () => {
      const open = wrap.classList.contains('is-side-closed');
      setSide(open);
      if (open && L2D_MOBILE_MQ.matches) setInfo(false);
    });
  }
  if (wrap && info && !info.dataset.wired) {
    info.dataset.wired = '1';
    info.addEventListener('click', () => {
      const open = !wrap.classList.contains('is-info-open');
      setInfo(open);
      if (open && L2D_MOBILE_MQ.matches) setSide(false);
    });
  }
}

// ===== L2D 뷰어 불러오는 표시 =====
// spine-player 의 기본 로딩 화면(Spine 로고)을 끄고 사이트 표시로 바꾼다. 플레이어 설정에 펼쳐 넣는다.
function setL2dLoading(wrapId, on) {
  const wrap = document.getElementById(wrapId);
  if (wrap) wrap.classList.toggle('is-loading', on);
}

function spineLoadingConfig(wrapId) {
  return { showLoading: false, error: () => setL2dLoading(wrapId, false) };
}

// ===== L2D 뷰어 재생바 =====
//
// 솔로 레이드 3D 뷰어의 재생바와 같은 감각으로, 스파인 애니메이션도 처음부터 다시
// 틀고 멈추고 원하는 지점으로 옮길 수 있게 한다. spine-player 는 play/pause 만
// 내주므로 시간은 트랙(TrackEntry)의 trackTime 을 직접 읽고 쓴다.
//
// getPlayer 는 지금 화면에 떠 있는 SpinePlayer 를 돌려준다(코스튬은 모델을 바꿀
// 때마다 새로 만든다). 없으면 바를 죽여 둔다.
// opts.layers 는 같이 멈추고 틀 플레이어들이다(코스튬의 추가 파츠).
function setupL2dBar(barId, getPlayer, opts) {
  const bar = document.getElementById(barId);
  if (!bar || bar.dataset.wired) return;
  bar.dataset.wired = '1';

  const fill = bar.querySelector('.l2d-timeline-fill');
  const line = bar.querySelector('.l2d-timeline');
  const code = bar.querySelector('.l2d-timecode');
  const playBtn = bar.querySelector('[data-act="playpause"]');
  const immBtn = bar.querySelector('[data-act="immersive"]');

  const entryOf = () => {
    const p = getPlayer();
    try { return (p && p.animationState && p.animationState.tracks[0]) || null; } catch (e) { return null; }
  };

  const allPlayers = p => new Set([p, ...(opts && opts.layers ? opts.layers() : [])]);

  // 시간을 옮긴다. 멈춰 있으면 플레이어가 자세를 다시 계산하지 않으므로 직접 적용한다.
  const seekPlayers = time => {
    const p = getPlayer();
    if (!p) return;
    allPlayers(p).forEach(q => {
      const e = q.animationState && q.animationState.tracks[0];
      if (!e) return;
      e.trackTime = time;
      if (q.paused && q.skeleton) {
        q.animationState.apply(q.skeleton);
        q.skeleton.updateWorldTransform();
      }
    });
  };

  bar.querySelector('[data-act="restart"]').addEventListener('click', () => seekPlayers(0));

  playBtn.addEventListener('click', () => {
    const p = getPlayer();
    if (!p) return;
    const resume = p.paused;
    allPlayers(p).forEach(q => { if (resume) q.play(); else q.pause(); });
    syncPlayIcon();
  });

  function syncPlayIcon() {
    const p = getPlayer();
    const paused = !p || p.paused;
    const i = playBtn.querySelector('i');
    // 매 프레임 불리므로 바뀔 때만 쓴다(같은 값을 써도 브라우저가 스타일을 다시 계산한다)
    const cls = paused ? 'fas fa-play' : 'fas fa-pause';
    if (i && i.className !== cls) i.className = cls;
    const title = paused ? '재생' : '일시정지';
    if (playBtn.title !== title) playBtn.title = title;
  }

  // 진행바를 눌러 그 지점으로 옮긴다
  const seekTo = ev => {
    const e = entryOf();
    if (!e || !e.animation) return;
    const r = line.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
    seekPlayers(ratio * e.animation.duration);
  };
  line.addEventListener('mousedown', ev => {
    seekTo(ev);
    const move = e2 => seekTo(e2);
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });

  // 전체화면
  if (immBtn) {
    immBtn.addEventListener('click', () => setL2dImmersive(!document.body.classList.contains('l2d-immersive')));
  }

  // 매 프레임 진행바와 시간을 맞춘다. 이 재생바가 화면에 없거나 창을 보고 있지 않으면
  // 1/4초마다 확인만 한다(예전에는 메인 페이지에서도 재생바 둘이 매 프레임 돌았다, 2026-11-09).
  let lastWidth = '', lastCode = '';
  function tick() {
    if (!isPageActive() || !bar.getClientRects().length) {
      setTimeout(() => requestAnimationFrame(tick), 250);
      return;
    }
    const e = entryOf();
    let width = '0%', text = '0.00 / 0.00';
    if (e && e.animation) {
      const dur = e.animation.duration || 0;
      const t = dur ? (e.trackTime % dur) : 0;
      width = (dur ? (t / dur) * 100 : 0) + '%';
      text = t.toFixed(2) + ' / ' + dur.toFixed(2);
    }
    if (fill && width !== lastWidth) { fill.style.width = width; lastWidth = width; }
    if (code && text !== lastCode) { code.textContent = text; lastCode = text; }
    syncPlayIcon();
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

// 전체화면 토글. 주변 것들을 접는 일은 CSS 가 하고 여기서는 표시만 바꾼다.
function setL2dImmersive(on) {
  document.body.classList.toggle('l2d-immersive', on);
  document.querySelectorAll('.l2d-bar [data-act="immersive"]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? '전체화면 나가기 (Esc)' : '전체화면 (Esc 로 나가기)';
    const i = btn.querySelector('i');
    if (i) i.className = on ? 'fas fa-compress' : 'fas fa-expand';
  });
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.body.classList.contains('l2d-immersive')) setL2dImmersive(false);
});
document.addEventListener('mmr:tab-change', () => setL2dImmersive(false));

// 이름이 칸을 넘칠 때만 좌우로 스크롤되는 애니메이션 적용 (픽업 기록 탭의 니케 카드/
// 몰아보기 니케 이름). CSS keyframe만으로는 실제 텍스트 폭을 알 수 없어서 정해진
// 거리만큼 무조건 움직이게 되는데, 그러면 칸이 넉넉해서 필요 없을 때도 움직이거나,
// 칸이 좁아서 실제로 넘치는 양보다 덜 움직여서(이름이 끝까지 안 보임) 문제가 생긴다.
// wrap(overflow:hidden)과 그 안의 name 요소 실제 폭 차이를 재서, 넘치는 경우에만
// 그 넘치는 만큼을 --scroll-distance로 넣고 애니메이션 클래스를 붙인다.
// 읽기(scrollWidth/clientWidth)와 쓰기(style)를 분리해서 레이아웃 스래싱을 피한다.
// minOverflow - 이만큼(px) 넘쳐야 흐르게 한다. 기본 1(반올림 오차는 흘리지 않는다). 도감 카드는 말줄임 없이 잘리므로 0.
function syncNameScrollAnimations(root, wrapSelector, nameSelector, minOverflow = 1) {
  const wraps = root.querySelectorAll(wrapSelector);
  const toAnimate = [];
  wraps.forEach(wrap => {
    const nameEl = wrap.querySelector(nameSelector);
    if (!nameEl) return;
    nameEl.classList.remove('is-scrolling');
    wrap.classList.remove('is-scroll-wrap');
    nameEl.style.removeProperty('--scroll-distance');
    const overflow = nameEl.scrollWidth - wrap.clientWidth;
    if (overflow > minOverflow) toAnimate.push({ wrap, nameEl, overflow });
  });
  toAnimate.forEach(({ wrap, nameEl, overflow }) => {
    nameEl.style.setProperty('--scroll-distance', `-${overflow}px`);
    nameEl.classList.add('is-scrolling');
    // 양 끝을 흐리는 마스크는 실제로 흐르는 이름에만 씌운다. 안 넘치는 이름까지
    // 씌우면 멀쩡한 글자 끝이 뿌옇게 보인다.
    wrap.classList.add('is-scroll-wrap');
  });
}

// L2D 캔버스 드래그 이동(팬) + 휠 확대/축소 — spine-player 라이브러리 자체엔 이 기능이 없어서 직접 구현.
//
// 방식(2026-10-05 바꿈): 캔버스 크기는 처음 그대로 두고 spine 카메라만 당기고 옮긴다.
// spine-player 는 매 프레임 drawFrame 에서 뷰포트로 카메라(zoom · position)를 정한 뒤
// config.update(player, delta) 를 부르고 나서 그린다(camera.update 는 그 뒤 begin 에서). 그 사이에
// 확대 배율과 이동량만큼 카메라를 고친다 — 라이브러리가 열어 둔 자리라 내부 상태를 덮어쓰지 않는다.
//   예전 방식은 바깥 div(캔버스)를 배율만큼 키웠다. 휠을 굴릴 때마다 캔버스 그림판을 새로 잡아서
//   반응이 굼떴고, 키운 만큼 매 프레임 그리는 화소가 늘어 무거웠다. 크롬은 캔버스가 약 6400만 화소를
//   넘으면 그림판을 몰래 줄이는데 spine 은 캔버스 크기로 그려서 그림이 좌하단으로 튀었다(사용자 지적).
//   카메라 방식은 확대해도 그리는 화소가 그대로라 가볍고, 그때그때 다시 그려서 선명하다.
// 수식은 예전과 같은 말로 둔다: 화면 점 X 에는 배율 1 일 때의 점 (X - offsetX) / scale 이 보인다.
// getPlayers 는 지금 떠 있는 SpinePlayer 배열을 돌려준다(코스튬은 추가 파츠 레이어가 나중에 붙는다).
function setupSpinePanZoom(container, wrapEl, getPlayers) {
  container.style.position = 'absolute';
  container.style.left = '0px';
  container.style.top = '0px';

  const MIN_SCALE = 0.3, MAX_SCALE = 15;

  // 마우스 위치와 이동 한계는 캔버스가 실제로 놓인 칸(그림 칸) 기준이다. 예전에는 조작판까지 든
  // 바깥 상자(wrapEl) 기준이라, 판 폭만큼 어긋나서 커서 아래 지점이 제자리에 남지 않았다.
  const box = () => container.offsetParent || wrapEl;

  let scale = 1, offsetX = 0, offsetY = 0;

  // 캐릭터가 화면 밖으로 완전히 나가버리지 않도록, 너무 멀리 옮기면 벽에 막힌 느낌으로 멈추게 함
  function clampOffsets() {
    const w = container.clientWidth * scale;
    const h = container.clientHeight * scale;
    const wrapW = box().clientWidth;
    const wrapH = box().clientHeight;
    const minX = Math.min(0, wrapW - w);
    const maxX = Math.max(0, wrapW - w);
    offsetX = Math.max(minX, Math.min(maxX, offsetX));
    const minY = Math.min(0, wrapH - h);
    const maxY = Math.max(0, wrapH - h);
    offsetY = Math.max(minY, Math.min(maxY, offsetY));
  }

  // 카메라 고치기. spine 이 이번 프레임 카메라를 정한 직후에 불린다.
  function adjustCamera(player) {
    if (scale === 1 && offsetX === 0 && offsetY === 0) return;
    const cam = player.sceneRenderer && player.sceneRenderer.camera;
    const canvas = player.canvas;
    if (!cam || !canvas || !canvas.clientWidth) return;
    const k = canvas.width / canvas.clientWidth;          // CSS 화소 -> 캔버스 화소
    const W = canvas.clientWidth, H = canvas.clientHeight;
    const z0 = cam.zoom;                                   // 캔버스 화소 하나가 덮는 월드 길이
    cam.position.x += z0 * k * (W / 2 * (1 / scale - 1) - offsetX / scale);
    cam.position.y -= z0 * k * (H / 2 * (1 / scale - 1) - offsetY / scale);
    cam.zoom = z0 / scale;
  }

  // 떠 있는 플레이어마다 한 번씩 훅을 단다. 나중에 붙는 레이어도 잡으려고 그릴 때마다 확인한다.
  const hooked = new Set();
  function hookPlayers() {
    const list = (getPlayers && getPlayers()) || [];
    list.forEach(p => {
      if (!p || !p.config || hooked.has(p)) return;
      hooked.add(p);
      const prev = p.config.update;
      p.config.update = (player, delta) => {
        if (prev) prev(player, delta);
        if (destroyed) return;
        hookPlayers();
        adjustCamera(player);
      };
    });
  }
  let destroyed = false;

  function apply() {
    clampOffsets();
    hookPlayers();
  }
  hookPlayers();

  let dragging = false, dragMoved = false;
  let dragStartX = 0, dragStartY = 0, startOffsetX = 0, startOffsetY = 0;

  // 조작판은 그림 칸과 같은 상자 안에 들어 있다. 판 위에서 끌거나 굴린 것을
  // 그림 옮기기로 받으면 버튼을 누르다가 캐릭터가 따라 움직인다.
  const fromPanel = e =>
    !!(e.target && e.target.closest && e.target.closest('.l2d-side, .l2d-side-toggle, .l2d-tabs, .l2d-bar'));

  const onMouseDown = e => {
    if (fromPanel(e)) return;
    e.preventDefault();
    dragging = true;
    dragMoved = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    startOffsetX = offsetX;
    startOffsetY = offsetY;
  };

  const onMouseMove = e => {
    if (!dragging) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (!dragMoved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) dragMoved = true;
    if (!dragMoved) return;
    offsetX = startOffsetX + dx;
    offsetY = startOffsetY + dy;
    apply();
  };

  let justDragged = false;
  const onMouseUp = () => {
    dragging = false;
    if (dragMoved) justDragged = true;
  };

  // 드래그 직후 발생하는 click은 캐릭터의 액션 애니메이션 재생으로 넘어가지 않도록 차단
  // — capture 단계라 canvas까지 이벤트가 내려가기 전에 먼저 실행됨
  const onClickCapture = e => {
    if (fromPanel(e)) return;
    if (e.target.closest && e.target.closest('.spine-reset-btn')) return;
    if (justDragged) {
      e.stopPropagation();
      e.preventDefault();
      justDragged = false;
    }
  };

  const onWheel = e => {
    if (fromPanel(e)) return;   // 판 안에서는 목록을 굴려야 한다
    e.preventDefault();
    const rect = box().getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const factor = e.deltaY > 0 ? 1 / 1.12 : 1.12;
    const newScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
    if (newScale === scale) return;
    const actualFactor = newScale / scale;

    // 커서 아래 지점이 확대/축소 후에도 같은 화면 위치에 남도록 offset 보정
    offsetX = mouseX - (mouseX - offsetX) * actualFactor;
    offsetY = mouseY - (mouseY - offsetY) * actualFactor;
    scale = newScale;

    apply();
  };

  wrapEl.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  wrapEl.addEventListener('click', onClickCapture, true);
  wrapEl.addEventListener('wheel', onWheel, { passive: false });

  const api = () => {};
  api.destroy = () => {
    destroyed = true;
    wrapEl.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    wrapEl.removeEventListener('click', onClickCapture, true);
    wrapEl.removeEventListener('wheel', onWheel);
    container.style.position = '';
    container.style.left = '';
    container.style.top = '';
  };
  api.reset = () => {
    scale = 1;
    offsetX = 0;
    offsetY = 0;
    apply();
  };
  // 시험용(콘솔에서 상태 확인)
  api.state = () => ({ scale, offsetX, offsetY });
  return api;
}

// ===== Supabase 데이터 조회 → 예전 APP_DATA 모양으로 조립 =====
// (테이블/컬럼 이름이 전부 한글이라 r['컬럼명'] 형태로 접근)

// 읽는 표는 구운 파일(data/db)로도 받을 수 있으므로, Supabase 라이브러리를 못 불러와도 사이트는 떠야 한다.
// 그때는 무엇을 부르든 { error } 로 끝나는 대역을 둔다(방문 기록 · 문의만 실패한다).
const SUPABASE_OFFLINE = new Proxy(function () {}, {
  get: (t, p) => (p === 'then'
    ? resolve => resolve({ data: null, error: new Error('Supabase 라이브러리를 불러오지 못했습니다') })
    : SUPABASE_OFFLINE),
  apply: () => SUPABASE_OFFLINE,
});
const supabaseClient = window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : SUPABASE_OFFLINE;

// 메인_링크 표: 순서 · 이름 · 주소 · 표시. 표시가 false 인 줄은 뺀다.
// 주소는 http(s) 만 받는다 — 표에 javascript: 같은 값이 들어가도 누르면 실행되지 않게.
function buildMainLinks(rows) {
  return (rows || [])
    .filter(r => r && r['표시'] !== false && r['이름'] && /^https?:\/\//i.test(String(r['주소'] || '').trim()))
    .sort((a, b) => (a['순서'] ?? 0) - (b['순서'] ?? 0))
    .map(r => ({ name: String(r['이름']).trim(), url: String(r['주소']).trim() }));
}

// 메인_공지 표: 순서 · 내용 · 날짜 · 표시. 표시가 false 인 줄은 뺀다.
// 머리의 날짜는 보이는 줄 가운데 가장 최근 날짜다.
function buildMainNotice(rows) {
  const lines = (rows || [])
    .filter(r => r && r['표시'] !== false && String(r['내용'] || '').trim())
    .sort((a, b) => (a['순서'] ?? 0) - (b['순서'] ?? 0));
  const dates = lines.map(r => r['날짜']).filter(Boolean).sort();
  return { date: dates.length ? dates[dates.length - 1] : '', lines: lines.map(r => String(r['내용']).trim()) };
}

function buildMainData(configRows, eventRows, pickupData) {
  const updateLog = configRows
    .map(r => ({ date: r['날짜'], note: r['업데이트_내역'] }))
    .sort((a, b) => new Date(b.date) - new Date(a.date));

  const eventSeasonMap = {};
  pickupData.forEach(p => {
    if (p['이벤트'] && !eventSeasonMap[p['이벤트']]) eventSeasonMap[p['이벤트']] = p['시즌'];
  });

  return {
    // 전부 넘긴다. 몇 개를 먼저 보여 줄지는 화면(renderUpdateLog)이 정한다 -
    // 여기서 잘라 버리면 더보기로 펼칠 것이 남지 않는다.
    updateLog,
    events: eventRows.map(e => ({
      '이벤트명': e['이벤트명'],
      '시작일': e['시작일'],
      '종료일': e['종료일'],
      '이미지': e['이미지'],
      '신규복각': e['신규복각'],
      '시즌': eventSeasonMap[e['이벤트명']] || '',
    })),
  };
}

// 오버스펙: 기업마다 존재하는, 같은 기업의 다른 니케보다 성능이 훨씬 우월한 니케.
// 별도 열 없이 픽업 데이터의 '기업' 값 자체에 "엘리시온(오)"처럼 접미사를 붙여서
// 표시한다 - 매칭/아이콘 조회 등 "검증"에는 이 값을 그대로 쓰고, 화면에 문구를
// 보여줄 때만 getBaseCompany()로 접미사를 뗀다. IMG_아이콘 테이블에도 같은 접미사가
// 붙은 전용 아이콘("엘리시온(오)")을 별도로 등록해서 쓴다.
const OVERSPEC_SUFFIX = '(오)';

function getBaseCompany(company) {
  if (!company) return company;
  return company.endsWith(OVERSPEC_SUFFIX) ? company.slice(0, -OVERSPEC_SUFFIX.length) : company;
}

// 콜라보 픽업 판별: 기업 소속이 '어브노말'인 니케는 전부 콜라보 출신이다.
// (콜라보 니케만 어브노말에 들어가므로 별도 열 없이 이 조건 하나로 판단한다)
const COLLAB_COMPANY = '어브노말';

function isCollabCompany(company) {
  return getBaseCompany(company) === COLLAB_COMPANY;
}

function buildPickupData(rows) {
  const seenNames = new Set();
  const list = rows.map(r => {
    const obj = {
      '시즌': r['시즌'], '이벤트': r['이벤트'], '시작일': r['시작일'], '종료일': r['종료일'],
      '니케': r['니케'], '기업': r['기업'], '유형': r['유형'], '버스트': r['버스트'],
      '우월코드': r['우월코드'], '총기': r['총기'], '픽업 배너': r['픽업_배너'],
    };
    // 복각 판별: 이름이 이미 나온 적 있고, 기업/유형/버스트/우월코드/총기가 전부 비어있으면 복각으로 취급 (원본 시트 F~J열 규칙과 동일)
    const infoEmpty = !r['기업'] && !r['유형'] && !r['버스트'] && !r['우월코드'] && !r['총기'];
    const isDuplicate = seenNames.has(r['니케']);
    obj['복각'] = isDuplicate && infoEmpty;
    seenNames.add(r['니케']);
    return obj;
  });

  // 복각 니케에 최초 등장 행의 정보(픽업 배너 포함) 채우기 — 여러 탭이 공유하는 데이터라 여기서 한 번만 처리
  const firstAppearance = {};
  list.forEach(p => {
    if (!p['복각'] && !firstAppearance[p['니케']]) firstAppearance[p['니케']] = p;
  });
  list.forEach(p => {
    if (p['복각'] && firstAppearance[p['니케']]) {
      ['기업', '유형', '버스트', '우월코드', '총기', '픽업 배너'].forEach(attr => {
        if (!p[attr]) p[attr] = firstAppearance[p['니케']][attr];
      });
    }
  });

  return list;
}

// IMG_Nikke의 코스튬1/코스튬2 중 코스튬명이 일치하는 쪽의 썸네일 이미지를 찾는다.
// 일치하는 게 없으면(신규 코스튬이 아직 IMG_Nikke에 반영 안 된 경우 등) 코스튬1 이미지로 대체한다.
function getCostumeThumbUrl(nikkeImg, costumeName) {
  if (!nikkeImg) return '';
  for (const n of [1, 2]) {
    if (nikkeImg[`코스튬${n}`] === costumeName) {
      return nikkeImg[`코스튬${n} 이미지`] ?? nikkeImg[`코스튬${n}이미지`] ?? '';
    }
  }
  return nikkeImg['코스튬1 이미지'] ?? nikkeImg['코스튬1이미지'] ?? '';
}

// "추가_파츠" 컬럼: 파츠가 하나의 skel/atlas가 아니라 여러 파일로 나뉜 코스튬을 위한 것.
// 한 줄에 파츠 하나씩, 형식은 "skel주소,atlas주소" (기본 텍스처보다 앞에 그려짐) 또는
// "뒤,skel주소,atlas주소" (기본 텍스처보다 뒤에 그려짐). 앞/뒤 표시를 생략하면 앞으로 취급한다.
// "바리에이션" 컬럼: 한 줄에 하나씩 "이름,skel주소,atlas주소".
// 이름을 안 적으면 순서대로 번호를 붙인다.
function parseCostumeVariations(raw) {
  if (!raw) return [];
  return String(raw).split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map((line, i) => {
      const cols = line.split(',').map(s => (s || '').trim());
      if (cols.length >= 3) return { name: cols[0], skel: cols[1], atlas: cols[2] };
      return { name: `모델 ${i + 2}`, skel: cols[0], atlas: cols[1] };
    })
    .filter(v => v.skel && v.atlas);
}

function parseCostumeExtraParts(raw) {
  if (!raw) return [];
  return raw.split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const cols = line.split(',').map(s => (s || '').trim());
      let order = '앞';
      let skel, atlas;
      if (cols.length >= 3 && (cols[0] === '뒤' || cols[0] === '앞')) {
        order = cols[0];
        skel = cols[1];
        atlas = cols[2];
      } else {
        skel = cols[0];
        atlas = cols[1];
      }
      return { skel, atlas, order };
    })
    .filter(p => p.skel && p.atlas);
}

function buildCostumeData(rows) {
  return rows.map(r => ({
    '니케': r['니케'],
    '코스튬명': r['코스튬명'],
    '시작일': r['시작일'],
    '종료일': r['종료일'],
    '복각 시작일': r['복각_시작일'],
    '복각 종료일': r['복각_종료일'],
    '티켓': r['티켓'],
    '티켓 설명': r['티켓_설명'],
    '무료티켓': r['무료티켓'],
    '유료티켓': r['유료티켓'],
    'skel': r['skel'],
    'atlas': r['atlas'],
    '추가 파츠': parseCostumeExtraParts(r['추가_파츠']),
    // 같은 코스튬의 다른 모델(목단 화중지왕의 c281_98 처럼). 파츠처럼 겹쳐 그리는 게
    // 아니라 기본 모델을 통째로 바꿔 끼운다.
    '바리에이션': parseCostumeVariations(r['바리에이션']),
    '픽업 배너': r['픽업_배너'],
    // 코스튬 코드(c016_01). 스킬 컷신 데이터(skillcut.js)를 찾는 열쇠.
    // skel 경로(l2d/c016_01/c016_01.skel)에서 뽑는다 - 따로 적는 칸은 두 번 입력이라 없앴다(사용자 결정, 2026-10-24).
    '코드': ((/([a-z]\d{3}_\d{2})\.skel$/i.exec(String(r['skel'] || '')) || [])[1]) || null,
  }));
}

function buildSouvenirData(rows) {
  return rows.filter(r => r['이름']).map(r => ({
    '이름': r['이름'],
    '이벤트': r['이벤트'],
    '시즌': r['시즌'],
    '이미지': r['이미지'],
    '획득 방법': r['획득_방법'],
    '설명': r['설명'],
    '스포일러': r['스포일러'],
  }));
}

function buildStageData(rows) {
  return rows.map(r => ({
    '챕터': r['챕터'],
    '스테이지': r['스테이지'],
    '노말전투력': r['노말전투력'],
    '노말보스': r['노말보스'],
    '노말약점': r['노말약점'],
    '노말유형': r['노말유형'],
    '하드전투력': r['하드전투력'],
    '하드보스': r['하드보스'],
    '하드약점': r['하드약점'],
    '하드유형': r['하드유형'],
    '스토리': r['스토리'],
    '특이사항': r['특이사항'],
  }));
}

function buildCodexData(rows) {
  return rows.filter(r => r['이름1'] || r['이름2']).map(r => ({
    '이름1': r['이름1'], '소속1': r['소속1'], '스쿼드1': r['스쿼드1'], '등장1': r['등장1'], 'skel1': r['skel1'], 'atlas1': r['atlas1'], '이미지1': r['이미지1'],
    '이름2': r['이름2'], '소속2': r['소속2'], '스쿼드2': r['스쿼드2'], '등장2': r['등장2'], 'skel2': r['skel2'], 'atlas2': r['atlas2'], '이미지2': r['이미지2'],
  }));
}

function buildNikkeImgData(rows) {
  return rows.map(r => ({
    '이름': r['이름'],
    '이미지': r['이미지'],
    '코스튬1': r['코스튬1'],
    '코스튬1 이미지': r['코스튬1_이미지'],
    '코스튬2': r['코스튬2'],
    '코스튬2 이미지': r['코스튬2_이미지'],
  }));
}

function buildIconImgData(rows) {
  const result = {};
  rows.forEach(r => {
    const category = r['카테고리'];
    if (!result[category]) result[category] = {};
    result[category][r['키']] = r['이미지'];
  });
  return result;
}

function buildChapImgData(rows) {
  return rows.map(r => ({ '챕터': r['챕터'], '이미지': r['이미지'], '명칭': r['명칭'] }));
}

// 한국시간으로 찍어 준다.
//
// 기간을 날짜만이 아니라 시간까지 저장하면서(timestamptz) 보는 사람의 시간대가 그대로
// 반영된다. 그냥 두면 종료 05:00(KST)이 다른 나라에서는 전날로 보인다. 게임 일정은 한국
// 기준이므로 어디서 보든 한국시간으로 고정해서 보여준다.
function formatKst(value, opts) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d).reduce((acc, p) => (acc[p.type] = p.value, acc), {});
  const date = `${parts.year}.${parts.month}.${parts.day}`;
  if (!(opts && opts.withTime)) return date;
  // 자정을 24시로 찍는 브라우저가 있어 00 으로 맞춘다
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${date} ${hour}:${parts.minute}`;
}

// 값에 시간이 들어 있는지(날짜만인지) 본다. SQL 로 timestamptz 로 바꾸기 전후 모두
// 자연스럽게 나오도록, 날짜만이면 시간을 안 붙인다.
function hasTimePart(value) {
  return typeof value === 'string' && value.includes('T');
}

// ===== 남은 기간 =====
//
// 예전에는 (목표 - 지금) 을 24시간으로 나눠 올림했다. 그러면 오늘 끝나는 픽업이
// 반나절 남았을 때 0.3 일 -> 올림 1 이 되어 D-1 로 나온다. 오늘 끝나는데 하루
// 남은 것처럼 보이는 것이다.
//
// 그래서 "한국시간 자정을 몇 번 넘겨야 그날이 되는가" 로 센다. 오늘이면 0,
// 내일이면 1 이다. 게임 일정이 한국 기준이라 보는 사람의 시간대와 무관하게
// 같은 값이 나와야 한다.
function kstDayNumber(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return NaN;
  // en-CA 는 YYYY-MM-DD 로 찍어 준다
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
  return Math.round(Date.parse(ymd + 'T00:00:00Z') / 86400000);
}

function kstDaysUntil(target, now = new Date()) {
  const diff = kstDayNumber(target) - kstDayNumber(now);
  return Number.isNaN(diff) ? 0 : diff;
}

// 시:분까지 들어 있는 값에만 쓴다. 날짜만 있는 값은 그날 몇 시에 끝나는지를
// 알 수 없어서 시간 단위로 말하면 틀린 수가 나온다.
function hoursUntil(target, now = new Date()) {
  const ms = new Date(target) - now;
  return Math.max(0, Math.ceil(ms / (1000 * 60 * 60)));
}

// 시:분까지 들어 있는 값은 남은 시간이 24시간 미만이면 D-n 대신 시간으로 적는다.
// D-n 은 달력 날짜 차이라서, 내일 04:59 에 끝나는 픽업은 19시간만 남아도 D-1 로 보였다(사용자 지적, 2026-11-25).
// 24시간 이상 남았으면 D-n 만 적는다(하루보다 멀면 "733시간" 처럼 읽어도 와닿지 않는다).
const HOUR_DETAIL_MS = 24 * 60 * 60 * 1000;
const underADay = (target, now) => hasTimePart(target) && new Date(target) - now < HOUR_DETAIL_MS;

// 배지에 넣을 문구. kind 는 'start' 또는 'end'.
function remainingText(target, kind, now = new Date()) {
  const label = kind === 'start' ? '시작' : '종료';
  if (underADay(target, now)) return `${label}까지 ${hoursUntil(target, now)}시간`;
  const days = kstDaysUntil(target, now);
  if (hasTimePart(target)) return `${label}까지 D-${Math.max(1, days)}`;
  return days <= 0 ? `오늘 ${label}` : `${label}까지 D-${days}`;
}

// 픽업 기록 탭 카드처럼 자리가 좁아 D-n 만 적는 곳에서 쓴다.
function remainingShort(target, now = new Date()) {
  if (underADay(target, now)) return `${hoursUntil(target, now)}시간`;
  const days = kstDaysUntil(target, now);
  if (days > 0) return `D-${days}`;
  return 'D-DAY';
}

// 표에 줄만 미리 만들어 둔 보스(시즌이나 이름이 아직 빈 행)는 화면에 올리지 않는다.
// 시즌과 이름이 둘 다 채워진 뒤부터 목록에 나온다.
function soloRaidRowReady(r) {
  const filled = v => v !== null && v !== undefined && String(v).trim() !== '';
  return filled(r['시즌']) && filled(r['보스']);
}

function buildSoloRaidData(rows) {
  return rows.filter(soloRaidRowReady).map(r => ({
    '시즌': r['시즌'],
    '시작일': r['시작일'],
    '종료일': r['종료일'],
    // 점검·버그로 중간에 멈춘 구간. 몇 번을 멈췄든 열을 늘리지 않도록 배열 하나로 받는다.
    // 열이 아직 없는(SQL 실행 전) 상태에서도 화면이 깨지지 않게 빈 배열로 둔다.
    '중단 기간': Array.isArray(r['중단_기간']) ? r['중단_기간'] : [],
    '보스': r['보스'],
    // 표에 "속성"으로 적어온 값은 사실 그 보스의 약점 속성이다. 열 이름을 약점_속성 으로
    // 바꾸는 중이라 새 이름을 먼저 보고 없으면 옛 이름을 쓴다.
    '약점 속성': r['약점_속성'] ?? r['속성'],
    '보스 이미지': r['보스_이미지'],
    'atlas': r['atlas'],
    'skel': r['skel'],
    'model': r['model'],
    '테두리1': r['테두리1'],
    '테두리1 이미지': r['테두리1_이미지'],
    '테두리1 설명': r['테두리1_설명'],
    '테두리2': r['테두리2'],
    '테두리2 이미지': r['테두리2_이미지'],
    '테두리2 설명': r['테두리2_설명'],
    '테두리3': r['테두리3'],
    '테두리3 이미지': r['테두리3_이미지'],
    '테두리3 설명': r['테두리3_설명'],
    // 보스 전용 BGM. 유튜브 주소나 mp3 주소 하나를 그대로 넣어도 되고,
    // 페이즈별로 여러 곳이면 [{"제목":"1페이즈","링크":"..."}] 꼴로 넣는다.
    // 열이 아직 없어도 화면이 깨지지 않게 null 로 둔다.
    'BGM': r['BGM'] ?? r['bgm'] ?? null,
  }));
}

// ===== 방문 기록 =====
// 방문자 수를 세기 위해 브라우저 세션당 한 줄만 남긴다. 개인정보는 담지 않는다 —
// 무작위 세션 키와 유입 도메인뿐이고, 세션 키는 탭을 닫으면 사라진다.
// 실패해도 사이트 동작에는 영향이 없어야 하므로 전부 조용히 넘긴다.
const VISIT_SESSION_KEY = 'mmr_visit_session';

const OWNER_KEY = 'nikke-owner';

// 방문 기록에 남길 기기 종류. '모바일'(태블릿 포함) 또는 'PC' 둘 중 하나만 남긴다(기종·브라우저 이름은 남기지 않는다).
// 아이패드는 자기를 맥이라고 알려서 터치 지점 수로 가린다(맥은 0).
function visitDevice() {
  const ua = navigator.userAgent || '';
  if (navigator.userAgentData && navigator.userAgentData.mobile) return '모바일';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return '모바일';
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return '모바일';
  return 'PC';
}

function logVisit() {
  try {
    // 로컬 개발 중에는 기록하지 않는다
    if (['localhost', '127.0.0.1', ''].includes(location.hostname)) return;
    // 이미 이 세션에서 기록했으면 다시 보내지 않는다 (새로고침·탭 이동 시 중복 방지)
    if (sessionStorage.getItem(VISIT_SESSION_KEY)) return;

    const 세션 = (crypto.randomUUID && crypto.randomUUID())
      || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    let 유입 = null;
    try {
      const ref = document.referrer;
      // 도메인만 남긴다. 우리 사이트 안에서의 이동은 유입이 아니므로 제외.
      if (ref) {
        const host = new URL(ref).hostname;
        if (host && host !== location.hostname) 유입 = host;
      }
    } catch (e) { /* 잘못된 referrer 는 무시 */ }

    // IP 없이 지역/언어를 가늠하기 위한 값. 브라우저가 알려주는 설정일 뿐이라
    // 개인을 식별하지 않는다. 못 읽으면 그냥 비워 둔다.
    // 내가 들어온 기록은 따로 표시한다. 통계를 볼 때 내 방문이 섞이면 숫자가 흐려진다.
    // 주소에 ?me=1 을 한 번 붙여 들어오면 이 브라우저에 표시가 남고, ?me=0 이면 지운다.
    // 개인을 식별하는 값이 아니라 "이 브라우저는 주인 것" 이라는 표시일 뿐이다.
    try {
      const flag = new URLSearchParams(location.search).get('me');
      if (flag === '1') localStorage.setItem(OWNER_KEY, '1');
      else if (flag === '0') localStorage.removeItem(OWNER_KEY);
    } catch (e) { /* 무시 */ }
    let 본인 = false;
    try { 본인 = localStorage.getItem(OWNER_KEY) === '1'; } catch (e) { /* 무시 */ }

    let 시간대 = null, 언어 = null;
    try { 시간대 = Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (e) { /* 무시 */ }
    try { 언어 = navigator.language || null; } catch (e) { /* 무시 */ }

    let 기기 = null;
    try { 기기 = visitDevice(); } catch (e) { /* 무시 */ }

    // 응답을 기다리지 않는다 — 화면 표시를 막지 않도록.
    // 세션 표시는 기록에 성공했을 때만 남긴다. 먼저 표시해 두면 한 번 실패했을 때
    // 그 세션은 새로고침해도 영영 다시 시도하지 않아 통째로 누락된다.
    const row = { 세션, 유입, 시간대, 언어, 본인 };
    const send = r => supabaseClient.from('방문_기록').insert(r);
    // 표에 기기 칸이 없거나 쓸 권한이 없으면 그 칸만 빼고 다시 보낸다(방문 자체는 빠지지 않게).
    const noColumn = res => res && res.error && ['PGRST204', '42703', '42501'].includes(res.error.code);
    send({ ...row, 기기 }).then(res => (noColumn(res) ? send(row) : res)).then(
      res => {
        if (res && res.error) return;
        try { sessionStorage.setItem(VISIT_SESSION_KEY, 세션); } catch (e) { /* 저장 실패는 무시 */ }
      },
      () => {}
    );
  } catch (e) { /* 방문 기록 실패가 사이트를 막아서는 안 된다 */ }
}

// ===== 구운 표 (2026-12-12) =====
// 읽기만 하는 표는 GitHub 작업이 data/db/*.json 으로 구워 둔다(tools/bake_db.py, .github/workflows/bake-db.yml).
// 표는 데이터베이스에서 먼저 받고(고친 내용이 새로고침하면 바로 보인다), 답이 없거나 DB_WAIT 를 넘기면 구운 파일로 뜬다.
// - data/db/index.json 은 매번 새로 확인하고(cache: no-cache), 표 파일은 해시를 붙여 받는다.
// - 주소에 ?live=1 을 붙이면 구운 파일을 쓰지 않는다(데이터베이스 쪽만 볼 때).
// - 데이터베이스가 한 번 막히면 DB_DOWN_FOR 동안은 기다리지 않고 바로 구운 파일을 쓴다.
const DB_DIR = 'data/db/';
const DB_WAIT = 3000;
const DB_DOWN_FOR = 60000;
let _dbDownAt = -Infinity;
const LIVE_DB = (() => {
  try { return new URLSearchParams(location.search).get('live') === '1'; } catch (e) { return false; }
})();
let _dbIndexP = null;
function bakedIndex() {
  if (!_dbIndexP) {
    _dbIndexP = fetch(DB_DIR + 'index.json', { cache: 'no-cache' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
  }
  return _dbIndexP;
}
async function fetchBaked(tableName) {
  const idx = await bakedIndex();
  const ent = idx && idx.tables && idx.tables[tableName];
  if (!Array.isArray(ent)) return null;
  try {
    const r = await fetch(DB_DIR + encodeURIComponent(ent[0]) + '?h=' + encodeURIComponent(ent[1]));
    if (!r.ok) return null;
    const rows = await r.json();
    return Array.isArray(rows) ? rows : null;
  } catch (e) {
    return null;
  }
}

// 데이터베이스에서 먼저, 안 되면 구운 파일에서 받는다(위 '구운 표').
// 구운 파일도 없으면 늦더라도 데이터베이스의 답을 끝까지 기다린다.
async function fetchAll(tableName, orderColumn) {
  if (LIVE_DB) return fetchDb(tableName, orderColumn);
  let db = null;
  if (performance.now() - _dbDownAt > DB_DOWN_FOR) {
    db = fetchDb(tableName, orderColumn);
    let timer = 0;
    const got = await Promise.race([
      db.then(rows => ({ rows }), err => ({ err })),
      new Promise(done => { timer = setTimeout(done, DB_WAIT, {}); }),
    ]);
    clearTimeout(timer);
    if (got.rows) return got.rows;
    // 오류 코드가 있으면 그 표만의 문제(권한 · 없는 표)라 다른 표는 계속 데이터베이스에서 받는다
    if (!(got.err && got.err.code)) _dbDownAt = performance.now();
    console.warn(`[표] ${tableName}: 데이터베이스 대신 구운 파일 사용`, got.err ? (got.err.message || got.err) : '응답이 늦음');
  }
  return (await fetchBaked(tableName)) || db || fetchDb(tableName, orderColumn);
}

// Supabase(PostgREST)는 한 번에 최대 1000행까지만 반환하므로, 그 이상인 테이블(스테이지 정보 등)을
// 위해 다 받을 때까지 range()로 이어붙인다.
// orderColumn 은 1000행을 넘겨 여러 쪽으로 받아야 하는 표에서는 반드시 줘야 한다.
// 정렬이 없으면 각 쪽이 어떤 순서로 올지 정해져 있지 않아서, 쪽 경계에서 행이
// 겹치거나 빠질 수 있다. 구운 파일도 표마다 같은 정렬로 굽는다(tools/bake_db.py TABLES).
async function fetchDb(tableName, orderColumn) {
  const pageSize = 1000;
  let allRows = [];
  let from = 0;
  while (true) {
    let query = supabaseClient.from(tableName).select('*').range(from, from + pageSize - 1);
    if (orderColumn) query = query.order(orderColumn, { ascending: true });
    const res = await query;
    if (res.error) throw res.error;
    allRows = allRows.concat(res.data);
    if (res.data.length < pageSize) break;
    from += pageSize;
  }
  return allRows;
}

async function loadAllData() {
  // 메인 페이지 아래 "외부 링크". 따로 받는다 — 이 표에 문제가 생겨도(아직 안 만듦 · 권한)
  // 다른 탭까지 먹통이 되면 안 되므로 실패하면 빈 목록으로 넘어간다. 다른 표와 같이 기다리도록 먼저 출발만 시킨다.
  const linkRowsP = fetchAll('메인_링크', '순서').catch(err => {
    console.warn('[메인 링크] 메인_링크 읽기 실패:', err.message || err);
    return [];
  });
  // 메인 공지도 같은 이유로 따로 받는다(실패하면 공지 구역만 숨는다)
  const noticeRowsP = fetchAll('메인_공지', '순서').catch(err => {
    console.warn('[메인 공지] 메인_공지 읽기 실패:', err.message || err);
    return [];
  });
  // 스테이지 · 기념품 · 솔로 레이드는 그 탭을 열 때 받는다(TAB_DATA, 아래)
  const [
    pickupRows, costumeRows,
    codexRows, nikkeImgRows, iconRows, chapRows,
    configRows, eventRows,
  ] = await Promise.all([
    fetchAll('픽업_기록', '시작일'),
    fetchAll('유니크_코스튬'),
    // 번호 순으로 받는다. 사이드 스토리 순서를 도감 번호에서 처음 나오는 순서로 정한다(codex.js).
    fetchAll('캐릭터_도감', '번호'),
    fetchAll('IMG_니케'),
    fetchAll('IMG_아이콘'),
    fetchAll('IMG_챕터'),
    fetchAll('메인_업데이트'),
    fetchAll('메인_이벤트', '시작일'),
  ]);

  const pickup = buildPickupData(pickupRows);
  APP_DATA.main = buildMainData(configRows, eventRows, pickup);
  APP_DATA.main.links = buildMainLinks(await linkRowsP);
  APP_DATA.main.notice = buildMainNotice(await noticeRowsP);
  APP_DATA.pickup = pickup;
  APP_DATA.costume = buildCostumeData(costumeRows);
  APP_DATA.codex = buildCodexData(codexRows);
  APP_DATA.nikkeImg = buildNikkeImgData(nikkeImgRows);
  APP_DATA.iconImg = buildIconImgData(iconRows);
  APP_DATA.chapImg = buildChapImgData(chapRows);

  APP_DATA.ready = true;

  _onReadyCallbacks.forEach(fn => fn());
  _onReadyCallbacks.length = 0;
}

// ===== 탭을 열 때만 받는 표 (사용자 요청, 2026-11-23) =====
// 처음 화면에서 모든 표를 받으면 방문 한 번에 Supabase 전송량이 약 750KB 나갔다(스테이지 정보만 534KB).
// 그 탭에서만 쓰는 큰 표는 탭을 처음 열 때 한 번 받는다. 실패하면 다음에 탭을 열 때 다시 시도한다.
const TAB_DATA = {
  // 번호 순으로 받아야 한다. 스테이지 표는 화면에서 따로 정렬하지 않고 받은
  // 순서대로 그리는데, 정렬을 안 주면 순서가 보장되지 않는다(EX스테이지가
  // 26번 뒤가 아니라 맨 끝에 붙어 있었다). 게다가 이 표는 1,884행이라
  // range() 로 두 쪽에 나눠 받는데, 정렬 없는 페이징은 행이 겹치거나 빠질 수도
  // 있다 -- 순서를 정해줘야 쪽 나누기가 안전해진다.
  stage: async () => { APP_DATA.stage = buildStageData(await fetchAll('스테이지_정보', '번호')); },
  souvenir: async () => { APP_DATA.souvenir = buildSouvenirData(await fetchAll('기념품')); },
  // 솔로 레이드 표에 문제(권한/데이터 없음 등)가 생겨도 조용히 빈 배열로 넘어간다.
  // 표 이름을 역대_테두리 → 솔로_레이드 로 바꾸는 중이라 둘 다 시도한다. 이름 변경 SQL 을
  // 언제 실행하든 화면이 깨지지 않게 하려는 것이고, 변경이 끝나면 옛 이름은 지워도 된다.
  soloraid: async () => {
    APP_DATA.soloraid = [];
    for (const table of ['솔로_레이드', '역대_테두리']) {
      try {
        APP_DATA.soloraid = buildSoloRaidData(await fetchAll(table, '시즌'));
        break;
      } catch (err) {
        console.warn(`[솔로 레이드] ${table} 읽기 실패:`, err.message || err);
      }
    }
  },
};
const _tabDataReq = {};
function loadTabData(tabName) {
  if (!_tabDataReq[tabName]) {
    _tabDataReq[tabName] = TAB_DATA[tabName]().catch(err => {
      console.warn(`[${tabName}] 데이터 읽기 실패:`, err.message || err);
      _tabDataReq[tabName] = null;   // 다음에 탭을 열 때 다시 받는다
      throw err;
    });
  }
  return _tabDataReq[tabName];
}
// 탭이 지금 열려 있으면 바로, 아니면 처음 열릴 때 그 탭의 표를 받고(공통 표도 준비된 뒤) fn 을 한 번 부른다.
function onTabOpen(tabName, fn) {
  let done = false, busy = false;
  const run = () => {
    if (done || busy) return;
    busy = true;
    loadTabData(tabName).then(
      () => onAppDataReady(() => { done = true; busy = false; document.removeEventListener('mmr:tab-change', onChange); fn(); }),
      () => { busy = false; });
  };
  const onChange = e => { if (e.detail && e.detail.tab === tabName) run(); };
  document.addEventListener('mmr:tab-change', onChange);
  const pane = document.getElementById('tab-' + tabName);
  if (pane && pane.classList.contains('active')) run();
}

document.addEventListener('DOMContentLoaded', function () {
  // 탭 버튼 이벤트. 서브 페이지가 있는 탭(data-sub)은
  //   마우스 - 올리면 아래로 고르는 메뉴가 펼쳐지고, 단추와 메뉴 밖으로 나가면 접힌다. 누르면 첫 페이지(픽업 기록)로 간다.
  //   터치   - 누르면 첫 페이지로 가면서 메뉴도 펼친다. 펼친 채로 다시 누르면 닫는다.
  // 이미 그 페이지면 다시 옮기지 않는다 - 옮길 때마다 픽업 기록 툴바가 다시 붙으면서 위아래로 흔들렸다(사용자 지적, 2026-10-31).
  const canHover = matchMedia('(hover: hover)').matches;
  let submenuLeaveTimer = null;
  const keepSubmenu = () => clearTimeout(submenuLeaveTimer);
  const leaveSubmenu = () => { clearTimeout(submenuLeaveTimer); submenuLeaveTimer = setTimeout(closeTabSubmenu, 220); };
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', function (e) {
      if (!this.dataset.sub) { switchTab(this.dataset.tab); return; }
      const menu = document.getElementById('tab-submenu');
      const open = menu && !menu.hidden && menu.dataset.owner === this.dataset.tab;
      if (!canHover && open) { closeTabSubmenu(); return; }
      if (currentTabName() !== this.dataset.tab) switchTab(this.dataset.tab);
      // 키보드(Enter · Space)로 누른 것이면 메뉴 첫 항목으로 초점을 옮긴다(e.detail 0)
      if (!menu || menu.hidden) toggleTabSubmenu(this, e.detail === 0);
    });
    if (canHover && btn.dataset.sub) {
      btn.addEventListener('mouseenter', function () {
        keepSubmenu();
        const menu = document.getElementById('tab-submenu');
        if (menu && menu.hidden) toggleTabSubmenu(this);
      });
      btn.addEventListener('mouseleave', leaveSubmenu);
    }
  });
  const submenuEl = document.getElementById('tab-submenu');
  if (submenuEl && canHover) {
    submenuEl.addEventListener('mouseenter', keepSubmenu);
    submenuEl.addEventListener('mouseleave', leaveSubmenu);
  }
  document.addEventListener('click', e => {
    if (!e.target.closest('#tab-submenu, .tab-btn[data-sub]')) closeTabSubmenu();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeTabSubmenu(); });
  window.addEventListener('scroll', () => {
    const menu = document.getElementById('tab-submenu');
    if (menu && Date.now() - Number(menu.dataset.openedAt || 0) < 500) return;
    closeTabSubmenu();
  }, { passive: true });
  window.addEventListener('resize', closeTabSubmenu);

  // 새로고침·북마크로 들어온 경우 주소에 적힌 탭을 되살린다. 여기서 history 를
  // 밀면 뒤로가기가 한 번 헛돌므로 replaceState 로 현재 항목에 덮어쓴다.
  const startTab = tabFromHash() || 'main';
  if (startTab !== 'main') switchTab(startTab, false);
  history.replaceState({ tab: startTab }, '', tabUrl(startTab));
  // 뒤로 가기가 사이트 밖으로 나가지 않게 여분 항목을 하나 얹어 둔다
  armBackGuard();

  // 테마 토글 (기본 라이트, 다크는 선택 시 localStorage에 저장)
  const themeToggle = document.getElementById('theme-toggle');
  if (themeToggle) {
    const updateThemeIcon = () => {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      themeToggle.innerHTML = isDark ? '<i class="fas fa-sun"></i>' : '<i class="fas fa-moon"></i>';
    };
    updateThemeIcon();
    themeToggle.addEventListener('click', () => {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      if (isDark) {
        document.documentElement.removeAttribute('data-theme');
        localStorage.setItem('nikke-theme', 'light');
      } else {
        document.documentElement.setAttribute('data-theme', 'dark');
        localStorage.setItem('nikke-theme', 'dark');
      }
      updateThemeIcon();
    });
  }

  logVisit();

  // 로딩 소요 시간 표시
  const loadStart = performance.now();
  const timerEl = document.getElementById('loading-timer');
  const loadTimerInterval = setInterval(() => {
    if (timerEl) timerEl.textContent = `${((performance.now() - loadStart) / 1000).toFixed(1)}초`;
  }, 100);

  loadAllData()
    .then(() => {
      clearInterval(loadTimerInterval);
      const totalSec = ((performance.now() - loadStart) / 1000).toFixed(1);
      console.log(`[로딩] 전체 ${totalSec}초`);
      if (timerEl) timerEl.textContent = `${totalSec}초`;

      const overlay = document.getElementById('loading-overlay');
      overlay.classList.add('hidden');
      setTimeout(() => overlay.style.display = 'none', 400);
    })
    .catch(onError);
});


// ===== 사이트 드롭다운 (사용자 요청, 2026-11-19) =====
// 브라우저 기본 select 목록(OS 모양) 대신 사이트 판 모양 단추 + 목록. 가챠 트래커 · 전투력 패널티 계산기에서 쓴다.
// 원래 select 는 값 · change 용으로 숨겨 두고, 고르면 select 값을 바꾸고 change 를 보낸다(기존 코드는 그대로).
// 다른 코드가 select 의 옵션 · disabled 를 바꾸면(innerHTML 다시 채우기 등) 알아서 단추 글자를 맞춘다.
// 강조색은 그 탭의 --accent 를 따른다(가챠 트래커는 청록). 모양은 css/style.css '.mmr-dd'.
function mmrDropdown(select) {
  if (!select || select.__mmrDropdown) return;
  const escHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const wrap = document.createElement('span');
  wrap.className = 'mmr-dd';
  select.before(wrap);
  wrap.append(select);
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mmr-dd-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-label', select.getAttribute('aria-label') || '');
  const list = document.createElement('div');
  list.className = 'mmr-dd-list';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  wrap.append(btn, list);
  const sync = () => {
    const o = select.options[select.selectedIndex];
    btn.innerHTML = `<span>${escHtml(o ? o.textContent : '')}</span><i class="fas fa-chevron-down" aria-hidden="true"></i>`;
    btn.disabled = select.disabled;
    if (select.disabled) close();
  };
  const close = () => { list.hidden = true; btn.setAttribute('aria-expanded', 'false'); wrap.classList.remove('is-open'); };
  const open = () => {
    document.querySelectorAll('.mmr-dd.is-open').forEach(w => { if (w !== wrap && w.__close) w.__close(); });
    list.innerHTML = [...select.options].map((o, k) =>
      `<button type="button" role="option" class="mmr-dd-item${k === select.selectedIndex ? ' is-on' : ''}" data-k="${k}" aria-selected="${k === select.selectedIndex}"${o.disabled ? ' disabled' : ''}>${escHtml(o.textContent)}</button>`).join('');
    list.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    wrap.classList.add('is-open');
    const on = list.querySelector('.is-on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  };
  btn.addEventListener('click', e => { e.stopPropagation(); if (list.hidden) open(); else close(); });
  list.addEventListener('click', e => {
    const it = e.target.closest('.mmr-dd-item');
    if (!it || it.disabled) return;
    select.selectedIndex = Number(it.dataset.k);
    sync();
    close();
    btn.focus();
    select.dispatchEvent(new Event('change'));
  });
  // 키보드: 위 · 아래로 옮기고 Esc 로 닫는다
  wrap.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !list.hidden) { close(); btn.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (btn.disabled) return;
    e.preventDefault();
    if (list.hidden) open();
    const items = [...list.children];
    const at = items.indexOf(document.activeElement);
    const next = at < 0 ? Math.max(0, select.selectedIndex) : Math.min(items.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)));
    if (items[next]) items[next].focus();
  });
  document.addEventListener('click', e => { if (!wrap.contains(e.target)) close(); });
  select.addEventListener('change', sync);
  new MutationObserver(sync).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  wrap.__close = close;
  select.__mmrDropdown = sync;   // 바깥에서 select.value 를 직접 바꾼 뒤 select.__mmrDropdown() 으로 맞출 수 있다
  sync();
}
