// The browser and CLI share the same format detection and accounting.
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const claude = node ? require('./claude.js') : root.ClaudeTape;
  const cursor = node ? require('./cursor.js') : root.CursorTape;
  const names = Object.freeze({codex:'Codex', claude:'Claude Code', cursor:'Cursor'});
  function parse(text) {
    if (cursor.detect(text)) return cursor.parse(text);
    if (claude.detect(text)) {
      if (/"type"\s*:\s*"token_count"/.test(text)) {
        throw new Error('检测到多种用量格式，请分开导入。');
      }
      return claude.parse(text);
    }
    return parseCodex(text);
  }
  const fields = ['input_tokens', 'cached_input_tokens', 'output_tokens', 'reasoning_output_tokens'];
  const zero = () => [0, 0, 0, 0];
  const amount = a => a[0] + a[2];
  function readUsage(u) {
    if (!u || u.input_tokens == null || u.output_tokens == null) return null;
    const a = fields.map(k => u[k] ?? 0);
    if (!a.every(n => Number.isSafeInteger(n) && n >= 0) ||
         !Number.isSafeInteger(amount(a)) || a[1] > a[0] || a[3] > a[2]) return null;
    return a;
  }
  function unpack([input, cached, output, reasoning]) {
    return {input, cached, output, reasoning, fresh: input - cached, total: input + output};
  }
  // Only retain category names, never tool arguments, paths, user text or results.
  function category(p) {
    if (p?.type === 'user_message') return 'prompt';
    if (p?.type === 'web_search_call') return 'search';
    if (!['function_call', 'custom_tool_call', 'local_shell_call'].includes(p?.type)) return;
    if (p.type === 'local_shell_call' || ['shell', 'shell_command', 'exec_command', 'write_stdin'].includes(p.name)) return 'shell';
    if (p.name === 'apply_patch') return 'edit';
    if (p.name === 'web_search') return 'search';
    return 'other';
  }
  function parseCodex(text) {
    const samples = [], fallback = [];
    let previous = zero(), start = null, duplicates = 0, skipped = 0, empty = 0;
    let rollbacks = 0, inherited = false, replay = false, mismatches = 0;
    let pending = {}, fallbackPending = {}, line = 0;
    for (const source of text.split('\n')) {
      line++;
      if (!source.trim()) continue;
      let row;
      try { row = JSON.parse(source.trim()); } catch { skipped++; continue; }
      if (!row?.payload) continue;
      const p = row.payload;
      const t = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN;
      const at = Number.isFinite(t) ? t : null;
      if (row.type === 'session_meta') {
        if (p.forked_from_id || p.source?.subagent) replay = true;
        if (start == null) start = at;
      }
      if (row.type === 'event_msg' || row.type === 'response_item') {
        const key = category(p);
        if (key) {
          pending[key] = (pending[key] || 0) + 1;
          fallbackPending[key] = (fallbackPending[key] || 0) + 1;
        }
      }
      if (row.type !== 'event_msg' || p.type !== 'token_count') continue;
      if (!p.info) { empty++; continue; }
      const cum = readUsage(p.info.total_token_usage);
      const last = readUsage(p.info.last_token_usage);
      if (!cum) {
        if (last && amount(last)) {
          fallback.push({at, line, activity: fallbackPending, ...unpack(last)});
          fallbackPending = {};
        } else skipped++;
        continue;
      }
      if (p.info.total_token_usage.total_tokens != null && p.info.total_token_usage.total_tokens !== amount(cum)) mismatches++;
      const diff = cum.map((v,i) => v - previous[i]);
      if (diff.some(v => v < 0) || diff[1] > diff[0] || diff[3] > diff[2]) {
        rollbacks++;
        continue;
      }
      if (!amount(diff)) { duplicates++; continue; }
      if (!samples.length && last && amount(last) < amount(cum)) inherited = true;
      samples.push({at, line, activity: pending, ...unpack(diff)});
      pending = {};
      previous = cum;
    }
    const estimated = samples.length === 0;
    const points = estimated ? fallback : samples;
    if (!points.length) throw new Error('没有找到可用的 Codex token_count 记录。请选择一份有用量数据的 JSONL 会话文件。');
    if (estimated) {
      previous = points.reduce((a,b) => [a[0]+b.input,a[1]+b.cached,a[2]+b.output,a[3]+b.reasoning], zero());
      if (!Number.isSafeInteger(amount(previous))) throw new Error('累计用量超过安全整数范围。');
    }
    if (start == null || (points[0].at != null && start > points[0].at)) start = points[0].at;
    const warnings = [];
    if (estimated) warnings.push('仅有单次计数，结果为估算，重复事件可能导致高估。');
    else if (fallback.length) warnings.push('有 ' + fallback.length + ' 条仅含单次计数的记录未单独计入。');
    if (inherited) warnings.push('首个快照包含历史用量，首柱可能合并了多次调用。');
    if (replay) warnings.push('检测到分支或子代理，可能包含父会话的历史回放。');
    if (rollbacks) warnings.push('跳过 ' + rollbacks + ' 条计数回退或分项冲突的快照，可能低估用量。');
    if (mismatches) warnings.push('有 ' + mismatches + ' 个快照与分项合计不符，使用输入与输出之和。');
    if (skipped) warnings.push('跳过 ' + skipped + ' 行格式异常或缺少用量的数据。');
    return {source:'codex', points, totals: unpack(previous), start, duplicates, estimated, warnings, empty};
  }
  function peak(points, metric = 'total') {
    return points.reduce((best, p, i) => p[metric] > points[best][metric] ? i : best, 0);
  }
  function cliff(points) {
    let largest = 0, index = -1;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (!a.input || !b.input) continue;
      const drop = a.cached / a.input - b.cached / b.input;
      if (drop > largest) { largest = drop; index = i; }
    }
    return index;
  }
  function percent(n, d) {
    return d ? (n * 100 / d).toFixed(1) + '%' : '—';
  }
  function warningText(english, message) {
    if (!english) return message;
    const n = message.match(/\d+/)?.[0] ?? '';
    if (message.includes('估算')) return 'Only per-call counters available. Duplicate events may inflate this estimate.';
    if (message.includes('仅含单次')) return n + ' incremental events omitted in favor of cumulative counts.';
    if (message.includes('首个快照')) return 'The first record includes previous usage.';
    if (message.includes('子代理')) return 'Forks or subagents may include their parent history.';
    if (message.includes('回退')) return n + ' inconsistent snapshots skipped. Totals may be low.';
    if (message.includes('不符')) return n + ' totals disagreed with components. Component sums used.';
    if (message.includes('片段')) return n + ' messages have no identifiers. Usage may be overstated.';
    if (message.includes('时间')) return n + ' timestamps unrecognized. Displaying original file order.';
    if (message.includes('跳过')) return n + ' invalid rows skipped.';
    return 'Some data may be incomplete. Check your export.';
  }
  function report(s) {
    const t = s.totals, i = peak(s.points), d = cliff(s.points);
    const share = j => percent(s.points[j].cached, s.points[j].input);
    const skippedLabel = {codex:'Unchanged snapshots ignored',claude:'Stream updates merged',cursor:'Zero-usage rows ignored'};
    return ['# CacheReel · ' + names[s.source] + ' usage' + (s.estimated ? ' (estimated)' : ''), '',
      '| Metric | Value |', '| --- | ---: |',
      '| Input | ' + t.input + ' |', '| Cached input (included) | ' + t.cached + ' |',
      '| Cache share of input | ' + percent(t.cached,t.input) + ' |',
      '| Uncached input | ' + t.fresh + ' |',
      ...(s.source === 'codex' ? [] : ['| Cache writes (included in uncached input) | ' + t.write + ' |']),
      '| Output | ' + t.output + ' |',
      ...(s.source === 'codex' ? ['| Reasoning (included in output) | ' + t.reasoning + ' |'] : []),
      '| Total tokens | ' + t.total + ' |', '| Usage intervals | ' + s.points.length + ' |',
      '| ' + skippedLabel[s.source] + ' | ' + (s.source==='cursor'?s.empty:s.duplicates) + ' |',
      '| Peak interval | #' + (i+1) + ' · ' + s.points[i].total + ' tokens |',
      ...(d < 0 ? [] : ['| Largest cache share drop | #' + (d+1) + ' · ' + share(d-1) + ' → ' + share(d) + ' |']),
      '', 'Single file only. Token counts do not measure account quota or charges.',
      ...s.warnings.map(w => '\n> ' + warningText(true, w)), ''].join('\n');
  }
  const api = {parse, peak, cliff, percent, report, names, warningText};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Tape = api;
})(globalThis);
