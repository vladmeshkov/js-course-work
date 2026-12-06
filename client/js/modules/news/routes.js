export default [
  { path: '/news', load: () => import('./pages/news.js') },
  { path: '/news/:slug', load: () => import('./pages/news-item.js') }
];
