(function () {
  'use strict';

  const STORAGE_HISTORY_KEY = 'abg_analyzer_history_v1';
  const STORAGE_THEME_KEY = 'abg_analyzer_theme_v1';
  const MAX_HISTORY = 30;

  const FIELD_NAMES = [
    'ph', 'paco2', 'pao2', 'hco3',
    'fio2', 'sao2', 'hb', 'age',
    'na', 'cl', 'k', 'alb', 'lac', 'be',
  ];

  let currentAcuity = 'auto';
  let lastResult = null;
  let lastRawInput = null;
  let deferredPrompt = null;
  let toastTimer = null;

  // DOM 引用
  const form = document.getElementById('abg-form');
  const formErrors = document.getElementById('form-errors');
  const sampleChipsEl = document.getElementById('sample-chips');
  const resultEmpty = document.getElementById('result-empty');
  const resultContent = document.getElementById('result-content');
  const consistencyAlert = document.getElementById('consistency-alert');
  const consistencyOk = document.getElementById('res-consistency-ok');

  const cardResp = document.getElementById('card-resp');
  const cardAb = document.getElementById('card-ab');
  const resFailureType = document.getElementById('res-failure-type');
  const resFailureDesc = document.getElementById('res-failure-desc');
  const resAbCategory = document.getElementById('res-ab-category');
  const resAbTitle = document.getElementById('res-ab-title');
  const resAbResp = document.getElementById('res-ab-resp');
  const resAbMet = document.getElementById('res-ab-met');
  const resMetrics = document.getElementById('res-metrics');
  const cardIcuAlerts = document.getElementById('card-icu-alerts');
  const resIcuList = document.getElementById('res-icu-list');
  const resSteps = document.getElementById('res-steps');

  const historySection = document.getElementById('history-section');
  const historyPanel = document.getElementById('history-panel');
  const btnToggleHistory = document.getElementById('btn-toggle-history');
  const historyToggleText = document.getElementById('history-toggle-text');
  const historyList = document.getElementById('history-list');
  const historyCount = document.getElementById('history-count');
  const historyCountBottom = document.getElementById('history-count-bottom');
  const toastEl = document.getElementById('toast');
  const btnInstall = document.getElementById('btn-install');

  /* ---------- Toast ---------- */
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2400);
  }

  /* ---------- Theme ---------- */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.getElementById('theme-color-meta');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#0b1220' : '#0284c7');
    }
    try {
      localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch (_) {}
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem(STORAGE_THEME_KEY);
    } catch (_) {}
    if (saved === 'dark' || saved === 'light') {
      applyTheme(saved);
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      applyTheme('dark');
    } else {
      applyTheme('light');
    }
  }

  /* ---------- Form Helpers ---------- */
  function readFormValues() {
    const raw = { acuity: currentAcuity };
    for (const name of FIELD_NAMES) {
      const el = document.getElementById(`in-${name}`);
      raw[name] = el ? el.value.trim() : '';
    }
    return raw;
  }

  function setAcuity(acuity) {
    currentAcuity = acuity || 'auto';
    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.acuity === currentAcuity);
    });
  }

  function fillFormValues(values) {
    for (const name of FIELD_NAMES) {
      const el = document.getElementById(`in-${name}`);
      if (el) {
        el.value = values[name] !== undefined && values[name] !== null ? String(values[name]) : '';
        updateFieldHighlight(name, el.value);
      }
    }
    setAcuity(values.acuity || 'auto');
  }

  function updateFieldHighlight(name, rawVal) {
    const fieldEl = document.querySelector(`.field[data-field="${name}"]`);
    if (!fieldEl) return;
    fieldEl.classList.remove('state-high', 'state-low');
    if (rawVal === '' || name === 'age' || name === 'fio2') return;

    const num = Number(rawVal);
    const range = ABGEngine.RANGES[name];
    if (!Number.isFinite(num) || !range) return;

    if (num > range.max) {
      fieldEl.classList.add('state-high');
    } else if (num < range.min) {
      fieldEl.classList.add('state-low');
    }
  }

  function hasRequiredFilled(raw) {
    return raw.ph !== '' && raw.paco2 !== '' && raw.pao2 !== '' && raw.hco3 !== '';
  }

  /* ---------- Render Result ---------- */
  function setSeverityClass(el, sev) {
    el.classList.remove('sev-normal', 'sev-warn', 'sev-danger');
    el.classList.add(`sev-${sev || 'normal'}`);
  }

  function createMetricCard(name, val, sub, sev) {
    const div = document.createElement('div');
    div.className = `metric-item ${sev ? 'sev-' + sev : ''}`;
    div.innerHTML = `
      <div class="metric-name">${escapeHtml(name)}</div>
      <div class="metric-val">${escapeHtml(String(val))}</div>
      <div class="metric-sub">${escapeHtml(sub)}</div>
    `;
    return div;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderResult(res) {
    formErrors.hidden = true;
    resultEmpty.hidden = true;
    resultContent.hidden = false;

    const { consistency, respiratory, acidBase } = res;

    // 一致性校验
    if (!consistency.consistent) {
      consistencyAlert.textContent = `⚠️ ${consistency.message}`;
      consistencyAlert.hidden = false;
      consistencyOk.textContent = `理论 pH ${consistency.expectedPh}（与实测偏差 ${consistency.diffPh}）`;
    } else {
      consistencyAlert.hidden = true;
      consistencyOk.textContent = consistency.message;
    }

    // 呼吸衰竭卡片
    setSeverityClass(cardResp, respiratory.severity);
    resFailureType.textContent = respiratory.failureType;
    resFailureDesc.textContent = respiratory.summaryDetail;

    // 酸碱失衡卡片
    setSeverityClass(cardAb, acidBase.severity);
    resAbCategory.textContent = acidBase.disorderCategory;
    resAbTitle.textContent = acidBase.diagnosisTitle;
    resAbResp.textContent = acidBase.respiratoryAcidBase;
    resAbMet.textContent = acidBase.metabolicAcidBase;

    // 派生指标条
    resMetrics.innerHTML = '';
    const pfSev = respiratory.pfRatio <= 200 ? 'danger' : respiratory.pfRatio < 300 ? 'warn' : 'normal';
    resMetrics.appendChild(
      createMetricCard(
        '氧合指数 P/F',
        `${respiratory.pfRatio} mmHg`,
        `FiO₂ ${Math.round(respiratory.effectiveFiO2 * 100)}%`,
        pfSev
      )
    );

    if (respiratory.aaGradient !== null) {
      const aaSev = !respiratory.isOnOxygen && respiratory.aaGradient > respiratory.expectedAaUpper ? 'warn' : '';
      resMetrics.appendChild(
        createMetricCard(
          'A-aDO₂',
          `${respiratory.aaGradient} mmHg`,
          respiratory.isOnOxygen ? '吸氧下估算' : `正常 ≤ ${respiratory.expectedAaUpper}`,
          aaSev
        )
      );
    }

    if (acidBase.effectiveAg !== null) {
      const agSev = acidBase.effectiveAg > 16 ? 'danger' : 'normal';
      const agLabel = acidBase.correctedAg !== null ? '校正 AG' : '阴离子间隙 AG';
      const agSub =
        acidBase.correctedAg !== null ? `实测 ${acidBase.ag} · 参考 8–16` : '参考 8–16 mmol/L';
      resMetrics.appendChild(
        createMetricCard(agLabel, `${acidBase.effectiveAg} mmol/L`, agSub, agSev)
      );
    }

    if (acidBase.potentialHco3 !== null) {
      const potSev = acidBase.potentialHco3 > 26 || acidBase.potentialHco3 < 22 ? 'warn' : 'normal';
      resMetrics.appendChild(
        createMetricCard('潜在 HCO₃⁻', `${acidBase.potentialHco3} mmol/L`, '参考 22–26', potSev)
      );
    } else if (respiratory.cao2 !== null) {
      const caSev = respiratory.cao2 < 16 ? 'warn' : 'normal';
      resMetrics.appendChild(
        createMetricCard('动脉氧含量 CaO₂', `${respiratory.cao2} mL/dL`, '参考 16–20', caSev)
      );
    }

    // 重症附加提醒与氧合细节
    resIcuList.innerHTML = '';
    const extraItems = [];
    for (const alert of acidBase.icuAlerts) {
      extraItems.push({ level: alert.level, title: alert.title, detail: alert.detail });
    }
    for (const note of respiratory.notes) {
      extraItems.push({ level: 'normal', title: '氧合与氧输送细节', detail: note });
    }

    if (extraItems.length > 0) {
      cardIcuAlerts.hidden = false;
      for (const item of extraItems) {
        const li = document.createElement('li');
        li.className = `sev-${item.level}`;
        li.innerHTML = `
          <div class="alert-item-title">${escapeHtml(item.title)}</div>
          <div class="alert-item-desc">${escapeHtml(item.detail)}</div>
        `;
        resIcuList.appendChild(li);
      }
    } else {
      cardIcuAlerts.hidden = true;
    }

    // 六步法推导过程
    resSteps.innerHTML = '';
    for (const st of acidBase.steps) {
      const li = document.createElement('li');
      li.innerHTML = `
        <div class="step-title">${escapeHtml(st.step)}</div>
        <div class="step-body">${escapeHtml(st.content)}</div>
      `;
      resSteps.appendChild(li);
    }
  }

  function runAnalyze(showErrors) {
    const raw = readFormValues();
    if (!showErrors && !hasRequiredFilled(raw)) {
      return;
    }
    const res = ABGEngine.analyze(raw);
    if (!res.ok) {
      if (showErrors) {
        formErrors.innerHTML = res.errors.map((e) => `<div>• ${escapeHtml(e)}</div>`).join('');
        formErrors.hidden = false;
      }
      return;
    }
    lastResult = res;
    lastRawInput = raw;
    renderResult(res);
  }

  /* ---------- Sample Cases ---------- */
  function renderSamples() {
    sampleChipsEl.innerHTML = '';
    for (const sc of ABGEngine.SAMPLE_CASES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = sc.name;
      btn.title = sc.desc;
      btn.addEventListener('click', () => {
        fillFormValues(sc.values);
        runAnalyze(true);
        showToast(`已填入：${sc.name}`);
      });
      sampleChipsEl.appendChild(btn);
    }
  }

  /* ---------- History (LocalStorage) ---------- */
  function loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveHistoryList(list) {
    try {
      localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(list.slice(0, MAX_HISTORY)));
    } catch (_) {}
    renderHistory();
  }

  function addCurrentToHistory() {
    if (!lastResult || !lastRawInput) {
      showToast('请先完成一次有效判读');
      return;
    }
    const list = loadHistory();
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const timeStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

    const entry = {
      id: Date.now(),
      time: timeStr,
      failureType: lastResult.respiratory.failureType,
      diagnosisTitle: lastResult.acidBase.diagnosisTitle,
      summary: `pH ${lastResult.input.ph} · PaCO₂ ${lastResult.input.paco2} · PaO₂ ${lastResult.input.pao2} · HCO₃⁻ ${lastResult.input.hco3}`,
      values: lastRawInput,
    };

    list.unshift(entry);
    saveHistoryList(list);
    showToast('已保存至本地历史记录');
  }

  function renderHistory() {
    const list = loadHistory();
    const hasItems = list.length > 0;
    historyCount.textContent = String(list.length);
    historyCount.hidden = !hasItems;
    if (historyCountBottom) {
      historyCountBottom.textContent = String(list.length);
      historyCountBottom.hidden = !hasItems;
    }

    if (!hasItems) {
      historyList.innerHTML = '<div class="empty-state" style="padding:20px 12px;"><p>暂无本地历史记录。点击判读结果下方的「保存至历史」即可留存。</p></div>';
      return;
    }

    historyList.innerHTML = '';
    for (const item of list) {
      const div = document.createElement('div');
      div.className = 'history-item';
      div.innerHTML = `
        <div class="history-top">
          <span>${escapeHtml(item.time)}</span>
          <button type="button" class="text-btn danger-text" data-del="${item.id}" style="padding:0 4px;font-size:12px;">删除</button>
        </div>
        <div class="history-diag">${escapeHtml(item.failureType)} ｜ ${escapeHtml(item.diagnosisTitle)}</div>
        <div class="history-vals">${escapeHtml(item.summary)}</div>
      `;

      div.addEventListener('click', (e) => {
        if (e.target && e.target.dataset && e.target.dataset.del) {
          e.stopPropagation();
          const filtered = loadHistory().filter((h) => String(h.id) !== e.target.dataset.del);
          saveHistoryList(filtered);
          showToast('已删除该条记录');
          return;
        }
        fillFormValues(item.values);
        runAnalyze(true);
        setHistoryPanelOpen(false);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        showToast('已恢复历史记录');
      });

      historyList.appendChild(div);
    }
  }

  function setHistoryPanelOpen(open) {
    if (open) renderHistory();
    historyPanel.hidden = !open;
    btnToggleHistory.setAttribute('aria-expanded', open ? 'true' : 'false');
    historyToggleText.textContent = open ? '收起' : '展开';
  }

  /* ---------- Copy Text Helper ---------- */
  async function copyText(text, successMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast(successMsg || '已复制纯文本病历摘要');
    } catch (_) {
      showToast('复制失败，请手动选中复制');
    }
  }

  /* ---------- Copy Report ---------- */
  async function copyReport() {
    if (!lastResult) return;
    await copyText(lastResult.reportText, '已复制血气分析病历摘要');
  }

  /* ---------- Module Tabs ---------- */
  function switchTab(tabName) {
    document.querySelectorAll('.module-tab').forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    ['abg', 'oxy', 'mech'].forEach((name) => {
      const pane = document.getElementById(`pane-${name}`);
      if (pane) pane.hidden = name !== tabName;
    });
  }

  /* ---------- Module 2: Oxygen Delivery & Consumption ---------- */
  const OXY_FIELDS = ['hb', 'sao2', 'pao2', 'co', 'svo2', 'pvo2', 'height', 'weight'];
  let lastOxyResult = null;

  function readOxyForm() {
    const raw = {};
    for (const f of OXY_FIELDS) {
      const el = document.getElementById(`oxy-${f}`);
      raw[f] = el ? el.value.trim() : '';
    }
    return raw;
  }

  function fillOxyForm(values) {
    for (const f of OXY_FIELDS) {
      const el = document.getElementById(`oxy-${f}`);
      if (el) el.value = values[f] !== undefined && values[f] !== null ? String(values[f]) : '';
    }
  }

  function renderFindingsList(ulEl, findings) {
    ulEl.innerHTML = '';
    for (const item of findings) {
      const li = document.createElement('li');
      li.className = `sev-${item.level || 'normal'}`;
      li.innerHTML = `
        <div class="alert-item-title">${escapeHtml(item.title)}</div>
        <div class="alert-item-desc">${escapeHtml(item.detail)}</div>
      `;
      ulEl.appendChild(li);
    }
  }

  function runOxyAnalyze(showErrors) {
    const raw = readOxyForm();
    const errEl = document.getElementById('oxy-errors');
    if (!showErrors && (!raw.hb || !raw.sao2 || !raw.pao2)) return;

    const res = ICUPhysiology.analyzeOxygenation(raw);
    if (!res.ok) {
      if (showErrors) {
        errEl.innerHTML = res.errors.map((e) => `<div>• ${escapeHtml(e)}</div>`).join('');
        errEl.hidden = false;
      }
      return;
    }

    errEl.hidden = true;
    lastOxyResult = res;
    document.getElementById('oxy-empty').hidden = true;
    document.getElementById('oxy-result').hidden = false;

    const hero = document.getElementById('oxy-hero');
    setSeverityClass(hero, res.severity);
    document.getElementById('oxy-headline').textContent = res.headline;

    const metricsEl = document.getElementById('oxy-metrics');
    metricsEl.innerHTML = '';
    const cao2Sev = res.cao2 < 12 ? 'danger' : res.cao2 < 16 ? 'warn' : 'normal';
    metricsEl.appendChild(createMetricCard('动脉氧含量 CaO₂', `${res.cao2} mL/dL`, '参考 16–20', cao2Sev));

    if (res.do2 !== null) {
      const do2Sev = (res.do2i !== null ? res.do2i < 330 : res.do2 < 600)
        ? 'danger'
        : (res.do2i !== null ? res.do2i < 500 : res.do2 < 800)
          ? 'warn'
          : 'normal';
      metricsEl.appendChild(
        createMetricCard(
          '氧输送 DO₂',
          `${res.do2} mL/min`,
          res.do2i !== null ? `DO₂I ${res.do2i} mL/min/m²` : '参考 800–1200',
          do2Sev
        )
      );
    }
    if (res.vo2 !== null) {
      metricsEl.appendChild(
        createMetricCard(
          '氧消耗 VO₂',
          `${res.vo2} mL/min`,
          res.vo2i !== null ? `VO₂I ${res.vo2i} mL/min/m²` : '参考 180–280',
          ''
        )
      );
    }
    if (res.o2er !== null) {
      const erSev = res.o2er >= 45 ? 'danger' : res.o2er > 32 || res.o2er < 20 ? 'warn' : 'normal';
      metricsEl.appendChild(
        createMetricCard('氧摄取率 O₂ER', `${res.o2er} %`, `C(a-v)O₂ ${res.avdo2} mL/dL`, erSev)
      );
    }
    if (res.cvo2 !== null) {
      metricsEl.appendChild(createMetricCard('静脉氧含量 CvO₂', `${res.cvo2} mL/dL`, '参考 12–15', ''));
    }
    if (res.bsa !== null) {
      metricsEl.appendChild(
        createMetricCard('体表面积 BSA', `${res.bsa} m²`, res.ci !== null ? `CI ${res.ci} L/min/m²` : 'Mosteller 公式', '')
      );
    }

    renderFindingsList(document.getElementById('oxy-findings'), res.findings);
  }

  /* ---------- Module 3: Respiratory Mechanics ---------- */
  const MECH_FIELDS = ['vt', 'rr', 'peep', 'ppeak', 'pplat', 'flow', 'height'];
  let mechSex = 'male';
  let lastMechResult = null;

  function readMechForm() {
    const raw = { sex: mechSex };
    for (const f of MECH_FIELDS) {
      const el = document.getElementById(`mech-${f}`);
      raw[f] = el ? el.value.trim() : '';
    }
    return raw;
  }

  function setMechSex(sex) {
    mechSex = sex === 'female' ? 'female' : 'male';
    document.querySelectorAll('.mech-sex-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.sex === mechSex);
    });
  }

  function fillMechForm(values) {
    for (const f of MECH_FIELDS) {
      const el = document.getElementById(`mech-${f}`);
      if (el) el.value = values[f] !== undefined && values[f] !== null ? String(values[f]) : '';
    }
    setMechSex(values.sex || 'male');
  }

  function runMechAnalyze(showErrors) {
    const raw = readMechForm();
    const errEl = document.getElementById('mech-errors');
    if (!showErrors && (!raw.vt || !raw.rr || !raw.peep || !raw.ppeak)) return;

    const res = ICUPhysiology.analyzeMechanics(raw);
    if (!res.ok) {
      if (showErrors) {
        errEl.innerHTML = res.errors.map((e) => `<div>• ${escapeHtml(e)}</div>`).join('');
        errEl.hidden = false;
      }
      return;
    }

    errEl.hidden = true;
    lastMechResult = res;
    document.getElementById('mech-empty').hidden = true;
    document.getElementById('mech-result').hidden = false;

    const hero = document.getElementById('mech-hero');
    setSeverityClass(hero, res.severity);
    document.getElementById('mech-headline').textContent = res.headline;

    const metricsEl = document.getElementById('mech-metrics');
    metricsEl.innerHTML = '';
    if (res.drivingPressure !== null) {
      const dpSev = res.drivingPressure >= 15 ? 'danger' : 'normal';
      metricsEl.appendChild(createMetricCard('驱动压 ΔP', `${res.drivingPressure} cmH₂O`, '目标 < 15', dpSev));
    }
    if (res.cstat !== null) {
      const csSev = res.cstat < 30 ? 'danger' : res.cstat < 50 ? 'warn' : 'normal';
      metricsEl.appendChild(createMetricCard('静态顺应性 Cstat', `${res.cstat} mL/cmH₂O`, '参考 50–80', csSev));
    }
    metricsEl.appendChild(createMetricCard('动态顺应性 Cdyn', `${res.cdyn} mL/cmH₂O`, '参考 40–70', ''));

    if (res.pDiff !== null) {
      const rawSev = res.pDiff >= 10 || (res.rawRes !== null && res.rawRes > 15)
        ? 'danger'
        : res.pDiff > 5 || (res.rawRes !== null && res.rawRes > 10)
          ? 'warn'
          : 'normal';
      metricsEl.appendChild(
        createMetricCard(
          res.rawRes !== null ? '气道阻力 Raw' : 'Ppeak − Pplat',
          res.rawRes !== null ? `${res.rawRes} cmH₂O/L/s` : `${res.pDiff} cmH₂O`,
          res.rawRes !== null ? `压差 ${res.pDiff} cmH₂O · 参考 ≤10` : '参考 < 5 cmH₂O',
          rawSev
        )
      );
    }
    if (res.mechPower !== null) {
      const mpSev = res.mechPower > 17 ? 'danger' : res.mechPower > 12 ? 'warn' : 'normal';
      metricsEl.appendChild(createMetricCard('机械能 MP', `${res.mechPower} J/min`, '安全 < 12 · 警戒 > 17', mpSev));
    }
    metricsEl.appendChild(createMetricCard('分钟通气量 MV', `${res.mv} L/min`, '参考 5–8', ''));
    if (res.vtPerPbw !== null) {
      const vtSev = res.vtPerPbw > 8 ? 'warn' : 'normal';
      metricsEl.appendChild(createMetricCard('潮气量 / PBW', `${res.vtPerPbw} mL/kg`, `PBW ${res.pbw} kg`, vtSev));
    }
    const rsbiSev = res.rsbi >= 105 ? 'warn' : 'normal';
    metricsEl.appendChild(createMetricCard('浅快指数 RSBI', `${res.rsbi}`, 'SBT 参考 < 105', rsbiSev));

    renderFindingsList(document.getElementById('mech-findings'), res.findings);
  }

  function renderExtraSamples() {
    const oxyChips = document.getElementById('oxy-sample-chips');
    oxyChips.innerHTML = '';
    for (const s of ICUPhysiology.OXY_SAMPLES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = s.name;
      btn.addEventListener('click', () => {
        fillOxyForm(s.values);
        runOxyAnalyze(true);
        showToast(`已填入：${s.name}`);
      });
      oxyChips.appendChild(btn);
    }

    const mechChips = document.getElementById('mech-sample-chips');
    mechChips.innerHTML = '';
    for (const s of ICUPhysiology.MECH_SAMPLES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = s.name;
      btn.addEventListener('click', () => {
        fillMechForm(s.values);
        runMechAnalyze(true);
        showToast(`已填入：${s.name}`);
      });
      mechChips.appendChild(btn);
    }
  }

  /* ---------- Event Bindings ---------- */
  function bindEvents() {
    // 输入框实时校验与自动判读
    for (const name of FIELD_NAMES) {
      const el = document.getElementById(`in-${name}`);
      if (!el) continue;
      el.addEventListener('input', () => {
        updateFieldHighlight(name, el.value.trim());
        runAnalyze(false);
      });
    }

    // 急性 / 慢性 / 自动切换
    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setAcuity(btn.dataset.acuity);
        runAnalyze(false);
      });
    });

    // 提交按钮
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      runAnalyze(true);
      if (lastResult && window.innerWidth < 920) {
        resultContent.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });

    // 清空重置
    document.getElementById('btn-reset').addEventListener('click', () => {
      fillFormValues({});
      lastResult = null;
      lastRawInput = null;
      formErrors.hidden = true;
      resultContent.hidden = true;
      resultEmpty.hidden = false;
      showToast('已清空所有输入');
    });

    // 复制与保存历史
    document.getElementById('btn-copy').addEventListener('click', copyReport);
    document.getElementById('btn-save-history').addEventListener('click', addCurrentToHistory);

    // 底部历史面板切换 + 顶部快捷跳转
    btnToggleHistory.addEventListener('click', () => {
      setHistoryPanelOpen(historyPanel.hidden);
    });
    document.getElementById('btn-history').addEventListener('click', () => {
      switchTab('abg');
      setHistoryPanelOpen(true);
      historySection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    document.getElementById('btn-clear-history').addEventListener('click', () => {
      if (loadHistory().length === 0) return;
      saveHistoryList([]);
      showToast('已清空全部历史记录');
    });

    // 三大模块标签切换
    document.querySelectorAll('.module-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // 氧输送与氧消耗表单事件
    for (const f of OXY_FIELDS) {
      const el = document.getElementById(`oxy-${f}`);
      if (el) el.addEventListener('input', () => runOxyAnalyze(false));
    }
    document.getElementById('oxy-form').addEventListener('submit', (e) => {
      e.preventDefault();
      runOxyAnalyze(true);
      if (lastOxyResult && window.innerWidth < 920) {
        document.getElementById('oxy-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    document.getElementById('btn-oxy-sync').addEventListener('click', () => {
      const abg = readFormValues();
      let count = 0;
      if (abg.hb) { document.getElementById('oxy-hb').value = abg.hb; count++; }
      if (abg.sao2) { document.getElementById('oxy-sao2').value = abg.sao2; count++; }
      if (abg.pao2) { document.getElementById('oxy-pao2').value = abg.pao2; count++; }
      if (count === 0) {
        showToast('血气页暂未填写 Hb / SaO₂ / PaO₂');
      } else {
        runOxyAnalyze(false);
        showToast(`已从血气页带入 ${count} 项参数`);
      }
    });
    document.getElementById('btn-oxy-reset').addEventListener('click', () => {
      fillOxyForm({});
      lastOxyResult = null;
      document.getElementById('oxy-errors').hidden = true;
      document.getElementById('oxy-result').hidden = true;
      document.getElementById('oxy-empty').hidden = false;
      showToast('已清空氧供氧耗输入');
    });
    document.getElementById('btn-oxy-copy').addEventListener('click', () => {
      if (lastOxyResult) copyText(lastOxyResult.reportText, '已复制氧供氧耗摘要');
    });

    // 呼吸力学表单事件
    for (const f of MECH_FIELDS) {
      const el = document.getElementById(`mech-${f}`);
      if (el) el.addEventListener('input', () => runMechAnalyze(false));
    }
    document.querySelectorAll('.mech-sex-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setMechSex(btn.dataset.sex);
        runMechAnalyze(false);
      });
    });
    document.getElementById('mech-form').addEventListener('submit', (e) => {
      e.preventDefault();
      runMechAnalyze(true);
      if (lastMechResult && window.innerWidth < 920) {
        document.getElementById('mech-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    document.getElementById('btn-mech-reset').addEventListener('click', () => {
      fillMechForm({});
      lastMechResult = null;
      document.getElementById('mech-errors').hidden = true;
      document.getElementById('mech-result').hidden = true;
      document.getElementById('mech-empty').hidden = false;
      showToast('已清空呼吸力学输入');
    });
    document.getElementById('btn-mech-copy').addEventListener('click', () => {
      if (lastMechResult) copyText(lastMechResult.reportText, '已复制呼吸力学摘要');
    });

    // 深浅色切换
    document.getElementById('btn-theme').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      const next = current === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      showToast(next === 'dark' ? '已切换至夜班深色模式' : '已切换至清爽浅色模式');
    });

    // PWA 安装事件
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      btnInstall.hidden = false;
    });

    btnInstall.addEventListener('click', async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      deferredPrompt = null;
      btnInstall.hidden = true;
    });
  }

  /* ---------- Register Service Worker ---------- */
  function registerSW() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }
  }

  /* ---------- Init ---------- */
  initTheme();
  renderSamples();
  renderExtraSamples();
  renderHistory();
  bindEvents();
  registerSW();
})();
