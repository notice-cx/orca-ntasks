import { assert, test } from 'orca/testing'
import { openCriteria } from './criteria'

test('finds the points still to prove, as Ntasks counts them', () => {
  const acceptance = [
    '## Done when',
    '- [ ] The list loads in under a second',
    '- [x] Photos still open full size',
    '* [ ] A slow phone',
    '  shows them too',
    '',
    '1. [X] Counted',
    'A plain line',
    '- A point with no box'
  ].join('\n')
  assert.deepEqual(openCriteria(acceptance), [
    'The list loads in under a second',
    'A slow phone shows them too',
    'A plain line',
    'A point with no box'
  ])
  assert.deepEqual(openCriteria(''), [])
})
