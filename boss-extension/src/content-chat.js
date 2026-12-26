// ===== 聊天页 content script：发图片简历 + 发招呼语 + 发附件简历 =====
(function () {
  if (window.__bossExtChat) return;
  window.__bossExtChat = true;

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const INPUT_SELS = ['div#chat-input', '#chat-input', 'div.chat-input', '.chat-input[contenteditable]', '[contenteditable="true"]', 'textarea.input-area', 'textarea[placeholder]', 'textarea'];
  const SEND_SELS = ['button.btn-send', '.btn-send', 'button[class*="send"]'];
  const IMG_SELS = ['.btn-sendimg input[type=file]', '.toolbar input[type=file]', 'input[type=file]'];
  const POSITION_SELS = ['.job-name', '[class*="job-name"]', '.job-title', '[class*="job-title"]', '[class*="position-name"]'];
  const RECEIVED_MESSAGE_SEL = '.item-friend, .message-friend';
  const AUTO_REPLY_CONTROL_ID = 'boss-ext-auto-reply-control';
  const automatedTexts = [];
  const activeConversationNodeIds = new WeakMap();
  let activeConversationNodeSequence = 0;
  let observedConversationId = '';
  let conversationChangedAt = Date.now();

  function findVisible(selList) {
    for (const sel of selList) {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        if (el && (el.offsetParent !== null || getComputedStyle(el).display !== 'none')) return el;
      }
    }
    return null;
  }

  async function waitVisible(selList, timeout) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const el = findVisible(selList);
      if (el) return el;
      await sleep(250);
    }
    return null;
  }

  function dataURLtoFile(dataUrl, name) {
    if (!dataUrl || !dataUrl.includes(',')) return null;
    const parts = dataUrl.split(',');
    const mime = parts[0].match(/:(.*?);/)[1];
    const bin = atob(parts[1]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], name || 'resume.png', { type: mime });
  }

  async function sendImage(image) {
    if (!image) return true;
    const input = findVisible(IMG_SELS) || document.querySelector('input[type=file]');
    if (!input) return false;
    const file = dataURLtoFile(image, 'resume.png');
    if (!file) return false;
    const dt = new DataTransfer();
    dt.items.add(file);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'files').set;
    setter.call(input, dt.files);
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(2500);
    return true;
  }

  function inputText(el) {
    return (el.isContentEditable || el.getAttribute('contenteditable') === 'true') ? (el.textContent || '') : (el.value || '');
  }

  function currentPositionName(meta = currentConversationMeta()) {
    if (meta.selectedContact) return meta.positionName || '';
    const position = findVisible(POSITION_SELS);
    return (position && position.textContent ? position.textContent : '').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  function readStableNodeId(node, names) {
    if (!node) return '';
    for (const name of names) {
      const value = node.getAttribute(name) || (node.dataset && node.dataset[name.replace(/^data-/, '').replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())]);
      if (value) return String(value).trim();
    }
    return '';
  }

  function readRecruiterIdentity(node) {
    for (const [attribute, source] of [['data-boss-id', 'bossId'], ['data-uid', 'uid'], ['data-id', 'unknown']]) {
      const recruiterId = readStableNodeId(node, [attribute]);
      if (recruiterId) return { recruiterId, recruiterIdSource: source };
    }
    return { recruiterId: '', recruiterIdSource: '' };
  }

  function currentConversationMeta() {
    const pageUrl = new URL(location.href);
    const params = pageUrl.searchParams;
    const selectedContact = document.querySelector('.user-list-content .friend-content.selected');
    const activeUser = selectedContact || document.querySelector('.user-list-content li.active, .user-item.active, [class*="user-list"] li.active');
    let pageIdentity = {};
    if (selectedContact) {
      // Read synchronously each time, including before sending; never cache a reused list node.
      selectedContact.removeAttribute('data-boss-ext-chat-identity');
      try {
        selectedContact.dispatchEvent(new Event('boss-ext-read-chat-identity', { bubbles: true }));
        pageIdentity = JSON.parse(selectedContact.getAttribute('data-boss-ext-chat-identity') || '{}');
      } catch (_) { /* Missing page data remains an unidentified conversation. */ }
      finally { selectedContact.removeAttribute('data-boss-ext-chat-identity'); }
    }
    const activeLink = activeUser && activeUser.querySelector ? activeUser.querySelector('a[href]') : null;
    let activeParams = new URLSearchParams();
    try { if (activeLink && activeLink.href) activeParams = new URL(activeLink.href, location.href).searchParams; } catch (_) {}
    const pickParam = names => {
      for (const name of names) {
        const value = activeParams.get(name) || params.get(name);
        if (value) return value;
      }
      return '';
    };
    const conversationId = selectedContact ? '' : (readStableNodeId(activeUser, ['data-conversation-id', 'data-chat-id', 'data-lid'])
      || pickParam(['lid', 'conversationId', 'chatId', 'encryptUid']));
    const securityId = readStableNodeId(activeUser, ['data-security-id']) || pickParam(['securityId']);
    // 所选联系人桥接值来自 source.uid；不将其与搜索卡片的 encryptBossId 混作同一标识。
    let recruiter = selectedContact
      ? { recruiterId: pageIdentity.recruiterId || '', recruiterIdSource: 'uid' }
      : readRecruiterIdentity(activeUser);
    if (!selectedContact && !recruiter.recruiterId) {
      for (const field of ['bossId', 'uid', 'encryptBossId']) {
        const value = pickParam([field]);
        if (value) { recruiter = { recruiterId: value, recruiterIdSource: field }; break; }
      }
    }
    const { recruiterId, recruiterIdSource } = recruiter;
    const jobId = selectedContact ? pageIdentity.jobId || '' : (readStableNodeId(activeUser, ['data-job-id', 'data-jid'])
      || pickParam(['jobId', 'jobid', 'jid', 'encryptJobId']));
    const fingerprint = AutoReplyPolicy.buildConversationFingerprint({ conversationId, recruiterId, jobId, pathname: location.pathname });
    if (!fingerprint.stable && activeUser) {
      if (!activeConversationNodeIds.has(activeUser)) activeConversationNodeIds.set(activeUser, ++activeConversationNodeSequence);
      fingerprint.id += `|node-${activeConversationNodeIds.get(activeUser)}`;
    }
    if (observedConversationId !== fingerprint.id) {
      observedConversationId = fingerprint.id;
      conversationChangedAt = Date.now();
    }
    return { ...fingerprint, conversationId, recruiterId, recruiterIdSource, securityId, jobId,
      selectedContact: Boolean(selectedContact),
      companyId: pageIdentity.companyId || '', city: pageIdentity.city || '',
      companyName: typeof pageIdentity.companyName === 'string' ? pageIdentity.companyName : '',
      positionName: typeof pageIdentity.positionName === 'string' ? pageIdentity.positionName : '',
      hrName: typeof pageIdentity.hrName === 'string' ? pageIdentity.hrName : '',
    };
  }

  function currentConversationId() {
    return currentConversationMeta().id;
  }

  function currentJobContext(meta = currentConversationMeta()) {
    const company = meta.selectedContact ? null : activeConversationNode()?.querySelector(SELECTORS.chat.userCompany);
    const detail = findVisible(['.job-detail', '[class*="job-detail"]', '[class*="job-desc"]', '[class*="job-content"]']);
    return {
      companyName: (meta.selectedContact ? meta.companyName : company?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      contextIdentity: meta.selectedContact && meta.stable && meta.companyName && meta.positionName ? meta.id : '',
      jobDescription: (detail && detail.textContent ? detail.textContent : '').replace(/\s+/g, ' ').trim().slice(0, 1200),
    };
  }

  function normalizeIdentityText(value) {
    return String(value || '').replace(/[\s·•|｜—_()（）\-]+/g, '').toLowerCase();
  }

  function normalizeExpectedTarget(value) {
    const source = value && typeof value === 'object' ? value : {};
    return {
      jobId: String(source.jobId || source.id || '').trim(),
      // DeliveryCheckpoint.expectedTarget 的既有 recruiterId 契约写自 job.encryptBossId。
      recruiterId: String(source.recruiterId || source.encryptBossId || '').trim(),
      hrName: String(source.hrName || '').trim().slice(0, 80),
      companyName: String(source.companyName || source.company || '').trim().slice(0, 120),
      jobName: String(source.jobName || source.name || '').trim().slice(0, 120),
    };
  }

  function activeConversationNode() {
    return document.querySelector('.user-list-content .friend-content.selected') || document.querySelector('.user-list-content li.active, .user-list-content li.selected, .user-item.active, .user-item.selected, [class*="user-list"] li.active, [class*="user-list"] li.selected');
  }

  function conversationIdentitySnapshot() {
    const meta = currentConversationMeta();
    const active = activeConversationNode();
    const hr = active?.querySelector(SELECTORS.chat.userName);
    const encryptedRecruiterId = !meta.selectedContact && readStableNodeId(active, ['data-encrypt-boss-id']);
    return {
      conversationId: meta.conversationId || '',
      recruiterId: encryptedRecruiterId || meta.recruiterId || '',
      recruiterIdSource: encryptedRecruiterId ? 'encryptBossId' : meta.recruiterIdSource || '',
      securityId: meta.securityId || '',
      jobId: meta.jobId || '',
      activeText: (active?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240),
      hrName: (meta.selectedContact ? meta.hrName : hr?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      companyName: currentJobContext(meta).companyName,
      jobName: currentPositionName(meta),
      url: location.href,
    };
  }

  function evaluateTargetMatch(expectedValue, actualValue) {
    const expected = normalizeExpectedTarget(expectedValue);
    const actual = actualValue || conversationIdentitySnapshot();
    if (expected.jobId && actual.jobId && expected.jobId !== actual.jobId) {
      return { verified: false, conflict: true, method: 'job-id-conflict', expected, actual };
    }
    const comparableRecruiter = expected.recruiterId && actual.recruiterId && actual.recruiterIdSource === 'encryptBossId';
    if (comparableRecruiter && expected.recruiterId !== actual.recruiterId) {
      return { verified: false, conflict: true, method: 'recruiter-id-conflict', expected, actual };
    }
    if (expected.jobId && actual.jobId === expected.jobId) {
      return { verified: true, conflict: false, method: 'job-id', expected, actual };
    }
    if (comparableRecruiter && actual.recruiterId === expected.recruiterId) {
      return { verified: true, conflict: false, method: 'recruiter-id', expected, actual };
    }
    const haystack = normalizeIdentityText([actual.activeText, actual.hrName, actual.companyName, actual.jobName].join(' '));
    const textChecks = [expected.hrName, expected.companyName, expected.jobName]
      .filter(value => normalizeIdentityText(value).length >= 2)
      .map(value => haystack.includes(normalizeIdentityText(value)));
    const matched = textChecks.filter(Boolean).length;
    return {
      verified: matched >= 2,
      conflict: false,
      method: matched >= 2 ? 'identity-text-pair' : 'identity-insufficient',
      expected,
      actual,
      matchedTextFields: matched,
    };
  }

  function conversationItemScore(item, expectedValue) {
    const expected = normalizeExpectedTarget(expectedValue);
    const itemJobId = readStableNodeId(item, ['data-job-id', 'data-jid']);
    const encryptedRecruiterId = readStableNodeId(item, ['data-encrypt-boss-id']);
    const comparableRecruiter = expected.recruiterId && encryptedRecruiterId;
    if (expected.jobId && itemJobId && expected.jobId !== itemJobId) return -1;
    if (comparableRecruiter && expected.recruiterId !== encryptedRecruiterId) return -1;
    let score = 0;
    if (expected.jobId && itemJobId === expected.jobId) score += 100;
    if (comparableRecruiter && encryptedRecruiterId === expected.recruiterId) score += 80;
    const text = normalizeIdentityText(item.textContent || '');
    for (const value of [expected.hrName, expected.companyName, expected.jobName]) {
      const token = normalizeIdentityText(value);
      if (token.length >= 2 && text.includes(token)) score += 10;
    }
    return score;
  }

  let deliveryTargetCancelVersion = 0;
  async function selectAndVerifyTarget(expectedValue) {
    const version = deliveryTargetCancelVersion;
    const cancelled = () => version !== deliveryTargetCancelVersion;
    const expected = normalizeExpectedTarget(expectedValue);
    let current;
    // 聊天页可能仍选中上一次会话；冲突只表示当前项不能发送，仍应在列表中寻找刚建立的目标会话。

    const deadline = Date.now() + 10000;
    const tried = new WeakMap();
    while (Date.now() < deadline && !cancelled()) {
      current = evaluateTargetMatch(expected);
      if (current.verified) return { success: true, evidence: current };
      const ranked = [...document.querySelectorAll(SELECTORS.chat.userList)]
        .map(item => ({ item, score: conversationItemScore(item, expected) }))
        .filter(candidate => candidate.score >= 20)
        .sort((a, b) => b.score - a.score);
      for (const candidate of ranked.slice(0, 3)) {
        if (cancelled() || Date.now() >= deadline) break;
        const identity = [candidate.score, candidate.item.textContent, candidate.item.getAttribute?.('data-job-id'),
          candidate.item.getAttribute?.('data-encrypt-boss-id')].join('|');
        if (tried.get(candidate.item) === identity) continue;
        tried.set(candidate.item, identity);
        candidate.item.click();
        const until = Math.min(deadline, Date.now() + 800);
        while (!cancelled() && Date.now() < until) {
          await sleep(Math.min(100, until - Date.now()));
          if (cancelled()) break;
          current = evaluateTargetMatch(expected);
          if (current.verified) return { success: true, evidence: current };
        }
      }
      if (!cancelled() && Date.now() < deadline) await sleep(Math.min(300, deadline - Date.now()));
    }
    current = evaluateTargetMatch(expected);
    if (!cancelled() && current.verified) return { success: true, evidence: current };
    return {
      success: false,
      cancelled: cancelled(),
      reasonCode: cancelled() ? 'cancelled' : current.conflict ? 'target_conflict' : 'target_missing',
      error: cancelled() ? '目标会话核对已停止' : '未能确认刚建立联系的目标会话，已停止发送',
      evidence: current,
    };
  }

  function normalizedMessageText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function findSentTextEvidence(text, beforeNodes) {
    const expected = normalizedMessageText(text);
    if (!expected) return null;
    return [...document.querySelectorAll(SELECTORS.chat.messageSent)].find(node => {
      if (beforeNodes && beforeNodes.has(node)) return false;
      const actual = normalizedMessageText(node.textContent || '');
      return actual === expected || actual.includes(expected);
    }) || null;
  }

  function rememberAutomatedText(text) {
    const normalized = String(text || '').replace(/\s+/g, ' ').trim();
    if (!normalized) return;
    automatedTexts.push({ text: normalized, expiresAt: Date.now() + 15000 });
  }

  function consumeAutomatedText(text) {
    const now = Date.now();
    const normalized = String(text || '').replace(/\s+/g, ' ').trim();
    for (let i = automatedTexts.length - 1; i >= 0; i--) {
      if (automatedTexts[i].expiresAt <= now) automatedTexts.splice(i, 1);
    }
    const index = automatedTexts.findIndex(item => normalized === item.text || normalized.includes(item.text));
    if (index < 0) return false;
    automatedTexts.splice(index, 1);
    return true;
  }

  function pressEnter(el) {
    const opt = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent('keydown', opt));
    el.dispatchEvent(new KeyboardEvent('keypress', opt));
    el.dispatchEvent(new KeyboardEvent('keyup', opt));
  }

  async function sendText(text, options) {
    if (options?.expectedTarget) {
      const target = await selectAndVerifyTarget(options.expectedTarget);
      if (!target.success) return { ok: false, err: target.error, attempted: false, target: target.evidence };
    }
    const input = await waitVisible(INPUT_SELS, 10000);
    if (!input) return { ok: false, err: '未找到输入框', attempted: false };
    const guarded = options && typeof options.guard === 'function';
    if (guarded && !(await options.guard())) return { ok: false, err: '发送前状态已变化，未自动发送', guarded: true };
    if (options && options.automated && inputText(input).trim()) return { ok: false, err: '输入框已有内容，未覆盖用户草稿', guarded: true };
    input.focus();
    await sleep(300);
    if (guarded && !(await options.guard())) return { ok: false, err: '发送前状态已变化，未自动发送', guarded: true };
    if (options && options.automated && inputText(input).trim()) return { ok: false, err: '检测到用户正在输入，未自动发送', guarded: true };
    const editable = input.isContentEditable || input.getAttribute('contenteditable') === 'true';
    if (editable) {
      input.textContent = text;
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    } else {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await sleep(700);
    const insertedText = inputText(input).trim();
    if (!insertedText) return { ok: false, err: '文字未填入输入框' };
    if (insertedText !== String(text || '').trim()) {
      return { ok: false, err: `文字未完整填入输入框（原文${String(text || '').trim().length}字，实际${insertedText.length}字）` };
    }
    if (guarded && !(await options.guard())) return { ok: false, err: '发送前状态已变化，回复已保留为草稿', guarded: true };

    const beforeNodes = new Set(document.querySelectorAll(SELECTORS.chat.messageSent));
    if (options && options.automated) rememberAutomatedText(text);
    const btn = findVisible(SEND_SELS);
    if (btn && !btn.classList.contains('disabled') && !btn.disabled) btn.click();
    else pressEnter(input);

    for (let i = 0; i < 28; i++) {
      await sleep(300);
      const sentNode = findSentTextEvidence(text, beforeNodes);
      if (sentNode) {
        return {
          ok: true,
          attempted: true,
          evidence: { verified: true, method: 'new-sent-message-text', textLength: normalizedMessageText(text).length },
        };
      }
    }
    return {
      ok: false,
      err: inputText(input).trim() ? '发送后输入框仍有文字，未确认送达' : '输入框已清空，但未验证到本人发送的对应文字',
      attempted: true,
      evidence: { verified: false, method: 'sent-message-text-missing' },
    };
  }

  async function placeDraft(text, expectedConversation = currentConversationId(), guard = null) {
    const input = await waitVisible(INPUT_SELS, 10000);
    if (!input) return { ok: false, err: '未找到输入框' };
    if (guard && !(await guard())) return { ok: false, err: '素材或消息已变化，未写入草稿' };
    if (currentConversationId() !== expectedConversation) return { ok: false, err: '会话已切换，未写入草稿' };
    if (inputText(input).trim()) return { ok: false, err: '输入框已有内容，未覆盖用户草稿' };
    input.focus();
    const editable = input.isContentEditable || input.getAttribute('contenteditable') === 'true';
    if (editable) {
      input.textContent = text;
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    } else {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return { ok: Boolean(inputText(input).trim()) };
  }

  async function sendResume() {
    const btn = [...document.querySelectorAll(SELECTORS.chat.toolbarBtns)].find(el => el.textContent.trim() === '发简历');
    if (!btn) return { ok: false, err: '未找到发简历按钮', attempted: false };
    if (btn.classList.contains('unable')) return { ok: false, err: '对方未回复，无法发送简历', attempted: false };
    const beforeNodes = new Set(document.querySelectorAll(SELECTORS.chat.messageSent));
    btn.click();
    await sleep(1500);
    const confirmBtn = document.querySelector('.btn-sure-v2');
    if (confirmBtn) { confirmBtn.click(); await sleep(1000); }
    for (let index = 0; index < 24; index += 1) {
      await sleep(250);
      const sentNode = [...document.querySelectorAll(SELECTORS.chat.messageSent)]
        .find(node => !beforeNodes.has(node) && (/简历|附件/.test(node.textContent || '') || node.querySelector('img, [class*="resume"], [class*="file"]')));
      if (sentNode) return { ok: true, attempted: true, evidence: { verified: true, method: 'new-resume-message-card' } };
    }
    return { ok: false, err: '已点击发送简历，但未验证到本人消息中的简历卡片', attempted: true, evidence: { verified: false, method: 'resume-card-missing' } };
  }

  async function sendMultipleImages(imageResumes, expectedTarget) {
    const version = deliveryTargetCancelVersion;
    let verifiedCount = 0, attempted = false, unconfirmed = false;
    const requestedCount = imageResumes.length;
    const finish = (method, err = '') => ({
      ok: !err, attempted, verifiedCount, requestedCount,
      err: err && unconfirmed ? err + '（已确认 ' + verifiedCount + '/' + requestedCount + ' 张，含未确认上传）' : err,
      evidence: { verified: !err, method, verifiedCount, requestedCount },
    });
    const target = () => evaluateTargetMatch(expectedTarget);
    const sent = () => [...document.querySelectorAll(SELECTORS.chat.messageSent)];
    const source = img => (img.currentSrc || img.src || '').split(/[?#]/)[0];
    for (const resume of imageResumes) {
      let triggered = false;
      try {
        const file = dataURLtoFile(resume?.data, resume?.path || 'resume.png');
        if (!file || !/^image\//i.test(file.type)) return finish('image-invalid', '图片资料无法读取，未触发上传');
        const deadline = Date.now() + 5000;
        let input;
        do {
          if (version !== deliveryTargetCancelVersion) return finish('image-cancelled', '图片发送已取消');
          const match = target();
          if (match.conflict) return finish('image-target', '当前会话不匹配，未触发上传');
          if (!match.verified) { await sleep(100); continue; }
          const inputs = [...document.querySelectorAll('input[type=file]')].filter(el => !el.disabled && !/pdf/i.test(el.accept));
          input = inputs.find(el => el.closest('.btn-sendimg')) || inputs.find(el => /image\/|\.(png|jpe?g|webp)/i.test(el.accept));
          if (input) break;
          await sleep(100);
        } while (Date.now() < deadline);
        if (!input && !target().verified) return finish('image-target', '当前会话无法确认，未触发上传');
        if (!input) return finish('image-entry', '图片入口不可用，未触发上传');
        const before = sent();
        const historyIds = new Set(before.map(incomingMessageId).filter(Boolean));
        const history = new Set(before.flatMap(node => [...node.querySelectorAll('img')].map(source)));
        const dt = new DataTransfer();
        dt.items.add(file);
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'files').set.call(input, dt.files);
        triggered = attempted = true;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        for (let index = 0; index < 24; index++) {
          await sleep(250);
          const match = target();
          if (version !== deliveryTargetCancelVersion || match.conflict) break;
          if (!match.verified) continue;
          const after = sent();
          if (after.length <= before.length) continue;
          const fresh = after.slice(before.length).some(node => !before.includes(node) && !historyIds.has(incomingMessageId(node)) &&
            [...node.querySelectorAll('img')].some(img => source(img) && !history.has(source(img)) && !img.closest('.avatar,.head-icon')));
          if (fresh) { verifiedCount++; triggered = false; break; }
        }
      } catch {
        if (!triggered) return finish('image-invalid', '图片准备失败，未触发上传');
      }
      if (triggered) unconfirmed = true;
    }
    if (unconfirmed) return finish('image-unconfirmed', '已触发图片上传，未确认本次回执');
    return finish('new-sent-image-message');
  }

  function findPdfInput() {
    const explicit = findVisible([SELECTORS.chat.attachmentUpload]);
    if (explicit) return explicit;
    return [...document.querySelectorAll('input[type=file]')].find(input => {
      const accept = String(input.accept || input.getAttribute('accept') || '').toLowerCase();
      if (accept.includes('image/') && !accept.includes('pdf')) return false;
      const context = (input.closest('.toolbar, [class*="tool"], [class*="upload"]')?.textContent || '').replace(/\s+/g, ' ');
      return accept.includes('pdf') || /文件|附件/.test(context);
    }) || null;
  }

  function findFilenameEvidence(filename, selector) {
    const normalized = String(filename || '').trim();
    if (!normalized) return null;
    return [...document.querySelectorAll(selector)].find(node => (node.textContent || '').includes(normalized)) || null;
  }

  async function sendPdfAttachment(msg) {
    const meta = ResumeAttachment.normalizeMetadata(msg?.metadata);
    const file = dataURLtoFile(msg?.dataUrl, meta.filename);
    if (!file) return { success: false, error: 'PDF 数据无法构造为浏览器文件', evidence: { verified: false } };
    const validation = ResumeAttachment.validateDownloadedPdf(meta, {
      bytes: new Uint8Array(await file.arrayBuffer()),
      mimeType: file.type,
      byteSize: file.size,
      sha256: msg?.sha256 || '',
    });
    if (!validation.ok) return { success: false, error: validation.errors.join('；'), evidence: { verified: false } };
    if (currentConversationId() !== meta.conversationId) {
      return { success: false, error: '当前聊天会话与发送授权不一致', evidence: { verified: false } };
    }
    const input = findPdfInput();
    if (!input) return { success: false, error: '未找到可验证的 PDF 附件入口', evidence: { verified: false } };
    const beforeSent = document.querySelectorAll(SELECTORS.chat.messageSent).length;
    const dt = new DataTransfer();
    dt.items.add(file);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'files').set;
    setter.call(input, dt.files);
    input.dispatchEvent(new Event('change', { bubbles: true }));

    let preview = null;
    for (let index = 0; index < 30; index += 1) {
      await sleep(250);
      preview = findFilenameEvidence(meta.filename, SELECTORS.chat.attachmentPreview);
      const sentCard = findFilenameEvidence(meta.filename, SELECTORS.chat.messageSent);
      if (sentCard) return { success: true, evidence: { verified: true, method: 'attachment-card-visible', filename: meta.filename } };
      if (preview) break;
    }
    if (!preview) return { success: false, error: 'PDF 已选择但附件预览未出现', evidence: { verified: false, method: 'preview-missing' } };
    const sendButton = [...preview.querySelectorAll('button')].find(button => /发送|确定/.test(button.textContent || ''))
      || [...document.querySelectorAll('button')].find(button => /发送|确定/.test(button.textContent || '') && !button.disabled);
    if (!sendButton) return { success: false, error: '附件预览出现但未找到发送确认按钮', evidence: { verified: false, method: 'send-control-missing' } };
    sendButton.click();
    for (let index = 0; index < 40; index += 1) {
      await sleep(250);
      const sentCard = findFilenameEvidence(meta.filename, SELECTORS.chat.messageSent);
      const afterSent = document.querySelectorAll(SELECTORS.chat.messageSent).length;
      if (sentCard && afterSent >= beforeSent) {
        return { success: true, evidence: { verified: true, method: 'attachment-card-visible', filename: meta.filename } };
      }
    }
    return { success: false, error: '已点击发送，但未验证到本人消息中的附件卡', evidence: { verified: false, method: 'attachment-card-missing' } };
  }

  async function sendAll(msg) {
    const evidence = {
      greeting: { requested: Boolean(msg.greeting), verified: false, method: 'message-not-checked' },
      resume: { requested: Boolean(msg.useAutoSendResume), verified: false, method: 'not-requested' },
      images: { requested: Boolean(msg.useAutoSendImageResume && msg.imageResumes && msg.imageResumes.length), verifiedCount: 0 },
    };
    const targetResult = await selectAndVerifyTarget(msg.expectedTarget);
    if (!targetResult.success) {
      return { success: false, error: targetResult.error, attempted: false, evidence: { ...evidence, target: targetResult.evidence } };
    }
    evidence.target = targetResult.evidence;

    // 先发送并验证招呼语，再处理附件；后续步骤失败时不会丢失文字发送证据。
    if (msg.greeting) {
      const tr = await sendText(msg.greeting, { automated: true, expectedTarget: msg.expectedTarget });
      evidence.greeting = tr.evidence || { requested: true, verified: false, method: 'message-not-confirmed' };
      if (!tr.ok) {
        return {
          success: false,
          attempted: tr.attempted === true,
          error: tr.err,
          pageText: (document.body ? document.body.innerText : '').slice(0, 200),
          pageTitle: document.title.slice(0, 80),
          evidence,
        };
      }
    }

    if (msg.useAutoSendResume) {
      const resumeResult = await sendResume();
      evidence.resume = {
        requested: true,
        verified: Boolean(resumeResult && resumeResult.ok),
        method: resumeResult?.evidence?.method || 'resume-not-confirmed',
        error: resumeResult && resumeResult.err ? resumeResult.err : '',
      };
      if (!resumeResult.ok) return { success: false, attempted: resumeResult.attempted === true, error: resumeResult.err, evidence };
    }

    if (msg.useAutoSendImageResume && msg.imageResumes && msg.imageResumes.length) {
      const imageResult = await sendMultipleImages(msg.imageResumes, msg.expectedTarget);
      evidence.images = { requested: true, verifiedCount: imageResult.verifiedCount, requestedCount: imageResult.requestedCount, verified: imageResult.ok };
      if (!imageResult.ok) return { success: false, attempted: imageResult.attempted === true, error: imageResult.err, evidence };
    }

    return { success: true, evidence };
  }

  // Only this page's observed send receipt can recover an interrupted attempt.
  // A reload loses this proof; matching old text or a growing message count is not proof.
  const greetingAttempts = new Map();

  async function prepareGreetingEvidence(msg) {
    const target = await selectAndVerifyTarget(msg.expectedTarget);
    if (!target.success) return { success: false, reasonCode: target.reasonCode, error: target.error };
    const token = crypto.randomUUID();
    greetingAttempts.set(token, { target: JSON.stringify(msg.expectedTarget), result: null });
    return { success: true, baseline: { token } };
  }

  async function verifyGreetingPresent(msg) {
    const target = await selectAndVerifyTarget(msg.expectedTarget);
    if (!target.success) return { success: false, error: target.error, evidence: { verified: false } };
    const attempt = greetingAttempts.get(msg.baseline?.token);
    if (attempt?.target === JSON.stringify(msg.expectedTarget) && attempt.result?.success && attempt.greeting === msg.greeting) {
      return attempt.result;
    }
    return { success: false, error: '无法核实本次发送回执，旧同文消息不作为成功证据', evidence: { verified: false } };
  }

  async function sendGreetingStep(msg) {
    const attempt = greetingAttempts.get(msg.baseline?.token);
    if (!attempt || attempt.target !== JSON.stringify(msg.expectedTarget)) {
      return { success: false, attempted: false, error: '本次发送凭据已失效，未发送', evidence: { verified: false } };
    }
    if (attempt.promise) return attempt.promise;
    attempt.greeting = msg.greeting;
    attempt.promise = (async () => {
      const result = await sendText(msg.greeting, { automated: true, expectedTarget: msg.expectedTarget });
      attempt.result = {
        success: result.ok, attempted: result.attempted === true, error: result.err || '',
        ...(!result.ok ? { pageText: (document.body ? document.body.innerText : '').slice(0, 200), pageTitle: document.title.slice(0, 80) } : {}),
        evidence: { ...(result.evidence || { verified: false }), baseline: msg.baseline },
      };
      return attempt.result;
    })();
    return attempt.promise;
  }

  async function sendResumeStep(msg) {
    const target = await selectAndVerifyTarget(msg.expectedTarget);
    if (!target.success) return { success: false, attempted: false, error: target.error, evidence: { verified: false, target: target.evidence } };
    const result = await sendResume();
    return { success: result.ok, attempted: result.attempted === true, error: result.err || '', evidence: { ...(result.evidence || { verified: false }), target: target.evidence } };
  }

  async function sendImagesStep(msg) {
    const target = await selectAndVerifyTarget(msg.expectedTarget);
    if (!target.success) return { success: false, attempted: false, reasonCode: target.reasonCode, error: target.error, evidence: { verified: false, method: 'image-target', target: target.evidence } };
    const result = await sendMultipleImages(msg.imageResumes || [], msg.expectedTarget);
    return { success: result.ok, attempted: result.attempted === true, error: result.err || '', evidence: { ...(result.evidence || { verified: false }), target: target.evidence } };
  }

  function feedbackContext() {
    const url = new URL(location.href);
    const sourceJobId = url.searchParams.get('jobId') || url.searchParams.get('jobid') || url.searchParams.get('jid') || '';
    const company = document.querySelector(SELECTORS.chat.userCompany);
    const hr = document.querySelector(SELECTORS.chat.userName);
    return {
      sourceJobId,
      jobName: currentPositionName(),
      companyName: FeedbackEvents.normalizeSummary(company && company.textContent),
      hrName: FeedbackEvents.normalizeSummary(hr && hr.textContent),
    };
  }

  function createFeedbackEvent(text) {
    const summary = FeedbackEvents.normalizeSummary(text);
    if (!FeedbackEvents.isFeedbackCandidate(summary)) return null;
    return {
      conversationId: currentConversationId(),
      ...feedbackContext(),
      summary,
      eventType: FeedbackEvents.classify(summary),
      occurredAt: new Date().toISOString(),
      source: 'chat_page'
    };
  }

  function reportFeedback(text) {
    const event = createFeedbackEvent(text);
    if (event) chrome.runtime.sendMessage({ type: 'CHAT_FEEDBACK_EVENT', event }).catch(() => {});
  }

  function setupFeedbackObserver() {
    const chatList = document.querySelector('.chat-message .im-list') || document.querySelector('[class*="chat-list"]') || document.querySelector('[class*="message-list"]');
    if (!chatList) return;
    new MutationObserver(mutations => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE && node.classList.contains('item-friend')) reportFeedback(node.textContent || '');
        }
      }
    }).observe(chatList, { childList: true, subtree: true });
  }

  // ── AI 自动回复（MutationObserver 监听新消息）──
  let autoReplyObserver = null;
  let manualTakeoverObserver = null;
  let autoReplyContainerObserver = null;
  let activeChatList = null;
  let autoReplyQueue = Promise.resolve();
  let conversationSwitchListenerInstalled = false;
  let currentAutoReplyMode = AutoReplyPolicy.MODES.OFF;
  let setupAutoReplyTimer = null;
  const pendingIncomingBatches = new Map();
  const recentIncomingKeys = new Map();
  const latestMessageKeyByConversation = new Map();
  const generatingConversations = new Set();
  const processedIncomingNodes = new WeakSet();
  const processedOutgoingNodes = new WeakSet();

  async function readAutoReplyControl(action, conversationId = currentConversationId()) {
    return chrome.runtime.sendMessage({
      type: 'AI_REPLY_CONTROL',
      action: action || 'status',
      conversationId,
    });
  }

  async function refreshAutoReplyControl() {
    const conversationId = currentConversationId();
    if (chatAssistantPanel) {
      document.getElementById(AUTO_REPLY_CONTROL_ID)?.remove();
      await chatAssistantPanel.update();
      return;
    }
    let button = document.getElementById(AUTO_REPLY_CONTROL_ID);
    if (!button) {
      button = document.createElement('button');
      button.id = AUTO_REPLY_CONTROL_ID;
      button.type = 'button';
      button.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;padding:7px 12px;border:1px solid #b7c6e8;border-radius:16px;background:#fff;color:#2458a6;font-size:12px;box-shadow:0 2px 8px rgba(0,0,0,.12);cursor:pointer;';
      button.addEventListener('click', async () => {
        button.disabled = true;
        const nextAction = button.dataset.paused === 'true' ? 'resume' : 'pause';
        await readAutoReplyControl(nextAction).catch(() => null);
        await refreshAutoReplyControl();
        button.disabled = false;
      });
      document.body.appendChild(button);
    }
    const status = await readAutoReplyControl('status', conversationId).catch(() => null);
    if (currentConversationId() !== conversationId) return;
    const paused = Boolean(status && status.ok && status.paused);
    button.dataset.paused = String(paused);
    const generating = generatingConversations.has(currentConversationId());
    const modeLabel = currentAutoReplyMode === AutoReplyPolicy.MODES.DRAFT ? 'AI 草稿' : 'AI 回复';
    button.textContent = paused
      ? '已人工接管（点击恢复）'
      : (generating ? 'AI 正在生成…' : `${modeLabel}：运行中（点击暂停）`);
    button.title = paused && status.reason ? status.reason : '仅控制当前招聘会话';
  }

  function setupManualTakeoverObserver(chatList) {
    if (manualTakeoverObserver) manualTakeoverObserver.disconnect();
    manualTakeoverObserver = new MutationObserver(async mutations => {
      for (const mutation of mutations) {
        for (const added of mutation.addedNodes) {
          if (added.nodeType !== Node.ELEMENT_NODE) continue;
          const candidates = [];
          if (added.matches && added.matches(SELECTORS.chat.messageSent)) candidates.push(added);
          if (added.querySelectorAll) candidates.push(...added.querySelectorAll(SELECTORS.chat.messageSent));
          const closest = added.closest && added.closest(SELECTORS.chat.messageSent);
          if (closest) candidates.push(closest);
          for (const node of candidates) {
            if (processedOutgoingNodes.has(node)) continue;
            const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
            if (!text) continue;
            processedOutgoingNodes.add(node);
            if (consumeAutomatedText(text)) continue;
            const meta = currentConversationMeta();
            if (Date.now() - conversationChangedAt < 1000) continue;
            latestMessageKeyByConversation.delete(meta.id);
            await readAutoReplyControl('pause', meta.id).catch(() => null);
            await refreshAutoReplyControl();
          }
        }
      }
    });
    manualTakeoverObserver.observe(chatList, { childList: true, subtree: true });
  }

  function disconnectAutoReply() {
    if (autoReplyObserver) autoReplyObserver.disconnect();
    if (manualTakeoverObserver) manualTakeoverObserver.disconnect();
    autoReplyObserver = null;
    manualTakeoverObserver = null;
    activeChatList = null;
    for (const batch of pendingIncomingBatches.values()) clearTimeout(batch.timer);
    pendingIncomingBatches.clear();
    const control = document.getElementById(AUTO_REPLY_CONTROL_ID);
    if (control) control.remove();
  }

  function incomingMessageId(node) {
    return readStableNodeId(node, ['data-message-id', 'data-msg-id', 'data-id', 'data-key']);
  }

  function queueIncomingPayload(text, meta, externalMessageId) {
    const normalizedText = String(text || '').replace(/\s+/g, ' ').trim();
    if (!normalizedText || !meta || !meta.id) return false;
    const key = externalMessageId && String(externalMessageId).startsWith('rt|')
      ? String(externalMessageId)
      : AutoReplyPolicy.messageKey(meta.id, normalizedText, externalMessageId);
    const now = Date.now();
    for (const [oldKey, at] of recentIncomingKeys) if (now - at > 120000) recentIncomingKeys.delete(oldKey);
    if (recentIncomingKeys.has(key)) return false;
    recentIncomingKeys.set(key, now);
    latestMessageKeyByConversation.set(meta.id, key);
    const context = { ...currentJobContext(), positionName: currentPositionName(), conversationUrl: location.href };
    if (meta.stable) chrome.runtime.sendMessage({ type: 'CHAT_ASSISTANT', action: 'context', conversationId: meta.id, ...context, hrMessage: normalizedText, messageKey: key }).catch(() => {});
    const existing = pendingIncomingBatches.get(meta.id) || { texts: [], keys: [], meta, context, timer: null };
    existing.texts.push(normalizedText);
    existing.keys.push(key);
    existing.meta = meta;
    existing.context = context;
    if (existing.timer) clearTimeout(existing.timer);
    existing.timer = setTimeout(() => {
      pendingIncomingBatches.delete(meta.id);
      const merged = [...new Set(existing.texts)].join('\n');
      const latestKey = existing.keys[existing.keys.length - 1];
      autoReplyQueue = autoReplyQueue.then(() => handleIncomingMessage({ text: merged, meta: existing.meta, context: existing.context, messageKey: latestKey })).catch(() => {});
    }, 2500);
    pendingIncomingBatches.set(meta.id, existing);
    return true;
  }

  function queueIncomingMessage(node) {
    if (processedIncomingNodes.has(node)) return;
    const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
    const meta = currentConversationMeta();
    // Opening another chat often inserts its whole history. Never auto-reply to that hydration batch.
    if (Date.now() - conversationChangedAt < 1000) {
      processedIncomingNodes.add(node);
      return;
    }
    if (!text || !text.replace(/\d{1,2}:\d{2}/g, '').trim()) {
      if (meta.stable) chrome.runtime.sendMessage({ type: 'CHAT_ASSISTANT_UNKNOWN', conversationId: meta.id, conversationStable: true, positionName: currentPositionName(), conversationUrl: location.href }).catch(() => {});
      return;
    }
    const domMessageId = incomingMessageId(node);
    const sharedKey = domMessageId ? RealtimeMessagePolicy.messageKey({
      source: 'dom',
      messageId: domMessageId,
      conversationId: meta.conversationId,
      recruiterId: meta.recruiterId,
      jobId: meta.jobId,
      text,
    }) : '';
    if (queueIncomingPayload(text, meta, sharedKey || domMessageId)) processedIncomingNodes.add(node);
  }

  async function reportReplyResult(payload) {
    await chrome.runtime.sendMessage({ type: 'AI_REPLY_RESULT', ...payload }).catch(() => {});
  }

  async function handleIncomingMessage(incoming) {
    const { text, meta, messageKey, context } = incoming;
    if (!text || currentAutoReplyMode === AutoReplyPolicy.MODES.OFF || latestMessageKeyByConversation.get(meta.id) !== messageKey) return;
    generatingConversations.add(meta.id);
    await refreshAutoReplyControl().catch(() => {});
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'AI_REPLY',
        hrMessage: text,
        positionName: context.positionName,
        companyName: context.companyName,
        contextIdentity: context.contextIdentity,
        jobDescription: context.jobDescription,
        conversationId: meta.id,
        conversationStable: meta.stable,
        messageKey,
        conversationUrl: context.conversationUrl,
      });
      if (!response || !response.ok) {
        await reportReplyResult({ conversationId: meta.id, messageKey, operationId: response?.operationId, positionName: currentPositionName(), hrMessage: text, conversationUrl: location.href, sent: false, status: 'failed', reason: response?.error || '后台未返回结果' });
        return;
      }
      if (latestMessageKeyByConversation.get(meta.id) !== messageKey) {
        await reportReplyResult({ conversationId: meta.id, messageKey, operationId: response.operationId, sent: false, status: 'ignored', reason: '已有新消息或用户已接管，旧回复已丢弃' });
        return;
      }
      if (response.action === AutoReplyPolicy.ACTIONS.HANDOFF) {
        await reportReplyResult({ conversationId: meta.id, messageKey, operationId: response.operationId,
          positionName: context.positionName, hrMessage: text, conversationUrl: location.href,
          sent: false, status: 'pending', reason: response.reason || '当前会话暂不能自动回复' });
        return;
      }
      const reply = (response.reply || '').trim();
      if (response.action === AutoReplyPolicy.ACTIONS.REPLY && reply) {
        const currentMeta = currentConversationMeta();
        const input = findVisible(INPUT_SELS);
        const latestControl = await readAutoReplyControl('status', meta.id).catch(() => null);
        const safeToSend = currentAutoReplyMode === AutoReplyPolicy.MODES.AUTO_ROUTINE
          && meta.stable && currentMeta.stable && currentMeta.id === meta.id
          && latestMessageKeyByConversation.get(meta.id) === messageKey
          && Boolean(input) && !inputText(input).trim()
          && latestControl?.ok && !latestControl.paused && latestControl.revision === response.revision;
        if (!safeToSend) {
          let reason = '发送前状态已变化，回复已保留为草稿';
          let placed = false;
          if (currentAutoReplyMode !== AutoReplyPolicy.MODES.OFF && currentMeta.id === meta.id && latestControl?.revision === response.revision && (!input || !inputText(input).trim())) {
            const draftResult = await placeDraft(reply, meta.id, async () => {
              const status = await readAutoReplyControl('status', meta.id);
              return status?.ok && status.revision === response.revision && latestMessageKeyByConversation.get(meta.id) === messageKey;
            });
            placed = Boolean(draftResult && draftResult.ok);
            if (!placed && draftResult?.err) reason = draftResult.err;
          }
          await reportReplyResult({ conversationId: meta.id, messageKey, operationId: response.operationId, reply, sent: false, status: 'draft', reason, draftPlaced: placed, latencyMs: response.latencyMs });
          return;
        }
        const guard = async () => {
          const control = await readAutoReplyControl('status', meta.id).catch(() => null);
          const active = currentConversationMeta();
          return currentAutoReplyMode === AutoReplyPolicy.MODES.AUTO_ROUTINE
            && meta.stable && active.stable && active.id === meta.id
            && Date.now() - conversationChangedAt >= 1000
            && latestMessageKeyByConversation.get(meta.id) === messageKey
            && control?.ok && !control.paused && control.revision === response.revision;
        };
        const sendResult = await sendText(reply, { automated: true, guard });
        await reportReplyResult({
          conversationId: meta.id, messageKey, operationId: response.operationId, reply,
          sent: Boolean(sendResult && sendResult.ok), status: sendResult?.ok ? 'replied' : (sendResult?.guarded ? 'draft' : 'failed'),
          reason: sendResult?.err || '', latencyMs: response.latencyMs,
        });
      } else if (response.action === AutoReplyPolicy.ACTIONS.DRAFT && reply) {
        const currentMeta = currentConversationMeta();
        let placed = false;
        let reason = response.reason || '已生成待确认草稿';
        if (currentAutoReplyMode !== AutoReplyPolicy.MODES.OFF && currentMeta.id === meta.id) {
          reason += '；已保留在岗位情况区，请检查后放入输入框';
        } else if (currentAutoReplyMode === AutoReplyPolicy.MODES.OFF) {
          reason = 'AI 沟通助手已关闭，草稿未写入';
        } else {
          reason = '会话已切换，草稿未写入输入框';
        }
        await reportReplyResult({ conversationId: meta.id, messageKey, operationId: response.operationId, reply, sent: false, status: 'draft', reason, draftPlaced: placed, latencyMs: response.latencyMs });
      }
    } catch (error) {
      await reportReplyResult({ conversationId: meta.id, messageKey, positionName: currentPositionName(), hrMessage: text, conversationUrl: location.href, sent: false, status: 'failed', reason: error?.message || 'AI 回复失败' });
    } finally {
      generatingConversations.delete(meta.id);
      if (chatAssistantPanel) await chatAssistantPanel.update().catch(() => {});
      if (currentAutoReplyMode !== AutoReplyPolicy.MODES.OFF) await refreshAutoReplyControl().catch(() => {});
    }
  }

  async function setupAutoReply() {
    const cfg = await chrome.storage.local.get(['autoReplyMode', 'autoReply']);
    currentAutoReplyMode = AutoReplyPolicy.normalizeMode(cfg.autoReplyMode, cfg.autoReply);
    if (currentAutoReplyMode === AutoReplyPolicy.MODES.OFF) {
      disconnectAutoReply();
      return;
    }

    const chatList = document.querySelector('.chat-message .im-list') ||
      document.querySelector('[class*="chat-list"]') ||
      document.querySelector('[class*="message-list"]');
    if (!chatList) return;
    if (activeChatList === chatList && autoReplyObserver) {
      await refreshAutoReplyControl();
      return;
    }

    if (autoReplyObserver) autoReplyObserver.disconnect();
    activeChatList = chatList;
    setupManualTakeoverObserver(chatList);
    // 现有节点是历史记录；只消费本次监听后到达的消息。
    chatList.querySelectorAll(RECEIVED_MESSAGE_SEL).forEach(node => processedIncomingNodes.add(node));
    await refreshAutoReplyControl();
    if (!conversationSwitchListenerInstalled) {
      conversationSwitchListenerInstalled = true;
      document.addEventListener('click', event => {
        if (event.target && event.target.closest && event.target.closest(SELECTORS.chat.userList)) {
          conversationChangedAt = Date.now();
          setTimeout(() => refreshAutoReplyControl().catch(() => {}), 300);
        }
      }, true);
    }

    autoReplyObserver = new MutationObserver(mutations => {
      for (const m of mutations) {
        if (m.type === 'characterData') {
          const message = m.target.parentElement?.closest(RECEIVED_MESSAGE_SEL);
          if (message) queueIncomingMessage(message);
          continue;
        }
        for (const added of m.addedNodes) {
          if (added.nodeType !== Node.ELEMENT_NODE) {
            const message = added.parentElement?.closest(RECEIVED_MESSAGE_SEL);
            if (message) queueIncomingMessage(message);
            continue;
          }
          const candidates = [];
          if (added.matches && added.matches(RECEIVED_MESSAGE_SEL)) candidates.push(added);
          if (added.querySelectorAll) candidates.push(...added.querySelectorAll(RECEIVED_MESSAGE_SEL));
          const closest = added.closest && added.closest(RECEIVED_MESSAGE_SEL);
          if (closest) candidates.push(closest);
          for (const node of candidates) {
            queueIncomingMessage(node);
          }
        }
      }
    });

    autoReplyObserver.observe(chatList, { childList: true, subtree: true, characterData: true });
  }

  function scheduleAutoReplySetup(delay) {
    if (setupAutoReplyTimer) clearTimeout(setupAutoReplyTimer);
    setupAutoReplyTimer = setTimeout(() => setupAutoReply().catch(() => {}), delay || 250);
  }

  let chatAssistantPanel = null;
  function companyProfileContext() {
    const meta = currentConversationMeta();
    // 仅采用页面实际 href 且岗位ID一致，不按品牌名构造链接，不读取消息正文。
    const link = [...document.querySelectorAll('a[href]')].find(node => {
      if (node.closest('.chat-message, .im-list')) return false;
      try { return new URL(node.href).pathname === '/job_detail/' + meta.jobId + '.html'; } catch { return false; }
    });
    return { conversationId: meta.id, jobId: meta.stable ? meta.jobId : '', companyName: currentJobContext(meta).companyName, jobUrl: link?.href || '' };
  }
  let researchPage;
  const researchMessages = new WeakMap();
  function researchContext() {
    const meta = currentConversationMeta();
    const node = activeConversationNode();
    const label = selector => node?.querySelector(selector)?.textContent?.trim() || '';
    const conversationId = meta.stable ? meta.id : (researchPage ||= crypto.randomUUID()) + ':' + meta.id;
    const links = [...(node?.querySelectorAll('a[href*="/job_detail/"]') || []),
      ...document.querySelectorAll('.chat-info a[href*="/job_detail/"],.chat-header a[href*="/job_detail/"],.chat-job a[href*="/job_detail/"],.job-card-header a[href*="/job_detail/"]')]
      .filter(a=>!a.closest('.im-list,.message-list,.item-friend,.item-myself,.message-friend') && a.origin===location.origin);
    const ids = new Set(links.map(a=>a.pathname.match(/^\/job_detail\/([\w~-]+)\.html$/)?.[1]).filter(Boolean));
    const jobId = meta.jobId || (ids.size===1 ? [...ids][0] : '');
    const basis = links.find(a=>a.pathname==='/job_detail/'+jobId+'.html');
    const hrText = [...document.querySelectorAll('.chat-message .im-list .item-friend, .chat-message .im-list .message-friend')]
      .slice(-15).filter(el => {
        const prior = researchMessages.get(el);
        if (!prior || prior.text !== el.textContent) researchMessages.set(el,{conversationId,text:el.textContent});
        return researchMessages.get(el).conversationId === conversationId;
      }).map(el => el.textContent).join('\n');
    return {
      conversationId, unstable:!meta.stable, hrText, basis,
      company: meta.companyName || label('.company-name,.brand-name,[data-company-name]'),
      companyId: meta.companyId || node?.getAttribute('data-company-id') || '',
      jobId, job: meta.positionName || label('.job-name,.job-title,.position-name'),
      city: meta.city || label('.job-city,.city-name'),
    };
  }
  let openedDetail;
  document.addEventListener('click',event=>{
    if (!event.isTrusted || !event.target.closest?.('a[href*="/job_detail/"]')) return;
    const c = researchContext();
    if (c.jobId && c.basis===event.target.closest('a')) openedDetail={id:c.conversationId,job:c.jobId};
  },true);
  function assistantContext() {
    const meta = currentConversationMeta();
    const list = document.querySelector('.chat-message .im-list');
    const nodes = list ? [...list.querySelectorAll(RECEIVED_MESSAGE_SEL)] : [];
    const last = nodes[nodes.length - 1];
    const hrMessage = (last?.textContent || '').replace(/\s+/g, ' ').trim();
    const domId = last ? incomingMessageId(last) : '';
    const messageKey = domId ? RealtimeMessagePolicy.messageKey({ ...meta, messageId: domId, text: hrMessage }) : AutoReplyPolicy.messageKey(meta.id, hrMessage);
    return { conversationId: meta.id, conversationStable: meta.stable, hrName: meta.hrName || '', ...currentJobContext(meta), positionName: currentPositionName(meta), hrMessage, messageKey };
  }
  function clearAssistantInsets() {
    const overlay=document.getElementById('boss-delivery-overlay-host');
    overlay?.style.removeProperty('--chat-limit');
    overlay?.style.removeProperty('--chat-inset');
  }
  function positionAssistantPanel(host, list) {
    const rect = list.parentElement.getBoundingClientRect();
    const available = window.innerWidth - rect.right;
    const layout = available >= 344 ? 'wide' : available >= 222 ? 'tight' : 'floating';
    const floating = layout === 'floating';
    const top = Math.max(12, document.querySelector('.chat-conversation')?.getBoundingClientRect().top ?? rect.top);
    const editor = document.querySelector('.chat-editor')?.getBoundingClientRect();
    const inset = floating && editor ? Math.max(12,window.innerHeight-editor.top+8) : 12;
    const bottom = window.innerHeight - inset - 108;
    const overlay = document.getElementById('boss-delivery-overlay-host');
    if (overlay && rect.width>0 && rect.height>0) {
      overlay.style.setProperty('--chat-limit', (floating ? 216 : available-24)+'px');
      overlay.style.setProperty('--chat-inset', inset+'px');
    } else clearAssistantInsets();
    const width = floating ? 60 : Math.min(360, available - 24);
    host.hidden = rect.width <= 0 || rect.height <= 0;
    if (host.parentElement !== document.body) document.body.appendChild(host);
    host.dataset.layout = layout;
    host.style.cssText = `position:fixed;left:${floating ? window.innerWidth-70 : rect.right+12}px;top:${top}px;width:${width}px;--room:${Math.max(90,bottom-top)}px;z-index:100;`;
    chatAssistantPanel?.setDocked(layout);
  }
  function refreshAssistantPanel() {
    const list = document.querySelector('.chat-message .im-list');
    if (!list) {
      clearAssistantInsets();
      const existing = document.getElementById('boss-chat-assistant');
      if (existing) existing.hidden = true;
      return;
    }
    let host = document.getElementById('boss-chat-assistant');
    if (!host) {
      host = document.createElement('section'); host.id = 'boss-chat-assistant'; host.setAttribute('aria-label', '岗位情况与回复辅助');
      document.body.appendChild(host);
      chatAssistantPanel = ChatAssistantPanel.mount(host, {
        mode: () => currentAutoReplyMode,
        context: assistantContext,
        companyContext: companyProfileContext,
        researchContext,
        placeQuestion: async (text, id, current) => {
          const input = await waitVisible(['.chat-message #chat-input','.chat-message .chat-input[contenteditable="true"]','.chat-message textarea.input-area','#chat-input'], 3000);
          if (!input || !input.isConnected) throw new Error('未找到当前聊天输入框');
          if (!current() || researchContext().conversationId !== id) throw new Error('会话已切换');
          const prior = inputText(input);
          if (prior.trimEnd().endsWith(text)) throw new Error('问题已在输入框中');
          const extra = (prior.trim() ? '\n' : '') + text;
          if (input.isContentEditable) input.append(document.createTextNode(extra));
          else if (input.tagName === 'TEXTAREA') input.value += extra;
          else throw new Error('请复制问题到聊天输入框');
          input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:extra}));
          input.focus();
        },
        request: message => chrome.runtime.sendMessage(message),
        control: readAutoReplyControl,
        place: async (reply, id, revision) => {
          if (currentConversationId() !== id) throw new Error('会话已切换，未写入草稿');
          const guard = async () => {
            if (revision === undefined) return currentConversationId() === id;
            const control = await readAutoReplyControl('status', id);
            return control?.ok && control.revision === revision && currentConversationId() === id;
          };
          const result = await placeDraft(reply, id, guard); if (!result.ok) throw new Error(result.err);
        },
      });
    }
    positionAssistantPanel(host, list);
    chatAssistantPanel.refresh().catch(() => {});
  }
  // Read-only observation remains available even when automatic replies are disabled.
  setInterval(refreshAssistantPanel, 700);
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.autoReplyConversationStates && chatAssistantPanel) chatAssistantPanel.update().catch(() => {});
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (['autoReplyMode', 'autoReply', 'resumeText', 'aiRole', 'aiModel', 'aiApiUrl', 'conversationStrategy'].some(key => changes[key])) {
      latestMessageKeyByConversation.clear();
      for (const batch of pendingIncomingBatches.values()) clearTimeout(batch.timer);
      pendingIncomingBatches.clear();
    }
    if (changes.autoReplyMode || changes.autoReply) scheduleAutoReplySetup(0);
  });
  autoReplyContainerObserver = new MutationObserver(() => {
    const nextChatList = document.querySelector('.chat-message .im-list') || document.querySelector('[class*="chat-list"]') || document.querySelector('[class*="message-list"]');
    if (nextChatList && nextChatList !== activeChatList) scheduleAutoReplySetup(200);
  });
  autoReplyContainerObserver.observe(document.documentElement, { childList: true, subtree: true });

  // 初始化自动回复（延迟等待页面加载）
  setTimeout(() => { setupAutoReply(); setupFeedbackObserver(); }, 5000);

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'RESEARCH_ORIGIN') {
      const c=researchContext();
      const ok=!!c.jobId && c.jobId===msg.jobId && c.jobId===openedDetail?.job && c.conversationId===openedDetail.id;
      if (ok && msg.focus) chatAssistantPanel?.showQuestion();
      sendResponse({ok});
      return;
    }
    if (msg.type === 'CANCEL_CONTACT_WAIT') {
      deliveryTargetCancelVersion++;
      sendResponse({ success: true });
      return;
    }
    if (msg.type === 'CHAT_ASSISTANT' && msg.action === 'context') {
      sendResponse(assistantContext());
      return;
    }
    if (msg.type === 'VERIFY_DELIVERY_TARGET') {
      selectAndVerifyTarget(msg.expectedTarget).then(result => {
        const identity = conversationIdentitySnapshot();
        sendResponse({ ...result, identity });
      }).catch(error => sendResponse({ success: false, error: error.message }));
      return true;
    }
    if (msg.type === 'PREPARE_GREETING_EVIDENCE') {
      prepareGreetingEvidence(msg).then(sendResponse).catch(error => sendResponse({ success: false, error: error.message }));
      return true;
    }
    if (msg.type === 'VERIFY_GREETING_PRESENT') {
      verifyGreetingPresent(msg).then(result => sendResponse(result)).catch(error => sendResponse({ success: false, error: error.message }));
      return true;
    }
    if (msg.type === 'SEND_GREETING_STEP') {
      sendGreetingStep(msg).then(result => sendResponse(result)).catch(error => sendResponse({ success: false, attempted: false, error: error.message }));
      return true;
    }
    if (msg.type === 'SEND_RESUME_STEP') {
      sendResumeStep(msg).then(result => sendResponse(result)).catch(error => sendResponse({ success: false, attempted: false, error: error.message }));
      return true;
    }
    if (msg.type === 'SEND_IMAGES_STEP') {
      sendImagesStep(msg).then(result => sendResponse(result)).catch(error => sendResponse({ success: false, attempted: false, error: error.message }));
      return true;
    }
    if (msg.type === 'SEND_ALL') {
      sendAll(msg).then(r => sendResponse(r)).catch(e => sendResponse({ success: false, error: e.message }));
      return true;
    }
    if (msg.type === 'SEND_PDF_ATTACHMENT') {
      sendPdfAttachment(msg).then(r => sendResponse(r)).catch(error => sendResponse({ success: false, error: error.message, evidence: { verified: false } }));
      return true;
    }
    if (msg.type === 'SCAN_VISIBLE_FEEDBACK') {
      const messages = [...document.querySelectorAll('.item-friend')].map(node => ({ text: node.textContent || '' }));
      const events = FeedbackEvents.buildVisibleFeedbackEvents(messages, location.pathname + location.search, feedbackContext());
      sendResponse({ success: true, events });
    }
    if (msg.type === 'REALTIME_INCOMING_MESSAGE') {
      const normalized = RealtimeMessagePolicy.normalizeEnvelope(msg.envelope);
      const meta = currentConversationMeta();
      if (!normalized.ok || currentAutoReplyMode === AutoReplyPolicy.MODES.OFF || !RealtimeMessagePolicy.matchesConversation(normalized.envelope, meta)) {
        sendResponse({ success: true, handled: false });
        return;
      }
      const queued = queueIncomingPayload(normalized.envelope.text, meta, RealtimeMessagePolicy.messageKey(normalized.envelope));
      sendResponse({ success: true, handled: queued });
    }
  });
})();
