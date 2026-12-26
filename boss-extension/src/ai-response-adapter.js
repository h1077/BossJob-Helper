(function (root) {
  // 共享请求参数：生成、自动回复、分析及连接测试均使用同一契约。
  function requestBody(apiUrl, model, messages, maxTokens = 500, temperature = 0.5) {
    const host = new URL(apiUrl).hostname;
    const body = { model, messages, max_tokens: maxTokens, temperature };
    if (/^gpt-(?:5(?:[.-]|$)|6-astra(?:-|$))/.test(model)) {
      delete body.max_tokens;
      delete body.temperature;
      body.max_completion_tokens = maxTokens + 4096;
      body.reasoning_effort = 'low';
    } else if (host === 'api.deepseek.com' && /^deepseek-v4-/.test(model)) {
      body.thinking = { type: 'disabled' };
    } else if (['api.siliconflow.cn', 'api.siliconflow.com'].includes(host)
      && /(?:DeepSeek-V4-|Qwen3\.6-|Kimi-K2\.6$)/.test(model)) {
      body.enable_thinking = false;
    }
    return body;
  }
  const LENGTH_LIMIT_FINISH_REASONS = new Set(['length', 'max_tokens']);
  const BLOCKED_FINISH_REASONS = new Set(['content_filter', 'safety']);

  function normalizedFinishReason(value) {
    return String(value || '').trim().toLowerCase();
  }

  function isLengthLimitFinishReason(value) {
    return LENGTH_LIMIT_FINISH_REASONS.has(normalizedFinishReason(value));
  }

  function isBlockedFinishReason(value) {
    return BLOCKED_FINISH_REASONS.has(normalizedFinishReason(value));
  }

  function responseTail(text, maxLength) {
    return String(text || '').trim().slice(-Math.max(1, Number(maxLength) || 30));
  }

  function contentText(content) {
    if (typeof content === 'string') return content.trim();
    if (!Array.isArray(content)) return '';
    return content.map(part => {
      if (typeof part === 'string') return part;
      if (!part || typeof part !== 'object') return '';
      return typeof part.text === 'string' ? part.text : (typeof part.output_text === 'string' ? part.output_text : '');
    }).join('').trim();
  }

  function normalize(envelope) {
    const choice = envelope?.choices?.[0] || null;
    const message = choice?.message || null;
    const text = contentText(message?.content);
    const finishReason = choice?.finish_reason || envelope?.finish_reason || null;
    const hasReasoning = Boolean(message?.reasoning_content || message?.reasoning);
    if (!message || typeof message !== 'object' || Array.isArray(message)
      || (message.content != null && typeof message.content !== 'string' && !Array.isArray(message.content))
      || (Array.isArray(message.content) && message.content.some(part => typeof part !== 'string'
        && !(part && typeof part === 'object' && (typeof part.text === 'string' || typeof part.output_text === 'string'))))
      || (finishReason && normalizedFinishReason(finishReason) !== 'stop'
        && !isLengthLimitFinishReason(finishReason) && !isBlockedFinishReason(finishReason))) {
      return { ok: false, text: '', finishReason, hasReasoning, errorCode: 'AI_RESPONSE_FORMAT' };
    }
    if (!text) {
      return { ok: false, text: '', finishReason, hasReasoning, errorCode: 'AI_EMPTY_RESPONSE' };
    }
    if (isLengthLimitFinishReason(finishReason)) {
      return { ok: false, text, finishReason, hasReasoning, errorCode: 'AI_RESPONSE_TRUNCATED' };
    }
    if (isBlockedFinishReason(finishReason)) {
      return { ok: false, text, finishReason, hasReasoning, errorCode: 'AI_RESPONSE_BLOCKED' };
    }
    return { ok: true, text, finishReason, hasReasoning, errorCode: null };
  }

  function requireText(envelope) {
    const result = normalize(envelope);
    if (!result.ok) {
      const suffix = result.finishReason ? `，finish_reason=${result.finishReason}` : '';
      const length = result.text.length;
      const tail = responseTail(result.text, 30);
      let message = `AI 返回为空${suffix}`;
      if (result.errorCode === 'AI_RESPONSE_FORMAT') {
        message = 'AI 返回结构或结束原因不兼容，无法确认完整正文';
      } else if (result.errorCode === 'AI_RESPONSE_TRUNCATED') {
        message = `AI 返回未完成（已返回${length}字）${suffix}${tail ? `，结尾：${tail}` : ''}`;
      } else if (result.errorCode === 'AI_RESPONSE_BLOCKED') {
        message = `AI 返回被安全策略中止（已返回${length}字）${suffix}${tail ? `，结尾：${tail}` : ''}`;
      }
      const error = new Error(message);
      error.code = result.errorCode;
      error.finishReason = result.finishReason;
      error.hasReasoning = result.hasReasoning;
      error.responseLength = length;
      error.responseTail = tail;
      throw error;
    }
    return result.text;
  }

  function diagnostics(envelope) {
    const result = normalize(envelope);
    const number = value => Number.isFinite(value) && value >= 0 ? value : '未知';
    const usage = envelope?.usage;
    const finish = /^[a-z_]+$/i.test(result.finishReason || '') ? result.finishReason : '未知';
    return `finish_reason=${finish}，正文=${result.text.length}字，含推理=${result.hasReasoning ? '是' : '否'}，tokens 输入/输出/推理=${number(usage?.prompt_tokens)}/${number(usage?.completion_tokens)}/${number(usage?.completion_tokens_details?.reasoning_tokens)}`;
  }

  function channelError(status, envelope) {
    const code = String(envelope?.error?.code || envelope?.error?.type || '').toLowerCase();
    // 只有明确指向本次输入的代码才局部失败；通用400/422/429不能推断为岗位问题。
    if ([200, 400, 422].includes(status) && ['context_length_exceeded', 'content_policy_violation'].includes(code)) {
      return Object.assign(new Error(code === 'context_length_exceeded' ? '本次 AI 输入超过上下文长度，未生成正文' : '本次 AI 输入被内容策略拒绝，未生成正文'), { code: 'AI_REQUEST_REJECTED' });
    }
    const fatal = [400, 401, 402, 403, 404, 405, 422, 429].includes(status)
      || /^(invalid_api_key|authentication_error|permission_denied|insufficient_quota|rate_limit_exceeded|model_not_found|invalid_request_error|insufficient_balance)$/.test(code);
    const error = new Error(fatal ? `AI 通道不可用（HTTP ${status}）：请检查密钥、模型、接口、额度或限流状态` : `AI 服务请求失败（HTTP ${status}）`);
    error.code = fatal ? 'AI_CHANNEL_UNAVAILABLE' : 'AI_SERVICE_ERROR';
    return error;
  }

  root.AIResponseAdapter = {
    requestBody,
    contentText, normalize, requireText, isLengthLimitFinishReason, isBlockedFinishReason, responseTail, diagnostics, channelError,
  };
  if (typeof module !== 'undefined') module.exports = root.AIResponseAdapter;
}(globalThis));
