(function (root) {
  'use strict';

  const FILTER_COUNT_KEYS = [
    'welfare', 'headhunter', 'salary', 'inactive', 'dealBreaker', 'blacklist',
    'duplicateJob', 'duplicateCompany', 'sameRunCompany', 'lowMatch', 'targetOverflow',
  ];

  const NON_DELIVERY_STATUSES = new Set([
    'filtered', 'skipped', 'deferred', 'failed', 'uncertain', 'paused', 'stopped',
  ]);

  const REASON_LABELS = Object.freeze({
    headhunter: '猎头/代招岗位',
    welfare_mismatch: '福利不符合要求',
    work_conditions: '工作条件明确不符合要求',
    salary_mismatch: '薪资不符合要求',
    hr_inactive: '招聘者近期不活跃',
    deal_breaker: '命中不考虑条件',
    blacklist: '公司或岗位在黑名单中',
    duplicate_job: '近期已投递同一岗位',
    duplicate_company: '近期已投递同一公司',
    same_company_in_batch: '本轮同公司只保留一个岗位',
    low_match: '简历匹配度不足',
    target_reached: '已达到本轮目标岗位数',
    waiting_review: '等待你审核',
    rejected_by_user: '你在审核中跳过了该岗位',
    pending_delivery: '正在排队，尚未轮到',
    group_quota_reached: '该岗位组目标已达到',
    daily_limit_reached: '今日投递额度已用完',
    ai_unavailable: 'AI 服务暂时不可用',
    company_score_low: '公司评估未达到要求',
    greeting_failed: '招呼语生成未完成',
    job_unavailable: '岗位已下线或不可投递',
    outside_send_window: '当前不在投递时间段',
    run_stopped: '任务已停止',
    run_paused: '任务已暂停',
    already_contacted: '已与该招聘者沟通过',
    missing_chat_target: '当前岗位缺少可用沟通信息',
    platform_limit: '平台今日沟通额度已达到上限',
    safety_verification: '遇到安全验证，任务已暂停',
    send_failed: '发送失败，可稍后重试',
    send_uncertain: '发送结果无法确认，为避免重复已暂停',
    success: '已成功投递',
  });

  function boundedInteger(value, fallback, min, max) {
    const parsed = Number.parseInt(value, 10);
    const safe = Number.isFinite(parsed) ? parsed : fallback;
    return Math.min(max, Math.max(min, safe));
  }

  function resolveCandidateTarget(value) {
    return boundedInteger(value, 60, 1, 200);
  }

  function resolveScanLimit(target, options) {
    const normalizedTarget = resolveCandidateTarget(target);
    const maxScan = boundedInteger(options?.maxScan, 200, normalizedTarget, 300);
    const buffer = Math.max(30, Math.ceil(normalizedTarget * 0.5));
    return Math.min(maxScan, normalizedTarget + buffer);
  }

  function jobKey(job) {
    const source = job && typeof job === 'object' ? job : {};
    return String(source.id || source.jobId || `${source.name || source.jobName || ''}|${source.company || source.companyName || ''}`);
  }

  function limitCandidates(queue, target, scheduleGroups) {
    const jobs = Array.isArray(queue) ? queue : [];
    const groups = Array.isArray(scheduleGroups) ? scheduleGroups.filter(group => group && group.enabled !== false) : [];
    if (!groups.length) {
      const limit = resolveCandidateTarget(target);
      return { selected: jobs.slice(0, limit), overflow: jobs.slice(limit), target: limit };
    }

    const quotas = new Map(groups.map(group => [String(group.id || ''), resolveCandidateTarget(group.quota)]));
    const counts = new Map();
    const selected = [];
    const overflow = [];
    for (const job of jobs) {
      const groupId = String(job?.scheduleGroupId || '');
      const quota = quotas.get(groupId);
      if (!quota) {
        overflow.push(job);
        continue;
      }
      const count = counts.get(groupId) || 0;
      if (count >= quota) overflow.push(job);
      else {
        counts.set(groupId, count + 1);
        selected.push(job);
      }
    }
    return {
      selected,
      overflow,
      target: Array.from(quotas.values()).reduce((sum, quota) => sum + quota, 0),
    };
  }

  function excludedCount(stats, outcomes) {
    const source = stats && typeof stats === 'object' ? stats : {};
    const initial = FILTER_COUNT_KEYS.reduce((sum, key) => sum + Math.max(0, Number(source[key]) || 0), 0);
    if (!Array.isArray(outcomes)) return initial;
    const latest = new Map(outcomes.map(item => [jobKey(item), item]));
    const workExcluded = [...latest.values()].filter(item => item.status === 'filtered' && item.reasonCode === 'work_conditions').length;
    return Math.max(0, Number(source.excludedTotal) || initial) + workExcluded;
  }

  function reasonLabel(reasonCode, fallback) {
    return REASON_LABELS[String(reasonCode || '')] || String(fallback || '未说明原因');
  }

  function normalizeOutcome(item) {
    const source = item && typeof item === 'object' ? item : {};
    return {
      jobId: String(source.jobId || source.id || '').slice(0, 180),
      jobName: String(source.jobName || source.name || '未命名岗位').slice(0, 200),
      company: String(source.company || source.companyName || '').slice(0, 200),
      status: String(source.status || 'unknown').slice(0, 60),
      reasonCode: String(source.reasonCode || '').slice(0, 80),
      reason: reasonLabel(source.reasonCode, source.reason),
      salary: String(source.salary || ''),
      detail: String(source.detail || ''),
      filterCondition: String(source.filterCondition || ''),
      greeting: String(source.greeting || '').slice(0, 600),
      greetingSource: String(source.greetingSource || '').slice(0, 80),
      updatedAt: String(source.updatedAt || '').slice(0, 80),
    };
  }

  function isNonDeliveryOutcome(item) {
    return NON_DELIVERY_STATUSES.has(String(item?.status || ''));
  }

  function summarizeNonDelivery(outcomes) {
    const items = (Array.isArray(outcomes) ? outcomes : []).map(normalizeOutcome).filter(isNonDeliveryOutcome);
    const groups = {};
    for (const item of items) {
      const label = item.reason;
      groups[label] = (groups[label] || 0) + 1;
    }
    return { total: items.length, groups, items };
  }

  root.RunFunnel = {
    FILTER_COUNT_KEYS,
    REASON_LABELS,
    resolveCandidateTarget,
    resolveScanLimit,
    limitCandidates,
    excludedCount,
    reasonLabel,
    normalizeOutcome,
    isNonDeliveryOutcome,
    summarizeNonDelivery,
    jobKey,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
