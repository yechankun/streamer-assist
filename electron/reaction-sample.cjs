const characters=new Intl.Segmenter('ko',{granularity:'grapheme'});
// Keep the existing excerpt budget, ending before an incomplete visible character.
function reactionSample(text){
  if(text.length<=300)return text;
  let end=0;
  for(const {index,segment}of characters.segment(text)){
    if(index+segment.length>300)break;
    end=index+segment.length;
  }
  return text.slice(0,end);
}
module.exports={reactionSample};
