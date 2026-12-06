export default [
  { path: '/staff/fraud', load: () => import('./pages/staff-fraud.js'), access: { permission: 'fraud.review' } },
  {
    path: '/staff/fraud/:id',
    load: () => import('./pages/staff-fraud-case.js'),
    access: { permission: 'fraud.review' }
  }
];
