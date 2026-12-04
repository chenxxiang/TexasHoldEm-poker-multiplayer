const registerSeatInteractions = require('../sockets/seatInteractions');

function setup(phase = 'waiting') {
  const players = ['first', 'second', 'third'].map((socketId, seatIndex) => ({
    socketId, seatIndex, chips: 10,
  }));
  const room = { roomId: 'table', phase, _handId: 1, players };
  const emit = jest.fn();
  const io = { to: jest.fn(() => ({ emit })) };
  const roomManager = { getRoom: id => id === room.roomId ? room : undefined, saveToDisk: jest.fn() };
  const broadcast = jest.fn();
  const actions = Object.fromEntries(players.map(({ socketId }) => {
    const handlers = {};
    const socket = { id: socketId, emit: jest.fn() };
    registerSeatInteractions({ io, socket, roomManager, broadcast,
      onPayload: (event, fn) => { handlers[event] = fn; } });
    return [socketId, handlers];
  }));
  const request = (amount) => {
    actions.first.offerSeatSwap({ roomId: 'table', targetId: 'second', amount });
    return emit.mock.calls.find(([event]) => event === 'seatSwapOffered')?.[1].id;
  };
  const answer = (user, id, accepted = true) => actions[user].answerSeatSwap({ roomId: 'table', id, accepted });
  return { room, request, answer, actions, io, emit, roomManager, broadcast };
}

test('exchanges seats and chips once after the target agrees', () => {
  const { room, request, answer, roomManager, broadcast } = setup('settlement');
  const id = request(9);
  expect(id).toBeTruthy();
  answer('third', id);
  expect(room.players.map(p => p.chips)).toEqual([10, 10, 10]);
  answer('second', id);
  answer('second', id);
  expect(room.players.map(p => [p.socketId, p.seatIndex, p.chips])).toEqual([
    ['second', 0, 19], ['first', 1, 1], ['third', 2, 10],
  ]);
  expect(roomManager.saveToDisk).toHaveBeenCalledTimes(1);
  expect(broadcast).toHaveBeenCalledTimes(1);
});

test.each([0, -1, 1.5, 10, 11, '3'])('rejects invalid payment %p', amount => {
  expect(setup().request(amount)).toBeUndefined();
});

test('declines offers and rechecks phase and balance before accepting', () => {
  const declined = setup();
  declined.answer('second', declined.request(3), false);
  expect(declined.room.players[0].chips).toBe(10);

  const blocked = setup();
  const id = blocked.request(3);
  blocked.room.players[0].chips = 3;
  blocked.answer('second', id);
  expect(blocked.room.players.map(p => p.chips)).toEqual([3, 10, 10]);

  const busy = setup();
  const busyId = busy.request(3);
  busy.room.phase = 'flop';
  busy.answer('second', busyId);
  expect(busy.room.players[0].socketId).toBe('first');
  expect(setup('flop').request(3)).toBeUndefined();
});

test('relays allowed throws only to the room and throttles repeated sends', () => {
  const { actions, io, emit } = setup('flop');
  const send = (targetId, item) => actions.first.throwTableEmoji({ roomId: 'table', targetId, item });
  send('first', 'tomato');
  send('outsider', 'tomato');
  send('second', 'unknown');
  send('second', 'tomato');
  send('second', 'rocket');
  expect(io.to).toHaveBeenCalledTimes(1);
  expect(io.to).toHaveBeenCalledWith('table');
  expect(emit).toHaveBeenCalledWith('emojiThrown', { roomId: 'table', senderId: 'first', targetId: 'second', item: 'tomato' });
});
