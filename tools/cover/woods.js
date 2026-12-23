/**
 * A row of conifers of the size the art has at the valley floor, in front of the panel. It fills the mask
 * `woods`, through which the art shows again, and darkens the trees with the gradient `dusk`.
 */
export function woods({ from, to, ground, height, seed }) {
  // The same trees each time the cover is drawn.
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const tree = (x, y, h) => {
    const tiers = 6
    let left = ''
    let right = ''
    for (let i = 1; i <= tiers; i++) {
      const half = h * 0.18 * (i / tiers) * (0.85 + random() * 0.3)
      const top = y - h + (h * i) / tiers
      right += `L${x + half} ${top}L${x + half * 0.45} ${top - h * 0.02}`
      left = `L${x - half * 0.45} ${top - h * 0.02}L${x - half} ${top}${left}`
    }
    return `M${x} ${y - h}${right}L${x} ${y + 30}${left}Z`
  }
  let trees = ''
  for (let x = from; x < to; x += 5 + random() * 7)
    trees += tree(x, ground(x) + random() * 12, height * (0.3 + 0.7 * random() ** 2))
  let floor = `M${from - 60} 1000`
  for (let x = from - 60; x <= to + 60; x += 10) floor += `L${x} ${ground(x) - 2}`
  document.querySelector('.shade').insertAdjacentHTML(
    'beforeend',
    `<mask id="woods" maskUnits="userSpaceOnUse" x="0" y="0" width="1600" height="1000">
      <path fill="#fff" d="${trees}"/><path fill="#fff" d="${floor}L${to + 60} 1000Z"/>
    </mask>
    <path fill="url(#dusk)" d="${trees}"/>`
  )
}
