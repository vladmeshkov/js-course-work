import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { dmy, dateTime, formatAmount } from '../../../lib/format.js';
import { flagOf } from '../../../lib/flags.js';
import { actionLabel } from '../../../lib/labels.js';

/** С какой доли лимита валютной позиции строка подсвечивается как близкая к пределу. */
const POSITION_WARN_PERCENT = 90;

const money = (v) => ({ neg: v < 0, text: formatAmount(v) });

/** Строки таблицы «Деньги банка» - корсчёт, касса и открытая валютная позиция с долей использованного лимита. */
const liquidityRows = (rows) =>
  rows.map((r) => ({
    flag: flagOf(r.currency, { round: true }),
    currency: r.currency,
    correspondent: money(r.correspondent),
    cash: money(r.cash),
    national: r.position === null,
    position: r.position === null ? '' : `${r.position > 0 ? '+' : ''}${formatAmount(r.position)}`,
    side: r.position >= 0 ? 'куплено' : 'продано',
    hasLimit: r.positionUsed !== null,
    hot: r.positionUsed >= POSITION_WARN_PERCENT,
    progress: Math.min(r.positionUsed, 100),
    used: `${r.positionUsed}%`
  }));

/**
 * Рабочее место сотрудника. Показатели и очереди сервер собирает по правам роли,
 * у администратора к ним добавляются состояние системы и деньги банка.
 */
export default async function page({ session }) {
  const [{ bankDate, metrics, queues, admin, sections }, v] = await Promise.all([
    api.get('/workplace'),
    view(import.meta.url, 'workplace.html')
  ]);
  // один раздел уже есть в меню и в показателях, отдельная плитка для него не нужна
  const sectionsTile =
    sections.length > 1
      ? v.part('sections', { sections: sections.map((x) => ({ ...x, iconSrc: `/img/3d/${x.icon}.webp` })) })
      : '';
  // одна очередь стоит рядом с разделами, иначе разделы идут отдельной строкой
  const sideBySide = queues.length === 1 && sections.length > 1;
  return {
    title: 'Рабочее место',
    body: v.render({
      who: `${session.user.roleName}, ${session.user.login}`,
      nothing: !metrics.length && !queues.length && !admin,
      // +1 - плитка банковской даты, она идёт первой; больше четырёх в ряд не ставим
      metricsCls: `metrics metrics--n${Math.min(metrics.length + 1, 4)}`,
      // dmy даёт ДД.ММ.ГГГГ - крупно день и месяц, мелко год
      dayMonth: dmy(bankDate).slice(0, 5),
      yearText: `Банковская дата, ${dmy(bankDate).slice(6)} г.`,
      metrics: metrics.map((m) => ({ ...m, iconSrc: m.icon ? `/img/3d/${m.icon}.webp` : '' })),
      queuesCls: queues.length > 1 || sideBySide ? 'split split--even' : 'stack',
      queues,
      sideBySide,
      sections: sectionsTile,
      admin,
      events: admin
        ? admin.events.map((e) => ({
            name: actionLabel(e.action),
            meta: `${e.login || 'система'}, ${dateTime(e.at)}`,
            ok: e.result === 'success'
          }))
        : [],
      currencies: admin ? admin.currencies.map((c) => ({ ...c, bad: !c.ok })) : [],
      unbalanced: admin && !admin.balanced,
      balanceText: admin && admin.balanced ? 'сходится' : 'есть расхождение',
      clearingText: admin ? `${admin.clearingQueue} в очереди` : '',
      bankDate: dmy(bankDate),
      noBackup: admin && !admin.lastBackup,
      backupText: admin ? admin.lastBackup || 'ещё не создавалась' : '',
      liquidity: admin && admin.liquidity ? liquidityRows(admin.liquidity) : null
    })
  };
}
