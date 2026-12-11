import * as profileService from './profile.service.js';

/** Личный кабинет - учётная запись, анкета, защита и последние входы. */
export async function show(req, res) {
  res.json(await profileService.view(req.user));
}

export async function changePassword(req, res) {
  // текущая сессия остаётся, остальные сессии пользователя завершаются
  req.session.sessionVersion = await profileService.changePassword(req.user, req.body, req.ip);
  res.json({ status: 'ok', message: 'Пароль изменён' });
}

/** Телефон и почта. */
export async function updateContacts(req, res) {
  await profileService.updateContacts(req.user.id, req.body);
  res.json({ status: 'ok', message: 'Контакты сохранены' });
}

/** Смена логина, нужен текущий пароль. */
export async function changeLogin(req, res) {
  const login = await profileService.changeLogin(req.user, req.body, req.ip);
  res.json({ status: 'ok', login, message: `Логин изменён на ${login}` });
}
