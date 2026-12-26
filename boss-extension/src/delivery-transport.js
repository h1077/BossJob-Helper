(function (root) {
  'use strict';

  function normalizeText(value, maxLength) {
    return String(value == null ? '' : value).trim().slice(0, maxLength || 240);
  }

  function normalizeJobPlatformFields(job) {
    const source = job && typeof job === 'object' ? job : {};
    return {
      id: normalizeText(source.id || source.encryptJobId, 200),
      securityId: normalizeText(source.securityId, 500),
      lid: normalizeText(source.lid, 500),
      encryptBossId: normalizeText(source.encryptBossId, 200),
      contact: source.contact === true || source.contact === 1 || source.contact === '1',
    };
  }

  function hasDirectContactIdentifiers(job) {
    const fields = normalizeJobPlatformFields(job);
    return Boolean(fields.id && fields.securityId && fields.lid);
  }

  function unifiedResult(input, transport) {
    const result = input && typeof input === 'object' ? input : {};
    return {
      status: result.status || (result.success === true ? 'success' : 'failed'),
      reasonCode: normalizeText(result.reasonCode || result.type, 80),
      transport: transport || normalizeText(result.transport, 40) || 'unknown',
      contactEstablished: result.contactEstablished === true || result.success === true,
      contactAttempted: typeof result.contactAttempted === 'boolean' ? result.contactAttempted : undefined,
      greetingSent: result.greetingSent === true,
      retryable: result.retryable === true,
      stopToday: result.stopToday === true,
      pause: result.pause === true,
      userMessage: normalizeText(result.userMessage || result.error, 300),
      navigated: result.navigated === true,
    };
  }

  function isChatPageUrl(value) {
    try {
      const url = new URL(String(value || ''));
      return /(?:^|\/)web\/geek\/chat(?:\/|$)/.test(url.pathname);
    } catch (_) {
      return false;
    }
  }

  // DOM 点击可能立即导航，导致搜索页内容脚本来不及回传。
  // 聊天页 URL 是导航完成的独立证据；但不得覆盖“已沟通”等明确跳过结果。
  function reconcileContactResult(input, observedUrl) {
    const result = unifiedResult(input);
    if (result.status === 'skipped' || !isChatPageUrl(observedUrl)) return result;
    return {
      ...result,
      status: 'success',
      reasonCode: 'success',
      contactEstablished: true,
      navigated: true,
      pause: false,
      retryable: false,
      userMessage: '已进入聊天页',
    };
  }

  async function routeContact(job, options) {
    const cfg = options || {};
    const fields = normalizeJobPlatformFields(job);
    if (fields.contact) {
      return unifiedResult(await cfg.dom({ ...job, contact: true }), 'dom');
    }

    const directAvailable = cfg.enableDirect === true && hasDirectContactIdentifiers(fields) && typeof cfg.direct === 'function';
    if (!directAvailable) {
      if (typeof cfg.dom !== 'function') throw new Error('未提供兼容投递方式');
      return unifiedResult(await cfg.dom(job), 'dom');
    }

    try {
      const directResult = unifiedResult(await cfg.direct(fields, job), 'wapi');
      if (directResult.reasonCode === 'already_contacted') return unifiedResult(await cfg.dom({ ...job, contact: true }), 'dom');
      if (directResult.status === 'success') return directResult;
      if (directResult.reasonCode === 'transport_unavailable' && directResult.contactEstablished !== true) {
        return unifiedResult(await cfg.dom(job), 'dom');
      }
      return directResult;
    } catch (error) {
      if (error && error.code === 'TRANSPORT_UNAVAILABLE') return unifiedResult(await cfg.dom(job), 'dom');
      return unifiedResult({
        status: 'uncertain', reasonCode: 'unknown_failure', contactEstablished: false,
        pause: true, userMessage: '当前结果无法确认，已停止以避免重复投递',
      }, 'wapi');
    }
  }

  const api = { normalizeJobPlatformFields, hasDirectContactIdentifiers, unifiedResult, isChatPageUrl, reconcileContactResult, routeContact };
  root.DeliveryTransport = api;
  if (typeof module !== 'undefined') module.exports = api;
}(globalThis));
