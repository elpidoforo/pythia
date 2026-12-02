'use strict';
// Shared core tables. Every row carries tenant_id: tenants never see each other's data.
const { migrate } = require('./db');
migrate('core_001', `
CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE TABLE users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), name TEXT NOT NULL, role TEXT NOT NULL);
CREATE TABLE audit (seq INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, tenant_id TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, entity TEXT, entity_id TEXT, payload TEXT, prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
CREATE INDEX audit_tenant ON audit(tenant_id, seq);
CREATE TABLE competitions (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, tier INTEGER NOT NULL, strength REAL NOT NULL);
CREATE TABLE clubs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, competition_id TEXT NOT NULL, strength REAL NOT NULL, squad_depth_cb INTEGER NOT NULL DEFAULT 4);
CREATE TABLE players (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, dob TEXT NOT NULL, position TEXT NOT NULL, role TEXT, foot TEXT, club_id TEXT, contract_end TEXT, wage_eur INTEGER, wage_status TEXT NOT NULL DEFAULT 'unknown', availability TEXT NOT NULL DEFAULT 'unknown', minor INTEGER NOT NULL DEFAULT 0);
CREATE INDEX players_tenant ON players(tenant_id, position);
CREATE TABLE player_seasons (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, season TEXT NOT NULL, competition_id TEXT NOT NULL, club_id TEXT NOT NULL, minutes INTEGER NOT NULL, m_prog_passes REAL, m_aerials_won REAL, m_def_actions REAL, m_final_third_passes REAL, m_av90 REAL, source_id TEXT);
CREATE INDEX ps_player ON player_seasons(tenant_id, player_id);
CREATE TABLE transfers (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, position TEXT NOT NULL, move_date TEXT NOT NULL, from_comp_id TEXT NOT NULL, to_comp_id TEXT NOT NULL, to_club_id TEXT NOT NULL, fee_eur INTEGER, fee_type TEXT NOT NULL, age_at_move REAL NOT NULL, pre_minutes INTEGER NOT NULL, pre_av90 REAL NOT NULL, post_av90 REAL, squad_depth INTEGER NOT NULL, minutes_180d INTEGER, minutes_12m INTEGER, success_450_180 INTEGER, success_900_12m INTEGER);
CREATE INDEX transfers_tenant ON transfers(tenant_id, position, move_date);
CREATE TABLE sources (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, licence_type TEXT NOT NULL, commercial_use TEXT NOT NULL, export_allowed INTEGER NOT NULL, renewal_date TEXT, notes TEXT);
`);
module.exports = {};
