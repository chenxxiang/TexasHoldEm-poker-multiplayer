import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import { socket } from '../context/SocketContext';
import Card from '../components/Card';
import { playActionSound } from '../helpers/sounds';
import { Hand } from 'pokersolver';
import { TITLE_TYPE_STYLE, HERO_SEASONS, HEROES } from '../data/heroes';
import { useAppearance } from '../context/AppearanceContext';
import AppearancePanel from '../components/AppearancePanel';
import SeatInteractions from '../components/SeatInteractions';
import { LandscapeScenery, FullscreenControl, HoleCardDeal, landscapeSeats } from '../components/LandscapeTable';
import { DEAL_FLIGHT_MS, dealCardTo } from '../helpers/dealerAnimation';
import { modeLabel, RoomModeSettings, ModeVoteNotice, ModeSettlement, SquidIcons } from '../components/GameModes';

// ── Speech synthesis: pre-load voices for mobile (Huawei/Android) ──
let _cachedVoice = null;

function _loadVoice() {
  const voices = window.speechSynthesis?.getVoices() || [];
  _cachedVoice =
    voices.find(v => v.lang === 'zh-CN') ||
    voices.find(v => v.lang.startsWith('zh')) ||
    voices[0] ||
    null;
}

if (typeof window !== 'undefined' && window.speechSynthesis) {
  window.speechSynthesis.addEventListener('voiceschanged', _loadVoice);
  _loadVoice();
}

function speakText(text) {
  const synth = window.speechSynthesis;
  if (!synth) return;
  if (synth.paused) synth.resume();
  if (synth.speaking) synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN';
  u.rate = 1.05;
  if (_cachedVoice) u.voice = _cachedVoice;
  synth.speak(u);
}

const TAUNT_EMOJIS = ['🤣','😤','💀','🔥','🤡','👎','😎','🐔','😱','🙄','💩','🫵'];
const TAUNT_VOICES = [
  '哎哟，牌技还不如我奶奶',
  '就这？就这！',
  '你是来学习的吧',
  '让我先教你怎么打牌',
  '菜鸡互啄，我是王者',
  '下次别来了',
  '哈哈哈哈，笑死我了',
  '摊牌了，我确实是高手',
];

const HAND_NAME_MAP = {
  'Royal Flush':    '皇家同花顺',
  'Straight Flush': '同花顺',
  'Four of a Kind': '四条',
  'Full House':     '葫芦',
  'Flush':          '同花',
  'Straight':       '顺子',
  'Three of a Kind':'三条',
  'Two Pair':       '两对',
  'Pair':           '一对',
  'High Card':      '高牌',
};

function convertCardCode(code) {
  if (!code || code === 'hidden') return null;
  let rank = code.slice(0, code.length - 1);
  const suit = code.slice(-1).toLowerCase();
  if (rank === '10' || rank === '0') rank = 'T';
  return rank.toUpperCase() + suit;
}

const PHASE_LABELS = {
  waiting: '等待中', preflop: '翻牌前', flop: '翻牌', turn: '转牌', river: '河牌', showdown: '摊牌',
};
const AVATARS = ['🐯','🦁','🐻','🐼','🐨','🦊','🐺','🐸','🐮','🐷'];

function playerDisplayName(player) {
  return (player.heroId && HEROES.find(hero => hero.id === player.heroId)?.name) || player.nickname;
}

function getPlayerHero(player) {
  if (player.heroId) {
    const found = HEROES.find(h => h.id === player.heroId);
    if (found) return found;
  }
  return HEROES[player.seatIndex % HEROES.length];
}

// Fixed layouts keep player order moving clockwise from my bottom seat.
const SHOW_TIME_BANK_BUTTON = false;
const FIXED_SEAT_LAYOUTS = {
  1: [{ x: 50, y: 74 }],
  2: [{ x: 50, y: 74 }, { x: 50, y: 18 }],
  3: [{ x: 50, y: 74 }, { x: 20, y: 34 }, { x: 80, y: 34 }],
  4: [{ x: 50, y: 74 }, { x: 20, y: 34 }, { x: 50, y: 18 }, { x: 80, y: 34 }],
  5: [{ x: 50, y: 74 }, { x: 20, y: 62 }, { x: 20, y: 34 }, { x: 50, y: 18 }, { x: 80, y: 34 }],
  6: [{ x: 50, y: 74 }, { x: 20, y: 62 }, { x: 20, y: 34 }, { x: 50, y: 18 }, { x: 80, y: 34 }, { x: 80, y: 62 }],
};

function getSeatPositions(n) {
  const cx = 50, cy = 46, rx = 34, ry = 28;
  if (FIXED_SEAT_LAYOUTS[n]) return FIXED_SEAT_LAYOUTS[n];

  return Array.from({ length: n }, (_, i) => {
    const angle = Math.PI / 2 + (2 * Math.PI * i / n);
    return {
      x: Math.max(10, Math.min(90, Math.round(cx + rx * Math.cos(angle)))),
      y: Math.max(16, Math.min(76, Math.round(cy + ry * Math.sin(angle)))),
    };
  });
}

function getPositionLabel(playerIndex, dealerIndex, numPlayers) {
  const dist = (playerIndex - dealerIndex + numPlayers) % numPlayers;
  if (dist === 0) return 'D';
  if (dist === 1) return numPlayers === 2 ? 'BB' : 'SB';
  if (dist === 2 && numPlayers > 2) return 'BB';
  if (dist === 3 && numPlayers >= 4) return 'UTG';
  return null;
}

function getBlindLabel(playerIndex, dealerIndex, numPlayers) {
  const dist = (playerIndex - dealerIndex + numPlayers) % numPlayers;
  if (numPlayers === 2) return dist === 0 ? 'SB' : 'BB';
  if (dist === 1) return 'SB';
  if (dist === 2) return 'BB';
  return null;
}

// ── Community cards with flip animation ────────────────────────
function CommunityCards({ cards, deckId, dealerRoot }) {
  const boardRef = useRef(null);
  const [landed, setLanded] = useState([]);
  const cancelFlights = useRef(new Set());
  const [revealed, setRevealed] = useState([]);
  const prevLen = useRef(0);
  const revealTimersRef = useRef(new Set());
  const revealGenerationRef = useRef(0);

  useEffect(() => {
    const newLen = cards.length;
    if (newLen < prevLen.current) {
      revealGenerationRef.current += 1;
      revealTimersRef.current.forEach(timerId => clearTimeout(timerId));
      revealTimersRef.current.clear();
      cancelFlights.current.forEach(cancel => cancel());
      cancelFlights.current.clear();
      setLanded([]);
      setRevealed([]);
    }
    if (newLen > prevLen.current) {
      const generation = revealGenerationRef.current;
      const slots = boardRef.current?.children;
      const fromDealer = dealerRoot?.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      for (let i = prevLen.current; i < newLen; i++) {
        const pass = i - prevLen.current;
        const flightDelay = pass * 155;
        if (fromDealer) {
          const cancel = dealCardTo(dealerRoot.current, slots?.[i], flightDelay);
          if (cancel) cancelFlights.current.add(cancel);
          const landTimer = setTimeout(() => {
            revealTimersRef.current.delete(landTimer);
            if (cancel) cancelFlights.current.delete(cancel);
            if (revealGenerationRef.current === generation) setLanded(items => [...items, i]);
          }, flightDelay + DEAL_FLIGHT_MS);
          revealTimersRef.current.add(landTimer);
        }
        const delay = fromDealer ? flightDelay + DEAL_FLIGHT_MS + 55 : pass * 700;
        const timerId = setTimeout(() => {
          revealTimersRef.current.delete(timerId);
          if (revealGenerationRef.current !== generation) return;
          setRevealed(current => current.includes(i) ? current : [...current, i]);
        }, delay);
        revealTimersRef.current.add(timerId);
      }
    }
    prevLen.current = newLen;
  }, [cards.length, dealerRoot]);

  useEffect(() => () => {
    revealGenerationRef.current += 1;
    revealTimersRef.current.forEach(timerId => clearTimeout(timerId));
    revealTimersRef.current.clear();
    cancelFlights.current.forEach(cancel => cancel());
    cancelFlights.current.clear();
  }, []);

  return (
    <div ref={boardRef} style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
      {Array.from({ length: 5 }).map((_, i) => {
        const isFlipped = revealed.includes(i);
        const card = cards[i] || null;
        if (!card) {
          return (
            <div
              key={i}
              className="game-room-community-placeholder"
              aria-label={`第 ${i + 1} 张公共牌尚未发出`}
            />
          );
        }
        return (
          <div key={i} className="game-room-community-card" data-flipped={isFlipped}
            style={{ position: 'relative', width: 50, height: 70, perspective: 300, flexShrink: 0,
              visibility: dealerRoot && !isFlipped && !landed.includes(i) ? 'hidden' : 'visible' }}>
            <div style={{
              position: 'absolute', inset: 0,
              transition: 'transform 0.55s ease',
              transformStyle: 'preserve-3d',
              transform: isFlipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
              backfaceVisibility: 'hidden',
            }}>
              <Card card="hidden" size="md" deckId={deckId} />
            </div>
            <div style={{
              position: 'absolute', inset: 0,
              transition: 'transform 0.55s ease',
              transformStyle: 'preserve-3d',
              transform: isFlipped ? 'rotateY(0deg)' : 'rotateY(-180deg)',
              backfaceVisibility: 'hidden',
            }}>
              {card ? <Card card={card} size="md" deckId={deckId} /> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────
export default function GameRoom() {
  const interactionRoot = useRef(null);
  const [interactionTargetId, setInteractionTargetId] = useState(null);
  const { roomId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const [room, setRoom] = useState(location.state?.room || null);
  const appearance = useAppearance();
  const landscape = appearance.layout === 'landscape' && !!room;
  useLayoutEffect(() => {
    const stage = interactionRoot.current;
    if (!landscape || !stage) return;
    const shell = stage.parentElement;
    const fit = () => stage.style.setProperty('--portrait-table-fit',
      Math.min(shell.clientWidth / 844, shell.clientHeight / 390));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [landscape]);
  const [timerInfo, setTimerInfo] = useState(null);
  const [countdown, setCountdown] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [raiseAmount, setRaiseAmount] = useState(0);
  const [raiseInputValue, setRaiseInputValue] = useState('');
  const [raiseError, setRaiseError] = useState('');
  const [showRaise, setShowRaise] = useState(false);
  const [dealOrder, setDealOrder] = useState(null);
  const [showScoreboard, setShowScoreboard] = useState(false);
  const [showAppearance, setShowAppearance] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [handHistory, setHandHistory] = useState([]);
  const [rebuyError, setRebuyError] = useState('');
  const [settlementData, setSettlementData] = useState(null);
  const [settlementDeadline, setSettlementDeadline] = useState(null);
  const [settlementCountdown, setSettlementCountdown] = useState(0);
  const [cardReveals, setCardReveals] = useState({});
  const [tauntBubbles, setTauntBubbles] = useState({});
  const [actionBadges, setActionBadges] = useState({});
  const [raisePopups, setRaisePopups] = useState({});
  const [showTauntPicker, setShowTauntPicker] = useState(false);
  const [tauntTab, setTauntTab] = useState('emoji');
  const [preAction, setPreAction] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);

  const roomRef = useRef(room);
  useEffect(() => { roomRef.current = room; }, [room]);
  const pendingSpeechRef = useRef(null);
  const preActionRef = useRef(null);
  const pendingActionRef = useRef(null);
  const actionSubmitTimerRef = useRef(null);

  const clearPendingAction = useCallback(() => {
    if (actionSubmitTimerRef.current) {
      clearTimeout(actionSubmitTimerRef.current);
      actionSubmitTimerRef.current = null;
    }
    pendingActionRef.current = null;
    setPendingAction(null);
  }, []);

  const submitPlayerAction = useCallback((targetRoomId, action, amount = 0) => {
    if (pendingActionRef.current) return false;

    preActionRef.current = null;
    setPreAction(null);
    pendingActionRef.current = action;
    setPendingAction(action);
    if (navigator.vibrate) navigator.vibrate(15);
    setError('');
    setShowRaise(false);
    setRaiseError('');
    playActionSound(action);
    socket.emit('playerAction', { roomId: targetRoomId, action, amount });

    actionSubmitTimerRef.current = setTimeout(() => {
      if (pendingActionRef.current !== action) return;
      pendingActionRef.current = null;
      actionSubmitTimerRef.current = null;
      setPendingAction(null);
      setMessage('操作未确认，请重试');
    }, 5000);
    return true;
  }, []);

  useEffect(() => () => {
    if (actionSubmitTimerRef.current) clearTimeout(actionSubmitTimerRef.current);
  }, []);

  // Auto-clear floating messages after 3 s
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(''), 3000);
    return () => clearTimeout(t);
  }, [message]);

  const [mySocketId, setMySocketId] = useState(socket.id);
  const myNicknameRef = useRef(localStorage.getItem('poker_nickname') || '');

  // me must be defined before any useEffect that references it
  const me = room?.players?.find(p => p.socketId === mySocketId);

  // Keep nickname ref + localStorage in sync
  useEffect(() => {
    if (me?.nickname && myNicknameRef.current !== me.nickname) {
      myNicknameRef.current = me.nickname;
      localStorage.setItem('poker_nickname', me.nickname);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.nickname]);

  // Auto-select hero from localStorage when room first loads
  const hasAutoSelectedHero = useRef(false);
  useEffect(() => {
    if (!room || hasAutoSelectedHero.current) return;
    const storedHeroId = localStorage.getItem('poker_hero');
    if (storedHeroId) {
      hasAutoSelectedHero.current = true;
      socket.emit('selectHero', { roomId, heroId: storedHeroId });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room]);

  useEffect(() => {
    const onConnect = () => {
      setMySocketId(socket.id);
      // Re-join room after socket reconnect so server knows our new socketId
      const nick = myNicknameRef.current;
      if (nick && roomId) socket.emit('joinRoom', { roomId, nickname: nick });
    };
    socket.on('connect', onConnect);
    return () => socket.off('connect', onConnect);
  }, [roomId]);

  useEffect(() => () => {
    if (roomId && socket.connected) socket.emit('leaveTable', { roomId });
  }, [roomId]);

  // Hand hint — must be before any conditional return
  const myHandHint = useMemo(() => {
    if (!me?.holeCards || me.holeCards.length < 2) return null;
    try {
      const allRaw = [...me.holeCards, ...(room?.communityCards || [])];
      const all = allRaw
        .map(c => convertCardCode(typeof c === 'string' ? c : c?.code))
        .filter(Boolean);
      if (all.length < 2) return null;
      const hand = Hand.solve(all);
      return HAND_NAME_MAP[hand.name] || hand.name;
    } catch { return null; }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.holeCards, room?.communityCards]);

  useEffect(() => {
    if (roomId) socket.emit('getRoomState', { roomId });
  }, [roomId]);

  useEffect(() => {
    if (!room) return;
    const bb = (room.settings?.smallBlind || 5) * 2;
    setRaiseAmount(room.betSize + bb);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.betSize]);

  useEffect(() => {
    if (!timerInfo) return;
    setCountdown(timerInfo.duration);
    const iv = setInterval(() => setCountdown(c => (c > 1 ? c - 1 : 0)), 1000);
    return () => clearInterval(iv);
  }, [timerInfo]);

  useEffect(() => {
    if (!settlementDeadline) { setSettlementCountdown(0); return; }
    const tick = () => setSettlementCountdown(Math.max(0, Math.ceil((settlementDeadline - Date.now()) / 1000)));
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [settlementDeadline]);

  useEffect(() => {
    const clearQueuedPreAction = () => {
      preActionRef.current = null;
      setPreAction(null);
    };

    const runQueuedPreAction = (nextRoom) => {
      const queued = preActionRef.current;
      if (!queued) return;

      const player = nextRoom.players.find(p => p.socketId === socket.id);
      const isBetting = ['preflop', 'flop', 'turn', 'river'].includes(nextRoom.phase);
      if (!player || !isBetting || player.folded || player.chips <= 0
        || player.status === 'spectating' || nextRoom.autoRunningBoard) {
        clearQueuedPreAction();
        return;
      }

      const queuedToCall = Math.max(0, (nextRoom.betSize || 0) - (player.bet || 0));
      if (queued === 'check' && queuedToCall > 0) {
        clearQueuedPreAction();
        setMessage('自动过牌已取消：当前需要跟注');
        return;
      }

      const currentPlayer = nextRoom.players[nextRoom.currentTurnIndex];
      if (currentPlayer?.socketId !== socket.id) return;

      clearQueuedPreAction();
      const action = queued === 'check-fold' && queuedToCall > 0 ? 'fold' : 'check';
      submitPlayerAction(nextRoom.roomId, action, 0);
    };

    const onUpdate = (payload) => {
      const r = payload?.room ?? payload;
      setRoom(r); setError(''); setShowRaise(false);
      const canAct = r.players.filter(p => !p.folded && p.chips > 0);
      if (canAct.length === 0 || r.autoRunningBoard) { setTimerInfo(null); setCountdown(0); }
      if (payload.lastAction) {
        const { socketId, action, amount } = payload.lastAction;
        if (socketId === socket.id) clearPendingAction();
        if (socketId !== socket.id) playActionSound(action);
        const key = Date.now();
        setActionBadges(prev => ({ ...prev, [socketId]: { action, amount, key } }));
        setTimeout(() => {
          setActionBadges(prev => {
            const next = { ...prev };
            if (next[socketId]?.key === key) delete next[socketId];
            return next;
          });
        }, 1500);
        if (action === 'raise' || action === 'allin') {
          setRaisePopups(prev => ({ ...prev, [socketId]: { amount, action, key } }));
          setTimeout(() => {
            setRaisePopups(prev => {
              const next = { ...prev };
              if (next[socketId]?.key === key) delete next[socketId];
              return next;
            });
          }, 1300);
        }
      }
      runQueuedPreAction(r);
    };
    const onStarted = (payload) => {
      const r = payload?.room ?? payload;
      clearQueuedPreAction();
      clearPendingAction();
      setRoom(r);
      const cut = (r.dealerIndex ?? 0) + 1;
      setDealOrder([...r.players.slice(cut), ...r.players.slice(0, cut)]
        .filter(p => p.holeCards?.length === 2).map(p => p.socketId));
      setMessage('新一局开始！');
      setShowRaise(false);
      setSettlementData(null);
      setSettlementDeadline(null);
      setCardReveals({});
      setRaisePopups({});
    };
    const onPlayerJoined = ({ room: r }) => setRoom(r);
    const onHandHistory = ({ history }) => setHandHistory(history || []);
    const onShowdown = ({ room: r, results, wasMuckWin, displayCommunityCards, settlementDeadline: deadline, potBreakdown, isReconnect, actionLog }) => {
      clearQueuedPreAction();
      clearPendingAction();
      setRoom(r);
      setSettlementData({
        results: results || [],
        wasMuckWin,
        displayCommunityCards: displayCommunityCards || r.communityCards || [],
        actionLog: actionLog || [],
        potBreakdown: potBreakdown || [],
        modeResult: isReconnect ? null : r.modeResult,
      });
      setSettlementDeadline(deadline);
      setCardReveals({});
      setMessage('');
    };
    const onJoinedRoom = ({ room: r }) => {
      // Reconnect path: server will follow up with showdown event if in settlement
      clearQueuedPreAction();
      clearPendingAction();
      setRoom(r);
    };
    const onCardRevealed = ({ socketId, holeCards }) =>
      setCardReveals(prev => ({ ...prev, [socketId]: holeCards }));
    const onPlayerReconnected = ({ nickname }) => setMessage(`${nickname} 重新连线了`);
    const onTimerStarted = (info) => setTimerInfo(info);
    const onTimerExtended = ({ socketId }) =>
      setTimerInfo(prev => prev?.socketId === socketId ? { ...prev, hasTimeBank: false } : prev);
    const onTimedOut = ({ socketId, autoAction }) => {
      const p = roomRef.current?.players.find(p => p.socketId === socketId);
      setMessage(`${p?.nickname || '玩家'} 超时 → ${autoAction === 'fold' ? '弃牌' : '过牌'}`);
    };
    const onPlayerLeft = ({ nickname }) => setMessage(`${nickname} 离开了房间`);
    const onActionError = ({ code }) => {
      clearPendingAction();
      const text = code === 'INVALID_ACTION' ? '无效操作，请重新选择' : '操作失败，请重试';
      setError(text);
      setMessage(text);
    };
    const onRebuyError = ({ code }) => {
      const msgs = { CANNOT_REBUY_NOW: '游戏中无法补码', EXCEEDS_REBUY_LIMIT: '超过补码上限' };
      setRebuyError(msgs[code] || '补码失败');
    };
    const onError = ({ code }) => {
      if (pendingActionRef.current) clearPendingAction();
      setError(code);
    };

    const onPlayerTaunt = ({ socketId, type, payload }) => {
      if (type === 'voice' && socketId !== socket.id) {
        if (navigator.maxTouchPoints > 0) {
          // Mobile: speech blocked outside user gesture — queue for next touch
          pendingSpeechRef.current = payload;
          const release = () => {
            if (pendingSpeechRef.current) {
              speakText(pendingSpeechRef.current);
              pendingSpeechRef.current = null;
            }
            document.removeEventListener('touchstart', release);
            document.removeEventListener('click', release);
          };
          document.addEventListener('touchstart', release, { once: true, passive: true });
          document.addEventListener('click', release, { once: true });
        } else {
          // Desktop: direct play allowed (user gesture policy not enforced for speech)
          try { speakText(payload); } catch {}
        }
      }
      const key = Date.now() + Math.random();
      setTauntBubbles(prev => ({ ...prev, [socketId]: { type, payload, key } }));
      setTimeout(() => {
        setTauntBubbles(prev => {
          const next = { ...prev };
          if (next[socketId]?.key === key) delete next[socketId];
          return next;
        });
      }, 3500);
    };

    socket.on('gameStateUpdate', onUpdate);
    socket.on('gameStarted', onStarted);
    socket.on('playerJoined', onPlayerJoined);
    socket.on('joinedRoom', onJoinedRoom);
    socket.on('showdown', onShowdown);
    socket.on('timerStarted', onTimerStarted);
    socket.on('timerExtended', onTimerExtended);
    socket.on('timedOut', onTimedOut);
    socket.on('playerLeft', onPlayerLeft);
    socket.on('actionError', onActionError);
    socket.on('rebuyError', onRebuyError);
    socket.on('error', onError);
    socket.on('cardRevealed', onCardRevealed);
    socket.on('playerReconnected', onPlayerReconnected);
    socket.on('playerTaunt', onPlayerTaunt);
    socket.on('handHistory', onHandHistory);

    return () => {
      socket.off('gameStateUpdate', onUpdate);
      socket.off('gameStarted', onStarted);
      socket.off('playerJoined', onPlayerJoined);
      socket.off('joinedRoom', onJoinedRoom);
      socket.off('showdown', onShowdown);
      socket.off('timerStarted', onTimerStarted);
      socket.off('timerExtended', onTimerExtended);
      socket.off('timedOut', onTimedOut);
      socket.off('playerLeft', onPlayerLeft);
      socket.off('actionError', onActionError);
      socket.off('rebuyError', onRebuyError);
      socket.off('error', onError);
      socket.off('cardRevealed', onCardRevealed);
      socket.off('playerReconnected', onPlayerReconnected);
      socket.off('playerTaunt', onPlayerTaunt);
      socket.off('handHistory', onHandHistory);
    };
  }, [clearPendingAction, submitPlayerAction]);

  if (!room) {
    return (
      <div style={{ minHeight: '100vh', background: '#060d1a', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
        <p style={{ color: '#f0d060', fontSize: 20 }}>未找到房间</p>
        <button onClick={() => navigate('/')} style={{ background: '#f0d060', color: '#060d1a', fontWeight: 700, padding: '10px 28px', borderRadius: 14, border: 'none', cursor: 'pointer', fontSize: 15 }}>
          返回大厅
        </button>
      </div>
    );
  }

  const isMyTurn = room.players[room.currentTurnIndex]?.socketId === mySocketId;
  const isHost = room.hostSocketId === mySocketId;
  const toCall = me ? Math.max(0, (room.betSize || 0) - (me.bet || 0)) : 0;
  const canCheck = toCall === 0;
  const maxRaise = me ? me.chips + me.bet : 0;
  const bb = (room.settings?.smallBlind || 5) * 2;
  const minRaise = Math.min(room.betSize + bb, maxRaise);
  const canRaise = maxRaise > room.betSize;
  const actualRaise = Math.max(minRaise, Math.min(raiseAmount, maxRaise));
  const raiseCost = me ? actualRaise - me.bet : 0;
  const halfPot = Math.floor(room.pot / 2);
  const isRaiseInputEmpty = raiseInputValue.trim() === '';

  const sendAction = (action, amount = 0) => submitPlayerAction(roomId, action, amount);

  const confirmRaise = () => {
    const v = Number(raiseInputValue);
    if (isNaN(v) || v < minRaise) {
      setRaiseError(`加注金额不能低于最小加注 ${minRaise}`);
      return;
    }
    if (v > maxRaise) {
      setRaiseError(`超过最大筹码 ${maxRaise}，已改为全下`);
      setRaiseAmount(maxRaise);
      setRaiseInputValue(String(maxRaise));
      return;
    }
    setRaiseError('');
    sendAction('raise', v);
  };

  const setRaise = (v) => {
    setRaiseAmount(v);
    setRaiseInputValue(String(v));
    setRaiseError('');
  };

  const sendTaunt = (type, payload) => {
    setShowTauntPicker(false);
    if (type === 'voice') {
      speakText(payload);
    }
    socket.emit('playerTaunt', { roomId, type, payload });
  };
  const sendRevealCards = () => socket.emit('revealCards', { roomId });
  const sendQueueNextHand = () => { socket.emit('queueForNextHand', { roomId }); };
  const sendReadyForNextHand = () => socket.emit('playerReadyStatus', { roomId, status: 'ready' });
  const sendSpectateNextHand = () => socket.emit('playerReadyStatus', { roomId, status: 'spectating' });
  const handleRebuy = () => { setRebuyError(''); socket.emit('rebuy', { roomId, amount: room.settings.initialChips }); };

  const showActionButtons = isMyTurn && me && !me.folded && me.chips > 0
    && !room.autoRunningBoard && room.phase !== 'showdown' && room.phase !== 'waiting';
  // Manual rebuy button is hidden: busted players are auto-topped-up when the
  // next hand starts (see server's startNextHand), so no self-serve trigger is needed.
  const showRebuyButton = false;
  const hasMyCards = (me?.holeCards?.length ?? 0) > 0;
  const isSettlementPhase = room.phase === 'settlement' || !!settlementData;
  const communityCardsToDisplay = isSettlementPhase
    ? settlementData?.displayCommunityCards || room.communityCards
    : room.communityCards;
  const isBettingPhase = ['preflop', 'flop', 'turn', 'river'].includes(room.phase);
  const canChoosePreAction = !isMyTurn && !!me && !me.folded && me.chips > 0
    && me.status !== 'spectating' && isBettingPhase && !room.autoRunningBoard;
  const currentPlayer = room.players[room.currentTurnIndex];

  const togglePreAction = (action) => {
    const next = preActionRef.current === action ? null : action;
    preActionRef.current = next;
    setPreAction(next);
    setError('');
  };

  // the background is this player's own choice, not the room's — see AppearanceContext
  const themeConfig = appearance.background;
  const glowButtons = themeConfig.buttons === 'glow';
  const phaseLabelMap = {
    waiting: '等待中',
    preflop: '翻牌前',
    flop: '翻牌',
    turn: '转牌',
    river: '河牌',
    showdown: '摊牌',
  };

  const tableDeckId = landscape && appearance.deck.id === 'legacy' ? 'landscape' : undefined;

  return (
    <div className={'game-room-shell' + (landscape ? ' is-landscape-table' : '')}>
      <div className="game-room-stage" ref={interactionRoot} data-crowded={landscape && room.players.length > 6 ? true : undefined}>

        {/* ── Background image (full screen) ── */}
        {landscape ? <LandscapeScenery /> : <img src={themeConfig.img} alt="" style={{
          position: 'absolute', top: 0, left: 0,
          width: '100%', height: '100%',
          objectFit: 'cover', objectPosition: 'top center',
          zIndex: 0,
          ...themeConfig.style,
        }} />}
        {/* Dark gradient at bottom so action buttons remain readable */}
        <div style={{
          position: 'absolute', left: 0, right: 0, bottom: 0, height: '38%',
          background: 'linear-gradient(to bottom, transparent, rgba(0,0,0,0.82))',
          zIndex: 1, pointerEvents: 'none',
        }} />

        {/* ── Top bar ── */}
        <div className="game-room-topbar" style={{
          position: 'absolute', top: 0, left: 0, right: 0, height: 44, zIndex: room.phase === 'waiting' ? 41 : 30,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '0 14px',
        }}>
          <button className={landscape ? 'landscape-leave-button' : undefined} onClick={() => navigate('/')} style={{ color: 'rgba(240,208,96,0.85)', fontSize: 13, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
            {landscape ? "← 离场" : "← 大厅"}
          </button>
          <div className={landscape ? "landscape-room-heading" : undefined} style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span className="game-room-code">{roomId}</span>
            <span className="poker-current-mode">
              {modeLabel(room.settings.gameMode)}
              {room.settings.gameMode?.kind === 'squid' && ' 🤖 ' + (room.squidRound?.distributed || 0) + '/' + room.settings.gameMode.count}
            </span>
            <span className="game-room-phase">
              {room.phase === 'settlement' ? '结算' : phaseLabelMap[room.phase]}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {landscape && <FullscreenControl root={interactionRoot} />}
            <button onClick={() => { setShowHistory(true); socket.emit('getHandHistory', { roomId }); }} style={{ color: 'rgba(240,208,96,0.8)', fontSize: 15, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
              📜
            </button>
            <button onClick={() => setShowScoreboard(s => !s)} style={{ color: 'rgba(240,208,96,0.8)', fontSize: 16, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
              📊
            </button>
            <button onClick={() => setShowAppearance(true)} title="外观" style={{ color: 'rgba(240,208,96,0.8)', fontSize: 16, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
              ⚙️
            </button>
          </div>
        </div>

        {/* ── Table elements (hidden during waiting) ── */}
        {room.phase !== 'waiting' && (
          <>
            {/* Pot and hand hint use separate rows above the community cards. */}
            {((myHandHint && room.phase !== 'settlement') || room.pot > 0) && (
              <div className="game-room-board-meta" style={{
                position: 'absolute', top: 'calc(47% - 84px)', left: '50%', transform: 'translate(-50%, -50%)',
              }}>
                {room.pot > 0 && (
                  <div className="game-room-pot" style={{ position: 'static' }}>
                    <span className="game-room-pot-chip" />
                    <span className="game-room-pot-value">{'底池'} {room.pot}</span>
                  </div>
                )}
                {myHandHint && room.phase !== 'settlement' && (
                  <div className="game-room-hand-hint">
                    💡 {myHandHint}
                  </div>
                )}
              </div>
            )}

            {/* Community cards */}
            <div className="game-room-community" style={{
              position: 'absolute', top: '47%', left: '50%', transform: 'translate(-50%, -50%)',
              zIndex: 5,
            }}>
              <CommunityCards cards={communityCardsToDisplay} deckId={tableDeckId} dealerRoot={landscape ? interactionRoot : undefined} />
            </div>

            {/* Player avatars — zIndex 20 so SpeechBubbles (z:50) render above hole cards */}
            <PokerTable
              landscape={landscape}
              deckId={tableDeckId}
              room={room}
              mySocketId={mySocketId}
              timerInfo={timerInfo}
              countdown={countdown}
              isMyTurn={isMyTurn}
              onExtendTime={() => socket.emit('extendTime', { roomId })}
              tauntBubbles={tauntBubbles}
              onMyAvatarClick={() => setShowTauntPicker(true)}
              onOtherAvatarClick={setInteractionTargetId}
              actionBadges={actionBadges}
              raisePopups={raisePopups}
              theme={themeConfig}
              settlementData={isSettlementPhase ? settlementData : null}
              cardReveals={cardReveals}
            />

            {/* My hole cards */}
            {hasMyCards && !isSettlementPhase && (
              <div className="game-room-hole-cards" style={{
                position: 'absolute', bottom: 'var(--game-hole-bottom)', left: '50%', transform: 'translateX(-50%)',
                zIndex: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
                pointerEvents: 'none',
              }}>
                <div className="game-room-hole-cards-inner">
                  {me.holeCards.map((card, i) => (
                    <Card key={i} card={card} size="md" deckId={tableDeckId} />
                  ))}
                </div>
              </div>
            )}

            {/* Floating message */}
            {message && (
              <div className="game-room-table-message" style={{
                position: 'absolute',
                bottom: hasMyCards
                  ? 'calc(var(--game-hole-bottom) + 92px)'
                  : 'calc(var(--game-action-height) + 14px)',
                left: '50%', transform: 'translateX(-50%)',
                zIndex: 20, whiteSpace: 'nowrap',
              }}>
                <div style={{
                  background: 'rgba(0,0,0,0.78)', borderRadius: 16, padding: '5px 16px',
                  color: '#fde68a', fontSize: 13, fontWeight: 600,
                  border: '1px solid rgba(253,230,138,0.25)',
                }}>
                  {message}
                </div>
              </div>
            )}
          </>
        )}

        {/* ── Raise panel (above action buttons) ── */}
        {showRaise && showActionButtons && canRaise && (
          <div className="game-room-raise-panel" style={{
            position: 'absolute', bottom: 'var(--game-action-height)', left: 0, right: 0, zIndex: 25,
            background: 'rgba(6,10,22,0.97)', borderTop: '1px solid rgba(255,255,255,0.09)',
          }}>
            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ color: 'rgba(255,255,255,0.45)', fontSize: 12 }}>加注至</span>
              <span style={{ color: '#f0d060', fontWeight: 700, fontSize: 16 }}>
                {actualRaise}
                <span style={{ color: 'rgba(255,255,255,0.35)', fontWeight: 400, fontSize: 12 }}> (花费 {raiseCost})</span>
              </span>
              <button onClick={() => { setShowRaise(false); setRaiseError(''); }} style={{
                background: 'none', border: '1px solid rgba(255,255,255,0.2)',
                borderRadius: 8, color: 'rgba(255,255,255,0.55)', fontSize: 11,
                padding: '3px 10px', cursor: 'pointer',
              }}>取消</button>
            </div>

            {/* Vertical slider + right controls */}
            <div style={{ display: 'flex', gap: 14, alignItems: 'stretch' }}>
              {/* Vertical slider column */}
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                <span style={{ color: 'rgba(255,255,255,0.3)', fontSize: 9 }}>{maxRaise}</span>
                <input
                  type="range"
                  min={minRaise} max={maxRaise} value={actualRaise}
                  onChange={e => setRaise(Number(e.target.value))}
                  style={{
                    writingMode: 'vertical-lr',
                    direction: 'rtl',
                    WebkitAppearance: 'slider-vertical',
                    height: 110, width: 28,
                    accentColor: '#eab308',
                    cursor: 'pointer',
                  }}
                />
                <span style={{ color: 'rgba(255,255,255,0.3)', fontSize: 9 }}>{minRaise}</span>
              </div>

              {/* Right: presets + input + error */}
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {/* Preset buttons */}
                <div style={{ display: 'flex', gap: 6 }}>
                  <button onClick={() => setRaise(Math.min(halfPot || minRaise, maxRaise))} style={presetBtn}>½POT</button>
                  <button onClick={() => setRaise(Math.min(room.pot || minRaise, maxRaise))} style={presetBtn}>POT</button>
                  <button onClick={() => setRaise(maxRaise)} style={{ ...presetBtn, borderColor: 'rgba(234,179,8,0.55)', color: '#eab308' }}>全下</button>
                </div>

                {/* Free-type number input */}
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    type="number"
                    value={raiseInputValue}
                    onChange={e => {
                      const raw = e.target.value;
                      setRaiseInputValue(raw);
                      setRaiseError('');
                      const v = Number(raw);
                      if (!isNaN(v) && v >= minRaise && v <= maxRaise) setRaiseAmount(v);
                    }}
                    placeholder={`${minRaise} ~ ${maxRaise}`}
                    style={{
                      flex: 1, background: 'rgba(255,255,255,0.08)',
                      border: `1px solid ${raiseError ? '#ef4444' : 'rgba(255,255,255,0.2)'}`,
                      borderRadius: 8, color: '#f0d060', fontWeight: 700,
                      fontSize: 14, padding: '6px 10px', textAlign: 'center',
                      outline: 'none',
                    }}
                  />
                </div>

                {/* Error message */}
                {raiseError && (
                  <div style={{ color: '#f87171', fontSize: 11, background: 'rgba(239,68,68,0.1)', borderRadius: 6, padding: '4px 8px' }}>
                    ⚠ {raiseError}
                  </div>
                )}

                {/* Min/max hint */}
                <div style={{ color: 'rgba(255,255,255,0.25)', fontSize: 10 }}>
                  最小加注 {minRaise} · 全下 {maxRaise}
                </div>
              </div>
            </div>
          </div>
        )}

        {landscape && room.phase !== 'waiting' && (
          <div className="landscape-table-tools">
            <button type="button" onClick={() => setShowTauntPicker(true)}>互动</button>
          </div>
        )}

        {/* ── Action area (always pinned to the bottom) ── */}
        <div className="game-room-action-bar" aria-busy={!!pendingAction} style={{
          position: 'absolute', bottom: 0, left: 0, right: 0, height: 'var(--game-action-height)', zIndex: 30,
          background: 'rgba(4,7,18,0.78)',
          borderTop: '1px solid rgba(255,255,255,0.07)',
          display: 'flex', alignItems: 'center', gap: 10,
        }}>
          {isSettlementPhase ? (
            <SettlementControls
              settlementData={settlementData}
              room={room}
              mySocketId={mySocketId}
              settlementCountdown={settlementCountdown}
              cardReveals={cardReveals}
              onRevealCards={sendRevealCards}
              onReady={sendReadyForNextHand}
              onSpectate={sendSpectateNextHand}
              onJoinNextHand={sendQueueNextHand}
            />
          ) : showActionButtons ? (
            <>
              <button
                className={`action-btn${glowButtons ? ' xf-fold' : ''}${pendingAction === 'fold' ? ' is-submitting' : ''}`}
                onClick={() => sendAction('fold')}
                disabled={!!pendingAction}
                style={{
                  ...actionBtn,
                  background: glowButtons
                    ? 'linear-gradient(135deg,#4a0814,#7a1532)'
                    : 'linear-gradient(135deg,#7f1d1d,#991b1b)',
                  boxShadow: glowButtons ? undefined : (showRaise ? '0 4px 14px rgba(127,29,29,0.3)' : '0 6px 0 #5a0f0f, 0 8px 16px rgba(127,29,29,0.5)'),
                  border: glowButtons ? '1px solid rgba(220,60,90,0.35)' : 'none',
                  textShadow: glowButtons ? '0 0 8px rgba(255,100,130,0.75), 0 1px 3px rgba(0,0,0,0.9)' : 'none',
                  opacity: showRaise || (pendingAction && pendingAction !== 'fold') ? 0.35 : 1,
                  pointerEvents: showRaise ? 'none' : 'auto',
                }}
              >
                {pendingAction === 'fold'
                  ? <span className="game-room-submit-label" role="status"><span className="game-room-submit-spinner" />提交中</span>
                  : '弃牌'}
              </button>

              <button
                className={`action-btn${glowButtons ? ' xf-call' : ''}${pendingAction === 'call' || pendingAction === 'check' ? ' is-submitting' : ''}`}
                onClick={() => canCheck ? sendAction('check') : sendAction('call')}
                disabled={!!pendingAction}
                style={{
                  ...actionBtn, flex: 1.3,
                  background: glowButtons
                    ? 'linear-gradient(135deg,#003028,#005248)'
                    : 'linear-gradient(135deg,#14532d,#166534)',
                  boxShadow: glowButtons ? undefined : (showRaise ? '0 4px 14px rgba(20,83,45,0.3)' : '0 6px 0 #0a3018, 0 8px 16px rgba(20,83,45,0.5)'),
                  border: glowButtons ? '1px solid rgba(0,210,165,0.3)' : 'none',
                  textShadow: glowButtons ? '0 0 8px rgba(0,230,180,0.75), 0 1px 3px rgba(0,0,0,0.9)' : 'none',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1,
                  opacity: showRaise || (pendingAction && pendingAction !== 'call' && pendingAction !== 'check') ? 0.35 : 1,
                  pointerEvents: showRaise ? 'none' : 'auto',
                }}
              >
                {pendingAction === 'call' || pendingAction === 'check' ? (
                  <span className="game-room-submit-label" role="status"><span className="game-room-submit-spinner" />提交中</span>
                ) : (
                  <>
                    <span>{canCheck ? '过牌' : (me && me.chips < toCall ? 'ALL-IN' : '跟注')}</span>
                    {!canCheck && <span className="game-room-call-amount">{me && me.chips < toCall ? me.chips : toCall}</span>}
                  </>
                )}
              </button>

              <button
                className={`action-btn${glowButtons ? (showRaise ? ' xf-raise-confirm' : ' xf-raise') : ''}${pendingAction === 'raise' ? ' is-submitting' : ''}`}
                onClick={() => {
                  if (showRaise) {
                    confirmRaise();
                  } else {
                    setRaiseAmount(actualRaise);
                    setRaiseInputValue('');
                    setRaiseError('');
                    setShowRaise(true);
                  }
                }}
                disabled={!!pendingAction || !canRaise || (me?.chips ?? 0) <= toCall || (showRaise && isRaiseInputEmpty)}
                style={{
                  ...actionBtn,
                  background: glowButtons
                    ? (showRaise ? 'linear-gradient(135deg,#3500a0,#6000d0)' : 'linear-gradient(135deg,#1e0052,#3a0098)')
                    : (showRaise ? 'linear-gradient(135deg,#1e40af,#2563eb)' : 'linear-gradient(135deg,#1e3a8a,#1e40af)'),
                  boxShadow: glowButtons ? undefined : (showRaise ? '0 6px 0 #0f1e50, 0 8px 16px rgba(37,99,235,0.7)' : '0 6px 0 #0a1a5e, 0 8px 16px rgba(30,58,138,0.45)'),
                  border: glowButtons ? `1px solid rgba(${showRaise ? '200,130,255,0.5' : '160,80,255,0.3'})` : 'none',
                  textShadow: glowButtons ? '0 0 8px rgba(190,120,255,0.8), 0 1px 3px rgba(0,0,0,0.9)' : 'none',
                  opacity: pendingAction && pendingAction !== 'raise'
                    ? 0.35
                    : (!canRaise || (me?.chips ?? 0) <= toCall || (showRaise && isRaiseInputEmpty)) ? 0.38 : 1,
                }}
              >
                {pendingAction === 'raise'
                  ? <span className="game-room-submit-label" role="status"><span className="game-room-submit-spinner" />提交中</span>
                  : showRaise ? '确认' : '加注'}
              </button>
            </>
          ) : landscape && canChoosePreAction ? (
            <div className="landscape-action-wait">
              <span>等待 {currentPlayer ? playerDisplayName(currentPlayer) : '其他玩家'}{countdown > 0 ? ' · ' + countdown + 's' : ''}</span>
              <div className="landscape-action-wait-buttons">
                {['弃牌', canCheck ? '过牌' : '跟注', '加注'].map(label => (
                  <button type="button" key={label} className="action-btn" disabled>{label}</button>
                ))}
              </div>
            </div>
          ) : (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
              {/* Spectator indicator for mid-game joiners */}
              {me?.status === 'spectating' && room.phase !== 'settlement' && (
                <div style={{ color: 'rgba(255,255,255,0.55)', fontSize: 13, textAlign: 'center' }}>
                  👁 观战中 · 等待本局结束后可参与下一局
                </div>
              )}

              {/* 弃牌后可随时站起观战 */}
              {me?.folded && me?.status !== 'spectating' &&
               ['preflop','flop','turn','river'].includes(room.phase) && (
                <button
                  onClick={() => socket.emit('foldToSpectate', { roomId })}
                  style={{
                    background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.18)',
                    borderRadius: 12, color: 'rgba(255,255,255,0.75)', fontWeight: 600,
                    fontSize: 13, padding: '8px 22px', cursor: 'pointer',
                  }}
                >👁 站起观战</button>
              )}

              {/* 观战中可随时坐下（下局参与） */}
              {me?.status === 'spectating' &&
               ['preflop','flop','turn','river'].includes(room.phase) &&
               me?.readyStatus !== 'queued' && (
                <button
                  onClick={sendQueueNextHand}
                  style={{
                    background: 'rgba(240,208,96,0.12)', border: '1px solid rgba(240,208,96,0.35)',
                    borderRadius: 12, color: '#f0d060', fontWeight: 600,
                    fontSize: 13, padding: '8px 22px', cursor: 'pointer',
                  }}
                >🪑 坐下（下局参与）</button>
              )}
              {me?.status === 'spectating' && me?.readyStatus === 'queued' &&
               ['preflop','flop','turn','river'].includes(room.phase) && (
                <div style={{ color: '#fbbf24', fontSize: 13, fontWeight: 600 }}>🟡 下局将参与</div>
              )}

              {canChoosePreAction && (
                <div className="game-room-pre-actions">
                  <div className="game-room-pre-action-status">
                    <span>等待 {(currentPlayer && playerDisplayName(currentPlayer)) || '其他玩家'}</span>
                    {timerInfo && countdown > 0 && <span>{countdown}s</span>}
                  </div>
                  <div className="game-room-pre-action-options">
                    <button
                      type="button"
                      className={`game-room-pre-action${preAction === 'check' ? ' is-selected' : ''}`}
                      aria-pressed={preAction === 'check'}
                      disabled={toCall > 0}
                      onClick={() => togglePreAction('check')}
                    >自动过牌</button>
                    <button
                      type="button"
                      className={`game-room-pre-action${preAction === 'check-fold' ? ' is-selected' : ''}`}
                      aria-pressed={preAction === 'check-fold'}
                      onClick={() => togglePreAction('check-fold')}
                    >无法过牌时弃牌</button>
                  </div>
                </div>
              )}

              {/* My chip/bet info + pot odds */}
              {me && room.phase !== 'waiting' && !canChoosePreAction && (
                <div className="game-room-action-info">
                  <div className="game-room-action-summary">
                    <span className="game-room-stack-value">{'筹码'} {me.chips}</span>
                    {me.bet > 0 && <span className="game-room-bet-value">下注 {me.bet}</span>}
                    {toCall > 0 && <span className="game-room-to-call-value">{'跟注'} {toCall}</span>}
                  </div>
                  {isMyTurn && toCall > 0 && room.pot > 0 && (
                    <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.38)' }}>
                      底池赔率 {room.pot}:{toCall} · 需胜率 {Math.round(toCall / (room.pot + toCall) * 100)}%
                    </div>
                  )}
                </div>
              )}
              {/* Turn indicator */}
              {!canChoosePreAction && room.phase !== 'showdown' && room.phase !== 'waiting' && (() => {
                const cur = room.players[room.currentTurnIndex];
                const allInRunout = room.autoRunningBoard
                  || room.players.filter(p => !p.folded && p.chips > 0).length === 0;
                if (allInRunout) return <span style={{ color: '#fbbf24', fontSize: 13 }}>♠ 自动开牌中...</span>;
                if (cur) return <span style={{ color: 'rgba(255,255,255,0.45)', fontSize: 13 }}>等待 {playerDisplayName(cur)}{timerInfo && countdown > 0 ? ` · ${countdown}s` : ''}</span>;
                return null;
              })()}

              {error && <div style={{ color: '#f87171', fontSize: 12, background: 'rgba(248,113,113,0.1)', borderRadius: 8, padding: '3px 12px' }}>{error}</div>}
              {rebuyError && <div style={{ color: '#fb923c', fontSize: 12, background: 'rgba(251,146,60,0.1)', borderRadius: 8, padding: '3px 12px' }}>{rebuyError}</div>}

              {showRebuyButton && (
                <button onClick={handleRebuy} style={{
                  background: 'linear-gradient(135deg,#92400e,#b45309)',
                  color: '#fff', fontWeight: 700, fontSize: 13,
                  padding: '8px 22px', borderRadius: 12, border: 'none', cursor: 'pointer',
                }}>
                  💰 补码 {room.settings.initialChips}
                  {(me?.rebuyCount ?? 0) > 0 && <span style={{ opacity: 0.65, fontSize: 11 }}> (已补{me.rebuyCount}次)</span>}
                </button>
              )}
            </div>
          )}
        </div>

        {/* ── Overlays ── */}
        <style>{`
          @keyframes taunt-pop {
            from { opacity:0; transform:translateX(-50%) scale(0.3); }
            60%  { transform:translateX(-50%) scale(1.12); }
            to   { opacity:1; transform:translateX(-50%) scale(1); }
          }
          @keyframes winner-pop {
            from { opacity:0; transform:scale(0.4); }
            65%  { transform:scale(1.08); }
            to   { opacity:1; transform:scale(1); }
          }
          @keyframes crown-float {
            0%,100% { transform:translateX(-50%) translateY(0px); }
            50%     { transform:translateX(-50%) translateY(-5px); }
          }
          @keyframes taunt-fade {
            0%   { opacity:1; }
            70%  { opacity:1; }
            100% { opacity:0; }
          }
          .action-btn {
            transition: transform 0.08s ease, box-shadow 0.08s ease, filter 0.1s ease !important;
          }
          .action-btn:active {
            transform: translateY(5px) scale(0.94) !important;
            box-shadow: 0 1px 4px rgba(0,0,0,0.5) !important;
            filter: brightness(0.70) saturate(1.3) !important;
          }
          @keyframes raise-float-up {
            0%   { opacity:0; transform:translateX(-50%) translateY(4px) scale(0.5); }
            18%  { opacity:1; transform:translateX(-50%) translateY(-12px) scale(1.25); }
            55%  { opacity:1; transform:translateX(-50%) translateY(-28px) scale(1.05); }
            100% { opacity:0; transform:translateX(-50%) translateY(-52px) scale(0.85); }
          }
          @keyframes allin-wobble {
            0%   { transform:translateX(calc(-50% - 4px)) rotate(-5deg) scale(1); }
            50%  { transform:translateX(calc(-50% + 4px)) rotate(5deg) scale(1.06); }
            100% { transform:translateX(calc(-50% - 4px)) rotate(-5deg) scale(1); }
          }
          @keyframes pulse {
            from { opacity:1; }
            to   { opacity:0.4; }
          }
          @keyframes xf-glow-fold {
            0%,100% { box-shadow: 0 6px 0 #280008, 0 0 10px rgba(180,10,40,0.55), inset 0 1px 0 rgba(255,80,100,0.12); }
            50%     { box-shadow: 0 6px 0 #280008, 0 0 24px rgba(230,20,60,1),    inset 0 1px 0 rgba(255,80,100,0.28); }
          }
          @keyframes xf-glow-call {
            0%,100% { box-shadow: 0 6px 0 #001a14, 0 0 10px rgba(0,160,120,0.55), inset 0 1px 0 rgba(60,255,210,0.1); }
            50%     { box-shadow: 0 6px 0 #001a14, 0 0 24px rgba(0,220,170,1),    inset 0 1px 0 rgba(60,255,210,0.22); }
          }
          @keyframes xf-glow-raise {
            0%,100% { box-shadow: 0 6px 0 #0c0028, 0 0 10px rgba(110,30,210,0.55), inset 0 1px 0 rgba(180,100,255,0.12); }
            50%     { box-shadow: 0 6px 0 #0c0028, 0 0 24px rgba(150,60,255,1),    inset 0 1px 0 rgba(180,100,255,0.28); }
          }
          @keyframes xf-glow-raise-confirm {
            0%,100% { box-shadow: 0 6px 0 #1a0050, 0 0 14px rgba(130,50,255,0.7), inset 0 1px 0 rgba(200,140,255,0.18); }
            50%     { box-shadow: 0 6px 0 #1a0050, 0 0 32px rgba(170,80,255,1),   inset 0 1px 0 rgba(200,140,255,0.38); }
          }
          .xf-fold  { animation: xf-glow-fold  2s   ease-in-out infinite; }
          .xf-call  { animation: xf-glow-call  2s   ease-in-out infinite; }
          .xf-raise { animation: xf-glow-raise 2.2s ease-in-out infinite; }
          .xf-raise-confirm { animation: xf-glow-raise-confirm 1s ease-in-out infinite; }
        `}</style>

        {isSettlementPhase && !settlementData?.modeResult && <WinnerPopup settlementData={settlementData} />}
        {landscape && <HoleCardDeal root={interactionRoot} order={dealOrder} mySocketId={mySocketId} />}
        <ModeSettlement root={interactionRoot} settlementData={settlementData} />
        <ModeVoteNotice room={room} mySocketId={mySocketId} />

        {showTauntPicker && (
          <TauntPicker
            tab={tauntTab}
            onTabChange={setTauntTab}
            onSend={sendTaunt}
            onClose={() => setShowTauntPicker(false)}
          />
        )}

        {room.phase === 'waiting' && (
          <WaitingRoom room={room} isHost={isHost} mySocketId={mySocketId} roomId={roomId} theme={themeConfig} onOtherAvatarClick={setInteractionTargetId} />
        )}

        <SeatInteractions room={room} mySocketId={mySocketId}
          target={room.players.find(player => player.socketId === interactionTargetId)}
          onClose={() => setInteractionTargetId(null)} root={interactionRoot} displayName={playerDisplayName} />

        {showScoreboard && (
          <Scoreboard room={room} mySocketId={mySocketId} onClose={() => setShowScoreboard(false)} theme={themeConfig} />
        )}

        {showHistory && (
          <HandHistoryPanel history={handHistory} onClose={() => setShowHistory(false)} />
        )}

        {showAppearance && (
          <AppearancePanel
            players={room.players}
            mySocketId={mySocketId}
            myHeroId={me?.heroId}
            onSelectHero={(heroId) => socket.emit('selectHero', { roomId, heroId })}
            onClose={() => setShowAppearance(false)}
          >
            <section className="poker-mode-settings">
              <label className="poker-mode-field">
                <span>我的牌桌界面</span>
                <select value={appearance.layout} onChange={event => {
                  setDealOrder(null);
                  appearance.setLayout(event.target.value);
                  setShowAppearance(false);
                }}>
                  <option value="landscape">新版横屏</option>
                  <option value="legacy">旧版竖屏</option>
                </select>
              </label>
            </section>
            <RoomModeSettings key={JSON.stringify(room.settings.gameMode)} room={room} mySocketId={mySocketId} />
          </AppearancePanel>
        )}

      </div>
    </div>
  );
}

// Shared styles
const actionBtn = {
  flex: 1, height: 'var(--game-action-button-height)', borderRadius: 14, border: 'none', cursor: 'pointer',
  color: '#fff', fontWeight: 700, fontSize: 16,
  transition: 'opacity 0.15s, transform 0.08s, filter 0.08s',
};

const presetBtn = {
  background: 'rgba(255,255,255,0.06)',
  border: '1px solid rgba(255,255,255,0.18)',
  borderRadius: 8, color: '#e2e8f0', fontSize: 11,
  padding: '5px 8px', cursor: 'pointer', whiteSpace: 'nowrap',
};

// ── Poker table: only player avatars, no CSS oval ──────────────
function PokerTable({ landscape, deckId, room, mySocketId, timerInfo, countdown, isMyTurn, onExtendTime, tauntBubbles, onMyAvatarClick, onOtherAvatarClick, actionBadges, raisePopups, theme, settlementData, cardReveals }) {
  const n = room.players.length;
  const myIdx = room.players.findIndex(p => p.socketId === mySocketId);
  const orderedPlayers = myIdx >= 0
    ? [...room.players.slice(myIdx), ...room.players.slice(0, myIdx)]
    : room.players;
  const seats = landscape ? landscapeSeats(orderedPlayers.length) : getSeatPositions(orderedPlayers.length);
  const squidCounts = new Map(room.squidRound?.entries.map(row => [row.nickname, row.count]));

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 20 }}>
      {orderedPlayers.map((player, seatPos) => {
        const pos = seats[seatPos] || { x: 50, y: 50 };
        const origIdx = myIdx >= 0 ? (myIdx + seatPos) % n : seatPos;
        const isThisPlayersTurn = room.currentTurnIndex === origIdx;
        const isMe = player.socketId === mySocketId;
        const settlementResult = settlementData?.results?.find(r => r.socketId === player.socketId) || null;
        return (
          <AvatarTimer
            key={player.socketId}
            player={player}
            deckId={deckId}
            plaqueSide={landscape ? "right" : undefined}
            squidCount={squidCounts.get(player.nickname)}
            squidAlign={pos.x > 65 ? "left" : "right"}
            isMe={isMe}
            posStyle={{
              position: 'absolute',
              left: `${pos.x}%`, top: isMe && !landscape ? `calc(${pos.y}% - 24px)` : `${pos.y}%`,
              transform: 'translate(-50%, -50%) scale(var(--game-player-scale))',
            }}
            isCurrentTurn={isThisPlayersTurn}
            posLabel={room.phase !== 'waiting' ? getPositionLabel(origIdx, room.dealerIndex ?? 0, n) : null}
            blindLabel={room.phase !== 'waiting' ? getBlindLabel(origIdx, room.dealerIndex ?? 0, n) : null}
            avatarIdx={player.seatIndex % AVATARS.length}
            timerInfo={timerInfo}
            countdown={isThisPlayersTurn ? countdown : 0}
            isMyTurn={isMyTurn}
            onExtendTime={onExtendTime}
            bubble={tauntBubbles?.[player.socketId]}
            onAvatarClick={isMe ? onMyAvatarClick : () => onOtherAvatarClick(player.socketId)}
            actionBadge={actionBadges?.[player.socketId]}
            raisePopup={raisePopups?.[player.socketId]}
            theme={theme}
            settlementResult={settlementResult}
            revealedCards={cardReveals?.[player.socketId] || settlementResult?.holeCards || []}
          />
        );
      })}
    </div>
  );
}

// ── Avatar with timer ring ─────────────────────────────────────
function AvatarTimer({ player, deckId, plaqueSide, squidCount, squidAlign, isMe, posStyle, isCurrentTurn, posLabel, blindLabel, avatarIdx, timerInfo, countdown, isMyTurn, onExtendTime, bubble, onAvatarClick, actionBadge, raisePopup, theme, settlementResult, revealedCards }) {
  const CIRCUMFERENCE = 2 * Math.PI * 20;
  const duration = timerInfo?.duration || 20;
  const dashOffset = CIRCUMFERENCE * (1 - (isCurrentTurn && countdown > 0 ? countdown / duration : 0));
  const ringColor = countdown > duration * 0.5 ? '#4ade80' : countdown > duration * 0.25 ? '#facc15' : '#ef4444';
  const isLowTime = isCurrentTurn && countdown > 0 && countdown <= duration * 0.25;
  const isGrayed = player.disconnected || player.status === 'spectating';
  const isFolded = player.folded && player.status !== 'spectating';
  const isAllin = player.status === 'allin' && !isFolded;
  const sz = isMe ? 62 : 58;
  const hero = getPlayerHero(player);
  const avatarPositionLabel = posLabel === 'SB' || posLabel === 'BB' ? null : posLabel;

  const [avatarScale, setAvatarScale] = useState(1);
  const prevRaiseKeyRef = useRef(null);
  useEffect(() => {
    if (!raisePopup || raisePopup.key === prevRaiseKeyRef.current) return;
    prevRaiseKeyRef.current = raisePopup.key;
    setAvatarScale(1.55);
    setTimeout(() => setAvatarScale(1.25), 180);
    setTimeout(() => setAvatarScale(1), 520);
  }, [raisePopup]);

  const baseScale = isCurrentTurn ? 1.18 : 1;
  const effectiveScale = avatarScale > 1 ? avatarScale : baseScale;
  const settlementCardsVisible = !!settlementResult
    && revealedCards?.length > 0
    && revealedCards.every(c => c !== 'hidden');
  const settlementDelta = settlementResult?.delta ?? 0;
  const isSettlementWinner = settlementDelta > 0;

  return (
    <div style={posStyle} data-table-player data-plaque-side={plaqueSide} data-turn={isCurrentTurn || undefined}>
      <div style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5,
        opacity: isGrayed ? 0.32 : 1,
        filter: isGrayed ? 'grayscale(1)' : isCurrentTurn ? 'drop-shadow(0 0 10px rgba(212,175,55,0.85))' : 'none',
      }}>
        {!plaqueSide && <div className="game-room-player-stats">
          <span className="game-room-player-chips">{player.chips}</span>
          {player.bet > 0 && (
            <span className="game-room-player-bet">下注 {player.bet}</span>
          )}
          {isFolded && <span className="game-room-player-folded">弃牌</span>}
          {player.status === 'spectating' && <span className="game-room-player-state">观战</span>}
          {player.disconnected && player.status !== 'spectating' && <span className="game-room-player-state">断线</span>}
        </div>}

        {/* Avatar + ring */}
        <div style={{
          position: 'relative',
          width: sz,
          height: sz,
          '--player-overlay-offset': '8px',
        }}>
          {/* Floating popups above avatar */}
          {bubble && <SpeechBubble type={bubble.type} payload={bubble.payload} key={bubble.key} />}
          {raisePopup && <RaisePopup popup={raisePopup} theme={theme} key={raisePopup.key} />}
          {!bubble && !raisePopup && actionBadge && <ActionBadge badge={actionBadge} />}
          {isAllin && !actionBadge && !bubble && !raisePopup && <AllInBadge theme={theme} />}

          {plaqueSide && (
            <div className="landscape-player-plaque">
              <span className="landscape-player-title">
                <span aria-hidden="true">◆</span> {(player.heroId && (hero.badge || hero.title)) || '第 ' + (player.seatIndex + 1) + ' 席'}
              </span>
              <span className="landscape-player-name" title={playerDisplayName(player)}>{playerDisplayName(player)}</span>
              <span className="game-room-player-chips">{player.chips.toLocaleString()}</span>
              {!isFolded && !isMe && !settlementCardsVisible && player.holeCards?.length === 2 && (
                <span className="landscape-pocket-marker" aria-label="两张未亮底牌">
                  <Card card="hidden" size="pocket" deckId={deckId} />
                  <Card card="hidden" size="pocket" deckId={deckId} />
                </span>
              )}
              {(player.bet > 0 || isFolded || isGrayed) && (
                <span className="landscape-player-activity">
                  {player.disconnected ? '断线' : player.status === 'spectating' ? '观战' :
                    isFolded ? '弃牌' : '下注 ' + player.bet.toLocaleString()}
                </span>
              )}
            </div>
          )}

          <div
            data-player-avatar={player.socketId}
            data-player-nickname={player.nickname}
            role="button"
            tabIndex={0}
            aria-label={isMe ? "自己的表情" : "与" + playerDisplayName(player) + "互动"}
            onKeyDown={event => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onAvatarClick();
              }
            }}
            onClick={onAvatarClick}
            style={{
              width: sz, height: sz, borderRadius: '50%', overflow: 'hidden',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: isMe ? 22 : 18,
              background: isMe ? '#1e3a6e' : '#252525',
              border: `2.5px solid ${isCurrentTurn ? '#f0d060' : isMe ? '#3b82f6' : 'rgba(255,255,255,0.22)'}`,
              transform: `scale(${effectiveScale})`,
              transition: avatarScale > 1 ? 'transform 0.16s cubic-bezier(0.34,1.56,0.64,1)' : 'transform 0.2s ease',
              opacity: isFolded ? 0.38 : isMe ? 0.8 : 1,
              cursor: onAvatarClick ? 'pointer' : 'default',
              boxShadow: onAvatarClick ? '0 0 0 2px rgba(240,208,96,0.35)' : 'none',
            }}
          >
            <img
              src={hero.img}
              alt={hero.name}
              style={{ width: '100%', height: '100%', objectFit: 'cover', userSelect: 'none', pointerEvents: 'none' }}
            />
          </div>

          {isCurrentTurn && timerInfo && countdown > 0 && (
            <div style={{
              position: 'absolute', inset: -6, width: sz + 12, height: sz + 12,
              pointerEvents: 'none',
              animation: isLowTime && !plaqueSide ? 'pulse 0.5s infinite alternate' : 'none',
            }}>
              <svg viewBox="0 0 48 48" width={sz + 12} height={sz + 12}>
                <circle cx="24" cy="24" r="20" fill="none" stroke="rgba(255,255,255,0.13)" strokeWidth="3" />
                <circle
                  cx="24" cy="24" r="20" fill="none"
                  stroke={plaqueSide ? "#ffd978" : ringColor} strokeWidth="3.5"
                  strokeDasharray={CIRCUMFERENCE} strokeDashoffset={dashOffset}
                  strokeLinecap="round" transform="rotate(-90 24 24)"
                  style={{ transition: 'stroke-dashoffset 1s linear, stroke 0.5s ease' }}
                />
              </svg>
              {plaqueSide && <span className="landscape-turn-clock" aria-label={countdown + ' 秒'}>{countdown}</span>}
            </div>
          )}

          {plaqueSide && settlementCardsVisible && (
            <div className="landscape-revealed-cards" aria-label={playerDisplayName(player) + '亮牌'}>
              {revealedCards.map((card, i) => <Card key={i} card={card} size="sm" deckId={deckId} />)}
            </div>
          )}

          <SquidIcons count={squidCount} align={squidAlign} />
          {(avatarPositionLabel || blindLabel) && (
            <div className="game-room-avatar-badges">
              {avatarPositionLabel && (
                <span className="game-room-avatar-badge is-dealer">{avatarPositionLabel}</span>
              )}
              {blindLabel && (
                <span className={`game-room-avatar-badge is-${blindLabel.toLowerCase()}`}>
                  {blindLabel}
                </span>
              )}
            </div>
          )}
          {isSettlementWinner && settlementResult && (
            <div style={{
              position: 'absolute', bottom: sz + 2, left: '50%',
              transform: 'translateX(-50%)',
              fontSize: isMe ? 22 : 18, lineHeight: 1, pointerEvents: 'none', zIndex: 3,
              filter: 'drop-shadow(0 2px 6px rgba(255,215,0,0.9))',
              animation: 'crown-float 1.8s ease-in-out infinite',
            }}>👑</div>
          )}
        </div>

        {!plaqueSide && <div className="game-room-avatar-identity">
          {player.heroId && hero.badge && <span className="game-room-avatar-title">{hero.badge}</span>}
          <span className="game-room-avatar-name" title={playerDisplayName(player)}
            style={{ color: isFolded ? 'rgba(255,255,255,0.38)' : '#fff' }}>
            {playerDisplayName(player)}
          </span>
        </div>}

        {settlementResult && (
          <div style={{
            marginTop: 3,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 3,
            pointerEvents: 'none',
          }}>
            <div style={{
              color: isSettlementWinner ? '#4ade80' : settlementDelta < 0 ? '#f87171' : 'rgba(255,255,255,0.68)',
              fontSize: isMe ? 16 : 14,
              fontWeight: 900,
              textShadow: '0 2px 8px rgba(0,0,0,0.95)',
            }}>
              {settlementDelta > 0 ? `+${settlementDelta}` : settlementDelta}
            </div>
            {settlementCardsVisible && (
              <>
                {!plaqueSide && <div style={{ display: 'flex', gap: 3 }}>
                  {revealedCards.map((card, i) => (
                    <Card key={i} card={card} size={isMe ? 'md' : 'sm'} />
                  ))}
                </div>}
                {settlementResult.handName && (
                  <div style={{
                    color: '#f0d060',
                    fontSize: isMe ? 13 : 12,
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                    textShadow: '0 2px 8px rgba(0,0,0,0.95)',
                  }}>
                    {HAND_NAME_MAP[settlementResult.handName] || settlementResult.handName}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {SHOW_TIME_BANK_BUTTON && isMe && isMyTurn && isCurrentTurn && timerInfo?.hasTimeBank && countdown > 0 && (
          <button onClick={onExtendTime} style={{
            fontSize: 10, color: '#f0d060', border: '1px solid rgba(240,208,96,0.4)',
            background: 'rgba(0,0,0,0.55)', borderRadius: 6, padding: '2px 7px', cursor: 'pointer',
          }}>+时</button>
        )}
      </div>
    </div>
  );
}

// ── 行动徽章（弃牌/跟注/过牌/加注/all-in）──────────────────
const BADGE_STYLES = {
  fold:  { bg: 'rgba(239,68,68,0.92)',   label: '弃牌' },
  call:  { bg: 'rgba(34,197,94,0.92)',   label: (a) => `跟注 ${a.amount}` },
  check: { bg: 'rgba(107,114,128,0.92)', label: '过牌' },
  raise: { bg: 'rgba(59,130,246,0.92)',  label: (a) => `加注 ${a.amount}` },
  allin: { bg: 'rgba(240,208,96,0.95)',  label: 'ALL IN', color: '#000' },
};

function ActionBadge({ badge }) {
  const s = BADGE_STYLES[badge.action];
  if (!s) return null;
  const label = typeof s.label === 'function' ? s.label(badge) : s.label;
  return (
    <div style={{
      position: 'absolute', bottom: 'calc(100% + var(--player-overlay-offset, 8px))', left: '50%',
      transform: 'translateX(-50%)',
      background: s.bg, borderRadius: 10, padding: '3px 8px',
      fontSize: 11, fontWeight: 800, color: s.color || '#fff',
      whiteSpace: 'nowrap', zIndex: 55, pointerEvents: 'none',
      animation: 'taunt-pop 0.2s cubic-bezier(0.34,1.56,0.64,1) forwards, taunt-fade 1.5s linear forwards',
    }}>{label}</div>
  );
}

function RaisePopup({ popup, theme }) {
  const isAllin = popup.action === 'allin';
  return (
    <div style={{
      position: 'absolute', bottom: 'calc(100% + var(--player-overlay-offset, 8px))', left: '50%',
      zIndex: 57, pointerEvents: 'none',
      animation: 'raise-float-up 1.3s ease forwards',
    }}>
      <div style={{
        color: isAllin ? '#ffd700' : '#4ade80',
        fontWeight: 900,
        fontSize: isAllin ? 20 : 28,
        textShadow: isAllin
          ? '0 0 18px rgba(255,215,0,0.9), 0 0 6px rgba(255,100,0,0.7), 0 2px 4px rgba(0,0,0,1)'
          : '0 0 18px rgba(74,222,128,0.9), 0 2px 4px rgba(0,0,0,1)',
        whiteSpace: 'nowrap',
        letterSpacing: isAllin ? 2 : 0,
        transform: 'translateX(-50%)',
        display: 'block',
      }}>
        {isAllin ? '💥 ALL-IN!' : `+${popup.amount}`}
      </div>
    </div>
  );
}

function AllInBadge({ theme }) {
  return (
    <div style={{
      position: 'absolute', bottom: 'calc(100% + var(--player-overlay-offset, 8px))', left: '50%',
      zIndex: 56, pointerEvents: 'none',
    }}>
      <div style={{
        fontSize: 11, fontWeight: 900,
        color: '#fff',
        background: 'linear-gradient(90deg, #ff4444 0%, #ff9900 33%, #ff44ff 66%, #ff4444 100%)',
        backgroundSize: '200% 100%',
        padding: '2px 7px',
        borderRadius: 6,
        border: '1px solid rgba(255,255,255,0.4)',
        boxShadow: '0 0 8px rgba(255,100,0,0.6)',
        whiteSpace: 'nowrap',
        letterSpacing: 1,
        transform: 'translateX(-50%)',
        display: 'block',
        animation: 'allin-wobble 0.65s ease-in-out infinite',
      }}>{'✦ ALL-IN ✦'}</div>
    </div>
  );
}

// ── Scoreboard overlay ─────────────────────────────────────────
function Scoreboard({ room, mySocketId, onClose, theme }) {
  const sorted = [...room.players].sort((a, b) => b.chips - a.chips);
  return (
    <div style={{
      position: 'absolute', inset: 0, zIndex: 50, background: 'rgba(0,0,0,0.86)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
    }} onClick={onClose}>
      <div style={{
        background: '#1a2f4a', borderRadius: 20, padding: 20,
        border: '1px solid rgba(240,208,96,0.28)', width: '100%', maxWidth: 340,
        maxHeight: '80vh', overflow: 'auto',
      }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <h3 style={{ color: '#f0d060', fontWeight: 700, fontSize: 18, margin: 0 }}>📊 {'记分牌'}</h3>
          <button onClick={onClose} style={{ color: 'rgba(255,255,255,0.45)', background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', lineHeight: 1 }}>×</button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          {sorted.map((p, rank) => {
            const totalProfit = p.chips - room.settings.initialChips - (p.rebuyCount || 0) * room.settings.initialChips;
            return (
              <div key={p.socketId} style={{
                borderRadius: 13, padding: '10px 14px',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                background: p.socketId === mySocketId ? 'rgba(59,130,246,0.22)' : 'rgba(255,255,255,0.08)',
                border: `1px solid ${p.socketId === mySocketId ? 'rgba(59,130,246,0.4)' : 'rgba(255,255,255,0.12)'}`,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span style={{ fontWeight: 700, color: rank === 0 ? '#f0d060' : 'rgba(255,255,255,0.35)', fontSize: 14, flexShrink: 0 }}>#{rank + 1}</span>
                  <img src={getPlayerHero(p).img} alt="" style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{playerDisplayName(p)}</div>
                    {p.stats?.handsPlayed > 0 && (
                      <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.38)' }}>
                        {p.stats.wins}胜/{p.stats.handsPlayed}局 · 胜率{Math.round(p.stats.wins / p.stats.handsPlayed * 100)}%
                      </div>
                    )}
                  </div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div style={{ color: '#f0d060', fontWeight: 700, fontSize: 15 }}>{p.chips}</div>
                  {totalProfit !== 0 && <div style={{ fontSize: 11, color: totalProfit > 0 ? '#4ade80' : '#f87171' }}>{totalProfit > 0 ? `+${totalProfit}` : totalProfit}</div>}
                  {(p.rebuyCount || 0) > 0 && <div style={{ fontSize: 10, color: '#fb923c' }}>补{p.rebuyCount}次</div>}
                </div>
              </div>
            );
          })}
        </div>
        <div style={{ marginTop: 14, color: 'rgba(255,255,255,0.22)', fontSize: 11, textAlign: 'center' }}>
          大盲 {(room.settings?.smallBlind || 0) * 2} | 局#{(room.dealerIndex ?? 0) + 1}
        </div>
      </div>
    </div>
  );
}

// ── Settlement overlay ─────────────────────────────────────────
const SETTLEMENT_DURATION = 30;

const READY_STATUS_ICON = { ready: '✅', queued: '🪑', spectating: '👁', pending: '⏳' };

const ACTION_LOG_LABELS = { fold: '弃牌', call: '跟注', check: '过牌', raise: '加注', allin: '全下' };
const PHASE_ORDER = ['preflop', 'flop', 'turn', 'river'];

function SettlementControls({
  settlementData, room, mySocketId, settlementCountdown,
  cardReveals, onRevealCards, onReady, onSpectate, onJoinNextHand,
}) {
  const me = room?.players?.find(p => p.socketId === mySocketId);
  const myReadyStatus = me?.readyStatus || 'pending';
  const myHoleCards = me?.holeCards ?? [];
  const hasRevealed = !!cardReveals[mySocketId];
  const canReveal = myHoleCards.length > 0 && !hasRevealed;
  const winners = settlementData?.results?.filter(r => r.delta > 0) || [];
  const winnerText = winners.length > 0
    ? winners.map(w => `${w.nickname} +${w.delta}`).join(' / ')
    : '等待结算';

  const btnBase = {
    flex: '1 1 0',
    minWidth: 0,
    height: 46,
    borderRadius: 12,
    cursor: 'pointer',
    fontWeight: 800,
    fontSize: 14,
  };

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 7 }}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        minHeight: 16,
      }}>
        <div style={{
          color: '#f0d060',
          fontSize: 12,
          fontWeight: 800,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}>
          本局结算 · {winnerText}
        </div>
        {settlementCountdown > 0 && (
          <div style={{ color: 'rgba(255,255,255,0.62)', fontSize: 12, flexShrink: 0 }}>
            {settlementCountdown}s
          </div>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        {canReveal && (
          <button
            onClick={onRevealCards}
            style={{
              ...btnBase,
              border: '1px solid rgba(240,208,96,0.42)',
              background: 'rgba(240,208,96,0.13)',
              color: '#f0d060',
            }}
          >秀牌</button>
        )}
        {myHoleCards.length > 0 && hasRevealed && (
          <div style={{
            ...btnBase,
            cursor: 'default',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid rgba(240,208,96,0.18)',
            background: 'rgba(240,208,96,0.06)',
            color: 'rgba(240,208,96,0.75)',
          }}>已秀牌</div>
        )}
        {myReadyStatus === 'pending' && (
          <>
            <button
              onClick={onReady}
              style={{
                ...btnBase,
                border: 'none',
                background: 'linear-gradient(135deg,#14532d,#166534)',
                color: '#fff',
              }}
            >准备</button>
            <button
              onClick={onSpectate}
              style={{
                ...btnBase,
                border: '1px solid rgba(255,255,255,0.2)',
                background: 'rgba(255,255,255,0.08)',
                color: 'rgba(255,255,255,0.82)',
              }}
            >观战</button>
          </>
        )}
        {myReadyStatus === 'ready' && (
          <div style={{
            ...btnBase,
            cursor: 'default',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid rgba(34,197,94,0.3)',
            background: 'rgba(34,197,94,0.12)',
            color: '#4ade80',
          }}>已准备</div>
        )}
        {myReadyStatus === 'spectating' && (
          <button
            onClick={onJoinNextHand}
            style={{
              ...btnBase,
              border: '1px solid rgba(240,208,96,0.35)',
              background: 'rgba(240,208,96,0.14)',
              color: '#f0d060',
            }}
          >下局参与</button>
        )}
        {myReadyStatus === 'queued' && (
          <div style={{
            ...btnBase,
            cursor: 'default',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid rgba(240,208,96,0.25)',
            background: 'rgba(240,208,96,0.1)',
            color: '#fbbf24',
          }}>下局将参与</div>
        )}
      </div>

      {settlementCountdown > 0 && (
        <div style={{ height: 3, borderRadius: 4, overflow: 'hidden', background: 'rgba(255,255,255,0.12)' }}>
          <div style={{
            height: '100%',
            width: `${(settlementCountdown / SETTLEMENT_DURATION) * 100}%`,
            background: '#f0d060',
            transition: 'width 1s linear',
          }} />
        </div>
      )}
    </div>
  );
}

function formatLogEntry(entry) {
  const label = ACTION_LOG_LABELS[entry.action] || entry.action;
  if (entry.action === 'fold' || entry.action === 'check') return `${entry.nickname} ${label}`;
  return `${entry.nickname} ${label} ${entry.amount}`;
}

function SettlementScreen({
  settlementData, room, mySocketId, settlementCountdown,
  cardReveals, onRevealCards, onReady, onSpectate, onJoinNextHand,
  theme, phaseLabelMap,
}) {
  const phaseLabel = (phase) => phaseLabelMap?.[phase] || PHASE_LABELS[phase];
  const { results = [], actionLog = [], potBreakdown = [] } = settlementData || {};
  const me = room?.players?.find(p => p.socketId === mySocketId);
  const myReadyStatus = me?.readyStatus || 'pending';
  const hasRevealed = !!cardReveals[mySocketId];
  const myHoleCards = me?.holeCards ?? [];
  const canReveal = myHoleCards.length > 0 && !hasRevealed;

  return (
    <div style={{
      position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 40,
      display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
      padding: '0 12px 12px', pointerEvents: 'none',
    }}>
      <div style={{
        background: 'rgba(18,30,48,0.96)', borderRadius: 14, padding: 14,
        border: '1px solid rgba(240,208,96,0.28)', width: '100%',
        maxWidth: 560, maxHeight: '62vh', overflow: 'auto',
        display: 'flex', flexDirection: 'column', gap: 10,
        boxShadow: '0 12px 36px rgba(0,0,0,0.45)',
        pointerEvents: 'auto',
      }}>

        {/* Title + live countdown */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h2 style={{ color: '#f0d060', fontWeight: 700, fontSize: 19, margin: 0 }}>🃏 {'本局结算'}</h2>
          {settlementCountdown > 0 && (
            <span style={{ color: 'rgba(255,255,255,0.38)', fontSize: 13 }}>⏱ {settlementCountdown}s</span>
          )}
        </div>

        {/* Community cards */}
        {room.communityCards?.length > 0 && (
          <div style={{ display: 'flex', gap: 5, justifyContent: 'center', flexWrap: 'wrap' }}>
            {room.communityCards.map((card, i) => (
              <Card key={i} card={card} size="sm" />
            ))}
          </div>
        )}

        {/* Results list */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          {results.map(r => {
            const player = room.players.find(p => p.socketId === r.socketId);
            const revealedCards = cardReveals[r.socketId] || r.holeCards || [];
            // Only display cards if ALL are real (no 'hidden' placeholder)
            const cardsVisible = revealedCards.length > 0 && revealedCards.every(c => c !== 'hidden');
            const isWinner = r.delta > 0;
            const readyStatus = player?.readyStatus || 'pending';
            const isDisconnected = player?.disconnected;

            return (
              <div key={r.socketId} style={{
                borderRadius: 14, padding: '9px 11px',
                background: isWinner ? 'rgba(34,197,94,0.16)' : 'rgba(255,255,255,0.07)',
                border: `1px solid ${isWinner ? 'rgba(34,197,94,0.36)' : 'rgba(255,255,255,0.12)'}`,
              }}>
                {/* Row 1: avatar, name, delta, readyStatus */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div style={{ position: 'relative', flexShrink: 0 }}>
                    <img src={(player ? getPlayerHero(player) : HEROES[0]).img} alt="" style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover' }} />
                    {isWinner && <span style={{ position: 'absolute', top: -8, left: '50%', transform: 'translateX(-50%)', fontSize: 14 }}>👑</span>}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {r.nickname}{r.socketId === mySocketId ? ' (我)' : ''}
                      {isDisconnected && <span style={{ color: '#f87171', fontSize: 10, marginLeft: 5 }}>断线</span>}
                    </div>
                    {cardsVisible && r.handName && (
                      <div style={{ fontSize: 11, color: '#f0d060', fontWeight: 600 }}>
                        {HAND_NAME_MAP[r.handName] || r.handName}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2, flexShrink: 0 }}>
                    <span style={{ fontWeight: 700, fontSize: 14, color: isWinner ? '#4ade80' : '#f87171' }}>
                      {r.delta > 0 ? `+${r.delta}` : r.delta}
                    </span>
                    <span style={{ fontSize: 14 }} title={readyStatus}>
                      {READY_STATUS_ICON[readyStatus] || '⏳'}
                    </span>
                  </div>
                </div>

                {/* Row 2: hole cards (only when visible) */}
                {cardsVisible && (
                  <div style={{ display: 'flex', gap: 4, marginTop: 7, paddingLeft: 27 }}>
                    {revealedCards.map((card, i) => (
                      <Card key={i} card={card} size="sm" />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Pot breakdown (main pot + side pots) */}
        {potBreakdown.length > 1 && (
          <div style={{
            background: 'rgba(0,0,0,0.22)', borderRadius: 10, padding: '7px 12px',
            display: 'flex', flexDirection: 'column', gap: 3,
          }}>
            {potBreakdown.map((pot, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span style={{ color: 'rgba(255,255,255,0.45)' }}>{i === 0 ? '主池' : `边池${i}`}</span>
                <span style={{ color: '#f0d060', fontWeight: 600 }}>
                  {pot.amount} → {pot.winners.join(' & ')}
                </span>
              </div>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {canReveal && (
            <button
              onClick={onRevealCards}
              style={{
                flex: '1 1 110px', padding: '10px 0', borderRadius: 12,
                border: '1px solid rgba(240,208,96,0.35)', background: 'rgba(240,208,96,0.08)',
                color: '#f0d060', fontWeight: 700, fontSize: 14, cursor: 'pointer',
              }}
            >秀牌</button>
          )}
          {myHoleCards.length > 0 && hasRevealed && (
            <div style={{
              flex: '1 1 110px', padding: '10px 0', borderRadius: 12, textAlign: 'center',
              background: 'rgba(240,208,96,0.06)', border: '1px solid rgba(240,208,96,0.18)',
              color: 'rgba(240,208,96,0.72)', fontWeight: 600, fontSize: 14,
            }}>已秀牌</div>
          )}
          {myReadyStatus === 'pending' && (
            <>
              <button
                onClick={onReady}
                style={{
                  flex: '1 1 110px', padding: '10px 0', borderRadius: 12, border: 'none', cursor: 'pointer',
                  background: 'linear-gradient(135deg,#14532d,#166534)', color: '#fff',
                  fontWeight: 700, fontSize: 14,
                }}
              >准备</button>
              <button
                onClick={onSpectate}
                style={{
                  flex: '1 1 110px', padding: '10px 0', borderRadius: 12, cursor: 'pointer',
                  background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.2)',
                  color: 'rgba(255,255,255,0.74)', fontWeight: 600, fontSize: 14,
                }}
              >观战</button>
            </>
          )}
          {myReadyStatus === 'ready' && (
            <div style={{
              flex: '1 1 220px', padding: '10px 0', borderRadius: 12, textAlign: 'center',
              background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.3)',
              color: '#4ade80', fontWeight: 600, fontSize: 14,
            }}>已准备，等待其他玩家...</div>
          )}
          {myReadyStatus === 'spectating' && (
            <button
              onClick={onJoinNextHand}
              style={{
                flex: '1 1 220px', padding: '10px 0', borderRadius: 12, cursor: 'pointer',
                background: 'rgba(240,208,96,0.14)', border: '1px solid rgba(240,208,96,0.35)',
                color: '#f0d060', fontWeight: 700, fontSize: 14,
              }}
            >下局参与</button>
          )}
          {myReadyStatus === 'queued' && (
            <div style={{
              flex: '1 1 220px', padding: '10px 0', borderRadius: 12, textAlign: 'center',
              background: 'rgba(240,208,96,0.1)', border: '1px solid rgba(240,208,96,0.25)',
              color: '#fbbf24', fontWeight: 600, fontSize: 14,
            }}>下局将参与</div>
          )}
        </div>

        {/* Action log grouped by street */}
        {actionLog.length > 0 && (() => {
          const grouped = {};
          for (const entry of actionLog) {
            if (!grouped[entry.phase]) grouped[entry.phase] = [];
            grouped[entry.phase].push(entry);
          }
          const phasesWithActions = PHASE_ORDER.filter(p => grouped[p]?.length > 0);
          if (phasesWithActions.length === 0) return null;
          return (
            <div style={{
              background: 'rgba(0,0,0,0.28)', borderRadius: 12, padding: '9px 12px',
              display: 'flex', flexDirection: 'column', gap: 4,
            }}>
              <div style={{ color: 'rgba(255,255,255,0.38)', fontSize: 11, marginBottom: 2 }}>📋 本局行动</div>
              {phasesWithActions.map(phase => (
                <div key={phase} style={{ display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <span style={{ color: '#fbbf24', fontSize: 11, fontWeight: 600, flexShrink: 0 }}>
                    [{phaseLabel(phase)}]
                  </span>
                  <span style={{ color: 'rgba(255,255,255,0.65)', fontSize: 11, lineHeight: 1.5 }}>
                    {grouped[phase].map(formatLogEntry).join(' · ')}
                  </span>
                </div>
              ))}
            </div>
          );
        })()}

        {/* Countdown progress bar */}
        {settlementCountdown > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ height: 3, background: 'rgba(0,0,0,0.3)', borderRadius: 4, overflow: 'hidden' }}>
              <div style={{
                height: '100%', background: '#f0d060', transition: 'width 1s linear',
                width: `${(settlementCountdown / SETTLEMENT_DURATION) * 100}%`,
              }} />
            </div>
            <p style={{ color: 'rgba(255,255,255,0.28)', fontSize: 11, textAlign: 'center', margin: 0 }}>
              {settlementCountdown}s 后未操作自动进入观战
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Waiting room overlay ───────────────────────────────────────
function WaitingRoom({ room, isHost, mySocketId, roomId, theme, onOtherAvatarClick }) {
  const [showHeroPicker, setShowHeroPicker] = useState(false);
  const [heroTakenMsg, setHeroTakenMsg] = useState(false);
  const [shareFeedback, setShareFeedback] = useState('');
  const shareFeedbackTimerRef = useRef(null);
  const me = room.players.find(p => p.socketId === mySocketId);
  const myHero = me?.heroId ? HEROES.find(h => h.id === me.heroId) : null;

  const showShareFeedback = (text) => {
    if (shareFeedbackTimerRef.current) clearTimeout(shareFeedbackTimerRef.current);
    setShareFeedback(text);
    shareFeedbackTimerRef.current = setTimeout(() => {
      shareFeedbackTimerRef.current = null;
      setShareFeedback('');
    }, 2600);
  };

  const copyToClipboard = async (text) => {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    textarea.remove();
    if (!copied) throw new Error('COPY_FAILED');
  };

  const handleCopyRoomId = async () => {
    try {
      await copyToClipboard(room.roomId);
      showShareFeedback('房间号已复制');
    } catch {
      showShareFeedback('复制失败，请长按房间号复制');
    }
  };

  const handleSystemShare = async () => {
    const inviteText = `加入我的德州扑克房间，房间号：${room.roomId}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: `德州扑克房间 ${room.roomId}`,
          text: inviteText,
          url: window.location.href,
        });
        showShareFeedback('邀请已分享');
        return;
      }

      await copyToClipboard(`${inviteText}\n${window.location.href}`);
      showShareFeedback('当前浏览器不支持系统分享，邀请链接已复制');
    } catch (error) {
      if (error?.name !== 'AbortError') showShareFeedback('分享失败，请稍后重试');
    }
  };

  useEffect(() => {
    const onHeroError = ({ code }) => {
      if (code === 'HERO_TAKEN') {
        localStorage.removeItem('poker_hero');
        setHeroTakenMsg(true);
        setShowHeroPicker(true);
      }
    };
    socket.on('heroError', onHeroError);
    return () => socket.off('heroError', onHeroError);
  }, []);

  useEffect(() => () => {
    if (shareFeedbackTimerRef.current) clearTimeout(shareFeedbackTimerRef.current);
  }, []);

  return (
    <div className="waiting-room-overlay">
      <div className="waiting-room-panel">
        <div style={{ textAlign: 'center', marginBottom: 12 }}>
          <p style={{ color: 'rgba(240,208,96,0.5)', fontSize: 13, margin: '0 0 6px' }}>分享房间号给朋友</p>
          <p style={{ color: '#f0d060', fontSize: 40, fontWeight: 700, fontFamily: 'monospace', letterSpacing: '0.2em', margin: 0 }}>{room.roomId}</p>
        </div>

        <div className="waiting-room-share-actions">
          <button type="button" onClick={handleCopyRoomId} className="waiting-room-share-button">
            <span className="waiting-room-share-icon" aria-hidden="true">⧉</span>
            复制房间号
          </button>
          <button type="button" onClick={handleSystemShare} className="waiting-room-share-button">
            <span className="waiting-room-share-icon" aria-hidden="true">↗</span>
            系统分享
          </button>
        </div>
        <div className="waiting-room-share-feedback" role="status" aria-live="polite">
          {shareFeedback}
        </div>

        {/* Hero selection button */}
        {heroTakenMsg && !myHero && (
          <div style={{
            color: '#f87171', fontSize: 12, textAlign: 'center',
            background: 'rgba(248,113,113,0.1)', borderRadius: 8,
            padding: '5px 10px', marginBottom: 8,
          }}>⚠️ 该英雄已被房间内其他玩家选择，请重新选择</div>
        )}
        <button
          onClick={() => { setShowHeroPicker(true); setHeroTakenMsg(false); }}
          style={{
            width: '100%', padding: '10px 0', borderRadius: 12, cursor: 'pointer',
            background: myHero ? 'rgba(240,208,96,0.15)' : heroTakenMsg ? 'rgba(248,113,113,0.14)' : 'rgba(59,130,246,0.18)',
            border: `1.5px solid ${myHero ? 'rgba(240,208,96,0.5)' : heroTakenMsg ? 'rgba(248,113,113,0.5)' : 'rgba(59,130,246,0.45)'}`,
            color: myHero ? '#f0d060' : heroTakenMsg ? '#f87171' : '#93c5fd',
            fontWeight: 700, fontSize: 14, marginBottom: 14,
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          }}
        >
          {myHero ? (
            <>
              <img src={myHero.img} style={{ width: 22, height: 22, borderRadius: '50%', objectFit: 'cover' }} alt="" />
              {myHero.name} · 更换{'英雄'}
            </>
          ) : `🦸 ${heroTakenMsg ? '英雄已被占用，重新选择' : '选择你的英雄'}`}
        </button>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 18 }}>
          {room.players.map(p => {
            const hero = getPlayerHero(p);
            return (
              <div key={p.socketId} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                background: 'rgba(255,255,255,0.04)', borderRadius: 14, padding: '10px 14px',
                border: '1px solid rgba(255,255,255,0.06)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button type="button" data-player-avatar={p.socketId} disabled={p.socketId === mySocketId}
                    aria-label={playerDisplayName(p)} onClick={() => onOtherAvatarClick(p.socketId)}
                    style={{ padding: 0, border: 0, background: "none", flexShrink: 0 }}>
                    <img src={hero.img} alt="" style={{ width: 34, height: 34, borderRadius: "50%", objectFit: "cover" }} />
                  </button>
                  <div>
                    <div style={{ fontSize: 14 }}>
                      {playerDisplayName(p)}
                      {p.socketId === mySocketId && <span style={{ color: '#f0d060', fontSize: 11 }}> (我)</span>}
                    </div>
                    <div style={{ fontSize: 11, color: p.heroId ? '#f0d060' : 'rgba(255,255,255,0.28)' }}>
                      {p.heroId ? p.nickname : hero.name + ' (随机)'}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ color: 'rgba(240,208,96,0.55)', fontSize: 12 }}>{p.chips}</span>
                  {p.socketId === room.hostSocketId && <span style={{ fontSize: 11, color: '#f0d060', background: 'rgba(240,208,96,0.14)', padding: '2px 8px', borderRadius: 8 }}>房主</span>}
                </div>
              </div>
            );
          })}
        </div>

        <div style={{
          display: 'grid', gridTemplateColumns: '1fr 1fr 1fr',
          background: 'rgba(255,255,255,0.04)', borderRadius: 14, padding: 12, marginBottom: 16,
          textAlign: 'center',
        }}>
          {[['小盲', room.settings.smallBlind], ['大盲', room.settings.smallBlind * 2], ['初始筹码', room.settings.initialChips]].map(([label, val]) => (
            <div key={label}>
              <div style={{ color: 'rgba(255,255,255,0.4)', fontSize: 11, marginBottom: 2 }}>{label}</div>
              <div style={{ color: '#f0d060', fontWeight: 700, fontSize: 16 }}>{val}</div>
            </div>
          ))}
        </div>

        {isHost ? (
          <button
            onClick={() => socket.emit('startGame', { roomId })}
            disabled={room.players.length < 2}
            style={{
              width: '100%', padding: '16px 0', borderRadius: 16, border: 'none', cursor: 'pointer',
              background: room.players.length < 2 ? 'rgba(240,208,96,0.25)' : 'linear-gradient(135deg,#c8950a,#f0d060)',
              color: '#0a0f1a', fontWeight: 700, fontSize: 16,
              opacity: room.players.length < 2 ? 0.55 : 1,
            }}
          >
            {room.players.length < 2 ? `等待更多玩家 (${room.players.length}/2)` : '开始游戏'}
          </button>
        ) : (
          <div style={{ textAlign: 'center', color: 'rgba(255,255,255,0.38)', fontSize: 14, padding: '10px 0' }}>
            {'等待房主开始游戏...'}
          </div>
        )}
      </div>

      {showHeroPicker && (
        <HeroPicker
          players={room.players}
          mySocketId={mySocketId}
          myHeroId={me?.heroId}
          onSelect={(heroId) => {
            socket.emit('selectHero', { roomId, heroId });
            setShowHeroPicker(false);
          }}
          onClose={() => setShowHeroPicker(false)}
          theme={theme}
        />
      )}
    </div>
  );
}

// ── 英雄选择器 ────────────────────────────────────────────────
function HeroPicker({ players, mySocketId, myHeroId, onSelect, onClose, theme }) {
  const claimedByOthers = new Set(
    players.filter(p => p.heroId && p.socketId !== mySocketId).map(p => p.heroId)
  );
  const SEASON_COLORS = { S1: '#f0d060', S2: '#a78bfa' };

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 60, background: 'rgba(0,0,0,0.92)' }} onClick={onClose}>
      <div style={{
        position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
        display: 'flex', flexDirection: 'column',
        margin: '24px 16px',
        background: '#111c30', borderRadius: 22,
        border: '1px solid rgba(240,208,96,0.22)',
        overflow: 'hidden',
      }} onClick={e => e.stopPropagation()}>

        {/* 固定标题栏 */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '16px 20px 12px', flexShrink: 0,
          borderBottom: '1px solid rgba(255,255,255,0.07)',
        }}>
          <h3 style={{ color: '#f0d060', fontWeight: 700, fontSize: 18, margin: 0 }}>🦸 {'选择你的英雄'}</h3>
          <button onClick={onClose} style={{ color: 'rgba(255,255,255,0.45)', background: 'none', border: 'none', fontSize: 24, cursor: 'pointer', lineHeight: 1, padding: 0 }}>×</button>
        </div>

        {/* 可滚动内容区 */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px 16px' }}>
          {HERO_SEASONS.map(({ season, heroes }) => (
            <div key={season} style={{ marginBottom: 18 }}>
              {/* 赛季标题 */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <span style={{
                  background: SEASON_COLORS[season] || '#f0d060',
                  color: '#0a0f1a', fontWeight: 900, fontSize: 11,
                  padding: '2px 10px', borderRadius: 8,
                }}>{season}</span>
                <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.08)' }} />
              </div>

              {/* S1: 每行一张大卡片 */}
              {season === 'S1' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {heroes.map(hero => {
                    const isTaken = claimedByOthers.has(hero.id);
                    const isSelected = hero.id === myHeroId;
                    const ts = TITLE_TYPE_STYLE[hero.titleType] || { bg: '#374151', color: '#fff' };
                    return (
                      <button
                        key={hero.id}
                        onClick={() => !isTaken && onSelect(hero.id)}
                        disabled={isTaken}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 14,
                          background: isSelected ? 'rgba(240,208,96,0.12)' : 'rgba(255,255,255,0.04)',
                          border: `1.5px solid ${isSelected ? '#f0d060' : isTaken ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.1)'}`,
                          borderRadius: 16, padding: '10px 14px',
                          cursor: isTaken ? 'not-allowed' : 'pointer',
                          opacity: isTaken ? 0.35 : 1,
                          textAlign: 'left', width: '100%',
                        }}
                      >
                        {/* 大头像 */}
                        <div style={{ position: 'relative', flexShrink: 0 }}>
                          <img src={hero.img} alt={hero.name} style={{
                            width: 68, height: 68, borderRadius: '50%', objectFit: 'cover',
                            border: `2.5px solid ${isSelected ? '#f0d060' : isTaken ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.2)'}`,
                          }} />
                          {isTaken && (
                            <div style={{
                              position: 'absolute', inset: 0, borderRadius: '50%',
                              background: 'rgba(0,0,0,0.6)',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              fontSize: 12, color: '#f87171', fontWeight: 700,
                            }}>已选</div>
                          )}
                          {isSelected && (
                            <div style={{
                              position: 'absolute', bottom: 0, right: 0,
                              width: 20, height: 20, borderRadius: '50%',
                              background: '#f0d060', color: '#000',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              fontSize: 12, fontWeight: 900, border: '2px solid #111c30',
                            }}>✓</div>
                          )}
                        </div>

                        {/* 文字信息 */}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                            <span style={{ color: isSelected ? '#f0d060' : '#fff', fontWeight: 700, fontSize: 15 }}>{hero.name}</span>
                            {hero.title && <span style={{ color: 'rgba(255,255,255,0.55)', fontWeight: 800, fontSize: 14 }}>{hero.title}</span>}
                            {hero.titleType && (
                              <span style={{
                                background: ts.bg, color: ts.color,
                                fontSize: 10, fontWeight: 700,
                                padding: '1px 6px', borderRadius: 6, flexShrink: 0,
                              }}>{hero.titleType}</span>
                            )}
                          </div>
                          {hero.desc && (
                            <div style={{ color: 'rgba(255,255,255,0.4)', fontSize: 12, lineHeight: 1.5 }}>{hero.desc}</div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                /* S2: 3列小格子 */
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10 }}>
                  {heroes.map(hero => {
                    const isTaken = claimedByOthers.has(hero.id);
                    const isSelected = hero.id === myHeroId;
                    return (
                      <button
                        key={hero.id}
                        onClick={() => !isTaken && onSelect(hero.id)}
                        disabled={isTaken}
                        style={{
                          background: isSelected ? 'rgba(167,139,250,0.18)' : 'rgba(255,255,255,0.06)',
                          border: `2px solid ${isSelected ? '#a78bfa' : isTaken ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.15)'}`,
                          borderRadius: 14, padding: '10px 4px',
                          cursor: isTaken ? 'not-allowed' : 'pointer',
                          opacity: isTaken ? 0.32 : 1,
                          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                        }}
                      >
                        <div style={{ position: 'relative', width: 62, height: 62 }}>
                          <img src={hero.img} alt={hero.name} style={{
                            width: 62, height: 62, borderRadius: '50%', objectFit: 'cover',
                            border: `2.5px solid ${isSelected ? '#a78bfa' : 'transparent'}`,
                          }} />
                          {isTaken && (
                            <div style={{
                              position: 'absolute', inset: 0, borderRadius: '50%',
                              background: 'rgba(0,0,0,0.55)',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              fontSize: 11, color: '#f87171', fontWeight: 700,
                            }}>已选</div>
                          )}
                          {isSelected && (
                            <div style={{
                              position: 'absolute', bottom: -2, right: -2,
                              width: 18, height: 18, borderRadius: '50%',
                              background: '#a78bfa', color: '#000',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              fontSize: 11, fontWeight: 900,
                            }}>✓</div>
                          )}
                        </div>
                        <span style={{ color: isSelected ? '#a78bfa' : '#e2e8f0', fontSize: 12, fontWeight: 600 }}>{hero.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}

          <p style={{ color: 'rgba(255,255,255,0.2)', fontSize: 11, textAlign: 'center', margin: '4px 0 0' }}>
            未选择则随机分配 · 进入游戏后名字以房间昵称为准
          </p>
        </div>
      </div>
    </div>
  );
}

// ── 获胜弹窗 ───────────────────────────────────────────────────
function WinnerPopup({ settlementData }) {
  const [visible, setVisible] = useState(false);
  const prevKeyRef = useRef(null);

  useEffect(() => {
    if (!settlementData) { setVisible(false); prevKeyRef.current = null; return; }
    const key = settlementData.results?.map(r => r.socketId).join(',') || '';
    if (key === prevKeyRef.current) return;
    prevKeyRef.current = key;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 1500);
    return () => clearTimeout(t);
  }, [settlementData]);

  if (!visible) return null;
  const winners = settlementData?.results?.filter(r => r.delta > 0) || [];
  if (winners.length === 0) return null;

  return (
    <div
      onClick={() => setVisible(false)}
      style={{
        position: 'absolute', inset: 0, zIndex: 55,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        cursor: 'pointer',
        background: 'rgba(0,0,0,0.28)',
      }}>
      <div style={{
        background: 'rgba(4,8,20,0.96)',
        border: '2px solid rgba(240,208,96,0.6)',
        borderRadius: 24, padding: '26px 44px',
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
        animation: 'winner-pop 0.45s cubic-bezier(0.34,1.56,0.64,1) forwards',
        boxShadow: '0 0 80px rgba(240,208,96,0.22), 0 8px 40px rgba(0,0,0,0.85)',
      }}>
        <div style={{ fontSize: 52, lineHeight: 1 }}>🏆</div>
        {winners.map(w => (
          <div key={w.socketId} style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 26, fontWeight: 900, color: '#f0d060', textShadow: '0 0 20px rgba(240,208,96,0.55)' }}>
              {w.nickname}
            </div>
            <div style={{ fontSize: 34, fontWeight: 900, color: '#4ade80', textShadow: '0 0 16px rgba(74,222,128,0.65)', marginTop: 4 }}>
              +{w.delta}
            </div>
            {w.handName && (
              <div style={{ fontSize: 14, color: 'rgba(240,208,96,0.75)', marginTop: 6, fontWeight: 600 }}>
                {HAND_NAME_MAP[w.handName] || w.handName}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── 嘲讽气泡（浮在头像上方）──────────────────────────────────
function SpeechBubble({ type, payload }) {
  return (
    <div style={{
      position: 'absolute',
      bottom: 'calc(100% + var(--player-overlay-offset, 8px))',
      left: '50%',
      zIndex: 50,
      pointerEvents: 'none',
      animation: 'taunt-pop 0.3s cubic-bezier(0.34,1.56,0.64,1) forwards, taunt-fade 3.5s linear forwards',
      transformOrigin: 'bottom center',
    }}>
      <div style={{
        position: 'relative',
        background: type === 'emoji' ? 'rgba(8,12,28,0.88)' : 'rgba(8,12,28,0.92)',
        border: '2px solid rgba(240,208,96,0.6)',
        borderRadius: 18,
        padding: type === 'emoji' ? '8px 12px' : '10px 14px',
        boxShadow: '0 6px 24px rgba(0,0,0,0.7), 0 0 0 1px rgba(240,208,96,0.15)',
        width: type === 'emoji' ? 'auto' : 200,
        maxWidth: type === 'emoji' ? 120 : 220,
        textAlign: 'center',
        transform: 'translateX(-50%)',
      }}>
        {type === 'emoji'
          ? <span style={{ fontSize: 80, lineHeight: 1.05, display: 'block', userSelect: 'none' }}>{payload}</span>
          : <span style={{ color: '#fde68a', fontSize: 14, fontWeight: 700, lineHeight: 1.6, display: 'block', wordBreak: 'break-all', whiteSpace: 'normal', textAlign: 'left' }}>{payload}</span>
        }
        {/* 气泡尾巴 - 外边框 */}
        <div style={{
          position: 'absolute', bottom: -12, left: '50%', transform: 'translateX(-50%)',
          width: 0, height: 0,
          borderLeft: '10px solid transparent',
          borderRight: '10px solid transparent',
          borderTop: '12px solid rgba(240,208,96,0.6)',
        }} />
        {/* 气泡尾巴 - 填充 */}
        <div style={{
          position: 'absolute', bottom: -9, left: '50%', transform: 'translateX(-50%)',
          width: 0, height: 0,
          borderLeft: '8px solid transparent',
          borderRight: '8px solid transparent',
          borderTop: '10px solid rgba(8,12,28,0.92)',
        }} />
      </div>
    </div>
  );
}

// ── 嘲讽选择器 ────────────────────────────────────────────────
function TauntPicker({ tab, onTabChange, onSend, onClose }) {
  return (
    <div
      className="game-room-taunt-layer"
      style={{ position: 'absolute', inset: 0, zIndex: 60 }}
      onClick={onClose}
    >
      <div
        className="game-room-taunt-panel"
        style={{
          position: 'absolute', bottom: 82, left: 0, right: 0,
          background: 'rgba(8,12,28,0.97)',
          borderTop: '1px solid rgba(240,208,96,0.25)',
          borderRadius: '22px 22px 0 0',
          padding: '14px 14px 20px',
          boxShadow: '0 -8px 32px rgba(0,0,0,0.6)',
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* 标签栏 */}
        <div style={{ display: 'flex', gap: 10, marginBottom: 14, justifyContent: 'center' }}>
          {[['emoji', '😤 表情包'], ['voice', '🎤 嘲讽语音']].map(([key, label]) => (
            <button key={key} onClick={() => onTabChange(key)} style={{
              background: tab === key ? 'rgba(240,208,96,0.18)' : 'rgba(255,255,255,0.06)',
              border: `1.5px solid ${tab === key ? 'rgba(240,208,96,0.55)' : 'rgba(255,255,255,0.1)'}`,
              color: tab === key ? '#f0d060' : 'rgba(255,255,255,0.55)',
              fontWeight: 700, fontSize: 14, padding: '7px 22px',
              borderRadius: 20, cursor: 'pointer',
              transition: 'all 0.15s',
            }}>{label}</button>
          ))}
        </div>

        {tab === 'emoji' ? (
          /* 表情格子 */
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6,1fr)', gap: 8 }}>
            {TAUNT_EMOJIS.map(e => (
              <button
                key={e}
                onClick={() => onSend('emoji', e)}
                style={{
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  borderRadius: 14, padding: '10px 4px',
                  cursor: 'pointer', fontSize: 38, lineHeight: 1.1,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  transition: 'transform 0.1s, background 0.1s',
                }}
                onTouchStart={e => e.currentTarget.style.transform = 'scale(1.25)'}
                onTouchEnd={e => e.currentTarget.style.transform = 'scale(1)'}
              >{e}</button>
            ))}
          </div>
        ) : (
          /* 嘲讽列表 */
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, maxHeight: 280, overflowY: 'auto' }}>
            {TAUNT_VOICES.map((text, i) => (
              <button
                key={i}
                onClick={() => onSend('voice', text)}
                style={{
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  borderRadius: 14, padding: '12px 16px',
                  cursor: 'pointer', textAlign: 'left',
                  color: '#e2e8f0', fontSize: 15, fontWeight: 500,
                  display: 'flex', alignItems: 'center', gap: 10,
                }}
              >
                <span style={{ fontSize: 22, flexShrink: 0 }}>🎤</span>
                {text}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── 手牌历史面板 ──────────────────────────────────────────────
function HandHistoryPanel({ history, onClose }) {
  const HAND_NAME_MAP_LOCAL = {
    'Royal Flush': '皇家同花顺', 'Straight Flush': '同花顺', 'Four of a Kind': '四条',
    'Full House': '葫芦', 'Flush': '同花', 'Straight': '顺子',
    'Three of a Kind': '三条', 'Two Pair': '两对', 'Pair': '一对', 'High Card': '高牌',
  };
  const chronologicalItems = history || [];
  const canDeriveLegacyProfit = Number(chronologicalItems[0]?.handNum) === 1;
  const runningProfit = {};
  const items = chronologicalItems.map(hand => ({
    ...hand,
    players: (hand.players || []).map(player => {
      if (Number.isFinite(player.totalProfit)) {
        runningProfit[player.nickname] = player.totalProfit;
        return player;
      }
      if (!canDeriveLegacyProfit) return player;
      runningProfit[player.nickname] = (runningProfit[player.nickname] || 0) + (Number(player.delta) || 0);
      return { ...player, totalProfit: runningProfit[player.nickname] };
    }),
  })).reverse();

  return (
    <div style={{
      position: 'absolute', inset: 0, zIndex: 50, background: 'rgba(0,0,0,0.86)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
    }} onClick={onClose}>
      <div style={{
        background: '#1a2f4a', borderRadius: 20, padding: 20,
        border: '1px solid rgba(240,208,96,0.28)', width: '100%', maxWidth: 360,
        maxHeight: '80vh', overflow: 'auto',
      }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <h3 style={{ color: '#f0d060', fontWeight: 700, fontSize: 18, margin: 0 }}>📜 近期手牌</h3>
          <button onClick={onClose} style={{ color: 'rgba(255,255,255,0.45)', background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', lineHeight: 1 }}>×</button>
        </div>

        {items.length === 0 ? (
          <div style={{ color: 'rgba(255,255,255,0.35)', textAlign: 'center', padding: '20px 0', fontSize: 14 }}>暂无历史记录</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {items.map((hand, i) => (
              <div key={i} style={{
                background: 'rgba(255,255,255,0.06)', borderRadius: 14, padding: '10px 12px',
                border: '1px solid rgba(255,255,255,0.1)',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ color: '#f0d060', fontSize: 12, fontWeight: 600 }}>第 {hand.handNum} 局</span>
                  <span style={{ color: 'rgba(255,255,255,0.28)', fontSize: 11 }}>
                    {new Date(hand.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                {/* Community cards */}
                {hand.communityCards?.length > 0 && (
                  <div style={{ display: 'flex', gap: 3, marginBottom: 6, flexWrap: 'wrap' }}>
                    {hand.communityCards.map((c, ci) => (
                      <Card key={ci} card={c} size="xs" />
                    ))}
                  </div>
                )}
                {/* Players */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {hand.players.filter(p => p.delta !== 0 || hand.players.length <= 3).map((p, pi) => (
                    <div key={pi} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <span style={{
                        color: p.delta > 0 ? '#4ade80' : 'rgba(255,255,255,0.55)',
                        flex: 1,
                        minWidth: 0,
                        paddingRight: 8,
                        overflowWrap: 'anywhere',
                      }}>
                        {p.delta > 0 ? '👑 ' : ''}{p.nickname}
                        {p.handName && <span style={{ color: '#f0d060', marginLeft: 4 }}>({HAND_NAME_MAP_LOCAL[p.handName] || p.handName})</span>}
                        {Number.isFinite(p.totalProfit) && (
                          <span style={{
                            color: p.totalProfit > 0 ? '#4ade80' : p.totalProfit < 0 ? '#f87171' : 'rgba(255,255,255,0.45)',
                            marginLeft: 6,
                            fontSize: 11,
                            whiteSpace: 'nowrap',
                          }}>
                            累计 {p.totalProfit > 0 ? `+${p.totalProfit}` : p.totalProfit}
                          </span>
                        )}
                      </span>
                      <span style={{ color: p.delta > 0 ? '#4ade80' : '#f87171', fontWeight: 600, flexShrink: 0 }}>
                        {p.delta > 0 ? `+${p.delta}` : p.delta}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
