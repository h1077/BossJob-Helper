(function (root) {
  'use strict';

  const MAX_TEXT_LENGTH = 2000;

  function text(value, maxLength) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, maxLength || 240);
  }

  function normalizeEnvelope(input) {
    const source = input && typeof input === 'object' ? input : {};
    const envelope = {
      messageId: text(source.messageId, 200),
      conversationId: text(source.conversationId, 240),
      recruiterId: text(source.recruiterId, 240),
      jobId: text(source.jobId, 240),
      messageType: ['text', 'system', 'exchange_request'].includes(source.messageType) ? source.messageType : 'unknown',
      text: text(source.text, MAX_TEXT_LENGTH),
      receivedAt: Number(source.receivedAt) || Date.now(),
      source: source.source === 'socket' ? 'socket' : 'dom',
    };
    const hasIdentity = Boolean(envelope.messageId || envelope.conversationId || envelope.recruiterId);
    return { ok: Boolean(envelope.text && hasIdentity), envelope };
  }

  function hash(value) {
    const source = String(value || '');
    let code = 2166136261;
    for (let i = 0; i < source.length; i++) {
      code ^= source.charCodeAt(i);
      code = Math.imul(code, 16777619);
    }
    return (code >>> 0).toString(36);
  }

  function messageKey(envelope) {
    const normalized = normalizeEnvelope(envelope).envelope;
    if (normalized.messageId) return 'rt|' + normalized.messageId;
    return 'rt|' + hash([normalized.conversationId, normalized.recruiterId, normalized.jobId, normalized.text].join('|'));
  }

  function matchesConversation(envelope, meta) {
    const normalized = normalizeEnvelope(envelope).envelope;
    const current = meta && typeof meta === 'object' ? meta : {};
    if (normalized.recruiterId && current.recruiterId && normalized.recruiterId !== current.recruiterId) return false;
    if (normalized.jobId && current.jobId && normalized.jobId !== current.jobId) return false;
    if (normalized.conversationId && current.conversationId && normalized.conversationId !== current.conversationId) return false;
    if (normalized.conversationId && (normalized.conversationId === current.conversationId || normalized.conversationId === current.id)) return true;
    return Boolean(normalized.recruiterId && current.recruiterId && normalized.recruiterId === current.recruiterId);
  }

  function pruneRecent(map, now, ttlMs, maxEntries) {
    const current = Number(now) || Date.now();
    const ttl = Math.max(1000, Number(ttlMs) || 120000);
    for (const [key, at] of map) if (current - at > ttl) map.delete(key);
    while (map.size > (Number(maxEntries) || 500)) map.delete(map.keys().next().value);
    return map;
  }

  const api = { MAX_TEXT_LENGTH, normalizeEnvelope, messageKey, matchesConversation, pruneRecent };
  root.RealtimeMessagePolicy = api;
  if (typeof module !== 'undefined') module.exports = api;
}(globalThis));
