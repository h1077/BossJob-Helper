(function (root) {
  const MAX_BYTES = 8 * 1024 * 1024;
  const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d];

  function normalizeMetadata(value) {
    const item = value || {};
    return {
      schemaVersion: Number(item.schemaVersion) || 0,
      authorizationId: String(item.authorizationId || ''),
      filename: String(item.filename || '').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 240),
      mimeType: String(item.mimeType || '').toLowerCase().split(';')[0].trim(),
      byteSize: Math.max(0, Number(item.byteSize) || 0),
      sha256: String(item.sha256 || '').toLowerCase(),
      conversationId: String(item.conversationId || ''),
      status: String(item.status || ''),
      expiresAt: String(item.expiresAt || ''),
    };
  }

  function validateDownloadedPdf(metaValue, fileValue) {
    const meta = normalizeMetadata(metaValue);
    const file = fileValue || {};
    const bytes = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes || []);
    const actualSize = bytes.length;
    const errors = [];
    if (meta.schemaVersion !== 1) errors.push('发送授权协议版本不兼容');
    if (!meta.authorizationId) errors.push('缺少发送授权标识');
    if (meta.status && meta.status !== 'authorized') errors.push('发送授权不处于可下载状态');
    if (!meta.filename.toLowerCase().endsWith('.pdf')) errors.push('文件名不是 PDF');
    if (meta.mimeType !== 'application/pdf' || String(file.mimeType || '').toLowerCase().split(';')[0] !== 'application/pdf') errors.push('PDF MIME 类型不一致');
    if (!actualSize || actualSize > MAX_BYTES) errors.push('PDF 文件为空或超过 8MB');
    if (meta.byteSize !== actualSize || Number(file.byteSize) !== actualSize) errors.push('PDF 文件大小与授权记录不一致');
    if (meta.sha256 && String(file.sha256 || '').toLowerCase() !== meta.sha256) errors.push('PDF 哈希响应头与授权记录不一致');
    if (!PDF_MAGIC.every((value, index) => bytes[index] === value)) errors.push('PDF 文件头无效');
    return { ok: errors.length === 0, errors, meta, bytes };
  }

  function canAttempt(value, nowValue) {
    const meta = typeof value === 'object' ? normalizeMetadata(value) : { status: String(value || ''), schemaVersion: 1, expiresAt: '' };
    if (meta.status !== 'authorized' || meta.schemaVersion !== 1) return false;
    if (meta.expiresAt) {
      const expiresAt = Date.parse(meta.expiresAt);
      const now = nowValue == null ? Date.now() : Number(nowValue);
      if (!Number.isFinite(expiresAt) || expiresAt <= now) return false;
    }
    return true;
  }

  function shouldRecordSent(evidence) {
    return Boolean(evidence && evidence.verified === true && evidence.method === 'attachment-card-visible');
  }

  root.ResumeAttachment = { MAX_BYTES, normalizeMetadata, validateDownloadedPdf, canAttempt, shouldRecordSent };
  if (typeof module !== 'undefined') module.exports = root.ResumeAttachment;
}(globalThis));
