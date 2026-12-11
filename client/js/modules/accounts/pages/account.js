import { opIconOf } from '../../../lib/icons.js';
import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { formatAmount, formatIban, dmy } from '../../../lib/format.js';
import { documentLabel } from '../../../lib/labels.js';

/** Счёт - остаток, действия и последние операции. */
export default async function page({ params, navigate }) {
  const [{ account, operations }, v] = await Promise.all([
    api.get(`/accounts/${params.id}`),
    view(import.meta.url, 'account.html')
  ]);
  // Закрыть можно только пустой текущий или накопительный счёт. Счета вкладов и кредитов закрываются вместе с продуктом.
  const closable = account.balance === 0 && ['current', 'savings'].includes(account.kind);
  return {
    title: account.title,
    body: v.render({
      title: account.title,
      balance: formatAmount(account.balance),
      currency: account.currency,
      heldText:
        account.held > 0
          ? `Доступно ${formatAmount(account.balance - account.held)} ${account.currency}: ${formatAmount(account.held)} зарезервировано под операции на проверке или в обработке`
          : '',
      iban: formatIban(account.iban),
      topup: ['current', 'savings'].includes(account.kind) && account.status !== 'closed',
      topupHref: `/accounts/topup?to=${account.id}`,
      transferHref: `/transfers/new?kind=client&from=${account.id}`,
      statementHref: `/accounts/${account.id}/statement`,
      certificateHref: `/api/accounts/${account.id}/certificate.pdf`,
      closable,
      operations: operations.map((o) => ({
        op: opIconOf(o.type, o.description, o.signed > 0),
        title: o.description || documentLabel(o.type),
        date: dmy(o.bank_date),
        amountClass: `amount${o.signed > 0 ? ' text-good' : ''}`,
        amount: `${o.signed > 0 ? '+' : ''}${formatAmount(o.signed)}`,
        currency: o.currency
      }))
    }),
    mount(root) {
      bindForm(root.querySelector('#close-form'), async () => {
        const result = await api.post(`/accounts/${account.id}/close`);
        flash('success', result.message);
        await navigate('/accounts');
      });
    }
  };
}
