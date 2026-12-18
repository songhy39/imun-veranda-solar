/* =====================================================================
 * calculator.js — Step 7 경제성 계산 (누리아파트 베란다 태양광)
 *
 * 세대의 월별 유효 일사량 12개 + 사용자 조건 → 발전량·절감액·회수 기간.
 * 발전량 식 (2026-12-18 변경, 서울시 햇빛지도 산정 방식 역산):
 *   발전량 = H(패널 1 m²당 일사량) × A(패널 면적) × 모듈효율 × 0.913(기타 손실)
 * 효율을 모를 때: 효율 = 정격출력(W) ÷ (패널 면적(m²) × 1,000 W/m²)
 * 외부 라이브러리 없음. 브라우저 전역 객체 window.SolarCalculator 로 내보냄.
 * 식은 WEB_DEPLOY_GUIDE.md 4-2를 글자 그대로 구현했고,
 * tools/calculator_reference.py 와 같은 결과를 내야 한다 (6-2 검수 표).
 * ===================================================================== */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------
  // CONFIG — 단가·기본값. 확정되면 이 숫자만 고친다 (4-3).
  // ---------------------------------------------------------------
  const CONFIG = {
    lossFactor: 0.913,        // 기타 손실계수 — 서울시 햇빛지도 결과 역산값 (2026-12-18, 이전 PR 0.75 식 대체)
    defaultEfficiency: 0.198, // 모듈효율 기본값 19.8% = 355 W ÷ (1.74 × 1.03 m × 1,000) — 대전시 보급 제품 (지앤비쏠라 전화 문의, 2026-12-18)
    stcWPerM2: 1000,          // 표준시험조건(STC) 일사강도 W/m² — 효율·정격용량 환산용
    wonPerW: 2265,            // W당 설치비(원) = 대전시 2019 사업 설치비 804,000원 / 355 W (대전광역시, 2019; 지앤비쏠라 전화 문의) — 사용자가 총 설치비를 입력하면 그 값을 씀
    subsidyRate: 0.85,        // 지자체 보조금 기본 비율 — 사용자가 비율(%) 또는 금액(원)으로 바꿀 수 있음 (2026-12-18)
    lifetimeYears: 15,        // 수명(년) — 매뉴얼 기본값, 팀원 D 확인 전
    co2KgPerKwh: 0.4173,      // 국가 전력배출계수(kgCO₂/kWh) — 2023년도, 기후에너지환경부 공표 (2025-12-18). 이전 0.4594
    highVoltage: {            // 주택용 고압 — 매뉴얼 기본값, 팀원 D 확인 전
      basic: [730, 1260, 6060],     // 기본요금(원/호) 1·2·3단계
      rate: [105.0, 174.0, 242.3],  // 전력량요금(원/kWh) 1·2·3구간
    },
    lowVoltage: {             // 주택용 저압 — 매뉴얼 기본값, 팀원 D 확인 전
      basic: [910, 1600, 7300],
      rate: [120.0, 214.6, 307.3],
    },
    tiers: {                  // 누진 구간 경계(kWh) — 매뉴얼 기본값, 팀원 D 확인 전
      other: [200, 400],
      summer: [300, 450],     // 하계 = 7·8월
    },
    climateWonPerKwh: 9,      // 기후환경요금(원/kWh) — 매뉴얼 기본값, 팀원 D 확인 전
    fuelWonPerKwh: 5,         // 연료비조정요금(원/kWh) — 매뉴얼 기본값, 팀원 D 확인 전
    vatRate: 0.10,            // 부가가치세 — 매뉴얼 기본값, 팀원 D 확인 전
    fundRate: 0.027,          // 전력산업기반기금 — 매뉴얼 기본값, 팀원 D 확인 전
  };

  const SUMMER_MONTHS = [6, 7]; // 0부터 셀 때 7·8월

  // ---------------------------------------------------------------
  // 1. 한전 주택용 요금 (4-2 1번 식 그대로)
  // ---------------------------------------------------------------
  function calcKepcoBill(kwh, isHighVoltage, isSummer) {
    if (kwh <= 0) return 0;
    const c = isHighVoltage ? CONFIG.highVoltage : CONFIG.lowVoltage;
    const [t1, t2] = isSummer ? CONFIG.tiers.summer : CONFIG.tiers.other;

    // 기본요금: 사용량 전체가 속한 단계 하나만
    const tier = kwh <= t1 ? 0 : (kwh <= t2 ? 1 : 2);
    const basic = c.basic[tier];

    // 전력량요금: 구간별 누진
    const energy =
      Math.min(kwh, t1) * c.rate[0] +
      Math.max(0, Math.min(kwh, t2) - t1) * c.rate[1] +
      Math.max(0, kwh - t2) * c.rate[2];

    const subtotal = basic + energy + (CONFIG.climateWonPerKwh + CONFIG.fuelWonPerKwh) * kwh;

    // 부가세·기금 포함, 10원 미만 절사
    return Math.floor(subtotal * (1 + CONFIG.vatRate + CONFIG.fundRate) / 10) * 10;
  }

  // ---------------------------------------------------------------
  // 2. 발전량 — H × A × 모듈효율 × 기타 손실(0.913)
  //    H: 월별 유효 일사량(kWh/m²), A: 패널 면적(m²), efficiency: 0~1
  // ---------------------------------------------------------------
  function calcMonthlyGen(monthlyIrradiance, panelAreaM2, efficiency) {
    return monthlyIrradiance.map((irr) => irr * panelAreaM2 * efficiency * CONFIG.lossFactor);
  }

  // 효율을 모를 때: 효율 = 정격출력(W) ÷ (패널 면적(m²) × 1,000 W/m²)  → 0~1 소수
  function calcEfficiency(ratedW, panelAreaM2) {
    if (!(ratedW > 0) || !(panelAreaM2 > 0)) return null;
    return ratedW / (panelAreaM2 * CONFIG.stcWPerM2);
  }

  // 정격용량(W) = 패널 면적 × 효율 × 1,000 W/m²  (설치비 계산용)
  function calcCapacityW(panelAreaM2, efficiency) {
    return panelAreaM2 * efficiency * CONFIG.stcWPerM2;
  }

  // ---------------------------------------------------------------
  // 3. 월별 절감액 (4-2 3번) — 남는 전력은 팔지 않음(상계 없음)
  // ---------------------------------------------------------------
  function calcMonthlySavings(monthlyGenKwh, monthlyUsageKwh, isHighVoltage) {
    return monthlyGenKwh.map((gen, m) => {
      const isSummer = SUMMER_MONTHS.includes(m);
      return calcKepcoBill(monthlyUsageKwh, isHighVoltage, isSummer) -
             calcKepcoBill(Math.max(monthlyUsageKwh - gen, 0), isHighVoltage, isSummer);
    });
  }

  // 합계: 보정 합산(Neumaier). Python 3.12의 sum()과 같은 방식이라 소수 1자리 표기가 Python 결과와 맞는다.
  const sum = (arr) => {
    let s = 0;
    let c = 0;
    for (const x of arr) {
      const t = s + x;
      c += Math.abs(s) >= Math.abs(x) ? (s - t) + x : (x - t) + s;
      s = t;
    }
    return s + c;
  };
  // 소수 1자리 반올림. Math.round(x*10)/10 은 359.65 같은 값에서 이진 오차로 0.1 틀어질 수 있어
  // 10진 표기 기준으로 반올림하는 toFixed 를 쓴다 (Python round(x, 1)과 같은 결과).
  const round1 = (x) => Number(x.toFixed(1));

  // ---------------------------------------------------------------
  // 5. 손익분기 일사량 (Braun 2019 구조, 4-2 5번)
  //    월별 분포 모양은 유지하고 연간 합만 I로 바꿔, 수명 동안 절감액이
  //    자부담 설치비 이상이 되는 가장 작은 I를 이분법으로 찾는다.
  // ---------------------------------------------------------------
  function calcBreakEvenIrradiance(monthlyIrradiance, panelAreaM2, efficiency, monthlyUsageKwh, isHighVoltage, netCostKRW) {
    const irrSum = sum(monthlyIrradiance);
    if (!(irrSum > 0)) return null;

    const f = (I) => {
      const scaled = monthlyIrradiance.map((v) => v * I / irrSum);
      const gen = calcMonthlyGen(scaled, panelAreaM2, efficiency);
      return CONFIG.lifetimeYears * sum(calcMonthlySavings(gen, monthlyUsageKwh, isHighVoltage));
    };

    let lo = 0;
    let hi = 5000;
    if (f(hi) < netCostKRW) return null;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (f(mid) >= netCostKRW) hi = mid; else lo = mid;
    }
    return hi;
  }

  // ---------------------------------------------------------------
  // 6. 통합 계산 (반환 필드 = WEB_DEPLOY_GUIDE.md 4-1)
  // ---------------------------------------------------------------
  function calculate(opts) {
    const {
      monthlyIrradiance,
      panelAreaM2 = 1.74 * 1.03,   // 대전시 보급 제품 1,740 × 1,030 mm
      efficiency = CONFIG.defaultEfficiency,
      monthlyUsageKwh = 158,       // 대전·세종·충남 가구당 월평균 (한전 가구수별 요금적용현황 20251231)
      isHighVoltage = true,
      applySubsidy = true,      // 예전 호출 호환용: false면 보조금 0
      totalCostKRW: totalCostInput = null,   // 총 설치비(원). 없으면 정격용량 × wonPerW
      subsidyMode = 'rate',     // 'rate' (비율) | 'amount' (금액)
      subsidyRate = CONFIG.subsidyRate,      // 0~1
      subsidyKRW = 0,           // 원
    } = opts || {};

    if (!Array.isArray(monthlyIrradiance) || monthlyIrradiance.length !== 12) {
      throw new Error('monthlyIrradiance는 길이 12 배열이어야 합니다.');
    }
    if (!(panelAreaM2 > 0) || !(efficiency > 0 && efficiency < 1)) {
      throw new Error('panelAreaM2는 0보다 크고, efficiency는 0~1 사이 소수여야 합니다.');
    }
    const capacityW = calcCapacityW(panelAreaM2, efficiency);

    // 발전량
    const monthlyGenKwh = calcMonthlyGen(monthlyIrradiance, panelAreaM2, efficiency);
    const annualGenRaw = sum(monthlyGenKwh);

    // 절감액
    const monthlySavingsKRW = calcMonthlySavings(monthlyGenKwh, monthlyUsageKwh, isHighVoltage);
    const annualSavingsKRW = sum(monthlySavingsKRW);
    const monthlySavingsAvg = Math.round(annualSavingsKRW / 12);

    // 비용·회수
    const totalCostKRW = Math.round(totalCostInput !== null && totalCostInput >= 0
      ? totalCostInput : capacityW * CONFIG.wonPerW);
    // 지자체 보조금: 설치비와 따로 계산 (비율 또는 금액), 설치비를 넘지 않게
    let subsidyAppliedKRW = 0;
    if (applySubsidy) {
      subsidyAppliedKRW = subsidyMode === 'amount'
        ? Math.max(0, subsidyKRW)
        : totalCostKRW * Math.min(Math.max(subsidyRate, 0), 1);
    }
    // 원 단위 정수로 반올림 (예: 1 − 0.7 = 0.30000000000000004 같은 이진 오차로 회수 기간이 1개월 밀리는 것 방지, 팀 승인 2026-12-04)
    subsidyAppliedKRW = Math.min(Math.round(subsidyAppliedKRW), totalCostKRW);
    const netCostKRW = totalCostKRW - subsidyAppliedKRW;

    let paybackMonths = null;
    let paybackText = '회수 불가';
    if (netCostKRW === 0) {
      paybackMonths = 0;
      paybackText = '즉시 (자부담 0원)';
    } else if (annualSavingsKRW > 0) {
      paybackMonths = Math.ceil(netCostKRW / annualSavingsKRW * 12);
      paybackText = `${Math.floor(paybackMonths / 12)}년 ${paybackMonths % 12}개월`;
    }

    const netProfit15Yr = Math.round(annualSavingsKRW * CONFIG.lifetimeYears - netCostKRW);
    const co2ReductionKg = round1(annualGenRaw * CONFIG.co2KgPerKwh);

    // 손익분기
    const annualIrradiance = sum(monthlyIrradiance);
    const breakEvenIrradiance = calcBreakEvenIrradiance(
      monthlyIrradiance, panelAreaM2, efficiency, monthlyUsageKwh, isHighVoltage, netCostKRW);
    const isViable = breakEvenIrradiance !== null && annualIrradiance >= breakEvenIrradiance;

    return {
      panelAreaM2,
      efficiency,
      capacityW,                             // 면적 × 효율 × 1,000 (설치비 계산용)
      monthlyGenKwh,                         // 12개 (반올림 전, 표시할 때 반올림)
      annualGenKwh: round1(annualGenRaw),
      monthlySavingsKRW,
      annualSavingsKRW,
      monthlySavingsAvg,
      totalCostKRW,
      subsidyKRW: subsidyAppliedKRW,
      netCostKRW,
      paybackMonths,
      paybackText,
      netProfit15Yr,
      co2ReductionKg,
      breakEvenIrradiance: breakEvenIrradiance === null ? null : round1(breakEvenIrradiance),
      annualIrradiance: round1(annualIrradiance),
      isViable,
    };
  }

  // ---------------------------------------------------------------
  // 7. selfTest — WEB_DEPLOY_GUIDE.md 6-2 기대값과 비교
  //    (기준 조건: 패널 1.72×1.13 m, 효율 23%, 손실 0.913, 월 400kWh, 주택용 고압, 90°, 보조금 85%
  //     — 2026-12-18 기대값 갱신, tools/calculator_reference.py 결과)
  //    세대 월별 값은 data/imun_solar.geojson의 monthly_90을 그대로 옮긴 것.
  // ---------------------------------------------------------------
  const TEST_UNITS = {
    '112-15F-L1': [99.7, 106.6, 116.5, 87.9, 74.4, 59.0, 56.9, 77.8, 89.2, 112.1, 109.3, 107.3],
    '107-1F-L1':  [30.8, 33.9, 87.1, 69.9, 55.8, 40.1, 38.1, 58.7, 69.8, 56.6, 32.3, 29.1],
  };

  function selfTest() {
    const rows = [];
    const check = (name, actual, expected, tol = 0) => {
      const pass = (actual === null || expected === null || typeof expected !== 'number')
        ? actual === expected
        : Math.abs(actual - expected) <= tol + 1e-9;
      rows.push({ 항목: name, 계산값: actual, 기대값: expected, 결과: pass ? 'PASS' : 'FAIL' });
    };

    // 요금
    check('bill(400, 고압, 기타)', calcKepcoBill(400, true, false), 70610);
    check('bill(400, 고압, 하계)', calcKepcoBill(400, true, true), 62840);
    check('bill(200, 고압, 기타)', calcKepcoBill(200, true, false), 27640);
    check('bill(450, 저압, 기타)', calcKepcoBill(450, false, false), 108060);

    // 세대·가상 사례: [이름, 월별 일사량, 보조금, 기대값]
    const cases = [
      ['112-15F-L1', TEST_UNITS['112-15F-L1'], true,
        { irr: 1096.6, gen: 447.6, avg: 7902, pb: '1년 8개월', profit: 1270422, co2: 186.8, be: 117.4, viable: true }],
      ['107-1F-L1', TEST_UNITS['107-1F-L1'], true,
        { irr: 602.3, gen: 245.8, avg: 4337, pb: '3년 0개월', profit: 628722, co2: 102.6, be: 117.3, viable: true }],
      ['107-1F-L1 자부담', TEST_UNITS['107-1F-L1'], false,
        { irr: 602.3, gen: 245.8, avg: 4337, pb: '19년 6개월', profit: -231918, co2: 102.6, be: 781.0, viable: false }],
      ['월 50 × 12', Array(12).fill(50), true,
        { irr: 600, gen: 244.9, avg: 4322, pb: '3년 0개월', profit: 626022, co2: 102.2, be: 117.7, viable: true }],
    ];

    // 설치비·보조금 직접 입력: 총 600,000원, 보조금 금액 450,000원 → 자부담 150,000원
    {
      const r = calculate({ monthlyIrradiance: Array(12).fill(50), totalCostKRW: 600000,
                            subsidyMode: 'amount', subsidyKRW: 450000 });
      check('직접 입력 자부담', r.netCostKRW, 150000);
      const r2 = calculate({ monthlyIrradiance: Array(12).fill(50), totalCostKRW: 600000,
                             subsidyMode: 'amount', subsidyKRW: 900000 });
      check('보조금이 설치비보다 클 때 자부담', r2.netCostKRW, 0);
      check('자부담 0원 회수 기간', r2.paybackText, '즉시 (자부담 0원)');
    }

    // 효율 계산 예시: 400 W, 1.72 × 1.13 m → 20.6 %
    check('효율(400W, 1.72×1.13m) %', round1(calcEfficiency(400, 1.72 * 1.13) * 100), 20.6);

    for (const [name, monthly, applySubsidy, e] of cases) {
      const r = calculate({ monthlyIrradiance: monthly, panelAreaM2: 1.72 * 1.13, efficiency: 0.23, monthlyUsageKwh: 400,
                            isHighVoltage: true, applySubsidy });
      // 일사량: geojson 연간값(소수 1자리)과 월 합은 반올림 때문에 ±0.1 (6-2 주석)
      check(`${name} 연간 일사량`, r.annualIrradiance, e.irr, 0.1);
      check(`${name} 연간 발전량`, r.annualGenKwh, e.gen);
      check(`${name} 월평균 절감액`, r.monthlySavingsAvg, e.avg);
      check(`${name} 회수 기간`, r.paybackText, e.pb);
      check(`${name} 15년 순이익`, r.netProfit15Yr, e.profit);
      check(`${name} CO₂`, r.co2ReductionKg, e.co2);
      // 손익분기: 이분법 오차 ±0.1 (6-2 주석)
      check(`${name} 손익분기 일사량`, r.breakEvenIrradiance, e.be, 0.1);
      check(`${name} isViable`, r.isViable, e.viable);
    }

    if (typeof console !== 'undefined' && console.table) console.table(rows);
    const failed = rows.filter((r) => r.결과 === 'FAIL').length;
    const summary = `SolarCalculator.selfTest: ${rows.length - failed}/${rows.length} PASS`;
    if (typeof console !== 'undefined') (failed ? console.error : console.log)(summary);
    return { passed: failed === 0, total: rows.length, failed, rows };
  }

  global.SolarCalculator = {
    CONFIG,
    calcKepcoBill,
    calcEfficiency,
    calcCapacityW,
    calculate,
    selfTest,
  };
})(typeof window !== 'undefined' ? window : globalThis);
