"use strict";
const {contextBridge,ipcRenderer}=require("electron");
contextBridge.exposeInMainWorld("studio",{
  serve(handler){
    ipcRenderer.on("studio-ask",async(_event,id,name,payload)=>{
      let answer;
      try{answer={data:await handler(name,payload)};}
      catch(error){answer={error:String(error?.message||error).slice(0,4000)};}
      ipcRenderer.send("studio-answer",id,answer);
    });
    ipcRenderer.send("studio-ready");
  },
  write:(position,data,name)=>ipcRenderer.invoke("studio-write",position,data,name),
  progress:value=>ipcRenderer.send("studio-progress",value),
});
