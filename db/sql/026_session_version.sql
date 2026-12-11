-- Версия сессий пользователя - при смене пароля растёт, и все прежние сессии (на других устройствах) завершаются.
ALTER TABLE users ADD COLUMN session_version INT NOT NULL DEFAULT 0;

-- Индексы для закрытия дня - выборка действующих вкладов и кредитов
CREATE INDEX deposits_status_idx ON deposits (status, paid_until);
CREATE INDEX loans_status_idx ON loans (status);
