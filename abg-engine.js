/**
 * 重症血气分析医学判读引擎 (ABG Analyzer Engine)
 * 纯函数实现，无 DOM 依赖，支持浏览器与 Node.js 测试运行
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ABGEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RANGES = {
    ph: { min: 7.35, max: 7.45, hardMin: 6.5, hardMax: 7.9, unit: '' },
    paco2: { min: 35, max: 45, hardMin: 5, hardMax: 180, unit: 'mmHg' },
    pao2: { min: 80, max: 100, hardMin: 10, hardMax: 700, unit: 'mmHg' },
    hco3: { min: 22, max: 26, hardMin: 2, hardMax: 65, unit: 'mmol/L' },
    fio2: { min: 21, max: 100, hardMin: 0.21, hardMax: 100, unit: '%' },
    sao2: { min: 95, max: 100, hardMin: 20, hardMax: 100, unit: '%' },
    hb: { min: 115, max: 175, hardMin: 20, hardMax: 260, unit: 'g/L' },
    na: { min: 135, max: 145, hardMin: 90, hardMax: 200, unit: 'mmol/L' },
    cl: { min: 98, max: 106, hardMin: 60, hardMax: 150, unit: 'mmol/L' },
    k: { min: 3.5, max: 5.5, hardMin: 1.0, hardMax: 12.0, unit: 'mmol/L' },
    alb: { min: 35, max: 50, hardMin: 5, hardMax: 70, unit: 'g/L' },
    lac: { min: 0.5, max: 2.0, hardMin: 0.1, hardMax: 35, unit: 'mmol/L' },
    be: { min: -3, max: 3, hardMin: -35, hardMax: 35, unit: 'mmol/L' },
    age: { min: 0, max: 120, hardMin: 0, hardMax: 120, unit: '岁' },
  };

  function round(val, digits = 1) {
    if (val === null || val === undefined || Number.isNaN(val)) return null;
    const f = Math.pow(10, digits);
    return Math.round(val * f) / f;
  }

  function toNum(v) {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  /**
   * 规范化 FiO2：支持输入 0.21-1.0 或 21-100，统一返回小数 (0.21 - 1.0)
   */
  function normalizeFiO2(raw) {
    const n = toNum(raw);
    if (n === null) return null;
    if (n > 1 && n <= 100) return n / 100;
    if (n >= 0.21 && n <= 1) return n;
    return null;
  }

  /**
   * 1. 输入合法性校验
   */
  function validateInput(raw) {
    const errors = [];
    const data = {
      ph: toNum(raw.ph),
      paco2: toNum(raw.paco2),
      pao2: toNum(raw.pao2),
      hco3: toNum(raw.hco3),
      acuity: raw.acuity || 'auto', // 'auto' | 'acute' | 'chronic'
      fio2Raw: toNum(raw.fio2),
      fio2: normalizeFiO2(raw.fio2),
      sao2: toNum(raw.sao2),
      hb: toNum(raw.hb),
      age: toNum(raw.age),
      na: toNum(raw.na),
      cl: toNum(raw.cl),
      k: toNum(raw.k),
      alb: toNum(raw.alb),
      lac: toNum(raw.lac),
      be: toNum(raw.be),
    };

    const required = [
      ['ph', 'pH'],
      ['paco2', 'PaCO₂'],
      ['pao2', 'PaO₂'],
      ['hco3', 'HCO₃⁻'],
    ];
    for (const [key, label] of required) {
      if (data[key] === null) {
        errors.push(`请填写 ${label}`);
      } else if (data[key] < RANGES[key].hardMin || data[key] > RANGES[key].hardMax) {
        errors.push(`${label} 数值超出合理生理范围 (${RANGES[key].hardMin}–${RANGES[key].hardMax})`);
      }
    }

    if (data.fio2Raw !== null && data.fio2 === null) {
      errors.push('FiO₂ 请输入 21–100（%）或 0.21–1.00（小数）');
    }

    const optionals = [
      ['sao2', 'SaO₂'],
      ['hb', '血红蛋白 Hb'],
      ['na', 'Na⁺'],
      ['cl', 'Cl⁻'],
      ['k', 'K⁺'],
      ['alb', '白蛋白 Alb'],
      ['lac', '乳酸 Lac'],
      ['be', '碱剩余 BE'],
      ['age', '年龄'],
    ];
    for (const [key, label] of optionals) {
      if (data[key] !== null && (data[key] < RANGES[key].hardMin || data[key] > RANGES[key].hardMax)) {
        errors.push(`${label} 数值超出合理范围 (${RANGES[key].hardMin}–${RANGES[key].hardMax})`);
      }
    }

    return { valid: errors.length === 0, errors, data };
  }

  /**
   * 2. Henderson-Hasselbalch 内部一致性检验
   */
  function checkConsistency(ph, paco2, hco3) {
    const expectedH = (24 * paco2) / hco3;
    const expectedPh = 6.1 + Math.log10(hco3 / (0.03 * paco2));
    const diffPh = Math.abs(ph - expectedPh);
    return {
      consistent: diffPh <= 0.05,
      expectedPh: round(expectedPh, 2),
      expectedH: round(expectedH, 1),
      diffPh: round(diffPh, 2),
      message:
        diffPh <= 0.05
          ? `内部一致性通过（推算理论 pH ${round(expectedPh, 2)}，与实测相差 ${round(diffPh, 2)}）`
          : `数值可能存在录入误差：按 PaCO₂ 与 HCO₃⁻ 推算理论 pH 约为 ${round(expectedPh, 2)}（与实测 ${ph} 相差 ${round(diffPh, 2)}），请核对血气报告单`,
    };
  }

  /**
   * 3. 呼吸衰竭与氧合/氧输送评估
   */
  function analyzeRespiratory(data) {
    const { pao2, paco2, fio2, sao2, hb, age } = data;
    const isOnOxygen = fio2 !== null && fio2 > 0.215;
    const effectiveFiO2 = fio2 !== null ? fio2 : 0.21;
    const pfRatio = round(pao2 / effectiveFiO2, 0);
    const pao2Alveolar = effectiveFiO2 * 713 - paco2 / 0.8;
    const aaGradient = round(pao2Alveolar - pao2, 1);
    const expectedAaUpper = age !== null ? round(age / 4 + 4, 1) : 15;

    let cao2 = null;
    if (hb !== null && sao2 !== null) {
      // Hb (g/L) -> g/dL (/10)
      cao2 = round(1.34 * (hb / 10) * (sao2 / 100) + 0.0031 * pao2, 1);
    }

    let failureType = '无呼吸衰竭';
    let severity = 'normal'; // 'normal' | 'warn' | 'danger'
    let summaryDetail = '';
    const notes = [];

    if (!isOnOxygen) {
      // 呼吸空气（FiO2 = 21%）经典呼衰判定标准
      if (pao2 < 60 && paco2 > 50) {
        failureType = 'II 型呼吸衰竭';
        severity = 'danger';
        summaryDetail = `低氧血症合并高碳酸血症（PaO₂ ${pao2} < 60 mmHg，PaCO₂ ${paco2} > 50 mmHg），提示肺泡通气不足伴换气障碍。`;
      } else if (pao2 < 60 && paco2 <= 50) {
        failureType = 'I 型呼吸衰竭';
        severity = 'danger';
        summaryDetail = `低氧性呼吸衰竭（PaO₂ ${pao2} < 60 mmHg，PaCO₂ ${paco2} ≤ 50 mmHg），主要为换气功能障碍（V/Q 失调、分流或弥散障碍）。`;
      } else if (pao2 >= 60 && paco2 > 50) {
        failureType = '高碳酸血症（警惕 II 型呼衰）';
        severity = 'warn';
        summaryDetail = `PaO₂ ≥ 60 mmHg 但存在明显 CO₂ 潴留（PaCO₂ ${paco2} > 50 mmHg），提示肺泡通气不足。`;
      } else if (pao2 >= 60 && pao2 < 80) {
        failureType = '轻度低氧血症（未达呼衰）';
        severity = 'warn';
        summaryDetail = `PaO₂ ${pao2} mmHg（60–80 mmHg 之间），低于正常参考值但未达呼吸衰竭诊断标准。`;
      } else {
        failureType = '无呼吸衰竭';
        severity = 'normal';
        summaryDetail = `呼吸空气条件下氧合与通气基本正常（PaO₂ ${pao2} mmHg，PaCO₂ ${paco2} mmHg）。`;
      }
    } else {
      // 吸氧/机械通气条件（FiO2 > 21%）
      const fio2Pct = round(effectiveFiO2 * 100, 0);
      let pfGrade = '';
      if (pfRatio <= 100) {
        pfGrade = '重度氧合障碍（P/F ≤ 100，ARDS 重度参考区间）';
      } else if (pfRatio <= 200) {
        pfGrade = '中度氧合障碍（100 < P/F ≤ 200，ARDS 中度参考区间）';
      } else if (pfRatio < 300) {
        pfGrade = '轻度氧合障碍（200 < P/F < 300，ARDS 轻度参考区间）';
      } else {
        pfGrade = '氧合指数正常（P/F ≥ 300）';
      }

      if (paco2 > 50) {
        if (pao2 < 60 || pfRatio < 300) {
          failureType = 'II 型呼吸衰竭（吸氧中）';
          severity = 'danger';
          summaryDetail = `吸氧条件下（FiO₂ ${fio2Pct}%）仍伴 CO₂ 潴留（PaCO₂ ${paco2} > 50 mmHg）及氧合受损（P/F ${pfRatio} mmHg，${pfGrade}）。`;
        } else {
          failureType = 'II 型呼吸衰竭（吸氧纠正低氧）';
          severity = 'warn';
          summaryDetail = `吸氧条件下（FiO₂ ${fio2Pct}%）PaO₂ 已纠正（P/F ${pfRatio} mmHg），但存在高碳酸血症（PaCO₂ ${paco2} > 50 mmHg）。`;
        }
      } else if (pao2 < 60 || pfRatio < 300) {
        failureType = 'I 型呼吸衰竭（吸氧中）';
        severity = pfRatio <= 200 || pao2 < 60 ? 'danger' : 'warn';
        summaryDetail = `吸氧条件下（FiO₂ ${fio2Pct}%）P/F = ${pfRatio} mmHg，${pfGrade}，且无 CO₂ 潴留（PaCO₂ ${paco2} ≤ 50 mmHg）。`;
      } else {
        failureType = '吸氧下氧合与通气良好';
        severity = 'normal';
        summaryDetail = `FiO₂ ${fio2Pct}% 下氧合指数 ${pfRatio} mmHg（≥ 300），无高碳酸血症。`;
      }
    }

    // A-aDO2 解读
    if (aaGradient !== null) {
      if (!isOnOxygen) {
        if (aaGradient > expectedAaUpper) {
          notes.push(`A-aDO₂ 升高（${aaGradient} mmHg，预计正常上限 ≤ ${expectedAaUpper} mmHg），提示存在肺内换气障碍（分流/V-Q 失调/弥散障碍）。`);
        } else if (aaGradient >= 0) {
          notes.push(`A-aDO₂ 正常（${aaGradient} mmHg，参考上限 ≤ ${expectedAaUpper} mmHg）${pao2 < 80 ? '，若伴低氧多提示单纯肺泡通气不足' : ''}。`);
        }
      } else {
        notes.push(`吸氧下估算 A-aDO₂ 为 ${aaGradient} mmHg（高 FiO₂ 时正常上限会相应增宽，临床优先参考 P/F 指数 ${pfRatio} mmHg）。`);
      }
    }

    // CaO2 解读
    if (cao2 !== null) {
      if (cao2 < 16) {
        notes.push(`动脉血氧含量 CaO₂ 偏低（${cao2} mL/dL，正常 16–20 mL/dL），注意排查贫血（Hb ${hb} g/L）或低氧饱和度对组织氧输送的影响。`);
      } else {
        notes.push(`动脉血氧含量 CaO₂ 为 ${cao2} mL/dL（正常参考 16–20 mL/dL）。`);
      }
    }

    return {
      failureType,
      severity,
      summaryDetail,
      isOnOxygen,
      effectiveFiO2,
      pfRatio,
      aaGradient,
      expectedAaUpper,
      cao2,
      notes,
    };
  }

  /**
   * 4. 酸碱平衡六步法分析
   */
  function analyzeAcidBase(data) {
    const { ph, paco2, hco3, acuity, na, cl, alb, lac, be, k } = data;
    const steps = [];
    const disorders = []; // 最终识别出的所有酸碱失衡条目
    let severity = 'normal';

    // --- Step 1: pH 状态 ---
    let phStatus = 'normal';
    let phText = '';
    if (ph < 7.35) {
      phStatus = 'acidemia';
      phText = `酸血症（pH ${ph} < 7.35）`;
      severity = ph < 7.20 ? 'danger' : 'warn';
    } else if (ph > 7.45) {
      phStatus = 'alkalemia';
      phText = `碱血症（pH ${ph} > 7.45）`;
      severity = ph > 7.55 ? 'danger' : 'warn';
    } else {
      phStatus = 'normal';
      phText = `pH 在正常范围（${ph}，参考 7.35–7.45），仍需结合 PaCO₂、HCO₃⁻ 与 AG 排查代偿性或混合性失衡`;
    }
    steps.push({ step: '第 1 步 · 看 pH', content: phText });

    // --- Step 2: 判定原发失衡 ---
    let primary = 'none'; // 'met_acid' | 'met_alk' | 'resp_acid' | 'resp_alk' | 'mixed_acid' | 'mixed_alk' | 'none'
    let primaryDesc = '';
    let compensatedNote = '';

    if (phStatus === 'acidemia') {
      if (paco2 > 45 && hco3 < 22) {
        primary = 'mixed_acid';
        primaryDesc = 'PaCO₂ 升高且 HCO₃⁻ 降低，直接判定为原发混合性酸中毒（呼吸性酸中毒合并代谢性酸中毒）';
      } else if (paco2 > 45) {
        primary = 'resp_acid';
        primaryDesc = `pH 降低伴 PaCO₂ 升高（${paco2} > 45 mmHg），原发为呼吸性酸中毒`;
      } else if (hco3 < 22) {
        primary = 'met_acid';
        primaryDesc = `pH 降低伴 HCO₃⁻ 降低（${hco3} < 22 mmol/L），原发为代谢性酸中毒`;
      } else {
        primary = 'met_acid';
        primaryDesc = 'pH 轻度降低但 PaCO₂ 与 HCO₃⁻ 仍在临界范围，倾向轻度代谢性或呼吸性酸中毒，请核对数值一致性';
      }
    } else if (phStatus === 'alkalemia') {
      if (paco2 < 35 && hco3 > 26) {
        primary = 'mixed_alk';
        primaryDesc = 'PaCO₂ 降低且 HCO₃⁻ 升高，直接判定为原发混合性碱中毒（呼吸性碱中毒合并代谢性碱中毒）';
      } else if (paco2 < 35) {
        primary = 'resp_alk';
        primaryDesc = `pH 升高伴 PaCO₂ 降低（${paco2} < 35 mmHg），原发为呼吸性碱中毒`;
      } else if (hco3 > 26) {
        primary = 'met_alk';
        primaryDesc = `pH 升高伴 HCO₃⁻ 升高（${hco3} > 26 mmol/L），原发为代谢性碱中毒`;
      } else {
        primary = 'met_alk';
        primaryDesc = 'pH 轻度升高但 PaCO₂ 与 HCO₃⁻ 处于临界范围，请核对数值一致性';
      }
    } else {
      // pH 正常 (7.35 - 7.45)
      if (paco2 >= 35 && paco2 <= 45 && hco3 >= 22 && hco3 <= 26) {
        primary = 'none';
        primaryDesc = 'pH、PaCO₂、HCO₃⁻ 均在正常参考范围内（若存在高 AG，仍可能为隐匿性混合酸碱失衡）';
      } else if (paco2 > 45 && hco3 > 26) {
        severity = 'warn';
        if (ph <= 7.40) {
          primary = 'resp_acid';
          primaryDesc = `pH 偏酸侧（${ph}）且 PaCO₂ 升高、HCO₃⁻ 升高，考虑慢性呼吸性酸中毒（代偿性）或呼酸合并代碱`;
        } else {
          primary = 'met_alk';
          primaryDesc = `pH 偏碱侧（${ph}）且 HCO₃⁻ 升高、PaCO₂ 升高，考虑代谢性碱中毒（代偿性）或代碱合并呼酸`;
        }
        compensatedNote = 'pH 正常但双指标反向偏移，生理代偿极少完全纠正 pH，需重点警惕混合性失衡。';
      } else if (paco2 < 35 && hco3 < 22) {
        severity = 'warn';
        if (ph <= 7.40) {
          primary = 'met_acid';
          primaryDesc = `pH 偏酸侧（${ph}）且 HCO₃⁻ 降低、PaCO₂ 降低，考虑代谢性酸中毒（代偿性）或代酸合并呼碱`;
        } else {
          primary = 'resp_alk';
          primaryDesc = `pH 偏碱侧（${ph}）且 PaCO₂ 降低、HCO₃⁻ 降低，考虑慢性呼吸性碱中毒（代偿性）或呼碱合并代酸`;
        }
        compensatedNote = 'pH 正常但双指标同向降低，需结合代偿公式区分充分代偿还是混合性失衡。';
      } else if (paco2 > 45) {
        severity = 'warn';
        primary = 'resp_acid';
        primaryDesc = `pH 尚在正常范围但 PaCO₂ 升高（${paco2} > 45 mmHg），提示轻度呼吸性酸中毒`;
      } else if (paco2 < 35) {
        severity = 'warn';
        primary = 'resp_alk';
        primaryDesc = `pH 尚在正常范围但 PaCO₂ 降低（${paco2} < 35 mmHg），提示轻度呼吸性碱中毒`;
      } else if (hco3 < 22) {
        severity = 'warn';
        primary = 'met_acid';
        primaryDesc = `pH 尚在正常范围但 HCO₃⁻ 降低（${hco3} < 22 mmol/L），提示轻度代谢性酸中毒`;
      } else if (hco3 > 26) {
        severity = 'warn';
        primary = 'met_alk';
        primaryDesc = `pH 尚在正常范围但 HCO₃⁻ 升高（${hco3} > 26 mmol/L），提示轻度代谢性碱中毒`;
      }
    }
    steps.push({ step: '第 2 步 · 判原发', content: primaryDesc });

    // --- Step 3: 代偿公式计算 ---
    let compStepText = '';
    const hasRespAcid = () => disorders.some((d) => d.code === 'resp_acid');
    const hasRespAlk = () => disorders.some((d) => d.code === 'resp_alk');
    const hasMetAcid = () => disorders.some((d) => d.code === 'met_acid');
    const hasMetAlk = () => disorders.some((d) => d.code === 'met_alk');

    function addDisorder(code, label, role) {
      if (!disorders.some((d) => d.code === code)) {
        disorders.push({ code, label, role });
      }
    }

    if (primary === 'mixed_acid') {
      addDisorder('resp_acid', '呼吸性酸中毒', '原发');
      addDisorder('met_acid', '代谢性酸中毒', '原发');
      compStepText = 'PaCO₂ 升高与 HCO₃⁻ 降低同时指向酸中毒，已构成二重混合性酸中毒，无需再套用单纯代偿公式。';
    } else if (primary === 'mixed_alk') {
      addDisorder('resp_alk', '呼吸性碱中毒', '原发');
      addDisorder('met_alk', '代谢性碱中毒', '原发');
      compStepText = 'PaCO₂ 降低与 HCO₃⁻ 升高同时指向碱中毒，已构成二重混合性碱中毒，无需再套用单纯代偿公式。';
    } else if (primary === 'met_acid') {
      addDisorder('met_acid', '代谢性酸中毒', '原发');
      const expCenter = 1.5 * hco3 + 8;
      const expLow = round(expCenter - 2, 1);
      const expHigh = round(expCenter + 2, 1);
      if (paco2 > expHigh) {
        addDisorder('resp_acid', '呼吸性酸中毒', '合并');
        compStepText = `Winter 公式：预计 PaCO₂ = 1.5×${hco3} + 8 ± 2 = ${expLow}–${expHigh} mmHg；实测 ${paco2} > ${expHigh} mmHg，提示代偿不足，合并呼吸性酸中毒。`;
      } else if (paco2 < expLow) {
        addDisorder('resp_alk', '呼吸性碱中毒', '合并');
        compStepText = `Winter 公式：预计 PaCO₂ = 1.5×${hco3} + 8 ± 2 = ${expLow}–${expHigh} mmHg；实测 ${paco2} < ${expLow} mmHg，提示过度通气，合并呼吸性碱中毒。`;
      } else {
        compStepText = `Winter 公式：预计 PaCO₂ = 1.5×${hco3} + 8 ± 2 = ${expLow}–${expHigh} mmHg；实测 ${paco2} mmHg 落在代偿区间内，呼吸代偿充分。`;
      }
    } else if (primary === 'met_alk') {
      addDisorder('met_alk', '代谢性碱中毒', '原发');
      const expCenter = 40 + 0.7 * (hco3 - 24);
      const expLow = round(expCenter - 5, 1);
      const expHigh = round(expCenter + 5, 1);
      if (paco2 > expHigh) {
        addDisorder('resp_acid', '呼吸性酸中毒', '合并');
        compStepText = `预计 PaCO₂ = 40 + 0.7×(${hco3}−24) ± 5 = ${expLow}–${expHigh} mmHg；实测 ${paco2} > ${expHigh} mmHg，合并呼吸性酸中毒。`;
      } else if (paco2 < expLow) {
        addDisorder('resp_alk', '呼吸性碱中毒', '合并');
        compStepText = `预计 PaCO₂ = 40 + 0.7×(${hco3}−24) ± 5 = ${expLow}–${expHigh} mmHg；实测 ${paco2} < ${expLow} mmHg，合并呼吸性碱中毒。`;
      } else {
        compStepText = `预计 PaCO₂ = 40 + 0.7×(${hco3}−24) ± 5 = ${expLow}–${expHigh} mmHg；实测 ${paco2} mmHg 落在预期代偿范围内。`;
      }
    } else if (primary === 'resp_acid') {
      const delta = paco2 - 40;
      const acuteCenter = 24 + 0.1 * delta;
      const acuteLow = round(acuteCenter - 1.5, 1);
      const acuteHigh = round(acuteCenter + 1.5, 1);
      const chronicCenter = 24 + 0.35 * delta;
      const chronicLow = round(chronicCenter - 5.58, 1);
      const chronicHigh = round(chronicCenter + 5.58, 1);

      const evalBand = (low, high, label) => {
        if (hco3 > high) return { status: 'met_alk', text: `${label}预计 HCO₃⁻ ${low}–${high} mmol/L，实测 ${hco3} 偏高 → 合并代谢性碱中毒` };
        if (hco3 < low) return { status: 'met_acid', text: `${label}预计 HCO₃⁻ ${low}–${high} mmol/L，实测 ${hco3} 偏低 → 合并代谢性酸中毒` };
        return { status: 'comp', text: `${label}预计 HCO₃⁻ ${low}–${high} mmol/L，实测 ${hco3} 落在代偿范围内` };
      };

      const acuteRes = evalBand(acuteLow, acuteHigh, '急性');
      const chronicRes = evalBand(chronicLow, chronicHigh, '慢性');

      if (acuity === 'acute') {
        addDisorder('resp_acid', '急性呼吸性酸中毒', '原发');
        if (acuteRes.status === 'met_alk') addDisorder('met_alk', '代谢性碱中毒', '合并');
        if (acuteRes.status === 'met_acid') addDisorder('met_acid', '代谢性酸中毒', '合并');
        compStepText = acuteRes.text + '。';
      } else if (acuity === 'chronic') {
        addDisorder('resp_acid', '慢性呼吸性酸中毒', '原发');
        if (chronicRes.status === 'met_alk') addDisorder('met_alk', '代谢性碱中毒', '合并');
        if (chronicRes.status === 'met_acid') addDisorder('met_acid', '代谢性酸中毒', '合并');
        compStepText = chronicRes.text + '。';
      } else {
        // 自动模式：根据实测更贴合急性还是慢性给出主判定，同时列出两套结果
        if (hco3 > chronicHigh) {
          addDisorder('resp_acid', '呼吸性酸中毒', '原发');
          addDisorder('met_alk', '代谢性碱中毒', '合并');
        } else if (hco3 < acuteLow) {
          addDisorder('resp_acid', '呼吸性酸中毒', '原发');
          addDisorder('met_acid', '代谢性酸中毒', '合并');
        } else if (hco3 >= acuteLow && hco3 <= acuteHigh) {
          addDisorder('resp_acid', '呼吸性酸中毒（倾向急性）', '原发');
        } else if (hco3 >= chronicLow && hco3 <= chronicHigh) {
          addDisorder('resp_acid', '呼吸性酸中毒（倾向慢性代偿）', '原发');
        } else {
          addDisorder('resp_acid', '呼吸性酸中毒', '原发');
        }
        compStepText = `${acuteRes.text}；${chronicRes.text}。（可在上方切换「急性/慢性」进一步锁定）`;
      }
    } else if (primary === 'resp_alk') {
      const delta = 40 - paco2;
      const acuteCenter = 24 - 0.2 * delta;
      const acuteLow = round(acuteCenter - 2.5, 1);
      const acuteHigh = round(acuteCenter + 2.5, 1);
      const chronicCenter = 24 - 0.45 * delta;
      const chronicLow = round(chronicCenter - 2.5, 1);
      const chronicHigh = round(chronicCenter + 2.5, 1);

      const evalBand = (low, high, label) => {
        if (hco3 > high) return { status: 'met_alk', text: `${label}预计 HCO₃⁻ ${low}–${high} mmol/L，实测 ${hco3} 偏高 → 合并代谢性碱中毒` };
        if (hco3 < low) return { status: 'met_acid', text: `${label}预计 HCO₃⁻ ${low}–${high} mmol/L，实测 ${hco3} 偏低 → 合并代谢性酸中毒` };
        return { status: 'comp', text: `${label}预计 HCO₃⁻ ${low}–${high} mmol/L，实测 ${hco3} 落在代偿范围内` };
      };

      const acuteRes = evalBand(acuteLow, acuteHigh, '急性');
      const chronicRes = evalBand(chronicLow, chronicHigh, '慢性');

      if (acuity === 'acute') {
        addDisorder('resp_alk', '急性呼吸性碱中毒', '原发');
        if (acuteRes.status === 'met_alk') addDisorder('met_alk', '代谢性碱中毒', '合并');
        if (acuteRes.status === 'met_acid') addDisorder('met_acid', '代谢性酸中毒', '合并');
        compStepText = acuteRes.text + '。';
      } else if (acuity === 'chronic') {
        addDisorder('resp_alk', '慢性呼吸性碱中毒', '原发');
        if (chronicRes.status === 'met_alk') addDisorder('met_alk', '代谢性碱中毒', '合并');
        if (chronicRes.status === 'met_acid') addDisorder('met_acid', '代谢性酸中毒', '合并');
        compStepText = chronicRes.text + '。';
      } else {
        if (hco3 > acuteHigh) {
          addDisorder('resp_alk', '呼吸性碱中毒', '原发');
          addDisorder('met_alk', '代谢性碱中毒', '合并');
        } else if (hco3 < chronicLow) {
          addDisorder('resp_alk', '呼吸性碱中毒', '原发');
          addDisorder('met_acid', '代谢性酸中毒', '合并');
        } else if (hco3 >= acuteLow && hco3 <= acuteHigh) {
          addDisorder('resp_alk', '呼吸性碱中毒（倾向急性）', '原发');
        } else if (hco3 >= chronicLow && hco3 <= chronicHigh) {
          addDisorder('resp_alk', '呼吸性碱中毒（倾向慢性代偿）', '原发');
        } else {
          addDisorder('resp_alk', '呼吸性碱中毒', '原发');
        }
        compStepText = `${acuteRes.text}；${chronicRes.text}。（可在上方切换「急性/慢性」进一步锁定）`;
      }
    } else {
      compStepText = '基础酸碱参数正常，无需代偿公式计算。';
    }

    if (compensatedNote) {
      compStepText += ' ' + compensatedNote;
    }
    steps.push({ step: '第 3 步 · 算代偿', content: compStepText });

    // --- Step 4 & 5: 阴离子间隙 (AG) 与潜在 HCO3- ---
    let ag = null;
    let correctedAg = null;
    let effectiveAg = null;
    let deltaAg = null;
    let potentialHco3 = null;
    let agType = null; // 'high' | 'normal' | 'low'

    if (na !== null && cl !== null) {
      ag = round(na - cl - hco3, 1);
      if (alb !== null) {
        correctedAg = round(ag + 0.25 * (40 - alb), 1);
        effectiveAg = correctedAg;
      } else {
        effectiveAg = ag;
      }

      if (effectiveAg > 16) {
        agType = 'high';
        if (severity === 'normal') severity = 'warn';
        deltaAg = round(effectiveAg - 12, 1);
        potentialHco3 = round(hco3 + deltaAg, 1);

        // 更新或补充高 AG 代谢性酸中毒
        const existingMetAcid = disorders.find((d) => d.code === 'met_acid');
        if (existingMetAcid) {
          existingMetAcid.label = '高 AG 代谢性酸中毒';
        } else {
          addDisorder('met_acid', '高 AG 代谢性酸中毒', '隐匿/合并');
        }

        let agText =
          alb !== null
            ? `实测 AG = ${ag}，白蛋白校正 AG = ${correctedAg} mmol/L（> 16），提示存在高 AG 代谢性酸中毒。`
            : `AG = ${ag} mmol/L（> 16），提示存在高 AG 代谢性酸中毒（未填白蛋白，低白蛋白血症可掩盖高 AG）。`;
        steps.push({ step: '第 4 步 · 算 AG', content: agText });

        let potText = `潜在 HCO₃⁻ = 实测 HCO₃⁻(${hco3}) + ΔAG(${deltaAg}) = ${potentialHco3} mmol/L（参考 22–26）：`;
        if (potentialHco3 > 26) {
          addDisorder('met_alk', '代谢性碱中毒', '合并');
          potText += '潜在 HCO₃⁻ > 26，提示同时合并代谢性碱中毒。';
        } else if (potentialHco3 < 22) {
          addDisorder('normal_ag_met_acid', '正常 AG（高氯性）代谢性酸中毒', '合并');
          potText += '潜在 HCO₃⁻ < 22，提示同时合并正常 AG（高氯性）代谢性酸中毒。';
        } else {
          potText += '潜在 HCO₃⁻ 在正常范围，代谢侧以单纯高 AG 代谢性酸中毒为主。';
        }
        steps.push({ step: '第 5 步 · 算潜在 HCO₃⁻', content: potText });
      } else {
        agType = effectiveAg < 8 ? 'low' : 'normal';
        const existingMetAcid = disorders.find((d) => d.code === 'met_acid');
        if (existingMetAcid) {
          existingMetAcid.label = '正常 AG（高氯性）代谢性酸中毒';
        }
        const agText =
          alb !== null
            ? `实测 AG = ${ag}，白蛋白校正 AG = ${correctedAg} mmol/L（正常 8–16）${existingMetAcid ? '，符合正常 AG（高氯性）代谢性酸中毒' : ''}。`
            : `AG = ${ag} mmol/L（正常 8–16）${existingMetAcid ? '，符合正常 AG（高氯性）代谢性酸中毒' : ''}。`;
        steps.push({ step: '第 4 步 · 算 AG', content: agText });
      }
    } else {
      steps.push({
        step: '第 4 步 · 算 AG',
        content: '未填写 Na⁺ / Cl⁻，暂未计算阴离子间隙（补充后可识别高 AG 代酸与三重酸碱失衡）。',
      });
    }

    // --- Step 6: 重症附加指标（Lac / BE / K+） ---
    const icuAlerts = [];
    if (lac !== null) {
      if (lac >= 4.0) {
        severity = 'danger';
        icuAlerts.push({
          level: 'danger',
          title: `显著高乳酸血症（Lac ${lac} mmol/L）`,
          detail: '乳酸 ≥ 4.0 mmol/L，高度提示组织低灌注/休克或乳酸酸中毒，建议立即评估循环与灌注状态。',
        });
      } else if (lac >= 2.0) {
        if (severity === 'normal') severity = 'warn';
        icuAlerts.push({
          level: 'warn',
          title: `高乳酸血症（Lac ${lac} mmol/L）`,
          detail: '乳酸处于 2.0–3.9 mmol/L，提示存在早期组织缺氧、灌注不足或清除障碍，需动态复查。',
        });
      } else {
        icuAlerts.push({
          level: 'normal',
          title: `乳酸正常（Lac ${lac} mmol/L）`,
          detail: '处于正常参考范围（< 2.0 mmol/L）。',
        });
      }
    }

    if (be !== null) {
      if (be < -3) {
        icuAlerts.push({
          level: be < -10 ? 'danger' : 'warn',
          title: `碱缺失（BE ${be} mmol/L）`,
          detail: 'BE < -3 mmol/L，进一步佐证存在代谢性酸中毒成分。',
        });
      } else if (be > 3) {
        icuAlerts.push({
          level: be > 10 ? 'danger' : 'warn',
          title: `碱剩余增高（BE +${be} mmol/L）`,
          detail: 'BE > +3 mmol/L，进一步佐证存在代谢性碱中毒成分。',
        });
      } else {
        icuAlerts.push({
          level: 'normal',
          title: `BE 正常（${be > 0 ? '+' + be : be} mmol/L）`,
          detail: '处于正常参考范围（-3 ~ +3 mmol/L）。',
        });
      }
    }

    if (k !== null) {
      if (k > 5.5) {
        severity = k >= 6.5 ? 'danger' : severity === 'normal' ? 'warn' : severity;
        icuAlerts.push({
          level: k >= 6.5 ? 'danger' : 'warn',
          title: `高钾血症（K⁺ ${k} mmol/L）`,
          detail: '注意警惕心律失常风险；酸中毒可致细胞内钾外移，纠正酸中毒过程中需监测血钾回落。',
        });
      } else if (k < 3.5) {
        severity = k < 2.8 ? 'danger' : severity === 'normal' ? 'warn' : severity;
        icuAlerts.push({
          level: k < 2.8 ? 'danger' : 'warn',
          title: `低钾血症（K⁺ ${k} mmol/L）`,
          detail: '低钾常伴随或维持代谢性碱中毒，碱中毒亦可促钾入细胞，建议及时补钾并关注心电监护。',
        });
      } else {
        icuAlerts.push({
          level: 'normal',
          title: `血钾正常（K⁺ ${k} mmol/L）`,
          detail: '处于正常参考范围（3.5–5.5 mmol/L）。',
        });
      }
    }

    // 生成最终酸碱诊断标题
    let diagnosisTitle = '酸碱平衡基本正常';
    let disorderCategory = '正常';
    if (disorders.length === 1) {
      diagnosisTitle = disorders[0].label;
      disorderCategory = '单纯性酸碱失衡';
    } else if (disorders.length === 2) {
      diagnosisTitle = `${disorders[0].label} 合并 ${disorders[1].label}`;
      disorderCategory = '二重混合性酸碱失衡';
      if (severity === 'normal') severity = 'warn';
    } else if (disorders.length >= 3) {
      diagnosisTitle = disorders.map((d) => d.label).join(' + ');
      disorderCategory = '三重酸碱失衡';
      severity = 'danger';
    }

    // 单独归纳呼吸性与代谢性状态，直接回应临床快速扫视需求
    const respDisorders = disorders.filter((d) => d.code === 'resp_acid' || d.code === 'resp_alk');
    const metDisorders = disorders.filter(
      (d) => d.code === 'met_acid' || d.code === 'met_alk' || d.code === 'normal_ag_met_acid'
    );

    const respiratoryAcidBase =
      respDisorders.length > 0 ? respDisorders.map((d) => d.label).join(' / ') : '无原发呼吸性酸碱失衡';
    const metabolicAcidBase =
      metDisorders.length > 0 ? metDisorders.map((d) => d.label).join(' + ') : '无原发代谢性酸碱失衡';

    return {
      diagnosisTitle,
      disorderCategory,
      severity,
      phStatus,
      respiratoryAcidBase,
      metabolicAcidBase,
      disorders,
      ag,
      correctedAg,
      effectiveAg,
      deltaAg,
      potentialHco3,
      agType,
      steps,
      icuAlerts,
    };
  }

  /**
   * 5. 生成适合病历/微信粘贴的纯文本摘要
   */
  function formatReportText(input, result) {
    const { data } = input;
    const { consistency, respiratory, acidBase } = result;
    const lines = [];
    lines.push('【血气分析判读摘要】');

    const baseParts = [
      `pH ${data.ph}`,
      `PaCO₂ ${data.paco2} mmHg`,
      `PaO₂ ${data.pao2} mmHg`,
      `HCO₃⁻ ${data.hco3} mmol/L`,
    ];
    if (data.fio2 !== null) baseParts.push(`FiO₂ ${round(data.fio2 * 100, 0)}%`);
    if (data.be !== null) baseParts.push(`BE ${data.be > 0 ? '+' + data.be : data.be} mmol/L`);
    if (data.lac !== null) baseParts.push(`Lac ${data.lac} mmol/L`);
    if (data.na !== null) baseParts.push(`Na⁺ ${data.na}`);
    if (data.cl !== null) baseParts.push(`Cl⁻ ${data.cl}`);
    if (data.k !== null) baseParts.push(`K⁺ ${data.k}`);
    if (data.alb !== null) baseParts.push(`Alb ${data.alb} g/L`);
    lines.push(`检验值：${baseParts.join('，')}`);

    lines.push(`1. 呼吸衰竭/氧合：${respiratory.failureType}（P/F = ${respiratory.pfRatio} mmHg${respiratory.aaGradient !== null ? `，A-aDO₂ = ${respiratory.aaGradient} mmHg` : ''}${respiratory.cao2 !== null ? `，CaO₂ = ${respiratory.cao2} mL/dL` : ''}）`);
    lines.push(`2. 酸碱失衡结论：${acidBase.diagnosisTitle}（${acidBase.disorderCategory}）`);
    lines.push(`   - 呼吸性：${acidBase.respiratoryAcidBase}`);
    lines.push(`   - 代谢性：${acidBase.metabolicAcidBase}`);

    if (acidBase.effectiveAg !== null) {
      const agStr =
        acidBase.correctedAg !== null
          ? `AG ${acidBase.ag} / 校正AG ${acidBase.correctedAg} mmol/L`
          : `AG ${acidBase.ag} mmol/L`;
      const potStr = acidBase.potentialHco3 !== null ? `，潜在 HCO₃⁻ ${acidBase.potentialHco3} mmol/L` : '';
      lines.push(`3. 阴离子间隙：${agStr}${potStr}`);
    }

    if (acidBase.icuAlerts.length > 0) {
      const alertStrs = acidBase.icuAlerts.map((a) => a.title);
      lines.push(`4. 重症指标提示：${alertStrs.join('；')}`);
    }

    if (!consistency.consistent) {
      lines.push(`※ 注意：${consistency.message}`);
    }
    lines.push('（仅供临床辅助参考，请结合病史及动态复查综合判断）');
    return lines.join('\n');
  }

  /**
   * 主入口：执行完整血气分析
   */
  function analyze(rawInput) {
    const validation = validateInput(rawInput);
    if (!validation.valid) {
      return { ok: false, errors: validation.errors };
    }
    const { data } = validation;
    const consistency = checkConsistency(data.ph, data.paco2, data.hco3);
    const respiratory = analyzeRespiratory(data);
    const acidBase = analyzeAcidBase(data);
    const reportText = formatReportText(validation, { consistency, respiratory, acidBase });

    return {
      ok: true,
      input: data,
      consistency,
      respiratory,
      acidBase,
      reportText,
    };
  }

  // 内置典型教学与临床测试用例
  const SAMPLE_CASES = [
    {
      id: 'copd-ii',
      name: 'COPD 急性加重（II型呼衰）',
      desc: '慢性呼酸合并低氧，FiO₂ 29% 鼻导管吸氧',
      values: {
        ph: 7.28,
        paco2: 68,
        pao2: 56,
        hco3: 31,
        acuity: 'chronic',
        fio2: 29,
        sao2: 87,
        hb: 145,
        na: 138,
        cl: 96,
        k: 4.3,
        alb: 36,
        lac: 1.4,
        be: 3.5,
        age: 72,
      },
    },
    {
      id: 'ards-i',
      name: '重症肺炎 / ARDS（I型呼衰）',
      desc: '高浓度吸氧下严重低氧 + 急性呼碱',
      values: {
        ph: 7.49,
        paco2: 28,
        pao2: 68,
        hco3: 21,
        acuity: 'acute',
        fio2: 60,
        sao2: 93,
        hb: 110,
        na: 140,
        cl: 105,
        k: 3.6,
        alb: 28,
        lac: 2.6,
        be: -1.5,
        age: 58,
      },
    },
    {
      id: 'sepsis-lactate',
      name: '脓毒性休克（高AG代酸）',
      desc: '高乳酸血症 + 低白蛋白 + Winter 公式代偿',
      values: {
        ph: 7.22,
        paco2: 25,
        pao2: 88,
        hco3: 10,
        acuity: 'acute',
        fio2: 40,
        sao2: 96,
        hb: 92,
        na: 136,
        cl: 102,
        k: 5.8,
        alb: 24,
        lac: 6.4,
        be: -16.5,
        age: 65,
      },
    },
    {
      id: 'triple-disorder',
      name: '三重酸碱失衡（ICU 复杂病例）',
      desc: '高AG代酸 + 代谢性碱中毒 + 呼吸性酸中毒',
      values: {
        ph: 7.31,
        paco2: 52,
        pao2: 64,
        hco3: 25,
        acuity: 'acute',
        fio2: 35,
        sao2: 91,
        hb: 108,
        na: 142,
        cl: 92,
        k: 3.1,
        alb: 30,
        lac: 4.8,
        be: -1.0,
        age: 68,
      },
    },
    {
      id: 'dka-met-acid',
      name: 'DKA 合并呼酸（二重酸中毒）',
      desc: '严重代酸伴呼吸肌疲劳、CO₂ 潴留',
      values: {
        ph: 7.12,
        paco2: 38,
        pao2: 78,
        hco3: 12,
        acuity: 'acute',
        fio2: 21,
        sao2: 94,
        hb: 135,
        na: 134,
        cl: 96,
        k: 5.9,
        alb: 38,
        lac: 3.1,
        be: -15.0,
        age: 34,
      },
    },
  ];

  return {
    RANGES,
    SAMPLE_CASES,
    analyze,
    validateInput,
    checkConsistency,
    normalizeFiO2,
  };
});
