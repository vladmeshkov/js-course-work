import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { formatAmount, dmy } from '../../../lib/format.js';

/** Клиринг - платежи в другие банки, ждущие закрытия дня, прошлые пакеты и список банков-участников. */
export default async function page() {
  const [{ queue, batches, banks }, v] = await Promise.all([
    api.get('/admin/clearing'),
    view(import.meta.url, 'admin-clearing.html')
  ]);
  return {
    title: 'Клиринг',
    body: v.render({
      queue: queue.map((q) => ({
        title: `${q.counterparty_name}, ${q.bank_name}`,
        info: `платёж № ${q.id}, комиссия ${formatAmount(q.fee)} BYN${q.active ? '' : ', банк не принимает платежи'}`,
        amount: formatAmount(q.amount)
      })),
      batches: batches.map((b) => ({
        date: dmy(b.bank_date),
        info: `отправлено ${b.transfers}, отклонено ${b.rejected}`,
        total: formatAmount(b.total)
      })),
      banks: banks.map((b) => ({
        name: b.name,
        info: `код ${b.code}, BIC ${b.bic}`,
        tagClass: `tag ${b.active ? 'tag--good' : 'tag--bad'}`,
        state: b.active ? 'принимает платежи' : 'не принимает'
      }))
    })
  };
}
