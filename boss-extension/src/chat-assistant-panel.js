(function (root) {
  function cardBrief(step,companyOnly) {
    const claims=step?.claims || [];
    const business=claims.filter(c=>['企业与业务','岗位与追问'].includes(c.category) && !c.note && c.quoted && c.source && c.text.length<=90);
    const lead=business.find(c=>c.category==='企业与业务') || business[0];
    const finding=lead ? '摘录线索 ['+lead.source+'] · '+lead.text+'（原文待核实）' : '暂无摘录直接支持的简短业务或岗位信息，详见报告。';
    const gaps=(step?.unknown || '').split(/[；;。！？\n]/).map(t=>t.replace(/^\s*(?:\d+[、.．)]|[（(]\d+[）)])?\s*/,'').trim()).filter(t=>t && t.length<=54);
    const key=gaps.find(t=>/签约|合同|岗位|用工|驻场|出差/.test(t)) || gaps[0];
    const conflict=claims.find(c=>c.note==='存在冲突');
    const question=conflict ? '存在冲突 · '+(conflict.subject || '相关说法')+'，请核对报告中的不同口径。'
      : '待确认 · '+(companyOnly ? '当前岗位尚未查询' : key || '本岗位具体条件仍需向招聘方确认');
    return {finding,question};
  }

  function mount(host, adapter) {
    const shadow = host.attachShadow({ mode: 'open' });
    const jobPage = !!adapter.jobPage;
    const settingsMode = adapter.settings === true;
    shadow.innerHTML = `<style>
      :host{display:block;flex:none;min-width:0;font:13px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;color:#202124}
      *{box-sizing:border-box}[hidden]{display:none!important}
      .shell{background:#fff;border-bottom:1px solid #dadce0}.toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px}.toolbar strong{flex:1;min-width:130px;font-weight:500}
      .body{padding:0 12px 12px}p{margin:6px 0;overflow-wrap:anywhere}button,select,textarea{font:inherit}
      button{border:1px solid #bdc1c6;background:#fff;color:#174ea6;border-radius:5px;padding:5px 9px;cursor:pointer;min-height:32px}button:disabled{color:#5f6368;cursor:default;background:#f1f3f4}
      button:focus-visible,textarea:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid #1a73e8;outline-offset:2px}
      textarea,select{width:100%;border:1px solid #9aa0a6;border-radius:4px;padding:7px;color:#202124;background:#fff}textarea{resize:vertical;min-height:65px}.row{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.row>*{max-width:100%}
      .muted{color:#5f6368;font-size:12px}.notice{color:#8a4200}label{display:block;margin:6px 0}input{vertical-align:middle}
      summary{cursor:pointer;padding:8px 0;color:#3c4043}.draft{white-space:pre-wrap;max-height:180px;overflow:auto}.status{padding:0 12px}.settings .body{padding:4px 0}.settings{border:0}
      .identity{display:none;padding-bottom:10px;border-bottom:1px solid #e8eaed;margin-bottom:12px}.identity p{margin:3px 0}
      .company-profile{border-top:1px solid #dadce0;background:#fff;padding:12px;overflow-wrap:anywhere}.company-profile p{white-space:pre-wrap}.company-profile a{color:#174ea6}.company-profile button{max-width:100%}
      :host([data-layout]) .shell{border:1px solid #dce6ef;border-radius:14px;overflow:hidden}
      :host([data-layout]) .toolbar{padding:12px}
      :host([data-layout]) .toolbar strong{min-width:0;font-weight:600;color:#203550}
      :host([data-layout]) #toggle{display:none}
      :host([data-layout]) #generate,:host([data-layout]) #place{background:#edf3ff;color:#2157d8;border-color:#c7d9ff}
      #panes{max-height:var(--room);overflow:auto;scrollbar-width:thin}
      #shortcuts{background:#fff;border:1px solid #dce6ef;border-radius:14px;padding:2px 12px;margin-bottom:10px}
      #shortcuts button{display:flex;align-items:center;justify-content:space-between;width:100%;padding:11px 0;gap:4px;min-height:43px;border:0;font-weight:600;color:#19324c}
      #shortcuts button+button{border-top:1px solid #e9eef4}
      #shortcuts small{font-weight:400;color:#187669;font-size:11px}
      #shortcuts button[aria-expanded=true]{color:#2157d8}
      :host([data-layout="tight"]) #panes{max-height:calc(var(--room) - 104px)}
      :host([data-layout="floating"]) #shortcuts{padding:0;background:none;border:none}
      :host([data-layout="floating"]) #shortcuts button{justify-content:center;margin-bottom:7px;border-radius:10px;border:1px solid #c9dbfb;font-size:12px}
      :host([data-layout="floating"]) #shortcuts button[aria-expanded=true]{background:#2157d8;color:white}
      :host([data-layout="floating"]) #shortcuts small{display:none}
      :host([data-layout="floating"]) #panes{position:absolute;right:68px;top:0;width:min(336px,calc(100vw - 90px));border-radius:14px;background:white;box-shadow:0 8px 30px #16294224}
      :host([data-layout]) #panes:not([data-show="both"]) .shell:not([hidden]){margin:0}
      :host([data-layout]) #panes[data-show="research"] .shell,:host([data-layout]) #panes[data-show="comm"] :is(#researchCard,.company-profile){display:none}
      :host([data-layout]) #panes:not([data-show="both"]) #researchCard{margin-top:0}
      :host([data-layout]) #supplement summary{color:#2157d8}
      :host([data-layout]) #draft{background:#f2f6fe;border-radius:8px;padding:8px;overflow:auto}
      :host([data-layout]) #status{padding-bottom:7px}
      #researchCard{margin-top:8px;border:1px solid #dbe3ed;border-radius:10px;background:white;overflow-wrap:anywhere}
      #researchCard>summary{padding:10px 12px;font-size:14px}#researchStage{color:#1558b5;font-size:12px}
      .researchBody{padding:0 12px 10px}#researchCompany{display:block;width:100%;margin:4px 0;padding:6px 8px;font:inherit;border:1px solid #c3d0e0;border-radius:6px}
      #researchStart{background:#1967d2;color:white;border-color:transparent;width:100%}#researchStart:disabled{background:#e8eef6;color:#506079}
      #researchCard.ready>summary{padding:6px 10px}
      .ready .researchBody{padding:0 10px 8px}
      .ready .researchIntro,.ready #researchCompanyLabel{display:none}
      #researchName{display:flex;gap:8px;align-items:baseline;justify-content:space-between}
      #researchName strong{font-size:14px;overflow-wrap:anywhere;min-width:0}
      #researchCard{position:relative}
      #researchCard.ready:not([open]) #researchStage{display:inline}
      #researchCard.ready[open] #researchStage{display:none}
      #researchCard.ready[open] #researchStart{position:absolute;right:12px;top:5px;color:#2056d7;background:none;border:0;padding:2px}
      #researchCard.ready[open] #researchStart:disabled{color:#526989}
      #researchCard #researchEdit{display:block}
      #researchCard .researchIntro{padding:6px 0;font-size:12px;color:#536478}
      .researchIntro b{display:block;color:#243858;margin-top:6px;font-size:13px}
      .researchIntro b:before{content:'◇';margin-right:7px;color:#285be7}
      #researchJob,#researchFee,#researchOrigin,#researchStatus{font-size:12px;color:#536478;margin:3px 0}
      #researchFee{display:block;text-align:center}
      #researchCard.ready #researchFee{display:none}
      #researchCard.ready #researchResult{margin-top:8px;padding-top:7px;border-top:1px solid #e4ebf6}

      #researchStatus:empty{display:none}
      #researchReturn{width:100%;background:#285be7;color:white}
      .company-profile #companyRead{padding:0;background:none;border:0;color:#2056d7}
      #researchDialog .researchFact:focus{outline:2px solid #1967d2}
      #researchDialog header>div{min-width:0;overflow-wrap:anywhere}
      #researchDialog footer button{flex-shrink:0}
      .ready .researchHead label{margin:0;display:flex;align-items:center;gap:3px;min-width:0}
      .ready #researchCompany{font-weight:600;border-color:transparent;margin:0;padding:2px 0;min-width:0}
      .ready #researchCompany:focus{outline:2px solid #1967d2}
      .ready #researchEdit{cursor:text}
      .ready #researchJob{margin:0;font-size:12px;color:#536476}
      .ready #researchStart{grid-area:1/2;width:auto;color:#174ea6;background:white;border-color:#c4d4e8;min-height:26px;padding:2px 7px;font-size:12px}
      .ready #researchStart:disabled{color:#637791;background:#f3f6f9}
      .ready #researchFee{text-align:right}
      .ready #researchStatus{font-size:12px;margin:1px 0}
      .ready #researchStatus:empty{display:none}
      .ready #researchResult p{margin:4px 0}
      #researchAsk{background:#eef5ff;padding:10px;border-radius:8px;margin:10px 0}#researchAsk strong{font-size:12px;color:#174ea6}
      :host(#boss-job-research) .ready #researchJob{display:none}
      :host(#boss-job-research) .ready #researchOrigin{margin:0}
      :host(#boss-job-research) .ready #researchFrom{font-size:11px}
      :host(#boss-job-research) .ready #researchStatus{font-size:11px;margin:0}
      #researchResult summary{font-weight:600;color:#174ea6;border-top:1px solid #e8eaed}
      #researchResult a{color:#1558b5}.researchFact{margin:0 0 10px;border-left:2px solid #d5e5fa;padding-left:8px}.researchFact:focus{outline:2px solid #1967d2}
      @media(max-width:520px){.toolbar{padding:8px;gap:6px}.body{padding:0 8px 10px}}
      #researchCard{background:linear-gradient(155deg,#f1f6ff,white 44%);border-color:#c9dbfb;box-shadow:0 3px 12px #24498009;border-radius:14px}
      #researchCard>summary{color:#162943;padding:12px;font-weight:600}
      #researchCard>summary strong:before{content:"➤";display:inline-block;background:#285be7;color:white;border-radius:7px;padding:1px 5px;margin-right:7px;transform:rotate(-24deg)}
      #researchStage{float:right;font-weight:500}
      #researchCompany{font-weight:600;color:#162943}
      #researchOrigin{font-size:12px;color:#536478;display:flex;justify-content:space-between;align-items:center;gap:6px}
      #researchCard button.link,#researchDialog nav button{color:#2056d7;background:none;border:none;min-height:25px;padding:2px 0;white-space:nowrap}
      #researchStart,#researchPlace{background:#285be7;color:white;border-radius:7px;padding:7px 10px}
      .ready #researchStart{padding:2px 6px}
      #researchActions{text-align:center;margin-top:10px}
      #researchActions #reportOpen{display:block;width:100%;background:#265be3;color:white;border:0;border-radius:8px;font-weight:600;min-height:38px}
      #researchToggle{margin-top:6px}
      #researchResult .notice{color:#935415;background:#fff7ea;padding:6px;border-radius:6px}
      #researchDialog #researchReturn{width:auto;flex:none}
      #researchDialog footer p{margin:0}
      @media(max-height:520px){#researchDialog header,#researchDialog footer{padding:5px 12px}#researchDialog nav{padding-top:3px}}
      #researchResult{color:#25364d}
      #researchDialog{padding:0;border:0;border-radius:16px;width:min(850px,94vw);height:min(720px,90dvh);max-width:94vw;max-height:90dvh;overflow:hidden;color:#20314a;box-shadow:0 18px 70px #182c4b33;font:14px/1.65 "Microsoft YaHei",sans-serif}
      #researchDialog[open]{display:flex;flex-direction:column}
      #researchDialog nav,#researchDialog header,#researchDialog footer{flex:none}
      #researchDialog::backdrop{background:#16294277}
      #researchDialog header,#researchDialog footer{padding:16px 22px;background:#f5f8ff;display:flex;justify-content:space-between;align-items:center;gap:8px}
      #researchDialog nav{display:flex;gap:18px;padding:10px 22px 0;overflow:auto;border-bottom:1px solid #e6ebf3}
      #researchDialog nav button{color:#475970;padding-bottom:9px;border-bottom:3px solid transparent}
      #researchDialog nav button[aria-pressed=true]{color:#2056d7;border-color:#2056d7;font-weight:bold}
      #reportMain{padding:16px 22px;flex:1;min-height:0;overflow:auto;overflow-wrap:anywhere}
      #reportMain .researchFact{padding:8px 12px;border-color:#ccdefe}
      #reportMain a{color:#2056d7}
      #reportMain .notice{padding:9px;background:#fff6e7;border-radius:7px}
      #reportMain>details>summary{list-style:none;color:#172e4d;font-weight:bold;cursor:default}
      @media(max-width:520px){#researchDialog header,#researchDialog footer,#reportMain{padding:10px 12px}#researchDialog nav{gap:12px;padding-left:12px;flex-wrap:wrap}}
    </style><div id="shortcuts" hidden><button id="quickComm" type="button">AI 沟通<small id="commState"></small></button><button id="quickResearch" type="button">公司背调<small id="checkState"></small></button></div>
    <div id="panes"><section ${jobPage ? 'hidden' : ''} class="shell ${settingsMode ? 'settings' : ''}">
      <div class="toolbar" ${settingsMode ? 'hidden' : ''}><strong id="summary">AI 沟通 · 正在读取</strong><button id="toggle" type="button" aria-expanded="false" aria-controls="body">展开</button></div>
      <p id="status" class="notice status" role="status" aria-live="polite" hidden></p>
      <div class="body" id="body" ${settingsMode ? '' : 'hidden'}>
        <div class="row" ${settingsMode ? 'hidden' : ''}><button id="generate" type="button">生成回复</button><button id="control" type="button">暂停</button></div>
        <div class="identity"><p id="contact"></p><p id="position" class="muted"></p></div>
        <div id="draftBox" hidden><button type="button" id="foldDraft" aria-expanded="true" aria-controls="draftContent">收起草稿</button><div id="draftContent"><p id="draft" class="draft"></p><div id="fillRow" class="row"><button id="place" type="button" disabled>放入输入框</button></div><p class="muted">生成和填入不会发送。</p></div></div>
        <div id="material" ${settingsMode ? '' : 'hidden'}>
          <p id="bound"></p>
          <div class="row"><button id="current" type="button">使用已导入简历</button><button id="load" type="button">选择桌面端简历</button></div>
          <div id="chooser" hidden><label>本会话回复素材<select id="resumes"><option value="">请选择一份简历</option></select></label><p id="preview" class="muted"></p><div class="row"><button id="recommend" type="button">AI 推荐版本</button><button id="bind" type="button">用于本会话</button></div></div>
          <p class="muted">用于生成回复，不会发送附件。</p>
        </div>
        <details id="supplement"><summary>${settingsMode ? '补充说明' : '补充回复要求'}</summary>
          <label for="fact">补充这次沟通需要的真实信息</label><textarea id="fact" maxlength="2000" placeholder="例如：可以短期出差，具体时间需要提前沟通。"></textarea>
          <label ${settingsMode ? '' : 'hidden'}><input type="checkbox" id="remember"> 同时记入桌面端，供以后使用</label>
          <button id="clearFact" type="button" ${settingsMode ? 'hidden' : ''}>清空</button> <button id="save" type="button">保存说明</button><div id="facts"></div>
        </details>
        <p id="notice" class="notice" role="status" aria-live="polite" hidden></p>
      </div>
    </section><details id="researchCard" ${settingsMode || !adapter.researchContext ? 'hidden' : 'open'}>
      <summary><strong>AI 公司背调</strong> <span id="researchStage"></span></summary>
      <div class="researchBody">
        <div class="researchHead">
          <div id="researchName"><strong id="researchLabel"></strong><button class="link" id="researchEdit" type="button">修正</button></div>
          <input hidden id="researchCompany" aria-label="公开公司名" maxlength="120" autocomplete="off" placeholder="请补充公开公司名称">
          <p id="researchJob"></p>
          <div id="researchOrigin"><span id="researchFrom"></span><button id="researchBasis" class="link" type="button">查看依据</button></div>
          <div class="researchIntro" ${jobPage ? '' : 'hidden'}><b>查清公司主体</b>对照工商全称、主营业务和人员规模<b>了解用工情况</b>区分员工反馈与可核实的公开信息<b>准备岗位追问</b>梳理工作内容、出差和驻场安排</div>
          <button type="button" id="researchStart" disabled>开始 AI 背调</button>
          <span id="researchFee">DeepSeek 两步联网可能收费 · 不上传聊天和简历</span>
        </div>
        <p id="researchStatus" class="notice" role="status"></p>
        <div id="researchAsk" hidden>
          <strong id="researchTopics"></strong><p id="researchQuestion"></p>
          <div class="row"><button type="button" id="researchNext">换一条</button><button type="button" id="researchCopy">复制</button><button type="button" id="researchPlace">放入输入框</button></div>
          <span id="researchAction" class="muted" role="status"></span>
        </div>
        <div id="researchResult"></div>
        <dialog id="researchDialog"><header><div><strong id="reportCompany"></strong><div class="muted" id="reportDate"></div></div><button type="button" id="reportClose" aria-label="关闭报告">×</button></header>
          <nav id="reportTabs"></nav><div id="reportMain"></div>
          <footer><span class="muted">平台展示公司不等同于实际签约单位</span><button type="button" id="reportAsk">查看追问</button></footer>
        </dialog>
      </div>
    </details><section class="company-profile" ${settingsMode || !adapter.companyContext ? 'hidden' : ''} aria-label="BOSS 公司资料">
      <button id="companyRead" type="button">查看 BOSS 公司资料</button>
      <p id="companyStatus" role="status" aria-live="polite" class="muted">按需读取平台资料并由 AI 整理，不代表外网调查或工商核验。</p>
      <div id="companyFacts"></div><div id="companyAdvice"></div>
    </section></div>`;
    const $ = id => shadow.getElementById(id);
    let activeId = '', state = null, paused = false, ticket = 0, busyId = '', operation = 0, lastSignature = '', candidates = [];
    const edits = new Map();
    let companyBusy = false, companyTicket = 0, companySignature = '';
    const companyKey = context => JSON.stringify([context?.conversationId, context?.jobId, context?.companyName]);
    function refreshCompany() {
      if (!adapter.companyContext) return;
      const context = adapter.companyContext(), key = companyKey(context);
      if (key === companySignature) return;
      companySignature = key; companyTicket++; companyBusy = false;
      $('companyFacts').replaceChildren(); $('companyAdvice').replaceChildren();
      $('companyRead').disabled = !context.companyName;
      $('companyStatus').textContent = context.companyName ? '按需读取平台资料并由 AI 整理，不代表外网调查或工商核验。' : '请先选中有公司信息的会话。';
    }
    $('companyRead').onclick = async () => {
      if (!adapter.companyContext || companyBusy) return;
      refreshCompany();
      const context = adapter.companyContext(), key = companyKey(context), op = ++companyTicket;
      const current = () => op === companyTicket && companyKey(adapter.companyContext()) === key;
      companyBusy = true; $('companyRead').disabled = true;
      $('companyFacts').replaceChildren(); $('companyAdvice').replaceChildren();
      $('companyStatus').textContent = '正在独立 BOSS 标签页读取公司资料…';
      try {
        const read = await adapter.request({ type: 'BOSS_COMPANY_PROFILE', action: 'read', context });
        if (!current()) return;
        if (!read?.ok) throw new Error(read?.error || '未取得公司资料');
        const profile = read.profile;
        const source = new URL(profile.source);
        if (source.protocol !== 'https:' || !['www.zhipin.com', 'm.zhipin.com', 'zhipin.com'].includes(source.hostname) || source.username || source.password || source.port || !/^\/(gongsi|companys)\/[^/]+\.html$/.test(source.pathname)) throw new Error('公司资料来源无效');
        $('companyFacts').append(el('strong', 'BOSS 平台资料'));
        for (const [field, label] of Object.entries({ description: '公司介绍', industry: '行业', scale: '规模', location: '所在地', legalName: '主体全称（平台列示）' })) {
          $('companyFacts').append(el('p', `${label}：${profile.fields?.[field] || '未取得'}`));
        }
        const link = el('a', '查看 BOSS 公司来源'); link.href = source.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
        $('companyFacts').append(link, el('p', `读取时间：${profile.readAt}（非发布日期）`, 'muted'));
        $('companyAdvice').append(el('strong', 'AI 整理与建议（仅依据上述资料）'));
        $('companyStatus').textContent = '平台资料已读取，正在 AI 整理…';
        const organized = await adapter.request({ type: 'BOSS_COMPANY_PROFILE', action: 'summarize', profile });
        if (!current()) return;
        if (!organized?.ok) { $('companyStatus').textContent = '平台资料已保留；AI 整理未完成：' + (organized?.error || '未返回结果'); return; }
        $('companyAdvice').append(el('p', organized.summary));
        $('companyStatus').textContent = '已完成本次资料整理；仅依据 BOSS 平台展示内容。';
      } catch (error) { if (current()) $('companyStatus').textContent = error.message || '公司资料读取未完成'; }
      finally { if (op === companyTicket) { companyBusy = false; $('companyRead').disabled = false; } }
    };
    let layout = '', pane = '';
    function displayPane(next) {
      pane = next;
      $('panes').hidden = !next;
      $('panes').dataset.show = next;
      $('quickComm').setAttribute('aria-expanded', String(next==='comm'));
      $('quickResearch').setAttribute('aria-expanded', String(next==='research'));
      if (next==='research') $('researchCard').open=true;
      expand(true);
    }
    function setDocked(value) {
      if (layout!==value) {
        layout=value;
        $('shortcuts').hidden=value==='wide';
        displayPane(value==='wide'?'both':$('researchDialog').open?'research':'');
      }
    }
    $('quickComm').onclick=()=>displayPane(pane==='comm'?'':'comm');
    $('quickResearch').onclick=()=>displayPane(pane==='research'?'':'research');
    function expand(open) {
      $('body').hidden = !open && !settingsMode;
      $('toggle').textContent = open ? '收起' : '展开';
      $('toggle').setAttribute('aria-expanded', String(open));
    }
    function note(message) {
      $('notice').textContent = message || ''; $('notice').hidden = !message;
      if (message) expand(true);
    }
    function valid(id) { return id === activeId && adapter.context().conversationId === id; }
    async function request(action, extra = {}) {
      const id = activeId;
      if (!id || !valid(id)) throw new Error('会话已切换，请稍后再试');
      const response = await adapter.request({ type: 'CHAT_ASSISTANT', action, conversationId: id, ...extra });
      if (!response?.ok) throw new Error(response?.error || '聊天辅助暂不可用');
      if (!valid(id)) return null;
      return response;
    }
    function el(tag, value, className) {
      const node = document.createElement(tag); node.textContent = value || ''; if (className) node.className = className; return node;
    }
    function foldDraft(folded) {
      $('draftContent').hidden=folded;
      $('foldDraft').textContent=folded?'展开草稿':'收起草稿';
      $('foldDraft').setAttribute('aria-expanded',String(!folded));
    }
    $('foldDraft').onclick=()=>foldDraft(!$('draftContent').hidden);
    $('clearFact').onclick=()=>{
      $('fact').value='';
      edits.delete(activeId);
      $('fact').focus();
    };
    function paint(response) {
      if (!response || response.state.id !== activeId || (state && response.state.revision < state.revision)) return;
      const next=response.state.draft;
      if (!state || state.draft?.reply!==next?.reply || state.draft?.at!==next?.at || state.draft?.revision!==next?.revision) foldDraft(false);
      $('foldDraft').hidden=!next?.reply;
      state = response.state; paused = response.paused;
      if (busyId !== activeId) shadow.querySelectorAll('.shell button').forEach(button => { button.disabled = false; });
      const mode = adapter.mode ? adapter.mode() : 'draft';
      const modeLabel = mode === 'off' ? '已关闭' : mode === 'auto_routine' ? '自动回复' : '仅生成草稿';
      $('summary').textContent = `AI 沟通 · ${paused ? '本会话已暂停' : modeLabel}`;
      $('status').textContent = state.contextConflict ? '当前岗位信息存在冲突，请刷新聊天页后重试。' : paused ? response.reason || '本会话已暂停，可手动生成草稿。' : '';
      $('status').hidden = !$('status').textContent;
      $('control').textContent = paused ? '恢复' : '暂停';
      $('bound').textContent = state.resume ? `本会话使用：${state.resume.title}` : '默认使用扩展中已导入的简历和补充说明，无需再次确认。';
      if (state.recommendation) $('preview').textContent = `建议：${state.recommendation.title}。${state.recommendation.reason}`;
      $('facts').replaceChildren();
      for (const fact of state.facts) {
        const p = el('p', fact.text); const button = el('button', '本会话不再使用'); button.type = 'button';
        button.addEventListener('click', () => run(async () => { paint(await request('removeFact', { factId: fact.id })); note('本会话已撤回；如曾记入桌面端，需在桌面端单独修正。'); }));
        const label = fact.rememberStatus === 'saved' ? '已记入桌面端' : ['unknown', 'pending', 'requested'].includes(fact.rememberStatus) ? '当前会话已保存；桌面端保存未确认，请到桌面端检查，不会自动重试。' : '仅当前会话';
        p.append(el('small', ` · ${label}`, 'muted'), document.createTextNode(' '), button); $('facts').append(p);
      }
      $('draft').textContent = state.draft?.reply || state.draft?.reason || '';
      $('draftBox').hidden = settingsMode || !$('draft').textContent;
      $('fillRow').hidden = !state.draft?.reply;
      $('commState').textContent = paused ? '已暂停' : state.draft?.reply ? '有草稿' : modeLabel;
      $('place').disabled = !state.draft?.reply;
      $('generate').textContent = state.draft?.reply ? '重新生成' : '生成回复';
    }
    async function run(fn) {
      if (busyId === activeId) return;
      const id = activeId; busyId = id; const op = ++operation; const buttons = [...shadow.querySelectorAll('.shell button')]; const disabled = buttons.map(b => b.disabled); buttons.forEach(b => { b.disabled = true; });
      note('处理中…');
      try { await fn(); if (valid(id) && $('notice').textContent === '处理中…') note('已完成。'); }
      catch (error) { if (valid(id)) note(error.message || '操作失败，请重试'); }
      finally { if (op === operation) busyId = ''; if (valid(id)) { buttons.forEach((b, i) => { b.disabled = disabled[i]; }); $('place').disabled = !state?.draft?.reply; } }
    }
    $('toggle').onclick = () => { expand($('body').hidden); };
    $('control').onclick = () => run(async () => {
      const id = activeId; const result = await adapter.control(paused ? 'resume' : 'pause', id);
      if (!result?.ok) throw new Error(result?.error || '状态更新失败');
      if (valid(id)) paint(await request('status'));
    });
    $('current').onclick = () => run(async () => { paint(await request('bind', { resumeId: 'extension' })); });
    $('load').onclick = () => run(async () => {
      const response = await request('sources'); if (!response) return;
      candidates = response.sources; $('resumes').replaceChildren(el('option', '请选择一份简历')); $('resumes').firstChild.value = '';
      for (const candidate of candidates) { const option = el('option', candidate.title); option.value = candidate.id; $('resumes').append(option); }
      $('chooser').hidden = false; note(candidates.length ? '按岗位方向选择，并检查摘要；不会自动选择第一份。' : '桌面端暂无简历，可以使用已导入素材。');
    });
    $('resumes').onchange = () => { $('preview').textContent = candidates.find(c => c.id === $('resumes').value)?.preview || ''; };
    $('recommend').onclick = () => run(async () => { paint(await request('recommend')); });
    $('bind').onclick = () => run(async () => {
      const chosen = candidates.find(c => c.id === $('resumes').value); if (!chosen) throw new Error('请先选择一份简历');
      paint(await request('bind', { resumeId: chosen.id, version: chosen.version }));
    });
    $('fact').oninput = () => { edits.set(activeId, $('fact').value); };
    $('save').onclick = () => run(async () => {
      const response = await request('supplement', { text: $('fact').value, remember: $('remember').checked }); if (!response) return;
      edits.delete(activeId); $('fact').value = ''; $('remember').checked = false; paint(response);
      note('已补充。可以重新生成草稿；不会自动恢复回复。');
    });
    $('generate').onclick = () => run(async () => { paint(await request('draft')); });
    $('place').onclick = () => run(async () => { if (state?.draft?.reply) { await adapter.place(state.draft.reply, activeId, state.revision); note('已填入，检查后由你发送。'); } });

    // 私聊只在本面板内匹配话题，不进入查询消息或持久化报告。
    function localQuestions(unknown, hrText) {
      const topics = [
        [/出差|驻场|省内|周边/, '出差与驻场', '想再确认一下，通常多久出差一次，每次驻场多长时间？交通和住宿费用如何安排？'],
        [/补偿|待岗|撤场|项目结束/, '项目结束与补偿', '项目结束后如果没有合适的新项目，待岗期间如何安排？补偿按什么基数和年限计算？'],
        [/签约|合同|主体|社保|派遣/, '签约与社保', '这个岗位的劳动合同和社保分别由哪家公司办理？合同期限与项目周期是否一致？'],
        [/加班|双休|调休/, '工时安排', '团队最近一个月的加班频率怎样？调休或加班费按什么规则安排？'],
        [/试用|转正/, '试用期', '试用期的考核标准和转正流程方便再介绍一下吗？'],
        [/薪资|奖金|绩效/, '薪酬结构', '薪酬中固定和浮动部分各占多少？绩效依据和发放时间如何确定？'],
        [/团队|项目|职责|驻场/, '实际工作', '入职后主要负责哪个项目？团队规模、汇报对象和前期交付目标分别是什么？'],
      ];
      return topics.map(([pattern, title, text]) => ({title, text, mentioned:pattern.test(hrText), gap:pattern.test(unknown)}))
        .sort((a,b) => b.mentioned - a.mentioned || b.gap - a.gap);
    }

    function researchReport(report, companyOnly, openTab) {
      const box = el('div');
      const steps = report.steps;
      const latest = steps.filter(step => !step.error).at(-1);
      const group = (container, title) => {
        const block = el('details');
        block.append(el('summary', title)); container.append(block);
        return block;
      };
      const date = report.date ? new Date(report.date).toLocaleString() : '未知';
      if (!openTab) box.append(el('p', (companyOnly ? '仅复用同企业资料 · ' : '') + '查询于 ' + date, 'muted'));
      const targets = new Map();
      function evidence(step, label) {
        const line = el('p',label + step.summary);
        if (step.lead) {
          const jump = el('button','['+step.lead+']');
          jump.type = 'button';
          jump.onclick = () => {
            const entry = targets.get(step);
            openTab?.(step === latest ? '资料来源' : '核实变化');
            entry.section.open = true;
            entry.sources.open = true;
            entry.row.focus();
          };
          line.append(jump);
        }
        return line;
      }
      if (latest) {
        const summary = companyOnly ? '仅复用同企业公开资料，尚未查询此岗位。' : latest.summary || '未取得摘要';
        const unknown = latest.unknown || '岗位具体安排仍需向招聘方确认';
        const brief = unknown.replace(/（[^）]*）/g,'').split(/[；;]/).slice(0,2).join('；');
        box.append(companyOnly ? el('p',summary) : evidence(latest,''),el('p', '待确认 · ' + brief.slice(0,75)+(brief.length>75?'…':''), 'notice'));
        if (unknown!==brief || brief.length>75) group(box,'全部待确认问题').append(el('p',unknown));
      }

      function facts(container, step) {
        const sources = group(container, '资料来源');
        const rows = new Map();
        const claims = step.claims || [];
        (step.sources || []).forEach((source, index) => {
          const n = index + 1;
          if (companyOnly && !claims.some(c => c.source === n && ['企业与业务','主体候选'].includes(c.category))) return;
          const row = el('div', '', 'researchFact');
          row.tabIndex = -1;
          const name = '[' + n + '] ' + (source.title || '来源名称未知');
          if (/^https?:\/\//i.test(source.url)) {
            const link = el('a', name);
            link.href = source.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
            row.append(link);
          } else row.append(el('strong', name + ' · 无链接'));
          row.append(el('p', '发布：' + (source.date || '未知') + ' · 查询：' + (step.date ? new Date(step.date).toLocaleString() : date), 'muted'),
            el('p', source.snippet || '未返回可核对摘录'),
            el('p', '未取得可定位的原文证据。', 'muted'));
          rows.set(n, row); sources.append(row);
          if (n===step.lead) targets.set(step,{section:container,sources,row});
        });
        if (!rows.size) sources.append(el('p','没有可定位来源。'));
        for (const category of companyOnly ? ['主体候选','企业与业务'] : ['主体候选','企业与业务','员工反馈','岗位与追问']) {
          const items = claims.filter(c => c.category === category).sort((a,b)=>Number(b.quoted)-Number(a.quoted) || Number(!!b.source)-Number(!!a.source));
          if (category === '主体候选' && !items.length) continue;
          const block = group(container, category);
          block.open = category === '主体候选' || companyOnly;
          if (category === '员工反馈') block.append(el('p','个人经历仅代表该条反馈，不能推断整个公司。','muted'));
          if (!items.length) block.append(el('p','未查到可归属的资料，仍需确认。'));
          for (const claim of items) {
            const row = el('div', '', 'researchFact');
            row.append(el('strong', claim.subject || '主体待确认'),
              el('p', [claim.level || '待核实',claim.time || '时间未知',claim.scope || '范围未知'].join(' · '), 'muted'),
              el('p',claim.text));
            const target = rows.get(claim.source);
            if (target) {
              const button = el('button', '查看来源 [' + claim.source + ']');
              button.type = 'button';
              button.onclick = () => { openTab?.(step === latest ? '资料来源' : '核实变化'); sources.open = true; target.focus(); };
              row.append(button);
            } else row.append(el('p','缺少可定位来源','muted'));
            block.append(row);
          }
        }
        container.append(sources);
      }
      if (latest) facts(box, latest);
      if (!companyOnly && steps.length > 1) {
        const changes = group(box, '核实变化');
        if (report.complete && latest?.changes?.length) {
          changes.append(evidence(steps[0],'初步 · '),evidence(latest,'复查 · '));
          for (const text of latest.changes) changes.append(el('p', text));
          if (latest.hints?.length) {
            const hints = group(changes,'AI 提示 · 待核实');
            hints.append(el('p','以下为模型提出的变化，缺少逐项原文依据。','muted'));
            for (const text of latest.hints) hints.append(el('p',text));
          }
        } else changes.append(el('p', report.complete ? '未提供明确变化' : '第二步未完成'));
        const first = group(changes, '初步结果与依据');
        first.append(evidence(steps[0],''), el('p', steps[0].unknown, 'notice'));
        facts(first, steps[0]);
      }
      const usage = group(box, steps[0]?.error ? '失败请求的耗时与费用' : '两步耗时与费用');
      steps.forEach((s,i) => {
        const price = Number.isFinite(s.cost) ? '约 ¥' + (s.cost / 2).toFixed(4) + '–' + s.cost.toFixed(4) : '费用未知';
        usage.append(el('strong', (i ? '重点核实' : '初步背调') + ' · ' + (s.error || s.model || '模型未知')),
          el('p', (Number.isFinite(s.durationMs) ? (s.durationMs/1000).toFixed(2) + ' 秒' : '耗时未知') + ' · ' + price),
          el('p', '搜索计数 ' + (s.searches ?? '未知') + ' · 抓取计数 ' + (s.fetches ?? '未知') + '（不证明原文已核对）', 'muted'),
          el('p', 'Token 输入 ' + (s.input ?? '未知') + ' · 缓存命中 ' + (s.cached ?? '未知') + ' · 输出 ' + (s.output ?? '未知'), 'muted'));
      });
      usage.append(el('p','Flash 峰时每百万 Token 缓存命中、未命中、输出分别按 ¥0.04、¥2、¥8 估算，空闲时半价，工具不另收费。以实际账单为准。','muted'));
      return box;
    }
    function setupResearch() {
      let key = '', name = '', result = {}, requestId = 0, pending = false;
      let linkedName = false, editing = false, folded = true, dirty = false;
      let hr = '', questions = [], index = 0;
      const ask = $('researchAsk'), dialog = $('researchDialog');
      shadow.append(dialog);
      $('researchPlace').hidden = jobPage;
      $('researchPlace').textContent = '追加到输入框';
      $('reportClose').onclick = () => dialog.close();
      const reveal = () => {
        if (layout && layout!=='wide') displayPane('research');
        folded=false; ask.hidden=false; $('researchCard').open=true;
        $('researchToggle').textContent='收起追问'; ask.scrollIntoView({block:'nearest'});
      };
      dialog.onclose = () => {
        if (ask.parentNode===$('reportMain')) $('researchResult').append(ask);
        ask.hidden=jobPage || folded || !questions.length;
      };
      $('reportAsk').onclick = () => $('reportTabs').querySelector('[data-ask]')?.click();
      $('researchEdit').onclick = e => {
        if (!e.isTrusted || !current()) return;
        editing=!editing;
        render();
        if (editing) { $('researchCompany').focus(); $('researchCompany').select(); }
      };
      document.addEventListener('visibilitychange',()=>{if (!document.hidden) dirty=true;});
      chrome.storage.onChanged.addListener((changes,area)=>{
        if (area==='local' && Object.keys(changes).some(k=>k.startsWith('companyReport:'))) dirty=true;
      });
      $('researchBasis').onclick = () => adapter.researchContext().basis?.scrollIntoView({block:'center',behavior:'smooth'});
      let selectedTab = '企业与业务';
      function showReport(report, companyOnly) {
        const main = $('reportMain'), nav = $('reportTabs');
        const tabs = new Map();
        function select(label) {
          selectedTab = label;
          for (const [name,button] of tabs) button.setAttribute('aria-pressed',String(name===label));
          for (const node of main.children) node.hidden = node.dataset.tab !== label;
          main.scrollTop = 0;
        }
        const body = researchReport(report,companyOnly,select);
        main.replaceChildren(); nav.replaceChildren();
        for (const child of [...body.children]) {
          const label = child.querySelector('summary')?.textContent;
          child.dataset.tab = !label || ['主体候选','全部待确认问题'].includes(label) ? '企业与业务' : label;
          if (child.tagName==='DETAILS' && label!=='全部待确认问题') {
            child.open=true; child.firstChild.onclick=e=>e.preventDefault();
          }
          main.append(child);
        }
        ask.dataset.tab='岗位与追问';main.append(ask);
        for (const name of ['企业与业务','员工反馈','岗位与追问','核实变化','资料来源','两步耗时与费用']) {
          if (![...main.children].some(n=>n.dataset.tab===name)) continue;
          const button = el('button',name); button.type='button'; button.onclick=()=>select(name);
          if (name==='岗位与追问') button.dataset.ask='true';
          tabs.set(name,button);nav.append(button);
        }
        select(tabs.has(selectedTab)?selectedTab:'企业与业务');
        $('reportCompany').textContent=report.company;
        $('reportDate').textContent=[report.job,report.city,new Date(report.date).toLocaleString()].filter(Boolean).join(' · ');
        if (!dialog.open) dialog.showModal();
      }
      const identity = c => JSON.stringify([c.conversationId,c.companyId,c.company,c.jobId,c.job,c.city,c.registry]);
      const current = () => identity(adapter.researchContext()) === key;
      function paintQuestion() {
        const q = questions[index];
        $('researchTopics').textContent = q.mentioned ? 'HR 已提及相关话题 · ' + q.title + '（仅本机整理）'
          : (q.gap ? '公开资料待确认 · ' : '建议追问 · ') + q.title;
        $('researchQuestion').textContent = q.text;
        $('researchAction').textContent = '';
      }
      function updateQuestions() {
        const {report, companyOnly} = result;
        $('researchAsk').hidden = !report?.steps?.some(s => !s.error);
        if ($('researchAsk').hidden) {
          questions = [];
          for (const id of ['researchTopics','researchQuestion','researchAction']) $(id).textContent = '';
          return;
        }
        questions = localQuestions(companyOnly ? '' : report.steps.findLast(s => !s.error).unknown || '', hr);
        index = 0;
        paintQuestion();
        ask.hidden=dialog.open ? selectedTab!=='岗位与追问' : folded;
      }
      function render() {
        const {active,report,error,previous,companyOnly,saved} = result;
        const status = active ? (report && !report.complete && !companyOnly ? '初步结果 · 正在核实' : report ? '更新中 · 下方为已有结果' : '第一步 · 正在联网搜索')
          : error ? '未完成' : companyOnly ? '企业资料' : report?.complete ? '核实结束' : report ? '初步结果 · 核实未完成' : '';
        $('researchStage').textContent = status;
        $('checkState').textContent = active ? '查询中' : error ? '未完成' : report ? '本机报告' : '未查询';
        $('researchEdit').disabled = !!active;
        $('researchLabel').textContent=name || '待补充公司名称';
        $('researchEdit').textContent=editing?'完成':'修正';
        $('researchCompany').hidden=!editing && !!name;
        $('researchCard').classList.toggle('ready', !!report);
        const c = adapter.researchContext();
        $('researchJob').textContent = [c.job || report?.job || '岗位未知',c.city || report?.city || '城市未知',report?.date && new Date(report.date).toLocaleDateString()].filter(Boolean).join(' · ');
        const localLabel = jobPage && report?.date ? '本机报告 · '+new Date(report.date).toLocaleDateString() : '本机报告';
        $('researchStatus').textContent = [error, report && (result.saving ? '正在保存' : saved === false ? '保存失败，仅供本次查看' : saved ? (active ? status : localLabel)+' · 更新可能收费' : '')].filter(Boolean).join(' · ');
        $('researchStart').textContent = active ? '查询中…' : report && !companyOnly ? '更新背调' : '开始 AI 背调';
        $('researchStart').disabled = !!active || !name;
        const root = $('researchResult');
        root.replaceChildren();
        for (const candidate of result.candidates || []) {
          const old = el('details');
          old.append(el('summary','本机同名历史 · '+new Date(candidate.date).toLocaleString()+' · 身份未确认，展开查看'),researchReport(candidate,false));
          root.append(old);
        }
        if (result.failure) root.append(researchReport({date:result.failure.date,steps:[result.failure]},false));
        const from = linkedName ? '同岗位工商全称 · 本机报告' : name !== c.company ? '手动修正' : c.registry ? '职位页工商信息' : c.company ? (jobPage ? '职位页品牌 · 待确认' : '当前会话品牌') : '请补充公司名称';
        $('researchFrom').textContent = from;
        $('researchBasis').hidden = !c.basis;
        $('researchBasis').textContent = jobPage ? '查看依据' : '定位岗位';
        if (report) {
          const step=report.steps.findLast(s=>!s.error);
          if (result.brandOnly) root.append(el('strong','旧报告仅按品牌「'+report.company+'」查询，尚未核实当前工商主体。'));
          else if (report.company!==name) root.append(el('strong','本机报告 · '+report.company));
          const brief=cardBrief(step,companyOnly);
          root.append(el('p',brief.finding),el('p',brief.question,'notice'));
          const actions=el('div');actions.id='researchActions';
          const open=el('button',report.complete ? '查看完整报告 ›' : '查看初步结果 ›','link');
          open.id='reportOpen';open.onclick=()=>showReport(report,companyOnly);
          const toggle=el('button',folded?'建议追问':'收起追问','link');toggle.id='researchToggle';
          toggle.onclick=()=>{folded=!folded;ask.hidden=folded;toggle.textContent=ask.hidden?'建议追问':'收起追问';};
          actions.append(open);if (!jobPage) actions.append(toggle);root.append(actions);
          if (jobPage) {
            const back=el('button','去聊天追问');back.id='researchReturn';back.hidden=true;
            const note=el('p','如需沟通，请使用职位页原有入口。','muted');
            const foot=$('reportAsk').parentElement;
            foot.querySelector('#researchReturn')?.remove();
            foot.querySelector('p')?.remove();
            foot.append(back,note);
            const locate=async mode=>{
              const response=await adapter.request({type:'COMPANY_RESEARCH',returnChat:mode}).catch(()=>null);
              note.hidden=!!response?.ok; back.hidden=!note.hidden;
            };
            back.onclick=e=>{if(e.isTrusted && current()) locate('focus');};
            locate('check');
          }
        }
        if (dialog.open && report) showReport(report,companyOnly);
        else root.append(ask);
        if (previous && previous.id !== report?.id && !companyOnly) {
          const old = el('details');
          old.append(el('summary','上次完整报告'),researchReport(previous,false));
          root.append(old);
        }
        updateQuestions();
      }
      async function read(start, revisit = false) {
        const c = adapter.researchContext();
        if (identity(c) !== key || (!name && !revisit) || pending) return;
        const token = ++requestId;
        pending = true;
        $('researchStart').disabled = true;
        if (start) $('researchStage').textContent = '正在发起查询';
        try {
          const context = { initial:!result.report, company:linkedName ? c.company : name, revisit, originalCompany:c.company, job:c.job, city:c.city, companyId:linkedName || name === c.company ? c.companyId : '', jobId:c.jobId, registry:!!c.registry, unstable:c.unstable, conversationId:c.conversationId };
          const response = await adapter.request({type:'COMPANY_RESEARCH',start,context});
          if (token !== requestId || !current()) return;
          if (!response) throw new Error();
          if (response.correctedName && !editing && (revisit || linkedName || response.registry)) {
            linkedName = !!response.registry;
            name = response.correctedName;
            $('researchCompany').value = name;
          }
          if (linkedName && !response.correctedName && !response.active && !response.report) {
            linkedName=false; name=c.company || ''; $('researchCompany').value=name;
          }
          const changed = JSON.stringify(result) !== JSON.stringify(response);
          result = response;
          if (changed || start) render();
        } catch {
          if (token !== requestId || !current()) return;
          result = {...result,active:false,error:'无法读取背调进度，请重新打开会话查看。'};
          render();
        } finally {
          if (token === requestId) {
            if (!current()) key = '';
            pending = false;
            $('researchStart').disabled = !name || !!result.active;
          }
        }
      }
      function reset(company, revisit = false) {
        if (dialog.open) dialog.close();
        linkedName=false;
        if (revisit) {editing=false; folded=true;}
        selectedTab='企业与业务';
        name = company.trim(); requestId++; pending = false; result = {};
        render();
        if ((name || revisit) && (!jobPage || adapter.researchContext().jobId)) read(false, revisit);
      }
      $('researchCompany').oninput = e => {
        if (!e.isTrusted || !current()) return;
        reset(e.target.value);
      };
      $('researchStart').onclick = e => {
        if (e.isTrusted && !result.active && name === $('researchCompany').value.trim()) {editing=false; read(true);}
      };
      $('researchNext').onclick = e => {
        if (!e.isTrusted || !current() || !questions.length) return;
        index = (index + 1) % questions.length; paintQuestion();
      };
      async function act(e, copy) {
        const c = adapter.researchContext();
        if (!e.isTrusted || identity(c) !== key || !questions[index]) return;
        const q = questions[index];
        let feedback;
        try {
          if (copy) await navigator.clipboard.writeText(q.text);
          else await (adapter.placeQuestion || adapter.place)(q.text, c.conversationId, () => current() && questions[index] === q);
          feedback = copy ? '已复制' : '已放入输入框，请自行确认后发送。';
        } catch (error) {
          feedback = copy ? '复制失败，请选择问题文字复制。' : error.message || '未写入草稿';
        }
        if (current() && questions[index] === q) $('researchAction').textContent = feedback;
      }
      $('researchCopy').onclick = e => act(e,true);
      $('researchPlace').onclick = e => act(e,false);
      return Object.assign(() => {
        const c = adapter.researchContext();
        if (identity(c) !== key) {
          key = identity(c);
          hr = c.hrText || '';
          $('researchCompany').value = c.company || '';
          reset(c.company || '', true);
          return;
        }
        if (hr !== (c.hrText || '')) { hr = c.hrText || ''; updateQuestions(); }
        if (!pending && (result.active || dirty && !editing && !document.hidden)) {
          dirty=false; read(false,true);
        }
      }, {reveal});
    }
    const refreshResearch = !settingsMode && adapter.researchContext ? setupResearch() : null;

    async function refresh() {
      refreshCompany();
      refreshResearch?.();
      if (jobPage) return;
      const context = adapter.context();
      $('contact').textContent = [context.hrName, context.companyName].filter(Boolean).join(' · ');
      $('position').textContent = context.positionName || '尚未识别岗位';
      if (activeId !== context.conversationId) {
        if (activeId) edits.set(activeId, $('fact').value);
        activeId = context.conversationId; state = null; candidates = []; lastSignature = ''; ticket++;
        $('summary').textContent = 'AI 沟通 · 正在切换'; $('facts').replaceChildren(); $('draft').textContent = ''; $('draftBox').hidden=true; $('commState').textContent='切换中'; expand(!!layout); $('supplement').open = false;
        $('bound').textContent = ''; $('chooser').hidden = true; $('preview').textContent = ''; $('fact').value = edits.get(activeId) || ''; $('remember').checked = false; note('');
        paused = false; $('status').textContent = '正在读取当前会话…'; $('status').hidden = false;
        shadow.querySelectorAll('.shell button').forEach(button => { button.disabled = true; });
        $('place').disabled = true;
      }
      if (!context.conversationStable) { $('commState').textContent='待识别'; $('toggle').disabled=false; $('summary').textContent = 'AI 沟通 · 未识别会话'; $('status').textContent = '请在 BOSS 中选中聊天；若已选中，请刷新聊天页。'; $('status').hidden = false; return; }
      const signature = JSON.stringify([context, adapter.mode?.()]);
      if (signature === lastSignature) return;
      lastSignature = signature; const requestTicket = ++ticket; const id = activeId;
      try {
        const response = await adapter.request({ type: 'CHAT_ASSISTANT', action: 'context', ...context });
        if (requestTicket !== ticket || !valid(id)) return;
        if (!response?.ok) throw new Error(response?.error || '读取失败');
        paint(response);
      } catch (error) { if (requestTicket === ticket && valid(id)) { note(error.message); lastSignature = ''; } }
    }
    function update() { lastSignature = ''; return refresh(); }
    refresh();
    return { refresh, update, setDocked, showQuestion:()=>{if ($('researchToggle')) refreshResearch?.reveal();} };
  }
  function jobContext() {
    const jobId = location.pathname.match(/^\/job_detail\/([\w~-]+)\.html$/)?.[1];
    const top = document.querySelector('.job-banner');
    const job = top?.querySelector('h1')?.textContent.trim();
    if (!jobId || !job) return {};
    const canonical = document.querySelector('link[rel="canonical"]')?.href.match(/\/job_detail\/([\w~-]+)\.html/)?.[1];
    if (canonical && canonical!==jobId) return {};
    const detail = document.querySelector('.job-detail');
    const rows = [...(detail?.querySelectorAll('.business-info-box .company-name') || [])]
      .filter(el=>!el.closest('.more-job-section,.similar-job-list') && el.querySelector('span')?.textContent.trim()==='公司名称');
    const basis = rows.length===1 ? rows[0] : null;
    const full = basis?.textContent.replace(/^\s*公司名称\s*[:：]?\s*/,'').trim();
    const brand = document.querySelector('.job-sider .sider-company .company-info a[href*="/gongsi/"]');
    const companyId = brand?.pathname.match(/^\/gongsi\/([\w~-]+)\.html$/)?.[1] || '';
    return {jobId,job,companyId,company:full || brand?.title || brand?.textContent.trim() || '',
      registry:!!full,basis:full ? basis : brand,city:top.querySelector('.text-city')?.textContent.trim() || ''};
  }

  if (typeof location!=='undefined' && /^\/job_detail\//.test(location.pathname) && window.top===window) {
    let host, panel;
    function refreshJob() {
      const sidebar = document.querySelector('.job-sider .sider-company');
      const anchor = innerWidth>760 && sidebar?.offsetWidth ? sidebar : document.querySelector('.job-banner');
      const overlay=document.getElementById('boss-delivery-overlay-host');
      if (!anchor || !jobContext().jobId) {
        overlay?.style.removeProperty('--chat-limit');
        host?.remove();panel?.refresh();return;
      }
      if (!host) {
        host=document.createElement('section');
        host.id='boss-job-research';
        host.style.cssText='clear:both;text-align:left;max-width:100%;margin:10px auto';
        panel=mount(host,{jobPage:true,researchContext:jobContext,request:msg=>chrome.runtime.sendMessage(msg)});
      }
      if (anchor.nextElementSibling!==host) anchor.after(host);
      const room=innerWidth-host.getBoundingClientRect().right;
      if (room>=222) overlay?.style.setProperty('--chat-limit',(room-24)+'px');
      else overlay?.style.removeProperty('--chat-limit');
      panel.refresh();
    }
    refreshJob();
    setInterval(refreshJob,800);
  }
  root.ChatAssistantPanel = { mount };
  if (typeof module !== 'undefined') module.exports = { mount, cardBrief };
}(globalThis));
