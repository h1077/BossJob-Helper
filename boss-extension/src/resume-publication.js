(function (root) {
  const SCHEMA_VERSION = 1;
  const MAX_BYTES = 8 * 1024 * 1024;
  const DB_NAME = 'bossjob-delivery-resume';
  const DB_VERSION = 1;
  const STORE_NAME = 'packages';
  const METADATA_KEY = 'publishedResumeMetadata';

  function asBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    return new Uint8Array(value || []);
  }

  function stableStringify(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }

  function normalizeManifest(value) {
    const item = value && typeof value === 'object' ? value : {};
    const attachment = item.attachment && typeof item.attachment === 'object' ? item.attachment : {};
    return {
      schemaVersion: Number(item.schemaVersion) || 0,
      publicationId: String(item.publicationId || ''),
      resumeId: Number(item.resumeId) || 0,
      versionId: Number(item.versionId) || 0,
      versionNumber: Number(item.versionNumber) || 0,
      title: String(item.title || ''),
      contentHash: String(item.contentHash || '').toLowerCase(),
      structuredContent: item.structuredContent && typeof item.structuredContent === 'object' && !Array.isArray(item.structuredContent)
        ? item.structuredContent : {},
      resumeText: String(item.resumeText || ''),
      analysisText: String(item.analysisText || ''),
      attachment: {
        fileName: String(attachment.fileName || '').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 240),
        mimeType: String(attachment.mimeType || '').toLowerCase().split(';')[0].trim(),
        byteSize: Math.max(0, Number(attachment.byteSize) || 0),
        sha256: String(attachment.sha256 || '').toLowerCase(),
      },
      publishedAt: String(item.publishedAt || ''),
    };
  }

  function validateManifest(value) {
    const manifest = normalizeManifest(value);
    const errors = [];
    if (manifest.schemaVersion !== SCHEMA_VERSION) errors.push('发布包协议版本不兼容');
    if (!/^rsp-[0-9a-f]{32}$/.test(manifest.publicationId)) errors.push('发布包标识无效');
    if (!manifest.resumeId || !manifest.versionId || !manifest.versionNumber) errors.push('发布包缺少简历版本信息');
    if (!manifest.title.trim()) errors.push('发布包缺少简历标题');
    if (!/^sha256:[0-9a-f]{64}$/.test(manifest.contentHash)) errors.push('发布内容哈希无效');
    if (!Object.keys(manifest.structuredContent).length) errors.push('发布包缺少结构化简历');
    if (!manifest.attachment.fileName.toLowerCase().endsWith('.pdf')) errors.push('附件文件名不是 PDF');
    if (manifest.attachment.mimeType !== 'application/pdf') errors.push('附件 MIME 类型不是 PDF');
    if (!manifest.attachment.byteSize || manifest.attachment.byteSize > MAX_BYTES) errors.push('附件为空或超过 8MB');
    if (!/^[0-9a-f]{64}$/.test(manifest.attachment.sha256)) errors.push('附件哈希无效');
    if (!manifest.publishedAt || !Number.isFinite(Date.parse(manifest.publishedAt))) errors.push('发布时间无效');
    return { ok: errors.length === 0, errors, manifest };
  }

  function contentPayload(manifest) {
    return {
      analysisText: manifest.analysisText,
      resumeText: manifest.resumeText,
      structuredContent: manifest.structuredContent,
      title: manifest.title,
      versionId: manifest.versionId,
      versionNumber: manifest.versionNumber,
    };
  }

  async function sha256Hex(bytesValue) {
    if (!root.crypto?.subtle) throw new Error('当前浏览器不支持发布包哈希校验');
    const bytes = asBytes(bytesValue);
    const digest = await root.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
  }

  async function validatePackage(manifestValue, bytesValue) {
    const basic = validateManifest(manifestValue);
    const manifest = basic.manifest;
    const bytes = asBytes(bytesValue);
    const errors = [...basic.errors];
    const contentBytes = new TextEncoder().encode(stableStringify(contentPayload(manifest)));
    if (`sha256:${await sha256Hex(contentBytes)}` !== manifest.contentHash) errors.push('简历内容哈希不一致');
    if (bytes.length !== manifest.attachment.byteSize) errors.push('PDF 文件大小与清单不一致');
    if (await sha256Hex(bytes) !== manifest.attachment.sha256) errors.push('PDF 文件哈希与清单不一致');
    if (![0x25, 0x50, 0x44, 0x46, 0x2d].every((value, index) => bytes[index] === value)) errors.push('PDF 文件头无效');
    return { ok: errors.length === 0, errors, manifest, bytes };
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) return reject(new Error('当前浏览器不支持离线简历缓存'));
      const request = root.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME, { keyPath: 'publicationId' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('无法打开离线简历缓存'));
    });
  }

  async function cachePackage(manifestValue, bytesValue, source = 'desktop') {
    const checked = await validatePackage(manifestValue, bytesValue);
    if (!checked.ok) throw new Error(checked.errors.join('；'));
    const database = await openDatabase();
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put({
        publicationId: checked.manifest.publicationId,
        manifest: checked.manifest,
        bytes: checked.bytes.buffer.slice(checked.bytes.byteOffset, checked.bytes.byteOffset + checked.bytes.byteLength),
        source,
        cachedAt: new Date().toISOString(),
      });
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error('保存离线简历失败'));
    });
    database.close();
    const metadata = {
      publicationId: checked.manifest.publicationId,
      resumeId: checked.manifest.resumeId,
      versionId: checked.manifest.versionId,
      versionNumber: checked.manifest.versionNumber,
      title: checked.manifest.title,
      contentHash: checked.manifest.contentHash,
      fileName: checked.manifest.attachment.fileName,
      byteSize: checked.manifest.attachment.byteSize,
      publishedAt: checked.manifest.publishedAt,
      source,
      cachedAt: new Date().toISOString(),
    };
    await root.chrome.storage.local.set({
      [METADATA_KEY]: metadata,
      publishedResumeText: checked.manifest.resumeText,
      publishedResumeAnalysis: checked.manifest.analysisText,
      publishedResumeStructured: checked.manifest.structuredContent,
    });
    return { manifest: checked.manifest, metadata };
  }

  async function readRecord(publicationId) {
    const database = await openDatabase();
    const result = await new Promise((resolve, reject) => {
      const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(publicationId);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error('读取离线简历失败'));
    });
    database.close();
    return result;
  }

  async function getCachedPackage() {
    const stored = await root.chrome.storage.local.get(METADATA_KEY);
    const metadata = stored?.[METADATA_KEY];
    if (!metadata?.publicationId) return null;
    const record = await readRecord(metadata.publicationId);
    if (!record) throw new Error('投递简历元数据存在，但 PDF 缓存已丢失，请重新同步');
    const checked = await validatePackage(record.manifest, record.bytes);
    if (!checked.ok) throw new Error(`投递简历缓存损坏：${checked.errors.join('；')}`);
    return { manifest: checked.manifest, bytes: checked.bytes, metadata, source: record.source };
  }

  async function getStatus() {
    try {
      const item = await getCachedPackage();
      return item ? { ready: true, metadata: item.metadata, error: '' } : { ready: false, metadata: null, error: '' };
    } catch (error) {
      return { ready: false, metadata: null, error: error.message };
    }
  }

  async function importOfflinePackage(manifestText, pdfBytes) {
    let manifest;
    try { manifest = JSON.parse(String(manifestText || '')); } catch (_) { throw new Error('离线清单不是有效 JSON'); }
    return cachePackage(manifest, pdfBytes, 'offline-import');
  }

  root.ResumePublication = {
    SCHEMA_VERSION, MAX_BYTES, METADATA_KEY, stableStringify, normalizeManifest, validateManifest,
    validatePackage, cachePackage, getCachedPackage, getStatus, importOfflinePackage,
  };
  if (typeof module !== 'undefined') module.exports = root.ResumePublication;
}(globalThis));
