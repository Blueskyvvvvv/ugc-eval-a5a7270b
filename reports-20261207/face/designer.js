// 任务看板、用例输入和效果上传。报告内容由 workbench.js 与静态分享共用。
'use strict';
const reportDisplayText = text => String(text??'').replace(/VideoArgus\s*/gi,'').replace(/VLM-only/gi,'视觉评测').replace(/\bFull\b/g,'完整评测').trim();
const reportDisplayTitle = (text, full=false) => reportDisplayText(text).replace(/(?:\s*·\s*|\s*)旧版$/, '')+(full?'':' · 旧版');
const taskFlow = task => state.flows.find(flow=>flow.plan.plan_id===task.plan_id);
const flowRoot = flow => flow?.plan.plan_id.replace(/:r\d+$/, '') || '';
const designerType = flow => flow?.display_name || (/ugc-r2v/.test(flowRoot(flow))?'电商 UGC 参考图生成视频':
  /face/i.test(flowRoot(flow))?'视频换脸对比':flow?.scoring?.title || '视频编辑效果对比');
const dimensions = flow => flow?.checks?.dimensions || flow?.checks?.checks || flow?.metadata?.metrics || [];
const firstSentence = text => (text||'').split(/[。\n]/).find(Boolean)||'';
function taskCopy(task, flow) {
  const summary=flow?.scoring?.summary||'';
  return {description:task.description || firstSentence(summary) || `比较各组视频的${dimensions(flow).map(d=>d.name||d.title).filter(Boolean).join('、')||'编辑效果'}。`,
    boundary:[...new Set([...(summary.match(/[^。]*?(?:不评|未评|仅评|只评)[^。]*/g)||[]),...(flow?.metadata?.open_questions||[])].map(q=>firstSentence(q).split(/[；;]/)[0]))].slice(0,2).join('。')};
}
const designButton = (action,label,task='',extra='',style='btn small') =>
  `<button class="${style}" data-design="${action}" data-task="${escapeHtml(task)}" ${extra}>${escapeHtml(label)}</button>`;
const pickOption = (value,label,checked=false) => `<option value="${escapeHtml(value)}"${checked?' selected':''}>${escapeHtml(label)}</option>`;
function rulesView(flow, full=false) {
  const dims=dimensions(flow);
  return `<ul class="dimension-list">${dims.map(d=>{
    const info=d.task||d.description||d.question||'';
    return `<li><b>${escapeHtml(d.name||d.title)}</b>${info?`<span>${escapeHtml(full?info:firstSentence(info))}</span>`:''}</li>`;
  }).join('')}</ul>`+(full && flow?.scoring_text?`<pre class="standard-text">${escapeHtml(flow.scoring_text)}</pre>`:'');
}
const previews=new Map();
const retryUnfinished=s=>s.kind==='partial' && s.run?.flow?.plan?.schema_version==='editing-plan/3';
function groupView(task,entry,control) {
  const s=entryState(task,entry), preview=previews.get(s.run?.run_id);
  const checked=taskIncluded(task).includes(entry);
  const check=control?`<input type="checkbox" data-group-include="${escapeHtml(entry.dataset_id)}" ${checked?'checked':''}>`:'';
  const counts=preview?.recheck;
  const previous=s.run&&readableRun(task,entry);
  const info=[s.text,previous&&previous.run_id!==s.run.run_id?'报告显示上次可用结果':'', preview?.mean!=null?`均值 ${preview.mean.toFixed(2)}`:'',
    counts?`复核确认 ${counts.confirmed||0} · 排除 ${counts.rejected||0} · 待确认 ${counts.uncertain||0}`:''].filter(Boolean);
  const buttonLabel={none:'开始评测',partial:retryUnfinished(s)?'重测未完成':'重新评测',failed:'重新评测',done:'重新评测'}[s.kind];
  const action=!SHARE&&buttonLabel&&(control||s.kind!=='done')?designButton('evaluate',buttonLabel,task.task_id,
    `data-dataset="${escapeHtml(entry.dataset_id)}"`,'link-button'):'';
  return `<div class="effect-row"><label class="check">${check}<b>${escapeHtml(entryLabel(entry))}</b></label>
    <span class="effect-status ${s.kind}">${escapeHtml(info.join(' · '))}</span>${action}</div>`;
}
function taskExample(example, {compact=false}={}) {
  if(!example)return '';
  return `<section class="task-example"><h3><small>用例</small>${escapeHtml(example.title)}</h3>
    ${example.caption?`<p>${compact?'':'<b>任务要求：</b>'}${escapeHtml(example.caption)}</p>`:''}
    ${example.images.length?`<div class="task-example-images">${example.images.map(image=>
      `<figure>${image.kind==='video'?`<video controls playsinline preload="${compact&&image.poster?'none':'metadata'}" ${image.poster?`poster="${escapeHtml(image.poster)}"`:''} src="${escapeHtml(image.uri)}" aria-label="${escapeHtml(image.label)}"></video>`:
        `<img loading="lazy" decoding="async" src="${escapeHtml(image.uri)}" alt="${escapeHtml(image.label)}">`}<figcaption>${escapeHtml(image.label)}</figcaption></figure>`).join('')}</div>`:''}</section>`;
}
function inputExample(row) {
  if(!row)return null;
  const mediaUrl=ref=>stepMediaURL(ref)||(!SHARE&&ref?.asset_id?`/api/assets/${route(ref.asset_id)}/preview`:null);
  const refs=row.sample?.media?.reference_images||[];
  const images=refs.slice(0,3).map((ref,i)=>({label:refs.length===1?'参考图':`参考图 ${i+1}`,uri:mediaUrl(ref)})).filter(image=>image.uri);
  const source=row.sample?.media?.source_video;
  if(source&&mediaUrl(source))images.unshift({label:'原视频',kind:'video',uri:mediaUrl(source)});
  const output=row.output?.media?.output_video;
  if(output&&mediaUrl(output))images.push({label:row.output_source?row.output_source+' 成片':'成片',kind:'video',uri:mediaUrl(output)});
  return {title:row.display_name||row.sample?.sample_id||row.case_id,caption:row.sample?.original_instruction,images};
}
function intakeExample(task) {
  const {example,example_key,cases}=task.intake;
  if(example?.images.some(media=>media.kind==='video'))return example;
  const outputs=cases[example_key]?.outputs||{};
  const caseId=task.entries.map(entry=>outputs[entry.dataset_id]).find(Boolean);
  const sample=inputExample(state.cases.find(row=>row.case_id===caseId));
  if(!sample?.images.some(media=>media.kind==='video'))return example;
  return {...sample,title:example?.title||sample.title,caption:example?.caption||sample.caption};
}
function reportListLink(key,label='查看对比报告',style='btn primary') {
  return `<a class="${style}" href="#reports=${route(key)}">${escapeHtml(label)}</a>`;
}
function reportGroupKey(report) { return report.task_key || report.job_id; }
function latestFullReportLink(reports,key) {
  const latest=reports.find(r=>r.engine==='VideoArgus'&&r.mode==='full');
  return latest?`<a class="btn primary task-latest-report" href="#automatic-evaluation=${route(latest.job_id)}&amp;reports=${route(key)}">最新报告</a>`:'';
}

function taskModelCoverage(task) {
  const ids=task.entries.map(entry=>entry.dataset_id);
  if(task.intake?.cases){
    return Object.values(task.intake.cases).map(c=>ids.map(id=>Boolean(c.outputs[id])));
  }
  const cases=new Map(state.cases.map(c=>[c.case_id,c]));
  const rows=new Map();
  ids.forEach((id,index)=>{
    const occurrences=new Map();
    const dataset=state.datasets.find(d=>d.dataset_id===id);
    for(const caseId of dataset?.case_ids||[]){
      const record=cases.get(caseId);
      if(!record?.output?.media?.output_video)continue;
      const sample=record.sample;
      const identity=JSON.stringify([sample.original_instruction,sample.media.reference_images?.map(r=>r.sha256)||[],
        sample.media.source_video?.sha256||null,sample.annotations||{}]);
      const occurrence=(occurrences.get(identity)||0)+1;
      occurrences.set(identity,occurrence);
      const key=JSON.stringify([identity,occurrence]);
      if(!rows.has(key))rows.set(key,new Array(ids.length).fill(false));
      rows.get(key)[index]=true;
    }
  });
  return [...rows.values()];
}
function modelTable(headers,rows) {
  return `<div class="model-table-scroll"><table class="task-model-table"><thead><tr>${headers.map(h=>`<th scope="col">${escapeHtml(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(([label,...values])=>`<tr><th scope="row">${escapeHtml(label)}</th>${values.map(v=>`<td>${escapeHtml(String(v))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function modelSection(task,reports) {
  if(!task){
    // 归档报告只保存了入选用例，无法据此反推出报告外的两两交集。
    return reports.map(r=>(reports.length>1?`<h3>${escapeHtml(reportDisplayTitle(r.report_title||r.display_name,r.mode==='full'))}</h3>`:'')+modelTable(['模型','有成片的用例','本报告中各家都有成片'],r.models.map((name,i)=>
      [autoShortModel(name),r.model_counts?.[i]??'未记录',r.case_count]))).join('');
  }
  if(task.shared_catalog)return modelTable(['已收录模型'],task.models.map(name=>[autoShortModel(name)]));
  const names=task.entries.map(entryLabel);
  if(!names.length)return '<p class="dim">暂无模型成片。</p>';
  const cases=taskModelCoverage(task);
  const all=cases.filter(row=>row.every(Boolean)).length;
  const comparable=cases.filter(row=>row.filter(Boolean).length>=2).length;
  const rows=names.map((name,i)=>[name,cases.filter(row=>row[i]).length,
    ...names.map((_,j)=>i===j?'—':cases.filter(row=>row[i]&&row[j]).length)]);
  const total=task.intake?.case_count??cases.length;
  let summary=`共 ${total} 条用例。`;
  if(names.length===2)summary+=`两家都有成片的用例共 ${all} 条。`;
  if(names.length>2)summary+=`${comparable} 条至少有两家出片，${names.length} 家都有成片的用例共 ${all} 条。`;
  return `<p class="task-coverage-summary">${summary}</p>`+
    (names.length===1?modelTable(['模型','有成片的用例'],rows.map(row=>row.slice(0,2))):
    modelTable(['模型','有成片的用例',...names],rows)+'<p class="dim task-table-note">两个模型交叉处的数字，是两家在同一条用例上都有成片的数量。</p>');
}

function showTaskReports(key) {
  const task=state.tasks.find(t=>t.task_id===key);
  const published=[...(state.reportGroups.get(key)||[])].sort((a,b)=>Number(b.mode==='full')-Number(a.mode==='full'));
  if(!task && !published.length){showBoard();notice('找不到这个任务。','error');return;}
  const reports=published.map(r=>({
    title:reportDisplayTitle(r.report_title||r.name||r.display_name,r.mode==='full'),
    full:r.mode==='full',
    summary:(r.mode==='full'?'模型对比、常见问题与逐例分析。':reportDisplayText(r.conclusion))+(r.local_only?' · 仅工作台可访问（同一 Wi-Fi）':''),
    models:r.models.map(autoShortModel),
    scope:`${r.case_count} 条用例 · ${r.video_count} 条视频`,
    href:r.shared_href||'#automatic-evaluation='+route(r.job_id)+'&reports='+route(key)
  }));
  if(task&&!task.shared_catalog&&task.evaluation_backend!=='automatic'){
    const ready=task.entries.filter(e=>readableRun(task,e));
    if(ready.length)reports.push({title:task.display_name+' · 当前结果对比 · 旧版',
      models:ready.map(entryLabel),
      href:'#report='+route(task.task_id)});
  }
  switchPage('task-reports');
  $('task-reports-title').textContent=task?.display_name||published[0].display_name;
  $('task-reports-description').textContent=(task?taskCopy(task,taskFlow(task)).description:published[0]?.description)||'';
  const example=task?.example||(task?.intake?intakeExample(task):published.find(r=>r.example)?.example||inputExample(state.boardExamples?.get(key)));
  $('task-detail-example').innerHTML=taskExample(example)+(task?.intake?`<a class="link-button" href="#materials=${route(key)}">查看全部用例与成片</a>`:'');
  $('task-models').innerHTML=modelSection(task,published)+(task&&!task.intake&&!SHARE?designButton(task.evaluation_backend==='automatic'?'add':'report',task.evaluation_backend==='automatic'?'+ 添加模型成片':'管理模型与评测',key):'');
  $('task-models-heading').textContent=SHARE?'已收录模型':'模型成片与新评测';
  $('task-detail-example').closest('details').hidden=!example;
  $('task-detail-example').closest('details').open=!!example;
  if(!SHARE){
    const links = published.filter(r=>!r.method_report).map(r=>({text:r.models.map(autoShortModel).join('、'),search:'source='+route(r.job_id)}));
    if(task?.entries.length && (!task.intake || !links.length))links.unshift({text:'当前模型',search:task.entries.map(e=>'dataset='+route(e.dataset_id)).join('&')});
    $('task-models').insertAdjacentHTML('beforeend',links.map(l=>'<p><a class="link-button" href="/evaluation-plan?'+l.search+'&amp;title='+route(task?.display_name||published[0].display_name)+'">创建新评测 · '+escapeHtml(l.text)+'</a></p>').join(''));
  }
  $('task-reports-count').textContent=`对比报告（${reports.length}）`;
  const renderReportLink=r=>`<li><div><h3>${escapeHtml(r.title)}</h3>
    ${r.summary?`<p>${escapeHtml(r.summary)}</p>`:''}<div class="report-list-meta"><span>${escapeHtml(r.models.join('、'))}</span>
    ${r.scope?`<span>${escapeHtml(r.scope)}</span>`:''}</div></div>
    <a class="btn primary" href="${escapeHtml(r.href)}">打开报告</a></li>`;
  const current=reports.filter(r=>r.full), old=reports.filter(r=>!r.full);
  $('task-reports-list').innerHTML=current.map(renderReportLink).join('')+(old.length?`<li class="old-report-group"><details ${current.length?'':'open'}><summary>旧版报告（${old.length}）</summary><ul>${old.map(renderReportLink).join('')}</ul></details></li>`:'')||'<li>暂无对比报告，添加模型成片后即可创建评测。</li>';
}
function completedReportCard(reports) {
  const report=reports.find(r=>r.mode==='full')||reports[0];
  return `<article class="board-card task-intro-card"><header><span class="type-badge">${escapeHtml(report.type)}</span></header>
    <h2>${escapeHtml(report.display_name)}</h2><p class="task-description">${escapeHtml(report.description||'')}</p>
    ${taskExample(report.example,{compact:true})}
    <footer><span class="dim">${report.mode==='full'?`最新报告 · ${report.case_count} 条用例 · ${report.models.length} 家模型`:`${reports.length} 份旧版报告`}</span>
      ${latestFullReportLink(reports,reportGroupKey(report))}
      ${reportListLink(reportGroupKey(report),'查看任务','btn primary task-open')}</footer></article>`;
}
function materialCard(task) {
  const info=task.intake;
  return `<article class="board-card task-intro-card"><header><span class="type-badge">${escapeHtml(info.type)}</span></header>
    <h2>${escapeHtml(task.display_name)}</h2><p class="task-description">${escapeHtml(task.description)}</p>
    ${taskExample(intakeExample(task),{compact:true})}
    <footer><span class="dim">${(()=>{const latest=(state.reportGroups.get(task.task_id)||[]).find(r=>r.mode==='full');return latest?`最新报告 · ${latest.case_count} 条用例 · ${latest.models.length} 家模型`:`素材库 · ${info.case_count} 条用例 · ${info.video_count} 条成片`;})()}</span>
    ${latestFullReportLink(state.reportGroups.get(task.task_id)||[],task.task_id)}
    ${reportListLink(task.task_id,'查看任务')}</footer></article>`;
}

async function showMaterials(key) {
  const task=state.tasks.find(t=>t.task_id===key && t.intake);
  if(!task){showBoard();notice('找不到这项任务。','error');return;}
  const inputs=await api('/api/tasks/'+route(key)+'/inputs');
  const byId=new Map(state.cases.map(c=>[c.case_id,c]));
  switchPage('materials');
  $('materials-title').textContent=task.display_name;
  $('materials-description').textContent=task.description;
  $('materials-count').textContent=`${inputs.length} 条用例 · ${task.entries.map(e=>entryLabel(e)+' '+state.datasets.find(d=>d.dataset_id===e.dataset_id).case_ids.length+' 条').join(' / ')}`;
  if(state.reportGroups.has(key)) $('materials-count').insertAdjacentHTML('beforeend',' · '+reportListLink(key,'查看对比报告','link-button'));
  const selector=$('materials-case');
  selector.innerHTML=inputs.map(row=>pickOption(row.case_id,row.display_name,row.case_id===task.intake.example_key)).join('');
  const figure=(label,asset)=>`<figure><figcaption>${escapeHtml(label)}</figcaption>${!asset?'<p class="dim">生成失败</p>':
    asset.kind==='image'?`<img src="/api/assets/${route(asset.asset_id)}/preview" alt="${escapeHtml(label)}">`:
    `<video controls playsinline preload="metadata" aria-label="${escapeHtml(label)}" src="/api/assets/${route(asset.asset_id)}/preview"></video>`}</figure>`;
  function renderCase(){
    const row=inputs.find(r=>r.case_id===selector.value);
    if(!row)return;
    const sample=row.sample, media=sample.media;
    $('materials-brief').textContent=task.intake.cases[row.case_id].brief||'';
    $('materials-instruction').textContent=sample.original_instruction;
    $('materials-inputs').innerHTML=(media.source_video?figure('原视频',media.source_video):'')+
      media.reference_images.map((ref,i)=>figure('参考图 '+(i+1),ref)).join('');
    $('materials-outputs').innerHTML=task.entries.map(e=>figure(entryLabel(e),byId.get(task.intake.cases[row.case_id].outputs[e.dataset_id])?.output.media.output_video)).join('');
  }
  selector.onchange=renderCase;
  renderCase();
}

function taskInputGroup(task) {
  const label=media=>[media.source_video?'原视频':'',media.reference_images?.length?'参考图':'','文本'].filter(Boolean).join(' + ');
  const ids=new Set((task.entries||[]).flatMap(entry=>state.datasets.find(d=>d.dataset_id===entry.dataset_id)?.case_ids||[]));
  const samples=state.cases.filter(row=>ids.has(row.case_id));
  const first=state.boardExamples?.get(task.task_id);
  if(!samples.length&&first)samples.push(first);
  const groups=[...new Set(samples.map(row=>label(row.sample.media)))];
  if(groups.length)return groups.length===1?groups[0]:'混合输入';
  // 归档报告只保留示例素材；成片不能算作任务的输入视频。
  const example=task.example||task.intake?.example;
  if(example){
    return label({source_video:example.images.some(m=>m.kind==='video'&&m.label==='原视频'),
      reference_images:example.images.filter(m=>m.kind!=='video')});
  }
  return '输入待补充';
}
function renderBoard() {
  const search=val('board-search').toLowerCase(), type=val('board-type');
  const input=val('board-input');
  const tasks=state.tasks.filter(t=>(!type||(t.intake?.type||t.task_type||designerType(taskFlow(t)))===type)&&
    [t.display_name,t.description,...(t.models||[]),...t.entries.map(entryLabel)].some(x=>x?.toLowerCase().includes(search)));
  const visible=report=>(!type||report.type===type)&&
    [report.display_name,report.type,...report.models].some(x=>x.toLowerCase().includes(search));
  const completed=[...state.reportGroups.entries()].filter(([key,reports])=>
    !state.tasks.some(task=>task.task_id===key)&&reports.some(visible)).map(([,reports])=>reports);
  const taskCard=t=>{
    if(t.shared_catalog)return `<article class="board-card task-intro-card"><header><span class="type-badge">${escapeHtml(t.task_type)}</span></header><h2>${escapeHtml(t.display_name)}</h2><p class="task-description">${escapeHtml(t.description)}</p><p class="dim">${t.case_count} 条已记录用例 · ${t.models.length} 家模型</p><footer><span class="dim">${t.reports.filter(r=>r.mode==='full').length} 份完整评测报告 · ${t.reports.filter(r=>r.mode!=='full').length} 份旧版</span>${reportListLink(t.task_id,'查看测试集','btn primary task-open')}</footer></article>`;
    if(t.intake)return materialCard(t);
    if(t.evaluation_backend==='automatic')return `<article class="board-card task-intro-card"><header><span class="type-badge">${escapeHtml(t.task_type)}</span></header><h2>${escapeHtml(t.display_name)}</h2><p>${escapeHtml(t.description)}</p><p class="dim">${t.case_count} 条用例 · ${t.entries.length} 家模型</p><footer>${latestFullReportLink(state.reportGroups.get(t.task_id)||[],t.task_id)}${reportListLink(t.task_id,'查看任务')}${designButton('add','+ 添加模型成片',t.task_id)}</footer></article>`;
    const flow=taskFlow(t), copy=taskCopy(t,flow);
    const row=state.boardExamples?.get(t.task_id);
    return `<article class="board-card task-intro-card"><header><span class="type-badge">${escapeHtml(designerType(flow))}</span>
      ${SHARE?'':designButton('archive','删除',t.task_id,'','link-button quiet')}</header>
      <h2>${escapeHtml(t.display_name)}</h2><p class="task-description">${escapeHtml(copy.description)}</p>
      ${taskExample(inputExample(row),{compact:true})}
      <details class="task-progress"><summary>评测进度 · ${t.entries.length} 组结果</summary>
        ${t.entries.map(e=>groupView(t,e,false)).join('')||'<p class="dim">还没有添加效果</p>'}</details>
      <footer>${reportListLink(t.task_id,'查看任务')}
        ${SHARE?'':designButton('add','+ 添加新效果',t.task_id,'','btn')}</footer></article>`;
  };
  const rows=[...tasks.map(task=>({group:taskInputGroup(task),html:taskCard(task)})),
    ...completed.map(reports=>({group:taskInputGroup(reports.find(r=>r.example)||reports[0]),html:completedReportCard(reports)}))];
  const allGroups=[...new Set([...state.tasks.map(taskInputGroup),...[...state.reportGroups.entries()]
    .filter(([key])=>!state.tasks.some(t=>t.task_id===key)).map(([,reports])=>taskInputGroup(reports.find(r=>r.example)||reports[0]))])];
  $('board-input').innerHTML=pickOption('','全部输入类型')+allGroups.map(g=>pickOption(g,g,g===input)).join('');
  const visibleRows=rows.filter(row=>!input||row.group===input);
  const groups=[...new Set(visibleRows.map(row=>row.group))];
  $('board-cards').innerHTML=groups.map(group=>`<section class="board-input-group"><header class="board-input-heading"><h2>${escapeHtml(group)}</h2><span>${visibleRows.filter(row=>row.group===group).length} 个测试集</span></header><div class="board-grid">${visibleRows.filter(row=>row.group===group).map(row=>row.html).join('')}</div></section>`).join('') || `<p class="empty">${search||type||input?'没有符合筛选条件的任务。':SHARE?'暂无已分享的报告。':'还没有评测任务，点击「+ 新建评测任务」开始。'}</p>`;
}
function showBoard() {
  ++reportSerial; state.taskId=null; state.reportTaskId=null; state.compare=null;
  closeDrawer(); switchPage('board'); renderBoard();
}
function designerControls(task) {
  const flow=taskFlow(task);
  $('report-description').textContent=taskCopy(task,flow).description;
  $('report-actions').innerHTML=(SHARE?'':designButton('add','+ 添加新效果',task.task_id,'','btn primary'))+
    designButton('share','分享报告')+designButton('print','导出 PDF');
  $('report-controls').innerHTML=`<div class="group-controls">${task.entries.map(e=>groupView(task,e,true)).join('')||'<p class="dim">等待添加第一组效果</p>'}</div>
    <details class="report-rules"><summary>评测维度与扣分说明</summary>${rulesView(flow,true)}<p>${escapeHtml((flow?.metadata?.open_questions||[]).join(' ')||taskCopy(task,flow).boundary)}</p></details>`;
}
async function loadDesignerData() {
  if(window.STATIC_SNAPSHOT?.task_catalog){
    const tasks=window.STATIC_SNAPSHOT.task_catalog.map(t=>({...t,shared_catalog:true,entries:[]}));
    Object.assign(state,{tasks,reportGroups:new Map(tasks.map(t=>[t.task_id,t.reports])),cases:[],datasets:[],flows:[],runs:[],boardExamples:new Map()});
    $('board-type').innerHTML=pickOption('','全部评测类型')+[...new Set(tasks.map(t=>t.task_type))].map(type=>pickOption(type,type)).join('');
    return;
  }
  const taskPath=SHARE?'tasks':'tasks?with_reports=1';
  const [items,cases,datasets,flows,runs]=await Promise.all([taskPath,'cases','datasets','flows','runs'].map(k=>api('/api/'+k)));
  const tasks=items.filter(item=>!item.job_id);
  const completedReports=items.filter(item=>item.job_id);
  const reportGroups=new Map();
  for(const report of completedReports){
    const key=reportGroupKey(report);
    if(!reportGroups.has(key))reportGroups.set(key,[]);
    reportGroups.get(key).push(report);
  }
  Object.assign(state,{tasks,reportGroups,cases,datasets,flows,runs});
  const byId=new Map(cases.map(row=>[row.case_id,row]));
  const firstCase=new Map(datasets.map(d=>[d.dataset_id,d.case_ids[0]]));
  const examples=await Promise.all(tasks.map(async task=>{
    const entry=task.entries.find(e=>byId.has(firstCase.get(e.dataset_id)));
    if(entry)return [task.task_id,byId.get(firstCase.get(entry.dataset_id))];
    if(!SHARE && !task.entries.length){
      const inputs=await api('/api/tasks/'+route(task.task_id)+'/inputs');
      return [task.task_id,inputs[0]];
    }
    return [task.task_id,null];
  }));
  state.boardExamples=new Map(examples);
  const types=[...new Set([...tasks.map(t=>t.intake?.type||t.task_type||designerType(taskFlow(t))),...completedReports.map(r=>r.type)])];
  const selected=$('board-type').value;
  $('board-type').innerHTML=pickOption('','全部评测类型')+types.map(t=>pickOption(t,t,t===selected)).join('');
}
async function loadPreviews() {
  for(const t of state.tasks) for(const e of t.entries) {
    const s=entryState(t,e);
    if(!['done','partial'].includes(s.kind)||previews.has(s.run.run_id))continue;
    const key=s.run.run_id;
    if(window.STATIC_SNAPSHOT) {
      const run=window.STATIC_SNAPSHOT[`/api/runs/${key}?view=compact`];
      const means=(run?.cases||[]).map(caseMean).filter(Number.isFinite);
      previews.set(key,{mean:meanOf(means),recheck:run?.recheck});
    } else previews.set(key,await api('/api/runs/'+route(key)+'/preview'));
  }
  if(!state.reportTaskId)renderBoard();
  else if(currentTask())designerControls(currentTask());
}
async function refreshDesigner() {
  await loadDesignerData();
  const task=currentTask();
  if(task && state.reportTaskId)await openReport(task.task_id,{tab:state.reportTab,caseKey:state.taskCaseKey});
  else showBoard();
  await loadPreviews();
}
async function initDesigner() {
  state.taskInclude=SHARE?{}:read('task-include',{});
  $('board-search').oninput=renderBoard; $('board-type').onchange=renderBoard;
  $('board-input').onchange=renderBoard;
  await loadDesignerData();
  const params=new URLSearchParams(location.hash.slice(1));
  const target=params.get('report');
  if(params.has('materials'))await showMaterials(params.get('materials'));
  else if(params.has('reports'))showTaskReports(params.get('reports'));
  else if(target && state.tasks.some(t=>t.task_id===target))await openReport(target); else showBoard();
  if(!window.STATIC_SNAPSHOT) state.timer=setInterval(async()=>{
    if(state.polling||!state.runs.some(r=>['queued','running'].includes(r.status)))return;
    state.polling=true;
    try {
      const next=await api('/api/runs');
      if(JSON.stringify(next)!==JSON.stringify(state.runs)){
        state.runs=next;
        if(currentTask())await openReport(state.taskId,{tab:state.reportTab,caseKey:state.taskCaseKey});else renderBoard();
        await loadPreviews();
      }
    }catch(error){notice(errorMessage(error),'error');}finally{state.polling=false;}
  },4000);
  document.querySelector('main').inert=false;
  await loadPreviews();
}

// 匹配只采用唯一候选。重名文件保留各自的相对路径，歧义交由设计师选择。
const filePath=file=>file.webkitRelativePath||file.relativePath||file.name;
const norm=s=>s.normalize('NFKC').toLowerCase().trim();
const numbers=s=>(s.match(/\d+/g)||[]).map(Number).join('-');
function matchVideos(cases,files) {
  const result=Array(cases.length).fill(-1), used=new Set();
  const aliases=cases.map(c=>[c.case_id,c.display_name,c.sample?.sample_id].filter(Boolean).map(norm));
  const caseCode=s=>s.match(/(?:^|[^a-z0-9])([a-z]+\d+-\d+)(?=$|[^a-z0-9])/i)?.[1];
  const names=files.map(f=>norm(f.name.replace(/\.[^.]+$/,'')));
  const levels=[
    (a,n)=>a===n,
    (a,n,i)=>filePath(files[i]).split('/').slice(0,-1).some(part=>norm(part)===a)||
      new RegExp('(?:^|[^a-z0-9])'+a.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:$|[^a-z0-9])').test(n),
    (a,n)=>caseCode(a)&&caseCode(a)===caseCode(n),
    (a,n)=>numbers(a)&&numbers(a)===numbers(n),
    (a,n)=>numbers(n)&&!numbers(n).includes('-')&&numbers(a).split('-').at(-1)===numbers(n)
  ];
  for(const test of levels) {
    const candidates=aliases.map((list,c)=>result[c]!==-1?[]:names.flatMap((name,i)=>
      !used.has(i)&&list.some(alias=>test(alias,name,i))?[i]:[]));
    for(const [c,hits] of candidates.entries()) if(hits.length===1&&candidates.filter(row=>row.includes(hits[0])).length===1){
      result[c]=hits[0];used.add(hits[0]);
    }
  }
  return result;
}
const videoFile=f=>/\.(mp4|webm|mov|m4v)$/i.test(f.name);
const pictureFile=f=>/\.(png|jpe?g|webp|gif)$/i.test(f.name);
async function parseInputFiles(files) {
  const buckets=new Map();
  for(const f of files){
    const parts=filePath(f).split('/'), filename=parts.pop();
    if(filename.startsWith('.')||parts.includes('__MACOSX'))continue;
    const key=parts.at(-1)||filename.replace(/(?:[._-](?:prompt|source|ref(?:erence)?[-_]?\d+))?\.[^.]+$/i,'');
    if(!/\.txt$/i.test(filename)&&!pictureFile(f)&&!videoFile(f))continue;
    if(!buckets.has(key))buckets.set(key,{case_id:key,display_name:key,pictures:[],instructions:[],sources:[]});
    const c=buckets.get(key);
    if(/\.txt$/i.test(filename))c.instructions.push(f);
    else if(pictureFile(f))c.pictures.push(f);
    else c.sources.push(f);
  }
  const cases=[];
  for(const c of buckets.values()){
    if(c.instructions.length!==1||c.sources.length>1)throw new Error(`用例「${c.case_id}」需要一份提示词文本，源视频最多一个。`);
    c.instruction=await c.instructions[0].text();
    if(!c.instruction.trim())throw new Error(`用例「${c.case_id}」的提示词为空。`);
    c.pictures.sort((a,b)=>a.name.localeCompare(b.name,'zh',{numeric:true}));
    cases.push(c);
  }
  if(!cases.length)throw new Error('没有找到用例，请选择含提示词文本的文件夹。');
  return cases.sort((a,b)=>a.case_id.localeCompare(b.case_id,'zh',{numeric:true}));
}
async function droppedFiles(transfer) {
  const fallback=[...transfer.files], entries=[...transfer.items].map(i=>i.webkitGetAsEntry?.()).filter(Boolean);
  async function walk(entry,path) {
    if(entry.isFile){
      const f=await new Promise((ok,fail)=>entry.file(ok,fail));f.relativePath=path+f.name;return [f];
    }
    const reader=entry.createReader(), result=[];
    while(true){
      const batch=await new Promise((ok,fail)=>reader.readEntries(ok,fail));
      if(!batch.length)break;
      for(const child of batch)result.push(...await walk(child,path+entry.name+'/'));
    }
    return result;
  }
  return entries.length?(await Promise.all(entries.map(e=>walk(e,'')))).flat():fallback;
}
let wizard=null;
const newGroup=()=>({name:'',files:[],matches:[],manual:new Map()});
const dialog=()=>$('design-dialog');
function openDialog(title,html) {
  $('design-title').textContent=title;$('design-content').innerHTML=html;$('design-error').hidden=true;
  if(!dialog().open)dialog().showModal();
}
function dialogError(error) {
  const text=errorMessage(error);
  if(!dialog().open)return notice(text,'error');
  $('design-error').hidden=false;$('design-error').textContent=text;
}
function setCases(cases) {
  wizard.cases=cases;
  for(const group of wizard.groups){
    group.manual.clear();
    group.matches=matchVideos(cases,group.files);
  }
}
function templateOptions() {
  const options=state.datasets.map((d,i)=>({key:'dataset:'+d.dataset_id,label:`${d.display_name||d.description||'用例集 '+(i+1)} · ${d.case_ids.length} 条`}));
  for(const t of state.tasks)options.push({key:'task:'+t.task_id,label:t.display_name+' · 任务用例'});
  return options;
}
async function selectTemplate(value) {
  const w=wizard;w.template=value;setCases([]);
  if(!value)return;
  const [kind,...tail]=value.split(':'),key=tail.join(':');
  let cases;
  if(kind==='task')cases=await api('/api/tasks/'+route(key)+'/inputs');
  else {
    const byId=new Map(state.cases.map(c=>[c.case_id,c]));
    cases=state.datasets.find(d=>d.dataset_id===key).case_ids.map(id=>byId.get(id));
  }
  if(w===wizard && w.template===value && w.path==='reuse')setCases(cases);
}
function inputPick(target,accept){
  return `<div class="file-pick" data-drop="${target}"><span>拖入文件或文件夹</span>
    <label>选择文件<input type="file" multiple accept="${accept}" data-files="${target}"></label>
    <label>选择文件夹<input type="file" multiple webkitdirectory data-files="${target}"></label></div>`;
}
function casePreview(cases){
  return `<details class="case-preview" open><summary>用例预览 · ${cases.length} 条</summary>${cases.map(c=>{
    const refs=c.pictures?.map(f=>f.name)||c.sample?.media?.reference_images||[];
    return `<article><b>${escapeHtml(c.display_name||c.case_id)}</b>
      <span class="dim">${refs.length} 张参考图${c.sources?.length||c.sample?.media?.source_video?' · 含源视频':''}</span>
      <p>${escapeHtml(c.instruction||c.sample?.original_instruction)}</p>
      ${refs.map(r=>typeof r==='string'?escapeHtml(r):mediaFigure(r,'参考图','image')).join(' ')}</article>`;
  }).join('')}</details>`;
}
function groupEditor(g,i) {
  const cases=wizard.cases, used=new Set(g.matches.filter(n=>n>=0));
  return `<section class="group-editor"><div class="group-title"><label>模型名称<input maxlength="200" data-model="${i}" value="${escapeHtml(g.name)}" placeholder="例如 Model_v3"></label>
    ${wizard.task?'':designButton('remove-group','移除','','data-index="'+i+'"','link-button')}</div>
    ${inputPick(i,'video/*,.mp4,.webm,.mov,.m4v')}
    <strong>已匹配 ${used.size}/${cases.length} 条</strong>
    <div class="match-table">${cases.map((c,j)=>`<label><span>${escapeHtml(c.display_name||c.case_id)}</span>
      <select data-match="${i}" data-case-index="${j}">${pickOption(-1,'缺少视频',!(g.matches[j]>=0))}${g.files.map((f,k)=>pickOption(k,filePath(f),g.matches[j]===k)).join('')}</select></label>`).join('')}</div>
    ${g.files.some((_,k)=>!used.has(k))?`<p class="hint">未匹配文件 · ${g.files.filter((_,k)=>!used.has(k)).map(f=>escapeHtml(filePath(f))).join('、')}</p>`:''}</section>`;
}
function drawWizard() {
  const w=wizard;
  const steps=['填写任务','准备评测用例','上传模型成片'];
  let html=w.task?`<p>沿用「${escapeHtml(w.task.display_name)}」的 ${w.cases.length} 条用例。只需上传这组新效果的视频。</p>`:
    `<ol class="wizard-steps">${steps.map((s,i)=>`<li class="${w.step===i?'current':''}">${i+1} · ${s}</li>`).join('')}</ol>`;
  if(w.step===0) {
    html+=`<label>任务名称<input id="wizard-name" maxlength="200" value="${escapeHtml(w.name)}" placeholder="例如：新品广告模型对比"></label>
      <label>任务说明<textarea id="wizard-description" maxlength="2000" placeholder="说明使用场景，以及最关心的问题">${escapeHtml(w.description)}</textarea></label>
      <label>任务类型<select id="wizard-type">${['视频生成','视频编辑'].map(t=>pickOption(t,t,t===w.taskType)).join('')}</select></label>
      <p class="material-note">准备每条用例的原始任务要求、参考图或原视频，以及各模型已生成的成片。系统会根据任务内容生成检查项。</p>`;
  }else if(w.step===1){
    html+=`<div class="path-options"><label><input type="radio" name="case-path" value="reuse" ${w.path==='reuse'?'checked':''}>复用已有用例集</label>
      <label><input type="radio" name="case-path" value="upload" ${w.path==='upload'?'checked':''}>上传全新用例</label></div>`;
    html+=w.path==='reuse'?`<label>选择用例集<select id="wizard-template">${pickOption('','请选择用例集')}${templateOptions().map(o=>pickOption(o.key,o.label,o.key===w.template)).join('')}</select></label>`:
      `<p class="hint">每个用例单独一个文件夹，放入 prompt.txt、参考图和可选的 source.mp4。多文件可用 S2-01.txt、S2-01.ref1.jpg、S2-01.source.mp4 命名。参考图按文件名排序。</p>${inputPick('inputs','.txt,image/*,video/*')}`;
    html+=casePreview(w.cases);
  }else{
    html+=w.groups.map(groupEditor).join('');
    if(!w.task)html+=designButton('more-group','+ 添加一组模型');
  }
  html+='<footer class="wizard-actions">';
  if(w.step>0&&!w.task)html+=designButton('prev','上一步');
  if(w.step<2)html+=designButton('next','下一步','','','btn primary');
  else{
    html+=designButton('save',w.task?'只添加效果':'保存任务');
    if(w.groups.length)html+=designButton('start',w.task?'添加并设置评测':'保存并设置评测','','','btn primary');
  }
  openDialog(w.task?'添加新效果':'新建评测任务',html+'</footer>');
}
async function openWizard(task) {
  const w={task,step:task?2:0,name:'',description:'',plan:task?.plan_id||'',taskType:'视频生成',path:'reuse',template:'',
    cases:[],groups:task?[newGroup()]:[],key:id('design'),assets:new WeakMap()};
  wizard=w;
  if(task){
    openDialog('添加新效果','<p>正在读取已有用例…</p>');
    const cases=await api('/api/tasks/'+route(task.task_id)+'/inputs');
    if(wizard!==w||!dialog().open)return;
    setCases(cases);
  }
  drawWizard();
}
async function acceptFiles(target,files) {
  const w=wizard;
  if(!w||w.working)return;
  if(target==='inputs'){
    const serial=(w.fileSerial||0)+1;w.fileSerial=serial;
    const rows=await parseInputFiles(files);
    if(wizard!==w||!dialog().open||w.path!=='upload'||serial!==w.fileSerial)return;
    setCases(rows);
  }
  else {
    const group=wizard.groups[Number(target)];
    const distinct=new Map(group.files.map(f=>[filePath(f),f]));
    for(const f of files)if(videoFile(f))distinct.set(filePath(f),f);
    if(!files.some(videoFile))throw new Error('请选择 MP4 或 WebM 等视频文件。');
    group.files=[...distinct.values()];group.matches=matchVideos(wizard.cases,group.files);
    for(const [i,path] of group.manual){
      const k=group.files.findIndex(f=>filePath(f)===path);
      if(k>=0)group.matches=group.matches.map(n=>n===k?-1:n);
      group.matches[i]=k;
    }
  }
  drawWizard();
}
async function uploadOnce(file,kind) {
  const cache=wizard.assets;
  if(!cache.has(file)){
    const result=await api('/api/assets?deduplicate=1&kind='+kind,file,{binary:true});
    cache.set(file,result.asset_id);
  }
  return cache.get(file);
}
async function saveWizard(start) {
  const w=wizard;
  const groups=start?w.groups:w.groups.filter(g=>w.task||g.name.trim()||g.files.length);
  for(const group of groups) {
    if(!group.name.trim()||w.cases.some((_,i)=>!(group.matches[i]>=0)))throw new Error('请填写模型名称，并为每条用例匹配一个视频。');
  }
  const payload={idempotency_key:w.key,groups:[]};
  if(!w.task){
    Object.assign(payload,{display_name:w.name.trim(),description:w.description.trim(),evaluation_backend:'automatic',task_type:w.taskType});
    if(w.path==='reuse'){
      const pos=w.template.indexOf(':');
      payload['template_'+w.template.slice(0,pos)+'_id']=w.template.slice(pos+1);
    }else{
      payload.cases=[];
      for(const c of w.cases){
        const refs=[];
        for(const file of c.pictures)refs.push(await uploadOnce(file,'image'));
        payload.cases.push({case_id:c.case_id,instruction:c.instruction,reference_image_ids:refs,
          source_video_id:c.sources[0]?await uploadOnce(c.sources[0],'video'):null});
      }
    }
  }
  for(const g of groups){
    const pairs=[];
    for(const [i,c] of w.cases.entries())pairs.push([c.case_id,await uploadOnce(g.files[g.matches[i]],'video')]);
    payload.groups.push({label:g.name.trim(),videos:Object.fromEntries(pairs)});
  }
  const result=await api(w.task?'/api/tasks/'+route(w.task.task_id)+'/entries':'/api/designer-tasks',payload);
  let failure;
  if(start && result.task.entries?.length){
    const params=new URLSearchParams({title:result.task.display_name,background:result.task.description||''});
    result.task.entries.forEach(e=>params.append('dataset',e.dataset_id));
    location.assign('/evaluation-plan?'+params);return;
  }
  if(start)for(const dataset of result.added){
    try{await api('/api/runs',{plan_id:result.task.plan_id,dataset_id:dataset,run_id:'run-'+dataset,idempotency_key:'start-'+dataset});}
    catch(e){failure=e;break;}
  }
  dialog().close();wizard=null;
  await loadDesignerData();
  if(state.taskInclude?.[result.task.task_id])state.taskInclude[result.task.task_id].push(...result.added);
  if(result.task.evaluation_backend==='automatic')showTaskReports(result.task.task_id);
  else await openReport(result.task.task_id);
  if(failure)notice('部分模型未开始评测。'+errorMessage(failure),'error');
  else notice(start?'评测已提交。':'任务已保存。','success');
}
async function archivedDialog() {
  const tasks=await api('/api/tasks/archived');
  openDialog('已删除任务',tasks.map(t=>`<div class="archived-row"><b>${escapeHtml(t.display_name)}</b>${designButton('restore','恢复',t.task_id)}</div>`).join('')||'<p>没有已删除的任务。</p>');
}
async function designerAction(b) {
  const action=b.dataset.design, task=state.tasks?.find(t=>t.task_id===b.dataset.task);
  if(action==='dismiss'){dialog().close();return;}
  if(action==='report'){await openReport(task.task_id);return;}
  if(action==='print'){window.print();return;}
  if(action==='share'){
    const base=SHARE?location.href:read('share-base','');
    openDialog('分享报告',`<label>${SHARE?'报告链接':'内网只读分享入口'}<input id="share-address" type="url" value="${escapeHtml(base)}"
      ${SHARE?'readonly':'placeholder="粘贴已启动的分享入口地址"'}></label>
      ${designButton('copy-share','复制报告链接')}`);
    return;
  }
  if(action==='copy-share'){
    const input=$('share-address');
    let link;
    try{link=new URL(input.value);}catch{throw new Error('请填写完整的内网分享入口地址。');}
    if(!['http:','https:'].includes(link.protocol)&&!(SHARE&&link.protocol==='file:'))throw new Error('请使用工作台分享入口的网页地址。');
    if(!SHARE)saved('share-base',link.origin+link.pathname);
    link.hash='report='+route(state.reportTaskId);
    input.disabled=false;input.value=link.href;input.select();
    if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(link.href);}
    else if(!document.execCommand('copy'))throw new Error('链接已选中，可按复制快捷键。');
    dialog().close();notice('已复制报告链接。','success');return;
  }
  if(SHARE)return;
  if(action==='new'||action==='add'){await openWizard(task||null);return;}
  if(action==='archived'){await archivedDialog();return;}
  if(action==='restore'){await api('/api/tasks/'+route(b.dataset.task)+'/restore',{});await refreshDesigner();await archivedDialog();return;}
  if(action==='archive'){
    if(confirm(`删除「${task.display_name}」？可在已删除任务中恢复。`)){await api('/api/tasks/'+route(task.task_id)+'/archive',{});await refreshDesigner();}
    return;
  }
  if(action==='evaluate'){
    const dataset=b.dataset.dataset, s=entryState(task,{dataset_id:dataset});
    if(retryUnfinished(s)){
      const retry=retryPlan(await snapshotRun(s.run.run_id));
      if(!retry)throw new Error('该历史记录缺少可复用的运行信息。');
      await api('/api/runs',retry.payload);
    }else await submitEntryRun(task,dataset);
    await refreshDesigner();return;
  }
  if(action==='prev'){wizard.step--;drawWizard();}
  if(action==='next'){
    if(!wizard.step&&!wizard.name.trim())throw new Error('请填写任务名称。');
    if(wizard.step===1){
      if(!wizard.cases.length)throw new Error('请先选择或上传用例。');
      await api('/api/designer-tasks/validate-inputs',{evaluation_backend:'automatic',cases:wizard.cases.map(c=>({
        case_id:c.display_name||c.case_id,instruction:c.instruction||c.sample.original_instruction}))});
      if(!wizard.groups.length)wizard.groups.push(newGroup());
    }
    wizard.step++;drawWizard();
  }
  if(action==='more-group'){wizard.groups.push(newGroup());drawWizard();}
  if(action==='remove-group'){wizard.groups.splice(Number(b.dataset.index),1);drawWizard();}
  if(action==='save'||action==='start')await saveWizard(action==='start');
}
document.addEventListener('input',e=>{
  if(!wizard)return;
  const t=e.target;
  if(t.id==='wizard-name')wizard.name=t.value;
  if(t.id==='wizard-description')wizard.description=t.value;
  if(t.hasAttribute('data-model'))wizard.groups[Number(t.dataset.model)].name=t.value;
});
document.addEventListener('change',async e=>{
  const t=e.target;
  try{
    if(t.hasAttribute('data-group-include')){
      const task=currentTask(),picked=[...document.querySelectorAll('[data-group-include]:checked')].map(b=>b.dataset.groupInclude);
      state.taskInclude[task.task_id]=picked;
      if(!SHARE)saved('task-include',state.taskInclude);
      await openReport(task.task_id,{tab:state.reportTab,caseKey:state.taskCaseKey});return;
    }
    if(!wizard)return;
    if(t.id==='wizard-type')wizard.taskType=t.value;
    if(t.name==='case-path'){wizard.path=t.value;wizard.template='';setCases([]);drawWizard();}
    if(t.id==='wizard-template'){const w=wizard;await selectTemplate(t.value);if(wizard===w&&dialog().open)drawWizard();}
    if(t.hasAttribute('data-files'))await acceptFiles(t.dataset.files,[...t.files]);
    if(t.hasAttribute('data-match')){
      const g=wizard.groups[Number(t.dataset.match)],i=Number(t.dataset.caseIndex),k=Number(t.value);
      if(k>=0){
        const previous=g.matches.indexOf(k);
        if(previous!==-1 && previous!==i)g.manual.set(previous,null);
        g.matches=g.matches.map(n=>n===k?-1:n);
      }
      g.manual.set(i,k>=0?filePath(g.files[k]):null);
      g.matches[i]=k;drawWizard();
    }
  }catch(error){dialogError(error);}
});
document.addEventListener('dragover',e=>{if(e.target.closest('[data-drop]'))e.preventDefault();});
document.addEventListener('drop',async e=>{
  const box=e.target.closest('[data-drop]');if(!box)return;
  e.preventDefault();
  try{await acceptFiles(box.dataset.drop,await droppedFiles(e.dataTransfer));}catch(error){dialogError(error);}
});
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-design]');if(!b||b.disabled)return;
  const modal=b.closest('dialog'),w=wizard;
  if(modal && w?.working)return;
  if(modal && w)w.working=true;
  if(modal)modal.querySelectorAll('button,input,select,textarea').forEach(el=>el.disabled=true);
  b.disabled=true;
  try{await designerAction(b);}catch(error){dialogError(error);}
  finally{
    if(w)w.working=false;
    b.disabled=false;
    if(modal)modal.querySelectorAll('button,input,select,textarea').forEach(el=>el.disabled=false);
  }
});
document.addEventListener('DOMContentLoaded',()=>{
  dialog().addEventListener('close',()=>{wizard=null;});
  dialog().addEventListener('cancel',e=>{if(wizard?.working)e.preventDefault();});
});
