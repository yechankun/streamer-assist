const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {WindowsShortcuts,windowsAccelerator,WM_HOTKEY,MOD_NOREPEAT}=require('../electron/windows-shortcuts.cjs');
function fixture(){
 let next=1;const calls=[],active=new Map(),api={register:(hwnd,id,mods,vk)=>{calls.push(['register',hwnd,id,mods,vk]);if(vk===0x71)return 0;active.set(id,{hwnd,mods,vk});return 1;},unregister:(hwnd,id)=>{calls.push(['unregister',hwnd,id]);active.delete(id);return 1;}},shortcuts=new WindowsShortcuts({load:()=>api});
 const window=()=>{const win=new EventEmitter(),handle=next++,bytes=Buffer.alloc(8);bytes.writeBigUInt64LE(BigInt(handle));win.isDestroyed=()=>!!win.destroyed;win.getNativeWindowHandle=()=>bytes;win.hookWindowMessage=(msg,fn)=>{assert.equal(msg,WM_HOTKEY);win.callback=fn;};win.unhookWindowMessage=msg=>{assert.equal(msg,WM_HOTKEY);win.callback=null;};win.send=(id,mods,vk)=>{const w=Buffer.alloc(8),l=Buffer.alloc(8);w.writeUInt32LE(id);l.writeUInt32LE((vk<<16)|mods);win.callback?.(w,l);};return win;};
 return{calls,active,shortcuts,window};
}
test('Windows accelerator mapping covers every supported physical key and modifier without altering the saved chord',()=>{
 for(const [name,vk]of [['F1',0x70],['F24',0x87],['K',0x4b],['9',0x39],['num0',0x60],['num9',0x69],['numadd',0x6b],['Space',0x20],['PageDown',0x22],['Plus',0xbb],['=',0xbb],['\\',0xdc],["'",0xde],['`',0xc0]]){
  const entry=windowsAccelerator('CommandOrControl+Alt+Shift+Super+'+name);assert.equal(entry.vk,vk,name);assert.equal(entry.modifiers,15);assert.equal(entry.accelerator,'CommandOrControl+Alt+Shift+Super+'+name);
 }
 assert.equal(windowsAccelerator('Ctrl+Shift+F22').accelerator,'CommandOrControl+Shift+F22');assert.throws(()=>windowsAccelerator('F11'));assert.throws(()=>windowsAccelerator('A'));
});
test('native registration requests MOD_NOREPEAT and dispatches only the matching owned message',()=>{
 const {shortcuts,window,calls,active}=fixture(),win=window();shortcuts.attach(win);let count=0;assert.equal(shortcuts.register('CommandOrControl+Alt+Shift+F22',()=>count++),true);const [id,entry]=[...active][0];assert.equal(entry.mods,7|MOD_NOREPEAT);assert.equal(shortcuts.isRegistered('CommandOrControl+Alt+Shift+F22'),true);
 win.send(id+1,7,0x85);win.send(id,2,0x85);win.send(id,7,0x84);assert.equal(count,0);win.send(id,7,0x85);assert.equal(count,1);assert.equal(shortcuts.register('CommandOrControl+Alt+Shift+F22',()=>{}),false);assert.equal(calls.filter(call=>call[0]==='register').length,1);
 shortcuts.unregisterAll();win.send(id,7,0x85);assert.equal(count,1);assert.equal(shortcuts.isRegistered('CommandOrControl+Alt+Shift+F22'),false);
});
test('failed candidate keeps the old registration and a new HWND rebinds the same callback',()=>{
 const {shortcuts,window,calls,active}=fixture(),first=window(),second=window();let count=0;shortcuts.attach(first);assert.equal(shortcuts.register('F3',()=>count++),true);assert.equal(shortcuts.register('F2',()=>{}),false);assert.equal(shortcuts.isRegistered('F3'),true);const oldId=[...active.keys()][0];
 shortcuts.attach(second);assert.equal(first.callback,null);assert.equal(shortcuts.isRegistered('F3'),true);const [id,entry]=[...active][0];assert.notEqual(id,oldId);assert.equal(entry.hwnd,2n);second.send(id,0,0x72);assert.equal(count,1);assert.ok(calls.some(call=>call[0]==='unregister'&&call[1]===1n));first.emit('closed');assert.equal(shortcuts.isRegistered('F3'),true);second.destroyed=true;second.emit('closed');assert.equal(shortcuts.isRegistered('F3'),false);
});
test('an unavailable native module reports registration failure while keeping the rest of the app usable',()=>{
 const {window}=fixture(),shortcuts=new WindowsShortcuts({load:()=>{throw Error('fixture missing module');}});assert.equal(shortcuts.register('F3',()=>{}),false);shortcuts.attach(window());assert.equal(shortcuts.register('F3',()=>{}),false);assert.equal(shortcuts.isRegistered('F3'),false);shortcuts.unregisterAll();
});
