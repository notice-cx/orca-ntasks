import { assert, test } from 'orca/testing'
import { originOf } from './address'

test('keeps the origin of what a person types or pastes', () => {
  assert.equal(originOf(' ntasks.example.com '), 'https://ntasks.example.com')
  assert.equal(originOf('https://ntasks.example.com/?view=waiting'), 'https://ntasks.example.com')
  assert.equal(originOf('localhost:8787'), 'http://localhost:8787')
  assert.equal(originOf('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787')
})

test('refuses an address that would send the sign-in unencrypted, or is none', () => {
  for (const typed of [
    '',
    'http://ntasks.example.com',
    'http://localhost.example.com',
    'ftp://ntasks.example.com',
    'https://me:secret@ntasks.example.com',
    'not an address'
  ])
    assert.throws(() => originOf(typed), (error) => (error as { code?: string }).code === 'bad_address')
})
