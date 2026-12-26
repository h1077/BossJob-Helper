// ===== 扩展端定时投递纯策略（无 chrome / DOM 依赖）=====
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ExtensionSchedule = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SCHEMA_VERSION = 1;
  const ACTIVE_STATUSES = new Set(['collecting', 'screening', 'review', 'delivering']);

  function clampInteger(value, min, max, fallback) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
  }

  function localDateKey(date) {
    const value = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(value.getTime())) return '';
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function parseDays(raw) {
    const source = Array.isArray(raw) ? raw : String(raw || '').split(/[,，、\s]+/);
    return [...new Set(source.map(Number).filter(day => Number.isInteger(day) && day >= 1 && day <= 7))]
      .sort((a, b) => a - b);
  }

  function parseWindow(value) {
    const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
    if (!match) return null;
    const startHour = Number(match[1]);
    const startMinute = Number(match[2]);
    const endHour = Number(match[3]);
    const endMinute = Number(match[4]);
    if (startHour > 23 || endHour > 23 || startMinute > 59 || endMinute > 59) return null;
    const start = startHour * 60 + startMinute;
    const end = endHour * 60 + endMinute;
    if (start >= end) return null;
    return {
      start,
      end,
      text: `${String(startHour).padStart(2, '0')}:${String(startMinute).padStart(2, '0')}-${String(endHour).padStart(2, '0')}:${String(endMinute).padStart(2, '0')}`,
    };
  }

  function parseWindowsDetailed(raw) {
    const source = Array.isArray(raw) ? raw : String(raw || '').split(/[,，;；\n]+/);
    const values = source.map(value => String(value || '').trim()).filter(Boolean);
    const valid = [];
    const invalid = [];
    for (const value of values) {
      const parsed = parseWindow(value);
      if (parsed) valid.push(parsed);
      else invalid.push(value);
    }
    valid.sort((a, b) => a.start - b.start);
    return { valid, invalid, empty: values.length === 0 };
  }

  function normalizedGroupId(value, index) {
    const safe = String(value || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    return safe || `group-${index + 1}`;
  }

  function normalizeGroups(raw) {
    const source = Array.isArray(raw) ? raw.slice(0, 12) : [];
    const usedIds = new Set();
    return source.map((item, index) => {
      let id = normalizedGroupId(item?.id, index);
      while (usedIds.has(id)) id = `${id}-${index + 1}`;
      usedIds.add(id);
      return {
        id,
        keyword: String(item?.keyword || '').trim().slice(0, 200),
        city: String(item?.city || '').trim().slice(0, 100),
        quota: clampInteger(item?.quota, 1, 200, 20),
        enabled: item?.enabled !== false,
      };
    });
  }

  function createScheduleId(randomUuid) {
    if (typeof randomUuid === 'function') return String(randomUuid()).slice(0, 80);
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return `schedule-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function normalizeSchedule(input, options) {
    const source = input && typeof input === 'object' ? input : {};
    return {
      schemaVersion: SCHEMA_VERSION,
      scheduleId: String(source.scheduleId || createScheduleId(options?.randomUuid)).slice(0, 80),
      enabled: source.enabled === true,
      mode: source.mode === 'review' ? 'review' : 'deliver',
      groups: normalizeGroups(source.groups),
      windows: parseWindowsDetailed(source.windows).valid.map(window => window.text),
      days: parseDays(source.days),
      dailyLimit: clampInteger(source.dailyLimit, 1, 500, 150),
      jitterMinutes: clampInteger(source.jitterMinutes, 0, 30, 5),
      updatedAt: String(source.updatedAt || ''),
    };
  }

  function validateSchedule(input) {
    const source = input && typeof input === 'object' ? input : {};
    const windows = parseWindowsDetailed(source.windows);
    const days = parseDays(source.days);
    const groups = normalizeGroups(source.groups).filter(group => group.enabled);
    const dailyLimit = clampInteger(source.dailyLimit, 1, 500, 150);
    const errors = [];
    if (!groups.length) errors.push('请至少启用一个目标岗位');
    if (groups.some(group => !group.keyword)) errors.push('每个启用的目标岗位都需要关键词');
    const quotaTotal = groups.reduce((sum, group) => sum + group.quota, 0);
    if (quotaTotal > dailyLimit) errors.push(`岗位组配额合计 ${quotaTotal}，不能超过每日总上限 ${dailyLimit}`);
    if (windows.empty) errors.push('请至少设置一个投递时间段');
    if (windows.invalid.length) errors.push(`时间段格式不正确：${windows.invalid.join('、')}`);
    if (!days.length) errors.push('请至少选择一个执行日');
    if (!['review', 'deliver'].includes(source.mode)) errors.push('运行方式无效');
    return { ok: errors.length === 0, errors, groups, windows: windows.valid, days, quotaTotal, dailyLimit };
  }

  function stableHash(value) {
    let hash = 2166136261;
    const text = String(value || '');
    for (let index = 0; index < text.length; index++) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function stableJitterMinutes(scheduleId, dateKey, windowStart, maxMinutes) {
    const max = clampInteger(maxMinutes, 0, 30, 0);
    if (!max) return 0;
    return stableHash(`${scheduleId}|${dateKey}|${windowStart}`) % (max + 1);
  }

  function dateAtMinutes(day, minutes) {
    const value = new Date(day);
    value.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    return value;
  }

  function isoWeekday(date) {
    return date.getDay() || 7;
  }

  function slotFor(schedule, day, window) {
    const dateKey = localDateKey(day);
    const jitterMinutes = stableJitterMinutes(schedule.scheduleId, dateKey, window.start, schedule.jitterMinutes);
    const windowStartAt = dateAtMinutes(day, window.start);
    const scheduledAt = new Date(windowStartAt.getTime() + jitterMinutes * 60000);
    const endAt = dateAtMinutes(day, window.end);
    return {
      slotKey: `${schedule.scheduleId}:${dateKey}:${String(Math.floor(window.start / 60)).padStart(2, '0')}:${String(window.start % 60).padStart(2, '0')}`,
      localDate: dateKey,
      window: window.text,
      windowStartAt,
      scheduledAt,
      endAt,
      jitterMinutes,
    };
  }

  function usedSlotKeys(runtime) {
    const source = Array.isArray(runtime?.usedSlotKeys) ? runtime.usedSlotKeys : [];
    return new Set(source.map(value => String(value || '')).filter(Boolean));
  }

  function findNextSlot(input, runtime, now, options) {
    const schedule = normalizeSchedule(input);
    const validation = validateSchedule(schedule);
    if (!validation.ok || schedule.enabled !== true) return null;
    const current = now instanceof Date ? new Date(now) : new Date(now || Date.now());
    if (Number.isNaN(current.getTime())) return null;
    const used = usedSlotKeys(runtime);
    const skip = new Set((options?.skipSlotKeys || []).map(String));
    const base = new Date(current);
    base.setHours(0, 0, 0, 0);
    for (let offset = 0; offset < 15; offset++) {
      const day = new Date(base);
      day.setDate(base.getDate() + offset);
      if (runtime?.stoppedLocalDate === localDateKey(day)) continue;
      if (!validation.days.includes(isoWeekday(day))) continue;
      for (const window of validation.windows) {
        const slot = slotFor(schedule, day, window);
        if (used.has(slot.slotKey) || skip.has(slot.slotKey)) continue;
        if (slot.endAt <= current) continue;
        if (slot.scheduledAt >= current || options?.includeActiveWindow === true) return slot;
      }
    }
    return null;
  }

  function findActiveSlot(schedule, validation, runtime, now) {
    if (!validation.days.includes(isoWeekday(now))) return null;
    const used = usedSlotKeys(runtime);
    for (const window of validation.windows) {
      const slot = slotFor(schedule, now, window);
      if (used.has(slot.slotKey)) continue;
      if (now >= slot.scheduledAt && now < slot.endAt) return slot;
    }
    return null;
  }

  function evaluateSchedule(input, runtime, now, options) {
    const schedule = normalizeSchedule(input);
    const validation = validateSchedule(schedule);
    const current = now instanceof Date ? new Date(now) : new Date(now || Date.now());
    if (schedule.enabled !== true) return { action: 'disabled', reason: '计划未启用', nextSlot: null, validation };
    if (!validation.ok) return { action: 'blocked', reason: validation.errors[0], nextSlot: null, validation };
    if (Number.isNaN(current.getTime())) return { action: 'blocked', reason: '系统时间无效', nextSlot: null, validation };

    const today = localDateKey(current);
    if (runtime?.stoppedLocalDate === today) {
      return { action: 'stopped_today', reason: '今天已手动停止计划', nextSlot: findNextSlot(schedule, runtime, new Date(current.getTime() + 86400000)), validation };
    }
    if (ACTIVE_STATUSES.has(String(runtime?.status || ''))) {
      return { action: 'running', reason: '当前计划批次正在执行', slot: null, nextSlot: null, validation };
    }
    if (runtime?.status === 'blocked' || (runtime?.pauseKind && !['window', 'platform_limit'].includes(runtime.pauseKind))) {
      return { action: 'blocked', reason: runtime?.blocker || '计划需要人工处理', slot: null, nextSlot: null, validation };
    }

    const slot = findActiveSlot(schedule, validation, runtime, current);
    if (!slot) return { action: 'wait', reason: '等待下一个有效时间段', nextSlot: findNextSlot(schedule, runtime, current), validation };

    // A browser alarm is not guaranteed to fire at the exact minute, and users may
    // enable a plan after a window has started. As long as the window is still open,
    // join it now; the delivery loop already pauses safely when the window ends.
    if (runtime?.pendingQueue === true && ['window', 'platform_limit'].includes(runtime?.pauseKind)) {
      return { action: 'resume', reason: '进入下一个有效时间段，恢复保留队列', slot, nextSlot: null, validation };
    }
    return { action: 'start', reason: '到达计划时间', slot, nextSlot: null, validation };
  }

  function initialGroupProgress(groups) {
    return Object.fromEntries(normalizeGroups(groups).filter(group => group.enabled).map(group => [group.id, {
      keyword: group.keyword,
      city: group.city,
      quota: group.quota,
      succeeded: 0,
      skipped: 0,
      failed: 0,
    }]));
  }

  function canAttemptGroup(runtime, groupId) {
    if (!groupId) return true;
    const progress = runtime?.groupProgress?.[groupId];
    return !progress || Number(progress.succeeded || 0) < Number(progress.quota || 0);
  }

  function recordGroupResult(runtime, groupId, status) {
    const next = JSON.parse(JSON.stringify(runtime && typeof runtime === 'object' ? runtime : {}));
    if (!groupId || !next.groupProgress?.[groupId]) return next;
    const key = status === 'succeeded' ? 'succeeded' : (status === 'failed' ? 'failed' : 'skipped');
    next.groupProgress[groupId][key] = Math.max(0, Number(next.groupProgress[groupId][key]) || 0) + 1;
    return next;
  }

  return {
    SCHEMA_VERSION,
    localDateKey,
    parseDays,
    parseWindowsDetailed,
    normalizeGroups,
    normalizeSchedule,
    validateSchedule,
    stableJitterMinutes,
    findNextSlot,
    evaluateSchedule,
    initialGroupProgress,
    canAttemptGroup,
    recordGroupResult,
  };
});
