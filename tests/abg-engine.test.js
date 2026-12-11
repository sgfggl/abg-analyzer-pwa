/**
 * ABG Engine 单元测试（兼容 macOS JavaScriptCore `jsc` 与 Node.js）
 */
(function () {
  let ABGEngine;
  if (typeof require === 'function') {
    ABGEngine = require('../abg-engine.js');
  } else if (typeof load === 'function') {
    load('/Users/gaofei/.gemini/antigravity/scratch/abg-analyzer-pwa/abg-engine.js');
    ABGEngine = globalThis.ABGEngine;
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

  // 1. I型呼衰（空气）
  {
    const res = ABGEngine.analyze({ ph: 7.46, paco2: 32, pao2: 52, hco3: 22 });
    assertEq(res.ok, true, 'case 1 ok');
    assertEq(res.respiratory.failureType, 'I 型呼吸衰竭', 'case 1 failureType');
    assertOk(res.acidBase.diagnosisTitle.includes('呼吸性碱中毒'), 'case 1 resp alk');
  }

  // 2. II型呼衰（COPD 慢性呼酸）
  {
    const res = ABGEngine.analyze({
      ph: 7.28,
      paco2: 68,
      pao2: 56,
      hco3: 31,
      acuity: 'chronic',
      fio2: 29,
    });
    assertEq(res.ok, true, 'case 2 ok');
    assertEq(res.respiratory.failureType, 'II 型呼吸衰竭（吸氧中）', 'case 2 failureType');
    assertOk(res.acidBase.diagnosisTitle.includes('慢性呼吸性酸中毒'), 'case 2 chronic resp acid');
    assertEq(res.respiratory.pfRatio, 193, 'case 2 pfRatio');
  }

  // 3. 高 AG 代谢性酸中毒 + 白蛋白校正 + Winter 代偿
  {
    const res = ABGEngine.analyze({
      ph: 7.22,
      paco2: 25,
      pao2: 88,
      hco3: 10,
      na: 136,
      cl: 102,
      alb: 24,
      lac: 6.4,
    });
    assertEq(res.ok, true, 'case 3 ok');
    assertEq(res.acidBase.ag, 24, 'case 3 ag');
    assertEq(res.acidBase.correctedAg, 28, 'case 3 cAG');
    assertOk(res.acidBase.diagnosisTitle.includes('高 AG 代谢性酸中毒'), 'case 3 high AG');
    assertEq(res.acidBase.disorders.length, 1, 'case 3 pure disorder');
    assertOk(res.acidBase.icuAlerts.some((a) => a.title.includes('显著高乳酸血症')), 'case 3 high lac');
  }

  // 4. 三重酸碱失衡：呼酸 + 高 AG 代酸 + 代碱
  {
    const res = ABGEngine.analyze({
      ph: 7.31,
      paco2: 52,
      pao2: 64,
      hco3: 25,
      acuity: 'acute',
      na: 142,
      cl: 92,
      alb: 30,
      k: 3.1,
    });
    assertEq(res.ok, true, 'case 4 ok');
    assertEq(res.acidBase.correctedAg, 27.5, 'case 4 cAG');
    assertEq(res.acidBase.potentialHco3, 40.5, 'case 4 potHCO3');
    assertEq(res.acidBase.disorderCategory, '三重酸碱失衡', 'case 4 triple');
    assertEq(res.acidBase.disorders.length, 3, 'case 4 3 disorders');
  }

  // 5. Henderson-Hasselbalch 内部一致性报错检测
  {
    const res = ABGEngine.analyze({ ph: 7.40, paco2: 80, pao2: 90, hco3: 12 });
    assertEq(res.ok, true, 'case 5 ok');
    assertEq(res.consistency.consistent, false, 'case 5 inconsistent');
  }

  // 6. FiO2 小数兼容 + CaO2 计算
  {
    const res = ABGEngine.analyze({
      ph: 7.40,
      paco2: 40,
      pao2: 95,
      hco3: 24,
      fio2: 0.4,
      sao2: 98,
      hb: 120,
    });
    assertEq(res.ok, true, 'case 6 ok');
    assertEq(res.respiratory.pfRatio, 238, 'case 6 pfRatio');
    assertEq(res.respiratory.cao2, 16.1, 'case 6 cao2');
  }

  // 7. 内置全部 5 个示例病例均可正常解析且内部一致
  for (const sample of ABGEngine.SAMPLE_CASES) {
    const res = ABGEngine.analyze(sample.values);
    assertEq(res.ok, true, `Sample ${sample.id} ok`);
    assertEq(res.consistency.consistent, true, `Sample ${sample.id} consistent: ${res.consistency.message}`);
    assertOk(res.reportText.includes('【血气分析判读摘要】'), `Sample ${sample.id} report`);
  }

  const log = typeof print === 'function' ? print : console.log;
  log('ALL_TESTS_PASSED');
})();
