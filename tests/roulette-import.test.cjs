const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {WorkspaceLayout}=require('../electron/workspace-layout.cjs'),{WorkspaceWindows}=require('../electron/workspace-windows.cjs');
test('a failed roulette import leaves no latent imported data or changed draft to apply later',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'streamer-roulette-import-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const file=path.join(directory,'layout.json'),layout=new WorkspaceLayout(file);
  layout.update(next=>{next.windows[0].tabs.find(tab=>tab.id==='roulette').mode='loaded';next.windows[0].active='roulette';});const main={isDestroyed:()=>false},manager=Object.create(WorkspaceWindows.prototype),old={'roulette.title':'원래 목록','roulette.items':[{id:1,name:'원래 A',weight:1},{id:2,name:'원래 B',weight:1}]};
  Object.assign(manager,{layout,windows:new Map([['main',main]]),drafts:new Map([['roulette',structuredClone(old)]]),emit:()=>{},epochs:{}});const previous=structuredClone(layout.value),rename=fs.renameSync;t.mock.method(fs,'renameSync',(from,to)=>{if(to===file)throw Object.assign(Error('fixture save failure'),{code:'EACCES'});return rename(from,to);});
  await assert.rejects(manager.handle(main,'roulette-import',{source:'roulette',title:'실패한 가져오기',items:[{name:'새 A',weight:2},{name:'새 B',weight:1}]}),/저장/);assert.deepEqual(layout.value,previous);assert.deepEqual(manager.drafts.get('roulette'),old,'a later open must not silently apply the failed import');
});
