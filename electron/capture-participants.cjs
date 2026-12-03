const {DatabaseSync}=require("node:sqlite"),path=require("node:path");
const {encode,decode}=require("./capture-codec.cjs");
const {FifoCache}=require("./fifo-cache.cjs");
// Names, identities and roles are authenticated encrypted blobs. The index holds
// installation-salted participant keys, counts, platform identifiers and ordered
// name HMACs. The latter let late deliveries correct transition counts.
class CaptureParticipants {
  constructor(folder,key,fileName="participants.sqlite"){
    this.key=key;this.db=new DatabaseSync(path.join(folder,fileName));
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA cache_size=-2048; CREATE TABLE IF NOT EXISTS actors (key TEXT PRIMARY KEY,platform TEXT,chats INTEGER,donations INTEGER,data BLOB); CREATE INDEX IF NOT EXISTS actors_rank ON actors(chats DESC); CREATE TABLE IF NOT EXISTS ids (id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY,data BLOB);");
    // Rebuild derived profiles from the archive with event-time ordering. Keep delivery IDs for deduplication.
    if (this.db.prepare("PRAGMA user_version").get().user_version < 4) {
      const hasOrder = this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='event_order'").get();
      const hasNames = this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='name_observations'").get();
      this.db.exec("BEGIN IMMEDIATE; DELETE FROM actors; DELETE FROM meta;" +
        (hasOrder ? "DELETE FROM event_order;" : "") + (hasNames ? "DELETE FROM name_observations;" : "") + "PRAGMA user_version=4; COMMIT");
    }
    this.db.exec('CREATE INDEX IF NOT EXISTS actors_page ON actors(chats DESC,key); CREATE INDEX IF NOT EXISTS actors_platform_page ON actors(platform,chats DESC,key)');
    this.getRow=this.db.prepare("SELECT data FROM actors WHERE key=?");this.hasRow=this.db.prepare("SELECT 1 FROM actors WHERE key=?");
    this.putRow=this.db.prepare("INSERT INTO actors VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET platform=excluded.platform,chats=excluded.chats,donations=excluded.donations,data=excluded.data");
    this.putId=this.db.prepare("INSERT OR IGNORE INTO ids VALUES(?)");this.getId=this.db.prepare("SELECT 1 FROM ids WHERE id=?");this.absent=new Set();
    this.cache=new FifoCache();this.dirty=new Set();this.size=Number(this.db.prepare("SELECT count(*) AS count FROM actors").get().count);this.transaction=false;
    this.nameHistory=new(require('./name-history.cjs').NameHistory)({db:this.db,key,onWrite:()=>this.begin()});
  }
  begin(){if(!this.transaction){this.db.exec("BEGIN IMMEDIATE");this.transaction=true;}}
  has(key){return this.cache.has(key)||(!this.absent.has(key)&&!!this.hasRow.get(key));}
  get(key){let item=this.cache.get(key);if(!item){const row=this.getRow.get(key);if(!row){this.absent.add(key);if(this.absent.size>4096)this.absent.delete(this.absent.values().next().value);return;}item=decode(Buffer.from(row.data),this.key);this.cache.set(key,item);}this.dirty.add(key);this.compact();return item;}
  set(key,value){this.begin();if(!this.has(key))this.size++;this.absent.delete(key);this.cache.set(key,value);this.dirty.add(key);this.compact();return this;}
  save(key){const item=this.cache.get(key);if(!item||!this.dirty.has(key))return;this.begin();this.putRow.run(key,item.platform,item.chats||0,item.donations||0,encode(item,this.key));this.dirty.delete(key);}
  compact(){while(this.cache.size>4096)this.cache.evictOldest(key=>this.save(key));}
  remember(id){this.begin();return this.putId.run(id).changes!==0;}
  knownId(id){return !!this.getId.get(id);}
  stats(){const row=this.db.prepare("SELECT data FROM meta WHERE key='stats'").get();return row?decode(Buffer.from(row.data),this.key):null;}
  resetStats(){this.begin();this.db.exec("DELETE FROM actors; DELETE FROM meta");this.nameHistory.clear();this.cache.clear();this.dirty.clear();this.absent.clear();this.size=0;}
  commit(state){for(const key of this.dirty)this.save(key);this.begin();this.db.prepare("INSERT OR REPLACE INTO meta VALUES('stats',?)").run(encode({seq:state.seq,analysisStartedAt:state.analysisStartedAt,analysis:state.analysis.persisted()},this.key));this.db.exec("COMMIT");this.transaction=false;}
  *values(){for(const row of this.db.prepare("SELECT data FROM actors").iterate())yield decode(Buffer.from(row.data),this.key);for(const [key,value]of this.cache)if(!this.hasRow.get(key))yield value;}
  *[Symbol.iterator](){for(const value of this.values())yield[value.key,value];}
  top(limit=30,platform=""){for(const key of this.dirty)this.save(key);const sql=platform?"SELECT data FROM actors WHERE platform=? ORDER BY chats DESC LIMIT ?":"SELECT data FROM actors ORDER BY chats DESC LIMIT ?";return this.db.prepare(sql).all(...(platform?[platform,limit]:[limit])).map(row=>decode(Buffer.from(row.data),this.key));}
  page(input={}){
    const {offset,limit}=require('./participant-page.cjs').participantRange(input),platform=input.platform||'';
    for(const key of this.dirty)this.save(key);
    const where=platform?' WHERE platform=?':'',parameters=platform?[platform]:[];
    const total=Number(this.db.prepare('SELECT count(*) AS total FROM actors'+where).get(...parameters).total);
    const rows=this.db.prepare('SELECT data FROM actors'+where+' ORDER BY chats DESC,key ASC LIMIT ? OFFSET ?')
      .all(...parameters,limit,offset).map(row=>decode(Buffer.from(row.data),this.key));
    return{rows,total};
  }
  descriptor(){return{storage:"encrypted-sqlite-v1",size:this.size};}
  close(){if(this.transaction)this.db.exec("ROLLBACK");this.db.close();}
}
module.exports={CaptureParticipants};
