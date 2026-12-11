import { query } from '../../db/pool.js';

/* Модели скоринга - коэффициенты логистической регрессии и метрики качества. Активна одна модель. */

export async function findActive(db = { query }) {
  const { rows } = await db.query(
    'SELECT version, coefficients, metrics, samples, created_at FROM scoring_models WHERE active'
  );
  return rows[0] ?? null;
}

/** Номер последней обученной модели. */
export async function lastVersion(db) {
  const {
    rows: [r]
  } = await db.query('SELECT COALESCE(max(version), 0) AS v FROM scoring_models');
  return r.v;
}

/** Новая модель становится единственной активной. */
export async function insertActive(db, { version, model, metrics, samples }) {
  await db.query('UPDATE scoring_models SET active = false WHERE active');
  await db.query(
    'INSERT INTO scoring_models (version, coefficients, metrics, samples, active) VALUES (?, ?, ?, ?, true)',
    [version, JSON.stringify(model), JSON.stringify(metrics), samples]
  );
}
