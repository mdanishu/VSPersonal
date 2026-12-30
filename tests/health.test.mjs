import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import config from '../next.config.js'

test('both standalone tools have clean routes', async () => {
  const routes = await config.rewrites()
  for (const name of ['capital', 'health']) {
    assert.ok(routes.some(r => r.source === '/' + name && r.destination === '/' + name + '.html'))
  }
})

test('catalog has unique player IDs and includes all starter favorites', () => {
  const rows = JSON.parse(readFileSync('public/health/catalog.json', 'utf8'))
  const ids = new Set(rows.map(([id]) => id))
  assert.equal(ids.size, rows.length)
  for (const [id, name, muscles] of rows) {
    assert.match(id, /^[a-z0-9-]+$/)
    assert.ok(name && muscles.length)
  }
  for (const id of ['barbell-romanian-deadlift','dumbbell-incline-bench-press',
    'dumbbell-reverse-lunge','dumbbell-lateral-raise','dumbbell-farmer-carry','lat-pulldown']) {
    assert.ok(ids.has(id), id)
  }
})
