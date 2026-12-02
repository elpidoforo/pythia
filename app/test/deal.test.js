'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { dealScenario, checkDealSpec } = require('../lib/deal');
test('free transfer, EUR 100,000 a year for three years: 300,000 guaranteed wages', () => {
  const r = dealScenario({ deal_type: 'purchase', fee_ceiling_eur: 0, wage_eur: 100000, years: 3, wage_ceiling_eur: 120000 });
  assert.strictEqual(r.guaranteed_wages_eur, 300000); assert.strictEqual(r.total_commitment_eur, 300000); assert.strictEqual(r.first_year_cash_eur, 100000); assert.strictEqual(r.wage_within_ceiling, true);
});
test('purchase adds the fee ceiling to first-year cash and the total', () => {
  const r = dealScenario({ deal_type: 'purchase', fee_ceiling_eur: 250000, wage_eur: 100000, years: 3 });
  assert.strictEqual(r.first_year_cash_eur, 350000); assert.strictEqual(r.total_commitment_eur, 550000); assert.strictEqual(r.transfer_fee_ceiling_eur, 250000);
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
  const a = dealScenario({ deal_type: 'purchase', fee_ceiling_eur: 250000, wage_eur: '', years: 3 });
  assert.strictEqual(a.total_commitment_eur, 'unknown'); assert.strictEqual(a.guaranteed_wages_eur, 'unknown'); assert.strictEqual(a.first_year_cash_eur, 'unknown'); assert.ok(a.unknown_inputs.includes('annual gross wage'));
  const b = dealScenario({ deal_type: 'purchase', wage_eur: 100000, years: 3 });
  assert.strictEqual(b.guaranteed_wages_eur, 300000); assert.strictEqual(b.total_commitment_eur, 'unknown'); assert.strictEqual(b.transfer_fee_ceiling_eur, null); assert.ok(b.unknown_inputs.includes('transfer-fee ceiling'));
  const c = dealScenario({ deal_type: 'loan', wage_eur: 100000, loan_months: 6, loan_fee_eur: 10000 });
  assert.strictEqual(c.total_commitment_eur, 'unknown'); assert.ok(c.unknown_inputs.includes('wage share'));
});
test('missing or bad deal type and bad numbers are refused', () => {
  assert.throws(() => dealScenario({ wage_eur: 1 }), /deal_type/); assert.throws(() => dealScenario({ deal_type: 'swap' }), /deal_type/);
  assert.throws(() => dealScenario({ deal_type: 'purchase', wage_eur: -1, years: 3 }), /below 0/); assert.throws(() => dealScenario({ deal_type: 'purchase', wage_eur: 'abc', years: 3 }), /number/);
  assert.throws(() => dealScenario({ deal_type: 'loan', wage_eur: 1, loan_months: 6, wage_share_pct: 120 }), /between 0 and 100/); assert.throws(() => dealScenario({ deal_type: 'loan', loan_months: 0 }), /whole number/);
  assert.throws(() => checkDealSpec({ deal_type: 'x' }), /deal_type/); assert.doesNotThrow(() => checkDealSpec({ deal_type: 'loan', loan_months: 6, wage_share_pct: 50, loan_fee_eur: 0 })); assert.doesNotThrow(() => checkDealSpec({}));
});
