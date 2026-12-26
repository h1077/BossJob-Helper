(function (root) {
  'use strict';

  const STORAGE_KEY = 'deliveryStepCheckpointsV1';
  const ACTIVE_KEY = 'deliveryActiveStepV1';
  const VERSION = 1;
  const STEP_NAMES = Object.freeze(['contact', 'target', 'images', 'greeting', 'resume', 'record']);
  const STEP_STATUSES = new Set(['not_requested', 'pending', 'started', 'confirmed', 'uncertain', 'failed']);

  function clean(value, maxLength) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, maxLength || 240);
  }

  function jobKey(job) {
    const source = job && typeof job === 'object' ? job : {};
    return clean(source.id || source.jobId || source.encryptJobId || `${source.name || ''}|${source.company || ''}`, 240);
  }

  function expectedTarget(job) {
    const source = job && typeof job === 'object' ? job : {};
    return {
      jobId: clean(source.id || source.jobId || source.encryptJobId, 200),
      recruiterId: clean(source.encryptBossId, 200),
      hrName: clean(source.hrName, 80),
      companyName: clean(source.company || source.companyName, 120),
      jobName: clean(source.name || source.jobName, 120),
    };
  }

  function completionKey(job) {
    return job?.runId ? JSON.stringify([String(job.runId), jobKey(job)]) : jobKey(job);
  }

  function hasUnresolved(checkpoint) {
    const steps = checkpoint?.steps || {};
    return Object.values(steps).some(step => ['started', 'uncertain'].includes(step?.status))
      || (steps.greeting?.status === 'confirmed' && steps.record?.status !== 'confirmed');
  }

  function makeStep(requested) {
    return {
      status: requested === false ? 'not_requested' : 'pending',
      attemptedAt: 0,
      confirmedAt: 0,
      evidence: null,
      error: '',
    };
  }

  function create(job, options, now) {
    const cfg = options && typeof options === 'object' ? options : {};
    const at = Number(now) || Date.now();
    return {
      version: VERSION,
      runId: clean(job?.runId, 100),
      greeting: String(cfg.greeting || ''),
      jobKey: jobKey(job),
      expectedTarget: expectedTarget(job),
      chatUrl: '',
      conversationId: '',
      steps: {
        contact: makeStep(true),
        target: makeStep(true),
        images: makeStep(Boolean(cfg.useAutoSendImageResume && cfg.imageCount > 0)),
        greeting: makeStep(Boolean(cfg.greeting)),
        resume: makeStep(Boolean(cfg.useAutoSendResume)),
        record: makeStep(true),
      },
      createdAt: at,
      updatedAt: at,
      completedAt: 0,
    };
  }

  function normalizeStep(input, requestedDefault) {
    const source = input && typeof input === 'object' ? input : {};
    const fallback = requestedDefault === false ? 'not_requested' : 'pending';
    const storedStatus = STEP_STATUSES.has(source.status) ? source.status : fallback;
    return {
      status: storedStatus === 'not_requested' && requestedDefault !== false ? 'pending' : storedStatus,
      attemptedAt: Math.max(0, Number(source.attemptedAt) || 0),
      confirmedAt: Math.max(0, Number(source.confirmedAt) || 0),
      evidence: source.evidence && typeof source.evidence === 'object' ? source.evidence : null,
      error: clean(source.error, 300),
    };
  }

  function normalize(input, job, options) {
    const base = create(job, options, input?.createdAt);
    const source = input && typeof input === 'object' ? input : {};
    const sourceSteps = source.steps && typeof source.steps === 'object' ? source.steps : {};
    const steps = {};
    for (const name of STEP_NAMES) {
      steps[name] = normalizeStep(sourceSteps[name], base.steps[name].status !== 'not_requested');
    }
    return {
      ...base,
      runId: clean(input ? source.runId : base.runId, 100),
      greeting: String(source.greeting || base.greeting || ''),
      jobKey: jobKey(job) || clean(source.jobKey, 240),
      expectedTarget: { ...base.expectedTarget, ...(source.expectedTarget || {}) },
      chatUrl: clean(source.chatUrl, 500),
      conversationId: clean(source.conversationId, 240),
      steps,
      createdAt: Math.max(0, Number(source.createdAt) || base.createdAt),
      updatedAt: Math.max(0, Number(source.updatedAt) || base.updatedAt),
      completedAt: Math.max(0, Number(source.completedAt) || 0),
    };
  }

  function updateStep(checkpoint, name, status, evidence, now, error) {
    if (!STEP_NAMES.includes(name)) throw new Error(`未知投递步骤：${name}`);
    if (!STEP_STATUSES.has(status)) throw new Error(`未知投递状态：${status}`);
    const at = Number(now) || Date.now();
    const next = JSON.parse(JSON.stringify(checkpoint));
    const previous = normalizeStep(next.steps && next.steps[name], true);
    // 页面回执晚到、Service Worker 重载或重复事件都不能让已确认步骤倒退，
    // 否则恢复流程会再次执行已经产生副作用的发送动作。
    const nextStatus = previous.status === 'confirmed' && status !== 'confirmed'
      ? 'confirmed'
      : status;
    next.steps = next.steps || {};
    next.steps[name] = {
      ...previous,
      status: nextStatus,
      attemptedAt: nextStatus === 'started' ? (previous.attemptedAt || at) : previous.attemptedAt,
      confirmedAt: nextStatus === 'confirmed' ? (previous.confirmedAt || at) : previous.confirmedAt,
      evidence: evidence && typeof evidence === 'object' ? { ...previous.evidence, ...evidence } : previous.evidence,
      error: nextStatus === 'confirmed' ? '' : clean(error, 300),
    };
    next.updatedAt = at;
    const complete = STEP_NAMES.every(step => ['confirmed', 'not_requested'].includes(next.steps[step]?.status));
    next.completedAt = complete ? (next.completedAt || at) : 0;
    return next;
  }

  function nextStep(checkpoint) {
    const steps = checkpoint?.steps || {};
    // 未决正文/附件优先于允许继续正文的图片异常，避免单个图片状态遮住其他待核对动作。
    for (const name of ['contact', 'target', 'greeting', 'resume', 'images', 'record']) {
      const status = steps[name]?.status;
      if (['started', 'uncertain', 'failed'].includes(status)) return { name, status };
    }
    for (const name of STEP_NAMES) {
      const status = steps[name]?.status || 'pending';
      if (!['confirmed', 'not_requested'].includes(status)) return { name, status };
    }
    return null;
  }

  function shouldPauseForWorkerRecovery(input) {
    const source = input && typeof input === 'object' ? input : {};
    const queueLength = Math.max(0, Number(source.queueLength) || 0);
    const queueIndex = Math.max(0, Number(source.queueIndex) || 0);
    if (source.deliverPaused || queueLength === 0 || queueIndex >= queueLength) return false;
    return source.snapshotPhase === 'delivering' || Boolean(source.activeStep);
  }

  const api = { STORAGE_KEY, ACTIVE_KEY, VERSION, STEP_NAMES, jobKey, completionKey, hasUnresolved, expectedTarget, create, normalize, updateStep, nextStep, shouldPauseForWorkerRecovery };
  root.DeliveryCheckpoint = api;
  if (typeof module !== 'undefined') module.exports = api;
}(globalThis));
