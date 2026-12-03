// Reproduce shipped serialization with the original engines, not today's
// Engine with fields deleted. Run manually when changing these fixtures.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=path.resolve(__dirname,'../..');fs.mkdirSync(path.join(root,'release'),{recursive:true});
const scratch=fs.mkdtempSync(path.join(root,'release/legacy-poll-source-'));
function engineAt(commit){
 const directory=path.join(scratch,commit),copied=new Set();
 function copy(file){
  if(copied.has(file))return;copied.add(file);
  const body=cp.execFileSync('git',['-c','safe.directory='+root.replaceAll('\\','/'),'show',commit+':'+file],{cwd:root,encoding:'utf8',windowsHide:true});
  const target=path.join(directory,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,body);
  if(/\.[cm]js$/.test(file))for(const match of body.matchAll(/require\(["'](\.[^"']+)["']\)/g))copy(path.posix.normalize(path.posix.join(path.posix.dirname(file),match[1])));
 }
 copy('electron/engine.cjs');return require(path.join(directory,'electron/engine.cjs')).Engine;
}
function save(name,commit,state,description){fs.writeFileSync(path.join(__dirname,name),JSON.stringify({commit,description,state},null,2)+'\n');}
const commit='55cf4e3',Legacy=engineAt(commit),engine=new Legacy({identitySalt:'a'.repeat(64)});
engine.start('Original recording',60,100000);engine.current.id='11111111-1111-4111-8111-111111111111';
engine.createPoll('Legacy active poll',['A','B'],'chat',['chzzk'],'!',null,100100);engine.poll.id='33333333-3333-4333-8333-333333333333';
engine.ingest({platform:'chzzk',kind:'chat',id:'legacy-vote-a',userId:'a',name:'A viewer',text:'!1'},100110);
engine.ingest({platform:'chzzk',kind:'chat',id:'legacy-vote-b',userId:'b',name:'B viewer',text:'!2'},100120);
engine.stop(100200);engine.start('Unrelated recording',60,100300);engine.current.id='22222222-2222-4222-8222-222222222222';
save('poll-v0.4.12-recording-boundary.json',commit,engine.persisted(),'Actual v0.4.12 serialization: active poll opened in A; A stopped and B began with overlapping broadcast offsets.');
for(const [version,revision]of [['0.4.10','6e2f08b'],['0.4.12',commit]])for(const mixed of [false,true]){
 const Original=engineAt(revision),legacy=new Original({identitySalt:'a'.repeat(64)}),start=200000;
 legacy.start('Completed '+version+' '+(mixed?'mixed':'YouTube'),0,start);
 const group=(version==='0.4.10'?4:6)+(mixed?1:0);legacy.current.id=String(group).repeat(8)+'-'+String(group).repeat(4)+'-4'+String(group).repeat(3)+'-8'+String(group).repeat(3)+'-'+String(group).repeat(12);
 legacy.createPoll('Stored '+version+' '+(mixed?'mixed':'YouTube'),['사과','배'],'native',mixed?['youtube','chzzk']:['youtube'],'!',null,start+100);
 legacy.poll.id=String(group+2).repeat(8)+'-'+String(group+2).repeat(4)+'-4'+String(group+2).repeat(3)+'-8'+String(group+2).repeat(3)+'-'+String(group+2).repeat(12);legacy.poll.youtubeId='legacy-final-'+group;
 if(mixed)legacy.ingest({id:'old-chat',platform:'chzzk',userId:'one',name:'Legacy viewer',text:'!1',timestamp:start+200},start+200);
 legacy.updateYoutubePoll({id:legacy.poll.youtubeId,snippet:{pollDetails:{metadata:{status:'closed',options:[{tally:'3'},{tally:'8'}]}}}},start+300);legacy.stop(start+400);
 save('poll-v'+version+'-final-'+(mixed?'mixed':'single')+'.json',revision,legacy.persisted(),'Original release engine handles the final closed 3/8 response, then ends the recording.');
}
console.log('Generated legacy recording-boundary fixture from '+commit+'. Scratch sources: '+scratch);
