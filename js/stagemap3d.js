// ===== 스테이지 정보: 캠페인 3D 맵 (사용자 요청, 2026-12-12) =====
// 챕터 상세 화면에 게임 캠페인 맵을 3D로 띄우고 스테이지 · EX 스테이지 · 유실물 위치를 표시한다.
// - 맵 모델: 3D 모델 저장소(MMR-Archive-models) map/<field>.glb. 게임 레벨 공간으로 옮겨 내보낸 것이다.
//   재질은 라이트맵을 구워 둔 무조명 셰이더라 여기서도 조명 없이 기본색 × 라이트맵으로 그린다.
//   라이트맵은 두 번째 UV(uv1)를 쓰고 그림은 같은 폴더의 PNG/webp, 재질 extras(userData) 에 파일 이름과 배율이 있다.
//   라이트맵 그림은 선형 값 ÷ lightmapScale 을 담았다(sRGB 아님). glb 는 통째로 gzip 되어 있다(tools/repack_map.py).
// - 좌표: data/stagemap/index.json(챕터 → 파일) 과 data/stagemap/ch<N>.json
//   (modes.normal / modes.hard → stages · items · camera, 그리고 bbox). glb 와 같은 좌표계라 그대로 놓는다.
// - stage.js 가 챕터 · 모드를 바꿀 때 'mmr:stage-view' 이벤트로 알려 준다({ chapter, mode }).
// - 무거운 자원이라 맵 판이 화면에 들어올 때 받는다. 실패해도 스테이지 표는 그대로 둔다.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const INDEX_URL = 'data/stagemap/index.json';
const MODEL_BASE = 'https://mangohke-code.github.io/MMR-Archive-models/';
// 내 PC(localhost)에서 ?map=local 이면 _local/map/ 에서 받는다(올리기 전 확인용)
const IS_LOCALHOST = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const LOCAL_MAP = IS_LOCALHOST && new URLSearchParams(location.search).get('map') === 'local';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let indexReq = null;
function loadIndex() {
  if (!indexReq) {
    indexReq = fetch(INDEX_URL, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  }
  return indexReq;
}

const view = { chapter: null, mode: 'normal' };
let viewer = null;          // 한 번 만든 렌더러를 챕터마다 다시 쓴다
let wantChapter = null;     // 판이 화면에 들어오면 띄울 챕터
let showStages = true;
let showItems = true;

// ===== 렌더러 =====
function createViewer(host) {
  const canvas = document.createElement('canvas');
  canvas.className = 'smap-canvas';
  host.prepend(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 2000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.screenSpacePanning = false;     // 끌어 옮기기는 지면을 따라
  controls.maxPolarAngle = THREE.MathUtils.degToRad(82);   // 땅 밑으로 돌아가지 않게
  controls.minPolarAngle = THREE.MathUtils.degToRad(5);

  const labels = document.createElement('div');
  labels.className = 'smap-labels';
  host.appendChild(labels);

  const v = {
    host, canvas, renderer, scene, camera, controls, labels,
    root: null, markers: [], home: null, bounds: null, field: null, dirty: true, raf: 0, turn: 0,
  };

  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    v.dirty = true;
  };
  new ResizeObserver(resize).observe(host);
  resize();

  controls.addEventListener('change', () => { v.dirty = true; });
  // 움직일 때만 그린다(가만히 있는 맵을 매 프레임 그리지 않게)
  const tick = () => {
    v.raf = requestAnimationFrame(tick);
    if (!host.isConnected || host.offsetParent === null) return;
    controls.update();
    if (!v.dirty) return;
    v.dirty = false;
    clampTarget(v);
    renderer.render(scene, camera);
    placeLabels(v);
  };
  tick();
  return v;
}

// 바라보는 점이 맵 밖으로 나가지 않게
function clampTarget(v) {
  if (!v.bounds) return;
  const t = v.controls.target;
  const c = t.clone().clamp(v.bounds.min, v.bounds.max);
  if (!c.equals(t)) {
    const d = c.sub(t);
    t.add(d);
    v.camera.position.add(d);
  }
}

// ===== 맵 모델 =====
const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const texLoader = new THREE.TextureLoader();

function modelUrl(file, ver) {
  if (LOCAL_MAP) return `_local/${file}?t=${Date.now()}`;
  return `${MODEL_BASE}map/${file}${ver ? `?v=${ver}` : ''}`;
}

// 저장소의 glb 는 통째로 gzip 되어 있다(GitHub Pages 가 glb 를 압축해 보내지 않아서)
async function loadGlb(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  let buf = await res.arrayBuffer();
  const head = new Uint8Array(buf, 0, 2);
  if (head[0] === 0x1f && head[1] === 0x8b) {
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    buf = await new Response(stream).arrayBuffer();
  }
  return gltfLoader.parseAsync(buf, '');
}

// glTF 재질을 무조명 재질로 바꾸고 라이트맵을 붙인다
function toUnlit(mesh, lightmaps, base, ver) {
  const conv = m => {
    const ud = m.userData || {};
    const b = new THREE.MeshBasicMaterial({
      name: m.name,
      map: m.map || null,
      color: m.color ? m.color.clone() : new THREE.Color(1, 1, 1),
      transparent: m.transparent,
      opacity: m.opacity,
      alphaTest: m.alphaTest,
      side: m.side,
      depthWrite: m.depthWrite,
    });
    if (ud.lightmap) {
      const key = ud.lightmap;
      if (!lightmaps.has(key)) {
        const tex = texLoader.load(modelUrl(`${base}${key}`, ver), () => { if (viewer) viewer.dirty = true; });
        tex.channel = 1;
        tex.flipY = false;   // glTF 쪽 UV 와 같은 방향
        tex.colorSpace = THREE.NoColorSpace;   // 선형 값을 담은 그림
        lightmaps.set(key, tex);
      }
      b.lightMap = lightmaps.get(key);
      // MeshBasicMaterial 은 라이트맵에 1/π 를 곱해서(three r160 meshbasic.glsl) π 를 되곱한다
      b.lightMapIntensity = (Number(ud.lightmapScale) || 1) * Math.PI;
    }
    m.dispose();
    return b;
  };
  mesh.material = Array.isArray(mesh.material) ? mesh.material.map(conv) : conv(mesh.material);
}

function disposeRoot(root) {
  root.traverse(o => {
    if (!o.isMesh) return;
    o.geometry.dispose();
    (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => {
      ['map', 'lightMap'].forEach(k => m[k] && m[k].dispose());
      m.dispose();
    });
  });
}

// ===== 표시 =====
function markerHtml(m) {
  if (m.type === 'item') return '<i class="smap-item" title="유실물"></i>';
  return `<b class="smap-stage is-${esc(m.kind)}">${esc(m.label)}</b>`;
}

function buildMarkers(v, data, mode) {
  v.labels.innerHTML = '';
  v.markers = [];
  const d = (data && data.modes && data.modes[mode]) || {};
  const add = (type, p) => {
    if (!Array.isArray(p.pos)) return;
    const el = document.createElement('div');
    el.className = `smap-mark is-${type}`;
    const m = { type, kind: p.kind || 'normal', label: p.label || '', pos: new THREE.Vector3(...p.pos), el };
    el.innerHTML = markerHtml(m);
    v.labels.appendChild(el);
    v.markers.push(m);
  };
  (d.items || []).forEach(p => add('item', p));
  (d.stages || []).forEach(p => add('stage', p));   // 스테이지를 나중에 넣어 위에 오게
  applyToggles(v);
  v.dirty = true;
}

const _p = new THREE.Vector3();
function placeLabels(v) {
  const w = v.host.clientWidth, h = v.host.clientHeight;
  for (const m of v.markers) {
    if (m.el.hidden) continue;
    _p.copy(m.pos).project(v.camera);
    const off = _p.z > 1 || _p.x < -1.1 || _p.x > 1.1 || _p.y < -1.1 || _p.y > 1.1;
    m.el.style.visibility = off ? 'hidden' : '';
    if (!off) m.el.style.transform = `translate(${((_p.x + 1) / 2 * w).toFixed(1)}px, ${((1 - _p.y) / 2 * h).toFixed(1)}px)`;
  }
}

function applyToggles(v) {
  for (const m of v.markers) m.el.hidden = m.type === 'item' ? !showItems : !showStages;
  v.dirty = true;
}

// 게임 캠페인 카메라와 같은 방향에서 스테이지 · 유실물이 모두 들어오게 둔다
function homeView(v, data, mode) {
  const cp = (((data && data.modes && data.modes[mode]) || {}).camera || {}).cameraPoint || {};
  const fwd = Array.isArray(cp.forward) ? new THREE.Vector3(...cp.forward).normalize()
    : new THREE.Vector3(0, -Math.SQRT1_2, Math.SQRT1_2);
  const pts = v.markers.map(m => m.pos);
  if (!pts.length) pts.push(v.bounds.min, v.bounds.max);
  const center = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3());
  // 모든 점이 화면 안쪽 80% 에 들어오는 가장 가까운 거리를 찾는다
  const cam = v.camera.clone();
  const fits = d => {
    cam.position.copy(center).addScaledVector(fwd, -d);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    return pts.every(p => { const q = p.clone().project(cam); return Math.abs(q.x) < 0.8 && Math.abs(q.y) < 0.8; });
  };
  let lo = 10, hi = 400;
  for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
  const dist = hi;
  v.home = { target: center.clone(), pos: center.clone().addScaledVector(fwd, -dist) };
  v.controls.minDistance = 12;
  v.controls.maxDistance = dist * 2;
  resetView(v);
}

function resetView(v) {
  if (!v.home) return;
  v.controls.target.copy(v.home.target);
  v.camera.position.copy(v.home.pos);
  v.controls.update();
  v.dirty = true;
}

// ===== 챕터 띄우기 =====
const cache = new Map();   // 챕터 → 받은 좌표 JSON

async function showChapter(ch) {
  const section = $('stage-map');
  const status = $('stage-map-status');
  const idx = await loadIndex();
  const ent = idx && idx.chapters && idx.chapters[String(ch)];
  if (!ent) { section.hidden = true; return; }
  section.hidden = false;
  if (!viewer) viewer = createViewer($('stage-map-view'));
  const v = viewer;
  if (v.field === ent.model && v.root) { buildMarkers(v, cache.get(ch), view.mode); return; }

  const turn = ++v.turn;
  status.textContent = '맵 불러오는 중…';
  status.hidden = false;
  try {
    let data = cache.get(ch);
    if (!data) {
      const r = await fetch(`data/stagemap/${ent.points}?v=${ent.v || 1}`);
      if (!r.ok) throw new Error(`좌표 ${r.status}`);
      data = await r.json();
      cache.set(ch, data);
    }
    const gltf = await loadGlb(modelUrl(ent.model, ent.v));
    if (turn !== v.turn) { disposeRoot(gltf.scene); return; }   // 그새 다른 챕터로 넘어갔다
    if (v.root) { v.scene.remove(v.root); disposeRoot(v.root); }
    const lightmaps = new Map();
    const dir = ent.model.includes('/') ? ent.model.replace(/[^/]+$/, '') : '';
    gltf.scene.traverse(o => { if (o.isMesh) toUnlit(o, lightmaps, dir, ent.v); });
    v.root = gltf.scene;
    v.field = ent.model;
    v.scene.add(v.root);
    v.bounds = data.bbox && data.bbox.min
      ? new THREE.Box3(new THREE.Vector3(...data.bbox.min), new THREE.Vector3(...data.bbox.max))
      : new THREE.Box3().setFromObject(v.root);
    buildMarkers(v, data, view.mode);
    homeView(v, data, view.mode);
    status.hidden = true;
  } catch (e) {
    console.warn('[스테이지 맵] 불러오기 실패:', e);
    if (turn === v.turn) status.textContent = '맵을 불러오지 못했습니다';
  }
}

function onView() {
  const section = $('stage-map');
  if (!section) return;
  if (view.chapter === null || view.chapter === undefined) { section.hidden = true; wantChapter = null; return; }
  // 이미 띄운 챕터면 모드만 바꾼다
  if (viewer && viewer.root && wantChapter === view.chapter) {
    buildMarkers(viewer, cache.get(view.chapter), view.mode);
    return;
  }
  wantChapter = view.chapter;
  loadIndex().then(idx => {
    const has = !!(idx && idx.chapters && idx.chapters[String(view.chapter)]);
    section.hidden = !has;
    if (has) io.observe(section);
  });
}

// 판이 화면에 들어올 때 받는다
const io = new IntersectionObserver(entries => {
  if (!entries.some(e => e.isIntersecting)) return;
  io.disconnect();
  if (wantChapter !== null) showChapter(wantChapter);
}, { rootMargin: '200px' });

document.addEventListener('mmr:stage-view', e => {
  const d = e.detail || {};
  view.chapter = d.chapter ?? null;
  view.mode = d.mode === 'hard' ? 'hard' : 'normal';
  onView();
});

function setupButtons() {
  const sBtn = $('stage-map-stages'), iBtn = $('stage-map-items'), rBtn = $('stage-map-reset');
  if (!sBtn) return;
  const sync = () => {
    sBtn.classList.toggle('active', showStages);
    iBtn.classList.toggle('active', showItems);
    sBtn.setAttribute('aria-pressed', String(showStages));
    iBtn.setAttribute('aria-pressed', String(showItems));
    if (viewer) applyToggles(viewer);
  };
  sBtn.addEventListener('click', () => { showStages = !showStages; sync(); });
  iBtn.addEventListener('click', () => { showItems = !showItems; sync(); });
  rBtn.addEventListener('click', () => viewer && resetView(viewer));
  sync();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupButtons);
else setupButtons();

// localhost 확인용
if (IS_LOCALHOST) window.__smap = () => viewer;
