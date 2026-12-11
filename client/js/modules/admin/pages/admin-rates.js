import { api, ApiError } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { flagOf } from '../../../lib/flags.js';
import { decimalComma } from '../../../lib/format.js';

export default async function page({ navigate }) {
  const [{ spreads, groups }, v] = await Promise.all([
    api.get('/admin/rates'),
    view(import.meta.url, 'admin-rates.html')
  ]);
  return {
    title: 'Курсы и тарифы',
    body: v.render({
      spreads: spreads.map((s) => {
        const unit = s.rate === null ? null : s.rate / s.scale;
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
          buyRate: unit === null ? '–' : decimalComma((unit * s.scale * (1 - s.buy_percent / 100)).toFixed(4)),
          sellRate: unit === null ? '–' : decimalComma((unit * s.scale * (1 + s.sell_percent / 100)).toFixed(4))
        };
      }),
      groups: groups.map((g) => ({ name: g.name, items: g.items.map((it) => ({ ...it, inputId: `s-${it.key}` })) }))
    }),
    mount(root) {
      const spreadsForm = root.querySelector('#spreads-form');
      const inputs = [...spreadsForm.querySelectorAll('input.mini')];
      const counter = root.querySelector('#rates-changes');
      const chips = [...spreadsForm.querySelectorAll('[data-spread]')];
      const count = () => {
        const n = inputs.filter((i) => i.value !== i.defaultValue).length;
        counter.textContent = n ? `Изменено значений: ${n}` : 'Изменений нет';
      };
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
          // строка настройки с ошибкой подсвечивается, как поле формы
          if (error instanceof ApiError) {
            // после bindForm: он сбрасывает подсветку перед показом ошибок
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
