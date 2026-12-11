import { centerInLayer } from './tableCoordinates';

export const DEAL_FLIGHT_MS = 310;

export function dealCardTo(root, target, delay) {
  if (!root || !target || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  const dealer = root.querySelector('.landscape-deal-origin');
  if (!dealer) return null;

  const from = centerInLayer(dealer, root);
  const to = centerInLayer(target, root);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const card = document.createElement('span');
  card.className = 'landscape-deal-card';
  card.setAttribute('aria-hidden', 'true');
  card.style.setProperty('--landscape-deal-back', 'url(/cards/classic/card-back.webp)');
  card.style.left = from.x + 'px';
  card.style.top = from.y + 'px';
  root.append(card);

  const animation = card.animate([
    { transform: 'translate(-50%, -50%) rotate(-13deg) scale(.72)', opacity: 0 },
    { opacity: 1, offset: .16 },
    { transform: 'translate(-50%, -50%) translate(' + dx * .55 + 'px,' + (dy * .55 - 12) + 'px) rotate(7deg)', offset: .55 },
    { transform: 'translate(-50%, -50%) translate(' + dx + 'px,' + dy + 'px) rotate(0deg) scale(.95)', opacity: 1 },
  ], { duration: DEAL_FLIGHT_MS, delay, easing: 'cubic-bezier(.22,.64,.37,1)' });
  animation.finished.then(() => card.remove(), () => card.remove());
  return () => { animation.cancel(); card.remove(); };
}
