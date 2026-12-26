(function (root) {
  'use strict';
  const VIEW_DAYS = 30;
  const text = value => String(value ?? '').trim();
  function jobId(value) {
    const source = typeof value === 'string' ? value : value?.id || value?.jobId || value?.link || '';
    const match = text(source).match(/\/job_detail\/([^/?#.]+)\.html/);
    const id = match ? match[1] : text(source);
    return /^[A-Za-z0-9_-]{1,180}$/.test(id) ? id : '';
  }
  function normalize(job = {}) {
    return { id: jobId(job), name: text(job.name || job.jobName), company: text(job.company || job.companyName),
      salary: text(job.salary), location: text(job.location || job.city), experience: text(job.experience), education: text(job.education),
      workConditions: text(job.workConditions), jdText: text(job.jdText || job.jd), link: text(job.link) };
  }
  function validJD(value) {
    const jd = text(value);
    return jd.length >= 30 && (!/下载.{0,30}(?:APP|客户端)|(?:APP|客户端).{0,30}下载|扫码.{0,20}(?:查看|沟通)|加载中|访问异常|安全验证/i.test(jd)
      || /岗位职责|工作职责|任职要求|职位要求|职位描述|工作内容/.test(jd));
  }
  function copyText(value) {
    const job = normalize(value);
    const fields = [['岗位', job.name], ['公司', job.company], ['薪资', job.salary], ['城市', job.location],
      ['经验', job.experience], ['学历', job.education], ['工作条件', job.workConditions], ['完整 JD', job.jdText], ['岗位链接', job.link]];
    if (!job.name && !job.jdText) throw new Error('尚未取得有效岗位内容');
    return fields.filter(([, value]) => value).map(([label, value]) => label + '：' + value).join('\n\n');
  }
  function workConfig(source = {}) {
    const time = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(text(value)) ? value : '';
    return { requireWeekends: source.requireWeekends === true,
      overtimePreference: ['none', 'occasional'].includes(source.overtimePreference) ? source.overtimePreference : '',
      workStartAfter: time(source.workStartAfter), workEndBefore: time(source.workEndBefore) };
  }
  function welfareKeywords(value, config) {
    const cfg = workConfig(config);
    return text(value).split(/[，,、\s]+/).filter(Boolean).filter(word =>
      !(cfg.requireWeekends && word === '双休') && !(cfg.overtimePreference && ['不加班', '偶尔加班'].includes(word)));
  }
  function workFacts(job) {
    const facts = { weekends: [], overtime: [], start: [], end: [] };
    const add = (key, value, quote, source) => facts[key].push({ value, quote, source });
    const normalized = normalize(job);
    for (const [source, content] of [['工作条件', normalized.workConditions], ['岗位 JD', normalized.jdText]]) {
      for (const clause of content.split(/[\n。；;！!]/).map(text).filter(Boolean)) {
        // 仅识别现行明确陈述，不把举例、历史、条件句或招聘偏好当作安排。
        if (/例如|比如|曾经|以往|原来|取消|并非|不是|不保证|视情况|可选|如果|若|期望|希望|优先|面议|待定|不接受不/.test(clause)) continue;
        // 被直接否定的安排不能反过来证明存在；同句其他明确安排仍单独判断。
        const claim = clause.replace(/(?:拒绝|不搞|无需|无须|不用|不需要|不要求|不实行|不接受|不)\s*(?:996|007|单(?:双)?休|大小周|(?:经常|频繁|常态(?:化)?|每天|长期|必须|需要|偶尔|偶发)加班|每周(?:工作|上班)六天)/g, '');
        const noWeekend = /单休|大小周|单双休|无双休|不双休|不实行双休|不提供双休|每周(?:工作|上班)六天/.test(claim);
        const weekend = /(?:周末|周六日|周六周日)双休|双休|周六[、和及与]?周日休息|每周休息[两二2]天/.test(claim);
        if (noWeekend) add('weekends', false, clause, source);
        if (weekend && !/单双休|无双休|不双休|不实行双休|不提供双休/.test(claim)) add('weekends', true, clause, source);
        const none = /(?:不|无需|无须|不用)加班|无加班|不要求加班/.test(claim);
        const occasional = /偶尔加班|偶发加班/.test(claim);
        const regular = /经常加班|频繁加班|常态(?:化)?加班|每天加班|长期加班|996|007|必须加班|需要加班/.test(claim);
        if (none) add('overtime', 0, clause, source);
        if (occasional) add('overtime', 1, clause, source);
        if (regular && !/不需要加班/.test(clause)) add('overtime', 2, clause, source);
        const range = clause.match(/(?:工作时间|上班时间|作息|工作制|时间)?\s*([01]?\d|2[0-3])[:：]([0-5]\d)\s*[-—–~～至到]\s*([01]?\d|2[0-3])[:：]([0-5]\d)/);
        if (range && (source === '工作条件' || /工作时间|上班|下班|作息|工作制/.test(clause)) && !/弹性|轮班|排班|早班|晚班|任选|面试|营业|服务时间/.test(clause)) {
          add('start', Number(range[1]) * 60 + Number(range[2]), clause, source);
          add('end', Number(range[3]) * 60 + Number(range[4]), clause, source);
        }
        if (/朝九晚六/.test(clause)) { add('start', 540, clause, source); add('end', 1080, clause, source); }
        for (const match of clause.matchAll(/(上班|下班)(?:时间)?\s*[:：为是]?\s*([01]?\d|2[0-3])[:：]([0-5]\d)/g)) {
          if (!/弹性|最早|最晚|不早于|不晚于|轮班|排班/.test(clause)) add(match[1] === '上班' ? 'start' : 'end', Number(match[2]) * 60 + Number(match[3]), clause, source);
        }
      }
    }
    return facts;
  }
  function evaluateWork(job, config) {
    const cfg = workConfig(config), facts = workFacts(job), checks = [], conflicts = [], unknown = [];
    const mins = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    const rules = [
      ['weekends', cfg.requireWeekends, '要求双休', value => value === false],
      ['overtime', cfg.overtimePreference, cfg.overtimePreference === 'none' ? '不接受加班' : '仅接受偶尔加班', value => value > (cfg.overtimePreference === 'none' ? 0 : 1)],
      ['start', cfg.workStartAfter, '上班不早于 ' + cfg.workStartAfter, value => value < mins(cfg.workStartAfter)],
      ['end', cfg.workEndBefore, '下班不晚于 ' + cfg.workEndBefore, value => value > mins(cfg.workEndBefore)],
    ];
    for (const [key, enabled, label, mismatch] of rules) {
      if (!enabled) continue;
      const values = [...new Set(facts[key].map(item => item.value))];
      if (!values.length) unknown.push(label + '：未说明');
      else if (values.length > 1) conflicts.push(label + '：资料冲突，保留');
      else checks.push({ label, mismatch: mismatch(values[0]), evidence: facts[key] });
    }
    const rejected = checks.filter(item => item.mismatch);
    return { excluded: rejected.length > 0, filterCondition: rules.filter(item => item[1]).map(item => item[2]).join('；'),
      detail: [...checks.map(item => `${item.label}：${item.mismatch ? '明确不符合' : '符合'}（${item.evidence.map(fact => fact.source + '「' + fact.quote + '」').join('；')}）`), ...unknown, ...conflicts].join('；'),
      facts, unknown, conflicts };
  }
  function pruneViews(raw, now = Date.now()) {
    return Object.fromEntries(Object.entries(raw || {}).filter(([id, at]) => id && Number(at) > now - VIEW_DAYS * 86400000 && Number(at) <= now));
  }
  function status(job, views, history, checkpoints, now = Date.now()) {
    const id = jobId(job), labels = [];
    if (!id) return labels;
    if (pruneViews(views, now)[id]) labels.push('已查看（本工具）');
    if ((history?.records || []).some(item => item.jobId === id && item.result === 'applied' && (item.sentAt || item.recordedAt) > now - 90 * 86400000)) labels.push('已投递');
    {
      const cp = checkpoints?.[id];
      const steps = Object.values(cp?.steps || {});
      const completed = cp?.steps?.greeting?.status === 'confirmed' && cp?.steps?.record?.status === 'confirmed'
        && ['contact', 'target', 'images', 'greeting', 'resume', 'record'].every(key => ['confirmed', 'not_requested'].includes(cp?.steps?.[key]?.status));
      if (steps.some(step => ['uncertain', 'started'].includes(step.status))) labels.push('待确认');
      else if (!completed && ['greeting', 'images', 'resume'].some(key => cp?.steps?.[key]?.status === 'confirmed')) labels.push('部分完成');
      else if (!completed && cp?.steps?.contact?.status === 'confirmed') labels.push('已建立联系');
    }
    return labels;
  }
  root.JobDetails = { normalize, jobId, validJD, copyText, workConfig, welfareKeywords, workFacts, evaluateWork, pruneViews, status };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.JobDetails;
})(typeof globalThis !== 'undefined' ? globalThis : self);
