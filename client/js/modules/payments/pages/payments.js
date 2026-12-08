import { api, ApiError } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash, showAlert } from '../../../lib/ui.js';
import { formatAmount, dmy } from '../../../lib/format.js';

export default async function page({ navigate, refreshSession }) {
  const [{ templates, autopayments, recent }, v] = await Promise.all([
    api.get('/payments'),
    view(import.meta.url, 'payments.html')
  ]);
  return {
    title: 'Платежи и переводы',
    body: v.render({
      templates: templates.map((t) => {
        const auto = autopayments.find((a) => a.template_id === t.id);
        const note = auto && auto.last_result && auto.last_result !== 'Выполнен' ? ` (${auto.last_result})` : '';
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
      }),
      recent: recent.map((p) => ({
        href: `/payments/${p.id}/receipt`,
        name: p.provider_name,
        meta: `${dmy(p.bank_date)}, ${p.requisite}${p.source === 'autopay' ? ', автоплатёж' : ''}`,
        sum: `−${formatAmount(p.amount + p.fee)}`
      }))
    }),
    mount(root) {
      // действие с последующим обновлением страницы; ошибка показывается сообщением вверху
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
