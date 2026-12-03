// Legacy synchronous stores now own derived SQLite handles too. Track only
// stores explicitly constructed by a unit fixture; no filesystem API is patched.
const path=require('node:path'),{TimelineStore:Base}=require('../electron/timeline-store.cjs');
const stores=new Set();
class TimelineStore extends Base {
  constructor(...args){super(...args);stores.add(this);}
  static closeUnder(root){const target=path.resolve(root);for(const store of stores)if(store.directory===target||store.directory.startsWith(target+path.sep)){store.close();stores.delete(store);}}
}
module.exports={TimelineStore,closeUnder:TimelineStore.closeUnder};
