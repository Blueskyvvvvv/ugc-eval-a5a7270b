/* 统一报告的阅读界面；数量与结论使用后端结果。 */
'use strict';
window.UnifiedReading = (() => {
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const stateNames={usable:'可用',unusable:'不可用',pending:'尚未判定',no_output:'无有效成片',scored:'已评分',incomplete:'部分评分',error:'执行失败'};
  const sec=t=>(t/1000).toFixed(2).replace(/\.00$/,'');
  const safe=url=>typeof url==='string'&&(url.startsWith('/api/')||window.STATIC_SNAPSHOT?.static_media?.includes(url))?esc(url):'';
  function caseRanking(report){
    const models=report.models.map(m=>({...m,topTwo:0,first:0}));
    const common=report.cases.filter(c=>c.in_comparison);
    const cases=common.filter(c=>models.every(m=>{
      const rows=c.results.filter(r=>r.model_id===m.model_id);
      return rows.length===1&&rows[0].state==='scored'&&Number.isFinite(rows[0].score);
    })).map(c=>{
      const rows=models.map(m=>c.results.find(r=>r.model_id===m.model_id));
      const ranks=Object.fromEntries(rows.map(r=>[r.model_id,1+rows.filter(other=>other.score>r.score).length]));
      for(const m of models){if(ranks[m.model_id]<=2)m.topTwo++;if(ranks[m.model_id]===1)m.first++;}
      return {id:c.id,ranks};
    });
    models.sort((a,b)=>b.topTwo-a.topTwo||b.first-a.first);
    for(const m of models)m.rank=1+models.filter(other=>other.topTwo>m.topTwo||(other.topTwo===m.topTwo&&other.first>m.first)).length;
    return {models,cases,total:cases.length,excluded:common.length-cases.length};
  }
  function mount(root,job,initialCase){
    const report=job.result.unified_report, stats=report.statistics, media=job.unified_media||{}, inputs=job.unified_inputs||{};
    const native=report.report_kind==='videoargus-native', modern=report.report_reading_version===2;
    // 已确认的三份完整报告使用逐例排名，旧版报告保留原口径。
    const ranking=report.ranking?{...report.ranking,models:report.ranking.models.map(m=>({...m,...report.models.find(x=>x.model_id===m.model_id)}))}:native&&['plan-ugc-full-20261206-fec00a22','plan-4f200a6d-af71-4791-9093-1411c813f542','plan-face-full-20261206-bea71a67'].includes(job.id)?caseRanking(report):null;
    const state={tab:initialCase?'cases':'overview',caseId:initialCase||report.cases[0]?.id,query:'',filter:!native&&!initialCase&&report.cases.some(c=>c.has_issue)?'issues':'all',category:'',model:'',includeUnknown:false,expandedGroups:new Set()};
    const evidence=new Map(report.evidence.map(e=>[e.id,e])), standards=new Map(report.standards.map(s=>[s.id,s]));
    let timelineVideo, previewSeek = 0;
    const previewDownloads = new WeakMap(), previewUrls = new Set();
    const pause=()=>root.querySelectorAll('video').forEach(v=>v.pause());
    const resultName=r=>r.state==='pending'&&r.decision?.provisional_value?'倾向'+stateNames[r.decision.provisional_value]:stateNames[r.state];
    const badge=r=>`<span class="ur-state ${esc(r.state)}">${esc(resultName(r))}</span>`;
    const selectedCategories=()=>report.category_groups?.[state.category]?.categories||[state.category];
    const selectedName=()=>report.category_groups?.[state.category]?.name||report.categories[state.category];
    const tentativeText=m=>Object.entries(m.tentative||{}).filter(([,n])=>n).map(([v,n])=>`${n} 条倾向${stateNames[v]}`).join('、');
    const caseButton=(cid,label,mid='')=>`<button type="button" data-ur-case="${esc(cid)}" ${mid?`data-ur-target-model="${esc(mid)}"`:''}>${esc(label)}</button>`;
    const labels=new Map(report.cases.flatMap(c=>c.results.flatMap(r=>(r.criteria||[]).filter(q=>q.label).map(q=>[q.id,q.label]))));
    const display=value=>{let text=String(value??'');for(const [id,label] of [...labels].sort((a,b)=>b[0].length-a[0].length))text=text.replaceAll(id,label);return esc(text);};
    const preview=id=>report.evidence.find(e=>e.kind==='poster'&&e.video_evidence_id===id);
    const poster=id=>{const e=preview(id);return e&&safe(media[e.id])?`poster="${safe(media[e.id])}"`:'';};
    function nativeBoundaries(){
      const notes=[...new Set([...(report.input_notes||[]),...(report.editorial?.boundaries||[]),
        '统计范围为已有共同成片。',
        '问题频次按用例去重，待确认观察单独保留。'])];
      return `<details class="ur-native-fold"><summary>结论适用范围</summary><div class="ur-native-fold-body">${notes.map(t=>`<p>${esc(reportDisplayText(t))}</p>`).join('')}</div></details>`;
    }
    const rankedModels=()=>ranking?ranking.models:[...report.models].sort((a,b)=>(Number.isFinite(b.mean_score)?b.mean_score:-Infinity)-(Number.isFinite(a.mean_score)?a.mean_score:-Infinity));
    const nativeCaseTitle=c=>{let title=c.title;for(const m of report.models){const suffix=' · '+m.name.split(' · ').pop();if(title.endsWith(suffix))title=title.slice(0,-suffix.length);}return title;};
    function nativeExamples(m, problemTitle, caseId){
      const examples=(m.reading?.examples||[]).filter(ex=>ex.kind==='issue'&&(!problemTitle||ex.problem_title===problemTitle)&&(!caseId||ex.case_id===caseId)&&ex.frame_ids.some(id=>evidence.has(id)&&safe(media[id]))).slice(0,caseId?1:Infinity);
      return examples.length?`<div class="ur-examples">${examples.map(ex=>{
        const c=report.cases.find(c=>c.id===ex.case_id);
        const frames=ex.frame_ids.map(id=>evidence.get(id)).filter(e=>e&&safe(media[e.id]));
        if(!c||!frames.length)return '';
        const criteria=c.results.find(r=>r.model_id===m.model_id)?.criteria||[];
        const caption=(ex.criterion_ids||[]).reduce((text,id)=>text.replaceAll(id,criteria.find(q=>q.id===id)?.label||id),ex.caption||'');
        const showRole=frames.some(e=>e.kind==='reference'||e.media_role==='source_video');
        const frameHtml=frames.map(e=>nativeEvidenceImage(e,c.id,m.model_id,m.name,ex.title,showRole)).join('');
        return `<section class="ur-example"><div class="ur-example-heading">${caseButton(c.id,nativeCaseTitle(c),m.model_id)}</div><h4>${display(ex.title)}</h4><figure class="ur-example-evidence"><div class="ur-example-frames">${frameHtml}</div>${caption?`<figcaption class="ur-example-caption">${display(caption)}</figcaption>`:''}</figure></section>`;
      }).join('')}</div>`:'';
    }
    function nativePatternCase(m,g){
      const candidates=[...new Set(g.case_ids)].map(cid=>{
        const c=report.cases.find(c=>c.id===cid),r=c?.results.find(r=>r.model_id===m.model_id);
        const readIssue=id=>id.startsWith(`${cid}/${m.model_id}/`)?r?.reading?.issues?.[Number(id.split('/').pop().slice(1))-1]:undefined;
        const issues=g.issue_ids.map(readIssue).filter(Boolean);
        const sample=g.selected_examples?.find(ex=>ex.case_id===cid);
        const primaryIssue=sample?.issue_ids?.map(readIssue).find(Boolean)||issues[0];
        const illustrated=(m.reading?.examples||[]).some(ex=>ex.kind==='issue'&&ex.problem_title===g.title&&ex.case_id===cid&&ex.frame_ids.some(id=>evidence.has(id)&&safe(media[id])));
        return {cid,c,r,primaryIssue,caption:sample?.caption||primaryIssue?.observed,illustrated};
      }).filter(x=>x.r&&x.primaryIssue).sort((a,b)=>Number(b.illustrated)-Number(a.illustrated));
      const selected=g.selected_examples?.length?g.selected_examples.map(ex=>candidates.find(x=>x.cid===ex.case_id)).filter(Boolean):candidates.slice(0,1);
      if(!g.selected_examples?.length&&candidates.length>1){
        const rest=candidates.slice(1),first=selected[0];
        // 优先复用问题配图；同等条件下选择不同问题表现的另一条视频。
        selected.push(rest.find(x=>x.illustrated===rest[0].illustrated&&x.primaryIssue.title!==first.primaryIssue.title)||rest[0]);
      }
      return `<div class="ur-pattern-samples">${selected.map(({cid,c,primaryIssue,caption,illustrated})=>{
        if(illustrated)return `<div class="ur-pattern-sample" data-ur-sample-case="${esc(cid)}">${nativeExamples(m,g.title,cid)}</div>`;
        return `<section class="ur-pattern-sample ur-example" data-ur-sample-case="${esc(cid)}"><div class="ur-example-heading">${esc(nativeCaseTitle(c))}</div><h4>${display(primaryIssue.title)}</h4>${caption?`<p class="ur-example-caption">${display(caption)}</p>`:''}<div class="ur-native-link">${nativeTimeLinks(cid,m.model_id,primaryIssue.evidence_seconds)||caseButton(cid,'回看视频',m.model_id)}</div></section>`;
      }).join('')}</div>`;
    }
    function nativePatterns(m){
      const groups=m.reading?.problem_patterns;
      if(!groups)return report.cases.filter(c=>c.in_comparison).length<2?'<p class="ur-muted">仅有一条共同用例，无法判断哪些问题反复出现。</p>'+nativeExamples(m):'<p class="ur-muted">这份报告尚未整理问题频次。</p>';
      const top=groups.filter(g=>g.count>0).slice(0,2);
      return top.length?`<div class="ur-problem-patterns">${top.map(g=>`<section class="ur-problem-pattern"><div class="ur-pattern-heading"><h4>${esc(g.title)}</h4><button type="button" class="ur-frequency ${g.count===1?'ur-frequency-single':''}" data-ur-pattern-cases="${esc(g.title)}" data-ur-model="${esc(m.model_id)}" aria-label="查看${esc(m.name)} · ${esc(g.title)}的 ${g.count} 条相关用例"><b>${g.count}</b> / ${g.total} 条 <span aria-hidden="true">↗</span></button></div><p>${esc(g.description)}</p>${nativePatternCase(m,g)}</section>`).join('')}</div>`:'<p class="ur-muted">本批没有足够明确的问题记录可统计。</p>';
    }
    function nativeComparison(models){
      return `<section class="ur-model-comparison"><div class="ur-overview-heading"><h2>模型对照</h2></div><div class="ur-table-scroll" tabindex="0" role="region" aria-label="模型优势、短板与适合场景"><table class="ur-comparison-table"><thead><tr><th scope="col">模型</th><th scope="col">${modern?'相对优势':'优势'}</th><th scope="col">${modern?'主要短板':'短板'}</th><th scope="col">${modern?'优势场景':'适合'}</th></tr></thead><tbody>${models.map(m=>`<tr><th scope="row"><strong>${esc(m.reading?.name||m.name)}</strong><small>${ranking?.total?`前两名 ${m.topTwo}/${ranking.total} · 第一名 ${m.first} 次`:`综合分 ${esc(m.mean_score??'—')} / 10`}</small></th><td><span class="ur-table-brief">${esc(m.reading?.table_summary?.strength||m.reading?.strength||'中文报告尚未生成。')}</span></td><td><span class="ur-table-brief">${esc(m.reading?.table_summary?.weakness||m.reading?.main_issues?.[0]||m.reading?.difference||'中文报告尚未生成。')}</span></td><td><span class="ur-table-brief">${esc(m.reading?.table_summary?.fit||m.reading?.fit||'现有报告未提供场景建议。')}</span></td></tr>`).join('')}</tbody></table></div></section>`;
    }
    function scoreBars(models){
      if(ranking?.total)return rankingBars(models);
      const note=ranking ? '现有用例评分未齐，综合分仅供参考。' : '固定 0–10 分量程 · 不是通过率';
      return `<section class="ur-score-chart"><div class="ur-overview-heading"><h2>综合分对比</h2><p class="ur-muted">${esc(note)}</p></div>${models.map(m=>`<div class="ur-score-row"><span>${esc(m.name)}</span><meter min="0" max="10" value="${Number.isFinite(m.mean_score)?m.mean_score:0}" aria-label="${esc(m.name)}综合分">${esc(m.mean_score??'暂无评分')}</meter><strong>${esc(m.mean_score??'—')}<small> / 10</small></strong></div>`).join('')}</section>`;
    }
    function rankingBars(models){
      return `<section class="ur-score-chart ur-leading-chart"><div class="ur-overview-heading"><h2>逐例领先情况</h2><p class="ur-muted">前两名次数优先，同次数再看第一名</p></div>${models.map(m=>`<div class="ur-leading-row"><div class="ur-leading-name"><span class="ur-rank-number">${m.rank}</span><strong>${esc(m.name)}</strong></div><div class="ur-leading-count"><meter min="0" max="${ranking.total||1}" value="${m.topTwo}" aria-label="${esc(m.name)}进入前两名 ${m.topTwo} / ${ranking.total} 条"></meter><strong>${m.topTwo}<small> / ${ranking.total} 条前两名</small></strong></div><div class="ur-leading-meta"><span>第一名 <b>${m.first}</b> 次</span><span>平均分 ${esc(m.mean_score??'—')}</span></div></div>`).join('')}${ranking.excluded?`<p class="ur-muted">另有 ${ranking.excluded} 条共同用例评分不完整，未纳入排名。</p>`:''}<details class="ur-native-fold"><summary>${report.current_results_only?'查看逐例名次':'查看逐例名次与原平均分排序'}</summary>${report.current_results_only?'':`<div class="ur-table-scroll"><table class="ur-ranking-table"><thead><tr><th>模型</th><th>当前名次</th><th>原平均分名次</th></tr></thead><tbody>${models.map(m=>`<tr><th>${esc(m.name)}</th><td>${m.rank}</td><td>${Number.isFinite(m.mean_score)?1+models.filter(other=>other.mean_score>m.mean_score).length:'—'}<small> · ${esc(m.mean_score??'—')} 分</small></td></tr>`).join('')}</tbody></table></div>`}<div class="ur-table-scroll"><table class="ur-ranking-table"><thead><tr><th>用例</th>${models.map(m=>`<th>${esc(m.name)}</th>`).join('')}</tr></thead><tbody>${ranking.cases.map(row=>{const c=report.cases.find(c=>c.id===row.id);return `<tr><th>${caseButton(c.id,nativeCaseTitle(c))}</th>${models.map(m=>`<td><span class="ur-place ${row.ranks[m.model_id]<=2?'ur-place-leading':''}">第 ${row.ranks[m.model_id]} 名</span><small>${esc(c.results.find(r=>r.model_id===m.model_id).score)} 分</small></td>`).join('')}</tr>`;}).join('')}</tbody></table></div><p class="ur-muted">每条用例按原始最终得分排序；同分并列、后续跳位（如 1、1、3、4）。第一名包含在前两名内；两项次数都相同则总排名并列。</p></details></section>`;
    }
    function runComparison(models){
      const comparison=report.run_comparison;
      if(!comparison)return '';
      const rows=models.map(model=>{
        const mid=model.model_id, before=comparison.before[mid], after=comparison.after[mid];
        return `<tr><th scope="row">${esc(model.name)}</th><td>${esc(before?.topTwo??'—')} → <b>${esc(after?.topTwo??'—')}</b></td><td>${esc(before?.first??'—')} → <b>${esc(after?.first??'—')}</b></td></tr>`;
      }).join('');
      return `<section class="ur-panel"><div class="ur-overview-heading"><h2>两轮评测对照</h2><p class="ur-muted">${esc(comparison.before_label)} → ${esc(comparison.after_label)}，${esc(comparison.case_count)} 条两轮评分齐全的用例</p></div><div class="ur-table-scroll"><table class="ur-ranking-table"><thead><tr><th scope="col">模型</th><th scope="col">前两名次数</th><th scope="col">第一名次数</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
    }
    function questionSetComparison(models){
      const c=report.question_set_comparison;
      if(!c)return '';
      const rows=models.map(m=>{
        const before=c.before[m.model_id],after=c.after[m.model_id];
        return `<tr><th scope="row">${esc(m.name)}</th><td>${esc(before?.score??'—')}</td><td><b>${esc(after?.score??'—')}</b></td><td>${esc(before?.severe??'—')} → ${esc(after?.severe??'—')}</td></tr>`;
      }).join('');
      return `<section class="ur-panel"><div class="ur-overview-heading"><h2>两套题评分对照</h2></div><div class="ur-table-scroll" tabindex="0" role="region" aria-label="八题与六题评分"><table class="ur-ranking-table"><thead><tr><th scope="col">模型</th><th scope="col">${esc(c.before_label)}总分</th><th scope="col">${esc(c.after_label)}总分</th><th scope="col">严重问题数</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
    }
    function nativeTimeLinks(cid,mid,spans){
      return (spans||[]).map(([start,end])=>`<button type="button" data-ur-case="${esc(cid)}" data-ur-target-model="${esc(mid)}" data-ur-example-time="${esc(start)}">${esc(start)}–${esc(end)} 秒 ↗</button>`).join(' ');
    }
    function nativeAudioReview(models,review){
      if(!review?.questions?.length)return '';
      return `<section class="ur-model-comparison"><div class="ur-overview-heading"><h2>${esc(review.title||'口播对比')}</h2></div>${review.questions.map(q=>{
        const rows=models.map(m=>{
          const a=review.answers[m.model_id]?.find(x=>x.id===q.id);
          const links=nativeTimeLinks(review.case_id,m.model_id,a?.evidence_seconds);
          return `<tr><th scope="row">${esc(m.name)}</th><td>${a?.score==null?'证据不足':`${esc(a.score)} / 10`}${a?.qualification?' · 待复核':''}</td><td>${display(a?.observation)}${a?.qualification?`<p class="ur-muted">${display(a.qualification)}</p>`:''}</td><td><div class="ur-native-link">${links||caseButton(review.case_id,'回看视频',m.model_id)}</div></td></tr>`;
        }).join('');
        return `<h3>${display(q.title)}</h3><div class="ur-table-scroll" tabindex="0" role="region" aria-label="${display(q.title)}"><table class="ur-comparison-table"><thead><tr><th scope="col">模型</th><th scope="col">得分</th><th scope="col">评测观察</th><th scope="col">回听原声</th></tr></thead><tbody>${rows}</tbody></table></div>`;
      }).join('')}</section>`;
    }
    function nativeAudioOverview(models){
      const summary=report.audio_overview;
      if(!summary)return nativeAudioReview(models,report.audio_review);
      const rows=models.map(m=>{
        const row=summary[m.model_id];
        return `<tr><th scope="row">${esc(m.name)}</th><td>${esc(row.clear)} / ${esc(row.total)}</td><td>${esc(row.issues)}</td><td>${esc(row.unknown)}</td></tr>`;
      }).join('');
      return `<section class="ur-model-comparison"><div class="ur-overview-heading"><h2>口播表现</h2></div><div class="ur-table-scroll" tabindex="0" role="region" aria-label="各模型口播表现"><table class="ur-comparison-table"><thead><tr><th scope="col">模型</th><th scope="col">口播符合要求</th><th scope="col">存在明确问题</th><th scope="col">证据不足</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
    }
    function naturalSummary(summary){
      return `<section class="ur-panel ur-native-summary ur-natural-summary"><h2>总体结论</h2><p>${display(summary.lead)}</p>${summary.shared_weakness?`<p><strong>共同短板</strong> ${display(summary.shared_weakness)}</p>`:''}</section>`;
    }
    function nativeOverview(){
      const ed=report.editorial, models=rankedModels(), leader=ranking?(ranking.total?models[0]:null):models.find(m=>Number.isFinite(m.mean_score));
      const leaders=leader?models.filter(m=>ranking?m.rank===1:m.mean_score===leader.mean_score):[];
      const common=ed?.common_issues?ed.common_issues.map(x=>x.description):(ed?.common_issue||'').split(/[；。]\s*/).map(t=>t.trim()).filter(Boolean);
      const summary=ed?.natural_summary?naturalSummary(ed.natural_summary):ed?`<section class="ur-panel ur-native-summary"><div class="ur-overview-heading"><h2>总体结论</h2></div><div class="ur-summary-grid"><div class="ur-leader-panel">${leader?`<p class="ur-score-lead"><span>${ranking?'逐例排名':'本批综合分'}${leaders.length>1?'并列':''}领先</span><strong>${esc(leaders.map(m=>m.name).join('、'))}</strong><b>${ranking?leader.topTwo:esc(leader.mean_score)}<small>${ranking?` / ${ranking.total} 条前两名`:' / 10'}</small></b></p>`:''}${modern?`<ul>${(ed.summary_points||[]).map(t=>`<li>${display(t)}</li>`).join('')}</ul>`:''}</div>${common.length?`<div class="ur-common-list"><h3>共同短板</h3><ul>${common.map((t,i)=>`<li><span class="ur-point-number" aria-hidden="true">${String(i+1).padStart(2,'0')}</span><span>${display(t)}</span></li>`).join('')}</ul></div>`:''}</div><details class="ur-native-fold"${modern?' hidden':''}><summary>展开完整总体分析</summary><div class="ur-native-fold-body">${ranking&&!modern?'<p class="ur-muted">以下文字沿用原报告，涉及综合分的比较仍指平均分，不代表本页的新排序。</p>':''}${ed.summary_points?`<ul>${ed.summary_points.map(t=>`<li>${display(t)}</li>`).join('')}</ul>`:display(ed.summary)}</div></details></section>`:`<div class="ur-overview-heading"><h2>模型对比</h2></div>`;
      const cards=models.map(m=>`<li class="ur-result ur-ranked-card"><header><div class="ur-model-heading">${ranking&&!ranking.total?'':`<span class="ur-rank-number">${ranking?m.rank:models.findIndex(v=>v.mean_score===m.mean_score)+1}</span>`}<h3>${esc(m.reading?.name||m.name)}</h3></div></header>${m.incomplete?`<p class="ur-muted">${m.incomplete} 条存在未完成评分项</p>`:''}${m.reading?`${nativePatterns(m)}${modern?'':`<details class="ur-native-fold"><summary>展开详细优势、短板与适合场景</summary><div class="ur-native-fold-body"><h4>优势</h4><p>${display(m.reading.strength)}</p><h4>短板</h4><ul>${m.reading.main_issues.map(t=>`<li>${display(t)}</li>`).join('')}</ul><p>${display(m.reading.difference)}</p><h4>${modern?'优势场景':'适合'}</h4><p>${display(m.reading.fit||'现有报告未提供场景建议。')}</p><div class="ur-native-link">${report.cases.filter(c=>c.results.some(r=>r.model_id===m.model_id)).map(c=>caseButton(c.id,c.title)).join('')}</div></div></details>`}`:'<p class="ur-muted">中文报告尚未生成。</p>'}</li>`).join('');
      const pending=report.summary_status!=='generated'?`<section class="ur-panel ur-warning"><h2>${['running','queued'].includes(job.status)?'评分已完成，正在生成中文报告':'评分已完成，中文报告未完成'}</h2><p>视频评分已保留，无需重新评测。</p><a href="/evaluation-plan?job=${encodeURIComponent(job.id)}">${['running','queued'].includes(job.status)?'查看报告生成进度':'补生成中文报告'}</a></section>`:'';
      const gaps=report.evaluation_gaps?.length?`<section class="ur-panel ur-warning"><h2>评分尚未齐全</h2><ul>${report.evaluation_gaps.map(text=>`<li>${esc(text)}</li>`).join('')}</ul></section>`:'';
      return pending+gaps+summary+runComparison(models)+questionSetComparison(models)+scoreBars(models)+nativeAudioOverview(models)+nativeComparison(models)+`<div class="ur-overview-heading"><h2>各模型容易出错的地方</h2></div><ol class="ur-ranked-models">${cards}</ol>`+nativeBoundaries();
    }
    function nativeEvidenceImage(e,cid,mid,name,title,showRole=false){
      const source=e.media_role==='source_video', role=source?'原片':e.kind==='reference'?'参考图':'成片';
      if(e.kind==='reference'||!Number.isFinite(e.time_ms)||source){
        return `<a href="${safe(media[e.id])}" target="_blank" rel="noopener" aria-label="放大${role}画面 · ${display(title)}"><img loading="lazy" src="${safe(media[e.id])}" alt="${role}画面：${display(title)}">${showRole?`<span>${role}</span>`:''}</a>`;
      }
      return `<button type="button" data-ur-case="${esc(cid)}" data-ur-target-model="${esc(mid)}" data-ur-example-time="${e.time_ms/1000}" aria-label="查看${esc(name)} · ${display(title)} · ${sec(e.time_ms)}秒的视频"><img loading="lazy" src="${safe(media[e.id])}" alt="${display(title)}，${sec(e.time_ms)}秒的画面"><i class="ur-frame-play" aria-hidden="true">▶</i><span>${sec(e.time_ms)} 秒 ↗</span></button>`;
    }
    function nativeIssueFrames(r,issue){
      const frames=(issue.evidence_ids||[]).map(id=>evidence.get(id)).filter(e=>e&&['frame','reference'].includes(e.kind)&&safe(media[e.id]));
      if(!frames.length){
        const links=nativeTimeLinks(r.case_id,r.model_id,issue.evidence_seconds);
        return links?`<div class="ur-native-link">${links}</div>`:'';
      }
      const showRole=frames.some(e=>e.kind==='reference'||e.media_role==='source_video');
      return `<div class="ur-example-frames">${frames.map(e=>nativeEvidenceImage(e,r.case_id,r.model_id,r.model_name,issue.title,showRole)).join('')}</div>`;
    }
    function criterionComparison(r){
      if(!r.baseline_criteria)return '';
      const observations=r.criteria.map(q=>{
        const previous=r.baseline_criteria[q.id];
        return `<section class="ur-native-issue"><h4>${display(q.label||q.criterion)}</h4><dl class="ur-comparison"><dt>上轮 · ${esc(previous?.score??'—')} / 10</dt><dd>${display(previous?.rationale||'暂无观察')}</dd><dt>本轮 · ${esc(q.score??'—')} / 10</dt><dd>${display(q.rationale||'暂无观察')}</dd></dl></section>`;
      }).join('');
      return `<details class="ur-native-fold"><summary>对照两轮逐题评分</summary><div class="ur-native-fold-body">${observations}</div></details>`;
    }
    const severeIssue=issue=>issue.severity==='severe'&&issue.observation_status==='explicit';
    function nativeIssue(r,issue){
      const severe=severeIssue(issue);
      return `<section class="ur-native-issue${severe?' ur-severe-detail':''}"><p class="ur-muted">${severe?'<span class="ur-severe-badge">严重问题</span> ':''}${esc(issue.category)}${issue.observation_status==='uncertain'?' · 待确认':''}</p><h4>${display(issue.title)}</h4><dl class="ur-comparison"><dt>原本要求</dt><dd>${display(issue.expected)}</dd><dt>评测观察</dt><dd>${display(issue.observed)}</dd></dl>${issue.qualification?`<p class="ur-muted">${display(issue.qualification)}</p>`:''}${nativeIssueFrames(r,issue)}</section>`;
    }
    function nativeResult(r){
      const ed=r.reading;
      const perfect=r.state==='scored'&&r.score===10&&ed&&
        !ed.issues?.length&&!ed.main_issues?.length&&!ed.limitations?.length&&!ed.has_conflict;
      const advantages=modern?(ed?.relative_advantages||[]).map(a=>a.text):(ed?.strength?[ed.strength]:[]);
      const severe=(ed?.issues||[]).filter(severeIssue);
      const primary=(ed?.main_issues||[]).filter(title=>!severe.some(issue=>issue.title===title)).slice(0,2);
      const severeList=severe.length?`<section class="ur-severe-list"><h4><span class="ur-severe-badge">严重问题</span></h4><ul>${severe.map(issue=>`<li>${display(issue.title)}</li>`).join('')}</ul></section>`:'';
      const main=perfect?'<p class="ur-muted">未发现明显问题</p>':ed?`${severeList}${advantages.length?`<div class="ur-case-strength"><span>${modern?'本条相对优势':'本条优势'}</span>${advantages.map(t=>`<p>${display(t)}</p>`).join('')}</div>`:''}${primary.length?`<div class="ur-case-concerns"><h4>主要问题</h4><ul class="ur-native-main">${primary.map(t=>`<li>${display(t)}</li>`).join('')}</ul></div>`:''}<details class="ur-native-fold"${report.show_case_issue_evidence&&ed.issues.length?' open':''}><summary>详细问题 · ${ed.issues.length} 项</summary><div class="ur-native-fold-body">${ed.issues.map(i=>nativeIssue(r,i)).join('')}${(ed.limitations||[]).map(x=>`<p class="ur-muted">${display(x.description)}</p>`).join('')}</div></details>`:'';
      const before=report.run_comparison?`<br><small>上轮 ${esc(r.baseline_score??'—')} / 10</small>`:'';
      if(r.comparison_status)return `<section class="ur-result ur-native-result"><header><h3>${esc(r.model_name)}</h3><span class="ur-native-score">—<small> / 10</small>${before}</span></header><p class="ur-muted">${esc(r.comparison_status)}</p><div class="ur-native-link">${caseButton(r.case_id,'查看视频对比',r.model_id)}</div></section>`;
      return `<section class="ur-result ur-native-result"><header><h3>${esc(ed?.name||r.model_name)}</h3><span class="ur-native-score">${esc(r.score??'—')}<small> / 10</small>${before}</span></header>${r.state!=='scored'?badge(r):''}${main}${criterionComparison(r)}${ed?`<div class="ur-native-link">${caseButton(r.case_id,'查看视频对比',r.model_id)}</div>`:''}</section>`;
    }
    function overview(){
      if(native)return nativeOverview();
      const bars=report.models.map(m=>`<div class="ur-rank"><div><b>${esc(m.name)}</b><strong>${m.usable}<small> / ${m.planned} 可用</small></strong></div><progress class="ur-bar" max="${m.planned||1}" value="${m.usable}" aria-label="${esc(m.name)}，${m.usable} / ${m.planned} 条可用"></progress><p>${m.planned ? Math.round(m.usable / m.planned * 100) : 0}% 已确认可用 · ${m.unusable} 不可用 · ${m.no_output} 无有效成片 · ${m.pending} 待确认${tentativeText(m)?`（${tentativeText(m)}）`:''}</p></div>`).join('');
      const matrixRow=(id,name,parent=false)=>`<tr class="${parent?'ur-parent-row':'ur-child-row'}"><th scope="row">${parent?`<button data-ur-expand="${esc(id)}" aria-expanded="${state.expandedGroups.has(id)}">${state.expandedGroups.has(id)?'−':'+'} ${esc(name)}</button>`:esc(name)}</th>${report.models.map(m=>{
        const c=parent?report.group_matrix.find(x=>x.model_id===m.model_id&&x.group===id):stats.problem_matrix.find(x=>x.model_id===m.model_id&&x.category===id);
        if(!c)return '<td>—</td>';
        const uncertain=c.incomplete_video_count+c.unknown_applicability_count;
        const cls=c.blocking_video_count?'blocking':c.affected_video_count?'warning':uncertain?'unknown':c.applicable_video_count?'clear':'unknown';
        const label=c.applicable_video_count?`${c.affected_video_count} / ${c.applicable_video_count}`:'—';
        const desc=`${m.name}，${name}：已发现 ${c.affected_video_count} 条，其中 ${c.blocking_video_count} 条影响使用；${uncertain} 条检查未完整`;
        return `<td><button class="ur-cell ${cls}" data-ur-category="${id}" data-ur-model="${esc(m.model_id)}" title="${esc(desc)}" aria-label="${esc(desc)}">${label}${uncertain?'<small>仍有待确认项</small>':''}</button></td>`;
      }).join('')}</tr>`;
      const matrix=report.category_groups?Object.entries(report.category_groups).map(([id,g])=>matrixRow(id,g.name,true)+(state.expandedGroups.has(id)?g.categories.map(cat=>matrixRow(cat,report.categories[cat])).join(''):'')).join(''):Object.entries(report.categories).map(([id,name])=>matrixRow(id,name)).join('');
      const cards=report.models.map(m=>`<article class="ur-model"><header><h3>${esc(m.name)}</h3><span class="ur-state ${m.usable?'usable':'pending'}">${m.usable} / ${m.planned} 可用</span></header><p class="ur-model-summary">${esc(m.text)}</p>${m.strengths.length?`<div class="ur-scene-links"><span>可用场景</span>${m.strengths.map(s=>s.members.usable.map(cid=>caseButton(cid,report.cases.find(c=>c.id===cid).title)).join(' ')).join('')}</div>`:'<p class="ur-muted">本批尚无已确认可用样本支持场景推荐。</p>'}</article>`).join('');
      const scenes=Object.entries(stats.scenes).map(([scene,s])=>`<tr><th>${esc(scene)}</th>${report.models.map(m=>{const x=s.models.find(v=>v.model_id===m.model_id);return `<td>${x.usable} / ${x.planned}<small>${x.pending?' · '+x.pending+' 待判定':''}</small></td>`;}).join('')}</tr>`).join('');
      return `<div class="ur-top"><section class="ur-panel"><h2>有几条能用</h2>${bars}<p class="ur-muted">按共同用例中的可用数量排列${stats.provisional?'；有待判定结果，暂不定胜负':''}。</p></section><section class="ur-panel"><h2>最容易出什么问题</h2><p class="ur-muted">已发现问题的视频数 / 适用视频数。点类别展开细项，点数字看用例；同一视频在每个大类内只计一次。</p><div class="ur-table-scroll"><table class="ur-matrix"><thead><tr><th>问题类别</th>${report.models.map(m=>`<th>${esc(m.name)}</th>`).join('')}</tr></thead><tbody>${matrix}</tbody></table></div><p class="ur-legend">橙：已发现问题　红：影响使用　灰：未查完或不适用</p></section></div><div class="ur-models">${cards}</div><section class="ur-panel"><h2>在哪些场景能用</h2><p class="ur-muted">可用条数 / 该场景共同用例数。样本少时只说明本批表现。</p><div class="ur-table-scroll"><table><thead><tr><th>场景</th>${report.models.map(m=>`<th>${esc(m.name)}</th>`).join('')}</tr></thead><tbody>${scenes}</tbody></table></div></section>`;
    }
    function matches(c){
      if(state.query&&!`${c.title} ${c.primary_scene}`.toLowerCase().includes(state.query.toLowerCase()))return false;
      if(state.filter==='issues'&&!c.has_issue)return false;
      if(state.filter==='differences'&&!c.has_difference)return false;
      if(state.filter==='pending'&&!c.has_pending)return false;
      if(state.category&&!c.in_comparison)return false;
      if(state.category&&!c.results.some(r=>(!state.model||r.model_id===state.model)&&(r.observations.some(o=>o.finding_state==='problem'&&o.category_ids.some(id=>selectedCategories().includes(id)))||state.includeUnknown&&r.output_state==='available'&&r.category_coverage.some(v=>selectedCategories().includes(v.category)&&(v.applicability==='unknown'||v.applicability==='applicable'&&!v.complete)))))return false;
      return true;
    }
    function resultCard(c,r){
      if(native)return nativeResult(r);
      const impactOrder={affects_use:0,undetermined:1,does_not_affect_use:2};
      const problems=r.observations.filter(o=>o.finding_state==='problem'&&(!state.category||o.category_ids.some(id=>selectedCategories().includes(id)))).sort((a,b)=>impactOrder[a.impact]-impactOrder[b.impact]);
      const unknown=r.observations.filter(o=>o.finding_state==='uncertain');
      const positive=r.observations.filter(o=>o.finding_state==='satisfied');
      const item=o=>{
        const frame=o.evidence_ids.map(id=>evidence.get(id)).find(e=>e?.kind==='frame'&&safe(media[e.id]));
        return `<button class="ur-finding ${o.impact==='affects_use'?'blocking':'warning'}" data-ur-finding="${esc(o.id)}" data-ur-model="${esc(r.model_id)}">${frame?`<img class="ur-thumb" loading="lazy" src="${safe(media[frame.id])}" alt="${sec(frame.time_ms)} 秒的观察画面">`:""}${o.expected?`<span class="ur-expected"><b>原本要求</b>${esc(o.expected)}</span>`:""}<span class="ur-actual"><b>${o.finding_state==='problem'?'实际':'观察'}</b>${esc(o.description)}</span>${o.finding_state==='problem'&&o.impact_reason?`<span class="ur-impact"><b>使用影响</b>${esc(o.impact_reason)}</span>`:""}<small>${o.category_ids.map(id=>esc(report.categories[id])).join(' · ')} · ${o.impact==='affects_use'?'影响使用':o.impact==='undetermined'?'影响待确认':o.finding_state==='uncertain'?'尚不能确定':'本次可接受'}</small></button>`;};
      return `<section class="ur-result"><header><h3>${esc(r.model_name)}</h3>${badge(r)}</header>${Number.isFinite(r.score)?`<p class="ur-muted">综合评分：${r.score} / 10 · 使用结论依据具体问题判断</p>`:""}${r.state==='pending'&&r.decision?.provisional_value?`<p class="ur-tentative">${esc(r.decision.provisional_reason)}<small>这是已有证据支持的使用倾向，不计入已确认可用数量。</small></p>`:r.state==='pending'?`<p class="ur-muted">${esc(r.decision?.reason||'现有材料还不足以给出使用倾向。')}</p>`:""}${r.in_comparison===false?'<p class="ur-muted">不计入共同范围的排名</p>':''}${r.output_state!=='available'?`<p>${esc(r.output_reason)}</p>`:''}${r.assessment_state==='error'?'<p class="ur-warning">检查未完成：有调用出错，不能当作模型错误。</p>':''}${r.assessment_state==='incomplete'?'<p class="ur-muted">已有结论仍保留，其他检查尚未完成。</p>':''}${problems.slice(0,2).map(item).join('')}${problems.length>2?`<details><summary>还有 ${problems.length-2} 个问题</summary>${problems.slice(2).map(item).join('')}</details>`:''}${!problems.length?'<p class="ur-muted">当前筛选下没有已确认问题。</p>':''}${unknown.length?`<details><summary>${unknown.length} 项看不清或还不能确定</summary>${unknown.map(item).join('')}</details>`:''}${positive.length?`<details class="ur-positive"><summary>${positive.length} 项已有正面观察</summary>${positive.map(o=>`<button class="ur-finding" data-ur-finding="${esc(o.id)}" data-ur-model="${esc(r.model_id)}">${esc(o.description)}</button>`).join('')}</details>`:''}<details><summary>逐项要求与检查结果</summary>${r.checks.map(ch=>`<p><b>${esc(standards.get(ch.standard_id)?.text)}</b><br>${esc(({satisfied:'已做到',accepted_deviation:'有偏差，本次可接受',violated:'未做到',uncertain:'尚不能确定',not_checked:'尚未检查',not_applicable:'不适用'})[ch.status])}${ch.reason?`<br><span class="ur-muted">${esc(ch.reason)}</span>`:''}</p>`).join('')}</details></section>`;
    }
    function requirementView(input){
      const raw=input.instruction||report.purpose||'',fields=[];
      const names={project_name:'项目',video_goal:'视频目标',duration:'时长',aspect_ratio:'画幅',visual_style:'视觉风格',render_quality:'画面质感',mood:'氛围',核心方向:'视频目标',视觉质感:'画面质感',节奏:'节奏',整体风格:'视觉风格'};
      const pairs=[...raw.matchAll(/"([^"\n]+)"\s*:\s*"((?:\\.|[^"\\])*)"/g)];
      for(const [,key,value] of pairs){if(!names[key]||fields.some(f=>f.label===names[key]))continue;let text=value;try{text=JSON.parse('"'+value.replace(/\n/g,'\\n').replace(/\r/g,'\\r')+'"');}catch{}fields.push({label:names[key],text});}
      if(!fields.length){
        const sections=raw.split(/\n\s*\n/).map(t=>t.trim()).filter(Boolean);
        for(const section of sections.slice(0,3)){const lines=section.split('\n'),heading=lines[0].replace(/^#+\s*/,'');fields.push({label:lines.length>1&&lines[0].startsWith('#')?heading:'任务要求',text:lines.length>1&&lines[0].startsWith('#')?lines.slice(1).join('\n'):section});}
      }
      const refs=(input.references||[]).filter(safe);
      return `<details class="ur-task-material"><summary>任务要求与参考图</summary><div class="ur-material-layout">${refs.length?`<aside><h3>参考图</h3><div class="ur-references">${refs.map((url,i)=>`<a href="${safe(url)}" target="_blank" rel="noopener"><img loading="lazy" src="${safe(url)}" alt="任务参考图 ${i+1}"><span>参考图 ${i+1} ↗</span></a>`).join('')}</div></aside>`:''}<div class="ur-requirements">${fields.map(f=>`<section><h4>${esc(f.label)}</h4><p>${esc(f.text)}</p></section>`).join('')}<details class="ur-raw-requirement"><summary>查看完整原始要求</summary><button type="button" data-ur-copy>复制原文</button><span class="ur-muted" data-ur-copy-status role="status"></span><pre>${esc(raw)}</pre></details></div></div></details>`;
    }
    function detail(c){
      const input=inputs[c.id]||{}, videos=[];
      if(input.source)videos.push({id:'source:'+c.id,name:'原片',url:input.source});
      c.results.forEach(r=>videos.push({id:r.video_evidence_id,model:r.model_id,name:r.model_name,url:media[r.video_evidence_id]}));
      const speech=report.audio_review_by_case?.[c.id];
      const audio=speech?nativeAudioReview(report.models,speech):'';
      return `<h2>${esc(native?nativeCaseTitle(c):c.title)}</h2><p class="ur-muted">${esc(c.primary_scene)}${c.in_comparison?'':' · 不在共同排名范围'}</p><div class="ur-videos">${videos.map(v=>`<figure data-ur-video-model="${esc(v.model||'source')}"><figcaption>${esc(v.name)}</figcaption>${safe(v.url)?`<video controls preload="metadata" muted playsinline ${poster(v.id)} src="${safe(v.url)}" aria-label="${esc(v.name)}视频" ${preview(v.id)?`style="aspect-ratio:${preview(v.id).width}/${preview(v.id).height}"`:''}></video><div class="ur-video-actions"><button type="button" data-ur-single-play aria-label="播放${esc(v.name)}">播放</button><button type="button" data-ur-mute aria-label="开启${esc(v.name)}声音" aria-pressed="false">开启声音</button><button type="button" data-ur-fullscreen aria-label="放大${esc(v.name)}">放大 ↗</button></div>`:'<p class="ur-muted">暂无可播放素材</p>'}</figure>`).join('')}</div><div class="ur-playback"><button data-ur-play>同步播放</button><button data-ur-pause>暂停</button><input type="range" aria-label="同步播放位置" min="0" max="${Math.max(...videos.map(v=>(preview(v.id)?.duration_ms||0)/1000),...c.results.map(r=>(r.duration_ms||0)/1000),0)}" step="0.1" value="0" data-ur-seek><output data-ur-time>0 秒</output></div><p class="ur-muted">默认静音 · 同步播放按相同秒数推进，不自动对齐剪辑。<span data-ur-play-error role="status"></span></p>${requirementView(input)}<div class="ur-results">${c.results.map(r=>resultCard(c,r)).join('')}</div>${audio}`;
    }
    function cases(){
      const rows=report.cases.filter(matches);
      if(!rows.some(c=>c.id===state.caseId))state.caseId=rows[0]?.id;
      const c=rows.find(c=>c.id===state.caseId);
      return `<div class="ur-filters"><input type="search" aria-label="搜索用例" placeholder="搜索用例或场景" value="${esc(state.query)}" data-ur-search><select aria-label="用例筛选" data-ur-filter>${Object.entries(native?{all:'全部用例',pending:'有未完成项'}:{all:'全部用例',issues:'有问题／生成失败',differences:'模型结论或问题类别不同',pending:'尚未判定'}).map(([v,l])=>`<option value="${v}" ${state.filter===v?'selected':''}>${l}</option>`).join('')}</select>${state.category?`<span>${esc(selectedName())}${state.model?' · '+esc(report.models.find(m=>m.model_id===state.model)?.name):''}</span><button data-ur-reset>清除问题筛选</button>`:''}</div><div class="ur-case-layout"><nav aria-label="用例目录">${rows.map(c=>`<button data-ur-case="${esc(c.id)}" aria-current="${c.id===state.caseId}"><b>${esc(native?nativeCaseTitle(c):c.title)}</b></button>`).join('')||'<p>没有匹配的用例</p>'}</nav><section class="ur-case-detail">${c?detail(c):'<p class="ur-muted">当前筛选下没有匹配用例，可清除筛选查看全部。</p>'}</section></div>`;
    }
    function draw(){
      previewSeek++;
      previewUrls.forEach(url=>URL.revokeObjectURL(url));
      previewUrls.clear();
      pause();root.innerHTML=`<article class="ur-report${native?' ur-native':''}"><header class="ur-header"><div><p class="ur-eyebrow">${esc(reportDisplayTitle(job.name||'视频评测报告',native&&['direct','full','trial'].includes(report.mode)))}</p><h1>${esc(native?'视频评测报告':reportDisplayTitle(report.headline))}</h1><p class="ur-report-meta"><span><b>${stats.models.length}</b> 家模型</span><span><b>${report.cases.filter(c=>c.in_comparison).length}</b> 条共同用例</span></p></div></header>${(native?[]:report.input_notes||[]).map(note=>`<p class="ur-warning">${esc(note)}</p>`).join('')}<nav class="ur-tabs" aria-label="报告视图"><button data-ur-tab="overview" aria-pressed="${state.tab==='overview'}">全局总览</button><button data-ur-tab="cases" aria-pressed="${state.tab==='cases'}">逐例对比</button></nav>${!native||report.summary_status==='unavailable'?`<p class="ur-scope">${stats.scope_basis==='historical_available_outputs'?'本报告比较已有共同成片，不能据此推算完整生成失败率。':'按共同测试计划统计，生成失败保留在分母中。'}${!native&&stats.models.some(m=>m.decision_basis_counts.historical_assessment)?' 部分结论沿用历史记录，不代表重新评测。':''}${report.summary_status==='unavailable'?(native?' 中文整理未完成，原始评分仍可查看。':' 短评暂未生成，数量和已有问题仍可查看。'):native&&report.editorial?.source==='automatic_reviewed'?' 中文内容根据评测记录整理，并经人工审阅。':native&&report.editorial?.source==='automatic'?' 中文内容由评测结果自动整理。':''}</p>`:''}${state.tab==='overview'?overview():cases()}<dialog class="ur-drawer" aria-label="问题详情"><button data-ur-close>关闭</button><div data-ur-drawer-body></div></dialog></article>`;
      const comparisonVideos=[...root.querySelectorAll('.ur-videos video')];
      comparisonVideos.forEach(v=>{
        const figure=v.closest('figure'),play=figure.querySelector('[data-ur-single-play]');
        const update=()=>{play.textContent=v.paused?'播放':'暂停';play.setAttribute('aria-label',play.textContent+figure.querySelector('figcaption').textContent);};
        v.addEventListener('play',()=>{timelineVideo=v;update();});v.addEventListener('pause',update);v.addEventListener('ended',update);
        v.addEventListener('error',()=>{if(!root.contains(v))return;root.querySelector('[data-ur-play-error]').textContent='部分视频加载失败，可继续阅读报告。';v.controls=true;});
        v.addEventListener('loadedmetadata',()=>{if(!root.contains(v))return;v.style.aspectRatio=v.videoWidth+'/'+v.videoHeight;updateDuration();});
        v.addEventListener('click',()=>v.paused?v.play().catch(playError):v.pause());
        v.addEventListener('fullscreenchange',()=>{v.controls=document.fullscreenElement===v;});
        v.addEventListener('webkitendfullscreen',()=>{v.controls=false;});
        v.controls=false;
      });
      const updateDuration=()=>{const lengths=comparisonVideos.map(v=>v.duration).filter(Number.isFinite);if(lengths.length)root.querySelector('[data-ur-seek]').max=Math.max(...lengths);};
      timelineVideo=comparisonVideos[0];comparisonVideos.forEach(v=>v.addEventListener('timeupdate',()=>{if(!root.contains(v)||timelineVideo!==v)return;const slider=root.querySelector('[data-ur-seek]');slider.value=v.currentTime;root.querySelector('[data-ur-time]').textContent=v.currentTime.toFixed(1)+' 秒';}));
    }
    function playError(){const e=root.querySelector('[data-ur-play-error]');if(e)e.textContent='视频暂未能播放，请稍后重试或打开单路视频。';}
    function seek(t){
      const slider=root.querySelector('[data-ur-seek]');
      if(slider){slider.value=t;root.querySelector('[data-ur-time]').textContent=t.toFixed(1)+' 秒';}
      root.querySelectorAll('.ur-videos video').forEach(v=>{if(v.readyState)v.currentTime=Math.min(t,Number.isFinite(v.duration)?v.duration:t);else v.addEventListener('loadedmetadata',()=>{v.currentTime=Math.min(t,v.duration);},{once:true});});
    }
    async function seekEvidence(t,mid){
      const stamp=++previewSeek;
      const video=[...root.querySelectorAll('.ur-videos figure')].find(f=>f.dataset.urVideoModel===mid)?.querySelector('video');
      const seekable=video?.seekable;
      const available=seekable&&Array.from({length:seekable.length},(_,i)=>seekable.start(i)<=t&&t<=seekable.end(i)).some(Boolean);
      if(!window.STATIC_SNAPSHOT?.buffer_video_for_seeking||!video||!t||available){seek(t);return;}
      const note=root.querySelector('[data-ur-play-error]');
      note.textContent='正在定位视频…';
      try{
        // 静态预览没有字节范围响应时，只完整读取被点击的那一路。
        if(!previewDownloads.has(video))previewDownloads.set(video,fetch(video.src).then(response=>{
          if(!response.ok)throw new Error('无法读取视频');
          return response.blob();
        }));
        const clip=await previewDownloads.get(video);
        if(stamp!==previewSeek||!root.contains(video))return;
        const url=URL.createObjectURL(clip);
        previewUrls.add(url);
        video.addEventListener('loadedmetadata',()=>{
          if(stamp!==previewSeek||!root.contains(video))return;
          timelineVideo=video;
          seek(t);
          note.textContent='';
        },{once:true});
        video.src=url;
      }catch{
        previewDownloads.delete(video);
        if(stamp===previewSeek&&root.contains(video))note.textContent='无法定位到该时间，可使用单路播放回看。';
      }
    }
    function focusVideo(mid){
      const videos=root.querySelector('.ur-videos');if(!videos)return;
      const target=[...videos.querySelectorAll('figure')].find(f=>f.dataset.urVideoModel===mid);
      (target||videos).scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      if(target){target.classList.remove('ur-video-highlight');void target.offsetWidth;target.classList.add('ur-video-highlight');target.addEventListener('animationend',()=>target.classList.remove('ur-video-highlight'),{once:true});}
    }

    function showFinding(mid,id){
      const c=report.cases.find(c=>c.id===state.caseId),r=c.results.find(r=>r.model_id===mid),o=r.observations.find(o=>o.id===id);
      const frames=[...new Map(o.evidence_ids.map(id=>evidence.get(id)).filter(e=>e&&['frame','reference'].includes(e.kind)).map(e=>[`${e.path}|${e.time_ms}`,e])).values()];
      const moments=[...new Set(o.occurrences.filter(p=>p.start_ms!==null).map(p=>p.start_ms))].sort((a,b)=>a-b);
      const peers=c.results.filter(x=>x.model_id!==mid).map(x=>({r:x,items:x.observations.filter(v=>v.category_ids.some(k=>o.category_ids.includes(k))&&v.finding_state==='problem')}));
      root.querySelector('[data-ur-drawer-body]').innerHTML=`<p>${esc(r.model_name)} · ${esc(c.title)}</p><h2>${esc(o.category_ids.map(id=>report.categories[id]).join(' · ')||'观察详情')}</h2><dl class="ur-comparison">${o.expected?`<dt>原本要求</dt><dd>${esc(o.expected)}</dd>`:""}<dt>实际</dt><dd>${esc(o.description)}</dd><dt>使用影响</dt><dd>${esc(o.impact_reason)}</dd></dl><p>${moments.map(t=>`<button data-ur-jump="${t/1000}">看 ${sec(t)} 秒</button>`).join(' ')||'尚无精确时间位置'}</p><div class="ur-evidence">${frames.filter(e=>safe(media[e.id])).map(e=>`<figure><img loading="lazy" src="${safe(media[e.id])}" alt="${e.kind==='reference'?'参考图':'观察画面'}"><figcaption>${e.time_ms!==null?sec(e.time_ms)+' 秒':'参考材料'}</figcaption></figure>`).join('')}</div><details><summary>查看对应要求原文</summary>${o.standard_ids.map(id=>`<p>${esc(standards.get(id)?.text)}</p>`).join('')}</details><h3>其他模型的同类问题</h3>${peers.map(x=>`<p><b>${esc(x.r.model_name)}</b>：${esc(x.items.map(v=>v.description).join('；')||'未记录同类已确认问题，不代表已经排除')}</p>`).join('')||'<p>本次只有一个模型。</p>'}${o.limitations.length?`<h3>还看不清什么</h3><p>${esc(o.limitations.join('；'))}</p>`:''}`;
      root.querySelector('dialog').showModal();
    }
    function showPatternCases(mid,title){
      const model=report.models.find(m=>m.model_id===mid);
      const group=model?.reading?.problem_patterns?.find(g=>g.title===title);
      if(!group)return;
      const cases=report.cases.filter(c=>group.case_ids.includes(c.id));
      const dialog=root.querySelector('dialog');
      dialog.setAttribute('aria-label','相关用例');
      dialog.querySelector('[data-ur-drawer-body]').innerHTML=`<h2>${esc(group.title)} · 相关用例</h2><p>${esc(model.name)}</p><div class="ur-native-link">${cases.map(c=>caseButton(c.id,nativeCaseTitle(c),mid)).join('')}</div>`;
      dialog.showModal();
    }
    root.onclick=async event=>{
      const b=event.target.closest('button');if(!b)return;
      if(b.dataset.urExpand){const id=b.dataset.urExpand;state.expandedGroups.has(id)?state.expandedGroups.delete(id):state.expandedGroups.add(id);draw();}
      else if(b.dataset.urTab){state.tab=b.dataset.urTab;draw();}
      else if(b.dataset.urCase){const same=state.tab==='cases'&&state.caseId===b.dataset.urCase;state.caseId=b.dataset.urCase;if(state.tab!=='cases'){state.query='';state.filter='all';state.category='';state.model='';}state.tab='cases';if(!same)draw();if(b.dataset.urExampleTime!==undefined)void seekEvidence(Number(b.dataset.urExampleTime),b.dataset.urTargetModel);focusVideo(b.dataset.urTargetModel);}
      else if(b.dataset.urPatternCases)showPatternCases(b.dataset.urModel,b.dataset.urPatternCases);
      else if(b.dataset.urCategory){state.category=b.dataset.urCategory;state.model=b.dataset.urModel||'';state.includeUnknown=Boolean(state.model)&&!stats.problem_matrix.some(c=>selectedCategories().includes(c.category)&&c.model_id===state.model&&c.affected_video_count);state.filter='all';state.query='';state.tab='cases';draw();}
      else if(b.hasAttribute('data-ur-reset')){state.category='';state.model='';draw();}
      else if(b.hasAttribute('data-ur-pause'))pause();
      else if(b.hasAttribute('data-ur-play')){const videos=[...root.querySelectorAll('.ur-videos video')];const t=Number(root.querySelector('[data-ur-seek]').value);seek(t);const results=await Promise.allSettled(videos.map(v=>v.play()));timelineVideo=[...videos].sort((a,b)=>(b.duration||0)-(a.duration||0))[0];const message=root.querySelector('[data-ur-play-error]');if(message)message.textContent=results.some(r=>r.status==='rejected')?'部分视频未能播放，请使用单路播放按钮重试。':'';}
      else if(b.hasAttribute('data-ur-single-play')){const v=b.closest('figure').querySelector('video');if(v.paused)await v.play().catch(playError);else v.pause();}
      else if(b.hasAttribute('data-ur-mute')){const v=b.closest('figure').querySelector('video');v.muted=!v.muted;b.textContent=v.muted?'开启声音':'静音';b.setAttribute('aria-pressed',String(!v.muted));b.setAttribute('aria-label',b.textContent+b.closest('figure').querySelector('figcaption').textContent);}
      else if(b.hasAttribute('data-ur-fullscreen')){
        const source=b.closest('figure').querySelector('video'),time=source.currentTime,dialog=root.querySelector('dialog');pause();
        const player=source.cloneNode(false);player.controls=true;player.removeAttribute('style');player.muted=source.muted;
        const content=root.querySelector('[data-ur-drawer-body]'),title=document.createElement('h2');title.textContent=b.closest('figure').querySelector('figcaption').textContent;
        content.replaceChildren(title,player);dialog.classList.add('ur-video-dialog');dialog.setAttribute('aria-label','视频放大');
        player.addEventListener('loadedmetadata',()=>{player.currentTime=time;},{once:true});
        dialog.addEventListener('close',()=>{player.pause();source.currentTime=player.currentTime;content.replaceChildren();dialog.classList.remove('ur-video-dialog');dialog.setAttribute('aria-label','问题详情');},{once:true});
        dialog.showModal();
      }
      else if(b.hasAttribute('data-ur-copy')){const text=inputs[state.caseId]?.instruction||report.purpose;const status=root.querySelector('[data-ur-copy-status]');try{await navigator.clipboard.writeText(text);status.textContent='已复制';}catch{status.textContent='请在下方原文中选择文字复制。';}}
      else if(b.hasAttribute('data-ur-close'))root.querySelector('dialog').close();
      else if(b.dataset.urJump!==undefined){root.querySelector('dialog').close();seek(Number(b.dataset.urJump));root.querySelector('.ur-videos').scrollIntoView({block:'center',behavior:'smooth'});}
      else if(b.dataset.urFinding)showFinding(b.dataset.urModel,b.dataset.urFinding);
    };
    root.onchange=event=>{if(event.target.matches('[data-ur-filter]')){state.filter=event.target.value;draw();}};
    root.oninput=event=>{if(event.target.matches('[data-ur-seek]'))seek(Number(event.target.value));if(event.target.matches('[data-ur-search]')){state.query=event.target.value;const pos=event.target.selectionStart;draw();const input=root.querySelector('[data-ur-search]');input.focus();input.setSelectionRange(pos,pos);}};
    draw();
  }
  return {mount,caseRanking};
})();
