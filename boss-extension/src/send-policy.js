// ===== 发送策略纯逻辑模块（窗口 / 休息日 / 延迟合并）=====
// 不依赖 chrome / DOM，Node 可单测。background.js 只做 storage 与编排。
(function (root) {
  'use strict';

  // ── 发送时间窗口 ──
  // 输入: ["09:00-12:00", "14:00-18:00"]
  // 输出: [{ start: 分钟数, end: 分钟数 }]，按 start 排序，重叠区间合并

  function _parseWindow(str) {
    if (typeof str !== 'string') return null;
    const m = str.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const startHour = parseInt(m[1], 10);
    const startMin = parseInt(m[2], 10);
    const endHour = parseInt(m[3], 10);
    const endMin = parseInt(m[4], 10);
    // 范围校验：小时 0-23，分钟 0-59
    if (startHour > 23 || endHour > 23 || startMin > 59 || endMin > 59) return null;
    const start = startHour * 60 + startMin;
    const end = endHour * 60 + endMin;
    // 第一版不支持跨午夜窗口，必须 start < end
    if (start >= end) return null;
    return { start, end };
  }

  // 区分"配置确实为空"与"非空但全部非法"：前者返回 {valid: [], invalid: [], empty: true}
  function parseWindowsDetailed(raw) {
    if (!raw || (Array.isArray(raw) && raw.length === 0)) {
      return { valid: [], invalid: [], empty: true };
    }
    const items = Array.isArray(raw) ? raw : [raw];
    const valid = [];
    const invalid = [];
    for (const item of items) {
      if (typeof item !== 'string' || !item.trim()) continue;
      // 支持逗号/分号/换行分隔的多个窗口
      const parts = item.split(/[,，;；\n]+/).map(s => s.trim()).filter(Boolean);
      for (const part of parts) {
        const w = _parseWindow(part);
        if (w) valid.push(w);
        else invalid.push(part);
      }
    }
    // 按 start 排序
    valid.sort((a, b) => a.start - b.start);
    // 合并重叠/相邻区间
    const merged = [];
    for (const w of valid) {
      const last = merged[merged.length - 1];
      if (last && w.start <= last.end) {
        last.end = Math.max(last.end, w.end);
      } else {
        merged.push({ start: w.start, end: w.end });
      }
    }
    return { valid: merged, invalid, empty: false };
  }

  function parseWindows(raw) {
    return parseWindowsDetailed(raw).valid;
  }

  // now: Date 对象。返回 true 表示当前在窗口内。
  // 开始时刻包含，结束时刻不包含。
  function evaluateWindow(now, windows) {
    if (!now || !Array.isArray(windows) || !windows.length) return false;
    const minutes = now.getHours() * 60 + now.getMinutes();
    return windows.some(w => minutes >= w.start && minutes < w.end);
  }

  // 返回下一个窗口的 {start, end}（分钟数），当前已在窗口内则返回当前窗口
  function getNextWindow(now, windows) {
    if (!now || !Array.isArray(windows) || !windows.length) return null;
    const minutes = now.getHours() * 60 + now.getMinutes();
    for (const w of windows) {
      if (minutes < w.end) return w;
    }
    return null; // 今天所有窗口已过
  }

  // ── 5% 随机休息日 ──
  // ── 延迟合并 ──
  // 正常等待与风险退避只执行一次：取较大者，避免双重叠加。
  function combineDelay(normalDelayMs, riskDelayMs) {
    const normal = Number.isFinite(normalDelayMs) && normalDelayMs > 0 ? normalDelayMs : 0;
    const risk = Number.isFinite(riskDelayMs) && riskDelayMs > 0 ? riskDelayMs : 0;
    return Math.max(normal, risk);
  }

  // ── 发送前行为序列时序规划（生产代码，content-search.js 与测试共用）──
  // 返回各阶段时长与滚动计划，保证总时长不超上限。
  function planPreSendBehavior(totalMs, random) {
    const rng = typeof random === 'function' ? random : Math.random;
    const initPct = 0.20 + rng() * 0.15;          // 初始停留 20-35%
    const steps = 2 + Math.floor(rng() * 4);       // 2-5 次滚动
    const scrollPct = 0.45 + rng() * 0.20;         // 滚动 45-65%
    const initMs = totalMs * initPct;
    const scrollMs = totalMs * scrollPct;
    const stepWaitBase = scrollMs / steps;         // 每步基础等待（滚动预算分摊）
    const finalMs = Math.max(0, totalMs - initMs - scrollMs);
    return { initMs, steps, scrollPct, stepWaitBase, finalMs };
  }

  root.SendPolicy = { parseWindows, parseWindowsDetailed, evaluateWindow, getNextWindow, combineDelay, planPreSendBehavior };
  if (typeof module !== 'undefined') module.exports = { parseWindows, parseWindowsDetailed, evaluateWindow, getNextWindow, combineDelay, planPreSendBehavior };
}(globalThis));
