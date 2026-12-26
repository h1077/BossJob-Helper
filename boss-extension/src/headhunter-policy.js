// ===== 猎头/匿名代招识别纯策略（无 chrome / DOM 依赖）=====
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HeadhunterPolicy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const REASONS = Object.freeze({
    PLATFORM_FLAG: 'platform_flag',
    VISIBLE_IDENTITY: 'visible_identity',
    ANONYMOUS_AGENCY: 'anonymous_agency',
    NONE: 'none',
  });

  const VISIBLE_IDENTITY_PATTERN = /猎头|人才寻访|寻访顾问/i;
  const ANONYMOUS_AGENCY_PATTERN = /某[A-Za-z\u4e00-\u9fff]{1,6}(公司|集团|企业|科技)/;

  function platformFlagEnabled(value) {
    if (value === true || value === 1) return true;
    const normalized = String(value == null ? '' : value).trim().toLowerCase();
    return normalized === '1' || normalized === 'true';
  }

  function visibleIdentityText(job) {
    const source = job && typeof job === 'object' ? job : {};
    return [
      ...(Array.isArray(source.tags) ? source.tags : []),
      source.hrTitle,
      source.bossTitle,
      source.recruiterTitle,
    ].filter(Boolean).join(' ');
  }

  function classifyJob(job) {
    const source = job && typeof job === 'object' ? job : {};
    if (source.isHeadhunter === true) {
      return {
        isHeadhunter: true,
        reason: Object.values(REASONS).includes(source.headhunterReason)
          ? source.headhunterReason
          : REASONS.PLATFORM_FLAG,
      };
    }
    if (platformFlagEnabled(source.goldHunter)) {
      return { isHeadhunter: true, reason: REASONS.PLATFORM_FLAG };
    }
    if (VISIBLE_IDENTITY_PATTERN.test(visibleIdentityText(source))) {
      return { isHeadhunter: true, reason: REASONS.VISIBLE_IDENTITY };
    }
    const company = String(source.company || source.companyName || '').trim();
    if (ANONYMOUS_AGENCY_PATTERN.test(company)) {
      return { isHeadhunter: true, reason: REASONS.ANONYMOUS_AGENCY };
    }
    return { isHeadhunter: false, reason: REASONS.NONE };
  }

  function annotateJob(job) {
    const source = job && typeof job === 'object' ? job : {};
    const classification = classifyJob(source);
    return {
      ...source,
      isHeadhunter: classification.isHeadhunter,
      headhunterReason: classification.reason,
    };
  }

  function shouldExclude(job, enabled) {
    const classification = classifyJob(job);
    return {
      exclude: enabled === true && classification.isHeadhunter,
      ...classification,
    };
  }

  function reasonText(reason) {
    if (reason === REASONS.PLATFORM_FLAG) return '平台标记为猎头';
    if (reason === REASONS.VISIBLE_IDENTITY) return '招聘者身份显示为猎头或人才寻访顾问';
    if (reason === REASONS.ANONYMOUS_AGENCY) return '公司信息显示为匿名代招';
    return '未识别为猎头';
  }

  return {
    REASONS,
    platformFlagEnabled,
    classifyJob,
    annotateJob,
    shouldExclude,
    reasonText,
  };
});
