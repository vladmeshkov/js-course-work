import { api, ApiError, query as queryString } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { loadPager } from '../../../lib/pager.js';
import { bindForm, flash, showAlert } from '../../../lib/ui.js';
import { formatAmount, dmy } from '../../../lib/format.js';

/** Строки платежей со ссылками на квитанции и переключатель страниц. */
const receiptsData = (pager, { rows, ...paging }) => ({
  rows: rows.map((p) => ({
    href: `/payments/${p.id}/receipt`,
    name: p.provider_name,
    meta: `${dmy(p.bank_date)}, ${p.requisite}${p.source === 'autopay' ? ', автоплатёж' : ''}`,
    sum: `−${formatAmount(p.amount + p.fee)}`
  })),
  pager: pager(paging, { label: 'Страницы платежей', noun: 'Платежи' })
});

/** Шаблон платежа и привязанный к нему автоплатёж (если есть). */
function templateRow(t, autopayments) {
  const auto = autopayments.find((a) => a.template_id === t.id);
  // Причину показываем, только если последний автоплатёж не прошёл.
  const note = auto?.last_result && auto.last_result !== 'Выполнен' ? ` (${auto.last_result})` : '';
  return {
    id: t.id,
    name: t.name,
    info: `${t.provider_name}, ${t.requisite}`,
    auto,
    autoText: auto
      ? `Автоплатёж ${formatAmount(auto.amount)} BYN, каждое ${auto.day_of_month}-е число, следующий ${dmy(auto.next_date)}${note}`
      : '',
    payHref: `/payments/pay/${t.provider_id}?template=${t.id}`,
    amount: t.amount ? formatAmount(t.amount) : '',
    confirm: `Удалить шаблон «${t.name}»?`
  };
}

/** Платежи - шаблоны с автоплатежами и последние оплаты с квитанциями (по 10 на страницу). */
export default async function page({ query, navigate, refreshSession }) {
  const [{ templates, autopayments, recent }, v, pager] = await Promise.all([
    api.get('/payments', { page: query.page }),
    view(import.meta.url, 'payments.html'),
    loadPager()
  ]);
  const receiptsPart = (data) => v.part('receipts', receiptsData(pager, data));
  return {
    title: 'Платежи и переводы',
    body: v.render({
      templates: templates.map((t) => templateRow(t, autopayments)),
      receiptsShown: recent.total > 0,
      receipts: receiptsPart(recent)
    }),
    mount(root) {
      // Страницы квитанций - перерисовываем только список, номер страницы кладём в адрес.
      const receipts = root.querySelector('#receipts');
      receipts?.addEventListener('click', async (event) => {
        const button = event.target.closest('[data-page]');
        if (!button || button.disabled) return;
        button.classList.add('is-loading');
        try {
          const data = await api.get('/payments', { page: button.dataset.page });
          receipts.replaceChildren(receiptsPart(data.recent));
          const page = data.recent.page > 1 ? data.recent.page : '';
          history.replaceState(null, '', '/payments' + queryString({ page }));
          receipts.scrollIntoView({ block: 'start' });
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          button.classList.remove('is-loading');
          showAlert(root, 'error', error.message);
        }
      });
      // Действие с последующим обновлением страницы. Ошибку показываем сообщением вверху.
      const act = async (button, request, type) => {
        if (button) button.disabled = true;
        try {
          const result = await request();
          await refreshSession();
          flash(type, result.message);
          await navigate('/payments', { replace: true });
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          if (button) button.disabled = false;
          showAlert(root, 'error', Object.values(error.fields).join('. ') || error.message);
        }
      };
      root
        .querySelectorAll('[data-autopay-cancel]')
        .forEach((button) =>
          button.addEventListener('click', () =>
            act(button, () => api.post(`/payments/autopay/${button.dataset.autopayCancel}/cancel`), 'info')
          )
        );
      root
        .querySelectorAll('form[data-template-delete]')
        .forEach((form) =>
          bindForm(form, () =>
            act(null, () => api.post(`/payments/templates/${form.dataset.templateDelete}/delete`), 'info')
          )
        );
      root.querySelectorAll('form[data-autopay]').forEach((form) =>
        bindForm(form, async (data) => {
          await act(null, () => api.post(`/payments/templates/${form.dataset.autopay}/autopay`, data), 'success');
        })
      );
    }
  };
}
