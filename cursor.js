// Cursor Dashboard → Usage → Export CSV. Each row is an event, not a counter.
(function (root) {
  'use strict';
  const headers = {
    date: ['date', 'date (utc)', 'timestamp'],
    write: ['input (w/ cache write)', 'cache write', 'cache write tokens'],
    plain: ['input (w/o cache write)', 'input tokens', 'input'],
    cached: ['cache read', 'cache read tokens'],
    output: ['output tokens', 'output'],
    total: ['total tokens', 'total']
  };

  // A quoted Kind can contain commas. Preserve original line numbers even if
  // other exported columns span several physical lines.
  function* records(text) {
    let line = 1, pos = text.startsWith('\uFEFF') ? 1 : 0;
    while (pos < text.length) {
      const first = line, cells = [];
      while (true) {
        const start = pos;
        let value;
        if (text[pos] === '"') {
          pos++;
          while (pos < text.length) {
            if (text[pos] === '"') {
              if (text[pos+1] !== '"') break;
              pos++;
            } else if (text[pos] === '\n' || (text[pos] === '\r' && text[pos+1] !== '\n')) line++;
            pos++;
          }
          if (pos === text.length) throw new Error('Cursor CSV 第 ' + first + ' 行的引号未闭合，请重新导出。');
          value = text.slice(start+1,pos++).replaceAll('""','"');
          while (text[pos] === ' ' || text[pos] === '\t') pos++;
          if (pos < text.length && !',\r\n'.includes(text[pos])) throw new Error('Cursor CSV 第 ' + first + ' 行的引号格式有误。');
        } else {
          while (pos < text.length && !',\r\n'.includes(text[pos])) pos++;
          value = text.slice(start,pos);
        }
        cells.push(value.trim());
        if (cells.length > 512) throw new Error('CSV 列数异常，请使用 Cursor 用量明细导出文件。');
        if (text[pos] !== ',') break;
        pos++;
      }
      if (text[pos] === '\r') pos++;
      if (text[pos] === '\n') pos++;
      line++;
      if (cells.some(Boolean)) yield {cells, line:first};
    }
  }

  function identify(cells) {
    const keys = cells.map(key => key.toLowerCase().replace(/\s+/g, ' '));
    const indices = {};
    for (const [field, options] of Object.entries(headers)) {
      const cols = keys.flatMap((key,i) => options.includes(key) ? [i] : []);
      if (cols.length > 1) throw new Error('Cursor CSV 包含重复的时间或用量列，请使用未修改的导出文件。');
      indices[field] = cols[0] ?? -1;
    }
    return indices;
  }

  function detect(text) {
    const prefix = text.slice(0,8192).trimStart();
    if (!prefix || prefix.startsWith('{') || prefix.startsWith('[')) return false;
    try {
      const columns = identify(records(prefix).next().value?.cells ?? []);
      return columns.date >= 0 && (columns.write >= 0 || columns.cached >= 0 || columns.output >= 0);
    } catch { return false; }
  }

  function number(cell) {
    if (!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(cell)) return NaN;
    return Number(cell.replaceAll(',',''));
  }

  function parse(text) {
    const it = records(text);
    const head = it.next().value?.cells ?? [];
    const columns = identify(head);
    if (['date','plain','write','cached','output'].some(k=>columns[k] < 0)) {
      throw new Error('请从 Cursor 的 Usage 页面导出明细 CSV，需包含 Date、Input (w/ Cache Write)、Input (w/o Cache Write)、Cache Read 和 Output Tokens。');
    }
    const points = [], warnings = [];
    const totals = {input:0,cached:0,fresh:0,output:0,reasoning:0,total:0,write:0};
    let empty = 0, skipped = 0, badDates = 0, mismatches = 0;
    for (const {cells,line} of it) {
      if (cells.length !== head.length) { skipped++; continue; }
      const [write,plain,cached,output] = ['write','plain','cached','output'].map(k=>number(cells[columns[k]]));
      // Cursor reports cache writes and ordinary input in disjoint columns.
      const fresh = write + plain, input = fresh + cached, total = input + output;
      if (!Number.isSafeInteger(total)) { skipped++; continue; }
      if (!Number.isSafeInteger(totals.total + total)) throw new Error('Cursor 累计用量超过安全整数范围。');
      if (columns.total >= 0 && number(cells[columns.total]) !== total) mismatches++;
      if (!total) { empty++; continue; }
      const date = cells[columns.date];
      const stamp = Date.parse(date);
      const at = Number.isFinite(stamp) ? stamp : null;
      if (at === null) badDates++;
      const point = {line,at,activity:{},input,cached,fresh,output,reasoning:0,total,write};
      for (const k of Object.keys(totals)) totals[k] += point[k];
      points.push(point);
    }
    if (!points.length) throw new Error('没有可用的 Cursor 用量事件。请导出含有效 Token 分项的 CSV。');
    if (badDates) warnings.push('有 '+badDates+' 条时间无法识别，全部记录按 CSV 原始行序展示。');
    else points.sort((a,b) => a.at - b.at || a.line - b.line);
    if (mismatches) warnings.push('有 '+mismatches+' 行总数与各项之和不符，已按分项计算。');
    if (skipped) warnings.push('已跳过 '+skipped+' 行格式异常或缺少 Token 分项的数据。');
    // No stable request ID is guaranteed. Two identical rows can be distinct events.
    return {source:'cursor',points,totals,start:badDates?null:points[0].at,
      duplicates:0,estimated:false,warnings,empty};
  }

  function example() {
    const head = 'Date,Kind,Model,Max Mode,Input (w/ Cache Write),Input (w/o Cache Write),Cache Read,Output Tokens,Total Tokens,Cost';
    const rows = [];
    let time = Date.parse('2026-03-17T08:27:42Z');
    for (let i=0;i<52;i++) {
      time += 1000 * (16 + i*19%41);
      const input = 14000 + (i%13)*2350 + (i*4147)%3400 + Math.floor(i/13)*6900;
      const ratio = i === 33 ? .025 : i%13 === 0 ? .42 : .79+(i*7%20)/100;
      const read = Math.floor(input * ratio);
      const fresh = input-read;
      const write = Math.floor(fresh * (i%4 ? .91 : .16));
      const output = 340 + i*1137%5700;
      rows.push([new Date(time).toISOString(),'Included','auto','No',write,fresh-write,read,output,input+output,'-'].join(','));
    }
    return [head,...rows.reverse()].join('\r\n');
  }

  const api = {parse,example,detect};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CursorTape = api;
})(globalThis);
