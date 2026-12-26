(function (root) {
  'use strict';

  const SCHEMA_VERSION = 2;
  const RETAIN_DAYS = 90;
  const DAY = 86400000;
  const COUNT_KEYS = ['succeeded', 'filtered', 'skipped', 'failed', 'uncertain', 'pending'];

  function normalizeText(value, maxLength) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, maxLength || 300);
  }

  function normalizeCompany(name) {
    return normalizeText(name, 300)
      .replace(/[（(].*?[）)]/g, '')
      .replace(/有限(责任)?公司|股份有限(责任)?公司|集团有限公司?|有限公司/g, '')
      .replace(/\s/g, '')
      .toLowerCase();
  }

  function hashText(value) {
    const text = String(value || '');
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function normalizeHistory(raw) {
    const source = raw && typeof raw === 'object' && Array.isArray(raw.records) ? raw : {};
    const records = (source.records || []).map(item => ({
      jobId: normalizeText(item && item.jobId, 180),
      companyKey: normalizeCompany((item && (item.companyKey || item.companyName)) || ''),
      jobName: String(item?.jobName || '').slice(0, 200),
      companyName: String(item?.companyName || '').slice(0, 200),
      runId: normalizeText(item?.runId, 100),
      sentAt: Math.max(0, Number(item?.sentAt) || 0),
      recordedAt: Math.max(0, Number(item?.recordedAt || item?.sentAt) || 0),
      result: normalizeText(item && item.result, 40) || 'applied',
      source: normalizeText(item && item.source, 40) || 'v2',
    })).filter(item => item.jobId || item.companyKey || item.jobName || item.companyName || item.sentAt || item.recordedAt);
    return { schemaVersion: SCHEMA_VERSION, records };
  }

  function migrateLegacyCompanies(value, now) {
    const sentAt = Number(now) || Date.now();
    const seen = new Set();
    const records = String(value || '').split(',').map(normalizeCompany).filter(companyKey => {
      if (!companyKey || seen.has(companyKey)) return false;
      seen.add(companyKey);
      return true;
    }).map(companyKey => ({
      jobId: '',
      companyKey,
      jobName: '',
      companyName: '',
      sentAt,
      result: 'applied',
      source: 'legacy-migration',
      legacyId: `legacy_${hashText(companyKey)}`,
    }));
    return { schemaVersion: SCHEMA_VERSION, records };
  }

  function pruneHistory(raw, now, retainDays) {
    const history = normalizeHistory(raw);
    const cutoff = retentionStart(now, retainDays);
    history.records = history.records
      .filter(record => !(record.sentAt || record.recordedAt) || (record.sentAt || record.recordedAt) >= cutoff)
      .sort((a, b) => a.sentAt - b.sentAt);
    return history;
  }

  function recordDelivery(job, raw, now) {
    if (job?.deliveryResult === 'partial') return pruneHistory(raw, now, RETAIN_DAYS);
    const history = normalizeHistory(raw);
    const record = {
      jobId: normalizeText(job && job.id, 180),
      companyKey: normalizeCompany(job && (job.company || job.companyName)),
      jobName: String(job?.name || job?.jobName || '').slice(0, 200),
      companyName: String(job?.company || job?.companyName || '').slice(0, 200),
      runId: normalizeText(job?.runId, 100),
      sentAt: job?.sentAt === 0 ? 0 : (Number(job?.sentAt || now) || Date.now()),
      recordedAt: Number(now) || Date.now(),
      result: 'applied',
      source: 'v2',
    };
    const existing = record.runId && record.jobId
      ? history.records.findIndex(item => item.runId === record.runId && item.jobId === record.jobId) : -1;
    if (existing < 0) history.records.push(record);
    else history.records[existing] = { ...record, sentAt: history.records[existing].sentAt || record.sentAt };
    return pruneHistory(history, now, RETAIN_DAYS);
  }

  function beijingDay(value) {
    const at = Number(value);
    return Number.isFinite(at) && at > 0 ? new Date(at + 8 * 3600000).toISOString().slice(0, 10) : '';
  }

  function dayStart(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) throw new Error('请选择有效日期');
    const at = Date.parse(day + 'T00:00:00+08:00');
    if (!Number.isFinite(at) || beijingDay(at) !== day) throw new Error('请选择有效日期');
    return at;
  }

  function retentionStart(now, days) {
    return dayStart(beijingDay(Number(now) || Date.now())) - (Math.max(1, Number(days) || RETAIN_DAYS) - 1) * DAY;
  }

  function dateRange(day, mode, now) {
    let start = dayStart(day || beijingDay(Number(now) || Date.now()));
    if (mode === 'week') start -= ((new Date(start + 8 * 3600000).getUTCDay() + 6) % 7) * DAY;
    const end = start + (mode === 'week' ? 7 : 1) * DAY;
    const coverageStart = Math.max(start, retentionStart(now));
    const coverageEnd = Math.min(end, dayStart(beijingDay(Number(now) || Date.now())) + DAY);
    return { start, end, from: beijingDay(start), to: beijingDay(end - 1),
      coverageFrom: coverageStart < coverageEnd ? beijingDay(coverageStart) : '',
      coverageTo: coverageStart < coverageEnd ? beijingDay(coverageEnd - 1) : '' };
  }

  function normalizeRuns(raw, now) {
    const runs = new Map();
    for (const item of (Array.isArray(raw) ? raw : [])) {
      if (!item?.runId) continue;
      const run = {
        runId: normalizeText(item.runId, 100), startedAt: Math.max(0, Number(item.startedAt) || 0),
        updatedAt: Math.max(0, Number(item.updatedAt) || 0), endedAt: Math.max(0, Number(item.endedAt) || 0),
        phase: normalizeText(item.phase, 40), target: Math.max(0, Number(item.target) || 0),
        endReason: normalizeText(item.endReason, 300),
        counts: Object.fromEntries(COUNT_KEYS.map(key => [key, Math.max(0, Number(item.counts?.[key]) || 0)])),
        filterReasons: Object.fromEntries(Object.entries(item.filterReasons || {}).map(([key, count]) => [normalizeText(key, 80), Math.max(0, Number(count) || 0)])),
        recoveryOutcomes: Object.fromEntries(Object.entries(item.recoveryOutcomes || {}).filter(([key, category]) => key && COUNT_KEYS.includes(category)).map(([key, category]) => [normalizeText(key, 240), category])),
      };
      if ((run.startedAt || run.updatedAt) && (run.startedAt || run.updatedAt) < retentionStart(now)) continue;
      if (!runs.has(run.runId) || runs.get(run.runId).updatedAt <= run.updatedAt) runs.set(run.runId, run);
    }
    return [...runs.values()].sort((a, b) => a.startedAt - b.startedAt);
  }

  function runSummary(snapshot, summary) {
    const terminal = ['done', 'stopped', 'idle'].includes(snapshot.phase);
    return {
      runId: snapshot.runId, startedAt: snapshot.startedAt || 0, updatedAt: snapshot.updatedAt,
      endedAt: terminal ? snapshot.updatedAt : 0,
      phase: snapshot.phase === 'idle' && snapshot.funnel?.endReason ? 'stopped' : snapshot.phase,
      target: snapshot.funnel?.target || snapshot.target || 0, counts: summary.counts,
      filterReasons: summary.filterReasons,
      endReason: snapshot.blocker || snapshot.funnel?.endReason || (snapshot.phase === 'stopped' ? '用户停止' : ''),
    };
  }

  function reconcileRunOutcome(rawRuns, runId, jobKey, category, now) {
    const runs = normalizeRuns(rawRuns, now);
    const run = runs.find(item => item.runId === runId);
    const previous = run?.recoveryOutcomes?.[jobKey];
    // 缺少旧关联时不猜测扣哪一类；已移除的关联使重复核对保持幂等。
    if (!run || !COUNT_KEYS.includes(previous) || !COUNT_KEYS.includes(category)) return runs;
    if (previous !== category) {
      if (!run.counts[previous]) return runs;
      run.counts[previous] -= 1;
      run.counts[category] += 1;
    }
    delete run.recoveryOutcomes[jobKey];
    run.updatedAt = Number(now) || Date.now();
    if (run.endedAt) run.endedAt = run.updatedAt;
    return runs;
  }

  // 核对时间不是发送时间；仅沿用自动发送当时确认的原始时间。
  function confirmedSendTime(checkpoint) {
    const steps = ['greeting', 'resume', 'images'].map(key => checkpoint?.steps?.[key]).filter(step => step?.status !== 'not_requested');
    if (!steps.length || steps.some(step => step?.status !== 'confirmed' || !step.confirmedAt || step.evidence?.historyTimeUnknown || /^manual-/.test(step.evidence?.method || ''))) return 0;
    return Math.max(...steps.map(step => Number(step.confirmedAt)));
  }

  function selectHistory(raw, rawRuns, day, mode, now) {
    const range = dateRange(day, mode, now);
    const retained = pruneHistory(raw, now).records.filter(item => item.result === 'applied');
    const precise = item => item.sentAt > 0 && item.source !== 'legacy-migration';
    const successes = retained.filter(item => precise(item) && item.sentAt >= range.start && item.sentAt < range.end);
    const identities = new Set(successes.filter(item => item.jobId).map(item => item.jobId));
    const allRuns = normalizeRuns(rawRuns, now);
    const runs = allRuns.filter(run => run.startedAt >= range.start && run.startedAt < range.end);
    const runCounts = Object.fromEntries(COUNT_KEYS.map(key => [key, runs.reduce((sum, run) => sum + run.counts[key], 0)]));
    return { range, successes, runs, runCounts,
      successCount: successes.length, distinctJobs: identities.size,
      missingIdentity: successes.filter(item => !item.jobId).length,
      undated: retained.filter(item => !precise(item)),
      undatedRuns: allRuns.filter(run => !run.startedAt),
    };
  }

  function csvCell(value) {
    let text = String(value ?? '');
    if (/^[\s\uFEFF]*[=+@\-]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function formatTime(at) {
    return at > 0 ? new Date(Number(at) + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ') : '未记录';
  }

  const PHASE_LABELS = { collecting: '收集中', screening: '筛选中', preparing: '准备中', review: '待挑选', delivering: '投递中', paused: '已暂停', stopped: '已停止', done: '已结束', idle: '已结束' };
  const REASON_LABELS = { salary_mismatch: '薪资', headhunter: '猎头/代招', welfare_mismatch: '福利', work_conditions: '工作条件', hr_inactive: '招聘者活跃度', deal_breaker: '否决词', blacklist: '黑名单', other: '其他', unknown: '原因未记录' };

  function historyCsv(selection, kind) {
    const rows = kind === 'successes'
      ? [['成功时间（北京时间）', '公司名', '岗位名', '所属轮次'], ...selection.successes.map(item => [formatTime(item.sentAt), item.companyName, item.jobName, item.runId || '未记录'])]
      : [['轮次', '开始时间（按开始日归档）', '状态', '成功目标', '本轮成功（非当日实际成功）', '筛选排除', '跳过', '失败', '待确认', '未完成', '排除原因计数', '实际停止原因', '更新时间', '结束时间', '跨日'], ...selection.runs.map(run => [run.runId, formatTime(run.startedAt), PHASE_LABELS[run.phase] || '未知', run.target, ...COUNT_KEYS.map(key => run.counts[key]), Object.entries(run.filterReasons).map(([key, n]) => `${REASON_LABELS[key] || '其他'} ${n}`).join('；'), run.endReason, formatTime(run.updatedAt), formatTime(run.endedAt), beijingDay(run.startedAt) !== beijingDay(run.endedAt || run.updatedAt) ? '跨日' : ''])];
    const coverage = selection.range;
    rows[0][0] += `；保留窗口 ${coverage.coverageFrom || '无'}${coverage.coverageTo ? '至' + coverage.coverageTo : ''}`;
    return '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  }

  const api = {
    SCHEMA_VERSION,
    RETAIN_DAYS,
    normalizeCompany,
    normalizeHistory,
    migrateLegacyCompanies,
    pruneHistory,
    recordDelivery,
    beijingDay, dayStart, retentionStart, dateRange, normalizeRuns, runSummary, reconcileRunOutcome, confirmedSendTime,
    selectHistory, csvCell, formatTime, historyCsv, PHASE_LABELS, REASON_LABELS,
  };
  root.DeliveryHistory = api;
  if (typeof module !== 'undefined') module.exports = api;
}(globalThis));
