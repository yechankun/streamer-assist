const { app, dialog } = require('electron');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const profile = process.env.STREAMER_ASSIST_TEST_PROFILE || path.join(__dirname, '../release/ai-scope-' + Date.now());
fs.mkdirSync(profile, { recursive: true }); app.setPath('userData', profile);
fs.writeFileSync(path.join(profile, 'preferences.json'), JSON.stringify({ autoRecord: false, trayEnabled: false }));
process.env.STREAMER_ASSIST_SHORTCUT = 'CommandOrControl+Alt+Shift+F22';
let engine, main, confirmations = 0, phase = 'startup';
dialog.showMessageBox = async (_window, options) => { assert.equal(options.title, 'AI 분석 자료 전송 확인'); confirmations++; return { response: 0 }; };
require('../electron/oauth.cjs').AuthManager.prototype.monitoringChannels = () => [];
// Use the real context builder, IPC consent guard and encrypted archive. Only
// provider selection is replaced; every disclosure is cancelled before send.
require('../electron/ai-service.cjs').CommonAiService.prototype.analysisSelection = () => ({ provider: { id: 'openai', name: '테스트 공급자' }, config: { mode: 'cli', model: 'scope-fixture' } });
const platformsModule = require('../electron/platforms.cjs');
platformsModule.Platforms = class extends platformsModule.Platforms { constructor(...args) { super(...args); engine = this.engine; } };
const timeout = setTimeout(() => { console.error('AI scope timeout at ' + phase); app.exit(1); }, 45000);
app.on('browser-window-created', (_event, window) => {
  if (main) return; main = window; window.setOpacity(0); window.webContents.setBackgroundThrottling(false);
  window.webContents.once('did-finish-load', async () => {
    const js = (fn, ...args) => window.webContents.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')');
    const raw = (action, payload = {}) => js((action, payload) => window.assist.call(action, payload), action, payload);
    const call = async (action, payload = {}) => { const result = await raw(action, payload); assert.ok(result.ok, result.error); return result.data; };
    try {
      phase = 'CHZZK-only automatic recording without YouTube consent';
      const start = Date.now() - 60000;
      engine.start('치지직 단독', 0, start, { automatic: true });
      engine.attachSources([{ platform: 'chzzk', channelId: 'a', key: 'a', live: true, broadcastId: 'live', startedAt: start }]);
      engine.ingest({ platform: 'chzzk', userId: 'viewer', id: 'chat', text: 'hello', timestamp: start + 1000 }, start + 1000);
      engine.sampleViewers([{ platform: 'chzzk', live: true, viewers: 42 }, { platform: 'youtube', live: false, viewers: 0 }], start + 2000);
      const first = engine.current.id; await call('stop', { sessionId: first });
      const request = scope => ({ providerId: 'openai', prompt: '요약해 주세요', scope });
      assert.equal((await call('ai-preview', request({ sessionId: first }))).includesYoutube, false);
      await call('ai-run', request({ sessionId: first })); assert.equal(confirmations, 1);
      phase = 'CHZZK scope of a mixed recording excludes YouTube while actual YouTube remains guarded';
      engine.start('혼합 방송', 0, start, { automatic: true });
      engine.attachSources([{ platform: 'youtube', channelId: 'b', key: 'b', live: true, broadcastId: 'yt', startedAt: start }]);
      for (const platform of ['chzzk', 'youtube']) engine.ingest({ platform, userId: platform, id: platform, text: 'hello', timestamp: start + 1000 }, start + 1000);
      const mixed = engine.current.id; await call('stop', { sessionId: mixed });
      await call('ai-run', request({ sessionId: mixed, platform: 'chzzk' })); assert.equal(confirmations, 2);
      assert.equal((await call('ai-preview', request({ sessionId: mixed }))).includesYoutube, true);
      const blocked = await raw('ai-run', request({ sessionId: mixed }));
      assert.equal(blocked.ok, false); assert.match(blocked.error, /YouTube|동의/); assert.equal(confirmations, 2);
      phase='a CHZZK-only highlight ignores baseline YouTube outside the selected reaction window';
      engine.start('플랫폼 범위 하이라이트',0,start,{automatic:true});
      engine.attachSources([{platform:'youtube',channelId:'b',key:'b',live:true,broadcastId:'old-youtube',startedAt:start}]);
      engine.ingest({platform:'youtube',userId:'older',id:'baseline-youtube',text:'범위 밖 YouTube',timestamp:start+1000},start+1000);
      for(let i=0;i<15;i++)engine.ingest({platform:'chzzk',userId:'viewer-'+i%5,id:'burst-'+i,text:'ㅋㅋ',timestamp:start+20000+i},start+20000+i);
      const highlightSession=engine.current;assert.equal(highlightSession.markers.find(marker=>marker.kind==='auto')?.evidence.platform,'chzzk');
      await call('stop',{sessionId:highlightSession.id});
      const scoped={...request({sessionId:highlightSession.id,platform:'chzzk',from:15000,to:30000}),functionId:'broadcast.highlights'};
      const scopedPreview=await call('ai-preview',scoped);assert.equal(scopedPreview.includesYoutube,false);assert.equal(scopedPreview.totalMarkers,1);
      await call('ai-run',scoped);assert.equal(confirmations,3,'scoped highlights reach AI disclosure without requiring out-of-scope YouTube authorization');
      console.log('PASS: encrypted CHZZK-only records and scoped mixed records reach AI disclosure without YouTube consent; actual YouTube data remains blocked; no provider request is sent.');
      clearTimeout(timeout); app.quit();
    } catch (error) { console.error(phase + ': ' + error.stack); clearTimeout(timeout); app.exit(1); }
  });
});
require('../electron/main.cjs');
