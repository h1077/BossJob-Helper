(function (root) {
  const ACTIONS = Object.freeze({ REPLY: 'reply', DRAFT: 'draft', IGNORE: 'ignore', HANDOFF: 'handoff' });
  const MODES = Object.freeze({ OFF: 'off', DRAFT: 'draft', AUTO_ROUTINE: 'auto_routine' });
  const MAX_HISTORY = 20;
  const MAX_CONVERSATIONS = 30;
  const MAX_MESSAGE_LENGTH = 500;
  const MAX_REPLY_LENGTH = 120;
  const ANSWER_BASES = new Set(['resume', 'confirmed_dialogue', 'job_context']);
  const HIGH_INTENT_RULES = Object.freeze([
    Object.freeze({ category: 'offer', label: '录用或 Offer', pattern: /恭喜.{0,12}(?:通过|录用|录取)|(?:录用|录取|offer|入职通知|发放意向)/i }),
    Object.freeze({ category: 'onboarding', label: '入职或背调', pattern: /(?:请|需要|开始|配合|安排|确认|提供).{0,16}(?:背调|背景调查|入职时间|到岗|签约|签署|身份证|银行卡)|(?:入职|到岗).{0,12}(?:时间|日期|多久|可以)|(?:签订|签署).{0,8}劳动合同/i }),
    Object.freeze({ category: 'interview', label: '面试安排', pattern: /(?:面试|面谈|笔试|复试|终面|技术面|HR面).{0,20}(?:安排|时间|地点|链接|线上|线下|参加|方便|预约|取消|改期|推迟)|(?:邀请|安排|进入|参加|取消|推迟|改期|约个|约一次|方便|有空).{0,20}(?:面试|面谈|笔试|复试|终面)|(?:明天|后天|周[一二三四五六日天]|上午|下午|晚上|时间).{0,20}(?:面试|面谈|笔试|复试|终面)|(?:明天|后天|周[一二三四五六日天]).{0,16}(?:方便|可以).{0,8}(?:聊|见)/i }),
    Object.freeze({ category: 'salary', label: '薪资确认', pattern: /(?:薪资|薪酬|待遇|底薪|定薪|期望薪资|工资).{0,16}(?:多少|确认|接受|审批|期望|可以吗|能否)|(?:确认|接受|期望).{0,12}(?:薪资|薪酬|待遇|底薪)|\d+\s*(?:k|K|千|万|元).{0,10}(?:接受|可以吗|行吗)/i }),
    Object.freeze({ category: 'contact', label: '联系方式交换', pattern: /(?:微信|手机号|手机号码|电话|邮箱|联系方式).{0,12}(?:发|留|提供|加|方便|多少)|(?:发|留|提供|加).{0,12}(?:微信|手机号|手机号码|电话|邮箱|联系方式)|(?:电话|语音).{0,10}(?:沟通|聊|联系)|(?:方便|可以).{0,10}(?:电话|语音).{0,10}(?:沟通|聊)/i }),
    Object.freeze({ category: 'materials', label: '材料提交', pattern: /(?:发|发送|提供|补充|需要|麻烦).{0,16}(?:简历|作品集|项目链接|证书|证明材料|学历证明)|(?:简历|作品集|项目链接|证书).{0,12}(?:发一下|发一份|发过来|提供一下)/i }),
    Object.freeze({ category: 'employment', label: '在职与离职信息', pattern: /(?:在职|离职|离职原因|最后工作日|到岗|入职).{0,18}(?:情况|原因|时间|日期|多久|可以|方便)|(?:为什么|为何).{0,10}离职/i }),
    Object.freeze({ category: 'identity', label: '身份确认', pattern: /(?:是(?:你|本人)回复|本人(?:在)?回复|机器人|AI(?:代聊|自动回复|生成回复)|人工智能(?:代聊|自动回复)).{0,8}(?:吗|呢)?|(?:是否|是不是).{0,8}(?:本人回复|机器人|AI代聊)/i }),
    Object.freeze({ category: 'privacy', label: '个人隐私', pattern: /(?:婚育|婚姻|家庭|身份证|住址|籍贯|年龄).{0,16}(?:情况|信息|号码|多少|哪里|方便)/i }),
    Object.freeze({ category: 'fees', label: '收费条件', pattern: /(?:请|需要|先|要|缴纳|支付|交).{0,18}(?:押金|培训费|保证金|贷款|垫付|费用)|(?:押金|培训费|保证金).{0,10}\d+/i }),
  ]);

  function normalizeText(value, maxLength) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return maxLength ? text.slice(0, maxLength) : text;
  }

  function hashText(value) {
    const text = String(value || 'unknown');
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function conversationKey(value) {
    const raw = normalizeText(value, 800) || 'unknown';
    return `chat_${hashText(raw)}`;
  }

  function normalizeMode(value, legacyAutoReply) {
    if (Object.values(MODES).includes(value)) return value;
    return legacyAutoReply === true ? MODES.AUTO_ROUTINE : MODES.OFF;
  }

  function buildConversationFingerprint(input) {
    if (typeof input === 'string') {
      const id = normalizeText(input, 800);
      return { id: id || 'unknown', stable: Boolean(id && !/^unknown$|^unstable:/i.test(id)) };
    }
    const source = input && typeof input === 'object' ? input : {};
    const conversationId = normalizeText(source.conversationId, 240);
    const recruiterId = normalizeText(source.recruiterId || source.securityId, 240);
    const jobId = normalizeText(source.jobId, 240);
    const pathname = normalizeText(source.pathname, 240);
    const stableParts = [conversationId, recruiterId, jobId].filter(Boolean);
    if (stableParts.length >= 2 || conversationId) {
      return { id: stableParts.join('|'), stable: true };
    }
    return { id: `unstable:${[pathname, jobId].filter(Boolean).join('|') || 'unknown'}`, stable: false };
  }

  function messageKey(conversationId, messageText, messageId) {
    const stableMessageId = normalizeText(messageId, 240);
    const normalizedMessage = normalizeText(messageText, MAX_MESSAGE_LENGTH).toLowerCase();
    return `msg_${hashText(`${normalizeText(conversationId, 800)}|${stableMessageId || normalizedMessage}`)}`;
  }

  function detectHighIntent(value) {
    const text = normalizeText(value, 2500);
    if (!text) return { matched: false, category: '', label: '', reason: '' };
    // Evaluate clauses separately so a negated request cannot hide a later invitation.
    const clauses = text.split(/[，,。；;！!？?\n]|但是|不过|但/).filter(Boolean);
    const rule = HIGH_INTENT_RULES.find(item => clauses.some(clause => {
      if (!item.pattern.test(clause)) return false;
      const negative = /(?:暂不|暂时不|不用|不需要|无需|还不|尚未|没有|不再).{0,8}(?:安排|邀请|参加|发送|发|提供|面试|背调|背景调查|提交|确认|签署|交|付|缴)/;
      // Cancellation/rescheduling is itself an action for the user, never ignored.
      if (item.category === 'interview' && /取消|改期|推迟|改到|变更/.test(clause)) return true;
      if (negative.test(clause) && item.category !== 'identity') return false;
      if (item.category === 'interview' && /(?:面试流程|面试一般|面试通常|面试共|面试分为|面试有几轮)/.test(clause)
        && !/(?:邀请你|安排你|你.{0,8}(?:方便|参加)|请.{0,8}参加)/.test(clause)) return false;
      return true;
    }));
    if (!rule) return { matched: false, category: '', label: '', reason: '' };
    return {
      matched: true,
      category: rule.category,
      label: rule.label,
      reason: `话题：${rule.label}`,
    };
  }

  function redactSensitiveSummary(value) {
    return normalizeText(value, 500)
      .replace(/https?:\/\/\S+/gi, '[链接]')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[邮箱]')
      .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[手机号]')
      .replace(/(?<!\d)\d{17}[\dXx](?!\d)/g, '[证件号]')
      .slice(0, 180);
  }

  function normalizeHistory(history) {
    if (!Array.isArray(history)) return [];
    return history
      .filter(item => item && (item.role === 'user' || item.role === 'assistant'))
      .map(item => ({
        role: item.role,
        content: normalizeText(item.content, MAX_MESSAGE_LENGTH),
        at: Number(item.at) || 0,
      }))
      .filter(item => item.content)
      .slice(-MAX_HISTORY);
  }

  function appendHistory(history, role, content, at) {
    const next = normalizeHistory(history);
    const text = normalizeText(content, MAX_MESSAGE_LENGTH);
    if (!text || (role !== 'user' && role !== 'assistant')) return next;
    next.push({ role, content: text, at: Number(at) || Date.now() });
    return next.slice(-MAX_HISTORY);
  }

  function normalizeState(raw) {
    const state = raw && typeof raw === 'object' ? raw : {};
    return {
      paused: state.paused === true,
      pauseReason: normalizeText(state.pauseReason, 120),
      history: normalizeHistory(state.history),
      modelProfile: normalizeModelProfile(state.modelProfile),
      updatedAt: Number(state.updatedAt) || 0,
    };
  }


  function detectProvider(apiUrl) {
    const url = String(apiUrl || '').toLowerCase();
    if (url.includes('deepseek.com')) return 'deepseek';
    if (url.includes('openai.com')) return 'openai';
    if (url.includes('siliconflow')) return 'siliconflow';
    if (url.includes('volces.com')) return 'volcengine';
    return 'custom';
  }

  function normalizeModelProfile(raw) {
    if (!raw || typeof raw !== 'object' || !raw.model) return null;
    return {
      channel: raw.channel === 'desktop' ? 'desktop' : 'direct',
      provider: normalizeText(raw.provider, 40) || 'custom',
      model: normalizeText(raw.model, 160),
      temperature: Number.isFinite(Number(raw.temperature)) ? Number(raw.temperature) : 0.4,
      maxTokens: Number.isInteger(Number(raw.maxTokens)) ? Number(raw.maxTokens) : 220,
      autoSendEligible: raw.autoSendEligible === true,
      profileVersion: normalizeText(raw.profileVersion, 40) || 'model-profile-v1',
    };
  }

  function resolveModelProfile(input) {
    const model = normalizeText(input && input.model, 160);
    const provider = detectProvider(input && input.apiUrl);
    return normalizeModelProfile({
      channel: input && input.channel,
      provider,
      model: model || 'unknown',
      temperature: /reasoner|\br1\b/i.test(model) ? 0.3 : 0.4,
      maxTokens: 220,
      autoSendEligible: Boolean(model && model !== 'unknown'),
      profileVersion: 'model-profile-v1',
    });
  }

  function pruneStates(states, maxCount) {
    const entries = Object.entries(states && typeof states === 'object' ? states : {})
      .map(([key, value]) => [key, normalizeState(value)])
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    // A paused conversation must not silently resume after enough other chats arrive.
    let activeCount = 0;
    const retained = entries.filter(([, state]) => state.paused || activeCount++ < (maxCount || MAX_CONVERSATIONS));
    return Object.fromEntries(retained);
  }

  function mergeState(current, next, options) {
    const existing = normalizeState(current);
    const desired = normalizeState(next);
    if (existing.paused && !(options && options.allowPauseOverride)) {
      desired.paused = true;
      desired.pauseReason = existing.pauseReason || desired.pauseReason;
    }
    return desired;
  }

  function parseModelResponse(raw) {
    const text = String(raw || '').trim();
    if (!text) return { action: ACTIONS.HANDOFF, reply: '', confidence: null, riskFlags: ['empty_response'], legacy: false };

    let parsed = null;
    const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { parsed = JSON.parse(unfenced.slice(start, end + 1)); } catch (e) { /* legacy text */ }
    }

    if (!parsed || typeof parsed !== 'object') {
      return { action: ACTIONS.DRAFT, reply: normalizeText(text, 1000), confidence: null, riskFlags: ['unstructured_output'], answerBasis: [], legacy: true };
    }

    const action = Object.values(ACTIONS).includes(parsed.action) ? parsed.action : ACTIONS.HANDOFF;
    const confidence = Number.isFinite(Number(parsed.confidence))
      ? Math.max(0, Math.min(1, Number(parsed.confidence)))
      : null;
    const riskFlags = Array.isArray(parsed.riskFlags)
      ? parsed.riskFlags.map(flag => normalizeText(flag, 60)).filter(Boolean).slice(0, 10)
      : [];
    const answerBasis = Array.isArray(parsed.answerBasis)
      ? parsed.answerBasis.map(item => normalizeText(item, 60)).filter(item => ANSWER_BASES.has(item)).slice(0, 10)
      : [];
    return {
      action,
      reply: normalizeText(parsed.reply, 1000),
      confidence,
      riskFlags,
      answerBasis,
      sourceRefs: Array.isArray(parsed.sourceRefs) ? parsed.sourceRefs.filter(ref => ref && typeof ref.id === 'string' && typeof ref.quote === 'string').slice(0, 12).map(ref => ({ id: normalizeText(ref.id, 100), quote: normalizeText(ref.quote, 600) })) : [],
      missingInformation: normalizeText(parsed.missingInformation, 300),
      legacy: false,
    };
  }

  function validateForAutoSend(result) {
    if (!result || result.action !== ACTIONS.REPLY) {
      return { ok: false, action: result && result.action ? result.action : ACTIONS.HANDOFF, reason: '模型建议不自动回复' };
    }
    if (result.legacy) return { ok: false, action: ACTIONS.DRAFT, reason: '模型未返回结构化结果，已改为草稿' };
    const reply = String(result.reply || '').trim();
    if (!reply) return { ok: false, action: ACTIONS.HANDOFF, reason: '回复为空' };
    if (reply.length > MAX_REPLY_LENGTH) return { ok: false, action: ACTIONS.HANDOFF, reason: '回复过长' };
    if (/```|^#{1,6}\s|<\/?[a-z][^>]*>/im.test(reply)) return { ok: false, action: ACTIONS.HANDOFF, reason: '回复包含非聊天格式' };
    if (/作为(?:一个)?AI|我是(?:一个)?AI|人工智能助手|语言模型/i.test(reply)) return { ok: false, action: ACTIONS.HANDOFF, reason: '回复暴露 AI 身份' };
    return { ok: true, action: ACTIONS.REPLY, reply };
  }

  function formatHistory(history) {
    const normalized = normalizeHistory(history);
    if (!normalized.length) return '（无历史消息）';
    return normalized.map(item => `${item.role === 'user' ? 'HR' : '我'}：${item.content}`).join('\n');
  }

  const api = {
    ACTIONS,
    MODES,
    HIGH_INTENT_RULES,
    MAX_HISTORY,
    MAX_CONVERSATIONS,
    conversationKey,
    normalizeMode,
    buildConversationFingerprint,
    messageKey,
    detectHighIntent,
    redactSensitiveSummary,
    normalizeHistory,
    appendHistory,
    normalizeState,
    pruneStates,
    mergeState,
    detectProvider,
    normalizeModelProfile,
    resolveModelProfile,
    parseModelResponse,
    validateForAutoSend,
    formatHistory,
  };
  root.AutoReplyPolicy = api;
  if (typeof module !== 'undefined') module.exports = api;
}(globalThis));
