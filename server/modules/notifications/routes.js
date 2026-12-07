import { Router } from 'express';
import { requireAuth } from '../../shared/middleware/auth.js';
import * as notifications from './notification.controller.js';

/** Внутренние уведомления пользователя. Подключается под /api. */
const router = Router();

router.get('/notifications', requireAuth, notifications.list);

export default router;
