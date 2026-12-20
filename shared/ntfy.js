// Pure helpers for talking to ntfy and understanding the ESP32WOL firmware's replies.
// No Zepp APIs in here, so it runs under `node --test` too.
//
// Firmware protocol (tomandesMSH/ESP32WOL, pc_power_ntfy.ino):
//   command topic  <- plain text "on" | "off" (optionally "<secret word> on")
//   reply topic    -> plain text, Czech without diacritics, e.g.
//                     "Prikaz 'on' proveden (stisk 500 ms)."
//   reply topic defaults to "<command topic>-status".

export const DEFAULT_SERVER = 'https://ntfy.sh'
export const COMMANDS = ['on', 'off']

// ntfy's own topic rule: 1-64 chars of letters, digits, "-" and "_".
const TOPIC_RE = /^[-_A-Za-z0-9]{1,64}$/

export function isValidTopic(topic) {
  return typeof topic === 'string' && TOPIC_RE.test(topic)
}

/**
 * Normalize the server URL from settings to "scheme://host[:port][/path]" without a trailing slash.
 * Returns null for anything that isn't a plain http(s) URL: no credentials, query or fragment,
 * so the topic and token can never leak to some other host via a crafted value.
 */
export function normalizeServer(raw) {
  let s = String(raw == null ? '' : raw).trim()
  if (!s) return DEFAULT_SERVER
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s
  const m = /^(https?):\/\/([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:\d{1,5})?(\/[A-Za-z0-9._~\/-]*)?$/i.exec(s)
  if (!m) return null
  const host = m[2].toLowerCase()
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return null
  const path = (m[4] || '').replace(/\/+$/, '')
  return m[1].toLowerCase() + '://' + host + (m[3] || '') + path
}

export function isHttps(server) {
  return typeof server === 'string' && server.startsWith('https://')
}

/** Strip whitespace and a pasted "Bearer " prefix from an access token. */
export function cleanToken(raw) {
  return String(raw == null ? '' : raw).trim().replace(/^Bearer\s+/i, '')
}

/**
 * Read and validate the settings the side service needs.
 * `get` is a getItem-style function. Returns { ok: true, cfg } or { ok: false, error, message }.
 */
export function readConfig(get) {
  const str = (k) => {
    const v = get(k)
    return typeof v === 'string' ? v.trim() : ''
  }
  const server = normalizeServer(str('server'))
  if (!server) return { ok: false, error: 'config', message: 'Server URL is invalid. Fix it in the Zepp app.' }

  const cmdTopic = str('cmdTopic')
  if (!cmdTopic) return { ok: false, error: 'config', message: 'No command topic. Set it in the Zepp app.' }
  if (!isValidTopic(cmdTopic)) return { ok: false, error: 'config', message: 'Command topic is invalid.' }

  const replyTopic = str('replyTopic') || cmdTopic + '-status'
  if (!isValidTopic(replyTopic)) return { ok: false, error: 'config', message: 'Reply topic is invalid.' }
  if (replyTopic === cmdTopic) {
    return { ok: false, error: 'config', message: 'Reply topic must differ from the command topic.' }
  }

  const token = cleanToken(get('token'))
  if (token && !isHttps(server)) {
    return { ok: false, error: 'config', message: 'Use an https:// server when a token is set.' }
  }

  return { ok: true, cfg: { server, cmdTopic, replyTopic, token, secret: str('secret') } }
}

/** URL of a topic on the configured server. The only way this app builds a URL. */
export function topicUrl(server, topic, suffix) {
  if (!isValidTopic(topic)) throw new Error('invalid topic')
  return server + '/' + topic + (suffix || '')
}

/** URL that returns cached reply-topic messages newer than `since` (an ntfy message id or unix time). */
export function pollUrl(server, topic, since) {
  const s = String(since)
  if (!/^[A-Za-z0-9]{1,32}$/.test(s)) throw new Error('invalid since')
  return topicUrl(server, topic, '/json?poll=1&since=' + s)
}

/** Text published to the command topic: "on", or "<secret> on" when a secret word is set. */
export function commandBody(cmd, secret) {
  if (COMMANDS.indexOf(cmd) < 0) throw new Error('unknown command')
  const s = String(secret || '').trim()
  return s ? s + ' ' + cmd : cmd
}

/** Parse an ntfy /json response (newline-delimited JSON) into message events, oldest first. */
export function parseMessages(body) {
  let items = []
  if (Array.isArray(body)) items = body
  else if (body && typeof body === 'object') items = [body]
  else if (typeof body === 'string') {
    body.split('\n').forEach((line) => {
      const t = line.trim()
      if (!t) return
      try {
        items.push(JSON.parse(t))
      } catch (e) {
        /* skip a broken line */
      }
    })
  }
  return items.filter((m) => m && m.event === 'message' && typeof m.message === 'string' && m.id)
}

/** Body of the publish response: { id, time, ... }. Tolerates string or parsed JSON. */
export function parsePublish(body) {
  let b = body
  if (typeof b === 'string') {
    try {
      b = JSON.parse(b)
    } catch (e) {
      return null
    }
  }
  if (!b || typeof b !== 'object' || !b.id) return null
  return { id: String(b.id), time: Number(b.time) || 0 }
}


/**
 * Map an ESP reply to a result for the command we sent, or null if the message is
 * unrelated (e.g. "ESP online", a status reply, an answer to someone else's command).
 * Result: { state, text, done } where `done` means "this is the confirmation".
 */
export function classifyReply(cmd, message) {
  const m = String(message).toLowerCase()
  const q = "'" + cmd + "'"

  if (m.indexOf('prikaz ' + q + ' proveden') >= 0) {
    return cmd === 'on'
      ? { state: 'starting', text: 'PC is starting', done: true }
      : { state: 'stopping', text: 'PC is shutting down', done: true }
  }
  if (m.indexOf('prikaz ' + q + ' ignorovan, rele') >= 0) {
    return { state: 'busy', text: 'ESP is busy, try again', done: true }
  }
  if (cmd === 'on' && m.indexOf('pc uz bezi') >= 0) {
    return { state: 'already', text: 'PC is already on', done: true }
  }
  if (cmd === 'off' && m.indexOf('pc uz nebezi') >= 0) {
    return { state: 'already', text: 'PC is already off', done: true }
  }
  // "Neznamy prikaz 'secret on'": the ESP has no secret word set, or a different one.
  if (m.indexOf("neznamy prikaz '") >= 0 && m.indexOf(cmd + "'") >= 0) {
    return { state: 'rejected', text: 'ESP rejected it. Check the secret word.', done: true }
  }
  return null
}
