import { useEffect, useState } from 'react';
import { socket } from '../context/SocketContext';

const THROWS = {
  tomato: ['🍅', '番茄'], bomb: ['💣', '炸弹'], poop: ['💩', '便便'],
  egg: ['🥚', '鸡蛋'], rose: ['🌹', '玫瑰'], rocket: ['🚀', '火箭'],
};
const MAX_EFFECTS = 6;

const IMPACTS = {
  tomato: ['💥', '#ff594f'], bomb: ['💥', '#ffb444'], poop: ['💨', '#bd8454'],
  egg: ['✨', '#fff0a0'], rose: ['💖', '#ff75af'], rocket: ['🔥', '#ff773a'],
};

function playThrow(root, [senderId, targetId], item) {
  const emoji = THROWS[item]?.[0];
  if (!root || !emoji || root.querySelectorAll('.poker-projectile').length >= MAX_EFFECTS) return;
  const avatars = [...root.querySelectorAll('[data-player-avatar]')];
  const sender = avatars.find(node => node.dataset.playerAvatar === senderId);
  const target = avatars.find(node => node.dataset.playerAvatar === targetId);
  if (!sender || !target) return;

  const center = node => {
    const bounds = node.getBoundingClientRect();
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  };
  const from = center(sender);
  const to = center(target);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const effect = document.createElement('span');
  effect.className = 'poker-projectile';
  effect.setAttribute('aria-hidden', 'true');
  effect.textContent = emoji;
  function position(point) {
    const origin = root.getBoundingClientRect();
    effect.style.left = point.x - origin.left + 'px';
    effect.style.top = point.y - origin.top + 'px';
  }
  position(from);
  root.append(effect);

  function impact() {
    if (!target.isConnected || !effect.isConnected) {
      effect.remove();
      return;
    }
    position(center(target));
    const [burst, color] = IMPACTS[item];
    effect.classList.add('poker-projectile-impact');
    effect.style.setProperty('--impact-color', color);
    effect.textContent = burst;
    if (!reduced) {
      target.animate([
        { translate: '0 0' }, { translate: '-5px 0' }, { translate: '5px 0' },
        { translate: '-3px 0' }, { translate: '0 0' },
      ], { duration: 230 });
    }
    const animation = effect.animate(reduced ? [
      { opacity: 1 }, { opacity: 0 },
    ] : [
      { scale: '.65', opacity: 1 },
      { scale: '1.18', opacity: 1, offset: .35 },
      { scale: '1.55', opacity: 0 },
    ], { duration: reduced ? 240 : 360, easing: 'ease-out' });
    animation.finished.then(() => effect.remove(), () => effect.remove());
  }

  if (reduced) {
    impact();
    return;
  }

  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const arc = Math.min(72, 32 + Math.hypot(dx, dy) * .13);
  const animation = effect.animate([
    { transform: 'translate(0, 0) scale(.8)' },
    { transform: 'translate(' + dx * .5 + 'px, ' + (dy * .5 - arc) + 'px) rotate(24deg) scale(1.08)', offset: .5 },
    { transform: 'translate(' + dx + 'px, ' + dy + 'px) rotate(-8deg) scale(1.22)' },
  ], { duration: 520, easing: 'ease-in-out' });
  animation.finished.then(impact, () => effect.remove());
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
