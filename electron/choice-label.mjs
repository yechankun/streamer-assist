export function normalizeChoiceLabel(value) { return value.normalize('NFC').trim(); }
export function validChoiceLabel(value,maxLength=50) {
  if(typeof value!=='string')return false;
  const label=normalizeChoiceLabel(value);
  return label.length>0&&label.length<=maxLength&&/[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}]/u.test(label);
}
