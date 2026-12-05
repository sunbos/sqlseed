// Apply ?theme=light|dark preview query parameter before first stylesheet paint
// without overwriting the persisted Settings preference in localStorage.
(() => {
  try {
    const param = new URLSearchParams(window.location.search).get('theme');
    if (param === 'light' || param === 'dark') {
      window.__sqlseedThemePreview = param;
      document.documentElement.dataset.theme = param;
      document.documentElement.style.colorScheme = param;
    }
  } catch {
    // Preview query parameter is optional.
  }
})();
