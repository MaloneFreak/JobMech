// Applies the saved theme before the first paint; the real settings load a moment later. A classic script in a file of
// its own, because index.html allows no code inside the page.
try {
  const t = localStorage.getItem('jm-theme') || 'system';
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
} catch { /* the page starts light */ }
