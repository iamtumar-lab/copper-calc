(function () {
  'use strict';
  var C = window.CopperCalc;
  var LS_KEY = 'cucalc.v1';

  // ---------------------------------------------------------------- state
  var state = load() || {};
  state.inputs = state.inputs || C.defaults();
  state.step = state.step || 1;
  state.maxStep = state.maxStep || 1;
  state.lang = state.lang || ((navigator.language || 'ru').slice(0, 2) === 'en' ? 'en' : 'ru');
  state.preset = state.preset || 'custom';
  state.scenarios = state.scenarios || [];
  state.baseId = state.baseId || null;
  state.sessionId = state.sessionId || randomId();
  var lastSavedHash = null;

  function load() { try { return JSON.parse(localStorage.getItem(LS_KEY)); } catch (e) { return null; } }
  function persist() { try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ } }
  function randomId() {
    try { return crypto.randomUUID(); } catch (e) { return 'x' + Math.random().toString(36).slice(2) + Date.now().toString(36); }
  }

  // ---------------------------------------------------------------- helpers
  function t(key, vars) {
    var s = (I18N[state.lang] && I18N[state.lang][key]) || I18N.ru[key] || key;
    if (vars) Object.keys(vars).forEach(function (k) { s = s.replace('{' + k + '}', vars[k]); });
    return s;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function locale() { return state.lang === 'en' ? 'en-US' : 'ru-RU'; }
  function fmt(n, d) {
    if (!isFinite(n)) return '—';
    d = d === undefined ? 2 : d;
    if (Math.abs(n) < 0.5 * Math.pow(10, -d)) n = 0;
    return new Intl.NumberFormat(locale(), { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
  }
  function fmtSigned(n, d) { d = d === undefined ? 2 : d; return (n >= 0.5 * Math.pow(10, -d) ? '+' : '') + fmt(n, d); }
  function get(path) { return path.split('.').reduce(function (o, k) { return o == null ? undefined : o[k]; }, state.inputs); }
  function set(path, v) {
    var parts = path.split('.'), o = state.inputs;
    for (var i = 0; i < parts.length - 1; i++) o = o[parts[i]];
    o[parts[parts.length - 1]] = v;
  }
  function parseNum(v) { var n = parseFloat(String(v).replace(',', '.').replace(/\s/g, '')); return isFinite(n) ? n : 0; }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function field(path, labelKey, unit, opts) {
    opts = opts || {};
    var v = get(path);
    return '<label class="field' + (opts.wide ? ' wide' : '') + '"><span class="lbl">' + esc(t(labelKey)) + '</span>' +
      '<span class="inp"><input type="number" inputmode="decimal" step="' + (opts.step || 'any') + '"' +
      (opts.min !== undefined ? ' min="' + opts.min + '"' : '') +
      ' data-path="' + path + '" value="' + esc(v) + '">' +
      (unit ? '<em>' + esc(unit) + '</em>' : '') + '</span>' +
      (opts.hint ? '<small>' + esc(opts.hint) + '</small>' : '') + '</label>';
  }
  function textField(path, labelKey, opts) {
    opts = opts || {};
    return '<label class="field' + (opts.wide ? ' wide' : '') + '"><span class="lbl">' + esc(t(labelKey)) + '</span>' +
      '<span class="inp"><input type="text" maxlength="200" data-path="' + path + '" data-type="text" value="' + esc(get(path)) + '"></span></label>';
  }
  function selectField(path, labelKey, options) {
    var v = get(path);
    return '<label class="field"><span class="lbl">' + esc(t(labelKey)) + '</span><span class="inp"><select data-path="' + path + '" data-type="text">' +
      options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === v ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') +
      '</select></span></label>';
  }

  // ---------------------------------------------------------------- validation
  function step1Errors() {
    var a = state.inputs.assays, errs = [];
    if (!(a.cu > 0 && a.cu <= 60)) errs.push(t('err_cu'));
    if (!(a.moisture >= 0 && a.moisture < 30)) errs.push(t('err_moisture'));
    var neg = ['au', 'ag', 'as', 'pb', 'zn', 'bi', 'sb', 'hg', 'f', 'cl', 'cd'].some(function (k) { return a[k] < 0; });
    if (neg) errs.push(t('err_nonneg'));
    return errs;
  }

  // ---------------------------------------------------------------- nav
  function renderSteps() {
    var items = [[1, 'step1'], [2, 'step2'], [3, 'step3'], [4, 'step4'], ['compare', 'compare']];
    $('#steps').innerHTML = items.map(function (it) {
      var id = it[0], active = state.step === id, disabled = id !== 'compare' && id > state.maxStep;
      var badge = id === 'compare' && state.scenarios.length ? ' <b class="count">' + state.scenarios.length + '</b>' : '';
      var num = id === 'compare' ? '' : '<i>' + id + '</i>';
      return '<button type="button" class="stp' + (active ? ' on' : '') + (id === 'compare' ? ' cmp' : '') + '" data-step="' + id + '"' +
        (disabled ? ' disabled' : '') + '>' + num + esc(t(it[1])) + badge + '</button>';
    }).join('');
  }

  function go(step) {
    if (typeof step === 'number' && step > 1 && step1Errors().length) step = 1;
    state.step = step;
    if (typeof step === 'number' && step > state.maxStep) state.maxStep = step;
    persist();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (step === 4) postCalc('calculate');
  }

  // ---------------------------------------------------------------- views
  function viewStep1() {
    var a = 'assays.';
    return '<div class="card"><h2>' + esc(t('s1_title')) + '</h2><p class="lead">' + esc(t('s1_lead')) + '</p>' +
      '<div class="grid g4">' +
      field(a + 'cu', 'f_cu', '%', { min: 0 }) +
      field(a + 'au', 'f_au', 'g/DMT', { min: 0 }) +
      field(a + 'ag', 'f_ag', 'g/DMT', { min: 0 }) +
      field(a + 'moisture', 'f_moisture', '%', { min: 0 }) +
      field(a + 'as', 'f_as', '%', { min: 0 }) +
      '</div>' +
      '<details class="more"' + (hasOtherImpurities() ? ' open' : '') + '><summary>' + esc(t('other_impurities')) + '</summary><div class="grid g4">' +
      ['pb', 'zn', 'bi', 'sb', 'hg', 'f', 'cl', 'cd'].map(function (k) { return field(a + k, 'f_' + k, '%', { min: 0 }); }).join('') +
      '</div></details>' +
      '<div id="s1err" class="errors"></div><div id="s1warn"></div>' +
      '<div class="actions"><span></span><button type="button" class="btn primary" data-go="2">' + esc(t('next')) + ' →</button></div></div>';
  }
  function hasOtherImpurities() {
    var a = state.inputs.assays;
    return ['pb', 'zn', 'bi', 'sb', 'hg', 'f', 'cl', 'cd'].some(function (k) { return a[k] > 0; });
  }

  function viewStep2() {
    var p = 'terms.', tm = state.inputs.terms;
    var presetOpts = ['custom', 'spot', 'bench2026', 'bench2025', 'domestic'].map(function (k) {
      return '<option value="' + k + '"' + (state.preset === k ? ' selected' : '') + '>' + esc(t('preset_' + k)) + '</option>';
    }).join('');
    var elOpts = ['as', 'pbzn', 'pb', 'zn', 'bi', 'sb', 'hg', 'f', 'cl', 'cd'];
    var pens = (tm.penalties || []).map(function (pn, i) {
      return '<tr><td><select data-list="penalties" data-idx="' + i + '" data-key="element">' +
        elOpts.map(function (e) { return '<option value="' + e + '"' + (pn.element === e ? ' selected' : '') + '>' + elName(e) + '</option>'; }).join('') +
        '</select></td>' +
        '<td><span class="inp"><input type="number" step="any" data-list="penalties" data-idx="' + i + '" data-key="threshold" value="' + esc(pn.threshold) + '"><em>%</em></span></td>' +
        '<td><span class="inp"><input type="number" step="any" data-list="penalties" data-idx="' + i + '" data-key="step" value="' + esc(pn.step) + '"><em>%</em></span></td>' +
        '<td><span class="inp"><input type="number" step="any" data-list="penalties" data-idx="' + i + '" data-key="rate" value="' + esc(pn.rate) + '"><em>$</em></span></td>' +
        '<td><button type="button" class="icon" data-remove="penalties" data-idx="' + i + '" title="' + esc(t('remove')) + '">×</button></td></tr>';
    }).join('');

    return '<div class="card"><h2>' + esc(t('s2_title')) + '</h2>' +
      '<div class="preset"><label class="field"><span class="lbl">' + esc(t('preset')) + '</span><span class="inp"><select id="preset">' + presetOpts + '</select></span>' +
      '<small>' + esc(t('preset_note')) + '</small></label></div>' +

      '<h3>' + esc(t('g_market')) + '</h3><div class="grid g4">' +
      field(p + 'lme', 'f_lme', '$/t', { min: 0 }) +
      field(p + 'lbmaAu', 'f_lbmaAu', '$/oz', { min: 0 }) +
      field(p + 'lbmaAg', 'f_lbmaAg', '$/oz', { min: 0 }) +
      field(p + 'volume', 'f_volume', 'DMT', { min: 0 }) + '</div>' +

      '<h3>' + esc(t('g_payables')) + '</h3><div class="grid g3">' +
      field(p + 'cuPay', 'f_cuPay', '%') + field(p + 'cuMinDeduct', 'f_cuMinDeduct', state.lang === 'en' ? 'units' : 'ед.', { hint: t('cu_pay_hint') }) + '<span></span>' +
      field(p + 'auPay', 'f_auPay', '%') + field(p + 'auDeduct', 'f_auDeduct', 'g/DMT') + field(p + 'auMin', 'f_auMin', 'g/DMT') +
      field(p + 'agPay', 'f_agPay', '%') + field(p + 'agDeduct', 'f_agDeduct', 'g/DMT') + field(p + 'agMin', 'f_agMin', 'g/DMT') +
      '</div>' +

      '<h3>' + esc(t('g_tcrc')) + '</h3><div class="grid g3">' +
      field(p + 'tc', 'f_tc', '$/DMT') +
      '<div class="field"><span class="lbl">' + esc(t('f_rc')) + '</span><span class="inp"><input type="number" step="any" data-path="terms.rc" value="' +
      esc(tm.rcLinked ? tm.tc / 10 : tm.rc) + '"' + (tm.rcLinked ? ' disabled' : '') + '><em>¢/lb</em></span>' +
      '<label class="check"><input type="checkbox" data-path="terms.rcLinked"' + (tm.rcLinked ? ' checked' : '') + '> ' + esc(t('f_rcLinked')) + '</label></div>' +
      selectField(p + 'rcBasis', 'f_rcBasis', [['deducted', t('rc_deducted')], ['payable', t('rc_payable')]]) +
      field(p + 'auRc', 'f_auRc', '$/oz') + field(p + 'agRc', 'f_agRc', '$/oz') + '</div>' +

      '<h3>' + esc(t('g_penalties')) + '</h3>' +
      '<table class="tbl edit"><thead><tr><th>' + esc(t('pen_element')) + '</th><th>' + esc(t('pen_threshold')) + '</th><th>' +
      esc(t('pen_step')) + '</th><th>' + esc(t('pen_rate')) + '</th><th></th></tr></thead><tbody>' + pens + '</tbody></table>' +
      '<button type="button" class="btn ghost sm" data-add="penalties">' + esc(t('add_penalty')) + '</button>' +

      '<h3>' + esc(t('g_other')) + '</h3><div class="grid g2">' +
      textField(p + 'qp', 'f_qp') + textField(p + 'payment', 'f_payment') + '</div>' +

      '<div class="actions"><button type="button" class="btn" data-go="1">← ' + esc(t('back')) + '</button>' +
      '<button type="button" class="btn primary" data-go="3">' + esc(t('next')) + ' →</button></div></div>';
  }

  function elName(e) { return e === 'pbzn' ? 'Pb+Zn' : e.charAt(0).toUpperCase() + e.slice(1); }

  function costLabel(c) { return c.key === 'custom' ? (c.label || t('c_custom')) : t('c_' + c.key); }

  function viewStep3() {
    var l = state.inputs.logistics, p = 'logistics.';
    var units = ['wmt', 'dmt', 'total', 'pct'];
    var rows = (l.costs || []).map(function (c, i) {
      var name = c.key === 'custom'
        ? '<input type="text" maxlength="80" data-list="costs" data-idx="' + i + '" data-key="label" data-type="text" value="' + esc(c.label || '') + '" placeholder="' + esc(t('c_custom')) + '">'
        : esc(t('c_' + c.key));
      return '<tr><td>' + name + '</td>' +
        '<td><span class="inp"><input type="number" step="any" data-list="costs" data-idx="' + i + '" data-key="amount" value="' + esc(c.amount) + '"></span></td>' +
        '<td><select data-list="costs" data-idx="' + i + '" data-key="unit">' +
        units.map(function (u) { return '<option value="' + u + '"' + (c.unit === u ? ' selected' : '') + '>' + esc(t('u_' + u)) + '</option>'; }).join('') +
        '</select></td><td><button type="button" class="icon" data-remove="costs" data-idx="' + i + '" title="' + esc(t('remove')) + '">×</button></td></tr>';
    }).join('');
    var bases = ['EXW', 'FCA', 'CPT', 'CIP', 'DAP', 'FOB', 'CIF'].map(function (b) { return [b, b]; });

    return '<div class="card"><h2>' + esc(t('s3_title')) + '</h2>' +
      '<div class="grid g2">' + selectField(p + 'basis', 'f_basis', bases) + textField(p + 'place', 'f_place') + '</div>' +
      '<h3>' + esc(t('g_costs')) + '</h3>' +
      '<table class="tbl edit"><thead><tr><th>' + esc(t('cost_name')) + '</th><th>' + esc(t('cost_amount')) + '</th><th>' + esc(t('cost_unit')) +
      '</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<button type="button" class="btn ghost sm" data-add="costs">' + esc(t('add_cost')) + '</button>' +
      '<h3>' + esc(t('g_finance')) + '</h3><div class="grid g3">' +
      field(p + 'financeRate', 'f_financeRate', '%') + field(p + 'financeDays', 'f_financeDays', state.lang === 'en' ? 'days' : 'дн.') + '</div>' +
      '<h3>' + esc(t('g_fx')) + '</h3><div class="grid g3">' +
      field(p + 'fx', 'f_fx', '₸', { min: 0 }) +
      '<div class="field"><span class="lbl">' + esc(t('f_vat')) + '</span><span class="inp"><input type="number" step="any" data-path="logistics.vat" value="' +
      esc(l.vat) + '"><em>%</em></span><span class="chips"><button type="button" class="chip" data-vat="0">0%</button><button type="button" class="chip" data-vat="16">16%</button></span>' +
      '<small>' + esc(t('vat_hint')) + '</small></div></div>' +
      '<div class="actions"><button type="button" class="btn" data-go="2">← ' + esc(t('back')) + '</button>' +
      '<button type="button" class="btn primary" data-go="4">' + esc(t('calculate')) + ' →</button></div></div>';
  }

  function viewResult() {
    var r = C.calculate(state.inputs), d = r.perDmt, a = state.inputs.assays, tm = state.inputs.terms, l = state.inputs.logistics;
    var gross = Math.max(d.gross, 1e-9);
    function bar(v, cls) {
      var w = Math.min(100, Math.abs(v) / gross * 100);
      return '<span class="bar ' + cls + '"><i style="width:' + w.toFixed(2) + '%"></i></span>';
    }
    function line(label, sub, v, cls, strong) {
      return '<tr class="' + (strong ? 'strong' : '') + '"><td>' + esc(label) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</td><td class="b">' +
        (cls ? bar(v, cls) : '') + '</td><td class="n">' + fmtSigned(v, 2) + '</td></tr>';
    }
    var rows = '';
    rows += line(t('r_cu'), fmt(d.cuPayUnits, 3) + '% ' + t('r_payable') + ' × ' + fmt(tm.lme, 0) + ' $/t', d.cuValue, 'pos');
    rows += line(t('r_au'), fmt(d.auPayG, 3) + ' g ' + t('r_payable'), d.auValue, 'pos');
    rows += line(t('r_ag'), fmt(d.agPayG, 2) + ' g ' + t('r_payable'), d.agValue, 'pos');
    rows += line(t('r_gross'), '', d.gross, '', true);
    rows += line(t('r_tc'), fmt(d.tc, 2) + ' $/DMT', -d.tc, d.tc >= 0 ? 'neg' : 'pos');
    rows += line(t('r_rcCu'), fmt(d.rcCents, 3) + ' ¢/lb', -d.rcCu, d.rcCu >= 0 ? 'neg' : 'pos');
    if (d.rcAu) rows += line(t('r_rcAu'), fmt(tm.auRc, 2) + ' $/oz', -d.rcAu, 'neg');
    if (d.rcAg) rows += line(t('r_rcAg'), fmt(tm.agRc, 2) + ' $/oz', -d.rcAg, 'neg');
    r.penaltyLines.forEach(function (pl) {
      if (pl.amount) rows += line(t('r_penalties') + ': ' + elName(pl.element), fmt(pl.value, 3) + '%', -pl.amount, 'neg');
    });
    rows += line(t('r_before_log'), '', d.netBeforeLogistics, '', true);
    r.logisticsLines.forEach(function (ll, i) {
      if (!ll.perDmt) return;
      var src = ll.key === 'financing' ? t('r_financing') : costLabel(l.costs[i] || ll);
      var sub = ll.key === 'financing' ? fmt(l.financeRate, 2) + '% × ' + fmt(l.financeDays, 0) + (state.lang === 'en' ? ' d' : ' дн.')
        : fmt(ll.amount, 2) + ' ' + t('u_' + ll.unit);
      rows += line(src, sub, -ll.perDmt, ll.perDmt >= 0 ? 'neg' : 'pos');
    });
    rows += line(t('r_net') + (l.basis ? ' (' + l.basis + (l.place ? ' ' + l.place : '') + ')' : ''), '', d.net, '', true);

    var warn = '';
    if (r.warnings.length) {
      warn = '<div class="warn"><b>' + esc(t('warn_title')) + '</b>' + r.warnings.map(function (w) {
        return '<div>' + esc(t('warn_line', { el: elName(w.element), v: fmt(w.value, 3), lim: fmt(w.limit, 2) })) + '</div>';
      }).join('') + '</div>';
    }
    var tt = r.totals;
    var share = '<div class="share"><span class="s-cu" style="flex:' + r.share.cu + '"></span><span class="s-au" style="flex:' + r.share.au +
      '"></span><span class="s-ag" style="flex:' + r.share.ag + '"></span></div><div class="legend">' +
      '<span><i class="s-cu"></i>' + esc(t('r_cu')) + ' ' + fmt(r.share.cu * 100, 1) + '%</span>' +
      '<span><i class="s-au"></i>' + esc(t('r_au')) + ' ' + fmt(r.share.au * 100, 1) + '%</span>' +
      '<span><i class="s-ag"></i>' + esc(t('r_ag')) + ' ' + fmt(r.share.ag * 100, 1) + '%</span></div>';
    var defName = 'Cu ' + fmt(a.cu, 1) + '% · ' + (l.basis || '') + (l.place ? ' ' + l.place : '') + ' · TC ' + fmt(tm.tc, 0);

    return '<div class="card result"><h2>' + esc(t('s4_title')) + '</h2>' + warn +
      '<div class="kpis">' +
      kpi(t('r_net_dmt'), fmt(d.net, 2), true) + kpi(t('r_net_wmt'), fmt(r.perWmt, 2)) +
      kpi(t('r_total_usd'), fmt(tt.usd, 0)) + kpi(t('r_total_kzt'), fmt(tt.kztWithVat, 0)) + '</div>' +
      '<h3>' + esc(t('r_breakdown')) + '</h3><table class="tbl brk"><tbody>' + rows + '</tbody></table>' +
      '<div class="grid g2 res2"><div><h3>' + esc(t('r_share')) + '</h3>' + share + '</div><div><h3>' + esc(t('r_details')) + '</h3><table class="tbl kv"><tbody>' +
      kv(t('r_volume_dmt'), fmt(tt.volumeDmt, 0)) + kv(t('r_volume_wmt'), fmt(tt.volumeWmt, 0)) + kv(t('r_cu_payable_t'), fmt(tt.cuPayableT, 1)) +
      kv(t('r_per_cu'), fmt(r.perTonneCuContained, 2)) + kv(t('r_kzt_dmt'), fmt(tt.kztPerDmt, 0)) + kv(t('r_kzt_total'), fmt(tt.kzt, 0)) +
      kv(t('r_vat') + ' (' + fmt(l.vat, 0) + '%)', fmt(tt.vatKzt, 0)) + kv(t('r_kzt_vat'), fmt(tt.kztWithVat, 0)) +
      '</tbody></table></div></div>' +
      '<div class="save"><label class="field wide"><span class="lbl">' + esc(t('scenario_name')) + '</span><span class="inp"><input type="text" id="scName" maxlength="120" value="' +
      esc(defName) + '"></span></label><button type="button" class="btn primary" id="saveSc">' + esc(t('save_scenario')) + '</button></div>' +
      '<div class="actions"><button type="button" class="btn" data-go="3">← ' + esc(t('edit')) + '</button>' +
      (IS_ARTIFACT ? '' : '<button type="button" class="btn ghost" id="printBtn">' + esc(t('print')) + '</button>') + '</div></div>';
  }
  function kpi(label, value, main) { return '<div class="kpi' + (main ? ' main' : '') + '"><span>' + esc(label) + '</span><b>' + value + '</b></div>'; }
  function kv(k, v) { return '<tr><td>' + esc(k) + '</td><td class="n">' + v + '</td></tr>'; }

  function viewCompare() {
    var sc = state.scenarios;
    if (!sc.length) {
      return '<div class="card"><h2>' + esc(t('c_title')) + '</h2><p class="empty">' + esc(t('c_empty')) + '</p>' +
        '<div class="actions"><span></span><button type="button" class="btn primary" data-go="' + Math.max(1, Math.min(state.maxStep, 4)) + '">' + esc(t('c_new')) + '</button></div></div>';
    }
    if (!sc.some(function (s) { return s.id === state.baseId; })) state.baseId = sc[0].id;
    var res = sc.map(function (s) { return C.calculate(s.inputs); });
    var base = res[sc.findIndex(function (s) { return s.id === state.baseId; })];
    var maxNet = Math.max.apply(null, res.map(function (r) { return r.perDmt.net; }));

    function row(label, fn, opts) {
      opts = opts || {};
      return '<tr class="' + (opts.cls || '') + '"><th>' + esc(label) + '</th>' + sc.map(function (s, i) {
        var v = fn(res[i], s.inputs, s);
        return '<td class="n' + (opts.hl && res[i].perDmt.net === maxNet && sc.length > 1 ? ' best' : '') + '">' + v + '</td>';
      }).join('') + '</tr>';
    }
    function delta(v) { return '<span class="' + (v > 0.005 ? 'up' : v < -0.005 ? 'down' : '') + '">' + fmtSigned(v, 2) + '</span>'; }

    var head = '<tr><th></th>' + sc.map(function (s) {
      return '<th class="sc"><div class="scn">' + esc(s.name) + '</div><label class="base"><input type="radio" name="base" value="' + esc(s.id) + '"' +
        (s.id === state.baseId ? ' checked' : '') + '> ' + esc(t('c_base')) + '</label>' +
        '<div class="sca"><button type="button" class="link" data-load="' + esc(s.id) + '">' + esc(t('c_load')) + '</button>' +
        '<button type="button" class="link danger" data-del="' + esc(s.id) + '">' + esc(t('c_delete')) + '</button></div></th>';
    }).join('') + '</tr>';

    var body = '' +
      row('Cu, %', function (r, i) { return fmt(i.assays.cu, 2); }) +
      row('Au, g/DMT', function (r, i) { return fmt(i.assays.au, 2); }) +
      row('Ag, g/DMT', function (r, i) { return fmt(i.assays.ag, 1); }) +
      row(t('f_moisture') + ', %', function (r, i) { return fmt(i.assays.moisture, 1); }) +
      row('As, %', function (r, i) { return fmt(i.assays.as, 3); }) +
      row(t('f_basis'), function (r, i) { return esc((i.logistics.basis || '') + ' ' + (i.logistics.place || '')); }) +
      row('LME, $/t', function (r, i) { return fmt(i.terms.lme, 0); }) +
      row('TC, $/DMT', function (r, i) { return fmt(i.terms.tc, 2); }) +
      row('RC, ¢/lb', function (r) { return fmt(r.perDmt.rcCents, 3); }) +
      row(t('r_cu'), function (r) { return fmt(r.perDmt.cuValue, 2); }, { cls: 'sep' }) +
      row(t('r_au'), function (r) { return fmt(r.perDmt.auValue, 2); }) +
      row(t('r_ag'), function (r) { return fmt(r.perDmt.agValue, 2); }) +
      row(t('r_gross'), function (r) { return fmt(r.perDmt.gross, 2); }, { cls: 'strong' }) +
      row('TC + RC', function (r) { var d = r.perDmt; return fmtSigned(-(d.tc + d.rcCu + d.rcAu + d.rcAg), 2); }) +
      row(t('r_penalties'), function (r) { return fmtSigned(-r.perDmt.penalties, 2); }) +
      row(t('r_logistics'), function (r) { return fmtSigned(-r.perDmt.logistics, 2); }) +
      row(t('r_net_dmt'), function (r) { return fmt(r.perDmt.net, 2); }, { cls: 'strong big', hl: true }) +
      row(t('r_net_wmt'), function (r) { return fmt(r.perWmt, 2); }) +
      row(t('c_delta'), function (r) { return delta(r.perDmt.net - base.perDmt.net); }, { cls: 'strong' }) +
      row(t('f_volume') + ', DMT', function (r) { return fmt(r.totals.volumeDmt, 0); }, { cls: 'sep' }) +
      row(t('r_total_usd'), function (r) { return fmt(r.totals.usd, 0); }) +
      row(t('c_delta_total'), function (r) { return delta(r.totals.usd - base.totals.usd); }, { cls: 'strong' }) +
      row(t('r_kzt_vat'), function (r) { return fmt(r.totals.kztWithVat, 0); });

    var bars = '<div class="cbars">' + sc.map(function (s, i) {
      var v = res[i].perDmt.net, w = maxNet > 0 ? Math.max(0, v) / maxNet * 100 : 0;
      return '<div class="cbar"><span class="cl">' + esc(s.name) + '</span><span class="ct"><i style="width:' + w.toFixed(2) + '%"></i></span><b>' + fmt(v, 2) + '</b></div>';
    }).join('') + '</div>';

    return '<div class="card"><h2>' + esc(t('c_title')) + '</h2>' + bars +
      '<div class="scroll"><table class="tbl cmp"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
      '<p class="muted">' + esc(t('c_note')) + '</p>' +
      '<div class="actions"><button type="button" class="btn ghost danger" id="clearSc">' + esc(t('c_clear')) + '</button>' +
      '<span class="gap"><button type="button" class="btn ghost" id="exportSc">' + esc(t(IS_ARTIFACT ? 'c_copy' : 'c_export')) + '</button>' +
      '<button type="button" class="btn primary" data-go="1">' + esc(t('c_new')) + '</button></span></div></div>';
  }

  // ---------------------------------------------------------------- summary sidebar
  function renderSummary() {
    var el = $('#summary');
    if (state.step !== 2 && state.step !== 3) { el.hidden = true; return; }
    var r = C.calculate(state.inputs), d = r.perDmt, a = state.inputs.assays;
    el.hidden = false;
    el.innerHTML = '<div class="card sum"><div class="assay"><span>Cu <b>' + fmt(a.cu, 2) + '%</b></span><span>Au <b>' + fmt(a.au, 2) +
      '</b></span><span>Ag <b>' + fmt(a.ag, 1) + '</b></span><span>H₂O <b>' + fmt(a.moisture, 1) + '%</b></span></div>' +
      '<table class="tbl kv"><tbody>' +
      kv(t('r_gross'), fmt(d.gross, 2)) +
      kv('TC + RC', fmtSigned(-(d.tc + d.rcCu + d.rcAu + d.rcAg), 2)) +
      kv(t('r_penalties'), fmtSigned(-d.penalties, 2)) +
      kv(t('r_logistics'), fmtSigned(-d.logistics, 2)) +
      '</tbody></table><div class="big"><span>' + esc(t('r_net_dmt')) + '</span><b>' + fmt(d.net, 2) + '</b></div></div>';
  }

  // ---------------------------------------------------------------- render
  function render() {
    document.documentElement.lang = state.lang;
    document.title = t('title');
    $all('[data-i18n]').forEach(function (n) { n.textContent = t(n.getAttribute('data-i18n')); });
    $all('.lang button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-lang') === state.lang); });
    renderSteps();
    var v = $('#view');
    v.innerHTML = state.step === 1 ? viewStep1() : state.step === 2 ? viewStep2() : state.step === 3 ? viewStep3()
      : state.step === 4 ? viewResult() : viewCompare();
    $('main').classList.toggle('with-side', state.step === 2 || state.step === 3);
    if (state.step === 1) updateStep1Feedback();
    renderSummary();
  }

  function updateStep1Feedback() {
    var errs = step1Errors();
    var e = $('#s1err');
    if (e) e.innerHTML = errs.map(function (x) { return '<div>' + esc(x) + '</div>'; }).join('');
    var btn = $('[data-go="2"]');
    if (btn) btn.disabled = errs.length > 0;
    var w = $('#s1warn');
    if (w) {
      var r = C.calculate(state.inputs);
      w.innerHTML = r.warnings.length ? '<div class="warn"><b>' + esc(t('warn_title')) + '</b>' + r.warnings.map(function (x) {
        return '<div>' + esc(t('warn_line', { el: elName(x.element), v: fmt(x.value, 3), lim: fmt(x.limit, 2) })) + '</div>';
      }).join('') + '</div>' : '';
    }
    // lock later steps if assays invalid
    if (errs.length && state.maxStep > 1) { state.maxStep = 1; renderSteps(); }
  }

  // ---------------------------------------------------------------- server
  // Hosted as a Claude artifact (window.claude) → private db; otherwise → own server API.
  var IS_ARTIFACT = !!(window.claude && typeof window.claude.use === 'function');
  var dbReady = null;
  function artifactDb() {
    if (!dbReady) {
      dbReady = Promise.all([window.claude.use('db'), window.claude.use('user')]).then(function (x) {
        var db = x[0], user = x[1];
        if (!db || !user) return null;
        return Promise.resolve(user.id()).then(function (uid) { return uid ? { db: db, uid: uid } : null; });
      }).catch(function () { return null; });
    }
    return dbReady;
  }

  function postCalc(event, name) {
    var inputs = state.inputs, results = C.calculate(inputs);
    var hash = JSON.stringify(inputs);
    if (event === 'calculate' && hash === lastSavedHash) return;
    if (event === 'calculate') lastSavedHash = hash;
    var record = { event: event, sessionId: state.sessionId, scenarioName: name || null, lang: state.lang, inputs: inputs, results: results };
    if (IS_ARTIFACT) {
      artifactDb().then(function (h) {
        if (!h) return;
        record.createdAt = new Date().toISOString();
        record = JSON.parse(JSON.stringify(record));
        return h.db.doc('calcs/' + h.uid + '/runs/' + randomId().replace(/[^a-zA-Z0-9]/g, '')).set(record);
      }).catch(function () {});
      return;
    }
    try {
      fetch('/api/calculations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
        body: JSON.stringify(record)
      }).catch(function () {});
    } catch (e) { /* offline or blocked: calculator still works */ }
  }

  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 2200);
  }

  function exportCsv() {
    var sc = state.scenarios, res = sc.map(function (s) { return C.calculate(s.inputs); });
    var cols = [['Scenario', function (s) { return s.name; }],
      ['Cu %', function (s) { return s.inputs.assays.cu; }], ['Au g/DMT', function (s) { return s.inputs.assays.au; }],
      ['Ag g/DMT', function (s) { return s.inputs.assays.ag; }], ['Moisture %', function (s) { return s.inputs.assays.moisture; }],
      ['As %', function (s) { return s.inputs.assays.as; }], ['Basis', function (s) { return s.inputs.logistics.basis + ' ' + (s.inputs.logistics.place || ''); }],
      ['LME $/t', function (s) { return s.inputs.terms.lme; }], ['TC $/DMT', function (s) { return s.inputs.terms.tc; }],
      ['RC c/lb', function (s, r) { return r.perDmt.rcCents; }], ['Cu value', function (s, r) { return r.perDmt.cuValue; }],
      ['Au value', function (s, r) { return r.perDmt.auValue; }], ['Ag value', function (s, r) { return r.perDmt.agValue; }],
      ['Gross $/DMT', function (s, r) { return r.perDmt.gross; }], ['Penalties $/DMT', function (s, r) { return r.perDmt.penalties; }],
      ['Logistics $/DMT', function (s, r) { return r.perDmt.logistics; }], ['Net $/DMT', function (s, r) { return r.perDmt.net; }],
      ['Net $/WMT', function (s, r) { return r.perWmt; }], ['Volume DMT', function (s, r) { return r.totals.volumeDmt; }],
      ['Total USD', function (s, r) { return r.totals.usd; }], ['Total KZT incl VAT', function (s, r) { return r.totals.kztWithVat; }]];
    var sep = IS_ARTIFACT ? '\t' : ';';
    var q = function (v) { v = typeof v === 'number' ? (Math.round(v * 10000) / 10000).toString() : String(v == null ? '' : v); return /[",;\t\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lines = [cols.map(function (c) { return q(c[0]); }).join(sep)];
    sc.forEach(function (s, i) { lines.push(cols.map(function (c) { return q(c[1](s, res[i])); }).join(sep)); });
    var blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'copper-concentrate-scenarios.csv';
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // ---------------------------------------------------------------- events
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button, [data-step]');
    if (!b) return;
    if (b.hasAttribute('data-lang')) { state.lang = b.getAttribute('data-lang'); persist(); render(); return; }
    if (b.hasAttribute('data-step')) { var s = b.getAttribute('data-step'); go(s === 'compare' ? 'compare' : +s); return; }
    if (b.hasAttribute('data-go')) { go(+b.getAttribute('data-go')); return; }
    if (b.hasAttribute('data-add')) {
      var list = b.getAttribute('data-add');
      if (list === 'penalties') state.inputs.terms.penalties.push({ element: 'pbzn', threshold: 3, step: 1, rate: 1.5 });
      else state.inputs.logistics.costs.push({ key: 'custom', label: '', amount: 0, unit: 'dmt' });
      state.preset = list === 'penalties' ? 'custom' : state.preset;
      persist(); render(); return;
    }
    if (b.hasAttribute('data-remove')) {
      var lst = b.getAttribute('data-remove'), idx = +b.getAttribute('data-idx');
      (lst === 'penalties' ? state.inputs.terms.penalties : state.inputs.logistics.costs).splice(idx, 1);
      persist(); render(); return;
    }
    if (b.hasAttribute('data-vat')) { state.inputs.logistics.vat = +b.getAttribute('data-vat'); persist(); render(); return; }
    if (b.id === 'saveSc') {
      var name = ($('#scName').value || '').trim() || ('#' + (state.scenarios.length + 1));
      state.scenarios.push({ id: randomId(), name: name, createdAt: new Date().toISOString(), inputs: JSON.parse(JSON.stringify(state.inputs)) });
      if (!state.baseId) state.baseId = state.scenarios[0].id;
      persist(); postCalc('save_scenario', name); renderSteps(); toast(t('saved') + ': ' + name); return;
    }
    if (b.id === 'printBtn') { window.print(); return; }
    if (b.id === 'exportSc') { exportCsv(); return; }
    if (b.id === 'clearSc') {
      if (b.getAttribute('data-armed') === '1') { state.scenarios = []; state.baseId = null; persist(); render(); }
      else { b.setAttribute('data-armed', '1'); b.textContent = t('c_clear_confirm'); }
      return;
    }
    if (b.hasAttribute('data-load')) {
      var sc = state.scenarios.find(function (x) { return x.id === b.getAttribute('data-load'); });
      if (sc) { state.inputs = JSON.parse(JSON.stringify(sc.inputs)); state.preset = 'custom'; state.maxStep = 4; go(4); }
      return;
    }
    if (b.hasAttribute('data-del')) {
      state.scenarios = state.scenarios.filter(function (x) { return x.id !== b.getAttribute('data-del'); });
      persist(); render(); return;
    }
  });

  function onInput(e) {
    var el = e.target;
    if (el.name === 'base') { state.baseId = el.value; persist(); render(); return; }
    if (el.id === 'preset') {
      state.preset = el.value;
      var p = C.PRESETS[el.value];
      if (p) Object.keys(p).forEach(function (k) { state.inputs.terms[k] = p[k]; });
      persist(); render(); return;
    }
    if (el.hasAttribute('data-path')) {
      var path = el.getAttribute('data-path'), v;
      if (el.type === 'checkbox') v = el.checked;
      else if (el.getAttribute('data-type') === 'text') v = el.value;
      else v = parseNum(el.value);
      set(path, v);
      if (path.indexOf('terms.') === 0 && !/^terms\.(lme|lbmaAu|lbmaAg|volume|qp|payment)$/.test(path)) {
        if (state.preset !== 'custom') { state.preset = 'custom'; var ps = $('#preset'); if (ps) ps.value = 'custom'; }
      }
      if (path === 'terms.rcLinked' || (path === 'terms.tc' && state.inputs.terms.rcLinked)) {
        var rc = $('[data-path="terms.rc"]');
        if (path === 'terms.rcLinked' && !v) state.inputs.terms.rc = state.inputs.terms.tc / 10;
        if (rc) { rc.disabled = state.inputs.terms.rcLinked; rc.value = state.inputs.terms.rcLinked ? state.inputs.terms.tc / 10 : state.inputs.terms.rc; }
      }
    } else if (el.hasAttribute('data-list')) {
      var listName = el.getAttribute('data-list'), i = +el.getAttribute('data-idx'), key = el.getAttribute('data-key');
      var arr = listName === 'penalties' ? state.inputs.terms.penalties : state.inputs.logistics.costs;
      arr[i][key] = (el.tagName === 'SELECT' || el.getAttribute('data-type') === 'text') ? el.value : parseNum(el.value);
    } else return;
    persist();
    if (state.step === 1) updateStep1Feedback();
    renderSummary();
  }
  document.addEventListener('input', onInput);
  document.addEventListener('change', function (e) {
    if (e.target.tagName === 'SELECT' || e.target.type === 'checkbox' || e.target.type === 'radio') onInput(e);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && typeof state.step === 'number' && state.step < 4) {
      var btn = $('.actions .primary'); if (btn && !btn.disabled) btn.click();
    }
  });

  if (IS_ARTIFACT) $('#notice').hidden = false;
  else fetch('/api/config').then(function (r) { return r.json(); }).then(function (c) {
    if (c && c.storageNotice) $('#notice').hidden = false;
  }).catch(function () {});

  render();
})();
