// Shared by the live window, stored statistics and reconstructed evidence.
// Require an exclamation boundary for 와; it is also part of ordinary words.
const LAUGH = /[ㅋᄏ]{2,}|[ㅎᄒ]{2,}|\b(?:lol|lmao|rofl)\b/i;
const EXCITEMENT = /대박|미쳤|최고|와우|\bwow\b|(?:^|[^\p{L}\p{N}])와(?=$|[^\p{L}\p{N}]|[ㅋㅎᄏᄒ])/iu;
function highlightReaction(text) { return LAUGH.test(text) || EXCITEMENT.test(text); }
function reactionFlags(text) {
  return {
    laugh: LAUGH.test(text),
    question: /[?？]|(?:어떻게|무엇|뭐예요|인가요|나요|까요|어디)/.test(text),
    excitement: EXCITEMENT.test(text),
    link: /https?:\/\/|www\./i.test(text),
  };
}
function highlightChat(event) {
  // Official YouTube catch-up is retained for reading/statistics, but was never
  // live participation. Supported-platform VOD chat still uses the replay clock.
  return event.type === 'chat' && !(event.platform === 'youtube' && event.historical);
}
module.exports = { highlightReaction, reactionFlags, highlightChat };
