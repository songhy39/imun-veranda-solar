/* =====================================================================
 * app.js — Step 8 CesiumJS 웹 시뮬레이터 (누리아파트 베란다 태양광)
 *
 * - 지형(terrain)은 켜지 않는다: 세대 점 height_m이 "동 바닥 기준"이라
 *   타원체 위(0m)에서 건물 기둥과 점을 같은 기준으로 그린다 (가이드 3-3).
 * - 데이터는 상대 경로 data/... 로만 읽고, 값은 고치지 않는다 (가이드 1-4).
 * - 경제성 계산은 calculator.js 의 SolarCalculator.calculate() 를 쓴다.
 * ===================================================================== */

// Cesium ion 토큰 — 직접 넣으세요 (가이드 3-1). 비워 두면 OpenStreetMap 지도로 표시됩니다.
const CESIUM_ION_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6InEzZkxtQTN3UzVERWt6cloiLCJqdGkiOiI0Yzk3Yjk1NS01MzY1LTQ3N2QtYmExMy04N2ZhZmZmMzNiMjQiLCJpZCI6NTQyOTIyLCJzdWIiOiJzb25naGF5dW4iLCJpc3MiOiJodHRwczovL2FwaS5jZXNpdW0uY29tIiwiYXVkIjoic29sYXIgcHJvamVjdCIsImlhdCI6MTc5NjM5MTE3MX0.0FBlNwrMT9XUZ8_yEogFcTj_0gAy8ubMh6NNygHpriY';

const DATA_PATHS = {
  units: 'data/imun_solar.geojson',
  buildings: 'data/buildings_4326.geojson',
  surroundings: 'data/surroundings_4326.geojson',
};

// 일사량 색: 파랑(0) → 노랑(0.5) → 빨강(1). style.css 의 --irr-low/mid/high 와 같은 값.
const COLOR_STOPS = ['#2c6fbb', '#f5d23c', '#d7301f'];

const POINT_STYLE = {
  normal: { pixelSize: 9, outlineWidth: 1, outlineColor: '#000000' },
  selected: { pixelSize: 16, outlineWidth: 3, outlineColor: '#ffffff' },
};

const MONTH_LABELS = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];

// ---------------------------------------------------------------------
// 상태
// ---------------------------------------------------------------------
const state = {
  mount: '90',              // '90' | '65'
  capacityW: 400,
  monthlyUsageKwh: 400,
  isHighVoltage: true,
  applySubsidy: true,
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
  return new Cesium.ImageryLayer(provider);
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
    baseLayer = Cesium.ImageryLayer.fromWorldImagery();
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
  });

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
  const fill = Cesium.Color.WHITE.withAlpha(0.35);
  const now = viewer.clock.currentTime;
  for (const ent of ds.entities.values) {
    if (!ent.polygon) continue;
    const bldgId = String(ent.properties.bldg_id.getValue(now));   // 문자열 그대로 비교
    const h = Number(ent.properties.height_m.getValue(now));
    ent.polygon.height = 0;
    ent.polygon.extrudedHeight = h;
    ent.polygon.material = fill;
    ent.polygon.outline = true;
    ent.polygon.outlineColor = Cesium.Color.fromCssColorString('#3a4250');
    ent.polygon.outlineWidth = 1;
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
    const fill = Cesium.Color.GRAY.withAlpha(0.2);
    const now = viewer.clock.currentTime;
    for (const ent of ds.entities.values) {
      if (!ent.polygon) continue;
      ent.polygon.height = 0;
      ent.polygon.extrudedHeight = Number(ent.properties.height_m.getValue(now));
      ent.polygon.material = fill;
      ent.polygon.outline = true;
      ent.polygon.outlineColor = Cesium.Color.GRAY.withAlpha(0.6);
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
  const outline = Cesium.Color.fromCssColorString(POINT_STYLE.normal.outlineColor);
  for (const f of features) {
    const p = f.properties;
    const [lon, lat] = f.geometry.coordinates;
    unitProps.set(p.unit_id, p);
    const pt = points.add({
      id: p.unit_id,
      position: Cesium.Cartesian3.fromDegrees(lon, lat, p.height_m),
      pixelSize: POINT_STYLE.normal.pixelSize,
      outlineColor: outline,
      outlineWidth: POINT_STYLE.normal.outlineWidth,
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
  const s = selected ? POINT_STYLE.selected : POINT_STYLE.normal;
  pt.pixelSize = s.pixelSize;
  pt.outlineWidth = s.outlineWidth;
  pt.outlineColor = Cesium.Color.fromCssColorString(s.outlineColor);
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
    capacityW: state.capacityW,
    monthlyUsageKwh: state.monthlyUsageKwh,
    isHighVoltage: state.isHighVoltage,
    applySubsidy: state.applySubsidy,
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
function setupControls() {
  const capacity = $('capacity');
  const usage = $('usage');

  capacity.addEventListener('input', () => {
    state.capacityW = Number(capacity.value);
    $('capacityOut').textContent = `${fmtInt(state.capacityW)} W`;
    renderResults();
  });
  usage.addEventListener('input', () => {
    state.monthlyUsageKwh = Number(usage.value);
    $('usageOut').textContent = `${fmtInt(state.monthlyUsageKwh)} kWh`;
    renderResults();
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
  for (const el of document.querySelectorAll('input[name="subsidy"]')) {
    el.addEventListener('change', () => {
      state.applySubsidy = el.value === 'yes';
      renderResults();
    });
  }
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
