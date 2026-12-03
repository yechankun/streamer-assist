// Observe the configured production backend; another process still probes real
// Windows ownership in shortcut-recovery-smoke.cjs.
module.exports=function observeShortcutRegistration(){
 const module=require('../electron/preferences.cjs'),Original=module.Preferences;let shortcuts;
 module.Preferences=class extends Original{constructor(options){super(options);shortcuts=options.shortcuts;}};
 return{isRegistered:key=>shortcuts?.isRegistered(key)===true};
};
