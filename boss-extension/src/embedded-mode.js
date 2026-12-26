(() => {
  const params = new URLSearchParams(globalThis.location?.search || '');
  if (params.get('embedded') === '1') {
    document.documentElement.classList.add('is-overlay-embedded');
  }
})();
