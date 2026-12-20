import { BasePage } from '@zeppos/zml/base-page'
import * as zosUi from '@zos/ui'
import { createWidget, widget, prop, align, text_style } from '@zos/ui'
import { getDeviceInfo, SCREEN_SHAPE_ROUND } from '@zos/device'
import { Vibrator, VIBRATOR_SCENE_SHORT_STRONG } from '@zos/sensor'
import { setPageBrightTime, resetPageBrightTime } from '@zos/display'

const { width: W, height: H, screenShape } = getDeviceInfo()
const ROUND = screenShape === SCREEN_SHAPE_ROUND
// Designed for 480px and scaled; round screens get a bit less so the stack fits inside the circle.
const S = (W / 480) * (ROUND ? 0.85 : 1)
const px = (n) => Math.round(n * S)
// Round screens lose their corners: keep text in a narrower column.
const X = Math.round(ROUND ? W * 0.14 : W * 0.06)
const CW = W - 2 * X

const C = {
  text: 0xffffff,
  dim: 0x8e8e93,
  on: 0x2ea043,
  onPress: 0x238636,
  off: 0x2c2c2e,
  offPress: 0x3a3a3c,
  danger: 0xe5484d,
  dangerPress: 0xb3383c,
  busy: 0x1c1c1e,
  ok: 0x3fb950,
}

const CONFIRM_MS = 4000 // how long "Confirm OFF" stays armed
const SEND_TIMEOUT = 15000
const WAIT_TIMEOUT = 35000 // side service waits ~20 s for the ESP, plus slack for Bluetooth

const ERR_NO_PHONE = 'Phone not reachable. Is the Zepp app open?'

function hideStatusBar() {
  try {
    if (typeof zosUi.setStatusBarVisible === 'function') zosUi.setStatusBarVisible(false)
  } catch (e) {
    /* not supported on this device */
  }
}

function vibrate() {
  try {
    const v = new Vibrator()
    if (VIBRATOR_SCENE_SHORT_STRONG != null) v.start({ mode: VIBRATOR_SCENE_SHORT_STRONG })
    else v.start()
  } catch (e) {
    /* no motor or API mismatch: not worth failing over */
  }
}

function keepScreenOn(ms) {
  try {
    setPageBrightTime({ brightTime: ms })
  } catch (e) {
    /* ignore */
  }
}

// A BUTTON whose label and colours can change. prop.MORE needs every prop resent.
function makeButton(geom, look, onTap) {
  const base = { ...geom, radius: Math.round(Math.min(geom.w, geom.h) / 2), color: C.text }
  const w = createWidget(widget.BUTTON, { ...base, ...look, click_func: onTap })
  return (next) => w.setProperty(prop.MORE, { ...base, ...next })
}

Page(
  BasePage({
    state: { busy: false, armed: false, armTimer: null },

    build() {
      hideStatusBar()

      const titleH = px(44)
      const onD = px(200)
      const offW = px(220)
      const offH = px(72)
      const statusH = px(84) // two wrapped lines
      const total = titleH + px(14) + onD + px(24) + offH + px(14) + statusH
      const y0 = Math.max(ROUND ? Math.round(H * 0.08) : px(10), Math.round((H - total) / 2))

      createWidget(widget.TEXT, {
        x: X,
        y: y0,
        w: CW,
        h: titleH,
        text: 'PC Power',
        text_size: px(30),
        color: C.dim,
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
      })

      const onY = y0 + titleH + px(14)
      this.onLook = { text: 'Power ON', text_size: px(36), normal_color: C.on, press_color: C.onPress }
      this.setOn = makeButton({ x: Math.round((W - onD) / 2), y: onY, w: onD, h: onD }, this.onLook, () =>
        this.press('on'),
      )

      const offY = onY + onD + px(24)
      this.offLook = { text: 'Power OFF', text_size: px(28), normal_color: C.off, press_color: C.offPress }
      this.armedLook = { text: 'Confirm OFF', text_size: px(28), normal_color: C.danger, press_color: C.dangerPress }
      this.setOff = makeButton({ x: Math.round((W - offW) / 2), y: offY, w: offW, h: offH }, this.offLook, () =>
        this.pressOff(),
      )

      this.status = createWidget(widget.TEXT, {
        x: X,
        y: offY + offH + px(14),
        w: CW,
        h: statusH,
        text: '',
        text_size: px(24),
        color: C.dim,
        align_h: align.CENTER_H,
        align_v: align.TOP,
        text_style: text_style.WRAP,
      })
    },

    setStatus(text, color) {
      this.status.setProperty(prop.MORE, { text, color: color == null ? C.dim : color })
    },

    setBusy(busy) {
      this.state.busy = busy
      const dim = { normal_color: C.busy, press_color: C.busy }
      this.setOn(busy ? { ...this.onLook, ...dim } : this.onLook)
      this.setOff(busy ? { ...this.offLook, ...dim } : this.offLook)
    },

    // First tap arms the OFF button, a second tap within CONFIRM_MS sends.
    pressOff() {
      if (this.state.busy) return
      if (this.state.armed) {
        this.disarm()
        this.press('off')
        return
      }
      this.state.armed = true
      this.setOff(this.armedLook)
      this.setStatus('Tap again to turn the PC off')
      this.state.armTimer = setTimeout(() => {
        this.disarm()
        this.setStatus('')
      }, CONFIRM_MS)
    },

    disarm() {
      if (this.state.armTimer) clearTimeout(this.state.armTimer)
      this.state.armTimer = null
      if (this.state.armed) {
        this.state.armed = false
        this.setOff(this.offLook)
      }
    },

    press(cmd) {
      if (this.state.busy) return
      this.disarm()
      this.setBusy(true)
      keepScreenOn(WAIT_TIMEOUT + SEND_TIMEOUT)
      this.setStatus('Sending…')

      this.request({ method: 'power.send', params: { cmd } }, { timeout: SEND_TIMEOUT })
        .then((res) => {
          if (!res || !res.ok) throw { shown: true, message: (res && res.message) || 'Could not send.' }
          this.setStatus('Sent, waiting for ESP…')
          return this.request({ method: 'power.wait', params: { cmd, since: res.since } }, { timeout: WAIT_TIMEOUT })
        })
        .then((res) => {
          if (res && res.ok) {
            // Any answer from the ESP is a confirmation; only busy/rejected are shown in red.
            const good = res.state === 'starting' || res.state === 'stopping' || res.state === 'already'
            this.setStatus(res.text, good ? C.ok : C.danger)
            vibrate()
          } else {
            this.setStatus((res && res.message) || 'No reply from ESP', C.danger)
          }
        })
        .catch((e) => {
          this.setStatus(e && e.shown ? e.message : ERR_NO_PHONE, C.danger)
        })
        .finally(() => {
          this.setBusy(false)
        })
    },

    onDestroy() {
      if (this.state.armTimer) clearTimeout(this.state.armTimer)
      try {
        resetPageBrightTime()
      } catch (e) {
        /* ignore */
      }
    },
  }),
)
