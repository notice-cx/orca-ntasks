/**
 * Orca refuses a panel of more than 5,000 parts and shows an error in its place. These are the
 * parts the lists may take, and what an Area's heading and a row take at most.
 */
const PARTS = 4400
const HEADING = 28
const ROW = 24

/** Rows an Area shows before the person asks for more. */
export const PAGE = 5

/** How many rows fit when nothing else is listed. */
export const MOST_ROWS = Math.floor(PARTS / ROW)

export interface Group {
  readonly rows: number
  /** The rows the person asked to see. Zero until they do. */
  readonly wanted: number
}

/**
 * How many rows each group shows. Every group gets a few first, fewer the more groups there are, and
 * what is left goes to those the person opened further. A group with none does not fit at all.
 */
export function share(groups: readonly Group[]): { rows: number[]; left: number } {
  const page = Math.min(PAGE, Math.max(1, Math.floor((PARTS / groups.length - HEADING) / ROW)))
  let left = PARTS
  const take = (rows: number, more: number) => {
    const fits = Math.max(0, Math.min(rows, Math.floor((left - more) / ROW)))
    if (fits > 0) left -= fits * ROW + more
    return fits
  }
  const first = groups.map(({ rows }) => take(Math.min(rows, page), HEADING))
  const rows = groups.map((group, index) => {
    const shown = first[index] ?? 0
    return shown === 0 ? 0 : shown + take(Math.min(group.rows, group.wanted) - shown, 0)
  })
  return { rows, left: Math.floor(left / ROW) }
}
