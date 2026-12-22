/**
 * What a task's acceptance still asks for. Closing a task as done takes evidence for each point not
 * ticked, named by its text and in order: https://ntasks.notice.cx/docs/api#proof-of-work-done
 */
const HEADING = /^ {0,3}#{1,6}(\s|$)/u
const POINT = /^\s*([-*+]|\d+[.)])\s+/u
const BOX = /^\[([ x])\]\s+/iu

export function openCriteria(acceptance: string): string[] {
  const points: { text: string; ticked: boolean }[] = []
  for (const line of acceptance.split(/\r?\n/u)) {
    const marker = POINT.exec(line)?.[0]
    const previous = points.at(-1)
    if (line.trim() === '' || HEADING.test(line)) continue
    if (marker === undefined && /^\s/u.test(line) && previous !== undefined) {
      // A point wrapped onto the next line.
      previous.text = `${previous.text} ${line.trim()}`
      continue
    }
    const said = marker === undefined ? line : line.slice(marker.length)
    const box = marker === undefined ? null : BOX.exec(said)
    const text = said.slice(box?.[0].length ?? 0).trim()
    if (text !== '') points.push({ text, ticked: box?.[1]?.toLowerCase() === 'x' })
  }
  return points.filter((point) => !point.ticked).map((point) => point.text)
}
