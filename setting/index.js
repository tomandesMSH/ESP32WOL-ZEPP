// Settings App (Zepp phone app > Profile > your watch > App settings > PC Power).
// Everything is stored in settingsStorage, which only this app's side service can read.
// Writing to settingsStorage re-renders the page, so the status card updates right away.
//
// Note: Text renders inline, so every line is wrapped in its own View.

import { DEFAULT_SERVER, cleanToken, readConfig } from '../shared/ntfy'

const C = {
  text: '#1f2328',
  muted: '#656d76',
  border: '#d0d7de',
  bg: '#f6f8fa',
  card: '#ffffff',
  green: '#1a7f37',
  red: '#cf222e',
}

const S = {
  page: { padding: '20px 16px 32px', backgroundColor: C.bg },
  title: { fontSize: '24px', fontWeight: '600', color: C.text },
  subtitle: { fontSize: '14px', color: C.muted, lineHeight: '20px' },
  section: { fontSize: '12px', fontWeight: '600', color: C.muted, letterSpacing: '0.5px' },
  card: {
    backgroundColor: C.card,
    border: '1px solid ' + C.border,
    borderRadius: '12px',
    padding: '4px 16px',
    marginTop: '8px',
  },
  field: { padding: '12px 0' },
  divider: { borderTop: '1px solid ' + C.border },
  inputLabel: { fontSize: '14px', fontWeight: '600', color: C.text },
  inputValue: { fontSize: '16px', color: C.text },
  hint: { fontSize: '13px', color: C.muted, lineHeight: '18px' },
  step: { fontSize: '14px', color: C.text, lineHeight: '22px' },
  linkBtn: { fontSize: '14px', color: C.red, background: 'transparent', padding: '0', marginTop: '8px' },
}

const MASK = '••••••••'

function line(text, style, blockStyle) {
  return View({ style: blockStyle || {} }, [Text({ style }, [text])])
}

function gap(px) {
  return View({ style: { height: px + 'px' } }, [])
}

function readJson(storage, key) {
  try {
    return JSON.parse(storage.getItem(key) || 'null')
  } catch (e) {
    return null
  }
}

// Plain text field. Empty input clears the value (falls back to the default).
function textField(storage, key, label, placeholder, hint, first) {
  return View({ style: { ...S.field, ...(first ? {} : S.divider) } }, [
    TextInput({
      label,
      placeholder,
      value: storage.getItem(key) || '',
      maxLength: 200,
      labelStyle: S.inputLabel,
      subStyle: S.inputValue,
      onChange: (val) => {
        const v = String(val || '').trim()
        if (v) storage.setItem(key, v)
        else storage.removeItem(key)
      },
    }),
    hint ? line(hint, S.hint, { marginTop: '6px' }) : null,
  ])
}

// Secret field: only the last 4 characters are ever shown back.
function secretField(storage, key, label, hint, clean) {
  const saved = storage.getItem(key) || ''
  const masked = saved ? MASK + saved.slice(-4) : ''
  return View({ style: { ...S.field, ...S.divider } }, [
    TextInput({
      label,
      placeholder: 'Optional. Tap to paste',
      value: masked,
      maxLength: 255,
      labelStyle: S.inputLabel,
      subStyle: S.inputValue,
      onChange: (val) => {
        const v = clean(val)
        // Ignore an unchanged mask; empty input keeps the saved value (use Remove instead).
        if (v && v !== masked && v.indexOf(MASK) !== 0) storage.setItem(key, v)
      },
    }),
    line(hint, S.hint, { marginTop: '6px' }),
    saved
      ? Button({ label: 'Remove', style: S.linkBtn, onClick: () => storage.removeItem(key) })
      : null,
  ])
}

AppSettingsPage({
  build({ settingsStorage: st }) {
    const conf = readConfig((k) => st.getItem(k))
    const last = readJson(st, 'lastResult')
    const server = conf.ok ? conf.cfg.server : st.getItem('server') || DEFAULT_SERVER

    const statusLines = [
      conf.ok
        ? line('Ready. Commands go to ' + conf.cfg.server + '/' + conf.cfg.cmdTopic, { fontSize: '14px', lineHeight: '20px', color: C.green })
        : line(conf.message, { fontSize: '14px', lineHeight: '20px', color: C.red }),
      conf.ok ? line('Replies from ' + conf.cfg.replyTopic, S.hint, { marginTop: '4px' }) : null,
      line(
        last ? 'Last command ' + last.time + ': ' + last.text : 'No command sent yet.',
        { fontSize: '14px', lineHeight: '20px', color: !last ? C.muted : last.ok ? C.green : C.red },
        { marginTop: '8px' },
      ),
    ]

    return View({ style: S.page }, [
      line('PC Power', S.title),
      gap(4),
      line('Turn your PC on and off from your watch through the ESP32WOL board and ntfy.', S.subtitle),
      gap(24),

      line('STATUS', S.section),
      View({ style: S.card }, [View({ style: S.field }, statusLines)]),
      gap(24),

      line('NTFY', S.section),
      View({ style: S.card }, [
        textField(st, 'server', 'Server URL', DEFAULT_SERVER, 'Leave empty for ' + DEFAULT_SERVER + '. Same as CFG_NTFY_SERVER.', true),
        textField(st, 'cmdTopic', 'Command topic', 'e.g. pc-7f3k9q2x', 'Same as CFG_NTFY_TOPIC on the ESP.'),
        textField(
          st,
          'replyTopic',
          'Reply topic',
          'command topic + "-status"',
          'Same as CFG_NTFY_DIAG_TOPIC. Leave empty for <command topic>-status.',
        ),
        secretField(st, 'token', 'Access token', 'ntfy token (tk_…) if your topics are protected. Same as CFG_NTFY_AUTH_TOKEN.', cleanToken),
        secretField(
          st,
          'secret',
          'Secret word',
          'Only if CFG_COMMAND_TOKEN is set on the ESP. Sent in front of each command.',
          (v) => String(v || '').trim(),
        ),
      ]),
      gap(12),
      line('Topics and token are only ever sent to ' + server + '.', S.hint, { textAlign: 'center' }),
      gap(24),

      line('HOW IT WORKS', S.section),
      View({ style: S.card }, [
        View({ style: S.field }, [
          line('1. Power ON on the watch publishes "on" to the command topic.', S.step),
          line('2. The ESP presses the PC power button and replies on the reply topic.', S.step),
          line('3. The phone watches the reply topic for up to 20 s and the watch vibrates when the ESP confirms.', S.step),
          line('Power OFF asks for a second tap first. It is a short press, so the OS shuts down normally.', S.hint, {
            marginTop: '8px',
          }),
        ]),
      ]),
    ])
  },
})
