/**
 * The fingerprint's model and its painter.
 *
 * The model is a handful of plain numbers (below). GSAP tweens them; `draw()` paints what they say on two
 * canvases: `ink`, which covers the whole card (the lines fly from the boxes up into the glass), and `glow`,
 * which lies in the glass and is blurred by the stylesheet (light that the lines throw on it).
 *
 *   etch      the outline etched in the glass has appeared this far, 0–1 from the core outward
 *   g[i]      figure i's clock, 0–1: its marks leave the numeral one after another and fly to their ridges
 *   beam      where the reading beam is, 0–1 down the glass · beamA its strength
 *   wipe      the verdict's colour has reached this far down, 0–1
 *   lift      the print has left the glass, 0–1 · rx, ry its tilt
 *   settle    its ridges have settled into the tick, 0–1 · tick the clean tick is in
 *   pulse     the ring of light on the glass as the tick lands
 *   smear     a wipe has crossed the glass this far, 0–1, dragging the lines with it
 *
 * Every position is a closed form of these numbers, so a clock can run backward (a figure deleted) and any frame
 * can be drawn on its own.
 */
import { BOX, BOX_CY, CARD_H, CARD_W, PAD, PRINT, boxX } from './layout'
import { HALF_W, makePrint, seeded, type Print } from './print'

/** The window in which a figure's marks leave it, and how long each one flies (plus up to FLIGHT_VAR). */
export const LAUNCH = 0.16
export const FLIGHT = 0.3
const FLIGHT_VAR = 0.06
/** From a figure going in to its last line landing. */
export const SWARM = LAUNCH + FLIGHT + FLIGHT_VAR

type RGB = readonly [number, number, number]

export interface Palette {
  /** Lit ridges on the glass, and the light they throw. */
  line: RGB
  halo: RGB
  /** The same marks while they are still over the card, outside the glass. */
  ink: RGB
  ok: RGB
  err: RGB
}

export function rgb(hex: string): RGB {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.replace(/./g, (c) => c + c) : h
  const n = parseInt(full, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const css = (c: RGB, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`
const toward = (c: RGB, to: number, k: number): RGB => [Math.round(c[0] + (to - c[0]) * k), Math.round(c[1] + (to - c[1]) * k), Math.round(c[2] + (to - c[2]) * k)]
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
/** A mark's flight: it peels off slowly, hurries, and sets down softly. */
const fly = (t: number) => 0.55 * (t * t * (3 - 2 * t)) + 0.45 * (1 - (1 - t) * (1 - t) * (1 - t))
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

function roundRect(path: Path2D, x: number, y: number, w: number, h: number, r: number) {
  path.moveTo(x + r, y)
  path.arcTo(x + w, y, x + w, y + h, r)
  path.arcTo(x + w, y + h, x, y + h, r)
  path.arcTo(x, y + h, x, y, r)
  path.arcTo(x, y, x + w, y, r)
  path.closePath()
}

/** How far the lifted print stands off the glass, and the eye's distance (both in card pixels). */
const LIFT_Z = 64
const EYE = 560
/** Alpha steps for marks that are fading. */
const STEPS = 5

export class Engine {
  etch = 0
  g = [0, 0, 0, 0, 0, 0]
  beam = 0
  beamA = 0
  wipe = 0
  /** 0 none · 1 right · 2 wrong */
  verdict: 0 | 1 | 2 = 0
  lift = 0
  rx = 0
  ry = 0
  settle = 0
  tick = 0
  pulse = 0
  smear = 0

  palette: Palette
  /** The CSS font of the figures in the boxes: the marks start where its ink is. */
  font = '600 26px system-ui, sans-serif'

  private print: Print = makePrint()
  private ink: HTMLCanvasElement
  private glow: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private gtx: CanvasRenderingContext2D
  private scale = 0
  private last = ''

  private levelPaths: Path2D[] = []
  private strandPaths: Path2D[] = []
  private padPath = new Path2D()
  private outside = new Path2D()

  // per dash: where it starts (in the numeral), when it leaves, how long it flies, how it leaves and arrives
  private sx: Float32Array
  private sy: Float32Array
  private pick: Float32Array
  private launch: Float32Array
  private flight: Float32Array
  private outX: Float32Array
  private outY: Float32Array
  private inX: Float32Array
  private inY: Float32Array
  private ra: Float32Array
  private rb: Float32Array
  private glyph: string[] = ['', '', '', '', '', '']
  private glyphs = new Map<string, Float32Array>()
  private scratch: Float32Array
  private foot: Float32Array

  constructor(ink: HTMLCanvasElement, glow: HTMLCanvasElement, palette: Palette) {
    this.ink = ink
    this.glow = glow
    this.palette = palette
    this.ctx = ink.getContext('2d')!
    this.gtx = glow.getContext('2d')!

    const P = this.print
    const n = P.dashes
    this.sx = new Float32Array(n)
    this.sy = new Float32Array(n)
    this.pick = new Float32Array(n)
    this.launch = new Float32Array(n)
    this.flight = new Float32Array(n)
    this.outX = new Float32Array(n)
    this.outY = new Float32Array(n)
    this.inX = new Float32Array(n)
    this.inY = new Float32Array(n)
    this.ra = new Float32Array(n)
    this.rb = new Float32Array(n)

    const rnd = seeded(7626)
    for (let d = 0; d < n; d++) {
      const band = P.band[d]
      // the marks of a figure come in from its box: the ridge fills from that side round to the far side
      const entry = Math.atan2(BOX_CY - (PRINT.cy + P.core.y), boxX(band) - (PRINT.cx + P.core.x))
      let turn = P.angle[d] - entry
      while (turn > Math.PI) turn -= 2 * Math.PI
      while (turn < -Math.PI) turn += 2 * Math.PI
      const far = Math.abs(turn) / Math.PI
      this.pick[d] = rnd()
      this.launch[d] = (0.86 * far + 0.14 * rnd()) * LAUNCH
      this.flight[d] = FLIGHT + FLIGHT_VAR * rnd()
      this.outX[d] = (rnd() - 0.5) * 16
      this.outY[d] = -(20 + rnd() * 30)
      // it arrives along the ridge, heading away from where it came in
      const ax = -Math.sin(P.angle[d]) * (turn >= 0 ? 1 : -1)
      const ay = Math.cos(P.angle[d]) * (turn >= 0 ? 1 : -1)
      const sign = P.tx[d] * ax + P.ty[d] * ay >= 0 ? 1 : -1
      const reach = 14 + rnd() * 20
      this.inX[d] = P.tx[d] * sign * reach
      this.inY[d] = P.ty[d] * sign * reach
      this.ra[d] = rnd()
      this.rb[d] = rnd()
    }

    let most = 0
    for (const r of P.ridges) most = Math.max(most, r.pts.length)
    for (const s of P.strands) most = Math.max(most, s.length)
    this.scratch = new Float32Array(most)
    this.foot = new Float32Array(most)

    for (let k = 0; k < P.levels; k++) this.levelPaths.push(new Path2D())
    for (const r of P.ridges) {
      const path = this.levelPaths[r.level]
      path.moveTo(r.pts[0], r.pts[1])
      for (let i = 2; i < r.pts.length; i += 2) path.lineTo(r.pts[i], r.pts[i + 1])
    }
    for (const s of P.strands) {
      const path = new Path2D()
      path.moveTo(s[0], s[1])
      for (let i = 2; i < s.length; i += 2) path.lineTo(s[i], s[i + 1])
      this.strandPaths.push(path)
    }
    roundRect(this.padPath, PAD.x, PAD.y, PAD.w, PAD.h, PAD.r)
    this.outside.rect(0, 0, CARD_W, CARD_H)
    roundRect(this.outside, PAD.x, PAD.y, PAD.w, PAD.h, PAD.r)
  }

  /** Everything back to an empty glass (the etching stays as it is). */
  rest() {
    this.g.fill(0)
    this.beam = 0
    this.beamA = 0
    this.wipe = 0
    this.verdict = 0
    this.lift = 0
    this.rx = 0
    this.ry = 0
    this.settle = 0
    this.tick = 0
    this.pulse = 0
    this.smear = 0
  }

  /** Figure `i` is now `digit`: its marks start from that numeral's ink. */
  setGlyph(i: number, digit: string) {
    if (this.glyph[i] === digit) return
    this.glyph[i] = digit
    const spots = this.spots(digit)
    const P = this.print
    const count = spots.length / 2
    const x = boxX(i) - BOX.w / 2
    for (let d = 0; d < P.dashes; d++) {
      if (P.band[d] !== i) continue
      const k = Math.min(count - 1, Math.floor(this.pick[d] * count)) * 2
      this.sx[d] = x + spots[k]
      this.sy[d] = BOX.y + spots[k + 1]
    }
  }

  /** Points inside a numeral's ink, measured from its box's corner. Drawn once per numeral at four times the size. */
  private spots(digit: string) {
    const cached = this.glyphs.get(digit)
    if (cached) return cached
    const k = 4
    const canvas = document.createElement('canvas')
    canvas.width = BOX.w * k
    canvas.height = BOX.h * k
    const c = canvas.getContext('2d', { willReadFrequently: true })!
    c.scale(k, k)
    c.font = this.font
    c.textAlign = 'center'
    c.textBaseline = 'alphabetic'
    const m = c.measureText(digit)
    const up = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent
    const down = m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent
    // the same place the stylesheet puts it: one line as tall as the box
    c.fillText(digit, BOX.w / 2, (BOX.h - (up + down)) / 2 + up)
    const data = c.getImageData(0, 0, canvas.width, canvas.height).data
    const found: number[] = []
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        if (data[(y * canvas.width + x) * 4 + 3] > 150) found.push((x + 0.5) / k, (y + 0.5) / k)
      }
    }
    if (!found.length) found.push(BOX.w / 2, BOX.h / 2)
    const spots = new Float32Array(found)
    this.glyphs.set(digit, spots)
    return spots
  }

  /** Paint the current numbers. Call it every frame: it does nothing when nothing changed. */
  draw() {
    const rect = this.ink.getBoundingClientRect()
    const ratio = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1
    // the backing store only ever grows, so a later, smaller reading can never soften it
    const want = Math.max(this.scale, Math.min(8, Math.round((rect.width / CARD_W) * ratio * 100) / 100))
    const state =
      `${this.etch}|${this.g.join(',')}|${this.beam}|${this.beamA}|${this.wipe}|${this.verdict}|${this.lift}|${this.rx}|${this.ry}|` +
      `${this.settle}|${this.tick}|${this.pulse}|${this.smear}|${this.palette.line.join()}|${this.palette.ink.join()}`
    if (want === this.scale && state === this.last) return
    this.last = state
    if (want !== this.scale && want > 0) {
      this.scale = want
      this.ink.width = Math.ceil(CARD_W * want)
      this.ink.height = Math.ceil(CARD_H * want)
      const g = Math.min(2, want)
      this.glow.width = Math.ceil(PAD.w * g)
      this.glow.height = Math.ceil(PAD.h * g)
    }
    if (!this.scale) return

    const ctx = this.ctx
    const gtx = this.gtx
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)
    ctx.clearRect(0, 0, CARD_W, CARD_H)
    const gs = this.glow.width / PAD.w
    gtx.setTransform(gs, 0, 0, gs, -PAD.x * gs, -PAD.y * gs)
    gtx.clearRect(PAD.x, PAD.y, PAD.w, PAD.h)
    ctx.lineCap = gtx.lineCap = 'round'
    ctx.lineJoin = gtx.lineJoin = 'round'

    this.etching()
    if (this.smear > 0.0005) this.smeared()
    else if (this.lift > 0.0005 || this.settle > 0.0005) this.lifted()
    else this.resting()
    this.reading()
    this.ring()
  }

  private tone(): RGB {
    return this.verdict === 2 ? this.palette.err : this.palette.ok
  }

  /** The outline in the glass: a dark groove with a lit edge. It appears from the core outward. */
  private etching() {
    const ctx = this.ctx
    const L = this.print.levels
    // under a lifted print the groove steps back a little, so the tick reads cleanly
    const dim = 1 - 0.45 * this.settle
    ctx.save()
    ctx.translate(PRINT.cx, PRINT.cy)
    for (let k = 0; k < L; k++) {
      const a = clamp01((this.etch * (L + 6) - k) / 6)
      if (a <= 0) break
      const flash = 4 * a * (1 - a)
      ctx.save()
      ctx.translate(0, 0.8)
      ctx.lineWidth = 1.5
      ctx.strokeStyle = `rgba(0,0,0,${0.6 * a})`
      ctx.stroke(this.levelPaths[k])
      ctx.restore()
      ctx.lineWidth = 1.15
      ctx.strokeStyle = `rgba(255,255,255,${(0.12 + 0.34 * flash) * a * dim})`
      ctx.stroke(this.levelPaths[k])
    }
    ctx.restore()
  }

  /** One mark in the air (or still in its numeral), added to the path of its alpha step. */
  private mark(d: number, t: number, clock: number, ex: number, ey: number, inX: number, inY: number, paths: Path2D[], top = STEPS - 1) {
    const sx = this.sx[d]
    const sy = this.sy[d]
    if (t <= 0) {
      // not off yet: a speck of the numeral
      const a = Math.min(1, clock / 0.05)
      const path = paths[Math.min(top, Math.floor(a * STEPS))]
      path.moveTo(sx, sy - 0.55)
      path.lineTo(sx, sy + 0.55)
      return
    }
    const e = fly(t)
    const u = 1 - e
    const ax = sx + this.outX[d]
    const ay = sy + this.outY[d]
    const bx = ex - inX
    const by = ey - inY
    const x = u * u * u * sx + 3 * u * u * e * ax + 3 * u * e * e * bx + e * e * e * ex
    const y = u * u * u * sy + 3 * u * u * e * ay + 3 * u * e * e * by + e * e * e * ey
    let dx = 3 * u * u * (ax - sx) + 6 * u * e * (bx - ax) + 3 * e * e * (ex - bx)
    let dy = 3 * u * u * (ay - sy) + 6 * u * e * (by - ay) + 3 * e * e * (ey - by)
    const l = Math.hypot(dx, dy) || 1
    dx /= l
    dy /= l
    // short as a speck, a streak at full speed, its own length as it lands
    const half = ((1.3 + (this.print.len[d] - 1.3) * e) * (1 + 1.5 * Math.sin(Math.PI * e))) / 2
    paths[top].moveTo(x - dx * half, y - dy * half)
    paths[top].lineTo(x + dx * half, y + dy * half)
  }

  /** Stroke marks that may be over the card or over the glass: light in the glass, ink outside it. */
  private strokeSplit(paths: Path2D[], light: RGB, ink: RGB, width: number, strength = 1) {
    const ctx = this.ctx
    ctx.lineWidth = width
    const same = light[0] === ink[0] && light[1] === ink[1] && light[2] === ink[2]
    for (let s = 0; s < STEPS; s++) {
      const a = ((s + 1) / STEPS) * strength
      if (same) {
        ctx.strokeStyle = css(light, a)
        ctx.stroke(paths[s])
        continue
      }
      ctx.save()
      ctx.clip(this.padPath)
      ctx.strokeStyle = css(light, a)
      ctx.stroke(paths[s])
      ctx.restore()
      ctx.save()
      ctx.clip(this.outside, 'evenodd')
      ctx.strokeStyle = css(ink, a)
      ctx.stroke(paths[s])
      ctx.restore()
    }
  }

  private steps() {
    return Array.from({ length: STEPS }, () => new Path2D())
  }

  /** The print on the glass: landed lines as whole ridges, the rest in the air. */
  private resting() {
    const P = this.print
    const ctx = this.ctx
    const gtx = this.gtx
    const cx = PRINT.cx
    const cy = PRINT.cy
    const turned = this.verdict ? PAD.y + this.wipe * PAD.h - cy : -1e9
    const plain = new Path2D()
    const toned = new Path2D()
    const air = this.steps()
    let flying = false
    let any = false

    for (const R of P.ridges) {
      const clock = this.g[R.band] * SWARM
      if (clock <= 0) continue
      const pts = R.pts
      let pen = 0
      for (let j = 0; j < R.count; j++) {
        const d = R.first + j
        const t = (clock - this.launch[d]) / this.flight[d]
        if (t >= 1) {
          const want = P.hy[d] < turned ? 2 : 1
          const path = want === 2 ? toned : plain
          const o = j * 4
          if (pen !== want) {
            path.moveTo(cx + pts[o], cy + pts[o + 1])
            pen = want
          }
          path.lineTo(cx + pts[o + 2], cy + pts[o + 3])
          path.lineTo(cx + pts[o + 4], cy + pts[o + 5])
          any = true
        } else {
          pen = 0
          flying = true
          this.mark(d, t, clock, cx + P.hx[d], cy + P.hy[d], this.inX[d], this.inY[d], air)
        }
      }
    }

    const tone = this.tone()
    if (any) {
      // light on the glass
      gtx.lineWidth = 3.4
      gtx.strokeStyle = css(this.palette.halo, 0.3)
      gtx.stroke(plain)
      gtx.strokeStyle = css(tone, 0.5)
      gtx.stroke(toned)
      // the lines
      ctx.lineWidth = 1.45
      ctx.strokeStyle = css(this.palette.line)
      ctx.stroke(plain)
      ctx.strokeStyle = css(toward(tone, 255, 0.22))
      ctx.stroke(toned)
      // they flare where the beam is on them
      if (this.beamA > 0.001) {
        const y = PAD.y + this.beam * PAD.h
        const lit = ctx.createLinearGradient(0, y - 26, 0, y + 2)
        lit.addColorStop(0, 'rgba(255,255,255,0)')
        lit.addColorStop(1, `rgba(255,255,255,${0.95 * this.beamA})`)
        ctx.save()
        ctx.beginPath()
        ctx.rect(PAD.x, y - 26, PAD.w, 28)
        ctx.clip()
        ctx.lineWidth = 2.2
        ctx.strokeStyle = lit
        ctx.stroke(plain)
        ctx.stroke(toned)
        ctx.restore()
      }
    }
    if (flying) {
      const done = this.verdict !== 0 && this.wipe >= 1
      this.strokeSplit(air, done ? toward(tone, 255, 0.22) : this.palette.line, done ? tone : this.palette.ink, 1.35)
    }
  }

  /** The print off the glass: every point is placed in space, tilted, and seen from the front. */
  private lifted() {
    const P = this.print
    const ctx = this.ctx
    const gtx = this.gtx
    const cx = PRINT.cx
    const cy = PRINT.cy
    const cosX = Math.cos(this.rx)
    const sinX = Math.sin(this.rx)
    const cosY = Math.cos(this.ry)
    const sinY = Math.sin(this.ry)
    const rise = this.lift * LIFT_Z
    const S = this.settle
    // most of the time goes to the order; each ridge's own move is quick, so few are in the air at once
    const SPREAD = 2.6
    const turned = this.verdict ? PAD.y + this.wipe * PAD.h - cy : -1e9
    const tone = this.tone()
    const near = EYE / (EYE - rise)

    const project = (x: number, y: number, z: number, out: Float32Array, at: number) => {
      const y1 = y * cosX - z * sinX
      const z1 = y * sinX + z * cosX
      const x2 = x * cosY + z1 * sinY
      const z2 = -x * sinY + z1 * cosY + rise
      const k = EYE / (EYE - z2)
      out[at] = cx + x2 * k
      out[at + 1] = cy + y1 * k - this.lift * 2
    }

    const plain = new Path2D()
    const toned = new Path2D()
    const shade = new Path2D()
    const xy = this.scratch
    const foot = this.foot

    if (this.tick < 1) {
      for (const R of P.ridges) {
        const pts = R.pts
        const n = pts.length / 2
        for (let i = 0; i < n; i++) {
          let x = pts[i * 2]
          let y = pts[i * 2 + 1]
          let z = 0
          if (S > 0) {
            const m = inOut(clamp01(S * (1 + SPREAD) - R.order[i] * SPREAD))
            x += (R.tick[i * 2] - x) * m
            y += (R.tick[i * 2 + 1] - y) * m
            z = Math.sin(Math.PI * m) * R.swing
          }
          project(x, y, z, xy, i * 2)
          foot[i * 2] = cx + x
          foot[i * 2 + 1] = cy + y + this.lift * 12
        }
        let pen = 0
        for (let j = 0; j < R.count; j++) {
          const want = P.hy[R.first + j] < turned ? 2 : 1
          const path = want === 2 ? toned : plain
          const o = j * 4
          if (pen !== want) {
            path.moveTo(xy[o], xy[o + 1])
            pen = want
          }
          path.lineTo(xy[o + 2], xy[o + 3])
          path.lineTo(xy[o + 4], xy[o + 5])
        }
        shade.moveTo(foot[0], foot[1])
        for (let i = 1; i < n; i++) shade.lineTo(foot[i * 2], foot[i * 2 + 1])
      }
    }

    // the clean tick takes over where the ridges have arrived
    const strands = new Path2D()
    if (this.tick > 0) {
      for (const s of P.strands) {
        const n = s.length / 2
        for (let i = 0; i < n; i++) {
          project(s[i * 2], s[i * 2 + 1], 0, xy, i * 2)
          if (i) {
            strands.lineTo(xy[i * 2], xy[i * 2 + 1])
            shade.lineTo(cx + s[i * 2], cy + s[i * 2 + 1] + this.lift * 12)
          } else {
            strands.moveTo(xy[0], xy[1])
            shade.moveTo(cx + s[0], cy + s[1] + this.lift * 12)
          }
        }
      }
    }

    // what it throws on the glass below: wider and softer the higher it is
    gtx.lineWidth = 4 + 5 * this.lift
    gtx.strokeStyle = css(tone, 0.5 - 0.1 * this.lift)
    gtx.stroke(shade)

    const width = (1.45 + 0.5 * S) * near
    const core = toward(tone, 255, 0.22)
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineWidth = width * 3
    ctx.strokeStyle = css(tone, 0.13)
    ctx.stroke(toned)
    ctx.stroke(strands)
    ctx.restore()
    ctx.lineWidth = width
    ctx.strokeStyle = css(this.palette.line)
    ctx.stroke(plain)
    ctx.strokeStyle = css(core)
    ctx.stroke(toned)
    if (this.tick > 0) {
      ctx.strokeStyle = css(core, this.tick)
      ctx.stroke(strands)
    }
  }

  /** A wipe is crossing the glass: lines behind it are dragged along into streaks and thin out. */
  private smeared() {
    const P = this.print
    const cx = PRINT.cx
    const cy = PRINT.cy
    const front = -HALF_W - 30 + this.smear * (2 * HALF_W + 190)
    const tone = this.tone()
    const paths = this.steps()
    const air = this.steps()

    for (let d = 0; d < P.dashes; d++) {
      const clock = this.g[P.band[d]] * SWARM
      if (clock <= 0) continue
      const behind = front - P.hx[d]
      const flip = P.tx[d] >= 0 ? 1 : -1
      let ex = cx + P.hx[d]
      let ey = cy + P.hy[d]
      let dx = P.tx[d] * flip
      let dy = P.ty[d] * flip
      let long = P.len[d]
      let keep = 1
      if (behind > 0) {
        // the wipe takes it along for a while, then leaves it behind as a streak
        const carry = 14 + 100 * this.ra[d] * this.ra[d]
        const moved = Math.min(behind, carry)
        const w = Math.min(1, behind / 16)
        ex += moved
        ey += (this.rb[d] - 0.5) * 3 * w
        dx = dx * (1 - w) + w
        dy = dy * (1 - w)
        const l = Math.hypot(dx, dy) || 1
        dx /= l
        dy /= l
        long += moved * (0.3 + 0.5 * this.rb[d])
        // wet at the edge of the wipe, thin once it has gone on; some of the ink comes off altogether
        const left = this.rb[d] < 0.3 ? 0.04 : 0.22 + 0.42 * this.ra[d]
        const dry = clamp01(behind / (carry + 46))
        keep = 1 + (left - 1) * dry * dry * (3 - 2 * dry)
      }
      if (keep < 0.1) continue
      const step = Math.min(STEPS - 1, Math.max(0, Math.round(keep * STEPS) - 1))
      const t = (clock - this.launch[d]) / this.flight[d]
      if (t < 1) {
        // on its way back to the box
        const reach = Math.hypot(this.inX[d], this.inY[d])
        this.mark(d, t, clock, ex, ey, dx * reach, dy * reach, air, step)
        continue
      }
      const path = paths[step]
      if (behind <= 0) {
        path.moveTo(ex - dx * long * 0.5, ey - dy * long * 0.5)
        path.lineTo(ex + dx * long * 0.5, ey + dy * long * 0.5)
      } else {
        // the streak trails behind the wipe
        path.moveTo(ex - dx * long, ey - dy * long)
        path.lineTo(ex, ey)
      }
    }

    const gtx = this.gtx
    gtx.lineWidth = 4
    for (let s = 0; s < STEPS; s++) {
      gtx.strokeStyle = css(tone, 0.5 * ((s + 1) / STEPS))
      gtx.stroke(paths[s])
    }
    // the wet edge of the wipe
    if (this.smear < 1) {
      const x = cx + front
      const edge = gtx.createLinearGradient(x - 46, 0, x + 6, 0)
      edge.addColorStop(0, 'rgba(255,255,255,0)')
      edge.addColorStop(0.85, `rgba(255,255,255,${0.2 * Math.sin(Math.PI * this.smear)})`)
      edge.addColorStop(1, 'rgba(255,255,255,0)')
      gtx.fillStyle = edge
      gtx.fillRect(x - 46, PAD.y, 52, PAD.h)
    }
    // streaks stay on the glass; only lines on their way home leave it
    const ctx = this.ctx
    const core = toward(tone, 255, 0.22)
    ctx.save()
    ctx.clip(this.padPath)
    ctx.lineWidth = 1.45
    for (let s = 0; s < STEPS; s++) {
      ctx.strokeStyle = css(core, (s + 1) / STEPS)
      ctx.stroke(paths[s])
    }
    ctx.restore()
    this.strokeSplit(air, core, tone, 1.35)
  }

  /** The reading beam: a line of light with a short trail, on the glass only. */
  private reading() {
    if (this.beamA <= 0.001) return
    const ctx = this.ctx
    const gtx = this.gtx
    const y = PAD.y + this.beam * PAD.h
    const c: RGB = this.verdict ? toward(this.tone(), 255, 0.15) : [255, 255, 255]
    const a = this.beamA

    const pool = gtx.createLinearGradient(0, y - 44, 0, y + 12)
    pool.addColorStop(0, css(c, 0))
    pool.addColorStop(0.78, css(c, 0.42 * a))
    pool.addColorStop(1, css(c, 0))
    gtx.fillStyle = pool
    gtx.fillRect(PAD.x, y - 44, PAD.w, 56)

    ctx.save()
    ctx.clip(this.padPath)
    const trail = ctx.createLinearGradient(0, y - 30, 0, y)
    trail.addColorStop(0, css(c, 0))
    trail.addColorStop(1, css(c, 0.2 * a))
    ctx.fillStyle = trail
    ctx.fillRect(PAD.x, y - 30, PAD.w, 30)
    const line = ctx.createLinearGradient(PAD.x, 0, PAD.x + PAD.w, 0)
    line.addColorStop(0, css(c, 0))
    line.addColorStop(0.16, css(c, 0.9 * a))
    line.addColorStop(0.5, css(toward(c, 255, 0.7), a))
    line.addColorStop(0.84, css(c, 0.9 * a))
    line.addColorStop(1, css(c, 0))
    ctx.fillStyle = line
    ctx.fillRect(PAD.x, y - 0.8, PAD.w, 1.6)
    ctx.restore()
  }

  /** One ring of light running out over the glass as the tick lands. */
  private ring() {
    if (this.pulse <= 0.001 || this.pulse >= 0.999) return
    const gtx = this.gtx
    const p = this.pulse
    gtx.beginPath()
    gtx.arc(PRINT.cx, PRINT.cy, 36 + p * 120, 0, Math.PI * 2)
    gtx.lineWidth = 16 - 8 * p
    gtx.strokeStyle = css(this.tone(), 0.6 * (1 - p) * (1 - p))
    gtx.stroke()
  }
}
