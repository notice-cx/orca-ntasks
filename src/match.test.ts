import { assert, test } from 'orca/testing'
import { matchProject, type AreaFacts, type Project } from './match'
import { remotesIn, repositoryOf } from './repository'

const project = (name: string, origin: string | null = null, ...others: string[]): Project => ({
  key: `local ${name}`,
  name,
  remotes: { origin, all: [...(origin === null ? [] : [origin]), ...others] }
})
const garden: AreaFacts = { name: 'Garden planner', key: 'garden', shipped: [] }
const pick = (area: Partial<AreaFacts>, ...projects: Project[]) => {
  const { projectKey, why } = matchProject({ ...garden, ...area }, projects)
  return projectKey === null ? null : `${projectKey.slice(6)}: ${why}`
}

test('reads one repository from every form of its address, and none from another host', () => {
  const same = [
    'https://github.com/Green-Thumb/Planner.git',
    'https://someone:secret@github.com/green-thumb/planner/',
    'http://www.github.com/green-thumb/planner',
    'git@github.com:green-thumb/planner.git',
    'ssh://git@github.com/green-thumb/planner.git',
    'ssh://git@ssh.github.com:443/green-thumb/planner.git',
    'git@github.com-work:green-thumb/planner.git',
    'git://github.com/green-thumb/planner.git'
  ]
  for (const address of same) assert.equal(repositoryOf(address), 'green-thumb/planner', address)
  const others = [
    'https://gitlab.com/green-thumb/planner.git',
    'https://github.com.example.com/green-thumb/planner',
    'https://github.com-work/green-thumb/planner',
    'git@git.example.com:green-thumb/planner.git',
    'https://github.com/green-thumb',
    '/srv/git/planner.git',
    '../planner'
  ]
  for (const address of others) assert.equal(repositoryOf(address), null, address)
})

test('finds the remotes in a Git config', () => {
  const config = [
    '[core]',
    '\turl = https://github.com/not/this',
    '[remote "upstream"]',
    '\turl = https://github.com/green-thumb/planner',
    '[remote "origin"]',
    '\turl = git@github.com:mara/planner.git',
    '\tfetch = +refs/heads/*:refs/remotes/origin/*',
    '[branch "main"]',
    '\tremote = origin'
  ].join('\n')
  assert.deepEqual(remotesIn(config), { origin: 'mara/planner', all: ['green-thumb/planner', 'mara/planner'] })
})

test('finished work leads to the project with its repository, whatever that is called', () => {
  const shipped = ['green-thumb/planner']
  const web = project('web', 'green-thumb/planner')
  assert.equal(pick({ shipped }, web, project('garden')), 'web: repository')
  // The same name under another owner is another repository.
  assert.equal(pick({ shipped }, project('planner', 'someone-else/planner')), null)
  assert.equal(pick({ shipped }, project('garden-planner', 'green-thumb/planner-docs')), null)
  // A fork counts only when no project is the repository itself.
  const fork = project('fork', 'mara/planner', 'green-thumb/planner')
  assert.equal(pick({ shipped }, fork), 'fork: repository')
  assert.equal(pick({ shipped }, fork, web), 'web: repository')
})

test('asks when two projects fit as well, and offers those first', () => {
  const shipped = ['green-thumb/planner', 'green-thumb/seeds']
  const [web, seeds, notes] = [
    project('web', 'green-thumb/planner'),
    project('seeds', 'green-thumb/seeds'),
    project('notes')
  ]
  assert.deepEqual(matchProject({ ...garden, shipped }, [notes, web, seeds]), {
    projectKey: null,
    why: null,
    likely: ['local web', 'local seeds']
  })
  assert.equal(pick({ shipped: ['green-thumb/planner'] }, web, { ...web, key: 'ssh:box web' }), null)
})

test('a name counts only when it is the same name', () => {
  assert.equal(pick({}, project('garden-planner'), project('recipes')), 'garden-planner: name')
  assert.equal(pick({}, project('web', 'green-thumb/Garden_Planner'.toLowerCase())), 'web: name')
  for (const near of ['garden-planner-old', 'my-garden-planner', 'planner', 'gardens'])
    assert.equal(pick({}, project(near)), null, near)
  // The Area's work went to a repository this project does not have.
  assert.equal(pick({ shipped: ['green-thumb/planner'] }, project('garden-planner')), null)
  assert.equal(
    pick({ shipped: ['green-thumb/planner'] }, { ...project('garden-planner'), remotes: null }),
    'garden-planner: name'
  )
  // Ntasks did not say where the work went, so an equal name is not enough.
  assert.equal(pick({ shipped: null }, project('garden-planner')), null)
  // One by its name and one by its key: neither is better.
  assert.equal(pick({}, project('garden-planner'), project('garden')), null)
})
