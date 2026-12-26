(function () {
  'use strict';
  if (window.BossJobPageTools) return;
  const visible = node => node && node.getClientRects().length > 0;
  function readText(root, selectors) {
    return Array.from(root.querySelectorAll(selectors)).filter(visible).map(node => (node.innerText || node.textContent || '').trim()).find(Boolean) || '';
  }
  function readDetail(expected) {
    const candidates = Array.from(document.querySelectorAll('.job-sec-text, .job-desc, .job-description')).filter(visible);
    const body = candidates.find(node => JobDetails.validJD(node.innerText || node.textContent)) || candidates[0];
    if (!body) return null;
    const independent = /\/job_detail\/[^/]+\.html/.test(location.pathname);
    const scope = body.closest('.job-detail-box, .job-detail-container, .job-detail, .detail-content') || (independent ? document : null);
    if (!scope) return null;
    const detailLink = Array.from(scope.querySelectorAll('a[href*="/job_detail/"]')).find(visible)?.href;
    const canonical = independent ? location.href : detailLink;
    const selected = !canonical && Array.from(document.querySelectorAll('.job-card-box.active, .job-card-box.selected')).find(visible);
    const link = canonical || selected?.querySelector('a[href*="/job_detail/"]')?.href || '';
    const id = JobDetails.jobId(link);
    if (!id || (expected && JobDetails.jobId(expected) !== id)) return null;
    const headingScope = independent ? document.querySelector('.job-banner .info-primary, .job-banner') || scope : scope;
    const name = readText(headingScope, '.job-banner h1, .job-name, .job-title h1, h1');
    if (!name || (expected?.name && expected.name.trim() !== name)) return null;
    const job = JobDetails.normalize({ ...expected, id, name, link,
      company: readText(independent ? document : scope, independent ? '.sider-company .company-info .name, .sider-company .company-name' : '.company-name a, .company-name, .company-info .name') || expected?.company,
      salary: readText(headingScope, '.salary, .job-salary') || expected?.salary,
      location: readText(headingScope, '.job-area, .job-location, .text-city') || expected?.location,
      experience: readText(headingScope, '.job-experience, .text-experience') || expected?.experience,
      education: readText(headingScope, '.job-degree, .text-degree') || expected?.education,
      workConditions: Array.from((scope === document ? headingScope : scope).querySelectorAll('.job-work-time, .work-time, .job-benefits, .job-tags, .tag-list')).filter(visible).map(node => node.innerText || node.textContent).join('\n'),
      jdText: JobDetails.validJD(body.innerText || body.textContent) ? body.innerText || body.textContent : '' });
    return { job, scope: independent ? document.querySelector('.job-banner .info-primary, .job-banner, .job-detail-box') || body.parentElement : scope };
  }
  window.BossJobPageTools = { readDetail };
  let state = { views: {}, history: {}, checkpoints: {} }, timer, lastRead = '', refreshing = false;
  const badgeAttr = 'data-boss-job-status';
  function paint(root, id) {
    const labels = JobDetails.status(id, state.views, state.history, state.checkpoints);
    let badge = root.querySelector('[' + badgeAttr + ']');
    if (!labels.length) { badge?.remove(); return; }
    if (!badge) {
      badge = document.createElement('span'); badge.setAttribute(badgeAttr, '');
      badge.style.cssText = 'display:block;font-size:12px;line-height:1.7;color:#075e58;white-space:normal;';
      root.appendChild(badge);
    }
    const label = labels.join(' · ');
    if (badge.textContent !== label) badge.textContent = label;
  }
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const detail = readDetail();
      if (detail) {
        const fingerprint = detail.job.id + '|' + detail.job.jdText;
        if (JobDetails.validJD(detail.job.jdText) && fingerprint !== lastRead) {
          const response = await chrome.runtime.sendMessage({ type: 'RECORD_JOB_VIEW', job: detail.job });
          if (response?.ok && response.recorded) lastRead = fingerprint;
        }
      } else lastRead = '';
      const response = await chrome.runtime.sendMessage({ type: 'GET_JOB_PAGE_STATES' });
      if (response?.ok) state = response.data;
      for (const card of Array.from(document.querySelectorAll(SELECTORS.jobs.jobCard)).filter(visible)) {
        const link = card.querySelector('a[href*="/job_detail/"]');
        const id = JobDetails.jobId(link?.href || '');
        if (id) paint(card, id);
      }
      if (detail) {
        paint(detail.scope, detail.job.id);
        let button = detail.scope.querySelector('[data-boss-copy-job]');
        if (!button) {
          button = document.createElement('button'); button.type = 'button'; button.setAttribute('data-boss-copy-job', '');
          button.textContent = '复制岗位信息';
          button.style.cssText = 'display:inline-block;margin:8px 8px 8px 0;padding:6px 10px;border:1px solid #087f77;border-radius:4px;background:#fff;color:#075e58;cursor:pointer;';
          button.addEventListener('click', async event => {
            event.preventDefault(); event.stopPropagation();
            try {
              const current = readDetail();
              if (!current || current.scope !== button.parentElement) throw new Error('当前岗位详情尚未就绪');
              await navigator.clipboard.writeText(JobDetails.copyText(current.job));
              button.textContent = Object.values(current.job).some(value => !value) ? '已复制现有字段（缺项已省略）' : '已复制';
            } catch (error) { button.textContent = '复制失败：' + error.message; }
          });
          detail.scope.appendChild(button);
        }
      }
    } catch (_) { /* 扩展重载或页面离开只影响标签，不接触投递流程。 */ }
    finally { refreshing = false; }
  }
  function scheduleRefresh(records) {
    if (records?.every(record => record.target?.closest?.('[data-boss-job-status], [data-boss-copy-job]')
      || (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every(node => node.nodeType === 1 && (node.hasAttribute(badgeAttr) || node.hasAttribute('data-boss-copy-job')))))) return;
    clearTimeout(timer); timer = setTimeout(refresh, 250);
  }
  new MutationObserver(scheduleRefresh).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'href'] });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && ['jobViewsV1', 'deliveryHistoryV2', 'deliveryStepCheckpointsV1'].some(key => key in changes)) scheduleRefresh();
  });
  window.addEventListener('popstate', () => { lastRead = ''; scheduleRefresh(); });
  refresh();
})();
