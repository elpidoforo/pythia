'use strict';
// Fee and wage scenario for a brief: purchase or loan. Pure arithmetic in tested code (test/deal.test.js).
// Rules: a blank input is unknown, never zero. A fee of 0 is only used when the user entered 0 (a free transfer).
// No market fee numbers are invented here: every figure is an input from the brief or the user.
const { HttpError } = require('./util');
const DEAL_TYPES = ['purchase', 'loan'];
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
// Blank, null and undefined are unknown (null). Anything else must be a finite number >= 0.
function num(v, name) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'string' && v.trim() === '') return null;
  const n = typeof v === 'string' ? Number(v.trim()) : v;
  if (!isNum(n)) throw new HttpError(422, `${name} must be a number`);
  if (n < 0) throw new HttpError(422, `${name} cannot be below 0`);
  return n;
}
// Validation of the brief fields that describe the deal (stored in the brief spec; locked versions are never mutated).
function checkDealSpec(spec) {
  if (spec.deal_type != null && !DEAL_TYPES.includes(spec.deal_type)) throw new HttpError(422, 'deal_type must be purchase or loan');
  for (const k of ['loan_fee_eur', 'loan_months', 'wage_share_pct', 'contract_years']) if (spec[k] != null && !isNum(spec[k])) throw new HttpError(422, `${k} must be a number`);
  if (spec.loan_fee_eur != null && spec.loan_fee_eur < 0) throw new HttpError(422, 'loan_fee_eur cannot be below 0');
  if (spec.loan_months != null && (!Number.isInteger(spec.loan_months) || spec.loan_months < 1 || spec.loan_months > 60)) throw new HttpError(422, 'loan_months must be a whole number from 1 to 60');
  if (spec.wage_share_pct != null && (spec.wage_share_pct < 0 || spec.wage_share_pct > 100)) throw new HttpError(422, 'wage_share_pct must be between 0 and 100');
  if (spec.contract_years != null && (spec.contract_years <= 0 || spec.contract_years > 10)) throw new HttpError(422, 'contract_years must be above 0 and at most 10');
}
const UNKNOWN = 'unknown';
// in: { deal_type, fee_ceiling_eur, wage_eur (annual gross), years, loan_fee_eur, loan_months, wage_share_pct, wage_ceiling_eur }
// Purchase: guaranteed wages = wage * years; first-year cash = fee + wage * min(years, 1); total = fee + guaranteed wages.
// Loan: guaranteed wages = wage * (months / 12) * (share / 100); first-year cash = loan fee + wages for the first 12 months; total = loan fee + wages.
// Every total is the string 'unknown' when a part it needs is unknown. Wages are reported on their own even when the fee is unknown.
function dealScenario(i = {}) {
  const deal = i.deal_type;
  if (!DEAL_TYPES.includes(deal)) throw new HttpError(422, 'deal_type must be purchase or loan');
  const wage = num(i.wage_eur, 'wage_eur'), wageCeil = num(i.wage_ceiling_eur, 'wage_ceiling_eur');
  const out = { deal_type: deal, transfer_fee_ceiling_eur: null, annual_gross_wage_ceiling_eur: wageCeil, annual_gross_wage_eur: wage };
  const R = (v) => Math.round(v * 100) / 100;
  let fee, wages, wageNote;
  if (deal === 'purchase') {
    const years = num(i.years, 'years'); if (years != null && years <= 0) throw new HttpError(422, 'years must be above 0');
    fee = num(i.fee_ceiling_eur, 'fee_ceiling_eur'); out.transfer_fee_ceiling_eur = fee; out.contract_years = years;
    wages = wage != null && years != null ? R(wage * years) : null;
    out.first_year_wages_eur = wage != null && years != null ? R(wage * Math.min(years, 1)) : null;
  } else {
    const months = num(i.loan_months, 'loan_months'), share = num(i.wage_share_pct, 'wage_share_pct');
    if (months != null && (!Number.isInteger(months) || months < 1 || months > 60)) throw new HttpError(422, 'loan_months must be a whole number from 1 to 60');
    if (share != null && share > 100) throw new HttpError(422, 'wage_share_pct must be between 0 and 100');
    fee = num(i.loan_fee_eur, 'loan_fee_eur'); out.loan_fee_eur = fee; out.loan_months = months; out.wage_share_pct = share;
    wages = wage != null && months != null && share != null ? R(wage * (months / 12) * (share / 100)) : null;
    out.first_year_wages_eur = wage != null && months != null && share != null ? R(wage * (Math.min(months, 12) / 12) * (share / 100)) : null;
  }
  out.guaranteed_wages_eur = wages == null ? UNKNOWN : wages;
  out.first_year_cash_eur = fee != null && out.first_year_wages_eur != null ? R(fee + out.first_year_wages_eur) : UNKNOWN;
  out.total_commitment_eur = fee != null && wages != null ? R(fee + wages) : UNKNOWN;
  const miss = []; if (fee == null) miss.push(deal === 'loan' ? 'loan fee' : 'transfer-fee ceiling'); if (wage == null) miss.push('annual gross wage');
  if (deal === 'purchase' && out.contract_years == null) miss.push('contract years');
  if (deal === 'loan') { if (out.loan_months == null) miss.push('loan months'); if (out.wage_share_pct == null) miss.push('wage share'); }
  out.unknown_inputs = miss; // a missing input is named, never treated as 0
  out.wage_within_ceiling = wage != null && wageCeil != null ? wage <= wageCeil : null;
  out.is_scenario = true; // arithmetic on the inputs above, not a market price or an offer
  return out;
}
module.exports = { DEAL_TYPES, checkDealSpec, dealScenario };
