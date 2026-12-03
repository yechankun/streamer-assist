const {test}=require('node:test'),assert=require('node:assert/strict');
const {utf8Length,clipUtf8,analysisRequestLimit,AI_REQUEST_UNITS}=require('../electron/ai-text.mjs');
const {normalizeRequest,buildAiContext}=require('../electron/ai-context.cjs');
test('UTF-8 clipping retains the exact longest code-point prefix across byte and input-unit limits',()=>{
 for(const text of ['plain text','가나다라마바사','A😀B🌷C','e\u0301 한글 😀','\ud800x\udc00','𐐷𐐷']){
  assert.equal(utf8Length(text),Buffer.byteLength(text));for(let limit=0;limit<=Buffer.byteLength(text)+1;limit++)for(const units of [0,1,2,3,6000]){
   const clipped=clipUtf8(text,limit,units),points=[...text];let expected='';for(const point of points){if(Buffer.byteLength(expected+point)>limit||(expected+point).length>units)break;expected+=point;}assert.equal(clipped,expected);assert.ok(text.startsWith(clipped));
  }
 }
});
test('Korean, ASCII and emoji entry limits agree with backend validation for API and CLI',async()=>{
 for(const mode of ['api','cli'])for(const input of ['가'.repeat(6000),'x'.repeat(6001),'😀'.repeat(3001)]){
  const limit=analysisRequestLimit(mode),accepted=clipUtf8(input,limit,AI_REQUEST_UNITS);assert.equal(normalizeRequest(accepted,mode),accepted);assert.ok(accepted.length<=6000);assert.ok(Buffer.byteLength(accepted)<=limit);
  const session={id:'text-fixture',startedAt:1000,markers:[]},store={dayOf:()=> '2026-12-03',async *events(){yield{type:'chat',platform:'chzzk',text:'original',timestamp:2000};}};
  const built=await buildAiContext({store,sessions:[session],mode,scope:{},request:accepted});assert.ok(built.prompt.user.includes(accepted));assert.equal(built.preview.totalEvents,1);
 }
 assert.throws(()=>normalizeRequest('가'.repeat(3414),'api'),/10KB/);assert.throws(()=>normalizeRequest('가'.repeat(3072),'cli'),/9,215/);
});
