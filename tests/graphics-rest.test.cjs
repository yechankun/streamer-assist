"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{EventEmitter}=require("node:events");
const {GraphicsRest}=require("../electron/graphics-rest.cjs");

function desk({compositing="enabled",count=1}={}){
  const app=new EventEmitter(),ended=[],state={now:0,busy:false,pid:100};
  let timer;
  app.getAppMetrics=()=>[{type:"Browser",pid:1},{type:"GPU",pid:state.pid}];
  app.getGPUFeatureStatus=()=>({gpu_compositing:compositing});
  const windows=Array.from({length:count},()=>({shown:true,small:false,loud:false,told:0,isVisible(){return this.shown;},isMinimized(){return this.small;},isDestroyed:()=>false,
    webContents:{isCurrentlyAudible(){return this.owner.loud;},send(name){assert.equal(name,"assist:graphics-renewed");this.owner.told++;}}}));
  for(const win of windows)win.webContents.owner=win;
  const rest=new GraphicsRest({app,windows:()=>windows,busy:()=>state.busy,clock:()=>state.now,schedule:(run,ms)=>timer={run,at:state.now+ms},cancel:row=>{if(row&&timer===row)timer=undefined;},
    end:pid=>{ended.push(pid);state.pid++;app.emit("child-process-gone",{},{type:"GPU"});}});
  const pass=ms=>{const until=state.now+ms;while(timer&&timer.at<=until){const {run,at}=timer;timer=undefined;state.now=at;run();}state.now=until;};
  return {app,rest,windows,ended,state,pass,waiting:()=>!!timer};
}

test("the graphics process is renewed only after video was used and every window is out of sight",()=>{
  const {rest,windows:[a,b],ended,pass,waiting}=desk({count:2});
  a.shown=false;b.small=true;rest.away();
  assert.equal(waiting(),false,"nothing to give back without video");
  a.shown=b.shown=true;b.small=false;rest.used();
  a.shown=false;rest.away();pass(60000);assert.deepEqual(ended,[],"another window can still be seen");
  b.small=true;rest.away();pass(9000);assert.deepEqual(ended,[]);
  pass(1000);assert.deepEqual(ended,[100]);
  pass(3600000);assert.deepEqual(ended,[100],"once is enough");
  a.shown=true;rest.back(a);rest.back(a);assert.deepEqual([a.told,b.told],[1,0]);
  b.small=false;rest.back(b);assert.equal(b.told,1,"each window reloads its own players when it is seen again");
});
test("coming back in time leaves everything as it was",()=>{
  const {rest,windows:[win],ended,pass}=desk();
  rest.used();win.shown=false;rest.away();pass(5000);
  win.shown=true;rest.back(win);pass(60000);
  assert.deepEqual(ended,[]);assert.equal(win.told,0);
});
test("a film being made or heard is never disturbed",()=>{
  const {rest,windows:[win],ended,state,pass}=desk();
  rest.used();state.busy=true;win.small=true;rest.away();pass(900000);assert.deepEqual(ended,[]);
  state.busy=false;win.loud=true;pass(60000);assert.deepEqual(ended,[]);
  win.loud=false;pass(10000);assert.deepEqual(ended,[100],"it happens once the work is over, still out of sight");
});
test("renewals stay far apart, also from a crash of the graphics process itself",()=>{
  const {app,rest,windows:[win],ended,pass}=desk();
  rest.used();win.shown=false;rest.away();pass(10000);assert.equal(ended.length,1);
  win.shown=true;rest.back(win);rest.used();win.shown=false;rest.away();
  pass(599000);assert.equal(ended.length,1);pass(1000);assert.equal(ended.length,2);
  pass(700000);app.emit("child-process-gone",{},{type:"GPU"});app.emit("child-process-gone",{},{type:"Utility"});
  rest.used();rest.away();pass(590000);assert.equal(ended.length,2);pass(10000);assert.equal(ended.length,3);
});
test("a PC drawing without a graphics card is left alone",()=>{
  const {rest,windows:[win],ended,pass}=desk({compositing:"disabled_software"});
  rest.used();win.shown=false;rest.away();pass(600000);assert.deepEqual(ended,[]);
});
