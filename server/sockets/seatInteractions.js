const { randomUUID } = require('node:crypto');

const THROW_ITEMS = new Set(['tomato', 'bomb', 'poop', 'egg', 'rose', 'rocket']);
const roomOffers = new WeakMap();
const OFFER_MS = 20000;

function canSwap(room) {
  return (room.phase === 'waiting' || room.phase === 'settlement') && !room._startingNextHand;
}

function validPrice(sender, recipient, amount) {
  return Number.isSafeInteger(amount) && amount > 0 && amount < sender.chips
    && Number.isSafeInteger(recipient.chips + amount);
}

function registerSeatInteractions({ io, socket, onPayload, roomManager, broadcast }) {
  let lastThrow = -Infinity;
  let lastOffer = -Infinity;
  const notify = message => socket.emit('seatInteractionNotice', { message });
  const findPlayer = (room, id) => room?.players.find(player =>
    player.socketId === id && !player.disconnected);

  onPayload('throwTableEmoji', ({ roomId, targetId, item }) => {
    const room = roomManager.getRoom(roomId);
    if (targetId === socket.id || !THROW_ITEMS.has(item)
      || !findPlayer(room, socket.id) || !findPlayer(room, targetId)) return;
    const now = Date.now();
    if (now - lastThrow < 1200) return;
    lastThrow = now;
    io.to(roomId).emit('emojiThrown', { roomId, senderId: socket.id, targetId, item });
  });

  onPayload('offerSeatSwap', ({ roomId, targetId, amount }) => {
    const room = roomManager.getRoom(roomId);
    const sender = findPlayer(room, socket.id);
    const recipient = findPlayer(room, targetId);
    if (!sender || !recipient || sender === recipient) return;
    if (!canSwap(room)) return notify('请在等候室或一手结束后换位。');
    if (!validPrice(sender, recipient, amount)) return notify('请输入正整数，且付款后至少保留 1 筹码。');
    const now = Date.now();
    if (now - lastOffer < 1800) return notify('请稍后再发起换位。');
    lastOffer = now;
    let offers = roomOffers.get(room);
    if (!offers) {
      offers = new Map();
      roomOffers.set(room, offers);
    }
    for (const [id, offer] of offers) {
      if (offer.expiresAt <= now || offer.handId !== room._handId) offers.delete(id);
      else if ([offer.senderId, offer.targetId].includes(sender.socketId)
        || [offer.senderId, offer.targetId].includes(recipient.socketId)) {
        return notify('已有待处理的换位请求。');
      }
    }
    const id = randomUUID();
    const offer = { id, roomId, senderId: socket.id, targetId, amount,
      expiresAt: now + OFFER_MS, handId: room._handId };
    offers.set(id, offer);
    io.to(targetId).emit('seatSwapOffered', { id, roomId, senderId: socket.id, amount, expiresAt: offer.expiresAt });
    notify('已发出换位请求。');
  });

  onPayload('answerSeatSwap', ({ roomId, id, accepted }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || typeof accepted !== 'boolean') return;
    const offers = roomOffers.get(room);
    const offer = offers?.get(id);
    if (!offer || offer.targetId !== socket.id) return;
    offers.delete(id);
    const sender = findPlayer(room, offer.senderId);
    const recipient = findPlayer(room, socket.id);
    if (!sender || !recipient || offer.expiresAt <= Date.now() || offer.handId !== room._handId || !canSwap(room)) {
      notify('换位请求已失效。');
      if (sender) io.to(sender.socketId).emit('seatInteractionNotice', { message: '换位请求已失效。' });
      return;
    }
    if (!accepted) {
      io.to(sender.socketId).emit('seatInteractionNotice', { message: '对方拒绝了换位。' });
      return;
    }
    if (!validPrice(sender, recipient, offer.amount)) {
      const message = '发起人的可用筹码不足，未换位。';
      notify(message);
      io.to(sender.socketId).emit('seatInteractionNotice', { message });
      return;
    }
    const from = room.players.indexOf(sender);
    const to = room.players.indexOf(recipient);
    sender.chips -= offer.amount;
    recipient.chips += offer.amount;
    [room.players[from], room.players[to]] = [recipient, sender];
    [sender.seatIndex, recipient.seatIndex] = [recipient.seatIndex, sender.seatIndex];
    roomManager.saveToDisk();
    broadcast(room);
    notify('已换位，收到 ' + offer.amount + ' 筹码。');
    io.to(sender.socketId).emit('seatInteractionNotice', { message: '已换位，支付 ' + offer.amount + ' 筹码。' });
  });
}

module.exports = registerSeatInteractions;
