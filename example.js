// Synthetic Codex events. The same parser handles the sample and local files.
function makeExample() {
  const rows = [];
  let time = Date.parse('2026-01-09T12:14:00Z');
  const record = (type,payload) => rows.push(JSON.stringify({timestamp: new Date(time).toISOString(), type, payload}));
  record('session_meta', {id:'demo',source:'cli'});
  const totals = {};
  // Heights in each section describe a different context size.
  const sizes = [
    8,10,11,12,14,16,18,22,23,26,27,29,30,34,
    12,15,17,21,22,25,26,28,32,35,38,39,41,43,
    20,23,28,34,36,37,38,42,44,48,51,54,56,59,
    13,15,16,19,20,24,27,31,32,33,35,36,41,44
  ];
  sizes.forEach((v,i)=>{
    if (i % 14 === 0) record('event_msg',{type:'user_message'});
    else record('response_item',{type:'function_call', name: ['exec_command','apply_patch','exec_command','web_search','update_plan'][i%5]});
    if (i % 6 === 0) record('response_item',{type:'function_call', name:'exec_command'});
    time += 1000 * (8+(i*31)%39);
    const input_tokens = v*1000 + (i*147)%983;
    const ratio = i===36 ? .045 : i%14===0 ? .51 : [.96,.87,.74,.95,.89,.97,.82][i%7];
    const output_tokens = i===36 ? 4821 : 500+((i+3)*1649)%4600;
    const last = {input_tokens, cached_input_tokens:Math.floor(input_tokens*ratio),
      output_tokens, reasoning_output_tokens: Math.floor(output_tokens*(.22+ .1*(i%5))),
      total_tokens:input_tokens+output_tokens};
    for (const k of Object.keys(last)) totals[k]=(totals[k]||0)+last[k];
    const count = {type:'token_count',info:{total_token_usage:totals,last_token_usage:last}};
    record('event_msg',count);
    if (i%4===0) { time+=200; record('event_msg',count); }
  });
  return rows.join('\n');
}
if (typeof module !== 'undefined') module.exports = makeExample;
