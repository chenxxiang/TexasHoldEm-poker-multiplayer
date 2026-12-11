import { useEffect, useState } from 'react';
import { DEAL_FLIGHT_MS, dealCardTo } from '../helpers/dealerAnimation';

const BOTTOM = { x: 15, y: 70 };
const LEFT = { x: 8, y: 49 };
const TOP_LEFT = { x: 22, y: 28 };
const TOP_RIGHT = { x: 71, y: 28 };
const RIGHT = { x: 82, y: 49 };
const BOTTOM_RIGHT = { x: 75, y: 70 };

const SEATS = [
  [BOTTOM],
  [BOTTOM, TOP_RIGHT],
  [BOTTOM, TOP_LEFT, TOP_RIGHT],
  [BOTTOM, LEFT, TOP_LEFT, RIGHT],
  [BOTTOM, LEFT, TOP_LEFT, TOP_RIGHT, RIGHT],
  [BOTTOM, LEFT, TOP_LEFT, TOP_RIGHT, RIGHT, BOTTOM_RIGHT],
];

export function landscapeSeats(count) {
  return SEATS[count - 1] || SEATS[5];
}

export function LandscapeScenery() {
  return <div className="landscape-scenery" aria-hidden="true" style={{ backgroundImage: "url(/bg/landscape-lounge.webp)" }}>
    <span className="landscape-deal-origin" />
    <div className="landscape-felt" style={{ backgroundImage: "url(/bg/landscape-felt.webp)" }} />
  </div>;
}

export function HoleCardDeal({ root, order, mySocketId }) {
  useEffect(() => {
    const stage = root.current;
    if (!order?.length || !stage || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const avatars = new Map([...stage.querySelectorAll('[data-player-avatar]')].map(node => [
      node.dataset.playerAvatar, node,
    ]));
    const ownCards = stage.querySelectorAll('.game-room-hole-cards-inner > div');
    const flights = [];
    for (let round = 0; round < 2; round++) {
      order.forEach((id, index) => {
        const target = id === mySocketId ? ownCards[round] || avatars.get(id) : avatars.get(id);
        const cancel = dealCardTo(stage, target, (round * order.length + index) * 76);
        if (cancel) flights.push(cancel);
      });
    }
    if (!flights.length) return;
    stage.dataset.dealing = 'true';
    const finish = () => { delete stage.dataset.dealing; };
    const timer = setTimeout(finish, (order.length * 2 - 1) * 76 + DEAL_FLIGHT_MS);
    return () => {
      clearTimeout(timer);
      flights.forEach(cancel => cancel());
      finish();
    };
  }, [root, order, mySocketId]);
  return null;
}

export function FullscreenControl({ root }) {
  const [active, setActive] = useState(false);

  useEffect(() => {
    function update() { setActive(!!document.fullscreenElement); }
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);

  if (!document.fullscreenEnabled) return null;
  return <button className="landscape-fullscreen" type="button" aria-label={active ? '退出全屏' : '全屏'}
    onClick={async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await root.current?.parentElement.requestFullscreen();
      } catch {
        // Continue with the same table in the browser viewport.
      }
    }}>{active ? '退出全屏' : '全屏'}</button>;
}
