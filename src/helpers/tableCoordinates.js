export function centerInLayer(node, layer) {
  const target = node.getBoundingClientRect();
  const origin = layer.getBoundingClientRect();
  const x = target.left + target.width / 2;
  const y = target.top + target.height / 2;
  const rotated = layer.closest('.is-landscape-table')
    && window.matchMedia('(orientation: portrait)').matches;
  return rotated ? { x: y - origin.top, y: origin.right - x }
    : { x: x - origin.left, y: y - origin.top };
}
