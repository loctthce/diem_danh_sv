(function setRuntimeApiBase() {
  if (typeof window === 'undefined') return;
  const host = window.location.hostname;
  const isLocal = host === '127.0.0.1' || host === 'localhost';
  if (!isLocal) return;

  if (!window.__API_BASE__) {
    window.__API_BASE__ = '';
  }
})();
