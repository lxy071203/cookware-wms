import { once } from 'node:events'
import assert from 'node:assert/strict'
import { openDb, random } from '../server/db.mjs'
import { seed } from '../server/seed.mjs'
import { application } from '../server/app.mjs'

export async function setup(t, roles = []) {
  const db = openDb()
  const keys = {
    admin: random(),
    keeper: random(),
    reader: random(),
    ...Object.fromEntries(roles.map((role) => [role, random()]))
  }
  seed(db, keys)
  const app = application(db)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    app.locals.closeDemo()
    db.close()
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  function client() {
    let cookie = '',
      csrf = ''
    return async function call(path, body, headers = {}) {
      const response = await fetch(origin + '/api' + path, {
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        headers: { 'content-type': 'application/json', origin, cookie, 'x-csrf-token': csrf, ...headers }
      })
      if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
      const data = response.headers.get('content-type').startsWith('application/json')
        ? await response.json()
        : await response.text()
      if (data.csrf) csrf = data.csrf
      return { status: response.status, data, headers: response.headers }
    }
  }
  const login = async (role) => {
    const call = client()
    const auth = await call('/login', { username: role, password: keys[role] })
    assert.equal(auth.status, 200)
    assert.match(auth.headers.get('set-cookie'), /HttpOnly/)
    assert.equal(auth.data.user.role, role)
    return call
  }
  return { client, login, db, keys }
}
