const RoomManager = require('../game/roomManager');

test.each([['landscape', 6], ['legacy', 10], [undefined, 10]])(
  'rooms with UI %p enforce their seat capacity and permit reconnects', (tableUI, capacity) => {
    const manager = new RoomManager({ persistenceEnabled: false });
    const room = manager.createRoom('host', 'host', { tableUI });
    expect(room.settings.tableUI).toBe(tableUI || 'legacy');
    for (let i = 1; i < capacity; i++) {
      expect(manager.joinRoom(room.roomId, 'socket-' + i, 'player-' + i).success).toBe(true);
    }
    expect(manager.joinRoom(room.roomId, 'overflow', 'overflow').error).toBe('ROOM_FULL');
    expect(manager.joinRoom(room.roomId, 'host-reconnected', 'host').reconnected).toBe(true);
  },
);

test.each([6, 10])('explicit capacity %i takes priority over the old layout setting', maxPlayers => {
  const manager = new RoomManager({ persistenceEnabled: false });
  const room = manager.createRoom('host', 'host', { maxPlayers, tableUI: maxPlayers === 6 ? 'legacy' : 'landscape' });
  expect(room.settings.maxPlayers).toBe(maxPlayers);
  for (let i = 1; i < maxPlayers; i++) {
    expect(manager.joinRoom(room.roomId, 'socket-' + i, 'player-' + i).success).toBe(true);
  }
  expect(manager.joinRoom(room.roomId, 'overflow', 'overflow').error).toBe('ROOM_FULL');
});
