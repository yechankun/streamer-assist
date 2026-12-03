const {test}=require('node:test'),assert=require('node:assert/strict');
const {visibleChatMinutes}=require('./load-character.cjs')('chat-volume.ts');
const bin=(minute,chats)=>({minute,chats});
test('chat volume preserves a hundred actual minutes and ignores a peak outside the visible window',()=>{
 const rows=visibleChatMinutes([bin(0,500),bin(141,4),bin(143,8),bin(239,4)],240*60000);
 assert.equal(rows.length,100);assert.equal(rows[0].minute,141);assert.deepEqual(rows.at(-1),{minute:240,chats:0,height:0});
 assert.equal(rows.find(row=>row.minute===142).height,0);assert.equal(rows.find(row=>row.minute===143).height,100);assert.equal(rows.find(row=>row.minute===239).height,50);
});
test('chat volume includes negative pre-recording minutes and honors explicit fractional bounds',()=>{
 assert.deepEqual(visibleChatMinutes([bin(-1,3),bin(1,6)],60000).map(row=>[row.minute,row.chats,row.height]),[[-1,3,50],[0,0,0],[1,6,100]]);
 assert.deepEqual(visibleChatMinutes([bin(0,500),bin(2,4)],900000,0.5,2.5),[{minute:1,chats:0,height:0},{minute:2,chats:4,height:100}]);
 assert.deepEqual(visibleChatMinutes([],0,3,2),[]);
 assert.equal(visibleChatMinutes([],86400000000).length,100);
});
