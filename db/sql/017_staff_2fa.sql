-- Включено по умолчанию - без настроенной 2FA сотрудник не попадёт в рабочие разделы.
INSERT INTO settings (`key`, value, description) VALUES
  ('security.require_2fa_staff', '1', 'Обязательная двухфакторная защита для сотрудников банка: 1 да, 0 нет');
