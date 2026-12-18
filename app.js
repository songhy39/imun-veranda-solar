/* =====================================================================
 * app.js — Step 8 CesiumJS 웹 시뮬레이터 (누리아파트 베란다 태양광)
 *
 * - 지형(terrain)은 켜지 않는다: 세대 점 height_m이 "동 바닥 기준"이라
 *   타원체 위(0m)에서 건물 기둥과 점을 같은 기준으로 그린다 (가이드 3-3).
 * - 데이터는 상대 경로 data/... 로만 읽고, 값은 고치지 않는다 (가이드 1-4).
 * - 경제성 계산은 calculator.js 의 SolarCalculator.calculate() 를 쓴다.
 * ===================================================================== */

// Cesium ion 토큰 — 직접 넣으세요 (가이드 3-1). 비워 두면 OpenStreetMap 지도로 표시됩니다.
const CESIUM_ION_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6IlZUMjZxRUlZSlJuNTRqNHEiLCJqdGkiOiI0Yzk3Yjk1NS01MzY1LTQ3N2QtYmExMy04N2ZhZmZmMzNiMjQiLCJpZCI6NTQyOTIyLCJzdWIiOiJzb25naGF5dW4iLCJpc3MiOiJodHRwczovL2FwaS5jZXNpdW0uY29tIiwiYXVkIjoic29sYXIgcHJvamVjdCIsImlhdCI6MTc5NjM5ODY2NH0.NOfOjTUgmZwueGHPWkVYzMhPVS0mvUVSTa78TjlkR8A';

const DATA_PATHS = {
  units: 'data/imun_solar.geojson',
  buildings: 'data/buildings_4326.geojson',
  surroundings: 'data/surroundings_4326.geojson',
};

// 일사량 색: 파랑(0) → 노랑(0.5) → 빨강(1). style.css 의 --irr-low/mid/high 와 같은 값.
const COLOR_STOPS = ['#2c6fbb', '#f5d23c', '#d7301f'];

// =====================================================================
// 화면 모양 설정 — 숫자만 바꿔서 조절하세요. (값·계산·데이터에는 영향 없음)
// =====================================================================
const VISUAL = {
  // ---- 선명도·화질 ----
  useBrowserRecommendedResolution: false, // false = 화면 실제 픽셀 밀도로 그림(고해상도 화면에서 선명). 느리면 true
  resolutionScale: 1.0,       // 1.0 기본. 더 선명하게 1.25~1.5 (GPU 부담↑), 느린 노트북은 0.75
  maxPixelRatio: 2,           // 4K 화면 등에서 너무 무거워지지 않게 실제 배율 상한 (devicePixelRatio × resolutionScale)
  maximumScreenSpaceError: 1, // 지도 타일 상세도. 기본 2, 작을수록 선명(타일을 더 많이 받음)
  fxaa: true,                 // 가장자리 계단 현상 완화 (후처리)
  msaaSamples: 4,             // 다중 샘플 안티에일리어싱. 1 = 끔, 4 권장, 8은 무거움 (WebGL2 필요)
  tileCacheSize: 300,         // 받아 둔 지도 타일을 더 오래 보관 → 시점 이동 때 흐린 타일이 덜 보임 (기본 100)
  preloadSiblings: true,      // 옆 타일을 미리 받아 둠 → 회전·이동할 때 흐림 감소

  // ---- 배경 지도 색 (1.0 = 원본) ----
  satellite: { brightness: 0.7, saturation: 0.75, contrast: 1.05, gamma: 1.0 }, // 위성사진: 어둡고 덜 진하게 → 점 색이 돋보임
  osm:       { brightness: 1.0, saturation: 1.0,  contrast: 1.0,  gamma: 1.0 }, // 토큰 없을 때 쓰는 OpenStreetMap

  // ---- 세대 점 ----
  point: {
    pixelSize: 6,             // 기본 크기(px)
    outlineWidth: 0.75,       // 검은 테두리 두께(px)
    outlineColor: '#000000',
    outlineAlpha: 0.85,
  },
  selectedPoint: {
    pixelSize: 12,
    outlineWidth: 2,
    outlineColor: '#ffffff',
    outlineAlpha: 1.0,
  },
  // 거리별 크기 배율: near m 안에서는 nearScale배, far m 밖에서는 farScale배, 사이는 부드럽게
  // (6px 기준: 150m 이내 ≈ 10px, 단지 전체 조감도 ≈ 7px, 1.5km 밖 ≈ 4px)
  pointScaleByDistance: { near: 150, nearScale: 1.7, far: 1500, farScale: 0.7 },

  // ---- 대상 16개 동 건물 ----
  building: {
    color: '#c3ceda',         // 연한 회청색
    alpha: 0.5,
    outlineColor: '#8794a3',  // 연한 회청색 외곽선
    outlineAlpha: 0.45,
    outlineWidth: 1,          // WebGL 대부분에서 1px만 지원
  },
  // ---- 주변 건물 (클릭 대상 아님) ----
  surrounding: { color: '#9aa3ad', alpha: 0.2, outlineColor: '#9aa3ad', outlineAlpha: 0.35 },
};

const MONTH_LABELS = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];

// ---------------------------------------------------------------------
// 상태
// ---------------------------------------------------------------------
const state = {
  mount: '90',              // '90' | '65'
  panelW: 1.74,             // 패널 가로(m)
  panelH: 1.03,             // 패널 세로(m)
  efficiencyPct: 19.8,        // 모듈효율(%)
  ratedW: 355,              // 효율 계산 도우미용 정격출력(W)
  monthlyUsageKwh: 158,
  isHighVoltage: true,
  totalCostKRW: null,       // null = 자동(정격용량 × 2,265원/W), 숫자 = 사용자가 입력한 견적
  subsidyMode: 'rate',      // 'rate' | 'amount'
  subsidyRatePct: 85,
  subsidyKRW: 0,
  selectedId: null,
};

const unitProps = new Map();     // unit_id → properties (geojson 그대로)
const unitPoints = new Map();    // unit_id → PointPrimitive
const bldgEntities = new Map();  // bldg_id(문자열) → [Entity]
const irrRange = {};             // { '90': {min,max}, '65': {min,max} }

let viewer = null;
let points = null;
let homeSphere = null;
let genChart = null;

const $ = (id) => document.getElementById(id);
const fmtInt = (n) => Math.round(n).toLocaleString('ko-KR');
const fmt2 = (n) => Number(n).toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt1 = (n) => Number(n).toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// ---------------------------------------------------------------------
// 오류 표시 (지도 위 빨간 상자)
// ---------------------------------------------------------------------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showError(title, path, detail) {
  const box = $('errorBox');
  const isFile = location.protocol === 'file:';
  let html = `<h3>${escapeHtml(title)}</h3>`;
  if (path) html += `<p>파일: <code>${escapeHtml(path)}</code></p>`;
  if (detail) html += `<p>원인: ${escapeHtml(detail)}</p>`;
  if (isFile) {
    html += '<p><b>index.html을 더블클릭(file://)으로 열면 브라우저 보안 때문에 데이터 파일을 읽지 못합니다. 로컬 서버로 여세요.</b></p>' +
            '<p><code>cd web</code> → <code>python -m http.server 8000</code> → <code>http://localhost:8000</code></p>';
  } else if (path) {
    html += '<p><code>data/</code> 폴더와 파일 이름(대소문자 포함)이 맞는지 확인하세요.</p>';
  }
  box.innerHTML = box.hidden ? html : box.innerHTML + '<hr>' + html;
  box.hidden = false;
  $('loading').hidden = true;
}

async function fetchJson(path) {
  let res;
  try {
    res = await fetch(path);
  } catch (e) {
    throw Object.assign(new Error(`불러오기 실패 (${e.message})`), { path });
  }
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} ${res.statusText}`), { path });
  try {
    return await res.json();
  } catch (e) {
    throw Object.assign(new Error(`JSON 형식 오류 (${e.message})`), { path });
  }
}

// ---------------------------------------------------------------------
// 1. Cesium 뷰어 + 배경 지도 (위성사진 → 실패 시 OpenStreetMap)
// ---------------------------------------------------------------------
function createOsmLayer() {
  const provider = new Cesium.OpenStreetMapImageryProvider({
    url: 'https://tile.openstreetmap.org/',
    credit: new Cesium.Credit(
      '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>',
      true),
  });
  return applyImageryLook(new Cesium.ImageryLayer(provider), VISUAL.osm);
}

// 배경 지도 밝기·채도 등 (VISUAL.satellite / VISUAL.osm)
function applyImageryLook(layer, look) {
  layer.brightness = look.brightness;
  layer.saturation = look.saturation;
  layer.contrast = look.contrast;
  layer.gamma = look.gamma;
  return layer;
}

const cssColor = (hex, alpha) => Cesium.Color.fromCssColorString(hex).withAlpha(alpha);

// 선명도·화질 (VISUAL 상단 설정)
function applyQuality() {
  const scene = viewer.scene;
  viewer.useBrowserRecommendedResolution = VISUAL.useBrowserRecommendedResolution;
  // 실제 배율 = devicePixelRatio × resolutionScale (useBrowserRecommendedResolution=false 일 때). 상한을 둔다.
  const dpr = VISUAL.useBrowserRecommendedResolution ? 1 : (window.devicePixelRatio || 1);
  viewer.resolutionScale = Math.min(VISUAL.resolutionScale, VISUAL.maxPixelRatio / dpr);

  scene.globe.maximumScreenSpaceError = VISUAL.maximumScreenSpaceError;
  scene.globe.tileCacheSize = VISUAL.tileCacheSize;
  scene.globe.preloadSiblings = VISUAL.preloadSiblings;
  scene.postProcessStages.fxaa.enabled = VISUAL.fxaa;
  if (scene.msaaSupported) scene.msaaSamples = VISUAL.msaaSamples;
  scene.requestRender();
}

function useOsm(reason) {
  const layers = viewer.imageryLayers;
  // 기존 배경(실패한 위성사진)을 빼고 OSM을 맨 아래에 깐다
  while (layers.length > 0) layers.remove(layers.get(0), true);
  layers.add(createOsmLayer(), 0);
  const note = $('basemapNote');
  note.textContent = `배경 지도: © OpenStreetMap contributors — ${reason}`;
  note.hidden = false;
  viewer.scene.requestRender();
}

function createViewer() {
  const hasToken = typeof CESIUM_ION_TOKEN === 'string' &&
    CESIUM_ION_TOKEN.trim() !== '' && CESIUM_ION_TOKEN !== 'YOUR_TOKEN_HERE';

  let baseLayer;
  if (hasToken) {
    Cesium.Ion.defaultAccessToken = CESIUM_ION_TOKEN;
    baseLayer = applyImageryLook(Cesium.ImageryLayer.fromWorldImagery(), VISUAL.satellite);
  } else {
    baseLayer = createOsmLayer();
  }

  viewer = new Cesium.Viewer('cesiumContainer', {
    baseLayer,
    // terrain 옵션 없음 → 타원체 위에 그림 (가이드 3-3)
    geocoder: false,
    baseLayerPicker: false,
    timeline: false,
    animation: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    infoBox: false,
    selectionIndicator: false,
    fullscreenButton: true,
    homeButton: true,
    requestRenderMode: true,          // 바뀔 때만 다시 그림 (노트북 발표용)
    maximumRenderTimeChange: Infinity,
    useBrowserRecommendedResolution: VISUAL.useBrowserRecommendedResolution,
    msaaSamples: VISUAL.msaaSamples,
  });
  applyQuality();
  // 창 크기·확대 배율이 바뀌면(외부 모니터로 옮길 때 등) 배율 상한을 다시 계산
  window.addEventListener('resize', applyQuality);

  if (!hasToken) {
    $('basemapNote').textContent = '배경 지도: © OpenStreetMap contributors (Cesium ion 토큰 미설정)';
    $('basemapNote').hidden = false;
  } else {
    // 토큰 오류·Allowed URLs 불일치 등으로 위성사진을 못 만들면 OSM으로 전환
    baseLayer.errorEvent.addEventListener((err) => {
      console.warn('위성사진(Cesium World Imagery) 로드 실패 → OpenStreetMap으로 전환', err);
      useOsm('위성사진을 불러오지 못해 OpenStreetMap으로 표시 중 (토큰·Allowed URLs 확인)');
    });
    // 만들어졌더라도 타일 요청이 계속 실패하면(401 등) 전환
    baseLayer.readyEvent.addEventListener((provider) => {
      let tileErrors = 0;
      provider.errorEvent.addEventListener(() => {
        tileErrors += 1;
        if (tileErrors === 5) useOsm('위성사진 타일을 불러오지 못해 OpenStreetMap으로 표시 중');
      });
    });
  }

  viewer.scene.globe.enableLighting = false;
  viewer.scene.skyAtmosphere.show = true;

  // 홈 버튼 → 단지 전체 조감도
  viewer.homeButton.viewModel.command.beforeExecute.addEventListener((e) => {
    e.cancel = true;
    flyHome(1.2);
  });
}

// ---------------------------------------------------------------------
// 2. 카메라
// ---------------------------------------------------------------------
// 남쪽에서 북쪽을 비스듬히 내려다보는 조감도 (heading 0 = 북쪽을 바라봄)
function flyToSphere(sphere, pitchDeg, rangeFactor, minRange, duration) {
  const range = Math.max(sphere.radius * rangeFactor, minRange);
  viewer.camera.flyToBoundingSphere(sphere, {
    offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(pitchDeg), range),
    duration,
  });
}

function flyHome(duration) {
  if (!homeSphere) return;
  // 세로로 긴 화면(휴대폰)에서는 가로 시야가 좁아 단지 양끝이 잘리므로 더 멀리서 본다
  const canvas = viewer.scene.canvas;
  const aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1);
  flyToSphere(homeSphere, -35, 2.0 * Math.max(1, 1.3 / aspect), 300, duration);
}

// 세대 점들의 경위도 범위(bounding box) 중심과 크기로 단지 전체 구를 만든다 (좌표 하드코딩 없음)
function computeHomeSphere(features) {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity, maxH = 0;
  for (const f of features) {
    const [lon, lat] = f.geometry.coordinates;
    minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
    maxH = Math.max(maxH, f.properties.height_m);
  }
  const center = Cesium.Cartesian3.fromDegrees((minLon + maxLon) / 2, (minLat + maxLat) / 2, maxH / 2);
  const corners = [
    Cesium.Cartesian3.fromDegrees(minLon, minLat, 0),
    Cesium.Cartesian3.fromDegrees(maxLon, maxLat, maxH),
    Cesium.Cartesian3.fromDegrees(minLon, maxLat, 0),
    Cesium.Cartesian3.fromDegrees(maxLon, minLat, maxH),
  ];
  const radius = Math.max(...corners.map((c) => Cesium.Cartesian3.distance(center, c)));
  return new Cesium.BoundingSphere(center, radius);
}

function flyToBuilding(bldgId) {
  const ents = bldgEntities.get(bldgId);
  if (!ents || ents.length === 0) return;
  const now = viewer.clock.currentTime;
  const positions = [];
  let height = 0;
  for (const ent of ents) {
    const h = ent.polygon.extrudedHeight ? ent.polygon.extrudedHeight.getValue(now) : 0;
    height = Math.max(height, h);
    const hier = ent.polygon.hierarchy.getValue(now);
    for (const p of hier.positions) {
      const c = Cesium.Cartographic.fromCartesian(p);
      positions.push(Cesium.Cartesian3.fromRadians(c.longitude, c.latitude, 0));
      positions.push(Cesium.Cartesian3.fromRadians(c.longitude, c.latitude, h));
    }
  }
  const sphere = Cesium.BoundingSphere.fromPoints(positions);
  // 앞동(남쪽 동)에 가린 저층도 보이도록 −45°로 내려다봄
  flyToSphere(sphere, -45, 2.2, 140, 1.5);
}

// ---------------------------------------------------------------------
// 3. 건물 기둥
// ---------------------------------------------------------------------
async function loadBuildings() {
  let ds;
  try {
    ds = await Cesium.GeoJsonDataSource.load(DATA_PATHS.buildings, { clampToGround: false });
  } catch (e) {
    throw Object.assign(new Error(e && e.message ? e.message : String(e)), { path: DATA_PATHS.buildings });
  }
  const B = VISUAL.building;
  const fill = cssColor(B.color, B.alpha);
  const edge = cssColor(B.outlineColor, B.outlineAlpha);
  const now = viewer.clock.currentTime;
  for (const ent of ds.entities.values) {
    if (!ent.polygon) continue;
    const bldgId = String(ent.properties.bldg_id.getValue(now));   // 문자열 그대로 비교
    const h = Number(ent.properties.height_m.getValue(now));
    ent.polygon.height = 0;
    ent.polygon.extrudedHeight = h;
    ent.polygon.material = fill;
    ent.polygon.outline = true;
    ent.polygon.outlineColor = edge;
    ent.polygon.outlineWidth = B.outlineWidth;
    if (!bldgEntities.has(bldgId)) bldgEntities.set(bldgId, []);
    bldgEntities.get(bldgId).push(ent);
  }
  await viewer.dataSources.add(ds);
  return ds;
}

// (선택) 주변 건물 — 회색 반투명, 클릭 대상 아님
async function loadSurroundings() {
  try {
    const ds = await Cesium.GeoJsonDataSource.load(DATA_PATHS.surroundings, { clampToGround: false });
    const S = VISUAL.surrounding;
    const fill = cssColor(S.color, S.alpha);
    const edge = cssColor(S.outlineColor, S.outlineAlpha);
    const now = viewer.clock.currentTime;
    for (const ent of ds.entities.values) {
      if (!ent.polygon) continue;
      ent.polygon.height = 0;
      ent.polygon.extrudedHeight = Number(ent.properties.height_m.getValue(now));
      ent.polygon.material = fill;
      ent.polygon.outline = true;
      ent.polygon.outlineColor = edge;
    }
    await viewer.dataSources.add(ds);
    viewer.scene.requestRender();
  } catch (e) {
    console.warn(`주변 건물(선택 표시)을 불러오지 못했습니다: ${DATA_PATHS.surroundings}`, e);
  }
}

function fillBuildingSelect() {
  const sel = $('bldgSelect');
  const ids = [...bldgEntities.keys()].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  for (const id of ids) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = `${id}동`;
    sel.appendChild(opt);
  }
  sel.addEventListener('change', () => flyToBuilding(sel.value));
}

// ---------------------------------------------------------------------
// 4. 세대 점
// ---------------------------------------------------------------------
const stopColors = COLOR_STOPS.map((c) => Cesium.Color.fromCssColorString(c));

function irrColor(value, mount, result) {
  const { min, max } = irrRange[mount];
  const t = max > min ? Math.min(Math.max((value - min) / (max - min), 0), 1) : 0.5;
  return t <= 0.5
    ? Cesium.Color.lerp(stopColors[0], stopColors[1], t / 0.5, result)
    : Cesium.Color.lerp(stopColors[1], stopColors[2], (t - 0.5) / 0.5, result);
}

function irrOf(props, mount) {
  return mount === '65' ? props.irr_65 : props.irr_90;
}

function monthlyOf(props, mount) {
  return mount === '65' ? props.monthly_65 : props.monthly_90;
}

function loadUnits(geojson) {
  const features = geojson.features || [];
  for (const mount of ['90', '65']) {
    let min = Infinity, max = -Infinity;
    for (const f of features) {
      const v = irrOf(f.properties, mount);
      if (v < min) min = v;
      if (v > max) max = v;
    }
    irrRange[mount] = { min, max };
  }

  points = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection());
  const P = VISUAL.point;
  const sd = VISUAL.pointScaleByDistance;
  const scaleByDistance = new Cesium.NearFarScalar(sd.near, sd.nearScale, sd.far, sd.farScale);
  for (const f of features) {
    const p = f.properties;
    const [lon, lat] = f.geometry.coordinates;
    unitProps.set(p.unit_id, p);
    const pt = points.add({
      id: p.unit_id,
      position: Cesium.Cartesian3.fromDegrees(lon, lat, p.height_m),
      pixelSize: P.pixelSize,
      outlineColor: cssColor(P.outlineColor, P.outlineAlpha),
      outlineWidth: P.outlineWidth,
      scaleByDistance,
      color: irrColor(irrOf(p, state.mount), state.mount, new Cesium.Color()),
    });
    unitPoints.set(p.unit_id, pt);
  }
  homeSphere = computeHomeSphere(features);
}

// 설치 방식을 바꿀 때: 점을 다시 만들지 않고 color만 바꾼다
function recolorPoints() {
  for (const [id, pt] of unitPoints) {
    pt.color = irrColor(irrOf(unitProps.get(id), state.mount), state.mount, pt.color);
  }
  updateLegend();
  viewer.scene.requestRender();
}

function updateLegend() {
  const { min, max } = irrRange[state.mount];
  $('legendMin').textContent = fmtInt(min);
  $('legendMid').textContent = fmtInt((min + max) / 2);
  $('legendMax').textContent = fmtInt(max);
  $('legendMount').textContent = state.mount === '65' ? '난간 거치형 65° (참고)' : '벽부형 90°';
}

function styleSelected(pt, selected) {
  const s = selected ? VISUAL.selectedPoint : VISUAL.point;
  pt.pixelSize = s.pixelSize;
  pt.outlineWidth = s.outlineWidth;
  pt.outlineColor = cssColor(s.outlineColor, s.outlineAlpha);
}

function selectUnit(unitId) {
  if (!unitProps.has(unitId)) return;
  if (state.selectedId && unitPoints.has(state.selectedId)) {
    styleSelected(unitPoints.get(state.selectedId), false);
  }
  state.selectedId = unitId;
  styleSelected(unitPoints.get(unitId), true);
  viewer.scene.requestRender();

  const props = unitProps.get(unitId);
  $('bldgSelect').value = String(props.bldg_id);   // 드롭다운 표시만 맞춤 (카메라는 그대로)
  $('emptyState').hidden = true;
  $('results').hidden = false;
  renderUnitInfo(props);
  renderResults();
}

function setupPicking() {
  const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
  const pickUnitId = (pos) => {
    const picked = viewer.scene.pick(pos);
    if (Cesium.defined(picked) && picked.primitive instanceof Cesium.PointPrimitive &&
        typeof picked.id === 'string' && unitProps.has(picked.id)) {
      return picked.id;
    }
    return null;
  };
  handler.setInputAction((e) => {
    const id = pickUnitId(e.position);
    if (id) selectUnit(id);
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  handler.setInputAction((e) => {
    viewer.canvas.style.cursor = pickUnitId(e.endPosition) ? 'pointer' : '';
  }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
}

// ---------------------------------------------------------------------
// 5. 패널: 세대 정보
// ---------------------------------------------------------------------
function renderUnitInfo(p) {
  $('unitTitle').textContent = `${p.unit_id} 세대`;
  $('uBldg').textContent = `${p.bldg_id}동`;
  $('uFloor').textContent = `${p.floor}층`;
  $('uLine').textContent = `${p.unit_line}라인 (왼쪽부터)`;
  $('uAzimuth').textContent = `${Number(p.azimuth).toFixed(1)}° (정남 180°)`;
  $('uSunHrs').textContent = `${fmtInt(p.sunlit_hrs)} 시간/년`;
  $('uSunWinter').textContent = `${p.sunlit_hrs_winter} 시간`;
  $('uSvf').textContent = `${Number(p.svf).toFixed(2)} (하늘 ${Math.round(p.svf * 100)}%)`;
  renderIrr(p);
}

function renderIrr(p) {
  $('uIrrMount').textContent = state.mount === '65' ? '(난간 거치형 65°, 참고용 추정치)' : '(벽부형 90°)';
  $('uIrr').textContent = `${fmt1(irrOf(p, state.mount))} kWh/m²/년`;
}

// ---------------------------------------------------------------------
// 6. 패널: 경제성 결과
// ---------------------------------------------------------------------
function niceCeil(x) {
  return Math.ceil(x / 200) * 200;
}

function renderResults() {
  if (!state.selectedId) return;
  const props = unitProps.get(state.selectedId);
  renderIrr(props);

  const r = SolarCalculator.calculate({
    monthlyIrradiance: monthlyOf(props, state.mount),
    panelAreaM2: panelArea(),
    efficiency: state.efficiencyPct / 100,
    monthlyUsageKwh: state.monthlyUsageKwh,
    isHighVoltage: state.isHighVoltage,
    totalCostKRW: state.totalCostKRW,
    subsidyMode: state.subsidyMode,
    subsidyRate: state.subsidyRatePct / 100,
    subsidyKRW: state.subsidyKRW,
  });

  // KPI
  $('kGen').textContent = fmt1(r.annualGenKwh);
  $('kSave').textContent = fmtInt(r.monthlySavingsAvg);
  $('kCost').textContent = fmtInt(r.netCostKRW);
  const pb = $('kPayback');
  pb.textContent = r.paybackText;
  pb.classList.toggle('is-bad', r.paybackMonths === null);

  // 손익분기 막대: 우리 집 연간 일사량과 손익분기 일사량을 같은 축에
  const ours = r.annualIrradiance;
  const be = r.breakEvenIrradiance;
  const axisMax = niceCeil(Math.max(ours, be === null ? 0 : be, 1200) * 1.1);
  const fill = $('beFill');
  fill.style.width = `${(ours / axisMax) * 100}%`;
  fill.className = `be-fill ${r.isViable ? 'good' : 'bad'}`;
  const marker = $('beMarker');
  if (be === null) {
    marker.classList.add('is-none');
  } else {
    marker.classList.remove('is-none');
    marker.style.left = `${(be / axisMax) * 100}%`;
    $('beMarkerLabel').textContent = `손익분기 ${fmt1(be)}`;
  }
  $('beOurs').textContent = fmt1(ours);
  $('beValue').textContent = be === null ? '없음 (일사량 5,000에서도 회수 불가)' : fmt1(be);
  const verdict = $('beVerdict');
  verdict.textContent = r.isViable ? '15년 안에 회수 가능' : '15년 안에 회수 어려움';
  verdict.className = `verdict ${r.isViable ? 'good' : 'bad'}`;

  // 월별 발전량 차트 (처음 한 번만 만들고 이후 data만 갱신)
  const monthly = r.monthlyGenKwh.map((v) => Math.round(v * 10) / 10);
  if (!genChart) {
    genChart = createChart(monthly);
  } else {
    genChart.data.datasets[0].data = monthly;
    genChart.update();
  }

  // 작은 글씨
  $('sProfit').textContent = `${fmtInt(r.netProfit15Yr)}원`;
  $('sCo2').textContent = fmt1(r.co2ReductionKg);

  // 발전량 식에 실제 숫자 대입해서 보여주기
  $('formulaCalc').textContent =
    `${fmt1(r.annualIrradiance)} × ${fmt2(r.panelAreaM2)} × ${fmt1(r.efficiency * 100)}% × 0.913 ≈ ${fmt1(r.annualGenKwh)} kWh/년`;

  // 콘솔 검수용
  window.imunApp.lastResult = r;
}

function createChart(data) {
  return new Chart($('genChart'), {
    type: 'bar',
    data: {
      labels: MONTH_LABELS,
      datasets: [{
        label: '월별 예상 발전량',
        data,
        backgroundColor: '#e8590c',
        hoverBackgroundColor: '#b8460a',
        borderRadius: 4,
        borderSkipped: 'start',
        maxBarThickness: 22,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 250 },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => ` ${fmt1(ctx.parsed.y)} kWh`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#556072', font: { size: 12 } },
        },
        y: {
          beginAtZero: true,
          grid: { color: '#eceff3' },
          border: { display: false },
          ticks: { color: '#556072', font: { size: 12 }, maxTicksLimit: 5 },
        },
      },
    },
  });
}

// ---------------------------------------------------------------------
// 7. 컨트롤
// ---------------------------------------------------------------------
function panelArea() {
  return state.panelW * state.panelH;
}

// 입력값이 범위를 벗어나거나 비어 있으면 직전 값을 유지
function readNum(el, min, max) {
  const v = Number(el.value);
  return Number.isFinite(v) && v >= min && v <= max ? v : null;
}

// 패널 면적·환산 용량·효율 계산 도우미 표시 갱신
function renderPanelInfo() {
  const area = panelArea();
  const eff = state.efficiencyPct / 100;
  $('areaOut').textContent = fmt2(area);
  $('capacityOut').textContent = fmtInt(SolarCalculator.calcCapacityW(area, eff));

  const calcEff = SolarCalculator.calcEfficiency(state.ratedW, area);
  const effCalc = $('effCalc');
  const apply = $('effApply');
  if (calcEff === null || calcEff >= 1) {
    effCalc.innerHTML = '정격출력과 패널 크기를 확인해 주세요.';
    apply.disabled = true;
  } else {
    effCalc.innerHTML =
      `${fmtInt(state.ratedW)} ÷ (${fmt2(area)} × 1,000) = <b>${fmt1(calcEff * 100)}%</b>`;
    apply.disabled = false;
  }
}

// 총 설치비 − 보조금 = 자부담 표시 (세대 선택 전에도 보이도록 계산기를 직접 호출)
function renderCostInfo() {
  const area = panelArea();
  const eff = state.efficiencyPct / 100;
  const autoCost = Math.round(SolarCalculator.calcCapacityW(area, eff) * SolarCalculator.CONFIG.wonPerW);
  const total = state.totalCostKRW === null ? autoCost : Math.round(state.totalCostKRW);
  const totalInput = $('totalCost');
  if (state.totalCostKRW === null) totalInput.value = autoCost;
  $('costReset').hidden = state.totalCostKRW === null;
  $('costHint').textContent = state.totalCostKRW === null
    ? '자동 계산: 정격용량 × 2,265원/W · 견적을 받았다면 그 금액을 입력하세요'
    : '직접 입력한 견적 금액을 사용 중';

  let subsidy = state.subsidyMode === 'amount'
    ? state.subsidyKRW
    : total * Math.min(Math.max(state.subsidyRatePct, 0), 100) / 100;
  subsidy = Math.min(Math.round(subsidy), total);
  $('costSum').innerHTML =
    `총 설치비 ${fmtInt(total)}원 − 보조금 ${fmtInt(subsidy)}원 = 자부담 <b>${fmtInt(total - subsidy)}원</b>`;
}

function setupControls() {
  const usage = $('usage');
  const panelW = $('panelW');
  const panelH = $('panelH');
  const efficiency = $('efficiency');
  const ratedW = $('ratedW');

  const onPanelChange = () => {
    const w = readNum(panelW, 0.3, 3);
    const h = readNum(panelH, 0.3, 3);
    const e = readNum(efficiency, 5, 30);
    if (w !== null) state.panelW = w;
    if (h !== null) state.panelH = h;
    if (e !== null) state.efficiencyPct = e;
    renderPanelInfo();
    renderCostInfo();
    renderResults();
  };
  for (const el of [panelW, panelH, efficiency]) el.addEventListener('input', onPanelChange);

  ratedW.addEventListener('input', () => {
    const v = readNum(ratedW, 50, 1000);
    if (v !== null) state.ratedW = v;
    renderPanelInfo();
  });

  $('effApply').addEventListener('click', () => {
    const calcEff = SolarCalculator.calcEfficiency(state.ratedW, panelArea());
    if (calcEff === null || calcEff >= 1) return;
    state.efficiencyPct = Math.round(calcEff * 1000) / 10;   // 소수 1자리 %
    efficiency.value = state.efficiencyPct;
    efficiency.classList.add('flash');
    setTimeout(() => efficiency.classList.remove('flash'), 700);
    renderPanelInfo();
    renderCostInfo();
    renderResults();
  });

  renderPanelInfo();

  // 월평균 사용량: 슬라이더와 숫자 입력칸을 서로 맞춤
  const usageNum = $('usageNum');
  const setUsage = (v) => {
    state.monthlyUsageKwh = v;
    usage.value = v;
    usageNum.value = v;
    $('usageOut').textContent = `${fmtInt(v)} kWh`;
    renderResults();
  };
  usage.addEventListener('input', () => setUsage(Number(usage.value)));
  usageNum.addEventListener('input', () => {
    const v = readNum(usageNum, 50, 800);
    if (v !== null) setUsage(v);
  });

  for (const el of document.querySelectorAll('input[name="mount"]')) {
    el.addEventListener('change', () => {
      state.mount = el.value;
      $('mountBadge').hidden = state.mount !== '65';
      recolorPoints();
      renderResults();
    });
  }
  for (const el of document.querySelectorAll('input[name="voltage"]')) {
    el.addEventListener('change', () => {
      state.isHighVoltage = el.value === 'high';
      renderResults();
    });
  }
  // 총 설치비: 사용자가 입력하면 그 값, 비우면 자동 계산
  const totalCost = $('totalCost');
  totalCost.addEventListener('input', () => {
    if (totalCost.value === '') { state.totalCostKRW = null; }
    else {
      const v = readNum(totalCost, 0, 10000000);
      if (v === null) return;
      state.totalCostKRW = v;
    }
    renderCostInfo();
    renderResults();
  });
  $('costReset').addEventListener('click', () => {
    state.totalCostKRW = null;
    renderCostInfo();
    renderResults();
  });

  // 지자체 보조금: 비율 또는 금액
  for (const el of document.querySelectorAll('input[name="subsidyMode"]')) {
    el.addEventListener('change', () => {
      state.subsidyMode = el.value;
      $('subsidyRateWrap').hidden = state.subsidyMode !== 'rate';
      $('subsidyAmtWrap').hidden = state.subsidyMode !== 'amount';
      renderCostInfo();
      renderResults();
    });
  }
  $('subsidyRate').addEventListener('input', () => {
    const v = readNum($('subsidyRate'), 0, 100);
    if (v !== null) state.subsidyRatePct = v;
    renderCostInfo();
    renderResults();
  });
  $('subsidyAmt').addEventListener('input', () => {
    const v = readNum($('subsidyAmt'), 0, 10000000);
    if (v !== null) state.subsidyKRW = v;
    renderCostInfo();
    renderResults();
  });
  renderCostInfo();
}

// ---------------------------------------------------------------------
// 시작
// ---------------------------------------------------------------------
async function main() {
  // 콘솔 검수용 핸들 (F12 → imunApp.points.length 등)
  window.imunApp = { state, unitProps, unitPoints, bldgEntities, selectUnit, flyToBuilding, flyHome };

  if (typeof Cesium === 'undefined') {
    showError('CesiumJS 라이브러리를 불러오지 못했습니다', null,
      '인터넷 연결 또는 cesium.com CDN 접속을 확인하세요.');
    return;
  }
  if (typeof SolarCalculator === 'undefined') {
    showError('calculator.js를 불러오지 못했습니다', 'calculator.js', '파일 위치를 확인하세요.');
    return;
  }

  try {
    createViewer();
  } catch (e) {
    console.error(e);
    showError('3D 지도를 시작하지 못했습니다', null,
      `브라우저의 WebGL(그래픽 가속)을 확인하세요. (${e.message})`);
    return;
  }
  window.imunApp.viewer = viewer;

  setupControls();

  // 데이터 읽기 (필수 2개는 오류 상자, 주변 건물은 선택)
  const [unitsResult, bldgResult] = await Promise.allSettled([
    fetchJson(DATA_PATHS.units),
    loadBuildings(),
  ]);

  let ok = true;
  if (unitsResult.status === 'rejected') {
    ok = false;
    console.error(unitsResult.reason);
    showError('세대 데이터를 읽지 못했습니다', unitsResult.reason.path || DATA_PATHS.units, unitsResult.reason.message);
  }
  if (bldgResult.status === 'rejected') {
    ok = false;
    console.error(bldgResult.reason);
    showError('건물 데이터를 읽지 못했습니다', bldgResult.reason.path || DATA_PATHS.buildings, bldgResult.reason.message);
  }

  if (bldgResult.status === 'fulfilled') fillBuildingSelect();
  if (unitsResult.status === 'fulfilled') {
    loadUnits(unitsResult.value);
    window.imunApp.points = points;
    updateLegend();
    setupPicking();
    flyHome(0);
  }
  loadSurroundings();

  if (ok) $('loading').hidden = true;
  viewer.scene.requestRender();
}

// Chart.js 가 없을 때도 나머지는 동작하도록
if (typeof Chart === 'undefined') {
  console.warn('Chart.js를 불러오지 못해 월별 그래프는 표시하지 않습니다.');
  window.Chart = function NoChart() { return { data: { datasets: [{}] }, update() {} }; };
}

main();
