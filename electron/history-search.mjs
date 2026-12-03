export const MAX_SEARCH_UNITS = 10000;
export function searchText(value) {
  if(value == null)return '';
  if(typeof value !== 'string' || value.length > MAX_SEARCH_UNITS)throw Error('검색어는 10,000자 이내로 입력하세요.');
  return value.normalize('NFC');
}
