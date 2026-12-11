import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { formatAmount, dateTime, waiting } from '../../../lib/format.js';

/** Очередь задержанных переводов и список клиентов на особом контроле. */
export default async function page() {
  const [{ cases, special }, v] = await Promise.all([
    api.get('/staff/fraud'),
    view(import.meta.url, 'staff-fraud.html')
  ]);
  return {
    title: 'Антифрод',
    body: v.render({
      queueText: cases.length ? `В очереди: ${cases.length}` : 'Очередь пуста',
      cases: cases.map((c) => ({
        href: `/staff/fraud/${c.id}`,
        head: `№ ${c.id}, ждёт ${waiting(c.created_at)}`,
        tagCls: `stub__st tag ${c.special_control ? 'tag--bad' : 'tag--accent'}`,
        tag: c.special_control ? 'особый контроль' : 'задержан',
        login: c.login,
        amount: formatAmount(c.amount),
        currency: c.currency,
        meta: `${c.interbank ? 'Перевод в другой банк' : 'Перевод клиенту банка'}, риск ${c.score} баллов`
      })),
      special: special.map((c) => ({
        login: c.login,
        meta: `${dateTime(c.created_at)}, случай № ${c.id}`,
        amount: formatAmount(c.amount_byn)
      }))
    })
  };
}
