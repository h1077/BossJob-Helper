(() => {
  'use strict';

  const HOST_ID = 'boss-delivery-overlay-host';
  const STORAGE_KEY = 'boss_delivery_overlay_state_v1';
  const FRAME_PATH = 'src/sidepanel.html?embedded=1';

  // An unpacked extension reload invalidates the old content-script world but leaves
  // its DOM (including this closed shadow root) mounted in the BOSS tab. When the
  // toolbar fallback injects us again, retire that stale shell instead of returning
  // early and trapping the user in an iframe that can no longer access chrome.*.
  const staleHost = document.getElementById(HOST_ID);
  if (staleHost) {
    staleHost.removeAttribute('id');
    staleHost.setAttribute('data-boss-extension-stale', 'true');
    staleHost.setAttribute('aria-hidden', 'true');
    staleHost.style.setProperty('display', 'none', 'important');
    staleHost.remove();
  }

  // OVERLAY_STATE_HELPERS_START
  function normalizeOverlayState(value) {
    return ['open', 'collapsed', 'closed'].includes(value) ? value : 'open';
  }

  function resolveOverlayActionState(value) {
    return normalizeOverlayState(value) === 'open' ? 'closed' : 'open';
  }
  // OVERLAY_STATE_HELPERS_END

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.setAttribute('data-boss-extension-ui', 'true');
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = `
    :host {
      all: initial;
      font-family: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
    }

    [hidden] { display: none !important; }

    .shell {
      position: fixed;
      inset: 0;
      z-index: 2147483000;
      pointer-events: none;
      color: #142848;
    }

    .panel, .launcher {
      position: absolute;
      right: 12px;
      bottom: 12px;
      border: 0;
      outline: 1px solid #d9e1ee;
      border-radius: 16px;
      background: white;
      box-shadow: 0 16px 58px #17305b26, 0 3px 12px #1028510e;
      pointer-events: auto;
    }

    .panel {
      top: 12px;
      display: flex;
      width: min(1120px, calc(100vw - 24px));
      margin-block: auto;
      overflow: hidden;
      border-radius: 15px;
      transition: width 180ms cubic-bezier(.22, 1, .36, 1);
    }

    .shell[data-state="collapsed"] .panel {
      top: auto;
      width: min(344px, calc(100vw - 32px));
      max-width: var(--chat-limit, 100vw);
      height: 96px;
      border-radius: 16px;
    }

    .panel-body {
      position: relative;
      min-width: 0;
      flex: 1 1 auto;
      background: #f5f7fa;
    }

    .frame-status {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      color: #62728a;
      font-size: 13px;
      pointer-events: none;
    }

    .panel-body.is-ready .frame-status { display: none; }

    iframe {
      display: block;
      width: 100%;
      height: 100%;
      border: 0;
      background: #f5f7fa;
    }

    .launcher {
      display: flex;
      align-items: center;
      gap: 9px;
      padding: 13px 15px;
      font-size: 14px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
      color: inherit;
    }

    .launcher svg {
      padding: 5px;
      background: linear-gradient(142deg, #5485ff, #2455df 75%);
      border-radius: 9px;
    }
    .launcher:hover { background: #f3f7fe; }
    .launcher:focus-visible { outline: 2px solid #2455df; }

    @media (max-height: 800px) {
      .panel { top: 6px; bottom: 6px; }
    }
    @media (max-width: 500px) {
      .shell[data-state="open"] .panel {
        inset: 0;
        width: 100vw;
        max-height: none;
        border-radius: 0;
      }
      .shell[data-state="collapsed"] .panel, .launcher { right: 10px; bottom: 10px; }
    }
    .shell[data-state="collapsed"] .panel, .launcher { bottom: var(--chat-inset, 12px); }
    @media (prefers-reduced-motion: reduce) {
      .panel { transition: none; }
    }
  `;

  const shell = document.createElement('div');
  shell.className = 'shell';
  shell.dataset.state = 'open';

  const panel = document.createElement('section');
  panel.className = 'panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Boss海投助手');

  const panelBody = document.createElement('div');
  panelBody.id = 'boss-delivery-overlay-content';
  panelBody.className = 'panel-body';
  const frameStatus = document.createElement('div');
  frameStatus.className = 'frame-status';
  frameStatus.setAttribute('role', 'status');
  frameStatus.textContent = '正在载入助手…';
  const frame = document.createElement('iframe');
  frame.title = 'Boss海投助手操作面板';
  frame.setAttribute('allow', 'clipboard-write');
  panelBody.append(frameStatus, frame);
  panel.append(panelBody);

  const launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.className = 'launcher';
  launcher.setAttribute('aria-label', '打开 Boss海投助手');
  const logo = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  logo.setAttribute('viewBox', '0 0 24 24');
  logo.setAttribute('width', '20');
  logo.setAttribute('height', '20');
  const plane = document.createElementNS(logo.namespaceURI, 'path');
  plane.setAttribute('d', 'M21 3 3 10l7 3 3 8 8-18ZM10 13 21 3');
  plane.setAttribute('stroke', 'white');
  plane.setAttribute('stroke-width', '2');
  plane.setAttribute('fill', 'none');
  logo.append(plane);
  launcher.append(logo, 'Boss海投助手');

  shell.append(panel, launcher);
  shadow.append(style, shell);
  document.documentElement.appendChild(host);

  let currentState = 'open';
  let frameInitialized = false;

  const extensionOrigin = new URL(chrome.runtime.getURL(FRAME_PATH)).origin;

  function syncLayout() {
    if (currentState === 'closed' || !panelBody.classList.contains('is-ready')) return;
    frame.contentWindow.postMessage({
      type: 'boss-panel-ui',
      action: currentState,
    }, extensionOrigin);
  }

  let recording = false;
  function observe(event, manual) {
    if (!recording) return;
    try { chrome.runtime.sendMessage({type:'TEST_RECORD',event,manual}).catch(() => {}); } catch {}
  }

  function renderState(value) {
    currentState = normalizeOverlayState(value);
    shell.dataset.state = currentState;
    panel.hidden = currentState === 'closed';
    launcher.hidden = !panel.hidden;
    if (!panel.hidden && !frameInitialized) {
      frameInitialized = true;
      frame.src = chrome.runtime.getURL(FRAME_PATH);
    }
    syncLayout();
  }

  async function setState(value) {
    const next = normalizeOverlayState(value);
    observe(next, true);
    renderState(next);
    await chrome.storage.local.set({ [STORAGE_KEY]: next }).catch(() => {});
  }

  launcher.addEventListener('click', () => setState('open'));
  frame.addEventListener('load', () => {
    if (!frameInitialized) return;
    panelBody.classList.add('is-ready');
    syncLayout();
  });

  // Only exchange layout controls. Task details and controls stay inside the extension.
  window.addEventListener('message', event => {
    if (event.origin !== extensionOrigin || event.source !== frame.contentWindow) return;
    if (event.data?.type !== 'boss-panel-ui') return;
    const { action } = event.data;
    if (action === 'collapse') setState('collapsed');
    else if (action === 'expand') setState('open');
    else if (action === 'hide') setState('closed');
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'TEST_SWITCH') { switchRecording(message.active); return; }
    if (message?.type === 'TOGGLE_BOSS_OVERLAY') {
      setState(resolveOverlayActionState(currentState)).then(() => sendResponse({ ok: true, state: currentState }));
      return true;
    }
    if (message?.type === 'OPEN_BOSS_OVERLAY') {
      setState('open').then(() => sendResponse({ ok: true, state: currentState }));
      return true;
    }
    if (message?.type === 'GET_BOSS_OVERLAY_STATE') {
      sendResponse({ ok: true, state: currentState });
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[STORAGE_KEY]) {
      renderState(changes[STORAGE_KEY].newValue);
    }
  });

  function observeClick(e) {
    const el = e.target;
    if (!(el instanceof Element) || el === host) return;
    const action = el.closest('.op-btn-chat,.btn-startchat') ? 'contactClick'
      : el.closest('.user-list-content .friend-content,.user-list-content li,.user-item') ? 'conversationClick'
      : el.closest('.btn-sendimg') ? 'imageClick'
      : el.closest('.btn-send') ? 'sendClick'
      : el.closest('.toolbar-btn') ? 'toolbarClick'
      : el.closest('a[href*="/job_detail/"]') ? 'detailClick'
      : el.closest('.job-card-box,.job-card-wrapper,.job-card') ? 'jobClick' : '';
    if (action) observe(action,e.isTrusted);
  }
  function switchRecording(active) {
    recording = active === true;
    if (recording) document.addEventListener('click',observeClick,true);
    else document.removeEventListener('click',observeClick,true);
  }
  chrome.runtime.sendMessage({type:'TEST_RECORD', action:'status'}).then(reply => switchRecording(reply?.active)).catch(() => {});

  const keepMounted = new MutationObserver(() => {
    if (!document.documentElement.contains(host)) document.documentElement.appendChild(host);
  });
  keepMounted.observe(document.documentElement, { childList: true });

  chrome.storage.local.get(STORAGE_KEY)
    .then(stored => renderState(stored[STORAGE_KEY]))
    .catch(() => renderState('open'));
})();
