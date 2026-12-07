-- Повтор неудачной отправки письма не раньше назначенного времени (пауза растёт с номером попытки)
ALTER TABLE mail_outbox ADD COLUMN next_attempt_at DATETIME(3) NULL;
