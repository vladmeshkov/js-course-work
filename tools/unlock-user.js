// Снимает блокировку учётной записи (в том числе после неудачных попыток входа) - npm run user:unlock -- логин
import { pool } from '../server/db/pool.js';
import * as userModel from '../server/modules/auth/user.model.js';

const login = process.argv[2];
if (!login) {
  console.log('Использование: npm run user:unlock -- логин');
} else {
  const user = await userModel.findByLogin(login);
  if (!user) {
    console.log(`Пользователь «${login}» не найден.`);
  } else {
    await userModel.unlock(user.id);
    console.log(`Учётная запись «${login}» разблокирована, счётчик неудачных входов сброшен.`);
  }
}
await pool.end();
