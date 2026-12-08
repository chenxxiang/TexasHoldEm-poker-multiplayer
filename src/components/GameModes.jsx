import { useEffect, useState } from 'react';
import { socket } from '../context/SocketContext';
import Card from './Card';

const LABELS = { classic: '经典模式', sevenTwo: '27 偷鸡奖励', squid: '鱿鱼游戏' };
const DEFAULTS = { kind: 'classic', reward: 10, count: 5, value: 10 };

export function modeLabel(mode) {
  return LABELS[mode?.kind] || LABELS.classic;
}

export function describeMode(mode) {
  if (mode?.kind === 'sevenTwo') return modeLabel(mode) + ' · 每人 ' + mode.reward + ' 筹码';
  if (mode?.kind === 'squid') return modeLabel(mode) + ' · ' + mode.count + ' 只 · 每只 ' + mode.value + ' 筹码';
  return modeLabel(mode);
}

export function modeSettingsValid(mode) {
  const valid = (n, max) => Number.isSafeInteger(n) && n >= 1 && n <= max;
  if (mode.kind === 'squid') return valid(mode.count, 20) && valid(mode.value, 1000000);
  return mode.kind === 'classic' || (mode.kind === 'sevenTwo' && valid(mode.reward, 1000000));
}

export function GameModeFields({ value, onChange, disabled }) {
  const fields = { ...DEFAULTS, ...value };
  const numberField = (key, label, max) => (
    <label className="poker-mode-field">
      <span>{label}</span>
      <input type="number" min="1" max={max} step="1" value={fields[key]}
        onChange={event => onChange({ ...fields, [key]: event.target.valueAsNumber || '' })} />
    </label>
  );
  return (
    <fieldset className="poker-mode-fields" disabled={disabled}>
      <label className="poker-mode-field">
        <span>游戏模式</span>
        <select value={fields.kind} onChange={event => onChange({ ...fields, kind: event.target.value })}>
          {Object.entries(LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {fields.kind === 'sevenTwo' && numberField('reward', '每人应付奖励筹码', 1000000)}
      {fields.kind === 'squid' && numberField('count', '每轮鱿鱼数', 20)}
      {fields.kind === 'squid' && numberField('value', '每只鱿鱼筹码', 1000000)}
    </fieldset>
  );
}

export function RoomModeSettings({ room, mySocketId }) {
  const [draft, setDraft] = useState(() => room.settings.gameMode || DEFAULTS);
  const [error, setError] = useState('');
  const me = room.players.find(p => p.socketId === mySocketId);
  const allowed = me && !me.disconnected && me.status !== 'spectating' && me.readyStatus !== 'spectating';
  const locked = !allowed || !!room.modeVote || !!room.pendingGameMode;

  useEffect(() => {
    const onError = ({ message }) => setError(message);
    socket.on('gameModeError', onError);
    return () => socket.off('gameModeError', onError);
  }, []);

  return (
    <section className="poker-mode-settings">
      <strong>当前：{describeMode(room.settings.gameMode)}</strong>
      {room.pendingGameMode && <div>下一手：{describeMode(room.pendingGameMode)}</div>}
      <GameModeFields value={draft} onChange={setDraft} disabled={locked} />
      <button type="button" disabled={locked || !modeSettingsValid(draft)} onClick={() => {
        setError('');
        socket.emit('proposeGameMode', { roomId: room.roomId, mode: draft });
      }}>发起模式投票</button>
      {error && <div role="alert">{error}</div>}
    </section>
  );
}

export function ModeVoteNotice({ room, mySocketId }) {
  const vote = room.modeVote;
  const [answeredId, setAnsweredId] = useState(null);
  const [visibleNotice, setVisibleNotice] = useState(null);
  useEffect(() => {
    setVisibleNotice(room.modeNotice);
    const timeout = setTimeout(() => setVisibleNotice(null), 4500);
    return () => clearTimeout(timeout);
  }, [room.modeNotice, vote?.id]);
  if (!vote && !visibleNotice) return null;
  const mayVote = vote?.voters.includes(mySocketId) && !vote.yes.includes(mySocketId) && answeredId !== vote.id;
  function voteFor(accepted) {
    setAnsweredId(vote.id);
    socket.emit('voteGameMode', { roomId: room.roomId, id: vote.id, accepted });
  }
  return (
    <aside className="poker-mode-vote" aria-label="模式投票">
      {vote ? (
        <>
          <strong>{describeMode(vote.mode)}</strong>
          <span>模式切换投票 · {vote.yes.length}/{vote.voters.length} 同意</span>
          {mayVote && <div className="poker-mode-vote-actions">
            <button type="button" onClick={() => voteFor(false)}>不同意</button>
            <button type="button" onClick={() => voteFor(true)}>同意切换</button>
          </div>}
        </>
      ) : <span role="status">{visibleNotice}</span>}
    </aside>
  );
}

export function SquidIcons({ count = 0, align }) {
  if (!count) return null;
  return <span className={'poker-squid-icons ' + (align === 'left' ? 'is-left' : '')} aria-label={count + ' 只鱿鱼'}>
    {Array.from({ length: count }, (_, i) => <span key={i} aria-hidden="true">🤖</span>)}
  </span>;
}

function playModeTransfers(root, result) {
  const layer = root?.querySelector('.poker-mode-effects');
  if (!layer || !result?.transfers.length) return;
  const animations = [];
  const nodes = [];
  const avatars = new Map([...root.querySelectorAll('[data-player-nickname]')].map(node => [
    node.dataset.playerNickname, node,
  ]));
  const bounds = layer.getBoundingClientRect();
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const centers = new Map([...avatars].map(([name, node]) => {
    const box = node.getBoundingClientRect();
    return [name, { x: box.left + box.width / 2 - bounds.left, y: box.top + box.height / 2 - bounds.top }];
  }));
  const totals = new Map();
  function animate(point, label, css, frames, options) {
    const node = document.createElement('span');
    nodes.push(node);
    node.className = css;
    node.textContent = label;
    node.style.left = point.x + 'px';
    node.style.top = point.y + 'px';
    layer.append(node);
    const animation = node.animate(frames, options);
    animations.push(animation);
    animation.finished.then(() => node.remove(), () => node.remove());
  }
  for (const [i, { from, to, amount }] of result.transfers.entries()) {
    totals.set(from, (totals.get(from) || 0) - amount);
    totals.set(to, (totals.get(to) || 0) + amount);
    const start = centers.get(from);
    const end = centers.get(to);
    if (result.kind !== 'sevenTwo' || reduced || !start || !end) continue;
    animate(start, '🪙', 'poker-mode-coin', [
      { opacity: 0, transform: 'translate(-50%, -50%) scale(.65)' },
      { opacity: 1, offset: .25 },
      { opacity: 1, transform: 'translate(-50%, -50%) translate(' + (end.x - start.x) + 'px, ' + (end.y - start.y) + 'px) scale(.9)' },
    ], { duration: 540, delay: (i % 8) * 40, easing: 'ease-out' });
  }
  const delay = result.kind === 'sevenTwo' && !reduced ? 780 : 0;
  for (const [name, amount] of totals) {
    const point = centers.get(name);
    if (!point || !amount) continue;
    animate({ ...point, y: point.y - 34 }, (amount > 0 ? '+' : '') + amount,
      'poker-mode-chip-delta ' + (amount > 0 ? 'is-credit' : 'is-debit'), reduced ? [
        { opacity: 1 }, { opacity: 0 },
      ] : [
        { opacity: 0, translate: '0 6px' }, { opacity: 1, translate: '0 -9px', offset: .25 },
        { opacity: 1, translate: '0 -13px', offset: .7 }, { opacity: 0, translate: '0 -20px' },
      ], { duration: 1350, delay });
    const chips = avatars.get(name)?.closest('[data-table-player]')?.querySelector('.game-room-player-chips');
    if (amount > 0 && chips && !reduced) {
      animations.push(chips.animate([
        { transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' },
      ], { duration: 420, delay }));
    }
  }
  return () => {
    animations.forEach(animation => animation.cancel());
    nodes.forEach(node => node.remove());
  };
}

export function ModeSettlement({ root, settlementData }) {
  const result = settlementData?.modeResult;
  const [visibleResult, setVisibleResult] = useState(null);
  useEffect(() => {
    if (!result) {
      setVisibleResult(null);
      return;
    }
    setVisibleResult(result);
    const cleanup = playModeTransfers(root.current, result);
    const timeout = setTimeout(() => setVisibleResult(null), 3800);
    return () => { clearTimeout(timeout); cleanup?.(); };
  }, [result, root]);
  const names = visibleResult?.winners || [];
  const winners = (settlementData?.results || []).filter(r => names.includes(r.nickname));
  return (
    <>
      <div className="poker-mode-effects" aria-hidden="true" />
      {visibleResult && <aside className="poker-mode-result" role="status">
        <strong>{visibleResult.kind === 'sevenTwo' ? '27 偷鸡成功！' : '鱿鱼结算'}</strong>
        {winners.map(winner => <div key={winner.nickname} className="poker-mode-winner">
          <span>{winner.nickname}</span>
          {winner.holeCards?.map(card => <Card key={card.code} card={card} size="sm" />)}
        </div>)}
        {visibleResult.kind === 'squid' && <span>{visibleResult.transfers.length ? '本轮筹码已结算' : '人人都有鱿鱼，无需支付'}</span>}
      </aside>}
    </>
  );
}
