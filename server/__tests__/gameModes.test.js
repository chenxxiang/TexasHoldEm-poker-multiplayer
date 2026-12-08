const { beginModeHand, settleMode, proposeMode, voteMode, syncModeVote } = require('../game/gameModes');

function player(nickname, chips, holeCards = ['Ah', 'Ks']) {
  return { nickname, socketId: nickname, chips, status: 'active', holeCards: holeCards.map(code => ({ code })) };
}

test('each dealt non-27 winner pays each qualifying winner, with whole rebuys', () => {
  const a = player('A', 40, ['2c', '7s']);
  const b = player('B', 40, ['7h', '2d']);
  const c = { ...player('C', 10), disconnected: true, folded: true };
  const d = player('D', 40, []);
  const room = { settings: { initialChips: 100, gameMode: { kind: 'sevenTwo', reward: 125 } }, players: [a,b,c,d] };
  const result = settleMode(room, [{ winners: ['A'] }, { winners: ['B'] }]);
  expect(result.winners).toEqual(['A', 'B']);
  expect([a.chips,b.chips,c.chips,d.chips]).toEqual([165,165,60,40]);
  expect(c.rebuyCount).toBe(3);
  expect(a.voluntaryReveal && b.voluntaryReveal).toBe(true);
});

test('squid skips shared pots and locks participation until the next cycle', () => {
  const a = player('A', 100);
  const b = player('B', 100);
  const c = player('C', 100);
  const room = { settings: { initialChips: 100, gameMode: { kind: 'squid', count: 3, value: 10 } }, players: [a,b,c] };
  beginModeHand(room);
  const d = player('D', 100);
  room.players.push(d);
  c.disconnected = true;
  expect(settleMode(room, [{ winners: ['A','B'] }])).toBeNull();
  expect(settleMode(room, [{ winners: ['A'] }, { winners: ['B'] }])).toBeNull();
  expect(settleMode(room, [{ winners: ['D'] }])).toBeNull();
  settleMode(room, [{ winners: ['A'] }]);
  settleMode(room, [{ winners: ['A'] }]);
  const result = settleMode(room, [{ winners: ['B'] }]);
  expect(result.complete).toBe(true);
  expect([a.chips,b.chips,c.chips,d.chips]).toEqual([120,110,70,100]);
  beginModeHand(room);
  expect(room.squidRound.entries.map(entry => entry.nickname)).toEqual(['A','B','D']);
});

test('vote excludes spectators and disconnected players and applies next hand', () => {
  const a = player('A', 100);
  const b = player('B', 100);
  const c = { ...player('C', 100), disconnected: true };
  const d = { ...player('D', 100), status: 'spectating' };
  const room = { settings: {}, phase: 'flop', players: [a,b,c,d] };
  proposeMode(room, 'A', {kind:'squid',count:5,value:10});
  const voteId = room.modeVote.id;
  voteMode(room, 'C', voteId, true);
  expect(room.modeVote.yes).toEqual(['A']);
  voteMode(room, 'B', voteId, true);
  expect(room.settings.gameMode).toBeUndefined();
  expect(room.pendingGameMode.kind).toBe('squid');
  beginModeHand(room);
  expect(room.settings.gameMode.kind).toBe('squid');
  expect(room.players.map(p => p.chips)).toEqual([100,100,100,100]);
});

test('a no vote or changed roster cancels the proposal', () => {
  const room = { settings: {}, phase: 'flop', players: [player('A', 100), player('B', 100)] };
  const next = {kind:'sevenTwo',reward:10};
  proposeMode(room, 'A', next);
  voteMode(room, 'B', room.modeVote.id, false);
  expect(room.modeVote).toBeNull();
  expect(room.pendingGameMode).toBeUndefined();
  proposeMode(room, 'A', next);
  room.players[1].disconnected = true;
  syncModeVote(room);
  expect(room.modeVote).toBeNull();
});

test('all squid holders are exempt and a completed round waits for the next hand', () => {
  const a = player('A', 100);
  const b = player('B', 100);
  const room = { settings: { initialChips: 100, gameMode: { kind: 'squid', count: 2, value: 30 } }, players: [a,b] };
  beginModeHand(room);
  settleMode(room, [{ winners: ['A'] }]);
  expect(settleMode(room, [{ winners: ['B'] }])).toMatchObject({ complete: true, transfers: [] });
  expect([a.chips, b.chips]).toEqual([100, 100]);
  expect(settleMode(room, [{ winners: ['A'] }])).toBeNull();
  beginModeHand(room);
  expect(room.squidRound.distributed).toBe(0);
});

test('leaving squid mode discards its partial round at the next hand', () => {
  const a = player('A', 100);
  const b = player('B', 100);
  const room = { settings: { initialChips: 100, gameMode: { kind: 'squid', count: 2, value: 30 } }, phase: 'turn', players: [a,b] };
  beginModeHand(room);
  settleMode(room, [{ winners: ['A'] }]);
  proposeMode(room, 'A', { kind: 'classic' });
  voteMode(room, 'B', room.modeVote.id, true);
  expect(room.squidRound.distributed).toBe(1);
  beginModeHand(room);
  expect(room.squidRound).toBeNull();
  expect([a.chips, b.chips]).toEqual([100, 100]);
});
