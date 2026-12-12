/**
 * 重症氧输送/氧消耗 & 呼吸力学计算引擎 (ICU Physiology Engine)
 * 纯函数实现，无 DOM 依赖，支持浏览器与 Node.js / jsc 单元测试
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ICUPhysiology = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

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

  /* =========================================================
   * 模块一：氧输送与氧消耗计算 (DO2 / VO2 / O2ER)
   * ========================================================= */
  function analyzeOxygenation(raw) {
    const hb = toNum(raw.hb);       // g/L
    const sao2 = toNum(raw.sao2);   // %
    const pao2 = toNum(raw.pao2);   // mmHg
    const co = toNum(raw.co);       // L/min
    const svo2 = toNum(raw.svo2);   // % (SvO2 / ScvO2)
    const pvo2 = toNum(raw.pvo2);   // mmHg (optional, default 40 if svo2 provided)
    const height = toNum(raw.height); // cm (optional, for BSA)
    const weight = toNum(raw.weight); // kg (optional, for BSA)

    const errors = [];
    if (hb === null || hb < 20 || hb > 260) errors.push('请填写合理范围的血红蛋白 Hb (20–260 g/L)');
    if (sao2 === null || sao2 < 20 || sao2 > 100) errors.push('请填写合理范围的 SaO₂ (20–100 %)');
    if (pao2 === null || pao2 < 10 || pao2 > 700) errors.push('请填写合理范围的 PaO₂ (10–700 mmHg)');
    if (co !== null && (co <= 0 || co > 25)) errors.push('心输出量 CO 超出合理范围 (0.5–25 L/min)');
    if (svo2 !== null && (svo2 < 10 || svo2 > 99)) errors.push('SvO₂ / ScvO₂ 超出合理范围 (10–99 %)');
    if (pvo2 !== null && (pvo2 < 5 || pvo2 > 120)) errors.push('PvO₂ 超出合理范围 (5–120 mmHg)');
    if (height !== null && (height < 50 || height > 240)) errors.push('身高超出合理范围 (50–240 cm)');
    if (weight !== null && (weight < 5 || weight > 300)) errors.push('体重超出合理范围 (5–300 kg)');

    if (errors.length > 0) return { ok: false, errors };

    // BSA (Mosteller)
    let bsa = null;
    if (height !== null && weight !== null) {
      bsa = round(Math.sqrt((height * weight) / 3600), 2);
    }

    // CaO2 (mL/dL): Hb g/L -> g/dL (/10)
    const cao2 = round(1.34 * (hb / 10) * (sao2 / 100) + 0.0031 * pao2, 2);

    // CvO2, C(a-v)O2, O2ER
    let cvo2 = null;
    let avdo2 = null;
    let o2er = null;
    const effPvo2 = pvo2 !== null ? pvo2 : 40;
    if (svo2 !== null) {
      cvo2 = round(1.34 * (hb / 10) * (svo2 / 100) + 0.0031 * effPvo2, 2);
      avdo2 = round(cao2 - cvo2, 2);
      if (cao2 > 0) {
        o2er = round(((cao2 - cvo2) / cao2) * 100, 1);
      }
    }

    // DO2 / DO2I / VO2 / VO2I / CI
    let do2 = null;
    let do2i = null;
    let vo2 = null;
    let vo2i = null;
    let ci = null;

    if (co !== null) {
      do2 = round(co * cao2 * 10, 0);
      if (bsa) {
        ci = round(co / bsa, 2);
        do2i = round(do2 / bsa, 0);
      }
      if (avdo2 !== null) {
        vo2 = round(co * avdo2 * 10, 0);
        if (bsa) {
          vo2i = round(vo2 / bsa, 0);
        }
      }
    }

    // 临床综合判读
    let headline = '氧合携氧参数已计算';
    let severity = 'normal';
    const findings = [];

    if (cao2 < 12) {
      severity = 'danger';
      findings.push({
        level: 'danger',
        title: `动脉氧含量显著降低（CaO₂ ${cao2} mL/dL）`,
        detail: `正常参考 16–20 mL/dL。请优先排查重度贫血（当前 Hb ${hb} g/L）或低氧血症（SaO₂ ${sao2}%）。`,
      });
    } else if (cao2 < 16) {
      if (severity === 'normal') severity = 'warn';
      findings.push({
        level: 'warn',
        title: `动脉氧含量偏低（CaO₂ ${cao2} mL/dL）`,
        detail: '低于 16–20 mL/dL 参考区间，携氧能力下降。',
      });
    } else {
      findings.push({
        level: 'normal',
        title: `动脉氧含量正常（CaO₂ ${cao2} mL/dL）`,
        detail: '处于正常参考范围（16–20 mL/dL）。',
      });
    }

    if (do2 !== null) {
      const lowByIndex = do2i !== null ? do2i < 330 : do2 < 600;
      const warnByIndex = do2i !== null ? do2i < 500 : do2 < 800;
      if (lowByIndex) {
        severity = 'danger';
        headline = '氧输送显著不足（低氧供高危）';
        findings.push({
          level: 'danger',
          title: `临界低氧输送（DO₂ ${do2} mL/min${do2i !== null ? `，DO₂I ${do2i} mL/min/m²` : ''}）`,
          detail: '逼近或低于临界氧输送阈值（DO₂I < 330 mL/min/m²），极易出现氧供依赖与乳酸升高，需紧急优化 CO、Hb 或 SaO₂。',
        });
      } else if (warnByIndex) {
        if (severity === 'normal') severity = 'warn';
        headline = '氧输送偏低';
        findings.push({
          level: 'warn',
          title: `氧输送低于正常（DO₂ ${do2} mL/min${do2i !== null ? `，DO₂I ${do2i} mL/min/m²` : ''}）`,
          detail: '正常参考 DO₂ 800–1200 mL/min（DO₂I 500–650 mL/min/m²）。',
        });
      } else {
        headline = '氧输送基本充足';
        findings.push({
          level: 'normal',
          title: `氧输送充足（DO₂ ${do2} mL/min${do2i !== null ? `，DO₂I ${do2i} mL/min/m²` : ''}）`,
          detail: '处于正常或代偿充足区间。',
        });
      }
    }

    if (o2er !== null) {
      if (o2er >= 45) {
        severity = 'danger';
        headline = do2 !== null && do2 < 800 ? '低氧输送伴极限氧摄取代偿' : '组织氧摄取显著增高（氧供/氧耗失衡）';
        findings.push({
          level: 'danger',
          title: `氧摄取率显著升高（O₂ER ${o2er}%，C(a-v)O₂ ${avdo2} mL/dL）`,
          detail: 'O₂ER ≥ 45% 提示组织已接近最大摄氧代偿极限，高度警惕低心排、低血容量或氧耗剧增（发热/寒战/抽搐）。',
        });
      } else if (o2er > 32) {
        if (severity === 'normal') severity = 'warn';
        if (headline === '氧输送基本充足' || headline === '氧合携氧参数已计算') {
          headline = '组织氧摄取率升高（氧供相对不足）';
        }
        findings.push({
          level: 'warn',
          title: `氧摄取率偏高（O₂ER ${o2er}%，SvO₂/ScvO₂ ${svo2}%）`,
          detail: '正常参考 22–30%，提示组织通过提高摄氧代偿氧供相对不足或氧耗增加。',
        });
      } else if (o2er < 20) {
        if (severity === 'normal') severity = 'warn';
        headline = '低氧摄取率（警惕微循环分流或摄氧障碍）';
        findings.push({
          level: 'warn',
          title: `氧摄取率偏低（O₂ER ${o2er}%，SvO₂/ScvO₂ ${svo2}%）`,
          detail: 'O₂ER < 20% 常见于脓毒性休克高排低阻、微循环动静脉分流、线粒体利用障碍或高流量氧疗/深镇静低代谢状态。',
        });
      } else {
        findings.push({
          level: 'normal',
          title: `氧摄取率正常（O₂ER ${o2er}%，C(a-v)O₂ ${avdo2} mL/dL）`,
          detail: '处于 22–30% 平衡区间，氧供与氧耗总体匹配。',
        });
      }
    }

    if (vo2 !== null) {
      const vo2High = vo2i !== null ? vo2i > 170 : vo2 > 300;
      const vo2Low = vo2i !== null ? vo2i < 100 : vo2 < 160;
      if (vo2High) {
        findings.push({
          level: 'warn',
          title: `氧消耗增高（VO₂ ${vo2} mL/min${vo2i !== null ? `，VO₂I ${vo2i} mL/min/m²` : ''}）`,
          detail: '提示高代谢状态（发热、感染、躁动、呼吸做功增加等），可评估镇痛镇静与降温。',
        });
      } else if (vo2Low) {
        findings.push({
          level: 'warn',
          title: `氧消耗偏低（VO₂ ${vo2} mL/min${vo2i !== null ? `，VO₂I ${vo2i} mL/min/m²` : ''}）`,
          detail: '常见于低体温、深镇静/肌松，或休克晚期氧供依赖/细胞摄氧障碍（需结合乳酸判断）。',
        });
      } else {
        findings.push({
          level: 'normal',
          title: `氧消耗正常（VO₂ ${vo2} mL/min${vo2i !== null ? `，VO₂I ${vo2i} mL/min/m²` : ''}）`,
          detail: '正常参考 VO₂ 180–280 mL/min（VO₂I 110–160 mL/min/m²）。',
        });
      }
    }

    // 病历摘要文本
    const lines = ['【氧输送与氧消耗评估摘要】'];
    const inParts = [`Hb ${hb} g/L`, `SaO₂ ${sao2}%`, `PaO₂ ${pao2} mmHg`];
    if (co !== null) inParts.push(`CO ${co} L/min${ci !== null ? ` (CI ${ci})` : ''}`);
    if (svo2 !== null) inParts.push(`SvO₂/ScvO₂ ${svo2}%`);
    if (bsa !== null) inParts.push(`BSA ${bsa} m²`);
    lines.push(`输入参数：${inParts.join('，')}`);
    lines.push(`结论：${headline}`);
    lines.push(`• CaO₂ = ${cao2} mL/dL${cvo2 !== null ? `，CvO₂ = ${cvo2} mL/dL，C(a-v)O₂ = ${avdo2} mL/dL` : ''}`);
    if (do2 !== null) lines.push(`• 氧输送 DO₂ = ${do2} mL/min${do2i !== null ? `（DO₂I = ${do2i} mL/min/m²）` : ''}`);
    if (vo2 !== null) lines.push(`• 氧消耗 VO₂ = ${vo2} mL/min${vo2i !== null ? `（VO₂I = ${vo2i} mL/min/m²）` : ''}`);
    if (o2er !== null) lines.push(`• 氧摄取率 O₂ER = ${o2er}%`);
    lines.push('（仅供临床辅助参考，请结合乳酸及灌注指标综合判断）');

    return {
      ok: true,
      headline,
      severity,
      bsa,
      ci,
      cao2,
      cvo2,
      avdo2,
      do2,
      do2i,
      vo2,
      vo2i,
      o2er,
      findings,
      reportText: lines.join('\n'),
    };
  }

  /* =========================================================
   * 模块二：呼吸力学计算 (Respiratory Mechanics)
   * ========================================================= */
  function analyzeMechanics(raw) {
    const vt = toNum(raw.vt);         // mL
    const rr = toNum(raw.rr);         // /min
    const peep = toNum(raw.peep);     // cmH2O
    const ppeak = toNum(raw.ppeak);   // cmH2O
    const pplat = toNum(raw.pplat);   // cmH2O
    const flow = toNum(raw.flow);     // L/min (optional)
    const height = toNum(raw.height); // cm (optional)
    const sex = raw.sex || 'male';    // 'male' | 'female'

    const errors = [];
    if (vt === null || vt < 50 || vt > 2000) errors.push('请填写合理范围的潮气量 VT (50–2000 mL)');
    if (rr === null || rr < 2 || rr > 80) errors.push('请填写合理范围的呼吸频率 RR (2–80 次/分)');
    if (peep === null || peep < 0 || peep > 35) errors.push('请填写合理范围的 PEEP (0–35 cmH₂O)');
    if (ppeak === null || ppeak < 4 || ppeak > 90) errors.push('请填写合理范围的气道峰压 Ppeak (4–90 cmH₂O)');
    if (pplat !== null && (pplat < 4 || pplat > 80)) errors.push('气道平台压 Pplat 超出合理范围 (4–80 cmH₂O)');
    if (pplat !== null && ppeak !== null && pplat > ppeak) errors.push('平台压 Pplat 不能高于气道峰压 Ppeak，请核对数值');
    if (pplat !== null && peep !== null && pplat <= peep) errors.push('平台压 Pplat 必须高于 PEEP 才能计算静态顺应性与驱动压');
    if (ppeak !== null && peep !== null && ppeak <= peep) errors.push('气道峰压 Ppeak 必须高于 PEEP');
    if (flow !== null && (flow <= 0 || flow > 150)) errors.push('吸气峰流速 Flow 超出合理范围 (1–150 L/min)');
    if (height !== null && (height < 120 || height > 230)) errors.push('身高超出成人 PBW 计算范围 (120–230 cm)');

    if (errors.length > 0) return { ok: false, errors };

    const vtL = vt / 1000;
    const mv = round(vtL * rr, 2); // L/min
    const cdyn = round(vt / (ppeak - peep), 1); // mL/cmH2O
    const rsbi = round(rr / vtL, 0); // breaths/min/L

    let drivingPressure = null;
    let cstat = null;
    let pDiff = null;
    let rawRes = null;
    let mechPower = null;

    if (pplat !== null) {
      drivingPressure = round(pplat - peep, 1);
      cstat = round(vt / drivingPressure, 1);
      pDiff = round(ppeak - pplat, 1);
      // Gattinoni 简化 VCV 机械能公式 (J/min)
      mechPower = round(0.098 * rr * vtL * (ppeak - 0.5 * drivingPressure), 1);
      if (flow !== null) {
        const flowLs = flow / 60;
        rawRes = round(pDiff / flowLs, 1);
      }
    }

    // PBW 预测体重与肺保护潮气量
    let pbw = null;
    let vtPerPbw = null;
    if (height !== null) {
      const base = sex === 'female' ? 45.5 : 50;
      pbw = round(Math.max(20, base + 0.91 * (height - 152.4)), 1);
      vtPerPbw = round(vt / pbw, 1);
    }

    // 综合判读
    let severity = 'normal';
    const issues = [];
    const findings = [];

    if (pplat !== null) {
      if (pplat > 30) {
        severity = 'danger';
        issues.push('平台压超标');
        findings.push({
          level: 'danger',
          title: `平台压过高（Pplat ${pplat} > 30 cmH₂O）`,
          detail: '超过肺保护性通气安全上限（≤ 30 cmH₂O），气压伤与肺泡过度牵张风险高，建议评估下调 VT 或调整 PEEP。',
        });
      }
      if (drivingPressure >= 15) {
        severity = 'danger';
        issues.push('驱动压过高');
        findings.push({
          level: 'danger',
          title: `驱动压升高（ΔP = ${drivingPressure} cmH₂O ≥ 15）`,
          detail: '驱动压 ≥ 15 cmH₂O 与 ARDS 病死率升高显著相关，建议在保障通气前提下尝试降低潮气量或滴定最佳 PEEP。',
        });
      } else {
        findings.push({
          level: 'normal',
          title: `驱动压达标（ΔP = ${drivingPressure} cmH₂O < 15）`,
          detail: '处于肺保护性通气推荐目标范围（< 15 cmH₂O）。',
        });
      }

      if (cstat < 30) {
        severity = 'danger';
        issues.push('顺应性显著下降');
        findings.push({
          level: 'danger',
          title: `静态顺应性显著降低（Cstat ${cstat} mL/cmH₂O）`,
          detail: '正常参考 50–80 mL/cmH₂O。< 30 常见于重度 ARDS、肺水肿、肺实变、气胸、大量胸腔积液或腹腔高压。',
        });
      } else if (cstat < 50) {
        if (severity === 'normal') severity = 'warn';
        issues.push('顺应性下降');
        findings.push({
          level: 'warn',
          title: `静态顺应性轻中度降低（Cstat ${cstat} mL/cmH₂O）`,
          detail: '低于正常参考（50–80 mL/cmH₂O），提示肺/胸壁弹性阻力增加。',
        });
      } else {
        findings.push({
          level: 'normal',
          title: `静态顺应性良好（Cstat ${cstat} mL/cmH₂O）`,
          detail: '处于正常或较好区间（参考 50–80 mL/cmH₂O）。',
        });
      }

      if (pDiff > 5 || (rawRes !== null && rawRes > 10)) {
        const severeRaw = pDiff >= 10 || (rawRes !== null && rawRes > 15);
        if (severeRaw) severity = 'danger';
        else if (severity === 'normal') severity = 'warn';
        issues.push('气道阻力增高');
        findings.push({
          level: severeRaw ? 'danger' : 'warn',
          title: `气道阻力增高（Ppeak−Pplat = ${pDiff} cmH₂O${rawRes !== null ? `，Raw = ${rawRes} cmH₂O/(L·s)` : ''}）`,
          detail: '正常压差 < 5 cmH₂O（插管 Raw ≤ 10）。请排查痰液堵塞、支气管痉挛、气管导管打折/咬管或人机对抗。',
        });
      } else {
        findings.push({
          level: 'normal',
          title: `气道阻力正常（Ppeak−Pplat = ${pDiff} cmH₂O${rawRes !== null ? `，Raw = ${rawRes} cmH₂O/(L·s)` : ''}）`,
          detail: '大气道通畅，无明显气道阻力增高。',
        });
      }

      if (mechPower !== null) {
        if (mechPower > 17) {
          severity = 'danger';
          issues.push('机械能过高');
          findings.push({
            level: 'danger',
            title: `机械能显著升高（MP ${mechPower} J/min > 17）`,
            detail: 'MP > 17 J/min 显著增加呼吸机相关肺损伤（VILI）风险，建议综合评估降低 RR、VT、ΔP 或 Ppeak。',
          });
        } else if (mechPower > 12) {
          if (severity === 'normal') severity = 'warn';
          findings.push({
            level: 'warn',
            title: `机械能偏高（MP ${mechPower} J/min）`,
            detail: '处于警戒区间（12–17 J/min），临床宜尽量控制在 12–15 J/min 以下。',
          });
        } else {
          findings.push({
            level: 'normal',
            title: `机械能安全（MP ${mechPower} J/min ≤ 12）`,
            detail: '处于低 VILI 风险安全区间。',
          });
        }
      }
    } else {
      findings.push({
        level: 'normal',
        title: `动态顺应性 Cdyn = ${cdyn} mL/cmH₂O`,
        detail: '补充吸气末屏气测得的平台压（Pplat）后，可进一步区分顺应性下降与气道阻力增高，并计算驱动压与机械能。',
      });
    }

    if (vtPerPbw !== null) {
      if (vtPerPbw > 8) {
        if (severity === 'normal') severity = 'warn';
        issues.push('潮气量偏大');
        findings.push({
          level: 'warn',
          title: `潮气量偏大（${vtPerPbw} mL/kg PBW，PBW ${pbw} kg）`,
          detail: '超过肺保护性通气上限（4–8 mL/kg PBW，ARDS 推荐 6 mL/kg PBW），建议下调潮气量。',
        });
      } else {
        findings.push({
          level: 'normal',
          title: `潮气量符合肺保护标准（${vtPerPbw} mL/kg PBW，PBW ${pbw} kg）`,
          detail: `推荐 6 mL/kg 对应约 ${round(pbw * 6, 0)} mL（4–8 mL/kg 区间 ${round(pbw * 4, 0)}–${round(pbw * 8, 0)} mL）。`,
        });
      }
    }

    findings.push({
      level: rsbi >= 105 ? 'warn' : 'normal',
      title: `浅快呼吸指数 RSBI = ${rsbi} 次/分/L（MV ${mv} L/min）`,
      detail:
        rsbi < 105
          ? '若在自主呼吸试验（SBT）条件下测得，RSBI < 105 提示脱机成功率较高。'
          : '若在自主呼吸试验（SBT）条件下测得，RSBI ≥ 105 提示呼吸浅快、脱机失败风险较高。',
    });

    const headline =
      issues.length === 0
        ? pplat !== null
          ? '呼吸力学总体达标（符合肺保护策略）'
          : '基础通气力学已计算'
        : issues.join(' · ');

    // 病历摘要
    const lines = ['【呼吸力学评估摘要】'];
    const inParts = [`VT ${vt} mL`, `RR ${rr}/min`, `PEEP ${peep}`, `Ppeak ${ppeak}`];
    if (pplat !== null) inParts.push(`Pplat ${pplat} cmH₂O`);
    if (flow !== null) inParts.push(`Flow ${flow} L/min`);
    if (pbw !== null) inParts.push(`PBW ${pbw} kg (${vtPerPbw} mL/kg)`);
    lines.push(`通气参数：${inParts.join('，')}`);
    lines.push(`综合判读：${headline}`);
    lines.push(`• 分钟通气量 MV = ${mv} L/min，动态顺应性 Cdyn = ${cdyn} mL/cmH₂O`);
    if (pplat !== null) {
      lines.push(`• 驱动压 ΔP = ${drivingPressure} cmH₂O，静态顺应性 Cstat = ${cstat} mL/cmH₂O`);
      lines.push(`• 气道压差 (Ppeak−Pplat) = ${pDiff} cmH₂O${rawRes !== null ? `，气道阻力 Raw = ${rawRes} cmH₂O/(L·s)` : ''}`);
      lines.push(`• 机械能 MP = ${mechPower} J/min`);
    }
    lines.push(`• RSBI = ${rsbi} 次/分/L`);
    lines.push('（仅供临床辅助参考，请结合患者镇静状态与血气复查综合调整呼吸机）');

    return {
      ok: true,
      headline,
      severity,
      mv,
      cdyn,
      drivingPressure,
      cstat,
      pDiff,
      rawRes,
      mechPower,
      pbw,
      vtPerPbw,
      rsbi,
      findings,
      reportText: lines.join('\n'),
    };
  }

  const OXY_SAMPLES = [
    {
      id: 'cardiogenic-shock',
      name: '心源性休克（低排高摄取）',
      values: { hb: 112, sao2: 96, pao2: 85, co: 2.8, svo2: 52, pvo2: 30, height: 170, weight: 68 },
    },
    {
      id: 'septic-shock',
      name: '脓毒性休克（高排低摄取）',
      values: { hb: 95, sao2: 97, pao2: 92, co: 7.6, svo2: 81, pvo2: 46, height: 172, weight: 70 },
    },
    {
      id: 'normal-oxy',
      name: '正常氧供氧耗参考',
      values: { hb: 135, sao2: 98, pao2: 95, co: 5.2, svo2: 72, pvo2: 40, height: 170, weight: 65 },
    },
  ];

  const MECH_SAMPLES = [
    {
      id: 'ards-stiff',
      name: '重度 ARDS（低顺应性 + 高驱动压）',
      values: { vt: 420, rr: 24, peep: 12, ppeak: 33, pplat: 29, flow: 48, sex: 'male', height: 172 },
    },
    {
      id: 'copd-raw',
      name: 'COPD 支气管痉挛（高气道阻力）',
      values: { vt: 450, rr: 16, peep: 6, ppeak: 36, pplat: 20, flow: 45, sex: 'male', height: 170 },
    },
    {
      id: 'sbt-ready',
      name: '正常肺 / SBT 脱机评估',
      values: { vt: 460, rr: 15, peep: 5, ppeak: 16, pplat: 13, flow: 40, sex: 'female', height: 162 },
    },
  ];

  return {
    analyzeOxygenation,
    analyzeMechanics,
    OXY_SAMPLES,
    MECH_SAMPLES,
  };
});
