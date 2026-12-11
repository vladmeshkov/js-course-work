import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { flash } from '../../../lib/ui.js';
import { bindChoiceForm } from '../choice-form.js';
import { dmy } from '../../../lib/format.js';

/** Анкета нового клиента - операционист подтверждает её или отклоняет с комментарием. */
export default async function page({ params, navigate }) {
  const [{ client }, v] = await Promise.all([
    api.get(`/staff/kyc/${params.id}`),
    view(import.meta.url, 'staff-kyc-review.html')
  ]);
  return {
    title: `Анкета ${client.lastName}`,
    body: v.render({
      ...client,
      fullName: `${client.lastName} ${client.firstName} ${client.patronymic || ''}`,
      birthDate: dmy(client.birthDate),
      email: client.email || '–',
      open: client.kycStatus === 'submitted'
    }),
    mount(root) {
      bindChoiceForm(root.querySelector('#decision-form'), async (data, decision) => {
        const result = await api.post(`/staff/kyc/${params.id}`, { decision, comment: data.comment });
        flash('success', result.message);
        await navigate('/staff/kyc');
      });
    }
  };
}
