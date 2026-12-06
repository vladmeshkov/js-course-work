import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { percent } from '../../../lib/format.js';
import { ratesBlock, mountConverter } from '../../../lib/rates-block.js';
import { icon } from '../../../lib/icons.js';
import { NEWS } from '../../news/news-data.js';
import { newsCard } from '../../news/news-ui.js';

/** Главная для гостя. Вошедший пользователь сразу попадает в свой кабинет. */
export default async function page({ session }) {
  if (session.user) return { redirect: session.user.roleCode === 'client' ? '/cabinet' : '/workplace' };
  const { maxDepositRate, minLoanRate, rates } = await api.get('/home');
  return {
    title: 'ТалерБанк',
    body: html`<section class="duo duo--hero">
  <div class="hero-dark">
    <h1>Откройте счёт, не выходя из дома</h1>
    <p>Нужны паспорт и номер телефона. Деньги и карта доступны сразу после проверки анкеты.</p>
    <div class="actions">
      <a class="btn btn--lg" href="/register">Стать клиентом</a>
      <a class="btn btn--lg btn--outline-light" href="/deposits">Посмотреть вклады</a>
    </div>
    <img class="hero-dark__coin" src="/img/3d/coin-stand.webp" alt="Объёмная монета ТалерБанка на металлической подставке" width="350" height="388">
  </div>
  <div class="prod-panel">
    <div class="between"><h2>Вклады и кредиты</h2><a class="link" href="/loans">Калькулятор →</a></div>
    <a class="prod-mini" href="/deposits">
      <span class="prod-mini__img"><img src="/img/3d/deposit.webp" alt="" width="84" height="84"></span>
      <span class="prod-mini__body"><b>Вклады</b><span class="prod-mini__chips"><span>Онлайн</span><span>Капитализация</span><span>От 100 BYN</span></span></span>
      <span class="prod-mini__rate"><small>до</small>${percent(maxDepositRate)}%<small>годовых</small></span>
    </a>
    <a class="prod-mini prod-mini--accent" href="/loans">
      <span class="prod-mini__img"><img src="/img/3d/percent.webp" alt="" width="84" height="84"></span>
      <span class="prod-mini__body"><b>Кредиты</b><span class="prod-mini__chips"><span>До 50 000 BYN</span><span>До 60 мес.</span><span>Решение онлайн</span></span></span>
      <span class="prod-mini__rate"><small>от</small>${percent(minLoanRate)}%<small>годовых</small></span>
    </a>
    <a class="prod-mini" href="/cards">
      <span class="prod-mini__img"><img src="/img/3d/card.webp" alt="" width="84" height="84"></span>
      <span class="prod-mini__body"><b>Карты</b><span class="prod-mini__chips"><span>Виртуальная за минуту</span><span>Лимиты</span></span></span>
      <span class="prod-mini__rate"><small>выпуск</small>0 BYN<small>бесплатно</small></span>
    </a>
  </div>
</section>
${ratesBlock(rates)}
<section class="why">
  <h2 class="sec-title">Почему ТалерБанк</h2>
  <div class="why__grid">
    <div class="why__item"><img src="/img/3d/shield.webp" alt="" width="72" height="72" loading="lazy"><span class="why__num">2FA</span><b>Деньги под защитой</b><span>Вход с кодом из приложения, подтверждение переводов кодом из письма, контроль подозрительных операций.</span></div>
    <div class="why__item"><img src="/img/3d/phone-wifi.webp" alt="" width="72" height="72" loading="lazy"><span class="why__num">24/7</span><b>Всё в интернет-банке</b><span>Счета в пяти валютах, переводы, оплата услуг, вклады и кредиты без визита в отделение.</span></div>
    <div class="why__item"><img src="/img/3d/growth.webp" alt="" width="72" height="72" loading="lazy"><span class="why__num">0 BYN</span><b>Честные условия</b><span>Открытие и обслуживание счёта бесплатно, переводы внутри банка без комиссии, тарифы открыты.</span></div>
    <div class="why__item"><img src="/img/3d/safe.webp" alt="" width="72" height="72" loading="lazy"><span class="why__num">${percent(maxDepositRate)}%</span><b>Доходные вклады</b><span>Доход виден до открытия: калькулятор считает по дням, ставка фиксируется в договоре.</span></div>
  </div>
</section>
<section class="steps">
  <h2 class="sec-title">Как стать клиентом</h2>
  <ol class="steps__grid">
    <li class="steps__item"><span class="steps__no">1</span><img src="/img/3d/laptop.webp" alt="" width="84" height="84" loading="lazy"><b>Заполните анкету</b><span>Паспортные данные, телефон и почта. Данные паспорта хранятся в зашифрованном виде.</span><span class="steps__time">${icon('check', 16)}около 5 минут</span></li>
    <li class="steps__item"><span class="steps__no">2</span><img src="/img/3d/hourglass.webp" alt="" width="84" height="84" loading="lazy"><b>Дождитесь проверки</b><span>Сотрудник банка проверит анкету и пришлёт уведомление на почту.</span><span class="steps__time">${icon('check', 16)}в течение рабочего дня</span></li>
    <li class="steps__item"><span class="steps__no">3</span><img src="/img/3d/coins-up.webp" alt="" width="84" height="84" loading="lazy"><b>Пользуйтесь счётом</b><span>Счёт в BYN откроется автоматически: выпустите карту, пополните счёт, откройте вклад.</span><span class="steps__time">${icon('check', 16)}сразу после проверки</span></li>
  </ol>
  <div class="steps__cta"><a class="btn btn--lg" href="/register">Заполнить анкету</a><span class="muted">Нужен только паспорт</span></div>
</section>
<section class="news-block">
  <div class="between"><h2 class="sec-title">Новости</h2><a class="link" href="/news">Все новости →</a></div>
  <div class="news-grid">${NEWS.slice(0, 3).map(newsCard)}</div>
</section>
<section class="card-banner">
  <div class="card-banner__text">
    <h2>Карта к счёту за минуту</h2>
    <p>Выпустите карту в кабинете: лимиты, блокировка и покупки в интернете включаются одним переключателем.</p>
    <a class="btn btn--lg" href="/register">Стать клиентом</a>
  </div>
  <img src="/img/3d/card.webp" alt="Платёжная карта ТалерБанка" width="300" height="222" loading="lazy">
</section>`,
    mount: mountConverter
  };
}
