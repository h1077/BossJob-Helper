(function (root) {
  const compact = value => String(value || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const day = value => {
    const text = String(value || '');
    const date = text.match(/^\d{4}-\d{2}-\d{2}(?=$|T)/)?.[0];
    return date && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date) ? date : '';
  };

  function question(now) {
    const end = now.toISOString().slice(0, 10);
    const start = new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10);
    return { start, end, text: `查询 UTC ${start} 至 ${end}（含当天，过去7天）NASA 官方网站的一条科技公告。仅选择 https://www.nasa.gov/ 的具体文章。返回 JSON：{"title":"原文标题","publishedDate":"YYYY-MM-DD","url":"文章URL","summary":"正文中连续的一段事实原文，80至500字符"}。summary 用原文摘录作为事实摘要，不翻译，不用导航、版权或订阅提示。无可核对来源则返回 {"unavailable":true}，不要编造。` };
  }

  // 固定公开问题仅核对 NASA 官方文章；不跟随模型任意地址或重定向。
  function sourceUrl(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.hostname !== 'www.nasa.gov' || url.port
        || url.username || url.password || url.search || url.hash || url.pathname === '/') return null;
      return url.href;
    } catch { return null; }
  }

  function parseAnswer(text) {
    let answer;
    try { answer = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
    catch { return { reason: '返回不是有效 JSON 对象（可能是普通文本或格式错误）；请查看本次返回' }; }
    if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return { reason: '返回不是要求的 JSON 对象' };
    if (answer.unavailable === true) return { reason: '模型明确返回 unavailable=true，表示未提供可核对来源' };
    const missing = ['title', 'publishedDate', 'url', 'summary'].filter(key => typeof answer[key] !== 'string' || !answer[key].trim());
    if (missing.length) return { reason: `缺少有效文本字段：${missing.join('、')}` };
    const url = sourceUrl(answer.url);
    const summary = compact(answer.summary);
    const issues = [];
    if (!url) issues.push('url 不符合本次 NASA 官方具体文章地址要求');
    if (compact(answer.title).length < 10 || answer.title.length > 400) issues.push('title 长度不符合10–400字符要求');
    if (summary.length < 80 || summary.length > 500) issues.push(`summary 为${summary.length}字符，不符合80–500字符要求`);
    if (!day(answer.publishedDate)) issues.push('publishedDate 不是有效 YYYY-MM-DD 日期');
    if (issues.length) return { reason: issues.join('；') };
    return { answer: { title: compact(answer.title), publishedDate: day(answer.publishedDate), url, summary } };
  }

  function secretValues(key) {
    let encodedKey = '';
    try { encodedKey = key && root.btoa?.(key); } catch { /* 非 ASCII 配置仍按原值脱敏。 */ }
    return [key, key && encodeURIComponent(key), encodedKey].filter(Boolean);
  }

  function redact(text, key) {
    let value = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
      .replace(/\\u([0-9a-f]{4})/gi, (_match, code) => String.fromCharCode(parseInt(code, 16)));
    // 先处理精确凭据及常见编码，再处理未知认证字段；不返回请求头/推理/usage。
    const secrets = secretValues(key);
    for (const secret of secrets) {
      if (secret) value = value.split(secret).join('[已脱敏]');
    }
    const cleanText = input => secrets.reduce((text, secret) => text.split(secret).join('[已脱敏]'), input)
      .replace(/\bBearer\s+[^\s"'<>]+/gi, 'Bearer [已脱敏]')
      .replace(/\b(?:sk-|ghp_|github_pat_)[A-Za-z0-9_-]+/g, '[已脱敏]')
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[已脱敏]')
      .replace(/((?:api[-_ ]?key|(?:access|refresh|auth)?[-_ ]?token|authorization|authentication|password|secret|cookie|credential)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\n,;}]+)/gi, '$1[已脱敏]')
      .replace(/https?:\/\/[^\s"'<>]+/gi, url => { try { const parsed = new URL(url); parsed.username = ''; parsed.password = ''; parsed.search = ''; parsed.hash = ''; return parsed.href; } catch { return '[地址已隐藏]'; } });
    try {
      const scrub = item => {
        if (typeof item === 'string') return cleanText(item);
        if (Array.isArray(item)) return item.map(scrub);
        if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([name, data]) =>
          [cleanText(name), /key|token|auth|password|secret|cookie|credential|headers/i.test(name) ? '[已脱敏]' : scrub(data)]));
        return item;
      };
      value = JSON.stringify(scrub(JSON.parse(value)), null, 2);
    } catch { value = cleanText(value); }
    return value.length > 12000 ? value.slice(0, 12000) + '\n[返回过长，已截断]' : value;
  }

  function extractPage(html, document) {
    // template 中的内容不插入页面，脚本、图片和网页指令均不执行。
    const template = document.createElement('template');
    template.innerHTML = html;
    const page = template.content;
    const title = compact(page.querySelector('h1')?.textContent);
    const dates = [...page.querySelectorAll('meta[property="article:published_time"], meta[itemprop="datePublished"]')]
      .map(node => day(node.getAttribute('content'))).filter(Boolean);
    for (const node of page.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const parsed = JSON.parse(node.textContent);
        const records = (Array.isArray(parsed) ? parsed : [parsed]).flatMap(item => item?.['@graph'] || [item]);
        for (const record of records) {
          const types = Array.isArray(record?.['@type']) ? record['@type'] : [record?.['@type']];
          if (types.some(type => ['Article', 'NewsArticle', 'BlogPosting'].includes(type))
            && compact(record.headline) === title && day(record.datePublished)) dates.push(day(record.datePublished));
        }
      } catch { /* 无法解析的元数据不能作为证据。 */ }
    }
    const article = page.querySelector('article') || page.querySelector('main');
    article?.querySelectorAll('script, style, nav, header, footer, aside, form, template, [hidden]').forEach(node => node.remove());
    const paragraphs = [...(article?.querySelectorAll('p') || [])].map(node => compact(node.textContent)).filter(Boolean);
    return { title, dates: [...new Set(dates)], paragraphs };
  }

  function verify(answer, page, range) {
    return {
      title: page.title === answer.title ? '通过' : '来源文章标题与回答不一致或未取得标题',
      date: page.dates.length !== 1 ? '未取得唯一可核对的文章发布日期'
        : page.dates[0] !== answer.publishedDate || page.dates[0] < range.start || page.dates[0] > range.end
          ? '来源发布日期与回答或过去7天范围不符' : '通过',
      fact: page.paragraphs.some(paragraph => paragraph.includes(answer.summary)) ? '通过' : '来源正文不能支持回答中的事实摘要',
    };
  }

  async function run(config, { adapter, fetch: request, document, now = new Date(), signal, progress = () => {} }) {
    const range = question(now);
    const result = { state: 'unverified', time: now.toISOString(), query: `NASA 官方科技公告（UTC ${range.start} 至 ${range.end}）`, publishedDate: '未取得',
      stages: { model: '未执行', source: '未执行：模型返回尚未通过校验', check: '未执行：尚未读取来源' }, modelReturn: '' };
    if (!config.apiKey) return { ...result, state: 'failed', reason: '请先填写 API Key' };
    if (!config.apiUrl || !config.model) return { ...result, state: 'failed', reason: '请先选择模型并填写 API URL' };
    let answer;
    try {
      result.stages.model = '请求失败：未取得有效模型返回';
      const response = await request(config.apiUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey },
        body: JSON.stringify(adapter.requestBody(config.apiUrl, config.model, [{ role: 'user', content: range.text }], 2048, 0)),
        signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]), redirect: 'error', credentials: 'omit',
      });
      if (!response.ok) {
        result.stages.model = response.status === 401 || response.status === 403
          ? `认证或权限失败（HTTP ${response.status}），请检查当前 AI 配置` : `AI 接口返回 HTTP ${response.status}`;
        return { ...result, state: 'failed', reason: result.stages.model };
      }
      const envelope = await response.json();
      const normalized = adapter.normalize(envelope);
      signal.throwIfAborted();
      result.modelReturn = redact(adapter.contentText(envelope?.choices?.[0]?.message?.content), config.apiKey);
      if (!normalized.ok) {
        result.stages.model = '响应无完整有效正文：' + normalized.errorCode;
        return { ...result, state: 'failed', reason: result.stages.model };
      }
      // 不回显接口原始错误或含密钥的模型文本。
      if (normalized.text.includes(config.apiKey)) {
        result.stages.model = '响应包含敏感配置，已停止核对并脱敏';
        return { ...result, reason: result.stages.model };
      }
      const parsed = parseAnswer(normalized.text);
      if (secretValues(config.apiKey).some(secret => JSON.stringify(parsed.answer || '').includes(secret))) {
        result.stages.model = '解码后的响应包含敏感配置，已停止核对并脱敏';
        return { ...result, reason: result.stages.model };
      }
      result.stages.model = parsed.reason || '格式及必需字段通过（尚不构成检索证据）';
      answer = parsed.answer;
    } catch (error) {
      result.stages.model = error.name === 'TimeoutError' ? 'AI 查询超时（45秒），请稍后重试'
        : error.name === 'AbortError' ? '查询已中止' : 'AI 请求失败：网络不可达或响应无法解析，请检查接口和连接';
      return { ...result, state: 'failed', reason: result.stages.model };
    }
    if (!answer) return { ...result, reason: result.stages.model };
    progress('正在核对来源…');
    let page;
    try {
      const response = await request(answer.url, {
        method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) result.stages.source = `读取失败：HTTP ${response.status}`;
      else if (!/text\/html/i.test(response.headers.get('content-type') || '')) result.stages.source = '读取失败：返回不是 HTML 页面';
      else result.stages.source = '已取得 HTML 页面';
      if (result.stages.source !== '已取得 HTML 页面') return { ...result, reason: result.stages.source };
      const html = await response.text();
      if (html.length > 2000000) { result.stages.source = '读取失败：页面超过200万字符核对上限'; return { ...result, reason: result.stages.source }; }
      result.stages.source = '读取成功';
      page = extractPage(html, document);
    } catch (error) {
      if (result.stages.source === '读取成功') {
        result.stages.check = '解析失败：已读取 HTML，但未能提取核对内容';
        return { ...result, reason: result.stages.check };
      }
      result.stages.source = error.name === 'TimeoutError' ? '来源读取超时（15秒）'
        : error.name === 'AbortError' ? '来源读取已中止'
          : '来源读取或解析失败：浏览器未提供可区分的原因，可能涉及网络、CORS或重定向；不能确定具体原因';
      return { ...result, url: answer.url, reason: result.stages.source };
    }
    const checks = verify(answer, page, range);
    result.stages.check = `标题：${checks.title}；发布日期：${checks.date}；正文事实：${checks.fact}`;
    result.publishedDate = page.dates.length === 1 ? page.dates[0] : '未取得';
    const reason = Object.values(checks).filter(value => value !== '通过').join('；');
    if (reason) return { ...result, url: answer.url, reason };
    return { ...result, ...answer, title: redact(answer.title, config.apiKey), summary: redact(answer.summary, config.apiKey), state: 'verified', reason: '本次公开信息查询及来源核对通过：官方文章标题、发布日期和正文事实摘录一致。仅核对这一个来源，不证明模型内部使用了搜索工具。' };
  }

  function mount(document, getConfig, adapter, request = root.fetch.bind(root)) {
    const button = document.getElementById('testNetworkBtn');
    const status = document.getElementById('networkTestStatus');
    const details = document.getElementById('networkTestDetails');
    let busy = false;
    let snapshot = null;
    let invalidated = false;
    let controller;
    const sameConfig = () => {
      const current = getConfig();
      return snapshot && ['apiUrl', 'apiKey', 'model'].every(key => current[key] === snapshot[key]);
    };
    const changed = () => {
      if (!snapshot || sameConfig()) return;
      invalidated = true;
      controller?.abort();
      status.className = 'field-help';
      status.textContent = '配置已变化，请重新测试';
      details.replaceChildren();
    };
    const configArea = document.getElementById('directApiConfig');
    for (const event of ['input', 'change', 'click']) configArea.addEventListener(event, changed);
    // 获取模型列表/载入配置会重建选项，不一定触发 input/change。
    if (document.defaultView?.MutationObserver) {
      new document.defaultView.MutationObserver(changed).observe(configArea, { childList: true, subtree: true });
    }
    button.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      button.disabled = true;
      snapshot = { ...getConfig() };
      invalidated = false;
      controller = new AbortController();
      details.replaceChildren();
      status.className = 'field-help';
      status.textContent = '正在查询…';
      try {
        const result = await run(snapshot, { adapter, fetch: request, document, signal: controller.signal,
          progress(text) { if (!invalidated && sameConfig()) status.textContent = text; } });
        changed();
        if (invalidated) return;
        status.className = 'field-help' + (result.state === 'verified' ? ' state-success' : result.state === 'failed' ? ' state-error' : '');
        status.textContent = ({ verified: '已验证联网查询', unverified: '本次查询未通过', failed: '请求失败' })[result.state];
        const lines = [`模型返回：${result.stages.model}`, `来源读取：${result.stages.source}`, `内容核对：${result.stages.check}`,
          result.reason, `测试时间：${result.time}（UTC）`, `查询内容：${result.query}`, `来源发布日期：${result.publishedDate}`];
        if (result.summary) lines.push(`事实摘要（原文摘录）：${result.summary}`);
        for (const text of lines) { const p = document.createElement('p'); p.textContent = text; details.appendChild(p); }
        if (result.url) {
          const link = document.createElement('a'); link.href = result.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
          link.textContent = result.title || '查看待核对来源（尚未验证）'; details.appendChild(link);
        }
        const returned = document.createElement('details');
        const summary = document.createElement('summary'); summary.textContent = '查看本次返回（已脱敏）';
        const body = document.createElement('pre'); body.textContent = result.modelReturn || '未取得模型正文；不显示请求头、凭据或推理内容。';
        returned.appendChild(summary); returned.appendChild(body); details.appendChild(returned);
      } finally {
        busy = false;
        button.disabled = false;
        controller = null;
      }
    });
  }
  root.NetworkQueryTest = { question, sourceUrl, parseAnswer, redact, extractPage, verify, run, mount };
  if (typeof module !== 'undefined') module.exports = root.NetworkQueryTest;
  else mount(root.document, () => ({
    apiKey: root.document.getElementById('aiApiKey').value.trim(),
    apiUrl: root.document.getElementById('aiApiUrl').value.trim(), model: root.selectedAIModel(),
  }), root.AIResponseAdapter);
}(globalThis));
