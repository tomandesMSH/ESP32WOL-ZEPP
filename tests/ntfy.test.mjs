import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyReply,
  commandBody,
  normalizeServer,
  parseMessages,
  parsePublish,
  pollUrl,
  readConfig,
  topicUrl,
} from '../shared/ntfy.js'

test('normalizeServer keeps plain http(s) URLs and rejects tricks', () => {
  assert.equal(normalizeServer(''), 'https://ntfy.sh')
  assert.equal(normalizeServer('  https://ntfy.sh/  '), 'https://ntfy.sh')
  assert.equal(normalizeServer('ntfy.example.com'), 'https://ntfy.example.com')
  assert.equal(normalizeServer('HTTPS://Ntfy.Example.com:8443/ntfy/'), 'https://ntfy.example.com:8443/ntfy')
  assert.equal(normalizeServer('http://192.168.1.10:8080'), 'http://192.168.1.10:8080')
  for (const bad of [
    'https://user:pw@evil.com',
    'https://ntfy.sh@evil.com',
    'https://ntfy.sh?x=1',
    'https://ntfy.sh#a',
    'ftp://ntfy.sh',
    'javascript:alert(1)',
    'https://ntfy.sh\\evil.com',
    'https://ntfy .sh',
    'https://.evil.com',
  ]) {
    assert.equal(normalizeServer(bad), null, bad)
  }
})

test('readConfig validates and fills defaults', () => {
  const get = (o) => (k) => o[k]
  const ok = readConfig(get({ cmdTopic: 'pc-abc123', token: ' Bearer tk_x ', secret: ' s3cret ' }))
  assert.deepEqual(ok, {
    ok: true,
    cfg: { server: 'https://ntfy.sh', cmdTopic: 'pc-abc123', replyTopic: 'pc-abc123-status', token: 'tk_x', secret: 's3cret' },
  })
  assert.equal(readConfig(get({})).ok, false)
  assert.equal(readConfig(get({ cmdTopic: 'a/b' })).ok, false)
  assert.equal(readConfig(get({ cmdTopic: 'a', replyTopic: 'a' })).ok, false)
  assert.equal(readConfig(get({ cmdTopic: 'a', server: 'https://x@evil.com' })).ok, false)
  // A token must never go over plain http.
  assert.equal(readConfig(get({ cmdTopic: 'a', server: 'http://lan:80', token: 'tk_x' })).ok, false)
  assert.equal(readConfig(get({ cmdTopic: 'a', server: 'http://lan:80' })).ok, true)
})

test('URLs only ever point at the configured server', () => {
  assert.equal(topicUrl('https://ntfy.sh', 'pc'), 'https://ntfy.sh/pc')
  assert.equal(pollUrl('https://ntfy.sh', 'pc-status', 1700000000), 'https://ntfy.sh/pc-status/json?poll=1&since=1700000000')
  assert.throws(() => topicUrl('https://ntfy.sh', '../x'))
  assert.throws(() => pollUrl('https://ntfy.sh', 'pc', '1&x=2'))
})

test('commandBody adds the optional secret word', () => {
  assert.equal(commandBody('on'), 'on')
  assert.equal(commandBody('off', ' pw '), 'pw off')
  assert.throws(() => commandBody('kill'))
})

test('parseMessages reads ndjson and skips keepalives and junk', () => {
  const body = [
    '{"id":"a1","time":1,"event":"open","topic":"t"}',
    '{"id":"a2","time":2,"event":"message","topic":"t","message":"ESP online"}',
    'garbage',
    '',
    '{"id":"a3","time":3,"event":"message","topic":"t","message":"Prikaz \'on\' proveden (stisk 500 ms)."}',
  ].join('\n')
  assert.deepEqual(parseMessages(body).map((m) => m.id), ['a2', 'a3'])
  assert.deepEqual(parseMessages({ id: 'x', event: 'message', message: 'hi' }).length, 1)
  assert.deepEqual(parseMessages(null), [])
})

test('parsePublish takes string or object', () => {
  assert.deepEqual(parsePublish('{"id":"abc","time":1700000000}'), { id: 'abc', time: 1700000000 })
  assert.deepEqual(parsePublish({ id: 'abc', time: 5 }), { id: 'abc', time: 5 })
  assert.equal(parsePublish('nope'), null)
})

test('classifyReply understands every firmware reply', () => {
  const c = (cmd, msg) => {
    const r = classifyReply(cmd, msg)
    return r && r.state
  }
  // Exact strings from pc_power_ntfy.ino
  assert.equal(c('on', "Prikaz 'on' proveden (stisk 500 ms). Za minutu overim, jestli PC naabehlo."), 'starting')
  assert.equal(c('on', "Prikaz 'on' proveden (stisk 500 ms)."), 'starting')
  assert.equal(c('on', 'PC uz bezi, prikaz \'on\' ignorovan.'), 'already')
  assert.equal(c('on', "Prikaz 'on' ignorovan, rele je prave aktivni."), 'busy')
  assert.equal(c('off', "Prikaz 'off' proveden (stisk 500 ms), PC by se mel korektne vypnout."), 'stopping')
  assert.equal(c('off', "PC uz nebezi, prikaz 'off' ignorovan."), 'already')
  assert.equal(c('off', "Prikaz 'off' ignorovan, rele je prave aktivni."), 'busy')
  assert.equal(c('on', "Neznamy prikaz 'pw on'. Podporovane prikazy: on | off | kill | status"), 'rejected')

  // Unrelated messages are not a confirmation.
  assert.equal(c('on', 'ESP online'), null)
  assert.equal(c('on', 'ESP zije. PC bezi (ping OK).'), null)
  assert.equal(c('on', "Prikaz 'off' proveden (stisk 500 ms)."), null)
  assert.equal(c('off', "Prikaz 'on' proveden (stisk 500 ms)."), null)
  assert.equal(c('on', "Prikaz 'kill' proveden (vynuceny stisk 6000 ms)."), null)
  assert.equal(c('on', "Kontrola po 'on': PC odpovida na ping, naabehlo uspesne."), null)
})
