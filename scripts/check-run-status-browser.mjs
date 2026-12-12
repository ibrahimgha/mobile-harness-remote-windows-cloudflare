import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {chromium,webkit}=require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const tempBase=fs.existsSync('D:/')?'D:/CodexTemp':os.tmpdir();
fs.mkdirSync(tempBase,{recursive:true});
const scratch=fs.mkdtempSync(path.join(tempBase,'codex-run-status-'));
const server=await createServer({configFile:false,cacheDir:path.join(scratch,'vite'),plugins:[react()],optimizeDeps:{noDiscovery:true,include:['react','react-dom/client','react-markdown','remark-gfm','rehype-raw','rehype-sanitize','lucide-react'],entries:['index.html']},server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
await server.listen();
console.log('Isolated App server ready');
let browser;
try {
 browser=await (process.argv.includes('--webkit')?webkit:chromium).launch({headless:true});
 console.log('Isolated browser ready');
 const page=await browser.newPage({viewport:{width:390,height:844}});
 page.on('pageerror',error=>console.log('Fixture page error:',error.message));
 await page.addInitScript(()=>{
  localStorage.setItem('control-token','isolated-fixture-token');
  const NativeWebSocket=window.WebSocket;
  window.WebSocket=class extends EventTarget {
   static OPEN=1;static CLOSED=3;readyState=1;
   constructor(url,protocols){super();if(new URL(String(url),location.href).pathname!=='/ws')return new NativeWebSocket(url,protocols);}
   send(){}close(){this.readyState=3;}
  };
 });
 const at=(minute)=>`2026-10-14T08:${minute}:00.000Z`;
 const summary={id:'status-fixture',title:'Stop timeline QC',projectName:'Isolated test',projectPath:'/test-only',createdAt:at('13'),updatedAt:at('17'),hasResponse:true};
 const settings={model:'gpt-6.1-sol',reasoningEffort:'medium',speed:'default',updatedAt:at('13')};
 const job={id:'old-stop',chatId:summary.id,projectPath:summary.projectPath,status:'stopped',createdAt:at('13'),finishedAt:at('14'),message:'Stopped from the remote for this chat',promptPreview:'old task',settings,textLength:8,command:[],logPaths:{}};
 const sidebarBase={...job,status:'running',createdAt:'2026-10-01T00:00:00Z',startedAt:'2026-10-01T00:00:00Z',finishedAt:undefined};
 const sidebarJobs={
  'stale-sidebar':[{...sidebarBase,id:'stale-run',chatId:'stale-sidebar',status:'completed',finishedAt:at('14')}],
  'real-sidebar':[{...sidebarBase,id:'real-run',chatId:'real-sidebar'}],
  'removed-sidebar':[],
  'queued-sidebar':[{...sidebarBase,id:'queued-run',chatId:'queued-sidebar',status:'queued'}]
 };
 const sidebarTitles={'stale-sidebar':'Finished old worker','real-sidebar':'Genuine long worker','removed-sidebar':'Removed old worker','queued-sidebar':'Genuine queue'};
 const cache=Object.fromEntries(Object.keys(sidebarJobs).map(id=>[id,[{...sidebarBase,id:id==='stale-sidebar'?'stale-run':id==='real-sidebar'?'real-run':id==='removed-sidebar'?'removed-run':'queued-run',chatId:id,status:id==='queued-sidebar'?'queued':'running'}]]));
 await page.addInitScript(cache=>{if(!localStorage.getItem('sidebar-qc-seeded')){localStorage.setItem('active-jobs-cache-v1',JSON.stringify(cache));localStorage.setItem('sidebar-qc-seeded','true');}},cache);
 const sidebarReads=new Set();
 let capacityRetry=null;
 let submittedJob=null;
 const jobs=()=>[capacityRetry,submittedJob,job].filter(Boolean);
 const messages=[
  {id:'old-prompt',role:'user',kind:'user_prompt',text:'Old task',createdAt:at('13')},
  {id:'new-prompt',role:'user',kind:'user_prompt',text:'New task after stopping',createdAt:at('15')},
  {id:'reply-15',role:'assistant',kind:'assistant_final',isFinal:true,text:'Newer reply',createdAt:at('15')},
  {id:'reply-17',role:'assistant',kind:'assistant_final',isFinal:true,text:'Newest reply',createdAt:at('17')}
 ];
 messages.push({id:'injected-policy',role:'user',kind:'user_prompt',text:'# AGENTS.md instructions for C:\\fixture\nInjected policy fixture',createdAt:at('18')});
 await page.route('**/api/**',route=>{
  const pathname=new URL(route.request().url()).pathname;
  let body={ok:true};
  if(pathname==='/api/state')body={access:{mode:'full'},bridge:{mode:'simulation',targetTitle:'Fixture',controlEnabled:false,platform:'win32'},server:{name:'QC ONLY',uptimeSeconds:1},runner:{mode:'simulation',settings,settingsOptions:{models:['gpt-6.1-sol'],reasoningEfforts:['medium'],speeds:['default']},activeJobs:0,queuedJobs:capacityRetry?1:0,recentJobs:jobs(),usage:null},recentEvents:[]};
  else if(pathname==='/api/chats')body={projects:[{projectName:summary.projectName,projectPath:summary.projectPath,chats:[summary,...Object.entries(sidebarTitles).map(([id,title])=>({...summary,id,title}))]}],activeRuns:[]};
  else if(/^\/api\/chats\/[^/]+\/jobs$/.test(pathname)&&Object.hasOwn(sidebarJobs,pathname.split('/')[3])){const id=pathname.split('/')[3];sidebarReads.add(id);body={jobs:sidebarJobs[id]};}
  else if(pathname.endsWith('/jobs'))body={jobs:jobs(),activeJobs:0,queuedJobs:capacityRetry?1:0};
  else if(pathname==='/api/chats/status-fixture')body={...summary,messages,lastPrompt:messages[1],lastResponse:messages[3],messagePage:{hasMore:false,visibleTurns:2,totalTurns:2}};
  else if(pathname==='/api/chats/activity')body={activeRuns:[]};
  return route.fulfill({contentType:'application/json',body:JSON.stringify(body)});
 });
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?chat=status-fixture`,{waitUntil:'domcontentloaded',timeout:30000});
 console.log('Navigated to mobile App');
 try { await page.getByText('Newest reply',{exact:true}).waitFor(); }
 catch(error){console.log('Fixture state:',await page.locator('body').innerText());throw error;}
 assert.equal(await page.locator('.chat-workspace').getAttribute('data-composer-overlap'),'true','real App mounts the mobile composer observer after authentication');
 assert.equal(await page.locator('.chat-content').getByText('Injected policy fixture',{exact:true}).count(),0);
 await page.getByRole('button',{name:'Open menu',exact:true}).click();
 await page.waitForFunction(()=>{const cache=JSON.parse(localStorage.getItem('active-jobs-cache-v1')||'{}');return !cache['stale-sidebar']&&!cache['removed-sidebar']&&cache['real-sidebar']?.[0]?.activityUnverified===false;});
 assert.equal(sidebarReads.size,4,'all cached active chats are revalidated without selecting them');
 assert.equal(await page.getByRole('button',{name:/Finished old worker/}).locator('.chat-active-indicator').count(),0);
 assert.equal(await page.getByRole('button',{name:/Removed old worker/}).locator('.chat-active-indicator').count(),0);
 assert.equal(await page.getByRole('button',{name:/Genuine long worker/}).locator('.chat-active-indicator.is-running').count(),1,'a genuinely long-running worker remains visible');
 assert.equal(await page.getByRole('button',{name:/Genuine queue/}).locator('.chat-active-indicator').count(),1);
 await page.getByText('Appearance',{exact:true}).click();
 const showInstructions=page.getByRole('checkbox',{name:'Show injected instructions',exact:true});
 assert.equal(await showInstructions.isChecked(),false);
 await showInstructions.check();
 await page.getByRole('button',{name:'Close menu',exact:true}).click();
 await page.locator('.chat-content').getByText('Injected policy fixture',{exact:true}).waitFor();
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('.chat-content').getByText('Injected policy fixture',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Open menu',exact:true}).click();
 await page.getByText('Appearance',{exact:true}).click();
 assert.equal(await showInstructions.isChecked(),true);
 await showInstructions.uncheck();
 await page.getByRole('button',{name:'Close menu',exact:true}).click();
 assert.equal(await page.locator('.chat-content').getByText('Injected policy fixture',{exact:true}).count(),0);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.getByText('Newest reply',{exact:true}).waitFor();
 assert.equal(await page.locator('.chat-content').getByText('Injected policy fixture',{exact:true}).count(),0);
 for(let refresh=0;refresh<3;refresh++){
  await page.locator('.chat-content').getByText('Stopped from the remote for this chat',{exact:true}).waitFor();
  const text=await page.locator('.chat-content').innerText();
  assert.ok(text.indexOf('Stopped from the remote')<text.indexOf('Newer reply'));
  assert.ok(text.indexOf('Newer reply')<text.indexOf('Newest reply'));
  assert.equal(text.split('Stopped from the remote').length-1,1);
  await page.getByRole('button',{name:'Chat actions',exact:true}).click();
  await page.getByRole('button',{name:'Refresh this chat',exact:true}).click();
  await page.getByText('Newest reply',{exact:true}).waitFor();
 }
 console.log('PASS: actual mobile App keeps stop notice before newer replies through repeated refreshes; no real jobs or credentials.');
 console.log('PASS: actual mobile App hides injected instructions by default; Appearance opt-in and opt-out survive reloads without hiding genuine prompts/replies.');
 const capacityNow=Date.parse('2026-10-19T10:55:13.900Z');
 await page.clock.install({time:new Date(capacityNow)});
 capacityRetry={...job,id:'capacity-retry',status:'queued',finishedAt:undefined,createdAt:new Date(capacityNow).toISOString(),promptPreview:'resume',capacityRetryOfJobId:'capacity-failure',notBefore:new Date(capacityNow+300000).toISOString()};
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('.command-queue .queue-actions time').waitFor();
 await page.clock.pauseAt(new Date(capacityNow+60000));
 assert.equal(await page.locator('.queue-actions time').textContent(),'Capacity retry in 4:00');
 assert.equal(await page.locator('.job-strip-label').textContent(),'Capacity retry in 4:00');
 await page.clock.runFor(2000);
 assert.equal(await page.locator('.queue-actions time').textContent(),'Capacity retry in 3:58');
 await page.clock.fastForward(300000);
 assert.equal(await page.locator('.queue-actions time').textContent(),'Capacity retry ready');
 console.log('PASS: mobile capacity queue and banner count down without an active worker and never claim a queued retry is running.');
 sidebarJobs['real-sidebar']=[];sidebarJobs['queued-sidebar']=[];
 await page.clock.fastForward(31000);
 await page.waitForFunction(()=>{const c=JSON.parse(localStorage.getItem('active-jobs-cache-v1')||'{}');return !c['real-sidebar']&&!c['queued-sidebar'];});
 console.log('PASS: cached 100+ hour ghosts clear automatically; genuine old workers/queues survive validation; missed completions clear on background refresh without selecting chats or cancelling work.');
  const rateNow=await page.evaluate(()=>Date.now());
  capacityRetry={...capacityRetry,id:'rate-retry',capacityRetryOfJobId:undefined,rateLimitRetryOfJobId:'rate-failure',promptPreview:'Original prompt to resend',notBefore:new Date(rateNow+480000).toISOString()};
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('.command-queue .queue-actions time').waitFor();
  assert.equal(await page.locator('.queue-actions time').textContent(),'Rate limit retry in 8:00');
  await page.clock.runFor(2000);
  assert.equal(await page.locator('.queue-actions time').textContent(),'Rate limit retry in 7:58');
  assert.equal(await page.locator('.job-strip-label').textContent(),'Rate limit retry in 7:58');
  console.log('PASS: mobile eight-minute rate-limit countdown ticks in queue and banner without an active worker.');
  const editor=page.getByRole('textbox',{name:'New prompt'});
  await editor.fill('Previously written half prompt');
  await editor.evaluate(e=>{const s=getSelection(),r=document.createRange();r.selectNodeContents(e);r.collapse(false);s.removeAllRanges();s.addRange(r);});
  await editor.press('Shift+Enter');await editor.press('Shift+Enter');
  const beforePaste=await editor.evaluate(async e=>{const m=await import('/src/composerDOM.ts');return {text:m.composerDOMSnapshot(e).text,selection:m.composerDOMSelection(e)};});
  const expectedPaste=beforePaste.text.slice(0,beforePaste.selection.start)+'PASTED\nsecond line'+beforePaste.text.slice(beforePaste.selection.end);
  await editor.evaluate(e=>{const data=new DataTransfer();data.setData('text/plain','PASTED\nsecond line');e.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));});
  assert.equal(await editor.textContent(),expectedPaste);
  await editor.evaluate(e=>{const s=getSelection(),r=document.createRange();r.setStart(e.firstChild,11);r.setEnd(e.firstChild,18);s.removeAllRanges();s.addRange(r);const data=new DataTransfer();data.setData('text/plain','REPLACED');e.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));});
  assert.equal(await editor.textContent(),expectedPaste.slice(0,11)+'REPLACED'+expectedPaste.slice(18));
  const domCases=await page.evaluate(async()=>{
    const {composerDOMSnapshot,composerDOMSelection}=await import('/src/composerDOM.ts');
    const cases=[['foo<div><br></div>','foo\n'],['foo<div><br></div><div><br></div>','foo\n\n'],['<div>foo</div><div>bar</div>','foo\nbar'],['foo<br><br>','foo\n'],['foo\n\n','foo\n\n'],['<div>foo</div><div>🙂bar<br></div>','foo\n🙂bar']];
    return cases.map(([html,expected])=>{const e=document.createElement('div');e.contentEditable='true';e.innerHTML=html;document.body.append(e);const snapshot=composerDOMSnapshot(e);const point=snapshot.pointAt(expected.length);const range=document.createRange();range.setStart(point.node,point.offset);range.collapse(true);getSelection().removeAllRanges();getSelection().addRange(range);const selection=composerDOMSelection(e);e.remove();return {expected,actual:snapshot.text,caret:selection?.end};});
  });
  for(const c of domCases){assert.equal(c.actual,c.expected);assert.equal(c.caret,c.expected.length);}
  console.log('PASS: actual App pastes after native blank lines, replaces an intentional selection, and maps DIV/BR/emoji/trailing-newline carets consistently.');
  await page.clock.resume();
  let releasePost;
  let heldQueuedJob;
  let disposition = 'started';
  await page.route('**/api/chats/status-fixture/prompt', async route => {
    const {text,clientRequestId}=route.request().postDataJSON();
    heldQueuedJob=disposition==='queued'
      ? {...job,id:clientRequestId,clientRequestId,status:'queued',finishedAt:undefined,promptPreview:text,queuePosition:2}
      : null;
    await new Promise(resolve => { releasePost = resolve; });
    if (disposition === 'failed') {
      return route.fulfill({status:400,json:{ok:false,message:'Fixture rejected prompt'}});
    }
    if(disposition==='queued'){
      submittedJob=heldQueuedJob;
      return route.fulfill({json:{ok:true,disposition,job:submittedJob}});
    }
    return route.fulfill({json:{ok:true,disposition}});
  });
  const send = page.getByRole('button',{name:'Send prompt',exact:true});
  const bubble = text => page.locator('.chat-content').getByText(text,{exact:true});
  async function sendWhileWaiting(text) {
    releasePost = undefined;
    await editor.fill(text);
    await send.click();
    await bubble(text).waitFor({timeout:3000});
    assert.equal(await page.getByText('Server received',{exact:true}).count(),0);
    assert.equal(typeof releasePost,'function','POST is still held open');
  }
  const prompt = 'Immediate bubble before the server replies';
  await sendWhileWaiting(prompt);
  await page.getByRole('button',{name:'Chat actions',exact:true}).click();
  await page.getByRole('button',{name:'Refresh this chat',exact:true}).click();
  await page.clock.fastForward(40000);
  await bubble(prompt).waitFor({timeout:3000});
  assert.equal(await bubble(prompt).count(),1);
  releasePost();
  await page.getByText('Server received',{exact:true}).waitFor();
  assert.equal(await bubble(prompt).count(),1);
  messages.push({id:'echo',role:'user',kind:'user_prompt',text:prompt,createdAt:new Date(await page.evaluate(()=>Date.now())).toISOString()});
  messages.push({id:'echo-confirmed',role:'assistant',kind:'assistant_final',isFinal:true,text:'Echo confirmed',createdAt:messages.at(-1).createdAt});
  await page.getByRole('button',{name:'Chat actions',exact:true}).click();
  await page.getByRole('button',{name:'Refresh this chat',exact:true}).click();
  await bubble('Echo confirmed').waitFor();
  assert.equal(await bubble(prompt).count(),1);
  await page.clock.fastForward(5000);
  disposition='queued';
  const queuedPrompt='Queued fixture prompt';
  await sendWhileWaiting(queuedPrompt);
  await page.evaluate(text=>{
    const workspace=document.querySelector('.chat-workspace');
    const samples=[];
    const sample=()=>samples.push([...workspace.querySelectorAll('.chat-content article p, .command-queue .queue-preview')].filter(p=>p.textContent===text&&p.getClientRects().length).length);
    const observer=new MutationObserver(sample);
    observer.observe(workspace,{subtree:true,childList:true,attributes:true,characterData:true});
    sample();
    window.stopBubbleObservation=()=>{observer.disconnect();sample();return samples;};
  },queuedPrompt);
  const queueCard=page.locator('.command-queue .queue-preview').getByText(queuedPrompt,{exact:true});
  // The queue poll can beat the send acknowledgment.
  submittedJob=heldQueuedJob;
  await page.getByRole('button',{name:'Chat actions',exact:true}).click();
  await page.getByRole('button',{name:'Refresh this chat',exact:true}).click();
  await queueCard.waitFor();
  assert.equal(await bubble(queuedPrompt).count(),0);
  releasePost();
  await page.getByText('Queued on server',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Chat actions',exact:true}).click();
  await page.getByRole('button',{name:'Refresh this chat',exact:true}).click();
  await page.clock.fastForward(40000);
  assert.equal(await queueCard.count(),1);
  assert.equal(await bubble(queuedPrompt).count(),0);
  // Starting the job removes the card before its transcript is available.
  const startTime=await page.evaluate(()=>Date.now());
  const precedingAt=new Date(startTime-1000).toISOString();
  messages.push({id:'preceding-run-final',role:'assistant',kind:'assistant_final',isFinal:true,text:'Previous job finished while prompt was queued',createdAt:precedingAt});
  submittedJob={...submittedJob,status:'running',startedAt:new Date(startTime).toISOString()};
  await page.getByRole('button',{name:'Chat actions',exact:true}).click();
  await page.getByRole('button',{name:'Refresh this chat',exact:true}).click();
  await bubble(queuedPrompt).waitFor();
  assert.equal(await queueCard.count(),0);
  assert.equal(await bubble(queuedPrompt).count(),1);
  const queueKey=await bubble(queuedPrompt).locator('xpath=ancestor::article').getAttribute('data-render-key');
  const assertQueuedTurnOrder=async()=>{
    const texts=await page.locator('.chat-content article p').allTextContents();
    assert.ok(texts.indexOf('Previous job finished while prompt was queued') < texts.indexOf(queuedPrompt),
      'queued turn belongs after the previous run response, not at enqueue time');
  };
  await bubble('Previous job finished while prompt was queued').waitFor();
  await assertQueuedTurnOrder();
  const echoAt=new Date(await page.evaluate(()=>Date.now())).toISOString();
  messages.push({id:'queued-echo',role:'user',kind:'user_prompt',text:queuedPrompt,createdAt:echoAt});
  messages.push({id:'queued-reply',role:'assistant',kind:'assistant_final',isFinal:true,text:'Queued echo confirmed',createdAt:echoAt});
  submittedJob={...submittedJob,status:'completed',finishedAt:echoAt};
  await page.getByRole('button',{name:'Chat actions',exact:true}).click();
  await page.getByRole('button',{name:'Refresh this chat',exact:true}).click();
  await bubble('Queued echo confirmed').waitFor();
  assert.equal(await bubble(queuedPrompt).count(),1);
  await assertQueuedTurnOrder();
  assert.equal(await bubble(queuedPrompt).locator('xpath=ancestor::article').getAttribute('data-render-key'),queueKey);
  const samples=await page.evaluate(()=>window.stopBubbleObservation());
  assert.ok(samples.length>2 && samples.every(n=>n===1),`queued bubble continuity: ${samples.join(',')}`);
  const cancelledPrompt='Edit this queued fixture';
  await sendWhileWaiting(cancelledPrompt);
  releasePost();
  await page.getByText('Queued on server',{exact:true}).first().waitFor();
  await page.route('**/api/chats/status-fixture/queued-prompts/'+submittedJob.id,route=>{
    submittedJob=null;
    return route.fulfill({json:{ok:true,text:cancelledPrompt}});
  });
  await page.locator('.command-queue').getByText(cancelledPrompt,{exact:true})
    .locator('..').getByRole('button',{name:'Move queued prompt back to composer'}).click();
  await bubble(cancelledPrompt).waitFor({state:'detached'});
  await page.waitForFunction(text=>document.querySelector('.composer-editor')?.textContent===text,cancelledPrompt);
  disposition='failed';
  await sendWhileWaiting('Rejected fixture prompt');
  releasePost();
  await bubble('Rejected fixture prompt').waitFor({state:'detached'});
  await page.waitForFunction(()=>document.querySelector('.composer-editor')?.textContent==='Rejected fixture prompt');
  console.log('PASS: exactly one representation across send preview, early queue card, acknowledgment, running preview and transcript; queue edit and rejection restore drafts.');
  // Reopening the PWA loses component state, but the server still knows the
  // accepted job. The transcript is deliberately one turn behind.
  capacityRetry=null;
  const runningAt=new Date(await page.evaluate(()=>Date.now())).toISOString();
  const runningPreview='Running after reopening...';
  submittedJob={...job,id:'running-after-reload',clientRequestId:'reload-request',status:'running',
    promptPreview:runningPreview,createdAt:runningAt,startedAt:runningAt,finishedAt:undefined};
  await page.reload({waitUntil:'domcontentloaded'});
  await bubble(runningPreview).waitFor();
  assert.equal(await bubble(runningPreview).count(),1);
  assert.equal(await page.locator('.command-queue').count(),0);
  const fullPrompt='Running after reopening with the saved full text';
  messages.push({id:'reopened-echo',role:'user',kind:'user_prompt',text:fullPrompt,createdAt:runningAt});
  await page.getByRole('button',{name:'Chat actions',exact:true}).click();
  await page.getByRole('button',{name:'Refresh this chat',exact:true}).click();
  await bubble(fullPrompt).waitFor();
  assert.equal(await bubble(runningPreview).count(),0);
  assert.equal(await bubble(fullPrompt).count(),1);
  console.log('PASS: running-job prompt recovered after reload with an older transcript; full transcript replaces the truncated preview without duplicates.');
} finally {
 await browser?.close();await server.close();
 const resolved=path.resolve(scratch);
 assert.ok(resolved.startsWith(path.resolve(tempBase)+path.sep+'codex-run-status-'));
 fs.rmSync(resolved,{recursive:true,force:true});
}
