const path = location.pathname.replace(/\/$/, '');
if (path === '/mobile' || location.hash === '#/mobile') {
  if (import.meta.env.PROD && path === '/mobile' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker
      .register('/mobile-sw.js', { scope: '/mobile' })
      .catch(() => console.warn('StudyFlow offline cache unavailable.'));
  }
  void Promise.all([
    import('react-dom/client'),
    import('./mobile/standalone/PhoneApp'),
    import('./index.css'),
  ]).then(([{ createRoot }, { PhoneApp }]) => {
    createRoot(document.getElementById('root')!).render(<PhoneApp />);
  });
} else {
  void import('./desktopStart');
}
