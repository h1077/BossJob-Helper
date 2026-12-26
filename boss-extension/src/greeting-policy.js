(function (root) {
  function clean(text) {
    let value = String(text || '').trim();
    // 只截取有明确分隔标记的正文；不猜测多版本或说明与正文混写的内容。
    const markers = [...value.matchAll(/(?:以下内容可直接(?:原样)?发送|以下是(?:为你准备的)?(?:招呼语|打招呼消息)|招呼语正文)[：:]\s*/g)];
    if (markers.length === 1) value = value.slice(markers[0].index + markers[0][0].length);
    value = value.replace(/^```(?:text)?\s*\n([\s\S]*?)\n```$/i, '$1').trim();
    return value.replace(/^['"“”「」『』]+|['"“”「」『』]+$/g, '').replace(/^(招呼语|打招呼|消息)[：:]\s*/i, '').trim();
  }

  function hasAssistantCommentary(text) {
    return /(?:^|\n)\s*(?:这个打招呼|这段招呼语|我(?:帮你|为你|已经|已).{0,20}(?:准备|生成|写好)|以下.{0,30}(?:发送|招呼语)|下面.{0,20}(?:招呼语|消息)|(?:说明|解析|版本[一二三123]|修改建议|字数)[：:]|如果你.{0,20}(?:需要|希望)|你可以直接)/.test(String(text || ''));
  }


  function validate(text) {
    const greeting = clean(text);
    if (!greeting) return { ok: false, code: 'empty', message: 'AI 未返回可用招呼语', length: 0 };
    if (hasAssistantCommentary(greeting)) return { ok: false, code: 'assistant_commentary', message: '只输出给HR的消息正文，不要助手说明、多个版本或修改建议', length: greeting.length };
    return { ok: true, code: 'ok', message: '正文可发送', length: greeting.length };
  }

  function hash(text) {
    let value = 2166136261;
    for (const char of String(text || '')) { value ^= char.charCodeAt(0); value = Math.imul(value, 16777619); }
    return (value >>> 0).toString(36);
  }


  function cacheKey(job, context) {
    return ['greet3', hash(job?.id || `${job?.name || ''}|${job?.company || ''}`), hash(context?.jobText), hash(context?.resumeText), hash(context?.model), hash(context?.strategy), hash(context?.prompt)].join('_');
  }


  // 只核对完整原句，避免截掉“优先”等限定词。
  function explicitFitConflict(conflict, jd, resume, supplement) {
    if (!conflict || typeof conflict.jdQuote !== 'string' || typeof conflict.candidateQuote !== 'string') return '';
    const terminalText = text => String(text || '').trim().replace(/[。！？；.!?;]+$/, '').trim();
    // We cannot resolve the scope of qualifiers across sentences/sections. If present
    // anywhere in the inputs, leave the decision unknown rather than isolate a quote.
    if ([jd, resume, supplement].some(text => /优先|加分|可选|非必|不强制|以下|过去|以前|曾经|当时|如果|假设|例如|举例|他人/.test(String(text || '')))) return '';
    const statements = text => String(text || '').split(/[。！？；\n\r]+/).map(s => s.trim()).filter(Boolean);
    const hasStatement = (text, quote) => {
      const parts = statements(text).map(terminalText), index = parts.indexOf(quote);
      return index >= 0 && parts.lastIndexOf(quote) === index;
    };
    const requirement = terminalText(conflict.jdQuote), fact = terminalText(conflict.candidateQuote);
    if (!hasStatement(jd, requirement) || ![resume, supplement].some(text => hasStatement(text, fact))) return '';
    // No inference from omitted skills, preferred qualifications, titles, or unrelated excerpts.
    if (/[，,：:、或]|优先|加分|最好|可选|建议|非必|不强制|未提及|未说明|未写|不要求|无需|不必|过去|以前|曾经|当时|如果|假设|例如|举例|他人/.test(requirement + fact)) return '';
    const required = requirement.match(/^(?:必须|必需|须|要求)(.+)$/);
    const refused = fact.match(/^(?:本人|我)?(?:明确)?(?:不接受|不能接受|拒绝|无法接受|不愿|不能|无法|未能|未|不)(.+)$/);
    if (!required || !refused) return '';
    const predicate = value => value.trim().replace(/^(?:接受|能够|能)/, '');
    const condition = predicate(required[1]);
    if (condition.length < 2 || condition !== predicate(refused[1]) || /不|未|无|没有/.test(condition)) return '';
    if (statements(jd).map(terminalText).some(s => s !== requirement && s.includes(condition)) ||
        [...statements(resume), ...statements(supplement)].map(terminalText).some(s => s !== fact && s.includes(condition))) return '';
    return `JD：${requirement}；个人资料：${fact}`;
  }

  root.GreetingPolicy = { explicitFitConflict, clean, hasAssistantCommentary, validate, cacheKey };
  if (typeof module !== 'undefined') module.exports = root.GreetingPolicy;
}(globalThis));
