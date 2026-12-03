const { validateVotePrefix, parseChatVote } = require("./vote-input.cjs");
const { isDeepStrictEqual } = require("node:util");
const {normalizeChoiceLabel,validChoiceLabel}=require('./choice-label.mjs');

function settingsUnchanged(current, next) {
  return Object.entries(next).every(([key, value]) => isDeepStrictEqual(current[key], value));
}

function checkSession(current, input, label) {
  if (!current?.active || current.id !== input.id) throw Error(`진행 중인 ${label}을 확인하세요.`);
  if (!Number.isSafeInteger(input.revision) || input.revision !== (current.settingsRevision || 0))
    throw Error("다른 창에서 설정이 변경됐습니다. 설정을 다시 열어 주세요.");
}
function revisedChoices(current, input) {
  if (typeof input.question !== "string" || !input.question.trim() || input.question.length > 100 ||
    !Array.isArray(input.options) || input.options.length < 2 || input.options.length > 4 ||
    input.options.some(text => !validChoiceLabel(text)) ||
    new Set(input.options.map(normalizeChoiceLabel)).size !== input.options.length)
    throw Error("질문은 100자 이하, 서로 다른 선택지 2~4개를 입력하세요.");
  const indices = input.optionIndices;
  if (!Array.isArray(indices) || indices.length !== input.options.length || indices.some(index => index !== null &&
    (!Number.isInteger(index) || index < 0 || index >= current.options.length)) ||
    new Set(indices.filter(index => index !== null)).size !== indices.filter(index => index !== null).length)
    throw Error("선택지 연결 정보를 확인하세요.");
  const mapping = new Map(indices.filter(index => index !== null).map(index => [index, indices.indexOf(index)]));
  if (current.options.some((_, index) => !mapping.has(index) &&
    ((current.counts[index] || 0) > 0 || (current.youtubeCounts?.[index] || 0) > 0)))
    throw Error("이미 표를 받은 선택지는 삭제할 수 없습니다. 이름을 수정해 주세요.");
  validateVotePrefix(input.chatPrefix);
  return { question: input.question.trim(), options: input.options.map(normalizeChoiceLabel),
    counts: indices.map(index => index === null ? 0 : current.counts[index]), mapping };
}
// Older saves contain [account, option] pairs. Keep the option in the same
// position and append the timestamp when persisting a newer ballot.
function restoreVoters(rows) {
  return new Map((rows || []).map(([key, index, sentAt]) => [key, { index, sentAt }]));
}
function saveVoters(voters) {
  return Array.from(voters, ([key, { index, sentAt }]) => [key, index, sentAt]);
}
function remapVoters(voters, mapping) {
  const result = new Map();
  for (const [key, ballot] of voters) {
    if (mapping.has(ballot.index)) result.set(key, { ...ballot, index: mapping.get(ballot.index) });
  }
  return result;
}
function recordSingleVote(counts, voters, key, index, sentAt, allowChanges = true) {
  const previous = voters.get(key);
  if (previous && (!allowChanges || sentAt < (previous.sentAt ?? -Infinity) ||
    (sentAt === previous.sentAt && index === previous.index))) return false;
  if (previous) counts[previous.index]--;
  counts[index]++;
  voters.set(key, { index, sentAt });
  return true;
}
function receivedBeforeClose(tool, now, receiptSequence) {
  if (!Number.isFinite(tool.closingAt)) return true;
  if (Number.isSafeInteger(tool.closingSequence) && Number.isSafeInteger(receiptSequence))
    return receiptSequence <= tool.closingSequence;
  return now <= tool.closingAt;
}
// Keep data provenance even when the operator deselects a platform later.
function dataPlatforms(current, platforms) {
  return [...new Set([...(current.dataPlatforms || []), ...(current.config?.platforms || current.platforms || []), ...platforms])];
}
function settingsHistory(current, now) {
  return [...(current.settingsHistory || []), { changedAt:now, question:current.question, title:current.title,
    options:current.options?.slice(), counts:current.counts?.slice(), platforms:current.platforms?.slice(),
    chatPrefix:current.chatPrefix, endsAt:current.endsAt, donation:current.donation ? {...current.donation} : undefined,
    config:current.config ? {...current.config,platforms:current.config.platforms.slice()} : undefined }].slice(-30);
}
// Rules take effect when an input reaches the app. Source clocks can differ
// from the operator's clock and must not select an older choice order or price.
// Keep receipt-time history for durable queued messages restored after restart.
function revisedBallotRules(poll, input, now) {
  const oldIds = poll.optionIds ?? poll.options.map((_, i) => String(i));
  const optionIds = input.optionIndices.map((index, i) =>
    index === null ? `${(poll.settingsRevision || 0) + 1}:${i}` : oldIds[index]);
  const since = poll.rulesSince ?? poll.settingsChangedAt ?? poll.openedAt ?? 0;
  const changed = optionIds.length !== oldIds.length || optionIds.some((id, i) => id !== oldIds[i]) ||
    poll.chatPrefix !== input.chatPrefix || poll.platforms.length !== input.platforms.length ||
    poll.platforms.some(platform => !input.platforms.includes(platform)) ||
    (poll.donation && ["currency", "minimumMicros", "plural"].some(key => poll.donation[key] !== input[key]));
  if (!changed) return { optionIds, rulesSince: since };
  const previous = { since, until: now, optionIds: oldIds, platforms: poll.platforms,
    chatPrefix: poll.chatPrefix, donation: poll.donation };
  return { optionIds, rulesSince: now, ballotHistory: [...(poll.ballotHistory || []), previous] };
}
function ballotRulesAt(poll, receivedAt, platform) {
  const since = poll.rulesSince ?? poll.settingsChangedAt ?? poll.openedAt ?? 0;
  const rules = receivedAt >= since ? poll : poll.ballotHistory?.findLast(row => row.since <= receivedAt && receivedAt < row.until);
  return rules?.platforms.includes(platform) ? rules : null;
}
function ballotIndex(poll, rules, text) {
  const choice = parseChatVote(text, rules.chatPrefix);
  if (!choice) return -1;
  const index = choice - 1;
  if (rules === poll) return index < poll.options.length ? index : -1;
  return poll.optionIds.indexOf(rules.optionIds[index]);
}
function publicPoll(poll) {
  if (!poll) return poll;
  const { settingsHistory, ballotHistory, optionIds, rulesSince, pendingYoutubeFinal, excludedWinners, ...value } = poll;
  return value;
}
module.exports = { checkSession, revisedChoices, restoreVoters, saveVoters, remapVoters, recordSingleVote, receivedBeforeClose, dataPlatforms, settingsHistory, revisedBallotRules, ballotRulesAt, ballotIndex, publicPoll, settingsUnchanged };
