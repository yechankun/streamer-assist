const {test}=require('node:test'),assert=require('node:assert/strict');
const {donationCurrencies,minimumDonationMicros,donationAmountStep,validDonationAmount}=require('../electron/donation-amount.mjs');
const {AudienceTools}=require('../electron/audience.cjs');
test('donation minimum and keyboard increment share the configured whole-unit or cent boundary',()=>{
 for(const currency of donationCurrencies){const unit=['KRW','JPY'].includes(currency)?1000000:10000;assert.equal(minimumDonationMicros(currency),unit);assert.equal(donationAmountStep(currency),unit/1000000);assert.equal(validDonationAmount(currency,unit),true);assert.equal(validDonationAmount(currency,unit-1),false);assert.equal(validDonationAmount(currency,1e15),true);}
 for(const currency of ['','invalid','constructor']){assert.ok(Number.isNaN(minimumDonationMicros(currency)));assert.equal(validDonationAmount(currency,1e9),false);}
});
test('explicit micro-precision amounts above the minimum stay exact and invalid numbers stay rejected',()=>{
 assert.equal(validDonationAmount('KRW',1000001),true);assert.equal(validDonationAmount('USD',1510001),true);for(const value of [NaN,Infinity,-Infinity,0,-1,1.5,'1000000',1e15+1,Number.MAX_SAFE_INTEGER+1])assert.equal(validDonationAmount('KRW',value),false);
});
test('both donation start and live edits reject a tiny rule atomically while valid rules count real amounts',()=>{
 for(const currency of donationCurrencies){const a=new AudienceTools(),unit=minimumDonationMicros(currency),config={question:'Q',options:['A','B'],platforms:[currency==='KRW'?'chzzk':'youtube'],chatPrefix:'!',currency,minimumMicros:unit,plural:true,timerSeconds:null};assert.throws(()=>a.startDonation({...config,minimumMicros:unit-1},1000));assert.equal(a.donationPoll,null);const p=a.startDonation(config,1000);a.ingest({platform:config.platforms[0],kind:'donation',id:'paid',userId:'person',name:'Person',text:'!1',currency,amountMicros:unit*2,timestamp:1001},1001);assert.deepEqual(p.counts,[2,0]);const before=structuredClone(a.persisted());assert.throws(()=>a.updateDonation({...config,id:p.id,revision:0,options:p.options,optionIndices:[0,1],minimumMicros:unit-1},1002));assert.deepEqual(a.persisted(),before);assert.equal(p.active,true);}
});
