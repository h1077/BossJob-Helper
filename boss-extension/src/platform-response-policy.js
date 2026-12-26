(function (root) {
  'use strict';

  const TYPES = Object.freeze({
    SUCCESS: 'success',
    ALREADY_CONTACTED: 'already_contacted',
    DAILY_CONTACT_LIMIT: 'daily_contact_limit',
    RATE_LIMIT_COOLDOWN: 'rate_limit_cooldown',
    VERIFICATION_REQUIRED: 'verification_required',
    AUTH_EXPIRED: 'auth_expired',
    RECRUITER_UNAVAILABLE: 'recruiter_unavailable',
    CONTRACT_CHANGED: 'contract_changed',
    UNKNOWN_FAILURE: 'unknown_failure',
  });

  const DEFINITIONS = Object.freeze({
    [TYPES.SUCCESS]: { status: 'success', retryable: false, userMessage: '已建立沟通' },
    [TYPES.ALREADY_CONTACTED]: { status: 'skipped', retryable: false, userMessage: '该岗位已沟通过' },
    [TYPES.DAILY_CONTACT_LIMIT]: { status: 'blocked', retryable: false, stopToday: true, userMessage: '今日平台沟通名额已用完，剩余岗位已保留' },
    [TYPES.RATE_LIMIT_COOLDOWN]: { status: 'blocked', retryable: true, pause: true, userMessage: '操作过于频繁，已暂停一段时间' },
    [TYPES.VERIFICATION_REQUIRED]: { status: 'blocked', retryable: false, pause: true, userMessage: '请在 BOSS 页面完成验证后继续' },
    [TYPES.AUTH_EXPIRED]: { status: 'blocked', retryable: false, pause: true, userMessage: 'BOSS 登录已失效，请重新登录' },
    [TYPES.RECRUITER_UNAVAILABLE]: { status: 'skipped', retryable: false, userMessage: '当前招聘者暂不可联系' },
    [TYPES.CONTRACT_CHANGED]: { status: 'uncertain', retryable: false, pause: true, disableDirectTransport: true, userMessage: '平台返回已变化，已停止当前岗位以避免重复投递' },
    [TYPES.UNKNOWN_FAILURE]: { status: 'uncertain', retryable: false, pause: true, userMessage: '当前结果无法确认，已停止以避免重复投递' },
  });

  const PATTERNS = Object.freeze([
    [TYPES.DAILY_CONTACT_LIMIT, /(?:今天|今日|每日).{0,16}(?:沟通|联系).{0,16}(?:(?:已达(?:到)?|达到|超过|超出).{0,4}上限|已满|用完|用尽|耗尽)|(?:沟通|联系)(?:名额|次数|机会).{0,8}(?:用完|用尽|耗尽)|(?:还剩|剩余)\s*0\s*次(?:沟通)?机会/i],
    [TYPES.VERIFICATION_REQUIRED, /安全验证|完成验证|滑块|验证码|captcha|verify/i],
    [TYPES.AUTH_EXPIRED, /登录(?:已)?(?:失效|过期)|请先登录|未登录|重新登录|token\s*(?:失效|过期)/i],
    [TYPES.ALREADY_CONTACTED, /已经?沟通过|已沟通|请勿重复沟通|重复沟通/i],
    [TYPES.RECRUITER_UNAVAILABLE, /职位已关闭|岗位已下线|招聘者暂不可联系|该职位不存在|停止招聘/i],
    [TYPES.RATE_LIMIT_COOLDOWN, /访问频率|操作频繁|请求频繁|稍后再试|too many requests|rate.?limit/i],
  ]);

  function normalizeText(value, maxLength) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, maxLength || 800);
  }

  function collectText(input) {
    const source = input && typeof input === 'object' ? input : { message: input };
    return [source.message, source.msg, source.error, source.pageText, source.pageTitle,
      source.data && source.data.message, source.zpData && source.zpData.message,
      source.bizData && source.bizData.message, source.chatRemindDialog && source.chatRemindDialog.content,
      source.zpData?.bizData?.chatRemindDialog?.content, source.bizData?.chatRemindDialog?.content,
      source.data?.zpData?.bizData?.chatRemindDialog?.content]
      .map(value => normalizeText(value, 500)).filter(Boolean).join(' ');
  }

  function contactReminderRemaining(text) {
    const match = String(text || '').replace(/\s+/g, ' ').trim().match(/^(?:[×✕]\s*)?(?:温馨提示\s*[:：]?\s*(?:[×✕]\s*)?)?您(?:今天|今日)已与\s*\d+\s*位\s*BOSS\s*沟通\s*[，,。]?\s*还剩\s*(\d+)\s*次沟通机会(?:哦)?[。.!！]?\s*(?:好)?\s*(?:[×✕])?$/i);
    const remaining = match ? Number(match[1]) : null;
    return Number.isSafeInteger(remaining) ? remaining : null;
  }

  function result(type, input, matchedBy) {
    const definition = DEFINITIONS[type] || DEFINITIONS[TYPES.UNKNOWN_FAILURE];
    const source = input && typeof input === 'object' ? input : {};
    return {
      type,
      status: definition.status,
      retryable: definition.retryable === true,
      stopToday: definition.stopToday === true,
      pause: definition.pause === true,
      disableDirectTransport: definition.disableDirectTransport === true,
      userMessage: definition.userMessage,
      diagnosticCode: normalizeText(source.code != null ? source.code : source.httpStatus, 80),
      matchedBy: matchedBy || 'fallback',
    };
  }

  function classify(input) {
    const source = input && typeof input === 'object' ? input : { message: input };
    if (source.explicitType && DEFINITIONS[source.explicitType]) return result(source.explicitType, source, 'verified_type');
    if (source.alreadyContacted === true) return result(TYPES.ALREADY_CONTACTED, source, 'explicit_flag');

    const httpStatus = Number(source.httpStatus || source.statusCode || 0);
    if (httpStatus === 401 || httpStatus === 403) return result(TYPES.AUTH_EXPIRED, source, 'http_status');
    if (httpStatus === 429) return result(TYPES.RATE_LIMIT_COOLDOWN, source, 'http_status');

    const text = collectText(source);
    for (const [type, pattern] of PATTERNS) {
      if (pattern.test(text)) return result(type, source, 'message_pattern');
    }

    if (source.success === true) return result(TYPES.SUCCESS, source, 'explicit_success');
    if (source.contractValid === false || source.invalidJson === true) return result(TYPES.CONTRACT_CHANGED, source, 'contract_validation');
    return result(TYPES.UNKNOWN_FAILURE, source, 'fallback');
  }

  function allowsDomFallback(classification) {
    return Boolean(classification && classification.technicalUnavailable === true);
  }

  const api = { TYPES, DEFINITIONS, collectText, contactReminderRemaining, classify, allowsDomFallback };
  root.PlatformResponsePolicy = api;
  if (typeof module !== 'undefined') module.exports = api;
}(globalThis));
