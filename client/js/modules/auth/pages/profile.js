import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { avatarOf } from '../../../lib/avatar.js';
import { iconRef } from '../../../lib/icons.js';
import { dmy, dateTime } from '../../../lib/format.js';

// Подпись и цвет метки по статусу проверки анкеты.
const KYC = {
  submitted: ['Анкета подана', ''],
  in_review: ['Анкета на проверке', ''],
  verified: ['Личность подтверждена', 'tag--good'],
  rejected: ['Анкета отклонена', 'tag--bad']
};

/** Личный кабинет - данные учётной записи и анкеты, контакты, смена пароля, защита и последние входы. */
export default async function page({ navigate, refreshSession }) {
  const [{ account, client, logins }, v] = await Promise.all([
    api.get('/profile'),
    view(import.meta.url, 'profile.html')
  ]);
  const fullName = client
    ? [client.lastName, client.firstName, client.patronymic].filter(Boolean).join(' ')
    : account.login;
  const [kycText, kycTone] = client ? (KYC[client.kycStatus] ?? KYC.submitted) : ['', ''];
  return {
    title: 'Личный кабинет',
    body: v.render({
      avatar: avatarOf({ login: account.login, lastName: client?.lastName, firstName: client?.firstName, size: 'xl' }),
      fullName,
      client,
      login: account.login,
      roleName: account.roleName,
      since: client?.since ? `клиент с ${dmy(client.since)}` : `в системе с ${dmy(account.createdAt)}`,
      kycCls: `tag ${kycTone}`,
      kycText,
      totp: account.totpEnabled,
      totpText: account.totpEnabled ? '2FA включена' : '2FA выключена',
      birthDate: client ? dmy(client.birthDate) : '',
      email: client?.email ?? '',
      logins: logins.map((l) => ({
        icon: iconRef(l.result === 'success' ? 'check' : 'lock'),
        at: dateTime(l.at),
        ip: `адрес ${l.ip || 'неизвестен'}`
      })),
      securityHint: account.totpEnabled ? 'Двухфакторная защита включена' : 'Включить вход с кодом',
      notifyHint: account.notifyEmail ? 'Дублируются на почту' : 'Только в интернет-банке'
    }),
    mount(root) {
      bindForm(root.querySelector('#contacts-form'), async (data) => {
        const result = await api.post('/profile/contacts', data);
        await refreshSession();
        flash('success', result.message);
        await navigate('/profile', { replace: true });
      });
      bindForm(root.querySelector('#login-form'), async (data) => {
        const result = await api.post('/profile/login', data);
        await refreshSession();
        flash('success', result.message);
        await navigate('/profile', { replace: true });
      });
      bindForm(root.querySelector('#password-form'), async (data) => {
        const result = await api.post('/profile/password', data);
        flash('success', result.message);
        await navigate('/profile', { replace: true });
      });
    }
  };
}
