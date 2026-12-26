/* global fetch, AbortSignal */
// The single authenticated transport to the local Flask desktop app.
(function (root) {
  const BASE_URL = 'http://localhost:5001';
  let localToken = '';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
    }[char]));
  }

  function extractProxyText(envelope) {
    if (!envelope || envelope.success !== true) return null;
    if (root.AIResponseAdapter) return root.AIResponseAdapter.requireText(envelope.data);
    const content = envelope.data?.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim()) return content.trim();
    throw new Error('桌面端 AI 返回为空');
  }

  function assertApiSuccess(envelope) {
    if (!envelope || envelope.success !== true) {
      throw new Error(envelope?.error || '桌面端请求失败');
    }
    return envelope.data;
  }

  async function getToken() {
    if (localToken) return localToken;
    if (!root.chrome?.storage?.local) throw new Error('扩展配对存储不可用');
    const stored = await root.chrome.storage.local.get('desktopExtensionToken');
    if (!stored?.desktopExtensionToken) {
      const error = new Error('扩展尚未与桌面端配对');
      error.code = 'EXTENSION_NOT_PAIRED';
      throw error;
    }
    localToken = stored.desktopExtensionToken;
    return localToken;
  }

  async function claimPairing(code) {
    const response = await fetch(`${BASE_URL}/api/extension-pairings/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: String(code || '').trim(), label: 'Boss海投助手' }),
      signal: AbortSignal.timeout(5000),
    });
    const envelope = await response.json().catch(() => ({}));
    if (!response.ok || envelope.success !== true || !envelope.data?.token) {
      throw new Error(envelope.error || `扩展配对失败 (${response.status})`);
    }
    localToken = envelope.data.token;
    await root.chrome.storage.local.set({ desktopExtensionToken: localToken });
    return envelope.data.pairing;
  }

  async function clearPairing() {
    localToken = '';
    if (root.chrome?.storage?.local) await root.chrome.storage.local.remove('desktopExtensionToken');
  }

  async function request(path, options = {}) {
    const token = await getToken();
    const response = await fetch(`${BASE_URL}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
        Authorization: `Bearer ${token}`,
      },
      signal: options.signal || AbortSignal.timeout(15000),
    });
    let envelope;
    try {
      envelope = await response.json();
    } catch (_) {
      throw new Error(`桌面端返回了无效响应 (${response.status})`);
    }
    if (!response.ok) {
      const error = new Error(envelope?.error || `桌面端请求失败 (${response.status})`);
      error.code = envelope?.code || `HTTP_${response.status}`;
      throw error;
    }
    return assertApiSuccess(envelope);
  }

  async function requestFile(path) {
    const token = await getToken();
    const response = await fetch(`${BASE_URL}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || `桌面端文件下载失败 (${response.status})`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      bytes,
      mimeType: response.headers.get('Content-Type') || '',
      filename: decodeDispositionFilename(response.headers.get('Content-Disposition') || ''),
      sha256: response.headers.get('X-Resume-SHA256') || '',
      byteSize: Number(response.headers.get('X-Resume-Byte-Size') || bytes.length),
      authorizationId: response.headers.get('X-Resume-Authorization') || '',
      publicationId: response.headers.get('X-Resume-Publication') || '',
    };
  }

  function decodeDispositionFilename(value) {
    const utf8 = String(value || '').match(/filename\*=UTF-8''([^;]+)/i);
    if (utf8) {
      try { return decodeURIComponent(utf8[1]); } catch (_) { return utf8[1]; }
    }
    const plain = String(value || '').match(/filename="?([^";]+)"?/i);
    return plain ? plain[1].trim() : '';
  }

  async function proxy(messages, maxTokens, temperature, model) {
    return (await proxyDetailed(messages, maxTokens, temperature, model)).text;
  }

  async function proxyDetailed(messages, maxTokens, temperature, model) {
    const data = await request('/api/ai/proxy', {
      method: 'POST',
      body: JSON.stringify({
        messages,
        max_tokens: maxTokens || 500,
        ...(temperature != null ? { temperature } : {}),
        ...(model ? { model } : {}),
      }),
    });
    if (root.AIResponseAdapter) {
      const result = root.AIResponseAdapter.normalize(data);
      if (!result.ok) root.AIResponseAdapter.requireText(data);
      return result;
    }
    return { ok: true, text: extractProxyText({ success: true, data }), finishReason: data?.choices?.[0]?.finish_reason || null, hasReasoning: false, errorCode: null };
  }

  root.DesktopBridge = { getToken, claimPairing, clearPairing, request, requestFile, proxy, proxyDetailed, extractProxyText, assertApiSuccess, escapeHtml };
  if (typeof module !== 'undefined') module.exports = { extractProxyText, assertApiSuccess, escapeHtml, decodeDispositionFilename };
}(globalThis));
