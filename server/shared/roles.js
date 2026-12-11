// Роль клиента одна, все остальные роли - сотрудники банка с разными правами.
// Что именно может сотрудник, решают права (requirePermission), а здесь только деление «клиент или сотрудник».

export const CLIENT_ROLE = 'client';

/** Клиент ли пользователь (строка пользователя с полем role_code). Гость (null) - не клиент. */
export const isClient = (user) => user?.role_code === CLIENT_ROLE;
