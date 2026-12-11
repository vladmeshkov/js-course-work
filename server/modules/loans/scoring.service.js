import { decimalComma } from '../../shared/money.js';
import { withTransaction } from '../../db/pool.js';
import * as scoringModel from './scoring.model.js';
import { FEATURES, featuresOf, predict, train, evaluate, syntheticHistory } from './regression.js';
import * as settingsModel from '../settings/settings.model.js';

/*
 * Регрессионный скоринг заявок. Активная модель хранится в таблице scoring_models. Если модели нет
 * (база только что создана), заявки оценивает балльная карта из scoring-card.js.
 */

// 80 % выборки идёт на обучение, остальное - на проверку
const TRAIN_SHARE = 0.8;
// Порог PD для метрики точности. Дефолтов в выборке около 10 %,
// и при пороге 0,5 модель почти всех считала бы надёжными.
const ACCURACY_PD_THRESHOLD = 0.15;

export const activeModel = (db) => scoringModel.findActive(db);

/**
 * Обучает новую модель на синтетической истории, проверяет её на отложенной выборке и делает активной.
 * @returns {Promise<{version:number, metrics:object}>}
 */
export async function trainAndActivate({ samples = 6000, seed = 2026 } = {}) {
  const { x, y } = syntheticHistory(samples, seed);
  const cut = Math.floor(samples * TRAIN_SHARE);
  const model = train(x.slice(0, cut), y.slice(0, cut));
  const metrics = evaluate(model, x.slice(cut), y.slice(cut), ACCURACY_PD_THRESHOLD);
  // Смена модели в одной транзакции - заявки не застанут момент, когда активной модели нет.
  const version = await withTransaction(async (db) => {
    const next = (await scoringModel.lastVersion(db)) + 1;
    await scoringModel.insertActive(db, { version: next, model, metrics, samples });
    return next;
  });
  return { version, metrics, model };
}

/** Создаёт модель, если её ещё нет (начальная настройка). */
export async function ensureModel() {
  return (await activeModel()) ? null : trainAndActivate();
}

const pct = (v) => decimalComma(Math.round(v * 10) / 10);

/** «1 год», «3 года», «31 год», «25 лет»; дробное число лет - «2,5 года». */
export function yearsWord(n) {
  if (!Number.isInteger(n)) return 'года';
  const d = n % 10,
    h = n % 100;
  if (d === 1 && h !== 11) return 'год';
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return 'года';
  return 'лет';
}

const FEATURE_TEXT = {
  age: (v) => `${Math.round(v)} ${yearsWord(Math.round(v))}`,
  incomeLog: (v) => `${Math.round(Math.exp(v))} BYN в месяц`,
  dti: (v) => `${pct(v)} %`,
  experienceYears: (v) => `${pct(v)} ${yearsWord(v)}`,
  dependents: (v) => `${Math.round(v)}`,
  loanToIncome: (v) => `${pct(v * 100)} % годового дохода`
};

/**
 * Пояснения по признакам для специалиста. Вклад признака в PD - разница между вероятностью с реальным значением
 * и со средним значением этого признака (в процентных пунктах).
 */
function featureNotes(coefficients, features, pd) {
  return FEATURES.map((f, j) => {
    const atMean = features.map((v, k) => (k === j ? coefficients.mean[j] : v));
    const delta = (pd - predict(coefficients, atMean).pd) * 100;
    return { factor: f.label, points: Math.round(delta * 10) / 10, text: FEATURE_TEXT[f.key](features[j]) };
  });
}

/**
 * Оценка заявки моделью. Нагрузка выше предела - всегда отказ.
 * Дальше решает PD. До порога одобрения (и сумма в пределах автолимита) - одобрение,
 * до порога рассмотрения - к специалисту, выше - отказ.
 * @param {{coefficients:object, version:number}} model
 * @param {{age:number, income:number, dti:number, experienceMonths:number, dependents:number, amount:number}} application
 * @param {{maxDti:number, autoLimit:number}} limits
 */
export async function assess(model, application, limits) {
  const features = featuresOf(application);
  const { pd } = predict(model.coefficients, features);
  const pdApprove = await settingsModel.getNumber('loan.pd_approve');
  const pdManual = await settingsModel.getNumber('loan.pd_manual');
  const pdPercent = pd * 100;

  const notes = [
    {
      factor: 'Вероятность дефолта',
      points: Math.round(pdPercent * 10) / 10,
      text: `${pct(pdPercent)} % (порог одобрения ${pdApprove} %, рассмотрения ${pdManual} %), модель версии ${model.version}`
    },
    ...featureNotes(model.coefficients, features, pd)
  ];

  let decision;
  if (application.dti > limits.maxDti) decision = 'reject';
  else if (pdPercent <= pdApprove && application.amount <= limits.autoLimit) decision = 'approve';
  else if (pdPercent <= pdManual) decision = 'manual';
  else decision = 'reject';
  return {
    score: Math.max(0, Math.min(100, Math.round(100 - pdPercent))),
    dti: Math.round(application.dti * 100) / 100,
    decision,
    notes,
    pdPercent: Math.round(pdPercent * 100) / 100,
    modelVersion: model.version
  };
}
