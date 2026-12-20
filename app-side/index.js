import { BaseSideService } from '@zeppos/zml/base-side'
import { classifyReply, commandBody, parseMessages, parsePublish, pollUrl, readConfig, topicUrl } from '../shared/ntfy'

// How long to wait for the ESP's confirmation, and how often to poll the reply topic.
const REPLY_TIMEOUT_MS = 20000
const POLL_EVERY_MS = 2000
const KEY_LAST = 'lastResult' // JSON { ok, text, time }, shown in the Settings App

function fail(error, message) {
  return { ok: false, error, message }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function timeLabel() {
  const d = new Date()
  const pad = (n) => (n < 10 ? '0' + n : '' + n)
  return pad(d.getHours()) + ':' + pad(d.getMinutes())
}

function httpError(status) {
  if (status === 401 || status === 403) return fail('auth', 'Access denied. Check the token.')
  if (status === 429) return fail('http', 'ntfy rate limit. Try again later.')
  return fail('http', `ntfy error (HTTP ${status}).`)
}

AppSideService(
  BaseSideService({
    onInit() {
      this.log('PC Power side service started')
    },

    onRequest(req, res) {
      const p = req.params || {}
      let job
      if (req.method === 'power.send') job = this.send(p.cmd)
      else if (req.method === 'power.wait') job = this.wait(p.cmd, p.since)
      else return res(null, fail('method', 'Unknown request.'))

      job
        .catch((e) => {
          this.error('request failed: %s', e && e.message)
          return fail('internal', 'Something went wrong on the phone.')
        })
        .then((result) => {
          this.remember(result)
          res(null, result)
        })
    },

    // Every request goes through here, to the configured ntfy server only.
    // Never log the URL or headers: they contain the topic and token.
    async ntfy(cfg, url, opts) {
      const headers = { ...(opts.headers || {}) }
      if (cfg.token) headers.Authorization = 'Bearer ' + cfg.token
      return this.fetch({ url, method: opts.method || 'GET', headers, body: opts.body, timeout: opts.timeout || 10000 })
    },

    async send(cmd) {
      const conf = readConfig((k) => this.settings.getItem(k))
      if (!conf.ok) return conf
      const cfg = conf.cfg

      let body
      try {
        body = commandBody(cmd, cfg.secret)
      } catch (e) {
        return fail('command', 'Unknown command.')
      }

      let resp
      try {
        resp = await this.ntfy(cfg, topicUrl(cfg.server, cfg.cmdTopic), {
          method: 'POST',
          body,
          headers: { 'Content-Type': 'text/plain' },
        })
      } catch (e) {
        this.error('publish failed: %s', e && e.message)
        return fail('network', 'No network. Check phone internet.')
      }
      if (resp.status < 200 || resp.status >= 300) return httpError(resp.status)

      // Poll replies from the server's own publish time, so the phone's clock doesn't matter.
      const pub = parsePublish(resp.body)
      const since = pub && pub.time ? pub.time - 1 : Math.floor(Date.now() / 1000) - 5
      this.log('sent "%s"', cmd)
      return { ok: true, sent: true, since: String(since) }
    },

    async wait(cmd, since) {
      const conf = readConfig((k) => this.settings.getItem(k))
      if (!conf.ok) return conf
      const cfg = conf.cfg

      let url
      try {
        url = pollUrl(cfg.server, cfg.replyTopic, since)
      } catch (e) {
        return fail('internal', 'Bad request from watch.')
      }

      const deadline = Date.now() + REPLY_TIMEOUT_MS
      const seen = {}
      let netErrors = 0
      while (Date.now() < deadline) {
        await sleep(POLL_EVERY_MS)
        let resp
        try {
          resp = await this.ntfy(cfg, url, { timeout: 8000 })
        } catch (e) {
          // A hiccup is fine, keep trying until the deadline.
          netErrors++
          continue
        }
        if (resp.status === 401 || resp.status === 403) return httpError(resp.status)
        if (resp.status < 200 || resp.status >= 300) continue

        const msgs = parseMessages(resp.body)
        for (let i = 0; i < msgs.length; i++) {
          const m = msgs[i]
          if (seen[m.id]) continue
          seen[m.id] = true
          const r = classifyReply(cmd, m.message)
          if (r) {
            this.log('reply for "%s": %s', cmd, r.state)
            return { ok: true, state: r.state, text: r.text }
          }
        }
      }
      if (netErrors > 0 && Object.keys(seen).length === 0) {
        return fail('network', 'Sent, but lost network while waiting.')
      }
      return fail('timeout', 'No reply from ESP')
    },

    remember(result) {
      if (!result || result.sent) return // "sent" is only an intermediate step
      try {
        const text = result.ok ? result.text : result.message
        this.settings.setItem(KEY_LAST, JSON.stringify({ ok: !!result.ok, text, time: timeLabel() }))
      } catch (e) {
        /* not important */
      }
    },
  }),
)
