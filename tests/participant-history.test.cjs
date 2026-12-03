const {test}=require('node:test'),assert=require('node:assert/strict');
const {ChatAnalysis}=require('../electron/chat-analysis.cjs');
const profile=(seq,name,at)=>({type:'participant',seq,key:'person',platform:'chzzk',displayName:name,observedAt:at});
const chat=(seq,name,at)=>({type:'chat',seq,id:'chat-'+seq,platform:'chzzk',participantKey:'person',displayName:name,text:'Original '+seq,timestamp:at});
const send=(analysis,seq,name,at)=>{analysis.accept(profile(seq,name,at),0);analysis.accept(chat(seq+1,name,at),0);};
test('nickname transitions follow event time when the middle name arrives after a return to the first name',t=>{
 const late=new ChatAnalysis(),ordered=new ChatAnalysis();t.after(()=>{late.close?.();ordered.close?.();});send(late,1,'달빛',1000);send(late,3,'달빛',3000);send(late,5,'별빛',2000);send(ordered,1,'달빛',1000);send(ordered,3,'별빛',2000);send(ordered,5,'달빛',3000);
 for(const analysis of [late,ordered]){const person=analysis.snapshot().participants[0];assert.equal(person.displayName,'달빛');assert.equal(person.nameChanges,2);assert.equal(person.chats,3);}
});
test('nickname change counts remain exact beyond the retained name-list limit and include returns at one timestamp',t=>{
 const analysis=new ChatAnalysis();t.after(()=>analysis.close?.());for(let i=0;i<45;i++)send(analysis,i*2+1,'이름'+i,1000+i);send(analysis,91,'이름0',1045);assert.equal(analysis.snapshot().participants[0].nameChanges,45);
 const tied=new ChatAnalysis();t.after(()=>tied.close?.());for(const [i,name]of ['A','B','A'].entries())send(tied,i*2+1,name,1000);assert.equal(tied.snapshot().participants[0].nameChanges,2);
});
test('a standalone saved analysis can recover event-time name transitions after restoration',t=>{
 const first=new ChatAnalysis();t.after(()=>first.close?.());send(first,1,'A',1000);send(first,3,'A',3000);const restored=new ChatAnalysis(structuredClone(first.persisted()));t.after(()=>restored.close?.());send(restored,5,'B',2000);assert.equal(restored.snapshot().participants[0].nameChanges,2);assert.equal(restored.snapshot().participants[0].displayName,'A');
});

function disk(t){
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'participant-history-')),analyses=[];
 t.after(()=>{for(const analysis of analyses)analysis.close();const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'participant-history-'));fs.rmSync(resolved,{recursive:true,force:true});});
 return(saved={},through=0)=>{const analysis=new ChatAnalysis(saved,{file:path.join(root,'names.sqlite'),through});analyses.push(analysis);return analysis;};
}

test('repeated disk checkpoints keep the key for late name observations across restart',t=>{
 const open=disk(t),first=open();send(first,1,'달빛',1000);send(first,3,'달빛',3000);
 const checkpoint=structuredClone(first.persisted()),unchanged=structuredClone(first.persisted());
 assert.equal(unchanged.nameHistorySalt,checkpoint.nameHistorySalt);first.close();
 const restored=open(unchanged,4);send(restored,5,'별빛',2000);
 assert.equal(restored.snapshot().participants[0].nameChanges,2);assert.equal(restored.snapshot().participants[0].displayName,'달빛');
});

test('crash recovery discards name observations ahead of the recovered checkpoint',t=>{
 const open=disk(t),first=open();send(first,1,'A',1000);const saved=structuredClone(first.persisted());
 send(first,3,'B',3000);first.persisted();first.close();
 const restored=open(saved,2);send(restored,3,'A',3000);assert.equal(restored.snapshot().participants[0].nameChanges,0);
 send(restored,5,'B',2000);assert.equal(restored.snapshot().participants[0].nameChanges,2);
});

test('old originals without profile rows recover participant counts without inventing a native identity',t=>{
 const analysis=new ChatAnalysis();t.after(()=>analysis.close());
 analysis.accept(chat(1,'시청자',1000),0);
 analysis.accept({...chat(2,'시청자',2000),type:'donation',currency:'KRW',amountMicros:5000000},0);
 const result=analysis.snapshot(),person=result.participants[0];
 assert.equal(result.uniqueParticipants,1);assert.equal(person.chats,1);assert.equal(person.donations,1);assert.equal(person.platformUserId,undefined);assert.equal(person.displayName,'시청자');assert.equal(person.nameChanges,0);
});

test('out-of-order and corrected name observations match a complete event-time history',t=>{
 const {NameHistory}=require('../electron/name-history.cjs'),history=new NameHistory(),originals=new Map();t.after(()=>history.close());
 let actual=0;
 const expected=()=>{const ordered=[...originals.values()].sort((a,b)=>a.at-b.at||a.seq-b.seq);return ordered.reduce((n,row,i)=>n+(i>0&&row.name!==ordered[i-1].name?1:0),0);};
 for(let i=0;i<1000;i++){const seq=(i*613)%1000,at=Math.floor(seq/3),name='이름'+(seq%37);actual+=history.observe('viewer',name,at,seq);originals.set(seq,{at,seq,name});}
 assert.equal(actual,expected());
 for(let seq=0;seq<1000;seq+=7){const row=originals.get(seq);actual+=history.observe('viewer','변경',row.at,seq);row.name='변경';}
 assert.equal(actual,expected());const row=originals.get(0);assert.equal(history.observe('viewer',row.name,row.at,0),0);
});
