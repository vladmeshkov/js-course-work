import { api, ApiError } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { flagOf } from '../../../lib/flags.js';
import { decimalComma } from '../../../lib/format.js';

/** Курсы и тарифы - спреды покупки и продажи по валютам, обновление курсов НБ РБ и настройки банка. */
export default async function page({ navigate }) {
  const [{ spreads, groups }, v] = await Promise.all([
    api.get('/admin/rates'),
    view(import.meta.url, 'admin-rates.html')
  ]);
  return {
    title: 'Курсы и тарифы',
    body: v.render({
      spreads: spreads.map((s) => {
        return {
          currency: s.currency,
          flag: flagOf(s.currency),
          scaleText: s.scale > 1 ? `за ${s.scale}` : '',
          rate: s.rate === null ? '–' : decimalComma(s.rate),
          buyName: `${s.currency}_buy`,
          buy: decimalComma(s.buy_percent),
          buyLabel: `Спред покупки ${s.currency}`,
          sellName: `${s.currency}_sell`,
          sell: decimalComma(s.sell_percent),
          sellLabel: `Спред продажи ${s.currency}`,
          // Курсы покупки и продажи считает сервер, клиент видит в блоке курсов те же числа.
          buyRate: s.buy_rate === null ? '–' : decimalComma(s.buy_rate.toFixed(4)),
          sellRate: s.sell_rate === null ? '–' : decimalComma(s.sell_rate.toFixed(4))
        };
      }),
      groups: groups.map((g) => ({ name: g.name, items: g.items.map((it) => ({ ...it, inputId: `s-${it.key}` })) }))
    }),
    mount(root) {
      const spreadsForm = root.querySelector('#spreads-form');
      const inputs = [...spreadsForm.querySelectorAll('input.mini')];
      const counter = root.querySelector('#rates-changes');
      const chips = [...spreadsForm.querySelectorAll('[data-spread]')];
      // счётчик несохранённых правок
      const count = () => {
        const n = inputs.filter((i) => i.value !== i.defaultValue).length;
        counter.textContent = n ? `Изменено значений: ${n}` : 'Изменений нет';
      };
      // выбор группы настроек
      const select = (active) => chips.forEach((c) => c.setAttribute('aria-selected', String(c === active)));
      spreadsForm.addEventListener('input', count);
      chips.forEach((chip) =>
        chip.addEventListener('click', () => {
          inputs.forEach((i) => {
            i.value = chip.dataset.spread;
          });
          select(chip);
          count();
        })
      );
      root.querySelector('#rates-reset').addEventListener('click', () => {
        inputs.forEach((i) => {
          i.value = i.defaultValue;
        });
        select(null);
        count();
      });

      const reload = () => navigate('/admin/rates', { replace: true });
      bindForm(spreadsForm, async (data) => {
        const result = await api.post('/admin/rates/spreads', data);
        flash('success', result.message);
        await reload();
      });
      bindForm(root.querySelector('#refresh-form'), async () => {
        const result = await api.post('/admin/rates/refresh');
        flash(result.level, result.message);
        await reload();
      });
      const settingsForm = root.querySelector('#settings-form');
      bindForm(settingsForm, async (data) => {
        try {
          const result = await api.post('/admin/rates/settings', data);
          flash('success', result.message);
        } catch (error) {
          // Строку настройки с ошибкой подсвечиваем, как поле формы. Делаем это в следующем такте:
          // bindForm перед показом ошибок снимает всю старую подсветку.
          if (error instanceof ApiError) {
            setTimeout(() => {
              for (const name of Object.keys(error.fields))
                settingsForm.querySelector(`[name="${name}"]`)?.closest('.setting')?.classList.add('field--error');
            }, 0);
          }
          throw error;
        }
        await reload();
      });
    }
  };
}
