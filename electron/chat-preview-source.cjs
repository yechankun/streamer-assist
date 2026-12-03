const {randomUUID}=require('node:crypto');
// Runtime provenance never becomes part of a saved preview or window snapshot.
const sources=new WeakMap();
function trackPreview(row,source){row.token=randomUUID();if(source)sources.set(row,source);return row;}
const previewSource=row=>row&&sources.get(row);
const chatReceipt=row=>row?.roundReceivedAt??row?.receivedAt??row?.timestamp;
const chatOrder=row=>Math.min(row?.roundTimestamp??row?.timestamp,chatReceipt(row));
module.exports={trackPreview,previewSource,chatReceipt,chatOrder};
