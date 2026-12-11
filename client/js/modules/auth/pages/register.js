import { view } from '../../../lib/view.js';
import { api } from '../../../lib/api.js';
import { bindForm, flash } from '../../../lib/ui.js';

/** Регистрация клиента - анкета и учётная запись. Анкету потом проверяет операционист. */
export default async function page({ navigate }) {
  return {
    title: 'Стать клиентом',
    body: (await view(import.meta.url, 'register.html')).render(),
    mount(root) {
      bindForm(root.querySelector('#register-form'), async (data) => {
        const result = await api.post('/register', data);
        flash('success', result.message);
        await navigate('/login');
      });
    }
  };
}
