(function () {
  'use strict';
  if (globalThis.__bossHelperReadonlySocketContentBridge) return;
  globalThis.__bossHelperReadonlySocketContentBridge = true;

  window.addEventListener('boss-helper-readonly-message-v1', event => {
    const normalized = RealtimeMessagePolicy.normalizeEnvelope(event && event.detail);
    if (!normalized.ok || normalized.envelope.source !== 'socket') return;
    chrome.runtime.sendMessage({ type: 'REALTIME_MESSAGE_EVENT', envelope: normalized.envelope }).catch(() => {});
  });
}());
