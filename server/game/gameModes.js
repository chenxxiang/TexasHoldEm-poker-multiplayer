const { randomUUID } = require('node:crypto');

const CLASSIC = Object.freeze({ kind: 'classic' });
const VOTE_MS = 30000;
const inRange = (value, max) => Number.isSafeInteger(value) && value > 0 && value <= max;
const eligible = player => !player.disconnected && player.status !== 'spectating'
  && player.readyStatus !== 'spectating';

function parseMode(mode) {
  if (mode == null || mode.kind === 'classic') return CLASSIC;
  if (mode.kind === 'sevenTwo' && inRange(mode.reward, 1000000)) {
    return { kind: 'sevenTwo', reward: mode.reward };
  }
  if (mode.kind === 'squid' && inRange(mode.count, 20) && inRange(mode.value, 1000000)) {
    return { kind: 'squid', count: mode.count, value: mode.value };
  }
  return null;
}

function applyMode(room, mode) {
  room.settings.gameMode = mode;
  room.pendingGameMode = null;
  room.squidRound = null;
}

function beginModeHand(room) {
  if (room.pendingGameMode) applyMode(room, room.pendingGameMode);
  room.modeResult = null;
  if (room.settings.gameMode?.kind === 'squid' && (!room.squidRound || room.squidRound.complete)) {
    room.squidRound = {
      entries: room.players.filter(eligible).map(({ nickname }) => ({ nickname, count: 0 })),
      distributed: 0,
      complete: false,
    };
  }
}

function voters(room) {
  return room.players.filter(eligible).map(player => player.socketId).sort();
}

function cancelModeVote(room, message) {
  if (!room.modeVote) return;
  room.modeVote = null;
  room.modeNotice = message;
}

function syncModeVote(room, now = Date.now()) {
  const vote = room.modeVote;
  if (!vote) return;
  const current = voters(room);
  if (vote.expiresAt <= now) cancelModeVote(room, '投票已超时，请重新发起。');
  else if (current.length !== vote.voters.length || current.some((id, i) => id !== vote.voters[i])) {
    cancelModeVote(room, '投票名单有变化，请重新发起。');
  }
}

function approve(room, mode) {
  room.modeVote = null;
  if (room.phase === 'waiting') {
    applyMode(room, mode);
    room.modeNotice = '全员同意，模式已切换。';
  } else {
    room.pendingGameMode = mode;
    room.modeNotice = '全员同意，新设置从下一手生效。';
  }
}

function proposeMode(room, socketId, input) {
  syncModeVote(room);
  const mode = input && parseMode(input);
  const list = voters(room);
  if (!mode) return '请输入有效的模式参数。';
  if (!list.includes(socketId)) return '观战或掉线时不能发起投票。';
  if (room.modeVote || room.pendingGameMode) return '已有投票或待生效的模式。';
  if (JSON.stringify(mode) === JSON.stringify(room.settings.gameMode || CLASSIC)) return '目前已经是该模式和设置。';
  if (list.length === 1) {
    approve(room, mode);
    return;
  }
  room.modeNotice = null;
  room.modeVote = { id: randomUUID(), mode, voters: list, yes: [socketId], expiresAt: Date.now() + VOTE_MS };
}

function voteMode(room, socketId, id, accepted) {
  syncModeVote(room);
  const vote = room.modeVote;
  if (!vote || vote.id !== id || !vote.voters.includes(socketId) || vote.yes.includes(socketId)
    || typeof accepted !== 'boolean') return;
  if (!accepted) {
    cancelModeVote(room, '有人不同意，模式保留。');
    return;
  }
  vote.yes.push(socketId);
  if (vote.yes.length === vote.voters.length) approve(room, vote.mode);
}

function isSevenTwo(cards) {
  if (cards?.length !== 2) return false;
  const [a, b] = cards.map(card => card.code);
  return typeof a === 'string' && typeof b === 'string'
    && (a[0] + b[0] === '27' || a[0] + b[0] === '72') && a[1] !== b[1];
}

function transfers(room, payers, rewards) {
  const total = rewards.reduce((sum, row) => sum + row.amount, 0);
  if (!total || !payers.length) return [];
  const initial = room.settings.initialChips;
  for (const payer of payers) {
    if (payer.chips < total) {
      const units = Math.ceil((total - payer.chips) / initial);
      payer.chips += units * initial;
      payer.rebuyCount = (payer.rebuyCount || 0) + units;
    }
    payer.chips -= total;
  }
  return rewards.flatMap(({ player, amount }) => {
    player.chips += amount * payers.length;
    return payers.map(payer => ({ from: payer.nickname, to: player.nickname, amount }));
  });
}

function settleMode(room, pots) {
  const mode = room.settings.gameMode;
  if (!mode || mode.kind === 'classic') return null;
  const winners = new Set(pots.filter(pot => pot.amount == null || pot.amount > 0).flatMap(pot => pot.winners));
  if (mode.kind === 'sevenTwo') {
    const qualified = room.players.filter(p => winners.has(p.nickname) && isSevenTwo(p.holeCards));
    if (!qualified.length) return null;
    qualified.forEach(player => { player.voluntaryReveal = true; });
    const payers = room.players.filter(p => p.holeCards?.length === 2 && !qualified.includes(p));
    return { kind: 'sevenTwo', winners: qualified.map(p => p.nickname),
      transfers: transfers(room, payers, qualified.map(player => ({ player, amount: mode.reward }))) };
  }
  const round = room.squidRound;
  if (!round || round.complete || winners.size !== 1) return null;
  const [winner] = winners;
  const entry = round.entries.find(row => row.nickname === winner);
  if (!entry) return null;
  entry.count += 1;
  round.distributed += 1;
  round.complete = round.distributed === mode.count;
  if (!round.complete) return null;
  const entries = new Map(round.entries.map(row => [row.nickname, row.count]));
  const payers = room.players.filter(p => entries.get(p.nickname) === 0);
  const rewards = room.players.filter(p => entries.get(p.nickname) > 0)
    .map(player => ({ player, amount: entries.get(player.nickname) * mode.value }));
  return { kind: 'squid', complete: true, transfers: transfers(room, payers, rewards) };
}

module.exports = { parseMode, beginModeHand, settleMode, proposeMode, voteMode, syncModeVote, cancelModeVote };
