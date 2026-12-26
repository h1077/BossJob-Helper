(function (root) {
  // 金额统一为 K/月；旧档位仅用于读取已有配置，不再传给平台搜索。
  const legacy = { '402': [null, 3], '403': [3, 5], '404': [5, 10], '405': [10, 20], '406': [20, 50], '407': [50, null] };
  function normalize(value) {
    if (typeof value === 'string') {
      if (!value) value = {};
      else if (legacy[value]) value = { min: legacy[value][0], max: legacy[value][1] };
      else throw new Error('薪资范围配置无效，请重新设置');
    }
    value = value || {};
    if (typeof value !== 'object' || Array.isArray(value)) throw new Error('薪资范围配置无效，请重新设置');
    const amount = raw => {
      if (raw == null || raw === '') return null;
      const n = Number(raw);
      if (!['string', 'number'].includes(typeof raw) || !Number.isFinite(n) || n < 0) throw new Error('薪资请输入不小于 0 的有效数字');
      return n;
    };
    const min = amount(value.min), max = amount(value.max);
    if (min !== null && max !== null && min > max) throw new Error('最低月薪不能高于最高月薪');
    if (value.mode && !['overlap', 'within'].includes(value.mode)) throw new Error('薪资匹配方式无效');
    return { min, max, mode: value.mode || 'overlap' };
  }
  function parse(text) {
    text = String(text || '').trim();
    if (!text || /面议|待定|\/\s*(天|日|时|小时|年)|年薪/.test(text)) return null;
    const m = text.match(/^(\d+(?:\.\d+)?)\s*([kK万千]?)\s*[-~～—–到至]\s*(\d+(?:\.\d+)?)\s*([kK万千])(?=\s*(?:$|·|[•/（(]|\d+薪))/);
    const scale = unit => unit === '万' ? 10 : 1;
    if (m) {
      const min = Number(m[1]) * scale(m[2] || m[4]), max = Number(m[3]) * scale(m[4]);
      return min <= max && Number.isFinite(max) ? { min, max } : null;
    }
    const single = text.match(/^(\d+(?:\.\d+)?)\s*([kK万千])(?=\s*(?:$|以上|以下|·|[•/（(]|\d+薪))/);
    if (!single) return null;
    const n = Number(single[1]) * scale(single[2]);
    if (!Number.isFinite(n)) return null;
    return { min: /以下/.test(text) ? 0 : n, max: /以上/.test(text) ? Infinity : n };
  }
  function classify(salary, setting) {
    const { min, max, mode } = normalize(setting);
    const job = parse(salary);
    if (!job) return 'unknown';
    const low = min ?? 0, high = max ?? Infinity;
    const match = mode === 'within' ? job.min >= low && job.max <= high : job.min <= high && job.max >= low;
    return match ? 'match' : 'outside';
  }
  function describe(value) {
    const { min, max, mode } = normalize(value);
    if (min === null && max === null) return '不限';
    return `${min ?? '不限'}–${max ?? '不限'} K/月（${mode === 'within' ? '完全在范围内' : '有重叠即可'}）`;
  }
  root.SalaryPolicy = { normalize, parse, classify, describe };
  if (typeof module !== 'undefined') module.exports = root.SalaryPolicy;
}(globalThis));
