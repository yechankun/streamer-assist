// Run in the real renderer. Verify a known line is visible, not just that
// the reader contains it somewhere below the fold.
function passage(offset, scroll = false) {
  const reader = document.querySelector("main:not([hidden]) .ai-result-reader");
  const text = reader?.querySelector(".ai-plain")?.firstChild;
  if (!text || text.length <= offset) return false;
  const range = document.createRange();
  range.setStart(text, offset);
  range.setEnd(text, offset+1);
  const view = reader.getBoundingClientRect();
  if (scroll) reader.scrollTop += range.getBoundingClientRect().top - view.top - 32;
  const rect = range.getBoundingClientRect();
  return rect.top >= view.top && rect.bottom <= view.bottom && reader.scrollTop > 0;
}
module.exports = {passage};
