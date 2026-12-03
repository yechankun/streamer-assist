const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const {WorkspaceLayout,makeTab}=require('../electron/workspace-layout.cjs'),{WorkspaceWindows}=require('../electron/workspace-windows.cjs'),{putDocument,libraryOf}=require('../electron/roulette-library.cjs');
const draft=title=>({'roulette.title':title,'roulette.items':[{id:1,name:'A',weight:3},{id:2,name:'B',weight:7}],'roulette.view':'setup'});
function fixture(t){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'streamer-roulette-library-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const file=path.join(directory,'layout.json'),layout=new WorkspaceLayout(file);layout.update(next=>{next.windows[0].tabs.find(tab=>tab.id==='roulette').mode='loaded';next.windows[0].active='roulette';});const events=[];const main={isDestroyed:()=>false,webContents:{send:(...args)=>events.push(args)}},manager=Object.create(WorkspaceWindows.prototype);Object.assign(manager,{layout,windows:new Map([['main',main]]),drafts:new Map(),epochs:{},emit:()=>{},show:()=>{}});return{manager,main,layout,file,events};}
function cacheApi(){class Storage{getItem(key){return this[key]??null;}setItem(key,value){this[key]=String(value);}removeItem(key){delete this[key];}}const storage=new Storage(),api={};const source=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/roulette-cache.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(source,{exports:api,localStorage:storage,require:require('node:module').createRequire(path.join(__dirname,'../src/roulette-cache.ts'))});return{api,storage};}
const plain=value=>JSON.parse(JSON.stringify(value));
test('keyboard import focus is a one-time runtime request and stale acknowledgements cannot consume a new one',async t=>{
 const {manager,main,layout}=fixture(t),items=[{name:'A',weight:1},{name:'B',weight:2}],focus={pointer:0,focus:2};
 await manager.handle(main,'roulette-import',{source:'roulette',title:'Focus import',items,focus});const imported=manager.draft('roulette').imported;
 assert.deepEqual(imported.focus,focus);assert.equal(libraryOf(layout.value).documents.roulette.draft.imported,undefined);
 const stale=await manager.handle(main,'roulette-focus-consumed',{id:'roulette',importId:'stale'});assert.equal(stale.ignored,true);assert.deepEqual(manager.draft('roulette').imported.focus,focus);
 await manager.handle(main,'roulette-focus-consumed',{id:'roulette',importId:imported.id});assert.equal(manager.draft('roulette').imported.focus,null);
});
test('remaining roulette colours survive item renumbering and closed-library restoration',t=>{
 const {manager,layout,file}=fixture(t),items=[{id:2,name:'B',weight:1,colorSlot:1},{id:100,name:'C',weight:1,colorSlot:2}];
 layout.update(next=>putDocument(next,'roulette',{'roulette.title':'Colours','roulette.items':items}));
 const restored=new WorkspaceLayout(file),saved=libraryOf(restored.value).documents.roulette.draft['roulette.items'];
 assert.deepEqual(saved.map(item=>item.id),[1,2]);assert.deepEqual(saved.map(item=>item.colorSlot),[1,2]);
});
test('starting a weighted run preserves the item colours in its transferable canonical draft',t=>{
 const {manager,main}=fixture(t),items=[{id:2,name:'B',weight:1,colorSlot:1},{id:100,name:'C',weight:1,colorSlot:2}];
 manager.drafts.set('roulette',{'roulette.title':'Colours','roulette.items':items});
 manager.prepareRoulette(main,{instanceId:'roulette',requestId:'colours',items:items.map(({name,weight})=>({name,weight}))});t.after(()=>manager.rouletteRuns.dispose());
 assert.deepEqual(manager.draft('roulette')['roulette.items'].map(item=>item.colorSlot),[1,2]);
});
test('purged cache markers block stale writes while a new manual document starts from the blank canonical draft',()=>{
 const {api,storage}=cacheApi(),{purgeRouletteCaches}=require('../electron/roulette-cache-cleanup.mjs');
 api.cacheRouletteField({id:'roulette',draft:draft('old'),rouletteGeneration:0,rouletteDocumentGeneration:0},'roulette.title','old');
 purgeRouletteCaches(storage,0,[{id:'roulette',generation:1}]);
 api.cacheRouletteField({id:'roulette',draft:draft('stale'),rouletteGeneration:0,rouletteDocumentGeneration:0},'roulette.title','stale');
 assert.equal(plain(api.readRouletteCaches()).documents.length,0);
 const blank={'roulette.title':'','roulette.items':[{name:'',weight:1},{name:'',weight:1}]};
 api.cacheRouletteField({id:'roulette',draft:blank,rouletteGeneration:0,rouletteDocumentGeneration:1},'roulette.title','fresh manual');
 const current=plain(api.readRouletteCaches()).documents[0];assert.equal(current.draft['roulette.title'],'fresh manual');assert.deepEqual(current.draft['roulette.items'],blank['roulette.items']);
});
test('a delayed whole-library cache reset preserves manual edits already written for the new generation',()=>{
 const {api,storage}=cacheApi();api.cacheRouletteField({id:'roulette',draft:draft('old'),rouletteGeneration:0},'roulette.title','old');
 api.cacheRouletteField({id:'new',draft:draft('fresh'),rouletteGeneration:1},'roulette.title','fresh manual');
 api.clearRouletteCaches(1);const current=plain(api.readRouletteCaches());assert.equal(current.generation,1);assert.deepEqual(current.documents.map(doc=>doc.id),['new']);assert.equal(current.documents[0].draft['roulette.title'],'fresh manual');
});
test('a closed extra roulette retains its title, invalid weight draft and entries through layout normalization and restart',t=>{
 const {layout,file}=fixture(t);layout.update(next=>{next.windows[0].tabs.push(makeTab('roulette','copy'));const saved=draft('closed');saved['roulette.items'][0].weightDraft='1.5';saved['roulette.items'][0].weight=1.5;putDocument(next,'copy',saved);});layout.close('copy');assert.equal(layout.tab('copy'),null);const restored=new WorkspaceLayout(file);assert.equal(libraryOf(restored.value).documents.copy.draft['roulette.title'],'closed');assert.equal(libraryOf(restored.value).documents.copy.draft['roulette.items'][0].weightDraft,'1.5');
});
test('closed roulettes restore their own identity and a stale second-window action focuses the existing owner',async t=>{
 const {manager,main,layout}=fixture(t),child={isDestroyed:()=>false,webContents:{send(){}}};manager.windows.set('child',child);layout.update(next=>{next.windows.push({id:'child',tabs:[],active:'home'});putDocument(next,'closed',draft('saved'));});await manager.handle(main,'roulette-restore',{id:'closed'});assert.equal(layout.tab('closed').window.id,'main');assert.equal(manager.snapshot(main).drafts.closed['roulette.title'],'saved');await manager.handle(child,'roulette-restore',{id:'closed'});assert.equal(layout.value.windows.flatMap(row=>row.tabs).filter(tab=>tab.id==='closed').length,1);assert.equal(layout.tab('closed').window.id,'main');
});
test('global roulette reset includes closed documents and other windows, then rejects stale field writes',async t=>{
 const {manager,main,layout,events}=fixture(t),childEvents=[],child={isDestroyed:()=>false,webContents:{send:(...args)=>childEvents.push(args)}};manager.windows.set('child',child);layout.update(next=>{next.windows.push({id:'child',tabs:[makeTab('roulette','other')],active:'other'});for(const id of ['roulette','other','closed'])putDocument(next,id,draft(id));});manager.drafts.set('roulette',draft('old'));await manager.handle(main,'roulette-reset');assert.deepEqual(libraryOf(layout.value).documents,{});assert.equal(libraryOf(layout.value).generation,1);assert.equal(events[0][1].all,true);assert.equal(childEvents[0][1].generation,1);
 const result=await manager.handle(main,'draft',{id:'roulette',key:'roulette.title',value:'stale',epoch:0,libraryGeneration:0,documentGeneration:0});assert.equal(result.ignored,true);assert.deepEqual(libraryOf(layout.value).documents,{});
});
test('a failed global reset preserves the saved library and live drafts',async t=>{
 const {manager,main,layout,file,events}=fixture(t);layout.update(next=>putDocument(next,'roulette',draft('keep')));manager.drafts.set('roulette',draft('keep'));const previous=structuredClone(layout.value),rename=fs.renameSync;t.mock.method(fs,'renameSync',(from,to)=>{if(to===file)throw Object.assign(Error('fixture reset failure'),{code:'EACCES'});return rename(from,to);});await assert.rejects(manager.handle(main,'roulette-reset'),/저장/);assert.deepEqual(layout.value,previous);assert.equal(manager.drafts.get('roulette')['roulette.title'],'keep');assert.equal(events.length,0);
});
test('a committed import has complete saved data even if its renderer is closed before processing the event',async t=>{
 const {manager,main,layout,file}=fixture(t);layout.update(next=>putDocument(next,'roulette',draft('before')));await manager.handle(main,'roulette-import',{source:'roulette',title:'after',items:[{name:'new A',weight:2},{name:'new B',weight:1}]});await manager.handle(main,'close-tab',{id:'roulette'});const restored=new WorkspaceLayout(file),saved=libraryOf(restored.value).documents.roulette;assert.equal(saved.draft['roulette.title'],'after');assert.equal(saved.draft['roulette.view'],'stage');assert.equal(saved.draft['roulette.items'][0].name,'new A');assert.equal(saved.generation,1);
});
test('migration cannot restore reset generations or overwrite a newer imported document with older caches',async t=>{
 const {manager,main,layout}=fixture(t);layout.update(next=>{putDocument(next,'roulette',draft('new import'),3);next.rouletteLibrary.generation=2;});await manager.handle(main,'roulette-migrate',{generation:1,documents:[{id:'roulette',generation:3,draft:draft('old reset')}]});await manager.handle(main,'roulette-migrate',{generation:2,documents:[{id:'roulette',generation:2,draft:draft('old import')}]});assert.equal(libraryOf(layout.value).documents.roulette.draft['roulette.title'],'new import');
});
test('whole-document caches use the canonical imported title when the first field is written',()=>{
 const {api,storage}=cacheApi();storage.setItem('streamer-assist-roulette-title','old title');storage.setItem('streamer-assist-roulette-items',JSON.stringify([{name:'old',weight:1}]));api.cacheRouletteField({id:'roulette',draft:draft('new title'),rouletteGeneration:0,rouletteDocumentGeneration:1},'roulette.items',[{name:'new A',weight:3},{name:'new B',weight:7}]);const saved=plain(api.readRouletteCaches()).documents[0];assert.equal(saved.generation,1);assert.equal(saved.draft['roulette.title'],'new title');assert.equal(saved.draft['roulette.items'][0].name,'new A');
});
test('a failed host save leaves the latest local edits recoverable on the next startup',async t=>{
 const {manager,main,layout,file}=fixture(t),{api}=cacheApi();layout.update(next=>putDocument(next,'roulette',draft('before')));api.cacheRouletteField({id:'roulette',draft:draft('before'),rouletteGeneration:0,rouletteDocumentGeneration:0},'roulette.title','unsaved edit');const rename=fs.renameSync;t.mock.method(fs,'renameSync',(from,to)=>{if(to===file)throw Object.assign(Error('fixture save failure'),{code:'EACCES'});return rename(from,to);});await assert.rejects(manager.handle(main,'draft',{id:'roulette',key:'roulette.title',value:'unsaved edit',epoch:0,libraryGeneration:0,documentGeneration:0}),/저장/);t.mock.restoreAll();manager.layout=new WorkspaceLayout(file);manager.drafts=new Map();await manager.handle(main,'roulette-migrate',plain(api.readRouletteCaches()));assert.equal(manager.snapshot(main).drafts.roulette['roulette.title'],'unsaved edit');
});
test('a second window reset event preserves new-generation edits and stale effects cannot recreate old cached lists',()=>{
 const {api,storage}=cacheApi();storage.setItem('streamer-assist-theme','light');api.cacheRouletteField({id:'roulette',draft:draft('old'),rouletteGeneration:0},'roulette.title','old');api.clearRouletteCaches(1);api.cacheRouletteField({id:'roulette',draft:draft('fresh'),rouletteGeneration:1},'roulette.title','fresh');api.clearRouletteCaches(1);api.cacheRouletteField({id:'roulette',draft:draft('stale'),rouletteGeneration:0},'roulette.title','stale');assert.equal(plain(api.readRouletteCaches()).documents[0].draft['roulette.title'],'fresh');assert.equal(storage.getItem('streamer-assist-theme'),'light');
});
test('legacy per-instance closed lists migrate without discarding editable invalid weights',()=>{
 const {api,storage}=cacheApi();storage.setItem('streamer-assist-roulette-title.closed','legacy closed');storage.setItem('streamer-assist-roulette-items.closed',JSON.stringify([{name:'A',weight:1.5,weightDraft:'1.5'},{name:'B',weight:7}]));const saved=plain(api.readRouletteCaches()).documents[0];assert.equal(saved.id,'closed');assert.equal(saved.draft['roulette.title'],'legacy closed');assert.equal(saved.draft['roulette.items'][0].weightDraft,'1.5');
});
test('roulette caches cannot impersonate other baseline tool identities during migration or reset',async t=>{
 const {manager,main,layout}=fixture(t);manager.drafts.set('poll',{question:'keep poll draft'});await manager.handle(main,'roulette-migrate',{generation:0,documents:[{id:'poll',generation:0,draft:draft('wrong tool')},{id:'timeline',generation:0,draft:draft('wrong tool')}]});assert.equal(libraryOf(layout.value).documents.poll,undefined);await manager.handle(main,'roulette-reset');assert.equal(manager.drafts.get('poll').question,'keep poll draft');
});
test('recovering configuration edits from cache keeps the current host screen and import identity',async t=>{
 const {manager,main,layout}=fixture(t);const saved=draft('imported');saved['roulette.lastImport']='current-import';layout.update(next=>putDocument(next,'roulette',saved,1));const cached={...draft('edited title'),'roulette.view':'stage','roulette.lastImport':'stale-import'};await manager.handle(main,'roulette-migrate',{generation:0,documents:[{id:'roulette',generation:1,draft:cached}]});const current=libraryOf(layout.value).documents.roulette.draft;assert.equal(current['roulette.title'],'edited title');assert.equal(current['roulette.view'],'setup');assert.equal(current['roulette.lastImport'],'current-import');
});
