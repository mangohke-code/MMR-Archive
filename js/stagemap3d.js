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
  // 돌리는 각도: 맵 모델은 게임 카메라 쪽에서 보이는 면만 만들어져 있어서
  // 위아래는 거의 정수직 ~ 낮게 기울인 정도, 좌우는 게임 카메라 방향 ±POLAR/AZIMUTH 안에서만 돈다(homeView 에서 정함)
  controls.minPolarAngle = THREE.MathUtils.degToRad(2);
  controls.maxPolarAngle = THREE.MathUtils.degToRad(58);

  const labels = document.createElement('div');
  labels.className = 'smap-labels';
  host.appendChild(labels);
  labels.addEventListener('click', e => {
    const btn = e.target.closest('.smap-item');
    const m = btn && v.markers.find(x => x.el.contains(btn));
    if (!m || !m.id) return;
    if (gotSet.has(m.id)) gotSet.delete(m.id); else gotSet.add(m.id);
    m.el.innerHTML = itemHtml(gotSet.has(m.id));
    updateItemCount();
  });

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
    // 숨은 칸이면 쉰다. offsetParent 는 fixed · 전체화면 칸에서도 null 이라 쓰지 않는다
    if (!host.isConnected || !host.getClientRects().length) return;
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
  return `${MODEL_BASE}${file}${ver ? `?v=${ver}` : ''}`;   // file 은 'map/ch0.glb' 처럼 폴더까지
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
    const shader = String(ud.unityShader || '');
    if (shader.includes('AddBloom')) {
      // 빛줄기: 게임에서는 더해 그리는 재질이라 그대로 그리면 검게 나온다
      b.color.setRGB(1, 1, 1);
      b.blending = THREE.AdditiveBlending;
      b.transparent = true;
      b.depthWrite = false;
      b.opacity = 0.6;
      m.dispose();
      return b;
    }
    if (shader.includes('Stylized Water')) {
      // 물: 반투명이라 아래 바닥이 비쳐 보인다
      b.transparent = true;
      b.opacity = 0.4;
      b.depthWrite = false;
    }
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

// 시작 시점을 맞출 점: 정점을 고르게 2,000개쯤 골라 지면보다 크게 낮은 것(절벽 아래)은 뺀다
function sampleTop(root) {
  root.updateMatrixWorld(true);
  let total = 0;
  root.traverse(o => { if (o.isMesh) total += o.geometry.attributes.position.count; });
  const step = Math.max(1, Math.floor(total / 2000));
  const out = [];
  const p = new THREE.Vector3();
  root.traverse(o => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += step) {
      p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      if (p.y > -2) out.push(p.clone());
    }
  });
  return out;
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
// ===== 유실물 획득 표시 (사용자 요청, 2026-12-12) =====
// 점을 누르면 획득함 ↔ 안 함. 저장하지 않는다(페이지를 연 동안만, 새로고침하면 처음부터 — 사용자 결정).
// 유실물 번호(itemId)는 챕터 · 노말 · 하드마다 겹치지 않아서(노말 5000xxxx, 하드 5400xxxx) 번호로 구분한다.
const gotSet = new Set();
function itemHtml(got) {
  return `<button type="button" class="smap-item${got ? ' is-got' : ''}" aria-pressed="${got}" title="${got ? '획득함' : '획득 표시'}" aria-label="유실물 ${got ? '획득함' : '획득 안 함'}"></button>`;
}
// 유실물 단추에 얻은 개수 / 총 개수
function updateItemCount() {
  const btn = $('stage-map-items');
  const cnt = btn && btn.querySelector('.smap-count');
  if (!cnt) return;
  const items = viewer ? viewer.markers.filter(m => m.type === 'item') : [];
  const got = items.filter(m => gotSet.has(m.id)).length;
  cnt.textContent = viewer && viewer.root ? `${got}/${items.length}` : '';
}

function markerHtml(m) {
  if (m.type === 'item') return itemHtml(gotSet.has(m.id));
  return `<b class="smap-stage is-${esc(m.kind)}">${esc(m.label)}</b>`;
}

function buildMarkers(v, data, mode) {
  v.labels.innerHTML = '';
  v.markers = [];
  const d = (data && data.modes && data.modes[mode]) || {};
  // 표시는 스테이지 번호만: '40-22A-1' → '22A-1', 'EX40-1' → 'EX1'(EX 가 하나뿐인 챕터는 'EX')
  const exCount = (d.stages || []).filter(p => p.kind === 'ex').length;
  const shortLabel = p => {
    const l = String(p.label || '').replace(/^(EX)?\d+-/, '$1');
    return p.kind === 'ex' && exCount === 1 ? 'EX' : l;
  };
  const add = (type, p) => {
    if (!Array.isArray(p.pos)) return;
    const el = document.createElement('div');
    el.className = `smap-mark is-${type}`;
    const m = { type, kind: p.kind || 'normal', label: type === 'stage' ? shortLabel(p) : '', id: String(p.itemId ?? ''), pos: new THREE.Vector3(...p.pos), el };
    el.innerHTML = markerHtml(m);
    v.labels.appendChild(el);
    v.markers.push(m);
  };
  (d.items || []).forEach(p => add('item', p));
  (d.stages || []).forEach(p => add('stage', p));   // 스테이지를 나중에 넣어 위에 오게
  applyToggles(v);
  updateItemCount();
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

// 게임 캠페인 카메라와 같은 방향에서 맵 전체가 들어오게 둔다
const AZIMUTH_RANGE = THREE.MathUtils.degToRad(40);   // 좌우로 돌 수 있는 각도(게임 카메라 방향 기준 한쪽)

// 스테이지 · 유실물 점이 멀리 떨어진 여러 구역에 나뉜 맵(24챕터 등)은 구역마다 따로 맞춘다.
// 점끼리 ZONE_GAP 보다 가까우면 같은 구역
const ZONE_GAP = 150;
function findZones(markers) {
  const n = markers.length, group = markers.map((_, i) => i);
  const root = i => (group[i] === i ? i : (group[i] = root(group[i])));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = markers[i].pos, b = markers[j].pos;
      if (Math.hypot(a.x - b.x, a.z - b.z) < ZONE_GAP) group[root(i)] = root(j);
    }
  }
  const map = new Map();
  markers.forEach((m, i) => { const r = root(i); if (!map.has(r)) map.set(r, []); map.get(r).push(m); });
  return [...map.values()].sort((a, b) => b.length - a.length);   // 점이 많은 구역 먼저
}

function homeView(v, data, mode) {
  const cp = (((data && data.modes && data.modes[mode]) || {}).camera || {}).cameraPoint || {};
  const fwd = Array.isArray(cp.forward) ? new THREE.Vector3(...cp.forward).normalize()
    : new THREE.Vector3(0, -Math.SQRT1_2, Math.SQRT1_2);
  v.homeArgs = [data, mode];
  v.zones = findZones(v.markers || []);
  if (!(v.zone < v.zones.length)) v.zone = 0;
  syncZoneButton(v);
  const zoneMarks = v.zones.length ? v.zones[v.zone] : [];
  // 맵 모델의 정점 일부(지면 근처 윗면)가 화면 안에 들어오는 가장 가까운 거리.
  // 범위 상자 모서리로 맞추면 상자를 비스듬히 봐서 맵이 작게 잡힌다
  let pts = v.fitPoints || [];
  // 섬 둘레 물판 · 얼음판처럼 맵 바깥으로 넓게 퍼진 부분은 빼도록, 스테이지 · 유실물 점 범위의 둘레까지만 쓴다
  const mk = zoneMarks.map(m => m.pos);
  if (mk.length > 1) {
    const b = new THREE.Box3().setFromPoints(mk);
    const pad = Math.max(Math.max(b.max.x - b.min.x, b.max.z - b.min.z) * 0.35, 30);   // 점이 몇 개뿐인 챕터는 최소 30
    const near = pts.filter(p => p.x > b.min.x - pad && p.x < b.max.x + pad && p.z > b.min.z - pad && p.z < b.max.z + pad);
    if (near.length > 50) pts = near;
  }
  if (!pts.length) pts = [v.bounds.min.clone(), v.bounds.max.clone()];
  const center = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3());
  center.y = 0;
  const cam = v.camera.clone();
  cam.aspect = v.camera.aspect;
  cam.updateProjectionMatrix();
  // 화면에 비친 범위. 탑 · 가시처럼 튀어나온 정점 몇 개에 맞추지 않도록 양끝 1.5% 는 뺀다
  // 스테이지 · 유실물 점은 하나도 빼지 않고 이름표까지 들어오게 조금 더 안쪽(MARK)에 둔다
  const TRIM = 0.015, EDGE = 0.95, MARK = 0.88;
  const marks = mk;
  const extent = d => {
    cam.position.copy(center).addScaledVector(fwd, -d);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    const xs = [], ys = [];
    for (const p of pts) { const q = p.clone().project(cam); xs.push(q.x); ys.push(q.y); }
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
    const k = Math.floor(xs.length * TRIM), j = xs.length - 1 - k;
    // 점은 MARK 안쪽에 있어야 하므로 EDGE 기준으로 늘려서 맵 범위와 합친다
    const s = EDGE / MARK;
    let x0 = xs[k], x1 = xs[j], y0 = ys[k], y1 = ys[j];
    for (const p of marks) {
      const q = p.clone().project(cam);
      x0 = Math.min(x0, q.x * s); x1 = Math.max(x1, q.x * s);
      y0 = Math.min(y0, q.y * s); y1 = Math.max(y1, q.y * s);
    }
    return { x0, x1, y0, y1 };
  };
  const fitDist = () => {
    let lo = 5, hi = 600;
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2, e = extent(mid);
      if (Math.max(-e.x0, e.x1, -e.y0, e.y1) < EDGE) hi = mid; else lo = mid;
    }
    return hi;
  };
  // 거리를 맞추고 → 화면에 비친 범위가 가운데 오게 바닥을 따라 옮기기를 몇 번 되풀이
  const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
  const ahead = new THREE.Vector3(fwd.x, 0, fwd.z).normalize();
  const sinPitch = Math.max(0.2, -fwd.y);
  const half = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
  let dist = fitDist();
  for (let it = 0; it < 4; it++) {
    const e = extent(dist);
    const cx = (e.x0 + e.x1) / 2, cy = (e.y0 + e.y1) / 2;
    center.addScaledVector(right, cx * dist * half * cam.aspect);
    center.addScaledVector(ahead, cy * dist * half / sinPitch);
    dist = fitDist();
  }
  v.home = { target: center.clone(), pos: center.clone().addScaledVector(fwd, -dist) };
  v.controls.minDistance = 10;
  v.controls.maxDistance = dist * 1.15;
  // 좌우 회전 범위: OrbitControls 방위각은 +Z 축에서 잰 atan2(x, z)
  const az = Math.atan2(-fwd.x, -fwd.z);
  v.controls.minAzimuthAngle = az - AZIMUTH_RANGE;
  v.controls.maxAzimuthAngle = az + AZIMUTH_RANGE;
  resetView(v);
}

// 구역 단추: 구역이 둘 이상일 때만 보이고, 누르면 다음 구역으로 시점을 옮긴다
function syncZoneButton(v) {
  const b = $('stage-map-zone');
  if (!b) return;
  const n = (v && v.zones && v.root) ? v.zones.length : 0;
  b.hidden = n < 2;
  const t = b.querySelector('span');
  if (t) t.textContent = `구역 ${(v.zone || 0) + 1}/${n}`;
}

function nextZone(v) {
  if (!v.zones || v.zones.length < 2 || !v.homeArgs) return;
  v.zone = (v.zone + 1) % v.zones.length;
  homeView(v, ...v.homeArgs);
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
    v.fitPoints = sampleTop(v.root);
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

// 챕터를 옮기는 순간 이전 맵 · 표시를 지운다(새 맵을 받는 동안 이전 맵이 남아 보이지 않게).
// turn 을 올려서 아직 받는 중인 이전 챕터 맵도 도착하면 버리게 한다
function clearMap(v) {
  v.turn++;
  if (v.root) { v.scene.remove(v.root); disposeRoot(v.root); }
  v.root = null;
  v.field = null;
  v.home = null;
  v.zone = 0;
  v.zones = [];
  syncZoneButton(v);
  v.labels.innerHTML = '';
  v.markers = [];
  v.renderer.clear();
  v.dirty = true;
  updateItemCount();
}

function onView() {
  const section = $('stage-map');
  if (!section) return;
  if (viewer && wantChapter !== view.chapter) clearMap(viewer);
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
  const sBtn = $('stage-map-stages'), iBtn = $('stage-map-items'), rBtn = $('stage-map-reset'), fBtn = $('stage-map-full');
  if (!sBtn) return;
  const sync = () => {
    sBtn.classList.toggle('active', showStages);
    iBtn.classList.toggle('active', showItems);
    sBtn.setAttribute('aria-pressed', String(showStages));
    iBtn.setAttribute('aria-pressed', String(showItems));
    // 눈 아이콘: 보이면 fa-eye, 숨기면 fa-eye-slash
    [[sBtn, showStages], [iBtn, showItems]].forEach(([b, on]) => {
      const eye = b.querySelector('.smap-eye');
      if (eye) eye.className = `fas fa-${on ? 'eye' : 'eye-slash'} smap-eye`;
      b.title = on ? '숨기기' : '보이기';
    });
    if (viewer) applyToggles(viewer);
  };
  sBtn.addEventListener('click', () => { showStages = !showStages; sync(); });
  iBtn.addEventListener('click', () => { showItems = !showItems; sync(); });
  rBtn.addEventListener('click', () => viewer && resetView(viewer));
  const zBtn = $('stage-map-zone');
  if (zBtn) zBtn.addEventListener('click', () => viewer && nextZone(viewer));

  // 전체화면: 브라우저 전체화면을 쓰고, 안 되는 곳(아이폰 사파리 등)은 화면을 덮는 칸으로 대신한다
  const host = $('stage-map-view');
  const isFull = () => document.fullscreenElement === host || host.classList.contains('is-full');
  // 대체 방식은 칸을 body 바로 아래로 옮긴다. 조상에 transform(등장 효과)이 있으면 fixed 가 화면을 덮지 못해서
  const spot = document.createComment('stage-map-view');
  const coverOn = () => { host.replaceWith(spot); document.body.appendChild(host); host.classList.add('is-full'); syncFull(); };
  const coverOff = () => { host.classList.remove('is-full'); if (spot.parentNode) spot.replaceWith(host); syncFull(); };
  const syncFull = () => {
    const on = isFull();
    fBtn.innerHTML = `<i class="fas fa-${on ? 'compress' : 'expand'}"></i>`;
    fBtn.title = on ? '전체화면 끝내기' : '전체화면';
    fBtn.setAttribute('aria-label', fBtn.title);
    document.documentElement.classList.toggle('smap-locked', host.classList.contains('is-full'));
  };
  fBtn.addEventListener('click', () => {
    if (isFull()) {
      if (document.fullscreenElement) document.exitFullscreen();
      else coverOff();
    } else if (host.requestFullscreen && document.fullscreenEnabled) {
      host.requestFullscreen().catch(coverOn);
    } else {
      coverOn();
    }
  });
  document.addEventListener('fullscreenchange', syncFull);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && host.classList.contains('is-full')) coverOff();
  });
  // 목록으로 돌아가면 전체화면도 끝낸다
  document.addEventListener('mmr:stage-view', e => {
    if ((e.detail || {}).chapter == null && isFull()) fBtn.click();
  });
  syncFull();
  sync();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupButtons);
else setupButtons();

// localhost 확인용
if (IS_LOCALHOST) window.__smap = () => viewer;
