const { getDb } = require('../db');

function formatComboRow(row) {
  if (!row) return null;
  return {
    ...row,
    is_active: row.is_active === 0 ? 0 : 1,
    models: JSON.parse(row.models || '[]')
  };
}

function listCombos() {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM combos ORDER BY created_at DESC").all();
  return rows.map(formatComboRow);
}

function getComboByName(name, { activeOnly = false } = {}) {
  const db = getDb();
  const sql = activeOnly
    ? "SELECT * FROM combos WHERE name = ? AND COALESCE(is_active, 1) = 1"
    : "SELECT * FROM combos WHERE name = ?";
  const row = db.prepare(sql).get(name);
  return formatComboRow(row);
}

function createCombo({ name, strategy = 'fallback', models = [], is_active = 1 }) {
  const db = getDb();
  const id = 'combo_' + Math.random().toString(36).substring(2, 10);
  const modelsJson = JSON.stringify(models);
  const activeFlag = is_active === 0 || is_active === false ? 0 : 1;
  db.prepare(`
    INSERT INTO combos (id, name, strategy, models, is_active)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      strategy = excluded.strategy,
      models = excluded.models,
      is_active = excluded.is_active,
      updated_at = CURRENT_TIMESTAMP
  `).run(id, name, strategy, modelsJson, activeFlag);
  return getComboByName(name);
}

function deleteCombo(id) {
  const db = getDb();
  db.prepare("DELETE FROM combos WHERE id = ?").run(id);
  return { success: true };
}

function updateCombo(id, { name, strategy, models, is_active }) {
  const db = getDb();
  const fields = [];
  const params = [];
  if (name !== undefined) { fields.push("name = ?"); params.push(name); }
  if (strategy !== undefined) { fields.push("strategy = ?"); params.push(strategy); }
  if (models !== undefined) { fields.push("models = ?"); params.push(JSON.stringify(models)); }
  if (is_active !== undefined) {
    fields.push("is_active = ?");
    params.push(is_active === 0 || is_active === false ? 0 : 1);
  }
  fields.push("updated_at = CURRENT_TIMESTAMP");
  params.push(id);

  const info = db.prepare(`UPDATE combos SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  if (info.changes === 0) return null;
  const row = db.prepare("SELECT * FROM combos WHERE id = ?").get(id);
  return formatComboRow(row);
}

function toggleCombo(id, isActive) {
  const db = getDb();
  const current = db.prepare("SELECT * FROM combos WHERE id = ?").get(id);
  if (!current) return null;
  const currentActive = current.is_active === 0 ? 0 : 1;
  const nextActive = isActive !== undefined
    ? (isActive === 0 || isActive === false ? 0 : 1)
    : (currentActive ? 0 : 1);
  return updateCombo(id, { is_active: nextActive });
}

module.exports = {
  listCombos,
  getComboByName,
  createCombo,
  deleteCombo,
  updateCombo,
  toggleCombo
};
