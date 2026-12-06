export default [
  { path: '/', load: () => import('./pages/home.js') },
  { path: '/forgot', load: () => import('./pages/info.js') },
  { path: '/info/:slug', load: () => import('./pages/info.js') },
  { path: '/cabinet', load: () => import('./pages/cabinet.js'), access: 'client' },
  { path: '/workplace', load: () => import('./pages/workplace.js'), access: 'staff' }
];
