// Claude Code transcript JSONL. Works in a plain script tag and Node.js.
(function (root) {
  'use strict';
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  const identifier = value => typeof value === 'string' && value.trim() ? value : null;
  const isAssistant = row => row?.type === 'assistant' && row.message?.usage != null;
  function detect(text) {
    if (typeof text !== 'string') return false;
    for (const line of text.split('\n')) {
      if (!line.includes('assistant')) continue;
      try { if (isAssistant(JSON.parse(line.trim()))) return true; } catch { /* tolerate incomplete rows */ }
    }
    return false;
  }

  function usage(u) {
    const raw = u.input_tokens, output = u.output_tokens;
    const cached = u.cache_read_input_tokens ?? 0;
    let write = u.cache_creation_input_tokens;
    // The 5-minute and 1-hour components break down the aggregate. Never add both.
    if (write == null) {
      const short = u.cache_creation?.ephemeral_5m_input_tokens ?? 0;
      const long = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
      if (!valid(short) || !valid(long)) return null;
      write = short + long;
    }
    if (![raw, output, cached, write].every(valid)) return null;
    const fresh = raw + write, input = fresh + cached, total = input + output;
    if (!valid(total)) return null;
    return {input, cached, fresh, write, output, reasoning: 0, total};
  }

  function collectTools(entry, content) {
    if (!Array.isArray(content)) return;
    for (const tool of content) {
      if (tool?.type !== 'tool_use' && tool?.type !== 'server_tool_use') continue;
      const id = identifier(tool.id);
      if (id && entry.tools.has(id)) continue;
      if (id) entry.tools.add(id);
      const name = tool.name;
      const key = ['Bash','PowerShell'].includes(name) ? 'shell'
        : ['Edit','MultiEdit','Write','NotebookEdit'].includes(name) ? 'edit'
        : ['WebSearch','WebFetch','Grep','Glob','web_search'].includes(name) ? 'search' : 'other';
      const activity = entry.point.activity;
      activity[key] = (activity[key] || 0) + 1;
    }
  }

  function parse(text) {
    const groups = new Map();
    let start = null, prompts = 0, line = 0, duplicates = 0, skipped = 0, empty = 0, unkeyed = 0;
    for (const raw of text.split('\n')) {
      line++;
      if (!raw.trim()) continue;
      let row;
      try { row = JSON.parse(raw.trim()); } catch { skipped++; continue; }
      if (row?.type !== 'assistant' && row?.type !== 'user') continue;
      const parsedAt = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN;
      const at = Number.isFinite(parsedAt) ? parsedAt : null;
      if (start === null) start = at;
      const m = row.message;
      if (row.type === 'user') {
        const c = m?.content;
        if (!row.isMeta && (typeof c === 'string' || (Array.isArray(c) && c.some(x => x?.type === 'text')))) prompts++;
        continue;
      }
      if (!isAssistant(row) || m.model === '<synthetic>') { empty++; continue; }
      const counts = usage(m.usage);
      if (!counts) { skipped++; continue; }
      if (!counts.total) { empty++; continue; }

      const msg = identifier(m.id), req = identifier(row.requestId) || identifier(row.request_id);
      const key = msg || req ? JSON.stringify([msg, req]) : line;
      if (!msg && !req) unkeyed++;
      const complete = !!m.stop_reason;
      let entry = groups.get(key);
      if (!entry) {
        const activity = prompts ? {prompt: prompts} : {};
        prompts = 0;
        entry = {point: {at, line, activity, ...counts}, complete, tools: new Set()};
        groups.set(key, entry);
      } else {
        // An assistant message can span multiple streamed tool/content blocks.
        // Prefer a terminal snapshot, then largest output, then the last tie.
        duplicates++;
        if ((complete && !entry.complete) ||
            (complete === entry.complete && counts.output >= entry.point.output)) {
          entry.point = {...entry.point, ...counts, line, at: at ?? entry.point.at};
          entry.complete = complete;
        }
      }
      collectTools(entry, m.content);
    }
    const points = Array.from(groups.values(), entry => entry.point).sort((a,b) => a.line - b.line);
    if (!points.length) throw new Error('没有找到可用的 Claude Code assistant.message.usage 记录。请选择一份会话 JSONL。');
    const totals = {input: 0, cached: 0, fresh: 0, write: 0, output: 0, reasoning: 0, total: 0};
    for (const point of points) {
      for (const k of Object.keys(totals)) totals[k] += point[k];
      if (!valid(totals.total)) throw new Error('累计用量超过安全整数范围。');
    }
    const warnings = [];
    if (unkeyed) warnings.push('有 ' + unkeyed + ' 条记录缺少消息和请求 ID，无法合并流式片段，用量可能偏高。');
    if (skipped) warnings.push('跳过 ' + skipped + ' 行无效 JSON 或用量数据。');
    return {source: 'claude', points, totals, start, duplicates, estimated: unkeyed > 0, warnings, empty};
  }

  function example() {
    const rows = [];
    let time = Date.parse('2026-02-09T10:25:00Z');
    function push(row) {
      rows.push(JSON.stringify({timestamp: new Date(time).toISOString(), ...row}));
    }
    const tools = ['Bash','Edit','Read','Grep','Bash','Write'];
    for (let i=0; i<52; i++) {
      if (i%13 === 0) push({type:'user',message:{role:'user',content:'Sample task'}});
      time += (7 + i*31%42)*1000;
      const context = 9500 + (i%36)*1280 + i*211%1100;
      const ratio = i===29 ? .07 : i===0 ? 0 : i===36 ? .35 : [.94,.84,.97,.87,.75,.96][i%6];
      const read = Math.round(context * ratio), write = Math.floor((context-read)*.83);
      const output = 341 + (i*1433)%4100;
      const content = [{type:'tool_use', name:tools[i%tools.length], id:'tool_'+i, input:{}}];
      function emit(final) {
        push({type:'assistant', requestId:'req_'+i, message:{
          role:'assistant', id:'msg_'+i, content, stop_reason:final?'tool_use':null,
          usage:{input_tokens:context-read-write, cache_creation_input_tokens:write,
            cache_read_input_tokens:read, output_tokens:final?output:9}
        }});
      }
      if (i%5 === 0) { emit(false); time += 600; }
      emit(true);
    }
    return rows.join('\n');
  }
  const api = {parse, example, detect};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ClaudeTape = api;
})(globalThis);
