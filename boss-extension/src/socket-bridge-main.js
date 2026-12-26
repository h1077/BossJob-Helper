(function () {
  'use strict';
  if (window.__bossHelperReadonlySocketBridge) return;
  window.__bossHelperReadonlySocketBridge = true;

  const NativeWebSocket = window.WebSocket;
  if (typeof NativeWebSocket !== 'function') return;
  const EVENT_NAME = 'boss-helper-readonly-message-v1';

  function first(obj, paths) {
    for (const path of paths) {
      let value = obj;
      for (const key of path.split('.')) value = value && value[key];
      if (value != null && String(value).trim()) return String(value).trim();
    }
    return '';
  }

  function candidates(value) {
    const queue = [value];
    const result = [];
    const seen = new Set();
    while (queue.length && result.length < 60) {
      const item = queue.shift();
      if (!item || typeof item !== 'object' || seen.has(item)) continue;
      seen.add(item);
      result.push(item);
      for (const child of Object.values(item)) {
        if (child && typeof child === 'object') queue.push(child);
      }
    }
    return result;
  }

  function emitJson(raw) {
    if (typeof raw !== 'string' || !raw || raw.length > 200000) return;
    let parsed;
    try { parsed = JSON.parse(raw); } catch (_) { return; }
    for (const item of candidates(parsed)) {
      const messageText = first(item, ['body.text', 'body.content', 'message.text', 'text']);
      const messageId = first(item, ['mid', 'messageId', 'msgId']);
      const recruiterId = first(item, ['from.uid', 'fromId', 'encryptBossId', 'bossId']);
      const conversationId = first(item, ['conversationId', 'chatId', 'lid']);
      if (!messageText || (!messageId && !recruiterId && !conversationId)) continue;
      window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: {
        source: 'socket',
        messageId,
        conversationId,
        recruiterId,
        jobId: first(item, ['jobId', 'encryptJobId', 'body.jobId']),
        messageType: 'text',
        text: messageText.slice(0, 2000),
        receivedAt: Date.now(),
      } }));
    }
  }

  function ObservedWebSocket() {
    const socket = Reflect.construct(NativeWebSocket, arguments, new.target || NativeWebSocket);
    socket.addEventListener('message', event => emitJson(event && event.data));
    return socket;
  }
  Object.setPrototypeOf(ObservedWebSocket, NativeWebSocket);
  ObservedWebSocket.prototype = NativeWebSocket.prototype;
  for (const key of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) {
    Object.defineProperty(ObservedWebSocket, key, { value: NativeWebSocket[key] });
  }
  window.WebSocket = ObservedWebSocket;
}());
