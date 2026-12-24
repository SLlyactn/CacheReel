'use strict';
const $ = id => document.getElementById(id);
const set = (id, value) => { $(id).textContent = value; };
const fmt = n => n.toLocaleString('en-US');
const num = n => String(n).padStart(2,'0');
const icon = d => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>';
const colors = {fresh:'#c1f77b',cached:'#8587f1',output:'#ffac70'};

const {parse,peak,cliff,percent,report,names} = Tape;
const demos={codex:makeExample,claude:ClaudeTape.example,cursor:CursorTape.example};
const query = new URLSearchParams(location.search);
let english = query.has('lang') ? query.get('lang')==='en' :
  location.protocol!=='file:' && !navigator.language.toLowerCase().startsWith('zh');
const t = (zh,en)=> english?en:zh;
const labels = {fresh:['未缓存输入','Uncached input'],cached:['缓存输入','Cache reads'],output:['输出','Output'],
  reasoning:['其中推理','Incl. reasoning'],write:['未缓存中写入','Incl. cache writes']};
const events = {prompt:['用户输入','Prompt'],shell:['终端','Shell'],edit:['文件编辑','Edit'],search:['检索','Search'],other:['其他工具','Other tools']};
let session, points, selected, mode='total', timer, rate=1, bounds, sample=true, loading=0;

function localize(){
  document.documentElement.lang=t('zh-CN','en');
  document.querySelectorAll('[data-en]').forEach(el=>{
    if(!el.dataset.zh) el.dataset.zh=el.textContent;
    el.textContent=t(el.dataset.zh,el.dataset.en);
  });
  set('lang',t('EN','中文'));
  const actions={help:['使用说明','Guide'],prev:['上一条','Previous record'],next:['下一条','Next record'],
    speed:['切换播放速度','Change speed'],seek:['选择记录','Choose a record'],chart:['用左右方向键查看相邻记录','Use arrow keys to inspect records']};
  for(const [id,strings] of Object.entries(actions)){
    $(id).setAttribute('aria-label',t(...strings));
    if(id!=='chart') $(id).title=t(...strings);
  }
  $('play').title=t('播放或暂停','Play or pause');
  document.querySelector('.track .seg').setAttribute('aria-label',t('图表指标','Chart metric'));
  document.querySelector('.summary').setAttribute('aria-label',t('统计概览','Summary'));
  document.querySelectorAll('.close').forEach(b=>b.setAttribute('aria-label',t('关闭','Close')));
}
function elapsed(at) {
  if (at == null || session.start == null || at < session.start) return '—';
  const sec = Math.floor((at-session.start)/1000);
  return (sec>=3600 ? num(Math.floor(sec/3600))+':' : '')+num(Math.floor(sec/60)%60)+':'+num(sec%60);
}
function showSample(key){
  loading++;
  const source=Object.hasOwn(demos,key)?key:'codex';
  openTape(parse(demos[source]()),true);
}
function openTape(parsed,isDemo){
  session=parsed;
  sample=isDemo;
  points=parsed.points;
  const drop=cliff(points);
  selected=drop<0?peak(points):drop;
  mode='total';
  $('error').hidden=true;
  $('tip').hidden=true;
  $('card').getContext('2d').clearRect(0,0,1200,630);
  render();
}
function render(){
  pause();
  const {source,totals:v,duplicates,empty,warnings}=session;
  const isCSV=source==='cursor';
  $('demo').hidden=sample;
  $('samples').hidden=!sample;
  $('saveDemo').hidden=!sample;
  set('provider',names[source].toUpperCase());
  set('saveDemo',t('下载示例 ','Download sample ')+(isCSV?'CSV':'JSONL')+' ↓');
  set('source',sample?t('示例数据','Sample'):session.estimated?t('估算用量','Estimate'):t('本地文件','Local file'));
  document.querySelectorAll('[data-demo]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.demo===source));
  $('warnings').hidden=!warnings.length;
  set('warnings',warnings.map(Tape.warningText.bind(null,english)).join(' '));
  for(const k of ['total','fresh','output']) set(k,fmt(v[k]));
  set('duration',fmt(points.length)+t(' 条记录',' records')+'　/　'+elapsed(points.at(-1).at));
  set('share',percent(v.cached,v.input));
  set('inputs',source==='codex'?t('总输入 ','Total input ')+fmt(v.input):t('含缓存写入 ','Incl. writes ')+fmt(v.write));
  set('cached',t('已缓存 ','Cache reads ')+fmt(v.cached));
  set('reason',source==='codex'?t('含推理 ','Incl. reasoning ')+fmt(v.reasoning):t('平均每条 ','Per record ')+fmt(Math.round(v.output/points.length)));
  const note = {codex:t('已忽略 '+fmt(duplicates)+' 条重复快照',fmt(duplicates)+' unchanged snapshots skipped'),
    claude:t('已合并 '+fmt(duplicates)+' 条重复片段',fmt(duplicates)+' stream updates merged'),
    cursor:t('有效事件 '+fmt(points.length)+' 条 · 零用量 '+fmt(empty)+' 条',fmt(points.length)+' events · '+fmt(empty)+' empty rows')};
  set('ignored',note[source]);
  set('scope',(isCSV?t('CSV 可跨会话或多人。','CSV may span sessions or users. '):'')+
    t('仅统计当前文件，无法换算账户额度或费用。','One file only. Token counts do not measure quota or charges.'));
  $('seek').max = points.length;
  $('chart').setAttribute('aria-valuemax',points.length);
  $('play').disabled = $('seek').disabled = points.length===1;
  const drop=cliff(points), high=peak(points),out=peak(points,'output');
  const ratio=i=>percent(points[i].cached,points[i].input);
  const findings = [
    [high,t('单次用量最高','Highest usage'),fmt(points[high].total)+' tokens','M3 18 9 9l4 5 8-10m-6 0h6v6'],
    [drop,t('缓存占比降幅最大','Biggest cache drop'),drop<0?t('未发现下降','No drop'):ratio(drop-1)+' → '+ratio(drop),'M3 6l7 8 4-4 7 9m-6 0h6v-6'],
    [out,t('单次输出最多','Largest output'),fmt(points[out].output)+' tokens','M4 6h16M4 12h11M4 18h8']
  ];
  $('findings').replaceChildren();
  for(const [index,title,info,path] of findings){
    const button = document.createElement('button');
    button.innerHTML = '<span class="icon">'+icon(path)+'</span><span><b>'+title+'</b><small>'+
      (index<0?'':'#'+num(index+1)+' · ')+info+'</small></span>'+icon('M6 12h12m-5-5 5 5-5 5');
    button.disabled=index<0;
    button.dataset.index=index;
    button.onclick=()=>{
      pick(index);
      if (matchMedia('(max-width:810px)').matches) $('plot').scrollIntoView({block:'center'});
    };
    $('findings').append(button);
  }

  select(selected);
  switchMode(mode);
}
function select(i) {
  selected=Math.max(0,Math.min(points.length-1,i));
  const p=points[selected];
  $('prev').disabled=!selected;
  $('next').disabled=selected===points.length-1;
  set('counter',num(selected+1)+' / '+num(points.length));
  set('idx','RECORD  /  '+num(selected+1));
  set('at',elapsed(p.at));
  set('current',fmt(p.total));
  $('seek').value=selected+1;
  $('chart').setAttribute('aria-valuenow',selected+1);
  $('chart').setAttribute('aria-valuetext','#'+(selected+1)+' · '+p.total+' tokens');
  for(const bar of document.querySelectorAll('.stack i')) {
    const v=p[bar.className];
    bar.hidden=!v;
    bar.style.flex=String(v);
  }
  const keys=session.source==='codex'?['fresh','cached','output','reasoning']:['fresh','write','cached','output'];
  $('values').innerHTML=keys.map(k=>{
    const sub=k==='reasoning'||k==='write';
    return '<div class="row'+(sub?' sub':'')+'"><span>'+
      (sub?'':'<i class="swatch '+k+'"></i>')+t(...labels[k])+'</span><span>'+fmt(p[k])+'</span></div>';
  }).join('');
  const prior=points[selected-1];
  const shares = prior?.input && p.input ? percent(prior.cached,prior.input)+' → ' : '';
  set('line','L'+p.line+' · '+t('缓存 ','Cache ')+shares+percent(p.cached,p.input));
  const delta=prior?p.fresh-prior.fresh:0;
  const activities=Object.entries(p.activity).map(([key,n])=>t(...events[key])+' × '+n).join(' · ');
  set('activity',activities || (prior?t('未缓存输入变化 ','Uncached input change ')+(delta>0?'+':'')+fmt(delta):t('首条用量记录','First record')));
  for(const b of $('findings').children) b.classList.toggle('active',Number(b.dataset.index)===selected);
  draw();
}
function switchMode(k) {
  mode=k; $('tip').hidden=true;
  document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===k));
  draw();
}
function scale(n) {
  if(!n) return 4;
  const base=Math.pow(10,Math.floor(Math.log10(n)));
  return Math.ceil(n/base*2)*base/2;
}
function short(n) {
  for(const [base,unit] of [[1e15,'P'],[1e12,'T'],[1e9,'G'],[1e6,'M'],[1e3,'k']]){
    if(n>=base)return Number((n/base).toPrecision(3))+unit;
  }
  return +n.toFixed(2);
}
// Window long logs so each selected bar still maps to one source record.
function draw(){
  const chart=$('chart'), ctx=chart.getContext('2d');
  const w=chart.clientWidth,h=chart.clientHeight,dpr=Math.min(devicePixelRatio||1,3);
  chart.width=Math.round(w*dpr); chart.height=Math.round(h*dpr);
  ctx.scale(dpr,dpr);
  const left=51,right=w-8,top=28,bottom=h-26;
  const count=Math.min(points.length,Math.max(1,Math.floor((right-left)/4)));
  const from=Math.floor(selected/count)*count;
  const series=points.slice(from,from+count);
  const step=(right-left)/series.length;
  bounds={from,step,left,w,last:from+series.length-1};
  const rateMode=mode==='share';
  const max=rateMode?100:scale(Math.max(...series.map(p=>p[mode])));
  ctx.font='11px Consolas,monospace';
  ctx.textAlign='right';
  ctx.setLineDash([3,4]);
  for(let i=0;i<=4;i++){
    const y=Math.round(bottom-i*(bottom-top)/4)+.5;
    ctx.strokeStyle='#35383e';ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
    ctx.fillStyle='#a7abb4';ctx.fillText(rateMode?(i*25)+"%":short(max*i/4),left-9,y+3,left-10);
  }
  ctx.setLineDash([]);
  const bw=Math.min(32,Math.max(1,step*.70));
  const interval=Math.max(1,Math.ceil(54/step));
  series.forEach((p,i)=>{
    const center=left+step*(i+.5), active=i+from===selected;
    if (active) {
      ctx.fillStyle='#ffffff12';ctx.fillRect(center-step/2,top-4,step,bottom-top+4);
      ctx.strokeStyle='#e3e6db';ctx.beginPath();ctx.moveTo(center,20);ctx.lineTo(center,bottom);ctx.stroke();
      ctx.fillStyle='#f0f2ec';ctx.textAlign='center';
      ctx.fillText('#'+num(selected+1),Math.min(w-28,center),13);
    }
    if (rateMode && p.input){
      const height=(bottom-top)*p.cached/p.input;
      ctx.fillStyle=active?'#d3d3ff':colors.cached;
      ctx.fillRect(center-bw/2,bottom-Math.max(height,1),bw,Math.max(height,1));
    }
    let y=bottom;
    for(const k of rateMode?[]:mode==='total'?['cached','fresh','output']:[mode]){
      const height=p[k]/max*(bottom-top);
      y-=height;
      if(height<=0)continue;
      ctx.fillStyle=colors[k];
      ctx.fillRect(center-bw/2,y,bw,height);
    }
    if(i%interval===0) {
      ctx.textAlign='center';ctx.fillStyle='#989ca7';
      ctx.fillText('#'+num(i+from+1),Math.min(w-24,center),bottom+18);
    }
  });
}
function hit(e){
  const x=e.clientX-$('chart').getBoundingClientRect().left;
  const {step,from,left,last}=bounds;
  return Math.min(last,Math.max(from,Math.floor((x-left)/step)+from));
}
$('chart').onpointermove=e=>{
  const idx=hit(e);
  set('tip','#'+(idx+1)+' · '+(mode==='share'?percent(points[idx].cached,points[idx].input):fmt(points[idx][mode])));
  $('tip').hidden=false;
  $('tip').style.left=Math.max(0,Math.min(bounds.w-$('tip').offsetWidth,bounds.left+bounds.step*(idx-bounds.from+1)+8))+'px';
};
$('chart').onpointerleave=()=>{$('tip').hidden=true;};
$('chart').onclick=e=>{pick(hit(e));$('tip').hidden=true;};
$('chart').onkeydown=e=>{
  const move={ArrowLeft:selected-1,ArrowRight:selected+1,Home:0,End:points.length-1}[e.key];
  if (move!==undefined){e.preventDefault();pick(move);}
};
function pause(){
  clearInterval(timer);timer=null;
  $('play').innerHTML=icon('M7 4v16l13-8z');
  $('play').setAttribute('aria-label',t('播放','Play'));
}
function play(){
  pause();
  if(selected===points.length-1) select(0);
  $('play').innerHTML=icon('M6 5h4v14H6zM14 5h4v14h-4z');
  $('play').setAttribute('aria-label',t('暂停','Pause'));
  timer=setInterval(()=>{
    select(selected+1);
    if(selected===points.length-1)pause();
  },720/rate);
}
function pick(i){pause();select(i);}
$('play').onclick=()=>timer?pause():play();
$('prev').onclick=()=>pick(selected-1);
$('next').onclick=()=>pick(selected+1);
$('seek').oninput=e=>pick(Number(e.target.value)-1);
$('speed').onclick=()=>{rate=rate===4?1:rate*2;set('speed',rate+'×');if(timer)play();};
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>switchMode(b.dataset.mode));

function download(name,blob) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
function renderCard() {
  const ctx=$('card').getContext('2d'), t=session.totals;
  ctx.fillStyle='#121416'; ctx.fillRect(0,0,1200,630);
  const write=(str,x,y,size,fill='#f4f5f6',font='600')=>{
    ctx.fillStyle=fill;ctx.font=font+' '+size+'px "Segoe UI",sans-serif';ctx.fillText(str,x,y,1080);
  };
  write('CacheReel  /  '+names[session.source].toUpperCase(),58,72,32,colors.fresh);
  write(sample?'SAMPLE DATA':session.estimated?'ESTIMATED USAGE':'USAGE REPORT',874,68,22,'#bbbfcb');
  write(fmt(t.total)+' tokens',54,176,76);
  write(fmt(points.length)+' intervals     /     '+percent(t.cached,t.input)+' input cached     /     '+fmt(t.output)+' output',60,234,31,'#c5c8d0','400');
  const max=points[peak(points)].total;
  // For long sessions use the largest interval in each bucket.
  const bins=Math.min(110,points.length), step=1080/bins;
  for(let i=0;i<bins;i++){
    const part=points.slice(Math.floor(i*points.length/bins),Math.floor((i+1)*points.length/bins));
    const p=part[peak(part)];
    let y=500;
    for (const k of ['cached','fresh','output']) {
      const height=p[k]/max*217;
      y-=height;ctx.fillStyle=colors[k];ctx.fillRect(60+i*step,y,step*.72,height);
    }
  }
  const index=cliff(points);
  const cached=i=>percent(points[i].cached,points[i].input);
  const note=session.warnings.length?'Check warnings in Markdown report':index<0?'No drop in cache share':
    'Largest cache drop   /   #'+(index+1)+'    '+cached(index-1)+' → '+cached(index);
  write(note,60,572,23,'#b4b7c0','400');
  write(bins===points.length?'TOKENS  /  INTERVAL':'PEAK  /  BUCKET',870,572,22,colors.fresh);
}
$('help').onclick=()=>{pause();$('about').showModal();};
$('export').onclick=()=>{pause();renderCard();$('shareDialog').showModal();};
$('png').onclick=()=>$('card').toBlob(blob=>download('cachereel.png',blob));
$('markdown').onclick=()=>download('cachereel.md',new Blob([sample?'_Synthetic sample_ \n\n':'',report(session)],{type:'text/markdown;charset=utf-8'}));

$('saveDemo').onclick=()=>{
  const src=session.source, csv=src==='cursor';
  download('sample-'+src+(csv?'.csv':'.jsonl'),new Blob([demos[src]()],{type:csv?'text/csv':'application/x-ndjson'}));
};
document.querySelectorAll('.close').forEach(b=>b.onclick=()=>b.closest('dialog').close());
function showError(msg) {
  set('error',msg+t(' 当前视图已保留。',' Current view preserved.'));$('error').hidden=false;
  $('error').scrollIntoView({block:'nearest'});
}
async function readFiles(files){
  const id=++loading;
  pause();
  if(files.length!==1)return showError(t('请一次导入一个文件。','Choose one file at a time.'));
  if(files[0].size>64*1024*1024)return showError(t('文件超过 64 MiB。','File exceeds 64 MiB.'));
  try {
    const data=await files[0].text();
    if(id===loading)openTape(parse(data),false);
  } catch(e) {
    if(id!==loading)return;
    const csv=/\.csv$/i.test(files[0].name);
    const message=csv?t('请使用包含缓存读写明细的 Cursor Usage CSV。','Use a detailed Cursor Usage CSV with cache reads and writes.'):
      t('未找到有效记录。请选择一份 Codex、Claude Code 会话 JSONL 或 Cursor 用量 CSV。','No valid usage found. Choose Codex or Claude Code JSONL, or Cursor usage CSV.');
    showError(message);
  }
}
$('upload').onclick=()=>$('file').click();
$('file').onchange=e=>{if(e.target.files.length)readFiles(Array.from(e.target.files));e.target.value='';};
$('demo').onclick=()=>showSample(session.source);
$('lang').onclick=()=>{english=!english;localize();$('error').hidden=true;render();};
document.querySelectorAll('[data-demo]').forEach(b=>b.onclick=()=>showSample(b.dataset.demo));
window.addEventListener('dragover',e=>{e.preventDefault();$('drop').hidden=false;});
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('drop').hidden=true;});
window.addEventListener('drop',e=>{
  e.preventDefault();$('drop').hidden=true;
  document.querySelector('dialog[open]')?.close();
  readFiles(e.dataTransfer.files);
});
localize();
showSample(query.get('demo'));
new ResizeObserver(draw).observe($('plot'));
