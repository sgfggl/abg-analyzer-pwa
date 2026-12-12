/**
 * ICU Physiology Engine（氧输送/氧消耗 & 呼吸力学）单元测试
 */
(function () {
  let ICUPhysiology;
  if (typeof require === 'function') {
    ICUPhysiology = require('../icu-physiology.js');
  } else if (typeof load === 'function') {
    load('/Users/gaofei/.gemini/antigravity/scratch/abg-analyzer-pwa/icu-physiology.js');
    ICUPhysiology = globalThis.ICUPhysiology;
  }

  function assertEq(actual, expected, msg) {
    if (actual !== expected) {
      throw new Error(`Assertion failed: ${msg || ''} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
    }
  }
  function assertOk(cond, msg) {
    if (!cond) {
      throw new Error(`Assertion failed: ${msg || 'condition was falsy'}`);
    }
  }

  // 1. 正常氧供氧耗测试
  {
    const res = ICUPhysiology.analyzeOxygenation({
      hb: 135, sao2: 98, pao2: 95, co: 5.2, svo2: 72, pvo2: 40, height: 170, weight: 65,
    });
    assertEq(res.ok, true, 'oxy normal ok');
    // CaO2 = 1.34 * 13.5 * 0.98 + 0.0031 * 95 = 17.7282 + 0.2945 = 18.02
    assertEq(res.cao2, 18.02, 'oxy normal CaO2');
    // CvO2 = 1.34 * 13.5 * 0.72 + 0.0031 * 40 = 13.0248 + 0.124 = 13.15
    assertEq(res.cvo2, 13.15, 'oxy normal CvO2');
    // DO2 = 5.2 * 18.02 * 10 = 937
    assertEq(res.do2, 937, 'oxy normal DO2');
    // O2ER = (18.02 - 13.15) / 18.02 * 100 = 27.0%
    assertEq(res.o2er, 27.0, 'oxy normal O2ER');
    assertEq(res.severity, 'normal', 'oxy normal severity');
  }

  // 2. 心源性休克（低 DO2 + 高 O2ER）
  {
    const res = ICUPhysiology.analyzeOxygenation({
      hb: 112, sao2: 96, pao2: 85, co: 2.8, svo2: 52, pvo2: 30, height: 170, weight: 68,
    });
    assertEq(res.ok, true, 'oxy cardiogenic ok');
    assertEq(res.severity, 'danger', 'oxy cardiogenic danger');
    assertOk(res.do2i < 330, 'oxy cardiogenic critical DO2I');
    assertOk(res.o2er >= 45, 'oxy cardiogenic high O2ER');
  }

  // 3. 呼吸力学：ARDS 低顺应性 + 高驱动压 + 高机械能
  {
    const res = ICUPhysiology.analyzeMechanics({
      vt: 420, rr: 24, peep: 12, ppeak: 33, pplat: 29, flow: 48, sex: 'male', height: 172,
    });
    assertEq(res.ok, true, 'mech ards ok');
    assertEq(res.drivingPressure, 17, 'mech ards ΔP');
    assertEq(res.cstat, 24.7, 'mech ards Cstat');
    assertEq(res.cdyn, 20, 'mech ards Cdyn');
    assertEq(res.pDiff, 4, 'mech ards Ppeak-Pplat');
    assertEq(res.rawRes, 5, 'mech ards Raw');
    // MP = 0.098 * 24 * 0.42 * (33 - 8.5) = 24.2 J/min
    assertEq(res.mechPower, 24.2, 'mech ards MP');
    assertEq(res.severity, 'danger', 'mech ards danger');
  }

  // 4. 呼吸力学：COPD 支气管痉挛（高气道阻力）
  {
    const res = ICUPhysiology.analyzeMechanics({
      vt: 450, rr: 16, peep: 6, ppeak: 36, pplat: 20, flow: 45, sex: 'male', height: 170,
    });
    assertEq(res.ok, true, 'mech copd ok');
    assertEq(res.pDiff, 16, 'mech copd Ppeak-Pplat');
    // flow = 45/60 = 0.75 L/s => Raw = 16 / 0.75 = 21.3
    assertEq(res.rawRes, 21.3, 'mech copd Raw');
    assertOk(res.headline.includes('气道阻力增高'), 'mech copd headline');
  }

  // 5. 平台压 > 峰压错误拦截
  {
    const res = ICUPhysiology.analyzeMechanics({
      vt: 450, rr: 16, peep: 5, ppeak: 20, pplat: 25,
    });
    assertEq(res.ok, false, 'mech invalid pplat > ppeak');
  }

  // 6. 全部内置示例通过
  for (const s of ICUPhysiology.OXY_SAMPLES) {
    assertEq(ICUPhysiology.analyzeOxygenation(s.values).ok, true, `oxy sample ${s.id}`);
  }
  for (const s of ICUPhysiology.MECH_SAMPLES) {
    assertEq(ICUPhysiology.analyzeMechanics(s.values).ok, true, `mech sample ${s.id}`);
  }

  const log = typeof print === 'function' ? print : console.log;
  log('ICU_PHYSIOLOGY_TESTS_PASSED');
})();
