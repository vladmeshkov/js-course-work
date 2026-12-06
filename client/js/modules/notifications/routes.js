export default [{ path: '/notifications', load: () => import('./pages/notifications.js'), access: 'auth' }];
