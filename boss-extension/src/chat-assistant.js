(function (root) {
  const text = (value, max = 2000) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
  const TOPICS = [
    ['duties', '实际职责', /负责|职责|工作内容|主要做|开发|销售|客户/, '这个岗位日常主要负责哪些工作？'],
    ['pay', '薪资组成', /薪资|工资|底薪|提成|绩效|薪酬|年终|薪水/, '想了解一下，薪资中固定工资和浮动部分分别是怎么组成的？'],
    ['employer', '招聘与合同主体', /合同|直招|外包|派遣|签约|招聘主体/, '这个岗位是公司直招吗，劳动合同和哪家公司签？'],
    ['schedule', '地点与工时', /工作地|办公|上班|加班|双休|单休|出差|驻场|远程/, '方便介绍一下办公地点和日常作息吗？'],
    ['fees', '收费与前置条件', /收费|费用|押金|培训费|保证金|缴费|贷款|垫付|付费/, '入职前会有需要个人承担的费用或其他条件吗？'],
  ];
  const NATURAL_STYLE = [
    '【自然表达规则 v1】像认真沟通的求职者：先回答对方这一句，必要时补一条具体事实。',
    '简短回应可以只有几个字，不凑字数；复杂问题可多说一句。不堆术语、套话或过度热情，不重复自我介绍，不强制每轮反问。',
    '没记录不等于没做过。缺少具体工具经历时可表达已有相关能力；问题不清楚可自然追问，不对HR编造，也不擅自说“我没做过”。',
    '个人练习、原型、团队参与和独立负责保持原来的范围，不升级成企业上线或主导项目，不编造数字。',
    '例：用户确认“个人做过简历Agent原型，负责提示词和工具调用，还没上线” → “做过一个个人简历 Agent 原型，提示词和工具调用是我写的，目前还没上线。”',
    'HR介绍双休 → 可简短回应“了解，谢谢说明。”；只有无法依据已有信息回答且澄清也无帮助时，才填写 missingInformation。',
    '已有明确授权可据实回答；不得代替用户作出尚未授权的预约、接受Offer或发送材料等新决定。判断意图，不因单独出现“面试”“社保”就拒绝交流。',
  ].join('\n');

  function emptyState(id) {
    return { id, revision: 0, context: {}, quotes: [], facts: [], resume: null, latestMessage: '', latestMessageKey: '', draft: null, updatedAt: 0 };
  }
  function contextOf(value) {
    return { companyName: text(value.companyName, 120), positionName: text(value.positionName, 120), jobDescription: text(value.jobDescription, 4000) };
  }
  function observe(state, input, now = Date.now()) {
    let changed = false;
    const context = contextOf(input);
    // The selected Vue source supplies identity and labels together. Correct old
    // list-wide label reads only when that identity matches this saved conversation.
    const selectedContext = input.contextIdentity === state.id && Boolean(context.companyName && context.positionName);
    if (selectedContext && state.contextConflict) { state.contextConflict = false; changed = true; }
    for (const [key, value] of Object.entries(context)) {
      if (!selectedContext && (key === 'companyName' || key === 'positionName') && value && state.context[key] && state.context[key] !== value) state.contextConflict = true;
      if (value && state.context[key] !== value) { state.context[key] = value; changed = true; }
    }
    function addQuote(kind, value, key) {
      if (!value || state.quotes.some(q => q.kind === kind && q.text === value)) return;
      state.quotes.push({ id: `${kind}-${now}-${state.quotes.length}`, kind, text: value, key, at: now });
      state.quotes = state.quotes.slice(-60);
      changed = true;
    }
    addQuote('JD', context.jobDescription, '');
    const hr = text(input.hrMessage, 2500);
    if (hr) {
      addQuote('HR', hr, text(input.messageKey, 300));
      const key = text(input.messageKey, 300) || hr;
      if (key !== state.latestMessageKey) {
        state.latestMessage = hr;
        state.latestMessageKey = key;
        changed = true;
      }
    }
    if (changed) { state.revision++; state.draft = null; state.recommendation = null; state.updatedAt = now; }
    return state;
  }
  function jobCard(state) {
    return TOPICS.map(([id, label, pattern, question]) => {
      const quotes = state.quotes.flatMap(q => {
        const pieces = q.text.split(/[。；;\n]/).filter(part => pattern.test(part));
        return pieces.slice(0, 3).map(part => ({ ...q, text: text(part, 500) }));
      }).slice(-4);
      return { id, label, quotes, question, status: !quotes.length ? '尚未说明' : id === 'fees' ? '涉及费用，请人工核实原意' : quotes.length > 1 ? '有多条说明，请对照' : '已有原文，未经核实' };
    });
  }
  function resumeSnapshot(item) {
    const content = String(item.content || '').trim();
    if (!content) throw new Error('这份素材没有可用文字，请先在桌面端检查内容');
    if (content.length > 50000) throw new Error('素材过长，请先整理为 5 万字以内的简历文字');
    return { id: String(item.id), title: text(item.title, 200), content, version: text(item.updatedAt, 100), confirmedAt: Date.now() };
  }
  function sources(state, question = '', cfg = {}) {
    const items = [];
    if (state.resume || cfg.resumeText) {
      const chunks = (state.resume?.content || cfg.resumeText).split(/\n|(?<=[。；])/).flatMap(p => p.match(/.{1,600}/g) || []).map(p => text(p, 600)).filter(Boolean);
      chunks.forEach((quote, index) => items.push({ id: `resume:${index}`, kind: 'resume', quote }));
    }
    if (cfg.aiRole) items.push({ id: 'supplement:settings', kind: 'confirmed_dialogue', quote: String(cfg.aiRole).trim() });
    state.facts.forEach(f => items.push({ id: `fact:${f.id}`, kind: 'confirmed_dialogue', quote: f.text }));
    // Rank long resumes against the current question; preserve the source IDs.
    const terms = text(question).toLowerCase().match(/[a-z][a-z0-9+#.-]+|[\u4e00-\u9fff]{2}/g) || [];
    return items.map((item, index) => ({ ...item, rank: terms.reduce((n, term) => n + Number(item.quote.toLowerCase().includes(term)), 0), index }))
      .sort((a, b) => b.rank - a.rank || (a.kind === 'confirmed_dialogue' ? -1 : 0) - (b.kind === 'confirmed_dialogue' ? -1 : 0) || a.index - b.index)
      .slice(0, 12).map(({ id, kind, quote }) => ({ id, kind, quote }));
  }
  function promptSources(items) {
    return items.length ? items.map(s => `[${s.id}] (${s.kind}) ${s.quote}`).join('\n') : '尚无用户确认的履历事实。不能用JD或HR问题当作我的经历。';
  }
  function validateGrounding(result, items) {
    if (result.missingInformation) return { ok: false, reason: text(result.missingInformation, 300), missing: true };
    if (result.action === 'handoff') return { ok: false, reason: '这条消息需要你确认后回复', missing: true };
    return { ok: true };
  }
  function sameRequest(state, revision, messageKey) {
    return state.revision === revision && (!messageKey || state.latestMessageKey === messageKey);
  }
  const api = { text, emptyState, contextOf, observe, jobCard, resumeSnapshot, sources, promptSources, validateGrounding, sameRequest, NATURAL_STYLE };
  root.ChatAssistant = api;
  if (typeof module !== 'undefined') module.exports = api;
}(globalThis));
