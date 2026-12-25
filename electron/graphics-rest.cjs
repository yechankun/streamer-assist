"use strict";

// Playing or making a video leaves a few hundred megabytes in Chromium's
// graphics process, which keeps them for as long as it lives. Ended, it is
// replaced by a fresh one within moments. That is only done while no window can
// be seen, and seldom: Chromium gives up on the graphics card when the process
// ends too often.
class GraphicsRest{
  constructor({app,windows,busy,clock=Date.now,schedule=setTimeout,cancel=clearTimeout,end=pid=>process.kill(pid),delay=10000,apart=600000}){
    Object.assign(this,{app,windows,busy,clock,schedule,cancel,end,delay,apart});
    this.stale=new Set();
    this.last=-Infinity;
    app.on("child-process-gone",(_event,{type})=>{if(type==="GPU")this.last=this.clock();});
  }
  // Video was shown or worked on, so there is something to give back.
  used(){this.worth=true;}
  seen(){return this.windows().some(win=>win.isVisible()&&!win.isMinimized());}
  away(){this.wait(this.delay);}
  wait(time){
    this.cancel(this.timer);
    if(!this.worth||this.seen())return;
    this.timer=this.schedule(()=>this.rest(),time);
    this.timer?.unref?.();
  }
  rest(){
    const windows=this.windows(),early=this.last+this.apart-this.clock();
    if(!this.worth||!windows.length||this.seen())return;
    if(early>0||this.busy()||windows.some(win=>win.webContents.isCurrentlyAudible()))return this.wait(Math.max(this.delay,early));
    this.worth=false;
    const graphics=this.app.getAppMetrics().find(row=>row.type==="GPU");
    // Without a graphics card there is little to win and no way back.
    if(!graphics||this.app.getGPUFeatureStatus().gpu_compositing!=="enabled")return;
    this.last=this.clock();
    this.stale=new Set(windows);
    try{this.end(graphics.pid);}catch{}
  }
  // Players that were open lost their decoder and have to load again.
  back(win){
    if(this.seen())this.cancel(this.timer);
    if(this.stale.delete(win)&&!win.isDestroyed())win.webContents.send("assist:graphics-renewed");
  }
}
module.exports={GraphicsRest};
