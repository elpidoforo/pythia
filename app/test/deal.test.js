'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { dealScenario, checkDealSpec } = require('../lib/deal');
test('free transfer, EUR 100,000 a year for three years: 300,000 guaranteed wages', () => {
  const r = dealScenario({ deal_type: 'purchase', proposed_fee_eur: 0, fee_ceiling_eur: 1500000, wage_eur: 100000, years: 3, wage_ceiling_eur: 120000 });
  assert.strictEqual(r.guaranteed_wages_eur, 300000); assert.strictEqual(r.total_commitment_eur, 300000); assert.strictEqual(r.first_year_cash_eur, 100000); assert.strictEqual(r.wage_within_ceiling, true);
});
test('P3: a proposed fee of 200,000 paid upfront: total 500,000, year one 300,000, whatever the ceiling', () => {
  for (const ceil of [1500000, 250000, 200000, 50000, null]) {
    const r = dealScenario({ deal_type: 'purchase', proposed_fee_eur: 200000, fee_ceiling_eur: ceil, wage_eur: 100000, years: 3 });
    assert.strictEqual(r.total_commitment_eur, 500000, 'ceiling ' + ceil); assert.strictEqual(r.first_year_cash_eur, 300000); assert.strictEqual(r.guaranteed_wages_eur, 300000);
    assert.strictEqual(r.fee_basis, 'proposed'); assert.strictEqual(r.fee_used_eur, 200000); assert.strictEqual(r.payment_schedule, 'upfront_year_one');
    assert.strictEqual(r.fee_within_ceiling, ceil == null ? null : 200000 <= ceil, 'the ceiling changes affordability only');
  }
});
test('P3: an explicit fee of 0 is a free transfer (300,000 total); a blank or missing fee is unknown, never zero', () => {
  const z = dealScenario({ deal_type: 'purchase', proposed_fee_eur: 0, wage_eur: 100000, years: 3, fee_ceiling_eur: 1500000 });
  assert.strictEqual(z.total_commitment_eur, 300000); assert.strictEqual(z.first_year_cash_eur, 100000); assert.strictEqual(z.fee_basis, 'proposed'); assert.strictEqual(z.fee_within_ceiling, true);
  for (const blank of [undefined, null, '', '  ']) {
    const r = dealScenario({ deal_type: 'purchase', proposed_fee_eur: blank, fee_ceiling_eur: 1500000, wage_eur: 100000, years: 3 });
    assert.strictEqual(r.total_commitment_eur, 'unknown'); assert.strictEqual(r.first_year_cash_eur, 'unknown'); assert.strictEqual(r.fee_basis, 'unknown'); assert.strictEqual(r.fee_used_eur, null);
    assert.strictEqual(r.fee_within_ceiling, null); assert.strictEqual(r.guaranteed_wages_eur, 300000, 'wages are still reported'); assert.ok(r.unknown_inputs.some(x => /proposed transfer fee/.test(x)));
  }
});
test('P3: the at-ceiling scenario only happens when explicitly chosen, is labelled by fee_basis, and then follows the ceiling', () => {
  const a = dealScenario({ deal_type: 'purchase', at_ceiling: true, fee_ceiling_eur: 1500000, wage_eur: 100000, years: 3 });
  assert.strictEqual(a.fee_basis, 'at_ceiling_scenario'); assert.strictEqual(a.first_year_cash_eur, 1600000); assert.strictEqual(a.total_commitment_eur, 1800000); assert.strictEqual(a.fee_within_ceiling, true);
  const b = dealScenario({ deal_type: 'purchase', at_ceiling: 'true', fee_ceiling_eur: 250000, wage_eur: 100000, years: 3 }); assert.strictEqual(b.first_year_cash_eur, 350000); assert.strictEqual(b.total_commitment_eur, 550000);
  const off = dealScenario({ deal_type: 'purchase', at_ceiling: '', fee_ceiling_eur: 250000, wage_eur: 100000, years: 3 }); assert.strictEqual(off.total_commitment_eur, 'unknown');
  const none = dealScenario({ deal_type: 'purchase', at_ceiling: true, wage_eur: 100000, years: 3 }); assert.strictEqual(none.total_commitment_eur, 'unknown'); assert.ok(none.unknown_inputs.some(x => /transfer-fee ceiling/.test(x)));
  assert.throws(() => dealScenario({ deal_type: 'purchase', at_ceiling: true, proposed_fee_eur: 1, fee_ceiling_eur: 5, wage_eur: 1, years: 1 }), /either a proposed fee or the at-ceiling/);
  assert.throws(() => dealScenario({ deal_type: 'purchase', at_ceiling: 'maybe' }), /true or false/); assert.throws(() => dealScenario({ deal_type: 'purchase', proposed_fee_eur: -1 }), /below 0/);
});
test('P3: loan cases are unchanged and ignore the ceiling; blank wage is not zero', () => {
  const a = dealScenario({ deal_type: 'loan', loan_fee_eur: 10000, wage_eur: 100000, loan_months: 6, wage_share_pct: 50, fee_ceiling_eur: 1 }); assert.strictEqual(a.guaranteed_wages_eur, 25000); assert.strictEqual(a.total_commitment_eur, 35000); assert.strictEqual(a.fee_basis, 'proposed');
  const b = dealScenario({ deal_type: 'loan', loan_fee_eur: 10000, wage_eur: 100000, loan_months: 6, wage_share_pct: 0 }); assert.strictEqual(b.total_commitment_eur, 10000);
  const c = dealScenario({ deal_type: 'purchase', proposed_fee_eur: 200000, wage_eur: '', years: 3 }); assert.strictEqual(c.total_commitment_eur, 'unknown'); assert.strictEqual(c.guaranteed_wages_eur, 'unknown');
  const d = dealScenario({ deal_type: 'purchase', proposed_fee_eur: 200000, wage_eur: 0, years: 3 }); assert.strictEqual(d.total_commitment_eur, 200000, 'an explicit wage of 0 is zero, a blank wage is unknown');
  assert.throws(() => checkDealSpec({ deal_type: 'purchase', at_ceiling_scenario: true, proposed_fee_eur: 5 }), /not both/); assert.throws(() => checkDealSpec({ proposed_fee_eur: -1 }), /0 or more/);
  assert.doesNotThrow(() => checkDealSpec({ deal_type: 'purchase', proposed_fee_eur: 0 })); assert.doesNotThrow(() => checkDealSpec({ deal_type: 'purchase', at_ceiling_scenario: true }));
});
test('six-month loan at 50 percent of a EUR 100,000 wage: 25,000 wages plus the loan fee', () => {
  const r = dealScenario({ deal_type: 'loan', wage_eur: 100000, loan_months: 6, wage_share_pct: 50, loan_fee_eur: 40000 });
  assert.strictEqual(r.guaranteed_wages_eur, 25000); assert.strictEqual(r.first_year_cash_eur, 65000); assert.strictEqual(r.total_commitment_eur, 65000);
  assert.strictEqual(r.loan_fee_eur, 40000); assert.strictEqual(r.loan_months, 6); assert.strictEqual(r.wage_share_pct, 50);
});
test('a loan longer than a year: first-year cash counts only twelve months of wages', () => {
  const r = dealScenario({ deal_type: 'loan', wage_eur: 120000, loan_months: 18, wage_share_pct: 100, loan_fee_eur: 0 });
  assert.strictEqual(r.guaranteed_wages_eur, 180000); assert.strictEqual(r.first_year_cash_eur, 120000); assert.strictEqual(r.total_commitment_eur, 180000);
});
test('a blank wage keeps an unknown total; a blank fee is unknown, never zero', () => {
  const a = dealScenario({ deal_type: 'purchase', proposed_fee_eur: 250000, wage_eur: '', years: 3 });
  assert.strictEqual(a.total_commitment_eur, 'unknown'); assert.strictEqual(a.guaranteed_wages_eur, 'unknown'); assert.strictEqual(a.first_year_cash_eur, 'unknown'); assert.ok(a.unknown_inputs.includes('annual gross wage'));
  const b = dealScenario({ deal_type: 'purchase', wage_eur: 100000, years: 3 });
  assert.strictEqual(b.guaranteed_wages_eur, 300000); assert.strictEqual(b.total_commitment_eur, 'unknown'); assert.strictEqual(b.transfer_fee_ceiling_eur, null); assert.ok(b.unknown_inputs.some(x => /proposed transfer fee/.test(x)));
  const c = dealScenario({ deal_type: 'loan', wage_eur: 100000, loan_months: 6, loan_fee_eur: 10000 });
  assert.strictEqual(c.total_commitment_eur, 'unknown'); assert.ok(c.unknown_inputs.includes('wage share'));
});
test('missing or bad deal type and bad numbers are refused', () => {
  assert.throws(() => dealScenario({ wage_eur: 1 }), /deal_type/); assert.throws(() => dealScenario({ deal_type: 'swap' }), /deal_type/);
  assert.throws(() => dealScenario({ deal_type: 'purchase', wage_eur: -1, years: 3 }), /below 0/); assert.throws(() => dealScenario({ deal_type: 'purchase', wage_eur: 'abc', years: 3 }), /number/);
  assert.throws(() => dealScenario({ deal_type: 'loan', wage_eur: 1, loan_months: 6, wage_share_pct: 120 }), /between 0 and 100/); assert.throws(() => dealScenario({ deal_type: 'loan', loan_months: 0 }), /whole number/);
  assert.throws(() => checkDealSpec({ deal_type: 'x' }), /deal_type/); assert.doesNotThrow(() => checkDealSpec({ deal_type: 'loan', loan_months: 6, wage_share_pct: 50, loan_fee_eur: 0 })); assert.doesNotThrow(() => checkDealSpec({}));
});
