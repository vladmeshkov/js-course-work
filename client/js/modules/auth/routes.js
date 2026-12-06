export default [
  { path: '/login', load: () => import('./pages/login.js') },
  { path: '/login/2fa', load: () => import('./pages/login-2fa.js') },
  { path: '/register', load: () => import('./pages/register.js') },
  { path: '/profile', load: () => import('./pages/profile.js'), access: 'auth' },
  { path: '/security', load: () => import('./pages/security.js'), access: 'auth' },
  { path: '/security/2fa/setup', load: () => import('./pages/security-setup.js'), access: 'auth' }
];
