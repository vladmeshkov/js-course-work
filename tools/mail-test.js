// Проверка почты - npm run mail:test -- адрес@почта. Подключается к SMTP из .env, входит и отправляет тестовое письмо.
import { config } from '../server/config/index.js';
import { verify, sendTest } from '../server/modules/notifications/mail.service.js';

const to = process.argv[2];
if (!config.mail.host) {
  console.error(
    'SMTP_HOST в .env пуст: почта выключена. Заполните SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS.'
  );
  process.exit(1);
}
try {
  console.log(`Подключение к ${config.mail.host}:${config.mail.port} (${config.mail.secure ? 'SSL' : 'STARTTLS'})...`);
  await verify();
  console.log('Вход выполнен.');
  if (to) {
    await sendTest(to);
    console.log(`Тестовое письмо отправлено на ${to} от ${config.mail.from}. Проверьте также папку «Спам».`);
  } else {
    console.log('Чтобы отправить тестовое письмо, укажите адрес: npm run mail:test -- адрес@почта');
  }
} catch (error) {
  console.error(`Ошибка: ${error.message}`);
  if (/auth|535|534|login/i.test(error.message)) {
    console.error(
      'Похоже, неверный логин или пароль. Для Gmail, Яндекса и Mail.ru нужен пароль приложения, а не основной.'
    );
  }
  process.exit(1);
}
