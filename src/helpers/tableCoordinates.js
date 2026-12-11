export function centerInLayer(node, layer) {
  const target = node.getBoundingClientRect();
  const origin = layer.getBoundingClientRect();
  // The portrait preview scales the whole table. Convert viewport pixels
  // back into coordinates within the animation layer before placing sprites.
  const scaleX = origin.width ? layer.offsetWidth / origin.width : 1;
  const scaleY = origin.height ? layer.offsetHeight / origin.height : 1;
  return {
    x: (target.left + target.width / 2 - origin.left) * scaleX,
    y: (target.top + target.height / 2 - origin.top) * scaleY,
  };
}
