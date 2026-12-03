const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {WorkspaceLayout}=require('../electron/workspace-layout.cjs'),{WorkspaceWindows}=require('../electron/workspace-windows.cjs');
const {putDocument,libraryOf,purgeYoutubeLibrary}=require('../electron/roulette-library.cjs');
const {resolveRouletteImport}=require('../electron/roulette-origin.cjs');
test('hidden number and donation results reject stale imports until explicitly revealed',()=>{
 for(const kind of ['poll','donation']){
  const result={id:'hidden-'+kind,active:false,resultsHidden:true,question:'Private results',options:['A','B'],counts:[1,3],platforms:['chzzk'],openedAt:1000},engine=kind==='poll'?{poll:result}:{audience:{donationPoll:result}},payload={result:{kind,id:result.id},title:'Stale title',items:[{name:'A',weight:999}]};
  assert.throws(()=>resolveRouletteImport(engine,payload),/결과를 공개/);result.resultsHidden=false;assert.deepEqual(resolveRouletteImport(engine,payload).items.map(item=>item.weight),[1,3]);
 }
});
const {purgeRouletteCaches}=require('../electron/roulette-cache-cleanup.mjs');
const items=[{id:1,name:'Private A',weight:3},{id:2,name:'Private B',weight:7}];
const origin=(platforms=['youtube'],collectedAt=1000)=>({kind:'poll',id:'source-poll',platforms,collectedAt});
const draft=(source=origin())=>({'roulette.title':'Private title','roulette.items':items,'roulette.lastImport':'imported','roulette.origin':source});
class Storage{getItem(key){return this[key]??null;}setItem(key,value){this[key]=String(value);}removeItem(key){delete this[key];}}
function fixture(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'streamer-roulette-origin-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const layout=new WorkspaceLayout(path.join(directory,'layout.json')),storage=new Storage();let executes=0,failCache=false;
 const main={isDestroyed:()=>false,webContents:{getURL:()=> 'file:///app/index.html',isLoadingMainFrame:()=>false,send(){},executeJavaScript:async source=>{executes++;if(failCache&&source.includes('function purgeRouletteCaches'))throw Error('fixture cache failure');return vm.runInNewContext(source,{localStorage:storage});}}};
 const manager=Object.create(WorkspaceWindows.prototype);Object.assign(manager,{layout,windows:new Map([['main',main]]),drafts:new Map(),epochs:{},emit(){}});
 layout.update(next=>{next.windows[0].tabs.find(tab=>tab.id==='roulette').mode='loaded';putDocument(next,'roulette',draft());});
 manager.drafts.set('roulette',draft());return{manager,main,layout,storage,executions:()=>executes,failCache:value=>{failCache=value;}};
}
test('result imports take weights and provenance from the real completed result, not caller claims',()=>{
 const engine={poll:{id:'p',active:false,question:'Actual',mode:'native',platforms:['chzzk'],dataPlatforms:['chzzk','youtube'],openedAt:500,options:['A','B'],counts:[2,1],youtubeCounts:[3,4],youtubeTallyFinal:true}};
 const result=resolveRouletteImport(engine,{result:{kind:'poll',id:'p'},title:'Spoofed',items:[{name:'fake',weight:99}],origin:{platforms:['chzzk']}});
 assert.equal(result.title,'Actual');assert.deepEqual(result.items,[{name:'A',weight:5},{name:'B',weight:5}]);assert.deepEqual(result.origin.platforms,['chzzk','youtube']);assert.equal(result.origin.collectedAt,500);
 engine.poll.youtubeTallyFinal=false;assert.throws(()=>resolveRouletteImport(engine,{result:{kind:'poll',id:'p'}}),/집계/);
 assert.throws(()=>resolveRouletteImport(engine,{result:{kind:'poll',id:'stale'}}),/현재/);
});
test('donation provenance includes earlier platform settings and legacy imports remain unclassified',()=>{
 const engine={audience:{donationPoll:{id:'d',active:false,question:'Donation',platforms:['chzzk'],settingsHistory:[{config:{platforms:['youtube']}}],openedAt:300,options:['A','B'],counts:[3,1]}}};
 assert.deepEqual(resolveRouletteImport(engine,{result:{kind:'donation',id:'d'}}).origin.platforms,['chzzk','youtube']);
 assert.deepEqual(resolveRouletteImport(engine,{title:'legacy',items}).origin,{kind:'legacy'});
});
test('retention removes expired YouTube data, preserves fresh/other-platform data and leaves legacy imports for review',()=>{
 const value={};for(const[id,data]of [['old',draft()],['fresh',draft(origin(['youtube'],5000))],['other',draft(origin(['chzzk']))],['legacy',{'roulette.title':'legacy','roulette.items':items,'roulette.lastImport':'old'}],['manual',{'roulette.title':'manual','roulette.items':items}]])putDocument(value,id,data);
 const plan=purgeYoutubeLibrary(value,2000);assert.deepEqual(plan.ids.sort(),['old']);assert.deepEqual(plan.legacy,['legacy']);assert.equal(plan.library.documents.fresh.draft['roulette.title'],'Private title');
 assert.equal(plan.library.documents.other.draft['roulette.title'],'Private title');assert.equal(plan.library.documents.manual.draft['roulette.title'],'manual');
 assert.ok(!JSON.stringify(plan.library.documents.old).includes('Private'));assert.equal(plan.library.documents.old.generation,1);
});
test('a purge retires the active result and rejects stale configuration caches and field writes',async t=>{
 const {manager,main,layout}=fixture(t);const prepared=manager.prepareRoulette(main,{instanceId:'roulette',requestId:'request',items});assert.ok(prepared.runId);
 await manager.purgeYoutubeRoulettes();assert.equal(manager.rouletteRuns.snapshot('roulette'),null);assert.equal(manager.snapshot(main).closedRoulettes.length,0);
 const reply=await manager.handle(main,'draft',{id:'roulette',key:'roulette.title',value:'Private returns',epoch:0,libraryGeneration:0,documentGeneration:0});assert.equal(reply.ignored,true);
 await manager.handle(main,'roulette-migrate',{generation:0,documents:[{id:'roulette',generation:0,draft:draft()}]});assert.equal(libraryOf(layout.value).documents.roulette.purged,true);
 await assert.rejects(manager.handle(main,'draft',{id:'roulette',key:'roulette.origin',value:origin(['chzzk'])}),/허용/);
});
test('failed layout persistence preserves the old result, draft and origin for a retry',async t=>{
 const {manager,layout}=fixture(t),previous=structuredClone(layout.value),old=manager.draft('roulette');
 t.mock.method(layout,'update',()=>{throw Error('fixture layout failure');});
 await assert.rejects(manager.purgeYoutubeRoulettes(),/layout failure/);assert.deepEqual(layout.value,previous);assert.equal(manager.draft('roulette'),old);assert.equal(manager.epochs.roulette,undefined);
});
test('a failed cache scrub remains retryable even after the user resets the roulette library',async t=>{
 const {manager,main,layout,failCache,executions}=fixture(t);failCache(true);
 await assert.rejects(manager.purgeYoutubeRoulettes(),/cache failure/);assert.equal(libraryOf(layout.value).documents.roulette.purged,true);
 await manager.handle(main,'roulette-reset');failCache(false);const before=executions();await manager.purgeYoutubeRoulettes();
 assert.ok(executions()>before,'the pending cache scrub must survive the reset');
});
test('cache retirement removes legacy values, blocks old writes and preserves newer manual edits',()=>{
 const storage=new Storage(),key='streamer-assist-roulette-document.closed';
 storage.setItem('streamer-assist-theme','light');storage.setItem('streamer-assist-roulette-items.closed','Private items');storage.setItem(key,JSON.stringify({generation:0,libraryGeneration:0,draft:draft()}));
 purgeRouletteCaches(storage,0,[{id:'closed',generation:1}]);assert.equal(storage.getItem('streamer-assist-roulette-items.closed'),null);assert.ok(!storage.getItem(key).includes('Private'));assert.equal(storage.getItem('streamer-assist-theme'),'light');
 storage.setItem(key,JSON.stringify({generation:1,libraryGeneration:0,draft:{'roulette.title':'Fresh manual'}}));purgeRouletteCaches(storage,0,[{id:'closed',generation:1}]);assert.ok(storage.getItem(key).includes('Fresh manual'));
});
test('unmarked old caches require source review and can preserve a manual list without retaining a YouTube list',async t=>{
 const {manager,main,layout,storage}=fixture(t);
 for(const[id,title]of [['old-manual','Manual legacy'],['old-youtube','YouTube legacy']]){
   storage.setItem('streamer-assist-roulette-title.'+id,title);storage.setItem('streamer-assist-roulette-items.'+id,JSON.stringify(items));
 }
 await assert.rejects(manager.purgeYoutubeRoulettes(),/출처/);assert.deepEqual(manager.snapshot(main).legacyRoulettes.map(row=>row.id).sort(),['old-manual','old-youtube']);
 await manager.handle(main,'roulette-classify-legacy',{id:'old-manual',hasYoutube:false});
 await manager.handle(main,'roulette-classify-legacy',{id:'old-youtube',hasYoutube:true});
 await manager.purgeYoutubeRoulettes();
 assert.equal(libraryOf(layout.value).documents['old-manual'].draft['roulette.title'],'Manual legacy');assert.equal(libraryOf(layout.value).documents['old-youtube'].purged,true);
 assert.ok(!JSON.stringify(storage).includes('YouTube legacy'));assert.ok(JSON.stringify(storage).includes('Manual legacy'));
});
test('an unreadable browser cache cannot be certified as deleted or change the durable document',async t=>{
 const {manager,layout,storage}=fixture(t),before=structuredClone(layout.value);
 t.mock.method(storage,'getItem',()=>{throw Error('fixture storage read failure');});
 await assert.rejects(manager.purgeYoutubeRoulettes(),/read failure/);assert.deepEqual(layout.value,before);
});
test('a failed browser reset cannot hide old private caches from the subsequent YouTube scrub',async t=>{
 const {manager,main,storage}=fixture(t);
 storage.setItem('streamer-assist-roulette-title.closed-old','Private old cache');storage.setItem('streamer-assist-roulette-items.closed-old',JSON.stringify(items));
 // The host reset committed, but the old renderer never cleared its storage.
 await manager.handle(main,'roulette-reset');await manager.purgeYoutubeRoulettes();
 assert.ok(!JSON.stringify(storage).includes('Private'));assert.equal(storage.getItem('streamer-assist-roulette-library-version'),'1');
});
