const {normalizeShortcut}=require('./preferences.cjs');
const WM_HOTKEY=0x0312,MOD_NOREPEAT=0x4000;
const modifiers={CommandOrControl:2,Alt:1,Shift:4,Super:8};
const named={Space:0x20,Tab:9,Enter:13,Backspace:8,Delete:0x2e,Insert:0x2d,Home:0x24,End:0x23,PageUp:0x21,PageDown:0x22,Up:0x26,Down:0x28,Left:0x25,Right:0x27,Plus:0xbb,numadd:0x6b,numsub:0x6d,nummult:0x6a,numdiv:0x6f,numdec:0x6e,',':0xbc,'.':0xbe,'/':0xbf,';':0xba,"'":0xde,'`':0xc0,'[':0xdb,']':0xdd,'\\':0xdc,'=':0xbb,'-':0xbd};
function windowsAccelerator(value){
 const accelerator=normalizeShortcut(value),parts=accelerator.split('+'),key=parts.pop();
 const vk=named[key]??(/^[A-Z0-9]$/.test(key)?key.charCodeAt(0):/^F\d+$/.test(key)?0x6f+Number(key.slice(1)):/^num\d$/.test(key)?0x60+Number(key.slice(3)):undefined);
 if(vk===undefined)throw Error('지원하지 않는 Windows 단축키입니다.');
 return{accelerator,modifiers:parts.reduce((mask,key)=>mask|modifiers[key],0),vk};
}
function loadWindowsApi(){
 const koffi=require('koffi'),path=require('node:path');
 const lib=koffi.load(path.join(process.env.SystemRoot||'C:\\Windows','System32','user32.dll'));
 return{register:lib.func('int __stdcall RegisterHotKey(uintptr_t hwnd,int id,uint32_t modifiers,uint32_t key)'),unregister:lib.func('int __stdcall UnregisterHotKey(uintptr_t hwnd,int id)')};
}
// The Preferences shortcut interface stays synchronous. Windows dispatches a
// fresh WM_HOTKEY only after key release; no polling timer or debounce is needed.
class WindowsShortcuts{
 constructor({load=loadWindowsApi}={}){this.load=load;this.entries=new Map();this.next=0x4000;}
 attach(window){
  if(this.window===window)return;
  const saved=[...this.entries.values()].map(entry=>[entry.accelerator,entry.callback]);
  this.unregisterAll();
  if(this.window&&!this.window.isDestroyed())this.window.unhookWindowMessage(WM_HOTKEY);
  this.window=window;
  const bytes=window.getNativeWindowHandle();this.handle=bytes.length===8?bytes.readBigUInt64LE():bytes.readUInt32LE();
  window.hookWindowMessage(WM_HOTKEY,(wParam,lParam)=>{
   const id=wParam.readUInt32LE(),packed=lParam.readUInt32LE(),entry=this.entries.get(id);
   if(entry&&entry.modifiers===(packed&15)&&entry.vk===((packed>>>16)&0xffff))entry.callback();
  });
  window.once('closed',()=>{if(this.window===window){this.entries.clear();this.window=null;this.handle=null;}});
  for(const [key,callback]of saved)this.register(key,callback);
 }
 isRegistered(value){if(!this.window||this.window.isDestroyed())return false;return [...this.entries.values()].some(entry=>entry.accelerator===value);}
 register(value,callback){
  if(!this.window||this.window.isDestroyed()||typeof callback!=='function')return false;
  let entry;try{entry=windowsAccelerator(value);}catch{return false;}
  if(this.isRegistered(entry.accelerator))return false;
  let id;do{id=this.next++;if(this.next>0xbfff)this.next=0x4000;}while(this.entries.has(id));
  try{this.api??=this.load();if(!this.api.register(this.handle,id,entry.modifiers|MOD_NOREPEAT,entry.vk))return false;}
  catch{return false;}
  this.entries.set(id,{...entry,id,callback});return true;
 }
 unregister(value){
  for(const [id,entry]of this.entries)if(entry.accelerator===value){
   if(this.window&&!this.window.isDestroyed())this.api.unregister(this.handle,id);
   this.entries.delete(id);
  }
 }
 unregisterAll(){for(const entry of [...this.entries.values()])this.unregister(entry.accelerator);}
}
module.exports={WindowsShortcuts,windowsAccelerator,WM_HOTKEY,MOD_NOREPEAT};
