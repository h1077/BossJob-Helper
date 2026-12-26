// ===== 搜索页 content script：API 收集 + 读 JD + 建立联系 =====
(function () {
  if (window.__bossExtSearch) return;
  window.__bossExtSearch = true;

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let contactWaitCancelled = false;
  let contactNavigationPending = false;
  let contactReminderDismissed = false;

  function readChatPageLink(embeddedOnly = false) {
    // Read an actual page-provided URL; never invent a conversation route.
    if (findContactReminderButton() || readContactBlocker()) return '';
    const candidates = Array.from(document.querySelectorAll(embeddedOnly ? 'iframe[src]' : 'iframe[src], a[href]'));
    for (const node of candidates) {
      if (!node.getClientRects().length) continue;
      if (node.tagName !== 'IFRAME' && (node.textContent || '').trim() !== '继续沟通') continue;
      try {
        const url = new URL(node.getAttribute(node.tagName === 'IFRAME' ? 'src' : 'href'), location.href);
        if (url.origin === location.origin && /^https?:$/.test(url.protocol) && DeliveryTransport.isChatPageUrl(url.href)) return url.href;
      } catch (_) {}
    }
    return '';
  }

  // ── zp_stoken 动态 token 提取（每日变化，防止 API 拦截）──
  function extractZpStoken() {
    // 1. window 全局变量
    if (window.__zp_stoken__) return window.__zp_stoken__;
    // 2. cookie
    const cm = document.cookie.match(/__zp_stoken__=([^;]+)/);
    if (cm) return cm[1];
    // 3. 页面嵌入的 script 变量
    const scripts = document.querySelectorAll('script');
    for (const s of scripts) {
      const m = (s.textContent || '').match(/__zp_stoken__\s*=\s*['"]([^'"]+)['"]/);
      if (m) return m[1];
    }
    return '';
  }

  // ── 方案B：调用 BOSS 搜索 API，薪资明文 ──
  async function scrapeViaApi(count, startPage = 1) {
    const url = new URL(window.location.href);
    const query = url.searchParams.get('query') || '';
    const city = url.searchParams.get('city') || '100010000';
    if (!query) throw new Error('无法从URL提取搜索关键词');

    const jobs = [];
    const seen = {};
    const seenPages = new Set();
    const pageSize = 30;
    let nextPage = Math.max(1, Number(startPage) || 1);
    let exhausted = false;

    for (let pages = 0; jobs.length < count && pages < 5; pages++) {
      const page = nextPage;
      const salary = url.searchParams.get('salary') || '';
      const apiUrl = '/wapi/zpgeek/search/joblist.json?' +
        'query=' + encodeURIComponent(query) +
        '&city=' + city +
        (salary ? '&salary=' + salary : '') +
        '&page=' + page +
        '&pageSize=' + pageSize;

      const zpStoken = extractZpStoken();
      const resp = await fetch(apiUrl, {
        credentials: 'include',
        headers: {
          'Referer': window.location.href,
          ...(zpStoken ? { 'X-ZP-Stoken': zpStoken } : {}),
        }
      });
      if (!resp.ok) throw new Error(resp.status === 401 ? '登录凭据未被接受，请重新登录后重试' : 'API HTTP ' + resp.status);

      const data = await resp.json();
      if (!data || data.code !== 0) throw new Error('API 未返回成功结果');

      const list = data.zpData && data.zpData.jobList;
      if (!Array.isArray(list)) throw new Error('岗位接口结构异常：缺少有效 jobList');
      if (!list.length) { exhausted = true; break; }
      if (list.some(item => !item || !(item.encryptJobId || item.jobId) || typeof item.jobName !== 'string' || !item.jobName.trim())) {
        throw new Error('岗位接口结构异常：岗位标识或名称缺失');
      }
      // 已见岗位的不同组合仍可能是正常分页；只有整页标识重复才判定接口重复响应。
      const pageKey = JSON.stringify(list.map(item => String(item.encryptJobId || item.jobId)).sort());
      if (seenPages.has(pageKey)) throw new Error('搜索接口重复返回同一页，无法继续分页');
      seenPages.add(pageKey);

      for (const item of list) {
        const id = item.encryptJobId || item.jobId || '';
        if (!id || seen[id]) continue;
        seen[id] = 1;

        const job = {
          id: id,
          name: item.jobName || '未知',
          salary: item.salaryDesc || '',          // ← 明文薪资！
          location: (item.cityName || '') + (item.areaDistrict ? ' · ' + item.areaDistrict : ''),
          tags: (item.jobLabels || []).filter(Boolean),
          skills: (item.skills || []).filter(Boolean),       // ← 技能要求，比 tags 更精准
          company: item.brandName || '',
          link: 'https://www.zhipin.com/job_detail/' + id + '.html',
          activeTime: item.bossActiveTime || (item.bossOnline ? '在线' : ''),
          hrName: item.bossName || '',
          hrTitle: item.bossTitle || '',
          goldHunter: item.goldHunter,
          securityId: item.securityId || '',
          lid: item.lid || '',
          encryptBossId: item.encryptBossId || '',
          contact: item.contact === true || item.contact === 1 || item.contact === '1',
          experience: item.jobExperience || '',               // ← 经验要求
          education: item.jobDegree || '',                    // ← 学历要求
          // 附加信息（可选用于后续筛选）
          brandStage: item.brandStageName || '',
          brandScale: item.brandScaleName || '',
          companyIndustry: item.brandIndustry || ''           // ← 公司行业
        };
        jobs.push(HeadhunterPolicy.annotateJob(job));
      }
      nextPage = page + 1;
    }
    return { jobs, nextPage, exhausted };
  }

  // ── DOM 降级方案（API 不可用时）──
  function getCards() {
    return Array.from(document.querySelectorAll(SELECTORS.jobs.jobCard));
  }

  function parseCard(card) {
    const nameEl = card.querySelector(SELECTORS.jobs.jobName);
    const salEl = card.querySelector(SELECTORS.jobs.jobSalary);
    const areaEl = card.querySelector(SELECTORS.jobs.jobArea);
    const linkEl = card.querySelector('a[href*="/job_detail/"]') || card.querySelector('a[ka][href]') || card.querySelector('a');
    const link = linkEl ? linkEl.href : '';
    const m = link.match(/job_detail\/([^.?]+)\.html/);
    const id = (m && m[1]) || ((nameEl ? nameEl.textContent.trim() : '') + '|' + (salEl ? salEl.textContent.trim() : ''));
    const tags = Array.from(card.querySelectorAll(SELECTORS.jobs.tagList)).map(t => t.textContent.trim()).filter(Boolean);
    let company = '';
    const compEl = card.querySelector('.company-name a, .company-name, [class*="company-name"]');
    if (compEl) company = compEl.textContent.trim();
    // 备用选择器
    if (!company) {
      const altEl = card.querySelector('[class*="company"] a, [class*="company"] span, a[href*="/gongsi/"]');
      if (altEl) company = altEl.textContent.trim();
    }
    if (!company) {
      const altEl2 = card.querySelector('.boss-name + div, [class*="boss"] ~ [class*="name"]');
      if (altEl2) company = altEl2.textContent.trim();
    }
    let activeTime = '';
    const onlineTag = card.querySelector(SELECTORS.jobs.bossOnlineTag);
    if (onlineTag && onlineTag.textContent.trim() === '在线') activeTime = '在线';
    else {
      const atEl = card.querySelector(SELECTORS.jobs.bossActiveTime);
      activeTime = atEl ? atEl.textContent.trim() : '';
    }
    let hrName = '', hrTitle = '';
    const nameEl2 = card.querySelector('.boss-name, .name, [class*="boss-name"]');
    if (nameEl2) hrName = nameEl2.textContent.trim();
    const titleEl = card.querySelector('.boss-title, .title, [class*="boss-title"]');
    if (titleEl) hrTitle = titleEl.textContent.trim();
    return HeadhunterPolicy.annotateJob({
      id, name: nameEl ? nameEl.textContent.trim() : '未知',
      salary: salEl ? salEl.textContent.trim() : '',
      location: areaEl ? areaEl.textContent.trim() : '',
      tags, skills: [], company, link,
      activeTime, hrName, hrTitle,
      securityId: '', lid: '', encryptBossId: '', contact: false,
      experience: '', education: '',
      brandStage: '', brandScale: '', companyIndustry: ''
    });
  }

  async function scrapeViaDom(count) {
    const seen = {}, jobs = [];
    let stall = 0;
    let invalidCards = false;
    for (let loop = 0; loop < 40 && jobs.length < count && stall < 4; loop++) {
      const cards = getCards();
      let added = 0;
      for (const c of cards) {
        const name = c.querySelector(SELECTORS.jobs.jobName);
        const link = c.querySelector('a[href*="/job_detail/"]');
        if (!name?.textContent?.trim() || !/job_detail\/([^.?/]+)\.html/.test(link?.href || '')) {
          invalidCards = true;
          continue;
        }
        const j = parseCard(c);
        if (!j.id || seen[j.id]) continue;
        seen[j.id] = 1;
        jobs.push(j);
        added++;
        if (jobs.length >= count) break;
      }
      if (added === 0) stall++; else stall = 0;
      if (jobs.length >= count) break;
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(1200);
    }
    return { jobs: jobs.slice(0, count), invalidCards };
  }

  async function scrape(count, welfareKeywords, startPage = 1) {
    // 优先 API（薪资明文），失败降级 DOM
    let apiError;
    try {
      const batch = await scrapeViaApi(count, startPage);
      return { success: true, ...batch, source: 'api', diagnostic: batch.jobs.length ? '' : '搜索接口已确认当前条件无岗位' };
    } catch (e) {
      apiError = e.message;
      console.warn('[BossHelper] API 收集失败，降级 DOM:', e.message);
    }
    if (startPage > 1) return { success: false, jobs: [], apiError, error: '补充搜索失败：' + apiError };
    const { jobs, invalidCards } = await scrapeViaDom(count);
    if (jobs.length) {
      return { success: true, jobs, source: 'dom', exhausted: false, continuationError: '页面降级采集无法确认后续分页，请重试搜索接口', diagnostic: '接口采集失败，已通过页面降级采集' + (invalidCards ? '；部分卡片缺少岗位名或详情链接，已略过，请检查页面结构' : ''), apiError };
    }
    return {
      success: false, jobs: [], source: 'dom', apiError,
      error: invalidCards
        ? '页面卡片缺少岗位名或详情链接，采集结构可能已变化；无法确认是否无岗位'
        : '接口采集失败，页面也未识别到岗位；无法确认是否无岗位，请检查页面加载与登录状态',
    };
  }

  function findCard(job) {
    const cards = getCards();
    for (const c of cards) { const j = parseCard(c); if (job.id && j.id === job.id) return c; }
    for (const c of cards) { const j = parseCard(c); if (j.name === job.name && (!job.company || j.company === job.company)) return c; }
    return null;
  }

  function waitFor(sel, timeout) {
    return new Promise(resolve => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const el = document.querySelector(sel);
        if (el && el.offsetParent !== null) { clearInterval(iv); resolve(el); }
        else if (Date.now() - t0 > timeout) { clearInterval(iv); resolve(null); }
      }, 200);
    });
  }

  function waitForText(texts, timeout) {
    return new Promise(resolve => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const els = document.querySelectorAll('a, button, span, div');
        for (const el of els) {
          const tx = (el.textContent || '').trim();
          if (texts.indexOf(tx) >= 0 && el.offsetParent !== null) { clearInterval(iv); resolve(el); return; }
        }
        if (Date.now() - t0 > timeout) { clearInterval(iv); resolve(null); }
      }, 200);
    });
  }

  async function openJD(job) {
    const currentMatch = window.location.pathname.match(/\/job_detail\/([^.?/]+)\.html/);
    const alreadyOnJob = Boolean(currentMatch && job && job.id && currentMatch[1] === job.id);
    if (!alreadyOnJob) {
      const card = findCard(job);
      if (!card) return { success: false, error: '未找到岗位卡片' };
      card.scrollIntoView({ block: 'center' });
      await sleep(400);
      await credibleClick(card);
      await sleep(1600);
    }
    const deadline = Date.now() + 5000;
    do {
      // 优先职责正文，避免宽泛容器中的下载提示先被当成 JD。
      const candidates = [...document.querySelectorAll(SELECTORS.jobs.jobDesc),
        ...document.querySelectorAll(SELECTORS.jobs.jobDetailBox)];
      const jd = candidates.map(node => (node.innerText || '').trim()).find(text => {
        if (text.length < 30) return false;
        const placeholder = /下载.{0,30}(?:APP|客户端)|(?:APP|客户端).{0,30}下载|扫码.{0,20}(?:查看|沟通)|加载中|访问异常|安全验证/i.test(text);
        return !placeholder || /岗位职责|工作职责|任职要求|职位要求|职位描述|工作内容/.test(text);
      });
      if (jd) {
        const details = window.BossJobPageTools?.readDetail(job);
        if (details) chrome.runtime.sendMessage({ type: 'RECORD_JOB_VIEW', job: details.job }).catch(() => {});
        return { success: true, jd: details?.job.jdText || jd, jobDetails: details?.job, detailIdentityVerified: Boolean(details && JobDetails.validJD(details.job.jdText)) };
      }
      await sleep(200);
    } while (Date.now() < deadline);
    return { success: false, jd: '', error: '未取得有效岗位正文，页面可能仍在加载或仅显示下载提示' };
  }

  // 保留指针按压节奏，但最终使用 HTMLElement.click() 执行元素的原生活化行为。
  // 只手工 dispatchEvent(click) 在 BOSS 当前页面可能不触发链接导航。
  async function credibleClick(el, cancelled = () => false) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const opts = { bubbles: true, cancelable: true, clientX: cx, clientY: cy };
    el.dispatchEvent(new PointerEvent('pointerover', opts));
    el.dispatchEvent(new PointerEvent('pointerenter', opts));
    el.dispatchEvent(new PointerEvent('pointerdown', opts));
    await sleep(50 + Math.random() * 100);
    el.dispatchEvent(new PointerEvent('pointerup', opts));
    if (cancelled()) return false;
    el.click();
    return true;
  }

  let pendingContinue = null;
  function reminderEvent(event) {
    if (!reminderEvent.enabled || reminderEvent.seen.has(event)) return;
    reminderEvent.seen.add(event);
    try { chrome.runtime.sendMessage({ type: 'TEST_RECORD', event, jobId: reminderEvent.jobId }).catch(() => {}); } catch {}
  }

  function findContactReminderButton() {
    for (const panel of document.querySelectorAll('.dialog-container')) {
      if (!panel.matches?.('.dialog-container') || !panel.getClientRects().length || getComputedStyle(panel).visibility === 'hidden') continue;
      const text = panel.innerText || '';
      if (!text.includes('温馨提示')) continue;
      const remaining = PlatformResponsePolicy.contactReminderRemaining(text);
      if (remaining === null) continue;
      reminderEvent(remaining ? 'reminderFound' : 'reminderZero');
      const buttons = [...panel.querySelectorAll('button, a, [role="button"], .btn-sure, span, div')]
        .filter(el => el.textContent.trim() === '好' && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
        .filter((el, _, all) => !all.some(child => child !== el && el.contains(child)))
        .map(el => el.closest('button, a, [role="button"], .btn-sure') || el);
      const button = buttons.length === 1 ? buttons[0] : null;
      const ready = button && panel.contains(button) && button.textContent.trim() === '好' && !button.disabled && button.getAttribute('aria-disabled') !== 'true';
      reminderEvent(ready ? 'reminderLocated' : 'reminderNoButton');
      return { button: ready ? button : null, remaining };
    }
    for (const button of document.querySelectorAll('a, button, span, div, [role="button"]')) {
      if ((button.textContent || '').trim() !== '好' || button.disabled || !button.getClientRects().length || getComputedStyle(button).visibility === 'hidden') continue;
      if (button.closest?.('.dialog-container')) continue;
      // 仅在按钮所属的完整提醒内容中匹配；不从 body/整页文字拼接提示与机会数。
      for (let panel = button.parentElement; panel && panel !== document.body && panel !== document.documentElement; panel = panel.parentElement) {
        const text = panel.innerText || panel.textContent || '';
        if (!text.includes('温馨提示')) continue;
        const remaining = PlatformResponsePolicy.contactReminderRemaining(text);
        if (remaining !== null) {
          reminderEvent(remaining ? 'reminderFound' : 'reminderZero');
          reminderEvent('reminderLocated');
          return { button, remaining };
        }
        break;
      }
    }
    if (contactReminderDismissed) reminderEvent('reminderClosed');
    return null;
  }

  async function dismissContactReminder(reminder) {
    if (!reminder || reminder.remaining <= 0 || !contactNavigationPending || contactWaitCancelled || contactReminderDismissed) return;
    // goChat与后续后台导航轮询共享同一次联系的确认次数，不持久化、不重复建立联系。
    if (!reminder.button) return;
    const clicked = await credibleClick(reminder.button, () => {
      if (contactWaitCancelled || !contactNavigationPending || contactReminderDismissed || readContactBlocker()) return true;
      const current = findContactReminderButton();
      if (!current?.remaining || current.button !== reminder.button) {
        reminderEvent('reminderChanged');
        return true;
      }
      contactReminderDismissed = true;
      return false;
    });
    if (clicked) reminderEvent('reminderClicked');
  }

  function readContactBlocker() {
    const title = String(document.title || '').trim();
    let type = /^(?:(?:BOSS\s*直聘)\s*[-_·|]\s*)?(?:登录|请登录|安全验证|访问验证)(?:\s*[-_·|]\s*BOSS\s*直聘)?$/.test(title)
      ? (/验证/.test(title) ? 'verification_required' : 'auth_expired') : '';
    for (const panel of document.querySelectorAll('dialog, [role="dialog"], [aria-modal="true"], .dialog-container')) {
      if (!panel.getClientRects().length || getComputedStyle(panel).visibility === 'hidden') continue;
      const text = String(panel.innerText || panel.textContent || '').replace(/\s+/g, ' ').trim();
      if (/^(?:[×✕]\s*)?(?:温馨提示\s*[:：]?\s*)?(?:您(?:的)?登录(?:已)?(?:失效|过期)[，,。]?\s*请重新登录|请先登录|请重新登录|请完成安全验证|安全验证|访问验证)(?:[，,。！!]?\s*(?:后继续|确定|好|重新登录|登录))*\s*(?:[×✕])?$/.test(text)) {
        type = /登录/.test(text) ? 'auth_expired' : 'verification_required';
        break;
      }
    }
    if (!type) return null;
    const result = PlatformResponsePolicy.classify({ explicitType: type });
    return { ...result, reasonCode: type, navigated: false };
  }

  async function goChat(job, greeting, cfg) {
    contactWaitCancelled = false;
    contactNavigationPending = false;
    contactReminderDismissed = false;
    let btn = null;
    const buttonDeadline = Date.now() + 5000;
    while (!btn && !contactWaitCancelled && Date.now() < buttonDeadline) {
      const blocker = readContactBlocker();
      if (blocker) return { ...blocker, contactAttempted: false };
      const candidate = document.querySelector(SELECTORS.jobs.immediateChatBtn);
      btn = candidate?.offsetParent !== null ? candidate : null;
      if (!btn) await sleep(100);
    }
    if (contactWaitCancelled) return { status: 'uncertain', contactAttempted: false, navigated: false, userMessage: '联系等待已停止' };
    if (!btn) {
      const all = document.querySelectorAll('a, button, span');
      for (const el of all) { const tx = (el.textContent || '').trim(); if (tx === '立即沟通' || tx === '继续沟通') { btn = el; break; } }
    }
    if (!btn) {
      const card = findCard(job);
      if (card) {
        await credibleClick(card, () => contactWaitCancelled);
        const deadline = Date.now() + 4000;
        while (!btn && !contactWaitCancelled && Date.now() < deadline) {
          const candidate = document.querySelector(SELECTORS.jobs.immediateChatBtn);
          btn = candidate?.offsetParent !== null ? candidate : null;
          if (!btn) await sleep(100);
        }
      }
    }
    if (contactWaitCancelled) return { status: 'uncertain', contactAttempted: false, navigated: false, userMessage: '联系等待已停止' };
    if (!btn) return { success: false, error: '未找到立即沟通按钮' };
    if (job.contact && (btn.textContent || '').trim() !== '继续沟通') {
      btn = Array.from(document.querySelectorAll('a, button, span'))
        .find(el => el.offsetParent !== null && (el.textContent || '').trim() === '继续沟通');
      if (!btn) return { success: false, contactAttempted: false, error: '该岗位已沟通，但未找到继续沟通入口' };
    }
    const clickedContinue = (btn.textContent || '').trim() === '继续沟通';
    const clicked = await credibleClick(btn, () => contactWaitCancelled);
    if (clicked === false) return { status: 'uncertain', contactAttempted: false, navigated: false, userMessage: '点击前已停止' };
    contactNavigationPending = true;
    const deadline = Date.now() + 5500;
    let followedContinue = false;
    pendingContinue = async () => {
      if (followedContinue || !contactNavigationPending || contactWaitCancelled) return;
      const go = Array.from(document.querySelectorAll('a, button, span, div'))
        .find(el => (el !== btn || !clickedContinue) && el.offsetParent !== null && (el.textContent || '').trim() === '继续沟通');
      if (!go) return;
      followedContinue = true;
      const clicked = await credibleClick(go, () => contactWaitCancelled || !contactNavigationPending ||
        go.isConnected === false || go.textContent.trim() !== '继续沟通' || readContactBlocker() || findContactReminderButton());
      if (clicked === false) followedContinue = false;
      if (clicked && contactReminderDismissed) reminderEvent('reminderContinue');
    };
    do {
      if (contactWaitCancelled) return { status: 'uncertain', navigated: false, userMessage: '联系等待已停止' };
      const blocker = readContactBlocker();
      if (blocker) return { ...blocker, contactAttempted: true };
      const reminder = findContactReminderButton();
      if (reminder) {
        if (reminder.remaining === 0) {
          const result = PlatformResponsePolicy.classify({ explicitType: 'daily_contact_limit' });
          return { ...result, reasonCode: result.type, navigated: false, contactAttempted: true };
        }
        await dismissContactReminder(reminder);
        await sleep(200);
        continue;
      }
      if (DeliveryTransport.isChatPageUrl(window.location.href)) return { success: true, navigated: true };
      // A generic Messages link may exist before contact: do not interrupt the initial click's response for it.
      if (readChatPageLink(true) || ((clickedContinue || followedContinue) && readChatPageLink())) return { status: 'uncertain', navigated: false, userMessage: '已点击沟通，等待核对目标会话' };
      await pendingContinue();
      await sleep(200);
    } while (Date.now() < deadline);
    return { status: 'uncertain', navigated: false, userMessage: '已点击沟通，但尚未确认目标聊天页' };
  }

  function extractPlatformToken() {
    const match = document.cookie.match(/(?:^|;\s*)bst=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  async function establishContactDirect(fields) {
    const token = extractPlatformToken();
    if (!token) return { status: 'failed', reasonCode: 'transport_unavailable', userMessage: '平台直连上下文不可用' };
    const params = new URLSearchParams({ securityId: fields.securityId, jobId: fields.id, lid: fields.lid });
    let response;
    try {
      response = await fetch('/wapi/zpgeek/friend/add.json?' + params.toString(), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Referer': window.location.href, 'Zp_token': token },
      });
    } catch (error) {
      const uncertain = new Error(error && error.message ? error.message : '平台请求失败');
      uncertain.code = 'RESULT_UNCERTAIN';
      throw uncertain;
    }

    let data;
    try { data = await response.json(); }
    catch (_) { return PlatformResponsePolicy.classify({ httpStatus: response.status, invalidJson: true }); }
    const classified = PlatformResponsePolicy.classify({
      httpStatus: response.status,
      code: data && data.code,
      message: data && data.message,
      zpData: data && data.zpData,
      success: response.ok && data && data.code === 0,
    });
    return { ...classified, contactEstablished: classified.type === PlatformResponsePolicy.TYPES.SUCCESS };
  }

  async function establishContact(job, options) {
    const result = await DeliveryTransport.routeContact(job, {
      enableDirect: options && options.directContactVerified === true,
      direct: establishContactDirect,
      dom: targetJob => goChat(targetJob, options && options.greeting, options && options.cfg),
    });
    if (result.transport === 'dom' && result.status === 'failed' && !result.contactEstablished) {
      return { ...result, status: 'skipped', reasonCode: 'dom_contact_unavailable', userMessage: result.userMessage || '当前岗位无法建立联系，已跳过' };
    }
    if (result.transport === 'wapi' && result.contactEstablished && !result.navigated) {
      const existing = await waitForText(['继续沟通'], 4000);
      if (existing) {
        await credibleClick(existing);
        return { ...result, navigated: true };
      }
      return { ...result, userMessage: '已建立联系，招呼语将在打开会话后继续发送' };
    }
    return result;
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'TEST_SWITCH') { reminderEvent.enabled = msg.active === true && !!reminderEvent.seen; return; }
    if (msg.type === 'CANCEL_CONTACT_WAIT') {
      if (contactNavigationPending) reminderEvent('reminderCancelled');
      contactWaitCancelled = true;
      contactNavigationPending = false;
      sendResponse({ success: true });
      return;
    }
    if (msg.type === 'READ_CHAT_PAGE_LINK' || msg.type === 'CONTINUE_CONTACT_NAVIGATION') {
      const reminder = findContactReminderButton();
      const blocker = readContactBlocker() || (reminder?.remaining === 0
        ? { ...PlatformResponsePolicy.classify({ explicitType: 'daily_contact_limit' }), reasonCode: 'daily_contact_limit' } : null);
      (async () => {
        if (msg.type === 'CONTINUE_CONTACT_NAVIGATION' && !blocker) await dismissContactReminder(reminder);
        const url = readChatPageLink();
        const open = !!reminder && !!findContactReminderButton();
        if (contactReminderDismissed && open) reminderEvent('reminderStillOpen');
        if (msg.type === 'CONTINUE_CONTACT_NAVIGATION' && !blocker && !url && !open && contactReminderDismissed &&
            !DeliveryTransport.isChatPageUrl(window.location.href)) await pendingContinue?.();
        if (contactReminderDismissed && url) reminderEvent('reminderContinue');
        return { url, blocker, reminderOpen: open };
      })().then(sendResponse).catch(error => sendResponse({ url: '', error: error.message }));
      return true;
    }
    if (msg.type === 'SCRAPE') {
      scrape(msg.count || 20, msg.welfareKeywords, msg.startPage || 1).then(sendResponse).catch(e => sendResponse({ success: false, error: '采集未完成：' + e.message }));
      return true;
    }
    if (msg.type === 'OPEN_JD') {
      openJD(msg.job).then(r => sendResponse(r)).catch(e => sendResponse({ success: false, error: e.message }));
      return true;
    }
    if (msg.type === 'PRE_SEND_BEHAVIOR') {
      // 发送前行为序列：初始停留 → 变步长滚动 → 末尾停留
      // 由本函数完成全部等待并只响应一次，background 不再重复等待
      const totalMs = Math.min(Math.max(Number(msg.durationMs) || 15000, 5000), 120000);

      (async () => {
        const t0 = Date.now();
        const det = document.querySelector(SELECTORS.jobs.jobDetailBox);

        // 定位可滚动容器：优先 JD 详情的可滚动祖先，降级整页
        let scrollEl = null;
        if (det) {
          let el = det.parentElement;
          while (el && el !== document.body) {
            const st = getComputedStyle(el);
            if (st.overflowY === 'auto' || st.overflowY === 'scroll' || el.scrollHeight > el.clientHeight + 20) {
              scrollEl = el;
              break;
            }
            el = el.parentElement;
          }
        }
        const target = scrollEl || document.scrollingElement || document.documentElement;
        const isJDVisible = det && det.offsetParent !== null;

        if (!isJDVisible) {
          // JD 不可见 → 跳过该岗位，不执行 GO_CHAT
          sendResponse({ success: false, error: 'JD不可见', mode: 'skip', elapsedMs: Date.now() - t0 });
          return;
        }

        // 使用 SendPolicy 规划时序（生产代码，测试也用它，避免测试复刻失真）
        const plan = SendPolicy.planPreSendBehavior(totalMs, Math.random);
        await sleep(plan.initMs);

        // 滚动阶段：2-5 次变步长滚动，每步等待基于 plan.stepWaitBase（滚动预算分摊）
        const maxScroll = target.scrollHeight - target.clientHeight;
        let scrollSteps = 0;

        if (maxScroll > 5) {
          let pos = 0;
          for (let i = 0; i < plan.steps; i++) {
            const delta = maxScroll * (0.2 + Math.random() * 0.5);
            pos = Math.min(pos + delta, maxScroll);
            target.scrollTop = pos;
            scrollSteps++;
            // 步间等待基于滚动预算分摊的基数，带 ±30% 抖动，步间不相等
            const stepWait = Math.max(50, plan.stepWaitBase * (0.7 + Math.random() * 0.6));
            await sleep(stepWait);
          }
          // 允许一次小幅回滚（模拟回看）
          if (scrollSteps >= 2 && Math.random() < 0.4) {
            target.scrollTop = Math.max(0, pos - maxScroll * 0.1);
            await sleep(200 + Math.random() * 300);
          }
        }

        // 末尾停留：用剩余时长（不超出配置上限）
        const remaining = Math.max(0, totalMs - (Date.now() - t0));
        await sleep(remaining);

        sendResponse({
          success: true,
          mode: maxScroll > 5 ? 'scrolled' : 'stay',  // 无滚动空间 → 停留模式
          elapsedMs: Date.now() - t0,
          scrollSteps,
          target: scrollEl ? 'detail_container' : 'document',
        });
      })();
      return true;  // 异步 sendResponse
    }
    if (msg.type === 'GO_CHAT') {
      goChat(msg.job, msg.greeting, msg.cfg).then(r => sendResponse(r)).catch(e => sendResponse({ success: false, error: e.message }));
      return true;
    }
    if (msg.type === 'ESTABLISH_CONTACT') {
      reminderEvent.enabled = msg.testRecording === true;
      reminderEvent.seen = new Set();
      reminderEvent.jobId = msg.job?.id;
      establishContact(msg.job, msg).then(r => sendResponse({ ...r, reminderOpen: contactNavigationPending && !!findContactReminderButton() })).catch(e => sendResponse({ status: 'uncertain', reasonCode: 'unknown_failure', pause: true, userMessage: '当前结果无法确认，已停止以避免重复投递', error: e.message }));
      return true;
    }
  });
})();
