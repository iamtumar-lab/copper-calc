// Run: node --test tests/calc.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../static/calc.js');

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

function calc(assays, terms, logistics) {
  const d = C.defaults();
  return C.calculate({
    assays: { ...d.assays, ...assays },
    terms: { ...d.terms, penalties: [], ...terms },
    logistics: { ...d.logistics, costs: [], ...logistics }
  });
}

test('copper payable uses the lower of share and minimum deduction', () => {
  // 22% x 96.5% = 21.23 > 22 - 1 = 21 -> 21 units
  let r = calc({ cu: 22, au: 0, ag: 0 }, { lme: 10000, tc: 0, cuPay: 96.5, cuMinDeduct: 1 });
  close(r.perDmt.cuPayUnits, 21);
  close(r.perDmt.cuValue, 2100);
  // 35% x 96.5% = 33.775 < 34 -> 33.775 units
  r = calc({ cu: 35, au: 0, ag: 0 }, { lme: 10000, tc: 0, cuPay: 96.5, cuMinDeduct: 1 });
  close(r.perDmt.cuPayUnits, 33.775);
});

test('precious metals: minimum content, deduction and payable share', () => {
  const t = { lme: 0, lbmaAu: 3110.34768, lbmaAg: 31.1034768, tc: 0, auRc: 0, agRc: 0 };
  // gold below minimum is not paid
  let r = calc({ cu: 20, au: 0.8, ag: 0 }, { ...t, auPay: 90, auDeduct: 0, auMin: 1 });
  close(r.perDmt.auValue, 0);
  // 2 g x 90% = 1.8 g -> 1.8/31.1034768 oz x 3110.34768 = 180
  r = calc({ cu: 20, au: 2, ag: 0 }, { ...t, auPay: 90, auDeduct: 0, auMin: 1 });
  close(r.perDmt.auValue, 180);
  // silver with 30 g deduction: (100 - 30) x 90% = 63 g -> 63 $
  r = calc({ cu: 20, au: 0, ag: 100 }, { ...t, agPay: 90, agDeduct: 30, agMin: 0 });
  close(r.perDmt.agValue, 63);
});

test('TC/RC: linked RC equals TC/100 dollars per lb of payable copper', () => {
  const r = calc({ cu: 22, au: 0, ag: 0 }, { lme: 10000, tc: 20, rcLinked: true, cuPay: 100, cuMinDeduct: 1 });
  close(r.perDmt.rcCents, 20);                       // $0.20/lb
  close(r.perDmt.rcCu, 0.20 * 0.21 * 2204.62);       // 92.594 $/DMT
  close(r.perDmt.net, 2100 - 20 - 0.20 * 0.21 * 2204.62);
});

test('TC/RC: unlinked RC uses the entered cents per lb', () => {
  const r = calc({ cu: 22, au: 0, ag: 0 }, { lme: 10000, tc: 21.25, rcLinked: false, rc: 2.125, cuPay: 100, cuMinDeduct: 1 });
  close(r.perDmt.rcCu, 0.02125 * 0.21 * 2204.62);
});

test('negative TC is a premium to the seller', () => {
  const r = calc({ cu: 22, au: 0, ag: 0 }, { lme: 10000, tc: -100, rcLinked: true, cuPay: 100, cuMinDeduct: 1 });
  assert.ok(r.perDmt.net > r.perDmt.gross);
});

test('penalties are pro rata above threshold', () => {
  const r = calc({ cu: 22, as: 0.45, au: 0, ag: 0 }, {
    lme: 0, tc: 0, penalties: [{ element: 'as', threshold: 0.2, step: 0.1, rate: 3 }]
  });
  close(r.perDmt.penalties, 7.5);
  const r2 = calc({ cu: 22, pb: 4, zn: 3, au: 0, ag: 0 }, {
    lme: 0, tc: 0, penalties: [{ element: 'pbzn', threshold: 5, step: 1, rate: 2 }]
  });
  close(r2.perDmt.penalties, 4);
});

test('logistics units convert to per DMT', () => {
  const r = calc({ cu: 20, moisture: 10, au: 0, ag: 0 }, { lme: 10000, tc: 0, cuMinDeduct: 1, cuPay: 100, volume: 1000 }, {
    costs: [
      { key: 'rail', amount: 45, unit: 'wmt' },     // 45 / 0.9 = 50 per DMT
      { key: 'inspection', amount: 2, unit: 'dmt' },
      { key: 'custom', amount: 3000, unit: 'total' }, // 3 per DMT
      { key: 'insurance', amount: 0.1, unit: 'pct' }  // 0.1% of 1900 = 1.9
    ],
    fx: 500, vat: 16
  });
  close(r.perDmt.logistics, 50 + 2 + 3 + 1.9);
  close(r.perDmt.net, 1900 - 56.9);
  close(r.perWmt, (1900 - 56.9) * 0.9);
  close(r.totals.kztWithVat, (1900 - 56.9) * 1000 * 500 * 1.16, 1e-3);
});

test('financing cost', () => {
  const r = calc({ cu: 20, au: 0, ag: 0 }, { lme: 10000, tc: 0, cuMinDeduct: 1, cuPay: 100 }, { financeRate: 10, financeDays: 73 });
  close(r.perDmt.logistics, 1900 * 0.1 * 73 / 365);
});

test('china import limit warnings', () => {
  const r = calc({ cu: 20, as: 0.6, pb: 1 }, {});
  assert.deepEqual(r.warnings.map(w => w.element), ['as']);
});
