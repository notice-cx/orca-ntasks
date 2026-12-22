import { assert, test } from 'orca/testing'
import { MOST_ROWS, PAGE, share } from './room'

const groups = (many: number, wanted = 0) => Array.from({ length: many }, () => ({ rows: 30, wanted }))
const total = (rows: readonly number[]) => rows.reduce((sum, one) => sum + one, 0)

test('a few Areas show five rows each, and an opened one shows more', () => {
  assert.deepEqual(share([{ rows: 2, wanted: 0 }, { rows: 30, wanted: 25 }, { rows: 30, wanted: 0 }]).rows, [2, 25, 5])
})

test('many Areas show fewer rows each, so that all fit', () => {
  const { rows, left } = share(groups(60))
  assert.ok(rows.every((one) => one >= 1 && one < PAGE))
  assert.ok(left > 0)
})

test('never more than Orca draws, however many Areas or rows there are', () => {
  for (const many of [1, 20, 80, 300]) assert.ok(total(share(groups(many, 1000)).rows) <= MOST_ROWS)
  assert.ok(share(groups(300)).rows.includes(0))
  assert.equal(share([{ rows: 1000, wanted: 1000 }]).left, 0)
})
