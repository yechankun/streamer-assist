function elapsedRange(filters = {}, message = '시간 범위를 확인하세요.') {
  const from = filters.from == null || filters.from === '' ? null : Number(filters.from);
  const to = filters.to == null || filters.to === '' ? null : Number(filters.to);
  if (from !== null && (!Number.isFinite(from) || from < 0) ||
      to !== null && (!Number.isFinite(to) || to < 0) || from !== null && to !== null && to < from)
    throw Error(message);
  return { from: from ?? -Infinity, to: to ?? Infinity };
}
module.exports = { elapsedRange };
