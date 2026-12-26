(function (root) {
  'use strict';

  function cacheKey(parts) {
    const source = parts && typeof parts === 'object' ? parts : {};
    const bossId = String(source.encryptBossId || '').trim();
    const securityId = String(source.securityId || '').trim();
    return bossId && securityId ? bossId + '|' + securityId : '';
  }

  class BossDataCache {
    constructor(options) {
      const cfg = options || {};
      this.ttlMs = Math.max(1000, Number(cfg.ttlMs) || 15 * 60 * 1000);
      this.maxEntries = Math.max(1, Number(cfg.maxEntries) || 100);
      this.now = typeof cfg.now === 'function' ? cfg.now : Date.now;
      this.entries = new Map();
      this.inflight = new Map();
    }

    prune() {
      const current = this.now();
      for (const [key, item] of this.entries) {
        if (!item || item.expiresAt <= current) this.entries.delete(key);
      }
      if (this.entries.size <= this.maxEntries) return;
      const oldest = Array.from(this.entries.entries()).sort((a, b) => a[1].touchedAt - b[1].touchedAt);
      while (this.entries.size > this.maxEntries && oldest.length) this.entries.delete(oldest.shift()[0]);
    }

    get(parts) {
      const key = typeof parts === 'string' ? parts : cacheKey(parts);
      if (!key) return undefined;
      const item = this.entries.get(key);
      if (!item || item.expiresAt <= this.now()) {
        this.entries.delete(key);
        return undefined;
      }
      item.touchedAt = this.now();
      return item.value;
    }

    set(parts, value) {
      const key = typeof parts === 'string' ? parts : cacheKey(parts);
      if (!key) return value;
      const current = this.now();
      this.entries.set(key, { value, touchedAt: current, expiresAt: current + this.ttlMs });
      this.prune();
      return value;
    }

    async getOrLoad(parts, loader) {
      const key = typeof parts === 'string' ? parts : cacheKey(parts);
      if (!key) return loader();
      const cached = this.get(key);
      if (cached !== undefined) return cached;
      if (this.inflight.has(key)) return this.inflight.get(key);
      const request = Promise.resolve().then(loader).then(value => {
        this.set(key, value);
        return value;
      }).finally(() => this.inflight.delete(key));
      this.inflight.set(key, request);
      return request;
    }

    delete(parts) { return this.entries.delete(typeof parts === 'string' ? parts : cacheKey(parts)); }
    clear() { this.entries.clear(); this.inflight.clear(); }
    get size() { this.prune(); return this.entries.size; }
  }

  const api = { BossDataCache, cacheKey };
  root.BossDataCachePolicy = api;
  if (typeof module !== 'undefined') module.exports = api;
}(globalThis));
