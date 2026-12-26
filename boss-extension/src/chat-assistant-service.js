(function (root) {
  function create(deps) {
    const A = root.ChatAssistant;
    let writes = Promise.resolve();
    const serial = fn => { const next = writes.then(fn); writes = next.catch(() => {}); return next; };
    const keyOf = id => `chatAssistantV1:${encodeURIComponent(id)}`;
    function assertId(id) {
      if (!id || id === 'unknown' || id.startsWith('unstable:') || id.length > 800) throw new Error('暂时无法可靠识别此会话，请在 BOSS 中重新选中聊天后再试');
    }
    async function read(id) {
      assertId(id);
      await writes;
      const data = await deps.storage.get(keyOf(id));
      return data[keyOf(id)] || A.emptyState(id);
    }
    function change(id, fn) {
      assertId(id);
      return serial(async () => {
        const key = keyOf(id);
        const data = await deps.storage.get(key);
        const state = data[key] || A.emptyState(id);
        const result = await fn(state);
        await deps.storage.set({ [key]: state });
        return result === undefined ? state : result;
      });
    }
    function invalidate(id) {
      return change(id, state => { state.revision++; state.draft = null; state.updatedAt = Date.now(); });
    }
    function observe(id, input) { return change(id, state => A.observe(state, input)); }
    async function publish(id) {
      const state = await read(id);
      const control = await deps.control(id, 'status');
      return { ok: true, state: { ...state, card: A.jobCard(state) }, paused: control.paused, reason: control.pauseReason || '' };
    }
    async function remember(id, fact) {
      const reference = `chat-confirmation:${fact.id}`;
      try {
        const existing = await deps.desktop('/api/resume-evidence?includeArchived=true');
        const found = existing.some(item => item.sources?.some(s => s.reference === reference));
        if (!found) {
          // Record the attempt before POST: interrupted/uncertain requests never automatically retry.
          await change(id, state => { const item = state.facts.find(f => f.id === fact.id); if (item) item.rememberStatus = 'pending'; });
          await deps.desktop('/api/resume-evidence', { method: 'POST', body: JSON.stringify({
            section: 'projects', status: 'verified', scope: 'individual', sourcePath: reference,
            statement: fact.text, sources: [{ kind: 'user_confirmation', reference, excerpt: fact.text }],
            riskNotes: ['用户自行确认的项目补充；责任范围以原文为准，未经外部核验。'],
          }) });
        }
        await change(id, state => { const item = state.facts.find(f => f.id === fact.id); if (item) item.rememberStatus = 'saved'; });
      } catch (_) {
        await change(id, state => { const item = state.facts.find(f => f.id === fact.id); if (item) item.rememberStatus = 'unknown'; });
      }
    }
    async function handle(msg) {
      const id = String(msg.conversationId || '');
      assertId(id);
      if (msg.action === 'context') await observe(id, msg);
      else if (msg.action === 'sources') {
        const list = await deps.desktop('/api/resumes');
        return { ...(await publish(id)), sources: list.map(r => ({ id: String(r.id), title: A.text(r.title, 200), version: A.text(r.updatedAt, 100), preview: A.text(r.content, 350) })) };
      } else if (msg.action === 'recommend') {
        const state = await read(id);
        const list = await deps.desktop('/api/resumes');
        const candidates = list.map(r => ({ id: String(r.id), title: A.text(r.title, 200), version: A.text(r.updatedAt, 100), preview: A.text(r.content, 800) })).slice(0, 30);
        if (!candidates.length) throw new Error('桌面端暂无简历');
        const recommendation = await deps.recommend(state.context, candidates);
        const chosen = candidates.find(r => r.id === String(recommendation.id));
        if (!chosen) throw new Error('暂时无法给出可靠的版本建议，请根据岗位方向手动选择');
        await change(id, current => {
          if (!A.sameRequest(current, state.revision, state.latestMessageKey)) throw new Error('会话内容已变化，请重新获取建议');
          current.recommendation = { id: chosen.id, title: chosen.title, version: chosen.version, reason: A.text(recommendation.reason, 300) };
        });
      } else if (msg.action === 'bind') {
        if ((await read(id)).contextConflict) throw new Error('会话内岗位标识发生变化，暂不关联素材，请在 BOSS 中核对当前岗位');
        let item;
        if (msg.resumeId === 'extension') {
          const cfg = await deps.config();
          item = { id: 'extension', title: '扩展端已导入素材', content: cfg.resumeText, updatedAt: '' };
        } else {
          const list = await deps.desktop('/api/resumes');
          item = list.find(r => String(r.id) === String(msg.resumeId));
          if (!item || String(item.updatedAt || '') !== String(msg.version || '')) throw new Error('这份简历已更新或删除，请重新读取并确认');
        }
        const snapshot = A.resumeSnapshot(item);
        await change(id, state => { state.resume = snapshot; state.revision++; state.draft = null; });
      } else if (msg.action === 'supplement') {
        const value = A.text(msg.text, 2000);
        if (!value) throw new Error('请先补充一句真实经历');
        if (String(msg.text).length > 2000) throw new Error('请将这条补充控制在 2000 字以内');
        let fact;
        await change(id, state => {
          fact = state.facts.find(f => f.text === value);
          if (fact) return;
          if (state.facts.length >= 30) throw new Error('当前会话已有 30 条补充，请先撤回不再需要的内容');
          fact = { id: deps.uuid(), text: value, at: Date.now(), rememberStatus: msg.remember === true ? 'requested' : 'local' };
          state.facts.push(fact); state.revision++; state.draft = null;
        });
        if (msg.remember === true && fact.rememberStatus === 'requested') await remember(id, fact);
      } else if (msg.action === 'removeFact') {
        await change(id, state => { state.facts = state.facts.filter(f => f.id !== msg.factId); state.revision++; state.draft = null; });
      } else if (msg.action === 'draft') {
        const state = await read(id);
        if (state.contextConflict) throw new Error('当前会话出现不同岗位信息，请先在 BOSS 中核对后手动回复');
        if (!state.latestMessage) throw new Error('尚未取得 HR 消息，请先打开包含消息的聊天');
        const generated = await deps.generate(state);
        const grounding = A.validateGrounding(generated, A.sources(state, state.latestMessage));
        await change(id, current => {
          if (!A.sameRequest(current, state.revision, state.latestMessageKey)) throw new Error('消息或素材已变化，请根据最新内容重新生成');
          current.draft = { reply: grounding.missing ? '' : generated.reply, reason: grounding.ok ? '请检查后放入输入框' : grounding.reason, at: Date.now(), revision: current.revision };
        });
        if (grounding.missing) {
          await deps.control(id, 'pause', grounding.reason);
          if (deps.handoff) await deps.handoff(id, grounding.reason, state);
          await change(id, current => {
            if (current.latestMessageKey === state.latestMessageKey && current.revision <= state.revision + 1) {
              current.draft = { reply: '', reason: grounding.reason, at: Date.now(), revision: current.revision };
            }
          });
        }
      } else if (msg.action !== 'status') throw new Error('不支持的聊天辅助操作');
      return publish(id);
    }
    return { read, change, observe, invalidate, publish, handle };
  }
  root.ChatAssistantService = { create };
  if (typeof module !== 'undefined') module.exports = { create };
}(globalThis));
