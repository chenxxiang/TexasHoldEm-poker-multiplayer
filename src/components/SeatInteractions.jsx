import { useEffect, useState } from 'react';
import { socket } from '../context/SocketContext';

const THROWS = {
  tomato: ['🍅', '番茄'], bomb: ['💣', '炸弹'], poop: ['💩', '便便'],
  egg: ['🥚', '鸡蛋'], rose: ['🌹', '玫瑰'], rocket: ['🚀', '火箭'],
};
const MAX_EFFECTS = 6;

function playThrow(root, ids, item) {
  const emoji = THROWS[item]?.[0];
  if (!root || !emoji || root.querySelectorAll('.poker-projectile').length >= MAX_EFFECTS) return;
  const avatars = [...root.querySelectorAll('[data-player-avatar]')];
  const positions = ids.map(id => avatars.find(node => node.dataset.playerAvatar === id)?.getBoundingClientRect());
  if (positions.some(position => !position)) return;
  const [from, to] = positions;
  const origin = root.getBoundingClientRect();
  const dx = to.left + to.width / 2 - from.left - from.width / 2;
  const dy = to.top + to.height / 2 - from.top - from.height / 2;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const effect = document.createElement('span');
  effect.className = 'poker-projectile';
  effect.setAttribute('aria-hidden', 'true');
  effect.textContent = emoji;
  effect.style.left = (reduced ? to.left + to.width / 2 : from.left + from.width / 2) - origin.left + 'px';
  effect.style.top = (reduced ? to.top + to.height / 2 : from.top + from.height / 2) - origin.top + 'px';
  root.append(effect);
  const animation = effect.animate(reduced ? [
    { opacity: 1 }, { opacity: 0 },
  ] : [
    { transform: 'translate(-50%, -50%) scale(.65)' },
    { transform: 'translate(calc(-50% + ' + dx * .5 + 'px), calc(-50% + ' + (dy * .5 - 36) + 'px)) rotate(160deg)', offset: .5 },
    { transform: 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px)) scale(1.35)', offset: .82 },
    { transform: 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px)) scale(.8)', opacity: 0 },
  ], { duration: reduced ? 230 : 650, easing: 'ease-out' });
  animation.finished.then(() => effect.remove(), () => effect.remove());
}

export default function SeatInteractions({ room, mySocketId, target, onClose, root, displayName }) {
  const [offer, setOffer] = useState(null);
  const [notice, setNotice] = useState('');
  const [price, setPrice] = useState('');
  const [showPrice, setShowPrice] = useState(false);
  const roomId = room.roomId;
  const canSwap = room.phase === 'waiting' || room.phase === 'settlement';
  const me = room.players.find(player => player.socketId === mySocketId);
  const amount = Number(price);
  const validPrice = Number.isSafeInteger(amount) && amount > 0 && amount < (me?.chips ?? 0);

  useEffect(() => {
    function onOffer(nextOffer) {
      if (nextOffer.roomId === roomId) setOffer(nextOffer);
    }
    function onThrow({ roomId: eventRoomId, senderId, targetId, item }) {
      if (eventRoomId === roomId) playThrow(root.current, [senderId, targetId], item);
    }
    function onNotice({ message }) { setNotice(message); }
    socket.on('seatSwapOffered', onOffer);
    socket.on('emojiThrown', onThrow);
    socket.on('seatInteractionNotice', onNotice);
    return () => {
      socket.off('seatSwapOffered', onOffer);
      socket.off('emojiThrown', onThrow);
      socket.off('seatInteractionNotice', onNotice);
    };
  }, [roomId, root]);

  useEffect(() => {
    if (!offer) return;
    const timer = setTimeout(() => setOffer(null), Math.max(0, offer.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [offer]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  function close() {
    setShowPrice(false);
    setPrice('');
    onClose();
  }

  function answer(accepted) {
    socket.emit('answerSeatSwap', { roomId, id: offer.id, accepted });
    setOffer(null);
  }

  const requester = offer && room.players.find(player => player.socketId === offer.senderId);
  return (
    <>
      {target && !offer && (
        <div className="poker-seat-overlay" onClick={close}>
          <section className="poker-seat-panel" role="dialog" aria-label="玩家互动" onClick={event => event.stopPropagation()}>
            <header><strong>{displayName(target)}</strong><button type="button" onClick={close} aria-label="关闭">×</button></header>
            <div className="poker-throw-grid">
              {Object.entries(THROWS).map(([item, [emoji, label]]) => (
                <button key={item} type="button" onClick={() => {
                  socket.emit('throwTableEmoji', { roomId, targetId: target.socketId, item });
                  close();
                }}><span aria-hidden="true">{emoji}</span>{label}</button>
              ))}
            </div>
            {showPrice && canSwap ? (
              <form onSubmit={event => {
                event.preventDefault();
                if (!validPrice) return;
                socket.emit('offerSeatSwap', { roomId, targetId: target.socketId, amount });
                close();
              }}>
                <label>换位筹码（可用 {me?.chips ?? 0}，至少保留 1）<input type="number" min="1" step="1" max={(me?.chips ?? 0) - 1} value={price} onChange={event => setPrice(event.target.value)} /></label>
                <button type="submit" disabled={!validPrice}>发起换位</button>
              </form>
            ) : <button type="button" disabled={!canSwap || target.disconnected || (me?.chips ?? 0) <= 1} onClick={() => setShowPrice(true)}>{canSwap ? '筹码换位' : '本手结束后可换位'}</button>}
          </section>
        </div>
      )}
      {offer && requester && (
        <div className="poker-seat-overlay">
          <section className="poker-seat-panel" role="dialog" aria-label="换位请求">
            <strong>{displayName(requester)} 想和你换位</strong>
            <div>同意后，你将收到 {offer.amount} 筹码。</div>
            <div className="poker-swap-actions">
              <button type="button" onClick={() => answer(false)}>拒绝</button>
              <button type="button" disabled={!canSwap} onClick={() => answer(true)}>同意换位</button>
            </div>
          </section>
        </div>
      )}
      {notice && <div role="status" className="poker-seat-notice">{notice}</div>}
    </>
  );
}
