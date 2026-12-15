/*
 * Copper concentrate valuation engine.
 * Works in the browser (window.CopperCalc) and in Node (module.exports).
 *
 * Conventions
 *  - All money values are USD per dry metric tonne (DMT) unless stated otherwise.
 *  - TC is a deduction: a positive TC lowers the value, a negative TC is a premium
 *    paid to the seller (as in the current spot market).
 *  - RC on copper is in US cents per lb of payable copper. When linked to TC,
 *    RC ($/lb) = TC / 100, i.e. RC in cents per lb equals the TC figure.
 *  - Precious-metal payables: if content >= minimum, payable = (content - deduction) x pay%.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CopperCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var GRAMS_PER_TROY_OZ = 31.1034768;
  var LB_PER_TONNE = 2204.62;

  function num(v, d) {
    var n = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : v;
    return isFinite(n) ? n : (d === undefined ? 0 : d);
  }

  /** Reference import limits for copper concentrate into China (check current standard). */
  var CHINA_LIMITS = { as: 0.5, pb: 6, f: 0.1, cd: 0.05, hg: 0.01 };

  function defaults() {
    return {
      assays: {
        cu: 22, au: 1.4, ag: 87, moisture: 9,
        as: 0.15, pb: 0, zn: 0, bi: 0, sb: 0, hg: 0, f: 0, cl: 0, cd: 0
      },
      terms: {
        lme: 12500, lbmaAu: 4386.85, lbmaAg: 74.22,
        volume: 30000,
        cuPay: 96.5, cuMinDeduct: 1.0,
        auPay: 90, auDeduct: 0, auMin: 1,
        agPay: 90, agDeduct: 0, agMin: 30,
        tc: 0, rc: 0, rcLinked: true,
        auRc: 5, agRc: 0.5,
        rcBasis: 'deducted', // 'deducted' = content minus deduction (as in the source workbook), 'payable'
        penalties: [
          { element: 'as', threshold: 0.2, step: 0.1, rate: 3 }
        ],
        qp: 'M+2',
        payment: ''
      },
      logistics: {
        basis: 'FCA', place: '',
        costs: [
          { key: 'rail', amount: 0, unit: 'wmt' },
          { key: 'border', amount: 0, unit: 'wmt' },
          { key: 'inspection', amount: 0, unit: 'dmt' },
          { key: 'insurance', amount: 0, unit: 'pct' }
        ],
        financeRate: 0, financeDays: 0,
        fx: 512, vat: 0
      }
    };
  }

  function preciousPayable(contentG, payPct, deductG, minG) {
    if (contentG < minG || contentG <= 0) return { payableG: 0, baseG: 0 };
    var base = Math.max(0, contentG - deductG);
    return { payableG: base * payPct / 100, baseG: base };
  }

  function penaltyAmount(value, p) {
    var thr = num(p.threshold), step = num(p.step, 0.1) || 0.1, rate = num(p.rate);
    if (value <= thr) return 0;
    return (value - thr) / step * rate;
  }

  /**
   * @param {object} input {assays, terms, logistics}
   * @returns {object} result per DMT, per WMT and totals
   */
  function calculate(input) {
    var a = Object.assign({}, input.assays || {}), t = input.terms || {}, l = input.logistics || {};
    a.pbzn = num(a.pb) + num(a.zn);
    var cu = num(a.cu), au = num(a.au), ag = num(a.ag), moisture = num(a.moisture);
    var lme = num(t.lme), pAu = num(t.lbmaAu), pAg = num(t.lbmaAg);
    var volume = num(t.volume);

    // --- Copper
    var cuPayUnits = Math.max(0, Math.min(cu * num(t.cuPay) / 100, cu - num(t.cuMinDeduct)));
    var cuPayT = cuPayUnits / 100;                 // t payable Cu per DMT
    var cuValue = cuPayT * lme;

    // --- Gold / silver
    var auP = preciousPayable(au, num(t.auPay), num(t.auDeduct), num(t.auMin));
    var agP = preciousPayable(ag, num(t.agPay), num(t.agDeduct), num(t.agMin));
    var auPayOz = auP.payableG / GRAMS_PER_TROY_OZ;
    var agPayOz = agP.payableG / GRAMS_PER_TROY_OZ;
    var auValue = auPayOz * pAu;
    var agValue = agPayOz * pAg;
    var gross = cuValue + auValue + agValue;

    // --- Treatment & refining
    var tc = num(t.tc);
    var rcCents = t.rcLinked ? tc : num(t.rc);   // linked: RC $/lb = TC / 100
    var rcCu = rcCents / 100 * cuPayT * LB_PER_TONNE;
    var rcBaseAuOz = t.rcBasis === 'payable' ? auPayOz : auP.baseG / GRAMS_PER_TROY_OZ;
    var rcBaseAgOz = t.rcBasis === 'payable' ? agPayOz : agP.baseG / GRAMS_PER_TROY_OZ;
    var rcAu = rcBaseAuOz * num(t.auRc);
    var rcAg = rcBaseAgOz * num(t.agRc);

    // --- Penalties
    var penaltyLines = (t.penalties || []).map(function (p) {
      var v = num(a[p.element]);
      return { element: p.element, value: v, amount: penaltyAmount(v, p) };
    });
    var penalties = penaltyLines.reduce(function (s, x) { return s + x.amount; }, 0);

    var deductions = tc + rcCu + rcAu + rcAg + penalties;
    var netBeforeLogistics = gross - deductions;

    // --- Logistics (expressed per DMT)
    var dryFactor = 1 - moisture / 100;            // DMT per WMT
    var wmtPerDmt = dryFactor > 0 ? 1 / dryFactor : 0;
    var logisticsLines = (l.costs || []).map(function (c) {
      var amt = num(c.amount), perDmt = 0;
      if (c.unit === 'wmt') perDmt = amt * wmtPerDmt;
      else if (c.unit === 'dmt') perDmt = amt;
      else if (c.unit === 'total') perDmt = volume > 0 ? amt / volume : 0;
      else if (c.unit === 'pct') perDmt = netBeforeLogistics * amt / 100;
      return { key: c.key, label: c.label || '', amount: amt, unit: c.unit, perDmt: perDmt };
    });
    var financing = netBeforeLogistics * num(l.financeRate) / 100 * num(l.financeDays) / 365;
    if (financing) logisticsLines.push({ key: 'financing', amount: num(l.financeRate), unit: 'pa', perDmt: financing });
    var logistics = logisticsLines.reduce(function (s, x) { return s + x.perDmt; }, 0);

    var net = netBeforeLogistics - logistics;
    var fx = num(l.fx), vat = num(l.vat);

    // --- Import limit warnings (China, reference values)
    var warnings = [];
    Object.keys(CHINA_LIMITS).forEach(function (k) {
      if (num(a[k]) > CHINA_LIMITS[k]) warnings.push({ element: k, value: num(a[k]), limit: CHINA_LIMITS[k] });
    });

    var perDmt = {
      cuPayUnits: cuPayUnits, cuValue: cuValue,
      auPayG: auP.payableG, auValue: auValue,
      agPayG: agP.payableG, agValue: agValue,
      gross: gross,
      tc: tc, rcCents: rcCents, rcCu: rcCu, rcAu: rcAu, rcAg: rcAg,
      penalties: penalties, deductions: deductions,
      netBeforeLogistics: netBeforeLogistics,
      logistics: logistics, net: net
    };

    return {
      perDmt: perDmt,
      penaltyLines: penaltyLines,
      logisticsLines: logisticsLines,
      perWmt: net * dryFactor,
      perTonneCuContained: cu > 0 ? net / (cu / 100) : 0,
      perTonnePayableCu: cuPayT > 0 ? net / cuPayT : 0,
      share: {
        cu: gross ? cuValue / gross : 0,
        au: gross ? auValue / gross : 0,
        ag: gross ? agValue / gross : 0
      },
      totals: {
        volumeDmt: volume,
        volumeWmt: volume * wmtPerDmt,
        cuPayableT: cuPayT * volume,
        usd: net * volume,
        kzt: net * volume * fx,
        kztPerDmt: net * fx,
        vatKzt: net * volume * fx * vat / 100,
        kztWithVat: net * volume * fx * (1 + vat / 100),
        kztPerDmtWithVat: net * fx * (1 + vat / 100)
      },
      warnings: warnings
    };
  }

  /** Generic, public term templates. Nothing confidential belongs here. */
  var PRESETS = {
    spot: {
      tc: -100, rcLinked: false, rc: -10, cuPay: 96.5, cuMinDeduct: 1,
      auPay: 90, auDeduct: 0, auMin: 1, agPay: 90, agDeduct: 0, agMin: 30,
      auRc: 5, agRc: 0.5
    },
    bench2026: {
      tc: 0, rcLinked: false, rc: 0, cuPay: 96.5, cuMinDeduct: 1,
      auPay: 90, auDeduct: 0, auMin: 1, agPay: 90, agDeduct: 0, agMin: 30,
      auRc: 5, agRc: 0.5
    },
    bench2025: {
      tc: 21.25, rcLinked: false, rc: 2.125, cuPay: 96.5, cuMinDeduct: 1,
      auPay: 90, auDeduct: 0, auMin: 1, agPay: 90, agDeduct: 0, agMin: 30,
      auRc: 5, agRc: 0.5
    },
    domestic: {
      tc: 28, rcLinked: false, rc: 2.8, cuPay: 96.5, cuMinDeduct: 1,
      auPay: 90, auDeduct: 1, auMin: 1, agPay: 90, agDeduct: 30, agMin: 30,
      auRc: 5, agRc: 0.5
    }
  };

  return {
    calculate: calculate,
    defaults: defaults,
    PRESETS: PRESETS,
    CHINA_LIMITS: CHINA_LIMITS,
    GRAMS_PER_TROY_OZ: GRAMS_PER_TROY_OZ,
    LB_PER_TONNE: LB_PER_TONNE
  };
});
