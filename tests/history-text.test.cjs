const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {CaptureStore}=require('../electron/capture-store.cjs'),{Engine}=require('../electron/engine.cjs'),{exportTimeline}=require('../electron/timeline-export.cjs');
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'history-text-test-')),storage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>bytes.toString()},store=new CaptureStore(path.join(root,'data'),storage),engine=new Engine({}, {journal:store}),session=engine.start('Text verification',0,Date.parse('2026-11-01T00:00:00Z'));
 const send=(id,text,extra={})=>engine.ingest({id,platform:'chzzk',userId:'viewer',name:'Viewer',text,timestamp:session.startedAt+1000+id.length,...extra},session.startedAt+2000);
 const read=async(scope={},identity=false)=>{const file=path.join(root,'result.jsonl');await exportTimeline(store,session,file,identity,scope);return fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);};
 t.after(async()=>{await store.shutdown();const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'history-text-test-'));require('./timeline-resources.cjs').closeUnder(resolved);fs.rmSync(resolved,{recursive:true,force:true});});return{root,store,engine,session,send,read};
}
test('full-length search agrees across original queries, analysis, participant pages and scoped JSONL',async t=>{
 const {store,engine,session,send,read}=fixture(t),prefix='가'.repeat(200),needle=prefix+'끝A';send('wanted',needle);send('other',prefix+'끝B');engine.stop(session.startedAt+5000);await store.flush(session);
 const query=await store.queryAll([session],{text:needle}),analysis=await store.analyze(session,{text:needle}),people=await store.participants(session,{text:needle,limit:30}),rows=await read({text:needle});console.log('Long search baseline: '+JSON.stringify({query:query.events.length,analysis:analysis.chats,participantChats:people.items[0].chats,exported:rows.at(-1).chats}));
 assert.equal(query.events.length,1);assert.equal(analysis.chats,1);assert.equal(people.items[0].chats,1);assert.equal(rows.at(-1).chats,1);
 assert.equal(rows.find(row=>row.type==='chat').text,needle);
 assert.equal(rows[0].scope.textFiltered,true);
 assert.equal((await read({text:needle},true))[0].scope.text,needle);
});
test('long distinct messages never become a repeated two-hundred-character prefix',async t=>{
 const {store,engine,session,send,read}=fixture(t),prefix='x'.repeat(200),same=prefix+'same';for(const [i,text]of[prefix+'A',prefix+'BB','short','short',same,same].entries())send('m'+i,text);engine.stop(session.startedAt+5000);await store.flush(session);
 const summary=await store.summary(session),rows=await read(),scoped=await store.analyze(session,{platform:'chzzk'});console.log('Repeat baseline: '+JSON.stringify(summary.repeats.map(row=>({length:row.text.length,count:row.count}))));
 for(const result of [summary,rows.at(-1),scoped]){assert.deepEqual(new Map(result.repeats.map(row=>[row.text,row.count])),new Map([['short',2],[same,2]]));assert.equal(result.chats,6);}
});
test('pseudonymous JSONL removes broadcaster account fields from every source while public export preserves them',async t=>{
 const {store,engine,session,send,read}=fixture(t),owner='a'.repeat(32),name='PrivateBroadcaster';engine.attachSources([{platform:'chzzk',key:'chzzk:'+owner,channelId:owner,name,broadcastId:'public-broadcast',startedAt:session.startedAt,title:'Public title',live:true}]);session.replay={origin:'vod-replay',status:'completed',sources:[{platform:'chzzk',videoId:'public-video',startedAt:session.startedAt,verification:'verified',name,channelId:owner,key:'chzzk:'+owner}]};send('owner','Public original',{userId:owner,name,roles:['broadcaster']});send('viewer','Other original');engine.stop(session.startedAt+5000);await store.flush(session);
 for(const scope of [{},{platform:'chzzk'}])for(const identity of [false,true,false]){const rows=await read(scope,identity),text=JSON.stringify(rows);console.log('Publisher metadata baseline: '+JSON.stringify({identity,name:text.includes(name),account:text.includes(owner)}));assert.equal(text.includes(owner),identity);assert.equal(text.includes(name),identity);assert.equal(rows[0].session.sources[0].broadcastId,'public-broadcast');assert.equal(rows.filter(row=>row.type==='chat').length,2);}
 assert.equal(session.sources[0].channelId,owner,'export cannot mutate original metadata');assert.equal(session.replay.sources[0].channelId,owner);
});
test('Markdown exports escape literal user title, marker and reaction text without changing raw metadata',()=>{
 const engine=new Engine(),session=engine.start('리허설 <OBS> 점검',0,1000);engine.mark('장면 <CAM2> 전환','manual',null,2000);const raw=JSON.stringify(session),markdown=engine.summary(session);console.log('Markdown baseline: '+markdown.split('\n').filter(line=>line.includes('OBS')||line.includes('CAM2')).join(' | '));assert.ok(markdown.includes('\\<OBS\\>'));assert.ok(markdown.includes('\\<CAM2\\>'));assert.equal(JSON.stringify(session),raw);
});

test('repeat tracking keeps only ten long display bodies and restores exact ranks after persistence',()=>{
 const {ChatAnalysis}=require('../electron/chat-analysis.cjs'),analysis=new ChatAnalysis(),texts=Array.from({length:120},(_,i)=>'x'.repeat(1000)+i);
 let seq=0;const send=text=>analysis.accept({type:'chat',platform:'chzzk',text,timestamp:1000+seq++},1000);
 for(const text of texts){send(text);send(text);}assert.equal(analysis.phrases.size,120);assert.equal(analysis.phrases.texts.size,10);assert.ok([...analysis.phrases.keys()].every(key=>key.length<100));assert.deepEqual(analysis.snapshot().repeats.map(row=>row.text),texts.slice(0,10));
 for(let i=0;i<4;i++)send(texts.at(-1));assert.equal(analysis.snapshot().repeats[0].text,texts.at(-1));assert.equal(analysis.snapshot().repeats[0].count,6);assert.equal(analysis.phrases.texts.size,10);
 const restored=new ChatAnalysis(JSON.parse(JSON.stringify(analysis.persisted())));assert.deepEqual(restored.snapshot().repeats,analysis.snapshot().repeats);restored.accept({type:'chat',platform:'chzzk',text:texts[110],timestamp:9000},1000);assert.equal(restored.snapshot().repeats[1].text,texts[110]);
});

test('legacy false-repeat checkpoints rebuild from encrypted originals without rewriting those originals',t=>{
 const {TimelineStore}=require('./timeline-resources.cjs'),{configure}=require('../electron/capture-codec.cjs'),crypto=require('node:crypto'),root=fs.mkdtempSync(path.join(os.tmpdir(),'history-repeat-version-')),key=crypto.randomBytes(32),storage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>bytes.toString()},store=configure(new TimelineStore(root,storage),key),session={id:crypto.randomUUID(),startedAt:1000},prefix='x'.repeat(200);
 t.after(()=>{const resolved=fs.realpathSync(root);assert.ok(resolved.startsWith(fs.realpathSync(os.tmpdir())+path.sep+'history-repeat-version-'));require('./timeline-resources.cjs').closeUnder(resolved);fs.rmSync(resolved,{recursive:true,force:true});});
 for(const [i,text]of[prefix+'A',prefix+'BB','same','same'].entries())store.append(session,{type:'chat',id:'m'+i,platform:'chzzk',text,timestamp:2000+i});store.flush(session);const state=store.state(session.id),old=state.analysis.persisted();old.version=3;old.phrases=[[prefix,2],['same',2]];delete old.phraseTexts;store.atomic(path.join(store.folder(session.id),'summary.enc'),{seq:state.seq,chunk:state.chunk,analysisStartedAt:1000,analysis:old});
 const files=fs.readdirSync(store.folder(session.id)).filter(file=>/^\d{12}\.enc$/.test(file)),hashes=()=>files.map(file=>crypto.createHash('sha256').update(fs.readFileSync(path.join(store.folder(session.id),file))).digest('hex')),before=hashes(),restored=configure(new TimelineStore(root,storage),key);assert.deepEqual(restored.summary(session).repeats,[{text:'same',count:2}]);assert.equal(restored.summary(session).chats,4);assert.deepEqual(hashes(),before);
});

test('search length boundaries retain their whole NFC query and reject excess instead of matching a prefix',async t=>{
 const {store,session,send}=fixture(t),{searchText}=require('../electron/history-search.mjs'),{exportScope}=require('../electron/export-scope.cjs'),needle='가'.repeat(9999)+'끝';send('full',needle);await store.flush(session);assert.equal((await store.queryAll([session],{text:needle})).events.length,1);assert.equal(exportScope({text:needle}).text,needle);assert.equal(searchText('가'.normalize('NFD')),'가');
 for(const text of [needle+'A',123,{}]){assert.throws(()=>searchText(text));assert.throws(()=>exportScope({text}));await assert.rejects(()=>store.queryAll([session],{text}));}
});
