/**
 * The points of a task's acceptance. Closing a task as done takes evidence for each point not
 * ticked, named by its text and in order: https://ntasks.notice.cx/docs/api#proof-of-work-done
 */
const HEADING = /^ {0,3}#{1,6}(\s|$)/u
const POINT = /^\s*([-*+]|\d+[.)])\s+/u
const BOX = /^\[([ x])\]\s+/iu

export interface Criterion {
  readonly text: string
  readonly ticked: boolean
  /** Written as a checkbox. */
  readonly boxed: boolean
}

export function criteriaOf(acceptance: string): Criterion[] {
  const points: Criterion[] = []
  for (const line of acceptance.split(/\r?\n/u)) {
    const marker = POINT.exec(line)?.[0]
    const previous = points.at(-1)
    if (line.trim() === '' || HEADING.test(line)) continue
    if (marker === undefined && /^\s/u.test(line) && previous !== undefined) {
      // A point wrapped onto the next line.
      points[points.length - 1] = { ...previous, text: `${previous.text} ${line.trim()}` }
      continue
    }
    const said = marker === undefined ? line : line.slice(marker.length)
    const box = marker === undefined ? null : BOX.exec(said)
    const text = said.slice(box?.[0].length ?? 0).trim()
    if (text !== '') points.push({ text, ticked: box?.[1]?.toLowerCase() === 'x', boxed: box !== null })
  }
  return points
}

export const openCriteria = (acceptance: string): string[] =>
  criteriaOf(acceptance)
    .filter((point) => !point.ticked)
    .map((point) => point.text)
