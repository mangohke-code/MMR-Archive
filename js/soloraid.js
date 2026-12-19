  let allSoloRaidData = [];
  let currentBoss = null;
  let soloRaidPanZoom = null;

  function loadSoloRaidData() {
    onTabOpen('soloraid', () => {   // 솔로 레이드 표는 탭을 열 때 받는다(common.js TAB_DATA)
      initSoloRaid(APP_DATA.soloraid || []);
    });
  }

  function initSoloRaid(data) {
    allSoloRaidData = data;

    if (!data || data.length === 0) {
      document.getElementById('soloraid-empty').classList.remove('hidden');
      return;
    }

    renderSoloRaidSelector(data);
    // 처음에는 아무 보스도 펼치지 않는다. 목록만 넓게 보여주고 고를 때 펼친다.
    collapseBoss();
    document.getElementById('soloraid-sort-btn').addEventListener('click', toggleSoloRaidAttrSort);
    // 순서 버튼은 목록 화면과 뷰어 안 보스 목록(서랍)에 하나씩 있다. 둘 다 같은 순서를 바꾼다.
    ['soloraid-order-btn', 'soloraid-order-drawer-btn'].forEach(id =>
      document.getElementById(id)?.addEventListener('click', toggleSoloRaidOrder));
    syncSoloRaidOrderBtn();
    wireSoloRaidDrawers();
    wireSoloRaidSearch();
    wireSoloRaidBgm();
  }

  // 보스의 약점 속성 아이콘. 니케 쪽에서 쓰는 우월코드 아이콘을 그대로 재사용한다
  // (약점 속성이 곧 그 보스에 대한 우월코드라 같은 그림이면 된다).
  function weaknessIconHtml(item) {
    const code = item['약점 속성'];
    if (!code) return '';
    const url = (APP_DATA.iconImg && APP_DATA.iconImg['우월코드'] || {})[code];
    const inner = url
      ? `<img src="${url}" alt="${code}">`
      : `<span class="soloraid-item-weak-text">${code}</span>`;
    return `<div class="soloraid-item-weak code-${code}" data-tooltip="약점 ${code}">${inner}</div>`;
  }

  // 목록 칸은 166px 라 원본(1000px 안팎 PNG) 대신 작은 그림을 쓴다(tools/make_boss_thumbs.py).
  // 아직 안 만든 새 보스는 작은 그림이 없으니 원본으로 바꿔 부른다.
  function bossThumbHtml(url, name) {
    const thumb = url.replace(/((?:^|\/)img\/boss\/[^/]+\/)full_([^/]+)\.png$/i, '$1thumb_$2.webp');
    const back = thumb === url ? '' : ` data-full="${url}" onerror="this.onerror=null;this.src=this.dataset.full"`;
    return `<img src="${thumb}" alt="${name}" loading="lazy" decoding="async"${back}>`;
  }

  function soloRaidItemHtml(item) {
    const idx = allSoloRaidData.indexOf(item);
    const imgUrl = item['보스 이미지'];
    return `
      <div class="soloraid-item" data-idx="${idx}" onclick="selectBoss(allSoloRaidData[${idx}])">
        <div class="soloraid-item-img">
          ${imgUrl ? bossThumbHtml(imgUrl, item['보스']) : item['보스']}
          ${weaknessIconHtml(item)}
        </div>
        <div class="soloraid-item-text">
          <div class="soloraid-item-season">시즌 ${item['시즌']}</div>
          <div class="soloraid-item-boss">${item['보스']}</div>
        </div>
      </div>
    `;
  }

  // 약점 속성별로 열을 나눠서 보여주는 모드. 순서는 사이트 다른 곳(우월코드 필터/몰아보기)
  // 에서 쓰는 순서와 맞춘다.
  const SOLORAID_ATTR_ORDER = ['작열', '철갑', '풍압', '전격', '수냉'];
  let soloRaidSortByAttr = false;

  function soloRaidAttrColumnsHtml(sorted) {
    const byAttr = new Map(SOLORAID_ATTR_ORDER.map(a => [a, []]));
    const etc = [];
    sorted.forEach(item => {
      const attr = item['약점 속성'];
      if (byAttr.has(attr)) byAttr.get(attr).push(item);
      else etc.push(item);
    });
    // 5속성 중 어디에도 안 들어가는 값이 있어도 목록에서 사라지지 않게 뒤에 붙인다
    if (etc.length) byAttr.set('기타', etc);

    return [...byAttr]
      .filter(([, items]) => items.length > 0)
      .map(([attr, items]) => {
        const url = (APP_DATA.iconImg && APP_DATA.iconImg['우월코드'] || {})[attr];
        return `
          <div class="soloraid-attr-col">
            <div class="soloraid-attr-col-head">
              ${url ? `<img src="${url}" alt="${attr}">` : ''}
              <span>${attr}</span><em>${items.length}</em>
            </div>
            <div class="soloraid-attr-col-body">${items.map(soloRaidItemHtml).join('')}</div>
          </div>`;
      }).join('');
  }

  function renderSoloRaidSelector(data) {
    const container = document.getElementById('soloraid-selector');

    // 기본은 최신 시즌부터. 시즌 순서 단추로 1시즌부터로 뒤집는다(속성별 열 안에서도 같은 순서).
    const dir = soloRaidOldestFirst ? 1 : -1;
    const sorted = [...data].sort((a, b) => dir * (Number(a['시즌']) - Number(b['시즌'])));

    container.classList.toggle('is-attr-sorted', soloRaidSortByAttr);
    container.innerHTML = soloRaidSortByAttr
      ? soloRaidAttrColumnsHtml(sorted)
      : sorted.map(soloRaidItemHtml).join('');

    // 오른쪽 서랍에도 같은 목록을 세로로 깔아 둔다(뷰어를 보면서 바로 고를 수 있게)
    const drawerList = document.getElementById('sr3d-drawer-selector');
    if (drawerList) drawerList.innerHTML = sorted.map(soloRaidItemHtml).join('');

    applySoloRaidFilter();

    // 다시 그리면 고른 표시가 지워지니 되살린다(정렬만 바꿨을 때 선택이 풀리면 안 된다)
    if (currentBoss) {
      document.querySelectorAll('.soloraid-item').forEach(el => {
        el.classList.toggle('active', allSoloRaidData[el.dataset.idx] === currentBoss);
      });
    }
  }

  // 보스 이름 · 시즌으로 걸러 낸다. 두 검색창(바둑판 홈 / 오른쪽 서랍)이 같이 움직인다.
  let soloRaidQuery = '';

  function applySoloRaidFilter() {
    // 띄어쓰기 · 대소문자 무시, 초성으로도 찾는다(common.js searchMatches). 이름과 시즌은 따로 본다.
    const q = normSearch(soloRaidQuery);
    document.querySelectorAll('#sr3d-home .soloraid-item, #sr3d-drawer-selector .soloraid-item').forEach(el => {
      const name = (el.querySelector('.soloraid-item-boss') || {}).textContent || '';
      const season = (el.querySelector('.soloraid-item-season') || {}).textContent || '';
      const hit = !q || searchMatches(name, q) || searchMatches(season, q);
      el.classList.toggle('is-filtered-out', !hit);
    });
    // 속성별 정렬에서는 통째로 비는 열이 생긴다. 그 열도 같이 감춘다.
    document.querySelectorAll('#sr3d-home .soloraid-attr-col').forEach(col => {
      const any = col.querySelector('.soloraid-item:not(.is-filtered-out)');
      col.classList.toggle('is-filtered-out', !any);
    });
  }

  function wireSoloRaidSearch() {
    ['soloraid-search', 'soloraid-search-drawer'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', () => {
        soloRaidQuery = el.value;
        // 다른 쪽 검색창도 같은 값으로 맞춘다
        ['soloraid-search', 'soloraid-search-drawer'].forEach(other => {
          const o = document.getElementById(other);
          if (o && o !== el) o.value = soloRaidQuery;
        });
        applySoloRaidFilter();
      });
    });
  }

  // 시즌 순서: false = 최신 시즌부터(기본), true = 1시즌부터. 고른 쪽을 브라우저에 기억해 둔다.
  const SOLORAID_ORDER_KEY = 'mmr-soloraid-oldest-first';
  let soloRaidOldestFirst = (() => {
    try { return localStorage.getItem(SOLORAID_ORDER_KEY) === '1'; } catch (e) { return false; }
  })();

  function syncSoloRaidOrderBtn() {
    ['soloraid-order-btn', 'soloraid-order-drawer-btn'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.querySelector('span').textContent = soloRaidOldestFirst ? '오래된순' : '최신순';
      btn.querySelector('i').className = 'fas ' + (soloRaidOldestFirst ? 'fa-arrow-up-short-wide' : 'fa-arrow-down-wide-short');
    });
  }

  function toggleSoloRaidOrder() {
    soloRaidOldestFirst = !soloRaidOldestFirst;
    try { localStorage.setItem(SOLORAID_ORDER_KEY, soloRaidOldestFirst ? '1' : '0'); } catch (e) { /* 기억 못 해도 동작은 한다 */ }
    syncSoloRaidOrderBtn();
    reorderSoloRaidSelector();
  }

  // 정렬을 바꾸면 보스 카드가 새 자리로 미끄러진다(목록 화면 · 서랍 목록 둘 다)
  function reorderSoloRaidSelector() {
    animateReorder('#soloraid-selector .soloraid-item, #sr3d-drawer-selector .soloraid-item',
      el => (el.closest('#sr3d-drawer-selector') ? 'd' : 'h') + el.dataset.idx,
      () => renderSoloRaidSelector(allSoloRaidData));
  }

  function toggleSoloRaidAttrSort() {
    soloRaidSortByAttr = !soloRaidSortByAttr;
    document.getElementById('soloraid-sort-btn').classList.toggle('active', soloRaidSortByAttr);
    reorderSoloRaidSelector();
  }

  // 보스 목록과 상세 정보는 평소에 접어 두고 오른쪽 세로 버튼으로 연다.
  // 둘 다 열면 3D 구역이 너무 좁아져서 한 번에 하나만 열리게 한다.
  const SR_MOBILE_MQ = window.matchMedia('(max-width: 640px)');
  function setSideCollapsed(on) {
    const app = document.getElementById('sr3d-app');
    const sideBtn = document.getElementById('sr3d-side-toggle');
    if (!app) return;
    app.classList.toggle('side-collapsed', on);
    if (!sideBtn) return;
    sideBtn.setAttribute('aria-expanded', String(!on));
    sideBtn.title = on ? '조작판 펼치기' : '조작판 접기';
  }

  function wireSoloRaidDrawers() {
    const drawer = document.getElementById('sr3d-drawer');
    // 폰 폭 전용 '조작' 탭 - 왼쪽 조작판을 아래 탭 칸에 펼친다(넓은 화면에서는 단추가 숨는다)
    const SIDE_TAB = 'soloraid-drawer-side';
    const panes = {
      [SIDE_TAB]: null,
      'soloraid-drawer-list': 'sr3d-drawer-list',
      'soloraid-drawer-info': 'sr3d-drawer-info',
      'soloraid-drawer-tiers': 'sr3d-drawer-tiers',
      'soloraid-drawer-bgm': 'sr3d-drawer-bgm',
    };
    // 기본은 전부 접힘 — 3D 가 화면을 최대한 넓게 쓴다
    let openId = null;

    function render() {
      // 폰 폭: 위 3D · 아래 가로 탭. 탭 칸이 비면 빈 자리만 남으니 하나는 늘 열어 둔다(CSS)
      const mobile = SR_MOBILE_MQ.matches;
      if (mobile && !openId) openId = SIDE_TAB;
      if (!mobile && openId === SIDE_TAB) openId = null;
      Object.entries(panes).forEach(([btnId, paneId]) => {
        const on = btnId === openId;
        const btn = document.getElementById(btnId);
        const pane = paneId && document.getElementById(paneId);
        if (btn) btn.setAttribute('aria-expanded', String(on));
        if (pane) pane.classList.toggle('hidden', !on);
      });
      if (drawer) drawer.classList.toggle('hidden', !openId || openId === SIDE_TAB);
      if (mobile) setSideCollapsed(openId !== SIDE_TAB);
      // 서랍을 접어도 BGM 은 그대로 둔다 — 틀어 놓고 다른 정보를 보는 쪽이 낫다.
      // 소리가 남으면 곤란한 경우(탭 이동·보스 변경)는 각자 자리에서 끊는다.
    }

    Object.keys(panes).forEach(btnId => {
      const btn = document.getElementById(btnId);
      if (!btn) return;
      btn.addEventListener('click', () => {
        openId = openId === btnId && !SR_MOBILE_MQ.matches ? null : btnId;
        render();
      });
    });
    // 폭이 바뀌면 배치를 다시 맞춘다. 넓은 화면으로 가면 왼쪽 조작판은 기본(펼침)으로 돌린다.
    SR_MOBILE_MQ.addEventListener('change', () => {
      if (!SR_MOBILE_MQ.matches) setSideCollapsed(false);
      render();
    });

    const sideBtn = document.getElementById('sr3d-side-toggle');
    if (sideBtn) {
      // 넓은 화면 전용(폰 폭에서는 '조작' 탭이 대신한다)
      sideBtn.addEventListener('click', () => {
        const app = document.getElementById('sr3d-app');
        setSideCollapsed(!app.classList.contains('side-collapsed'));
      });
    }

    // 전체화면(몰입) 모드. 좌우 판·아래 재생바·위 탭 줄을 접고 그림만 남긴다.
    // 접는 일은 CSS 가 하고, 여기서는 표시만 바꾼다.
    const immBtn = document.getElementById('sr3d-immersive');
    function setImmersive(on) {
      document.body.classList.toggle('sr3d-immersive', on);
      if (!immBtn) return;
      immBtn.setAttribute('aria-pressed', String(on));
      immBtn.title = on ? '전체화면 나가기 (Esc)' : '전체화면 (Esc 로 나가기)';
      const icon = immBtn.querySelector('i');
      if (icon) icon.className = on ? 'fas fa-compress' : 'fas fa-expand';
    }
    if (immBtn) {
      immBtn.addEventListener('click', () => {
        setImmersive(!document.body.classList.contains('sr3d-immersive'));
      });
    }
    // Esc 로 나간다. 뷰어를 닫거나 다른 탭으로 나갈 때도 원래대로 돌린다.
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && document.body.classList.contains('sr3d-immersive')) {
        e.stopPropagation();
        setImmersive(false);
      }
    });
    document.addEventListener('mmr:tab-change', () => setImmersive(false));
    window.exitSoloRaidImmersive = () => setImmersive(false);

    const backBtn = document.getElementById('sr3d-back-home');
    if (backBtn) backBtn.addEventListener('click', collapseBoss);

    render();
  }

  // 세로 목록은 오른쪽(모델+테두리) 높이에 맞춰 늘어나는데, 테두리가 적은 보스는 그
  // 높이가 화면 중간에서 끝나 버린다. 최소한 화면 아래까지는 닿게 해서 한 번에 보이는
  // 보스 수를 늘린다. 창 크기가 바뀌면 다시 잰다.
  // 새 배치에서는 서랍이 제 높이를 알아서 채운다. 호출부가 여럿이라 빈 함수로 남긴다.
  function syncSoloRaidSelectorHeight() {}

  window.addEventListener('resize', syncSoloRaidSelectorHeight);

  // 상세를 접고 목록을 원래(가로) 배치로 되돌린다
  function showSoloRaidHome(on) {
    const home = document.getElementById('sr3d-home');
    const app = document.getElementById('sr3d-app');
    if (home) home.classList.toggle('hidden', !on);
    if (app) app.classList.toggle('hidden', on);
  }

  // 뒤로 가기로 보스 선택 화면에 돌아올 수 있게, 보스를 열 때 방문 기록을 하나
  // 쌓는다. 안 그러면 브라우저가 솔로 레이드 탭 이전 페이지로 바로 나가 버린다.
  window.addEventListener('popstate', ev => {
    if (!currentBoss) return;
    if (ev.state && ev.state.mmrStep === 'boss') return;   // 보스에서 보스로 옮긴 경우
    collapseBoss({ fromHistory: true });
  });

  function collapseBoss(opts) {
    // 우리가 쌓아 둔 기록을 되돌린다. 뒤로 가기로 들어온 길이면 이미 빠진 뒤다.
    //
    // 예전에는 "쌓은 개수만큼 go(-n)" 이었는데, 그 사이에 탭을 오가면 탭 기록이
    // 끼어들어서 뒤로 한 칸이 보스 목록이 아니라 직전에 보던 다른 탭이 됐다.
    // 이제는 지금 항목이 우리가 쌓은 그 항목일 때만 물린다.
    if (!(opts && opts.fromHistory)) popInTabState('boss');
    currentBoss = null;
    document.body.classList.remove('sr3d-immersive');
    clearSoloRaidSpine();
    showSoloRaidHome(true);
    
    
    
    // 테두리는 상세 바깥에 있어서 같이 안 지워졌다. 접었는데 방금 본 보스의 테두리만
    // 남아 있으면 무엇에 딸린 건지 알 수 없다.
    document.getElementById('soloraid-tiers').innerHTML = '';
    renderSoloRaidBgm(null);
    document.querySelectorAll('.soloraid-item').forEach(el => el.classList.remove('active'));
  }

  function selectBoss(item) {
    // 이미 펼쳐진 보스를 다시 누르면 접는다
    if (currentBoss === item) { collapseBoss(); return; }
    // 목록에서 처음 들어올 때만 기록을 쌓는다. 보스끼리 옮길 때는 이미 쌓여 있다.
    if (!currentBoss) pushInTabState('boss');
    currentBoss = item;
    showSoloRaidHome(false);

    
    // 상세가 열리면 보스 목록을 왼쪽 세로 열로 바꾼다(CSS 가 처리)

    document.querySelectorAll('.soloraid-item').forEach(el => {
      el.classList.toggle('active', allSoloRaidData[el.dataset.idx] === item);
    });

    document.getElementById('soloraid-boss-name').textContent = item['보스'] || '';
    document.getElementById('soloraid-season-label').textContent = `시즌 ${item['시즌']}`;
    renderSoloRaidPeriod(item);
    // 약점 속성: 아이콘이 있으면 아이콘과 이름을 같이 보여준다
    const attrEl = document.getElementById('soloraid-attr');
    const code = item['약점 속성'];
    const iconUrl = code ? (APP_DATA.iconImg && APP_DATA.iconImg['우월코드'] || {})[code] : null;
    // 속성마다 색이 달라서 알약 하나로 감싸면 한눈에 들어온다.
    attrEl.className = code ? `code-${code}` : '';
    attrEl.innerHTML = code
      ? `<span class="soloraid-attr-pill">`
        + `${iconUrl ? `<img src="${iconUrl}" alt="" class="soloraid-attr-icon">` : ''}`
        + `<span class="soloraid-attr-name">${code}</span></span>`
      : '<span class="soloraid-attr-none">-</span>';

    renderFrameTiers(item);
    renderSoloRaidBgm(item);
    syncSoloRaidSelectorHeight();
    loadSoloRaidSpine(item);
  }

  // 실제로 돌아간 구간만 뽑아낸다.
  //
  // 버그·점검으로 중간에 멈췄다 다시 연 시즌이 있어서, 시작~종료를 한 줄로 적으면 멈춰
  // 있던 날까지 진행한 것처럼 보인다. 중단 구간을 빼고 "시작~중단 / 재오픈~중단 /
  // 재오픈~종료" 로 끊어서 보여 준다.
  //
  // 중단 기록이 없으면 시작~종료 한 줄이 그대로 나온다(대부분의 시즌이 여기 해당).
  function soloRaidRunSegments(item) {
    const start = item['시작일'];
    const end = item['종료일'];
    if (!start || !end) return { segments: [], paused: false };

    const pauses = (item['중단 기간'] || [])
      .filter(p => p && p['시작'])
      .sort((a, b) => new Date(a['시작']) - new Date(b['시작']));

    const segments = [];
    let cursor = start;
    for (const p of pauses) {
      // paused: 이 구간이 자연스럽게 끝난 게 아니라 중단으로 끊겼다는 표시
      if (new Date(p['시작']) > new Date(cursor)) {
        segments.push({ from: cursor, to: p['시작'], paused: true });
      }
      // 재오픈 시각이 없으면 다시 안 열린 것이라 여기서 끝난다
      if (!p['종료']) return { segments, paused: true };
      cursor = p['종료'];
    }
    if (new Date(end) > new Date(cursor)) {
      segments.push({ from: cursor, to: end, paused: false });
    }
    return { segments, paused: pauses.length > 0 };
  }

  function renderSoloRaidPeriod(item) {
    const box = document.getElementById('soloraid-date');
    if (!box) return;

    const { segments, paused } = soloRaidRunSegments(item);
    if (!segments.length) { box.textContent = '-'; return; }

    const withTime = hasTimePart(item['시작일']) || hasTimePart(item['종료일']);
    box.innerHTML = segments.map((seg, i) => {
      // 중단된 적이 없는 시즌은 한 줄뿐이라 차수도 중단 표시도 붙이지 않는다
      // 차수 · 중단 표시는 날짜 위 줄에 따로 둔다. 한 줄에 같이 두면 서랍 폭을 넘어서 날짜가
      // 아무 데서나 꺾였다(사용자 지적, 2026-10-05). 날짜는 "시작 ~" 과 "끝" 두 덩어리로 나눠서
      // 줄이 넘치면 그 사이에서만 꺾이게 한다.
      const order = paused ? `<span class="soloraid-date-order">${i + 1}차</span>` : '';
      const mark = seg.paused ? `<span class="soloraid-date-pause">중단</span>` : '';
      const tags = order || mark ? `<div class="soloraid-date-tags">${order}${mark}</div>` : '';
      return `<div class="soloraid-date-item">${tags}`
        + `<div class="soloraid-date-range"><span>${formatKst(seg.from, { withTime })} ~</span> `
        + `<span>${formatKst(seg.to, { withTime })}</span></div></div>`;
    }).join('');
  }

  function renderFrameTiers(item) {
    const container = document.getElementById('soloraid-tiers');
    const tiers = [1, 2, 3]
      .map(n => ({
        name: item[`테두리${n}`],
        img: item[`테두리${n} 이미지`],
        desc: item[`테두리${n} 설명`],
      }))
      .filter(t => t.name);

    // 모델 아래 폭을 테두리 수만큼 똑같이 나눈다. 보통 셋이라 3등분이 되고, 설명이 길어도
    // 서로 겹치지 않게 각자 제 칸 안에서만 줄바꿈된다.
    container.style.setProperty('--tier-cols', Math.max(tiers.length, 1));

    container.innerHTML = tiers.map(t => `
      <div class="soloraid-tier-card">
        <div class="soloraid-tier-img">
          ${t.img ? `<img src="${t.img}" alt="${t.name}">` : ''}
        </div>
        <div class="soloraid-tier-name">${t.name}</div>
        ${t.desc ? `<div class="soloraid-tier-desc">${escapeHtml(t.desc).split(NEWLINE_RE).join('<br>')}</div>` : ''}
      </div>
    `).join('');

    // 프레임은 오른쪽 서랍이 담당한다.
  }

  // ===== 전용 BGM =====
  // 표에는 유튜브 주소를 넣는다. 페이즈별로 여러 곡이면 [{제목, 링크}] 배열로
  // 넣을 수 있게 해서, 곡이 늘어도 열을 새로 만들지 않아도 되게 한다.
  function bgmEntries(item) {
    const raw = item && item['BGM'];
    if (!raw) return [];

    // 표에 적는 방법은 어느 쪽이든 된다.
    //   주소 하나        https://youtu.be/...
    //   여러 곡          줄바꿈으로 한 줄에 하나
    //   제목을 붙일 때   1페이즈 | https://youtu.be/...
    //   JSON 으로도      [{"제목":"1페이즈","링크":"..."}]
    let list;
    if (Array.isArray(raw)) {
      list = raw;
    } else if (typeof raw === 'string') {
      const text = raw.trim();
      if (text.startsWith('[')) {
        try { list = JSON.parse(text); } catch (err) { list = null; }
      }
      if (!Array.isArray(list)) list = text.split(NEWLINE_RE);
    } else {
      list = [raw];
    }

    return list.map(v => {
      if (v && typeof v === 'object') {
        return { title: v['제목'] || v.title || '', url: v['링크'] || v.url || v['주소'] || '' };
      }
      const text = String(v || '').trim();
      const bar = text.indexOf('|');
      return bar >= 0
        ? { title: text.slice(0, bar).trim(), url: text.slice(bar + 1).trim() }
        : { title: '', url: text };
    }).filter(e => e.url);
  }

  const YOUTUBE_RE = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/))([A-Za-z0-9_-]{11})/;

  function youtubeId(url) {
    const m = String(url).match(YOUTUBE_RE);
    return m ? m[1] : null;
  }

  // ?t=90 / &start=90 / ?t=1m30s 로 적어둔 시작 지점을 초로 바꾼다
  function youtubeStart(url) {
    const m = String(url).match(/[?&](?:t|start)=([0-9hms]+)/i);
    if (!m) return 0;
    const v = m[1];
    if (/^\d+$/.test(v)) return +v;
    const hms = v.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i);
    return (+(hms[1] || 0)) * 3600 + (+(hms[2] || 0)) * 60 + (+(hms[3] || 0));
  }

  // 전용 BGM 은 유튜브만 받는다. 저작권 때문에 음원을 직접 올리지 않기로 했다 —
  // 주소가 유튜브가 아니면 목록에서 뺀다.
  function renderSoloRaidBgm(item) {
    const box = document.getElementById('soloraid-bgm');
    if (!box) return;
    const list = bgmEntries(item)
      .map(e => ({ ...e, id: youtubeId(e.url) }))
      .filter(e => e.id);

    if (!list.length) {
      box.innerHTML = '<div class="soloraid-bgm-empty">등록된 BGM이 없습니다.</div>';
      return;
    }

    // 서랍을 열자마자 통째로 불러오면 느리다. 표지만 먼저 보여주고 누를 때
    // iframe 을 끼운다. 표지 그림도 서랍이 접혀 있는 동안은 안 받아오게 둔다.
    box.innerHTML = list.map((e, i) => {
      const title = escapeHtml(e.title || (list.length > 1 ? `트랙 ${i + 1}` : (item['보스'] || '전용 BGM')));
      return `<div class="soloraid-bgm-item">
        <div class="soloraid-bgm-title">${title}</div>
        <div class="soloraid-bgm-yt" data-yt="${e.id}" data-start="${youtubeStart(e.url)}"
             role="button" tabindex="0" aria-label="${title} 재생">
          <img src="https://i.ytimg.com/vi/${e.id}/hqdefault.jpg" alt="" loading="lazy">
          <span class="soloraid-bgm-play"><i class="fas fa-play"></i></span>
        </div>
      </div>`;
    }).join('');
  }

  // 재생 중이던 BGM 을 멈춘다. iframe 을 걷어내면 소리도 같이 끊긴다 —
  // 표지로 되돌려 두면 다시 누르면 그만이다.
  function stopSoloRaidBgm() {
    const box = document.getElementById('soloraid-bgm');
    if (!box || !box.querySelector('iframe')) return;
    renderSoloRaidBgm(currentBoss);
  }

  // 다른 탭으로 나가면 멈춘다. 안 보이는 곳에서 소리만 계속 나면 어디서 나는지
  // 찾을 수가 없다. 보스를 바꾸거나 목록으로 돌아갈 때는 목록을 다시 그리면서
  // iframe 이 같이 걷히므로 따로 안 건다.
  document.addEventListener('mmr:tab-change', ev => {
    if (!ev.detail || ev.detail.tab !== 'soloraid') stopSoloRaidBgm();
  });

  // 전용 BGM 기본 음량(0~100). 유튜브 기본값은 100 이라 갑자기 크게 나온다.
  const BGM_VOLUME = 50;

  // 표지를 누르면 그 자리에서 유튜브로 바꾼다. 목록을 다시 그려도 살아있도록 위임으로 건다.
  function wireSoloRaidBgm() {
    const box = document.getElementById('soloraid-bgm');
    if (!box) return;
    const open = (cover) => {
      const id = cover.dataset.yt;
      if (!id) return;
      const start = +cover.dataset.start || 0;
      const frame = document.createElement('iframe');
      frame.className = 'soloraid-bgm-frame';
      // enablejsapi - 음량을 낮추려면 IFrame API 로 말을 걸어야 한다.
      // origin 을 같이 넘겨야 postMessage 가 막히지 않는다.
      frame.src = `https://www.youtube.com/embed/${id}?autoplay=1&rel=0&enablejsapi=1`
        + `&origin=${encodeURIComponent(location.origin)}`
        + (start ? `&start=${start}` : '');
      frame.title = cover.getAttribute('aria-label') || 'BGM';
      frame.allow = 'autoplay; encrypted-media; picture-in-picture';
      frame.allowFullscreen = true;
      cover.replaceWith(frame);
      // 기본 음량이 너무 커서 절반으로 줄인다. 플레이어가 준비되기 전에 보내면
      // 무시되므로 몇 번 나눠 보낸다 - 한 번 먹으면 나머지는 같은 값이라 무해하다.
      const setVol = () => {
        try {
          frame.contentWindow.postMessage(JSON.stringify({
            event: 'command', func: 'setVolume', args: [BGM_VOLUME],
          }), 'https://www.youtube.com');
        } catch (e) { /* 아직 못 받는 상태면 다음 차례에 다시 보낸다 */ }
      };
      [400, 900, 1600, 2600].forEach(ms => setTimeout(setVol, ms));
    };
    box.addEventListener('click', ev => {
      const cover = ev.target.closest('.soloraid-bgm-yt');
      if (cover) open(cover);
    });
    box.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      const cover = ev.target.closest('.soloraid-bgm-yt');
      if (!cover) return;
      ev.preventDefault();
      open(cover);
    });
  }

  // 표에 적힌 줄바꿈(CRLF/LF)을 <br> 로 바꿀 때 쓴다
  const NEWLINE_RE = /\r\n|\r|\n/;

  // 설명은 사람이 표에 적어 넣는 값이라 그대로 innerHTML 에 넣지 않는다
  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clearSoloRaidSpine() {
    if (soloRaidPanZoom) { soloRaidPanZoom.destroy(); soloRaidPanZoom = null; }
    const wrap = document.getElementById('soloraid-spine-player');
    if (wrap && window.disposeSoloRaidModel3D) window.disposeSoloRaidModel3D(wrap);
    if (wrap) wrap.innerHTML = '';
    const toggle = document.getElementById('soloraid-parts-toggle');
    if (toggle) { toggle.innerHTML = ''; toggle.classList.add('hidden'); }
    const modelBox = document.getElementById('soloraid-model-toggle');
    if (modelBox) { modelBox.innerHTML = ''; modelBox.classList.add('hidden'); }
  }

  // "model" 열은 한 줄에 하나씩 "이름,주소" 또는 "주소"만 적는다.
  //
  // 보스에 따라 3D 모델이 여러 파일로 나뉜다 — 애니힐리오는 1페이즈/2페이즈/구체가
  // 각각 별도 glb 로 나온다(한 파일 = 한 페이즈). 이름을 안 적으면 파일명에서 뽑아 쓴다.
  // 모델 파일 판. 파일을 같은 이름으로 갈아 끼우면 브라우저가 예전 파일을 캐시에서
  // 꺼내 쓴다. 뷰어 코드는 새 파일 기준이라(연출 카메라를 파일 값 그대로 쓴다) 둘이
  // 섞이면 카메라가 엉뚱하게 돈다. 파일을 새로 올릴 때 이 값을 바꾼다.
  const GLB_VERSION = '20261004b';
  // [로컬 확인용] ?glb=new 면 Supabase 대신 _local/new/ 의 파일을 부른다(깃에 안 올라가는
  // 폴더라 올라간 사이트에서는 없다). 다시 묶어도 바로 보이게 캐시를 매번 비킨다.
  // 내 PC(localhost)에서만 받는다 - 올라간 사이트의 주소 옵션은 기본과 ?me=1 둘뿐이다(사용자 요청, 2026-10-05).
  const IS_LOCALHOST = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const LOCAL_DIR = (IS_LOCALHOST && { new: '_local/new/' }[new URLSearchParams(location.search).get('glb')]) || null;
  const LOCAL_GLB = !!LOCAL_DIR;
  // 3D 모델은 GitHub Pages(mangohke-code/MMR-Archive-models)에서 받는다. Supabase 저장소에서 받던 때
  // 무료 한도(캐시 전송량 5 GB)를 넘었다(2026-10-06 메일). DB model 칸에 예전 Supabase 주소가 남아 있어도
  // 여기서 같은 파일 이름의 새 주소로 바꾼다 — DB 를 새 주소로 고치면 이 바꾸기는 그냥 지나간다.
  const MODEL_BASE = 'https://mangohke-code.github.io/MMR-Archive-models/';
  const SUPABASE_MODEL_RE = /^https:\/\/ivregkjnayxoyjuupuru\.supabase\.co\/storage\/v1\/object\/public\/3D%20model\//i;
  const withVersion = url => {
    if (LOCAL_GLB) {
      return LOCAL_DIR + decodeURIComponent(String(url).split(/[?#]/)[0].split('/').pop())
        + '?t=' + Date.now();
    }
    url = String(url).replace(SUPABASE_MODEL_RE, MODEL_BASE);
    return url + (url.includes('?') ? '&' : '?') + 'v=' + GLB_VERSION;
  };

  function parseBossModels(raw) {
    if (!raw) return [];
    return String(raw).split(NEWLINE_RE)
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => {
        const i = line.indexOf(',');
        if (i > 0 && !/^https?:\/\//i.test(line.slice(0, i).trim())) {
          return { name: line.slice(0, i).trim(), url: line.slice(i + 1).trim() };
        }
        // 이름이 없으면 파일명에서 보스 코드를 뗀 부분을 쓴다
        const file = decodeURIComponent(line.split('/').pop() || '').replace(/\.glb$/i, '');
        return { name: file.replace(/^[a-z]{2,4}\d{3}_?/i, '') || file, url: line };
      })
      .filter(m => m.url)
      .map(m => ({ name: m.name, url: withVersion(m.url) }));
  }

  // 페이즈 번호 순으로 세운다 — DB 에 어떤 순서로 적혀 있든 1페이즈가 먼저 오게.
  // 번호가 없는 항목(구체 등)은 뒤로 보낸다.
  function sortBossModels(models) {
    const num = m => {
      const hit = String(m.name).match(/(\d+)\s*페이즈/) || String(m.url).match(/_(\d+)phase/i);
      return hit ? Number(hit[1]) : 99;
    };
    return models.slice().sort((a, b) => num(a) - num(b));
  }

  // 조작 패널의 각 그룹은 안에 버튼이 있을 때만 보인다.
  function syncCtlGroups() {
    document.querySelectorAll('#soloraid-controls .soloraid-ctl-group').forEach(g => {
      const box = g.querySelector('div:last-child');
      g.classList.toggle('is-empty', !box || box.classList.contains('hidden') || !box.children.length);
    });
  }
  window.syncSoloRaidCtlGroups = syncCtlGroups;

  function renderBossModelPicker(models, onPick) {
    const box = document.getElementById('soloraid-model-toggle');
    if (!box) return;
    if (models.length < 2) {
      box.innerHTML = '';
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = models.map((m, i) =>
      `<button type="button" class="filter-chip soloraid-model-btn${i === 0 ? ' active' : ''}" data-i="${i}">${escapeHtml(m.name)}</button>`
    ).join('');
    box.querySelectorAll('.soloraid-model-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        box.querySelectorAll('.soloraid-model-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        onPick(models[+btn.dataset.i]);
      });
    });
  }

  // 다음 페이즈 파일을 미리 받아 둔다. 페이즈 자동 전환이 로딩 없이 이어지게
  // 하려는 것이다. 브라우저 캐시에만 올려 두면 뷰어가 나중에 받을 때 즉시 끝난다.
  //
  // 전환 연출 클립을 1페이즈 파일로 옮기는 방법도 생각했지만, 그 연출은 2페이즈
  // 메쉬가 변신하는 것이라 모델이 같이 있어야 한다. 그래서 파일을 당겨 두는 쪽으로 한다.
  let prefetchTimer = null;
  function prefetchNextModel(models) {
    clearTimeout(prefetchTimer);
    const next = models && models[1];
    if (!next || !next.url) return;
    // 첫 모델을 받는 동안은 대역폭을 나눠 쓰지 않게 조금 미룬다.
    prefetchTimer = setTimeout(() => {
      const idle = window.requestIdleCallback || (fn => setTimeout(fn, 0));
      idle(() => { fetch(next.url, { cache: 'force-cache' }).catch(() => {}); });
    }, 3000);
  }

  function loadSoloRaidSpine(item) {
    clearSoloRaidSpine();
    clearTimeout(prefetchTimer);

    const wrap = document.getElementById('soloraid-spine-player');
    // [로컬 확인용] ?glb=new 인데 DB 에 아직 모델이 없는 새 보스는 보스 이미지 이름(full_ebg003.png)에서
    // 보스 코드를 뽑아 _local/new/<코드>.glb 를 부른다. 업로드·DB 입력 전에 보려는 것이다.
    // 변종은 코드 뒤 한 단어까지 붙인다(full_bbg004_golden.png -> bbg004_golden,
    // full_bbg003_ce002_1.png -> bbg003_ce002 - 단어 끝 숫자까지).
    let rawModel = item['model'];
    if (!rawModel && LOCAL_GLB) {
      const hit = String(item['보스 이미지'] || '').match(/full_([a-z]{3}\d{3}(?:_[a-z]+\d*)?)/i);
      if (hit) rawModel = hit[1].toLowerCase() + '.glb';
    }
    const models = sortBossModels(parseBossModels(rawModel));
    const modelUrl = models.length ? models[0].url : null;

    // 3D 모델이 없거나 못 불러왔을 때 보여 줄 것. 이미지가 있으면 이미지, 없으면 이름.
    function showFallback() {
      if (item['보스 이미지']) {
        wrap.innerHTML = `<img src="${item['보스 이미지']}" alt="${item['보스']}">`;
      } else {
        wrap.textContent = item['보스'] || '';
      }
    }

    if (modelUrl && window.loadSoloRaidModel3D) {
      // 내용이 없는 조작 그룹은 라벨만 남아 허전해 보인다. 자식이 비면 통째로 감춘다.
      requestAnimationFrame(syncCtlGroups);
      renderBossModelPicker(models, m => {
        // 칩 이름을 같이 넘긴다 — 같은 파일을 페이즈별 항목으로 나눠 등록한 보스가
        // 있어서(베히모스 2/3페이즈), 뷰어가 어느 페이즈로 볼지 이 이름으로 정한다.
        window.loadSoloRaidModel3D(wrap, m.url, {
          modelLabel: m.name,
          onError: err => console.error('[보스 3D] 로드 실패:', err),
        });
      });
      prefetchNextModel(models);
      window.loadSoloRaidModel3D(wrap, modelUrl, {
        modelLabel: models.length ? models[0].name : '',
        onError: () => {
          wrap.innerHTML = '';
          showFallback();
        },
      });
      return;
    }

    showFallback();
  }

  document.addEventListener('DOMContentLoaded', loadSoloRaidData);
