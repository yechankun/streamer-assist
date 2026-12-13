// The audience window has a separate, read-only data contract. Construct every
// field here. Never pass through a workspace draft, account, chat or engine row.
const { raffleEntryState } = require('./raffle-entry-notice.mjs');
const { pollEntryState } = require('./poll-entry-state.mjs');
const { rouletteItems } = require('./roulette.cjs');
const { pollTally } = require('./roulette-origin.cjs');
const { rouletteColorSlot } = require('./roulette-color-slots.mjs');

const person = row => ({
  name: row.userId && row.name === '시청자 ' + row.userId.slice(0, 6) ? '시청자' : row.name,
  platform: row.platform,
});
const secondsLeft = (round, now) => round.active && Number.isFinite(round.endsAt)
  ? Math.max(0, Math.ceil((round.endsAt - now) / 1000)) : null;

function publicPoll(kind, poll, { engine, connections, demo }) {
  const entry = pollEntryState(poll, connections, demo);
  const closing = poll.active && (Number.isFinite(poll.closeRequestedAt) || Number.isFinite(poll.closingAt));
  const tally = pollTally(poll);
  const pending = tally.counts == null;
  const hidden = poll.resultsHidden === true;
  // No partial ranks, bar widths, order or totals while the tally is private or pending.
  const counts = hidden || closing ? null : tally.counts;
  const accepting = poll.active && !Number.isFinite(poll.closingAt) && !entry.notice;
  return {
    kind, title: poll.question, options: poll.options.slice(), counts, hidden,
    phase: closing ? 'closing' : poll.active ? accepting ? 'open' : 'paused'
      : pending ? 'pending' : 'closed',
    pending: !!pending, unavailable: !!pending && poll.youtubeTallyUnavailable === true,
    stored: poll.youtubeTallySource === 'legacy-stored',
    seconds: closing ? null : secondsLeft(poll, engine.roundNow(poll)),
    platforms: accepting ? entry.platforms : [],
    prefix: accepting && entry.chat ? poll.chatPrefix ?? '' : null,
    native: accepting && entry.native && !closing,
    price: accepting && kind === 'donation' ? {
      amount: poll.donation.minimumMicros / 1_000_000,
      currency: poll.donation.currency, plural: poll.donation.plural === true,
    } : null,
  };
}

function publicRaffle(raffle, { engine, connections, demo, preferences }) {
  const now = engine.roundNow(raffle);
  const audience = engine.audience;
  const draw = raffle.latestDraw;
  const animations = preferences.drawAnimationsEnabled !== false;
  if (draw && audience.winnerChat?.drawId === draw.id && !raffle.active) {
    if (now < draw.endsAt) {
      // A bounded arc of the actual reel, including slot zero, not a second draw.
      const { rows, total } = audience.getRaffleReelWindow(draw.id, { start: -64, limit: 96 });
      return {
        kind: 'drawing', title: raffle.title, total, turn: draw.id,
        duration: draw.endsAt - draw.startedAt, elapsed: Math.max(0, now - draw.startedAt),
        rows: rows.map(({ index, participant }) => ({ index, participant: person(participant) })),
      };
    }
    return {
      kind: 'winner', title: raffle.title, winner: person(draw.winner), turn: draw.id,
      character: preferences.raffleCharacterEnabled === true, animations,
    };
  }
  const entry = raffleEntryState(raffle, connections, demo);
  const accepting = raffle.active && !entry.notice && !Number.isFinite(raffle.closingAt);
  return {
    kind: 'raffle', title: raffle.title,
    phase: !raffle.active ? 'closed' : accepting ? 'open' : 'paused',
    platforms: accepting ? entry.platforms : [],
    keyword: accepting && raffle.config.entryMode === 'keyword' ? raffle.config.keyword : null,
    subscribersOnly: accepting && raffle.config.subscribersOnly === true,
    seconds: secondsLeft(raffle, now),
    count: audience.eligibleTotal, revision: audience.rosterEditRevision,
    eligibilityRevision: raffle.eligibilityRevision || 0,
    size: preferences.raffleNameSize,
  };
}

// Only the explicit roulette stage can go on air. Editing, replacing or closing
// its tab invalidates the selection, including same-tab imports from a poll.
function wheels(workspace, engine) {
  const items = [];
  for (const win of workspace.layout.value.windows) for (const tab of win.tabs) {
    if (tab.kind !== 'roulette' || tab.mode !== 'loaded') continue;
    const draft = workspace.draft(tab.id);
    if (draft['roulette.view'] !== 'stage') continue;
    const origin = draft['roulette.origin'];
    if (origin?.kind === 'poll' || origin?.kind === 'donation') {
      const current = origin.kind === 'poll' ? engine.poll : engine.audience.donationPoll;
      const original = current?.id === origin.id ? current : engine.pollResults.find(poll => poll.id === origin.id);
      if (original?.resultsHidden) continue;
    }
    items.push({ id: tab.id, epoch: workspace.epochs[tab.id] || 0, title: draft['roulette.title'] || '룰렛' });
  }
  return items;
}

function publicWheel(source, { workspace, engine }) {
  const wheel = wheels(workspace, engine).find(row => row.id === source.id && row.epoch === source.epoch);
  if (!wheel) return null;
  const draft = workspace.draft(source.id);
  const current = draft['roulette.items'];
  const run = workspace.rouletteRuns?.snapshot(source.id);
  const items = rouletteItems(run?.result.items || current).map((item, i) => ({
    name: item.name, weight: item.weight, colorSlot: rouletteColorSlot(current?.[i] ?? item, i),
  }));
  const running = run?.phase === 'running';
  return {
    kind: 'roulette', title: wheel.title, items,
    winner: run?.phase === 'finished' && draft['roulette.dismissedRun'] !== run.id ? run.result.index : null,
    running, rotation: run && run.phase !== 'ready' ? run.rotationTo : run?.rotationFrom ?? 0,
    from: run?.rotationFrom ?? 0, duration: running ? run.durationMs : 0,
    elapsed: running ? run.elapsedMs : 0,
  };
}

function outputFrame(source, context) {
  if (!source) return { kind: 'standby' };
  if (source.kind === 'break') {
    return { kind: 'break', seconds: Math.max(0, Math.ceil((source.until - context.now) / 1000)) };
  }
  if (source.kind === 'roulette') return publicWheel(source, context);
  const { engine } = context;
  const round = source.kind === 'raffle' ? engine.audience.raffle
    : source.kind === 'poll' ? engine.poll : source.kind === 'donation' ? engine.audience.donationPoll : null;
  if (!round || round.id !== source.id) return null;
  return source.kind === 'raffle' ? publicRaffle(round, context) : publicPoll(source.kind, round, context);
}

// A round appends rows in entry order. Retain a cursor as the public page
// advances so a new chat doesn't repeatedly filter the entire audience.
// The engine advances eligibilityRevision when an existing row changes sides.
const publicRosters = new WeakMap();
function outputNames(source, { engine }, offset) {
  const audience = engine.audience;
  if (source?.kind !== 'raffle' || !audience.raffle || audience.raffle.id !== source.id ||
      (audience.raffle.latestDraw && !audience.raffle.active && audience.winnerChat?.drawId === audience.raffle.latestDraw.id) ||
      !Number.isSafeInteger(offset) || offset < 0 || offset >= audience.eligibleTotal) return [];
  const rows = audience.rosterRows;
  const end = Math.min(audience.eligibleTotal, offset + 120);
  if (rows.length === audience.eligibleTotal) return rows.slice(offset, end).map(person);
  const revision = audience.raffle.eligibilityRevision || 0;
  let page = publicRosters.get(rows);
  if (page?.revision !== revision) {
    page = { revision, cursor: 0, eligible: [] };
    publicRosters.set(rows, page);
  }
  while (page.eligible.length < end && page.cursor < rows.length) {
    const row = rows[page.cursor++];
    if (audience.isEligible(row)) page.eligible.push(row);
  }
  return page.eligible.slice(offset, end).map(person);
}

module.exports = { outputFrame, outputNames, wheels };
