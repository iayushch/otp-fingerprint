/**
 * The fingerprint, as plain numbers. Everything here is seeded, so the same print is drawn on every screen.
 *
 * Ridges are the level lines of the distance to a short core line: nested loops, a whorl. They are bent a little
 * by a slow wobble, cut by a fingertip outline and broken here and there, the way real ridges end and start again.
 * Every ridge is then cut into short dashes of equal length: those are the fine lines a figure turns into.
 *
 * The print is shared out in six bands of equal line length, from the core outward, one per figure.
 * Each point of each ridge also knows where it goes when the print settles into the tick: onto one of a few
 * parallel strands, at the place straight above or below it.
 */
import { LENGTH } from './layout'

/** The print is worked out at one size and handed over this much larger. */
const SIZE = 1.16
/** Half the print's width (as handed over). */
export const HALF_W = 88 * SIZE
const MASK_W = 88
const MASK_H = 112

const CORE_X = -3
const CORE_Y = -9
/** Half the length of the core line. */
const SEG = 19
const KX = 0.87
const SHEAR = 0.055
const PITCH = 5
const R0 = 3.2
/** Spacing of the points along a ridge (before SIZE); a dash spans two of them. */
const STEP = 2.4

/** The tick: nine strands, this far apart. */
export const STRANDS = 9
const STRAND_GAP = 2.7
const STRAND_POINTS = 96

export interface Ridge {
  level: number
  /** Which figure draws it (0–5). */
  band: number
  /** Points along it: x, y, x, y… An even number of steps. */
  pts: Float32Array
  /** Where each point goes in the tick: x, y, x, y… */
  tick: Float32Array
  /** When each point sets off for the tick, 0–1. */
  order: Float32Array
  /** How far it swings toward the viewer on the way. */
  swing: number
  /** Its first dash in the flat dash lists, and how many it has. */
  first: number
  count: number
}

export interface Print {
  ridges: Ridge[]
  levels: number
  /** Number of dashes. Per dash: its centre, its direction, its length, its angle round the core, its band. */
  dashes: number
  hx: Float32Array
  hy: Float32Array
  tx: Float32Array
  ty: Float32Array
  len: Float32Array
  angle: Float32Array
  band: Uint8Array
  /** The clean strands of the tick, each x, y, x, y… from left to right. */
  strands: Float32Array[]
  core: { x: number; y: number }
}

/** A small seeded generator. */
export function seeded(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The fingertip outline: a little rounder at the top than at the bottom. */
function inside(x: number, y: number) {
  const hy = y < 2 ? MASK_H + 2 : MASK_H - 6
  return Math.pow(Math.abs(x) / MASK_W, 2.6) + Math.pow(Math.abs(y - 2) / hy, 2.6) <= 1
}

/** One closed loop at distance `r` from the core line, starting at its lowest point and going round by the left. */
function loop(r: number) {
  const xs: number[] = []
  const ys: number[] = []
  const as: number[] = []
  const amp = Math.min(1, r / 28) * 1.5
  const push = (qx: number, qy: number, nx: number, ny: number) => {
    const n = Math.sin(qx * 0.052 + qy * 0.021 + 1.3) + 0.7 * Math.sin(qy * 0.047 - qx * 0.026 + 2.4)
    const wx = qx + nx * n * amp
    const wy = qy + ny * n * amp
    xs.push(CORE_X + wx * KX + wy * SHEAR)
    ys.push(CORE_Y + wy)
    as.push(Math.atan2(qy, qx))
  }
  const fine = 0.5
  const quarter = Math.max(4, Math.ceil((Math.PI * r) / 2 / fine))
  const side = Math.ceil((2 * SEG) / fine)
  const top = Math.max(8, Math.ceil((Math.PI * r) / fine))
  for (let k = 0; k < quarter; k++) {
    const a = Math.PI / 2 + ((k / quarter) * Math.PI) / 2
    push(r * Math.cos(a), SEG + r * Math.sin(a), Math.cos(a), Math.sin(a))
  }
  for (let k = 0; k < side; k++) push(-r, SEG - (k / side) * 2 * SEG, -1, 0)
  for (let k = 0; k < top; k++) {
    const a = Math.PI + (k / top) * Math.PI
    push(r * Math.cos(a), -SEG + r * Math.sin(a), Math.cos(a), Math.sin(a))
  }
  for (let k = 0; k < side; k++) push(r, -SEG + (k / side) * 2 * SEG, 1, 0)
  for (let k = 0; k < quarter; k++) {
    const a = ((k / quarter) * Math.PI) / 2
    push(r * Math.cos(a), SEG + r * Math.sin(a), Math.cos(a), Math.sin(a))
  }
  return { xs, ys, as }
}

const wrap = (a: number) => {
  let v = a
  while (v > Math.PI) v -= 2 * Math.PI
  while (v < -Math.PI) v += 2 * Math.PI
  return v
}

/** Points at equal steps along a line, with an even number of steps. */
function resample(xs: number[], ys: number[]) {
  const n = xs.length
  const acc = new Float64Array(n)
  for (let i = 1; i < n; i++) acc[i] = acc[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1])
  const total = acc[n - 1]
  const steps = Math.max(2, 2 * Math.round(total / (2 * STEP)))
  const out = new Float32Array((steps + 1) * 2)
  let k = 0
  for (let s = 0; s <= steps; s++) {
    const at = (s / steps) * total
    while (k < n - 2 && acc[k + 1] < at) k++
    const span = acc[k + 1] - acc[k] || 1
    const f = Math.min(1, Math.max(0, (at - acc[k]) / span))
    out[s * 2] = xs[k] + (xs[k + 1] - xs[k]) * f
    out[s * 2 + 1] = ys[k] + (ys[k + 1] - ys[k]) * f
  }
  return out
}

/** The strands of the tick, as functions of x. */
function tickStrands() {
  // the middle line of the tick: down to the corner, then up to the tip
  let A = { x: -58, y: 3 }
  let B = { x: -19, y: 42 }
  let C = { x: 60, y: -45 }
  const half = ((STRANDS - 1) / 2) * STRAND_GAP
  const cap = half + 1
  // centre the whole mark on the print
  const shiftX = -(A.x - cap + C.x + cap) / 2
  const shiftY = -(C.y - cap + B.y + cap) / 2
  A = { x: A.x + shiftX, y: A.y + shiftY }
  B = { x: B.x + shiftX, y: B.y + shiftY }
  C = { x: C.x + shiftX, y: C.y + shiftY }

  const unit = (x: number, y: number) => {
    const l = Math.hypot(x, y)
    return { x: x / l, y: y / l }
  }
  const d1 = unit(B.x - A.x, B.y - A.y)
  const d2 = unit(C.x - B.x, C.y - B.y)
  const n1 = { x: -d1.y, y: d1.x }
  const n2 = { x: -d2.y, y: d2.x }
  const strands: Float32Array[] = []
  for (let s = 0; s < STRANDS; s++) {
    const o = (s - (STRANDS - 1) / 2) * STRAND_GAP
    // the ends follow a half circle, so the bundle has round caps
    const ext = Math.sqrt(Math.max(0, cap * cap - o * o))
    const line: { x: number; y: number }[] = [{ x: A.x + n1.x * o - d1.x * ext, y: A.y + n1.y * o - d1.y * ext }]
    if (o > 0.01) {
      // outside of the corner: a round turn
      const a0 = Math.atan2(n1.y, n1.x)
      const a1 = Math.atan2(n2.y, n2.x)
      const turns = 10
      for (let k = 0; k <= turns; k++) {
        const a = a0 + ((a1 - a0) * k) / turns
        line.push({ x: B.x + Math.cos(a) * o, y: B.y + Math.sin(a) * o })
      }
    } else {
      // inside of the corner: the two lines simply meet
      const m = o / (1 + n1.x * n2.x + n1.y * n2.y)
      line.push({ x: B.x + (n1.x + n2.x) * m, y: B.y + (n1.y + n2.y) * m })
    }
    line.push({ x: C.x + n2.x * o + d2.x * ext, y: C.y + n2.y * o + d2.y * ext })

    // the same line at equal steps of x
    const x0 = line[0].x
    const x1 = line[line.length - 1].x
    const out = new Float32Array(STRAND_POINTS * 2)
    let k = 0
    for (let i = 0; i < STRAND_POINTS; i++) {
      const x = x0 + ((x1 - x0) * i) / (STRAND_POINTS - 1)
      while (k < line.length - 2 && line[k + 1].x < x) k++
      const span = line[k + 1].x - line[k].x || 1
      const f = Math.min(1, Math.max(0, (x - line[k].x) / span))
      out[i * 2] = x * SIZE
      out[i * 2 + 1] = (line[k].y + (line[k + 1].y - line[k].y) * f) * SIZE
    }
    strands.push(out)
  }
  return strands
}

/** The y of a strand at `x` (between its ends). */
function strandY(strand: Float32Array, x: number) {
  const x0 = strand[0]
  const x1 = strand[(STRAND_POINTS - 1) * 2]
  const f = Math.min(1, Math.max(0, (x - x0) / (x1 - x0))) * (STRAND_POINTS - 1)
  const i = Math.min(STRAND_POINTS - 2, Math.floor(f))
  const t = f - i
  return strand[i * 2 + 1] + (strand[i * 2 + 3] - strand[i * 2 + 1]) * t
}

export function makePrint(seed = 482916): Print {
  const rnd = seeded(seed)
  const raw: { level: number; pts: Float32Array; start: number }[] = []
  let prevBreaks: number[] = []
  let level = 0

  for (let r = R0; r < 150; r += PITCH, level++) {
    const { xs, ys, as } = loop(r)
    const n = xs.length
    const keep = new Uint8Array(n)
    let any = false
    for (let i = 0; i < n; i++) {
      keep[i] = inside(xs[i], ys[i]) ? 1 : 0
      if (keep[i]) any = true
    }
    if (!any) {
      if (level > 12) break
      continue
    }
    const acc = new Float64Array(n + 1)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      acc[i + 1] = acc[i] + Math.hypot(xs[j] - xs[i], ys[j] - ys[i])
    }
    const around = acc[n]

    // where this ridge is broken: [position along it, width]
    const breaks: [number, number][] = []
    if (level === 0) breaks.push([0, around * 0.56])
    else if (level === 1) breaks.push([around * 0.02, 13])
    else {
      const count = 1 + (rnd() < 0.5 ? 1 : 0) + (around > 380 && rnd() < 0.55 ? 1 : 0)
      for (let b = 0; b < count; b++) {
        for (let attempt = 0; attempt < 14; attempt++) {
          const at = rnd() * around
          let i = 0
          while (i < n - 1 && acc[i + 1] < at) i++
          const a = as[i]
          if (prevBreaks.some((p) => Math.abs(wrap(p - a)) < 0.34)) continue
          if (breaks.some(([s]) => Math.min(Math.abs(s - at), around - Math.abs(s - at)) < 44)) continue
          breaks.push([at, rnd() < 0.28 ? 14 + rnd() * 18 : 5.5 + rnd() * 3.5])
          break
        }
      }
    }
    const nowBreaks: number[] = []
    for (const [at, width] of breaks) {
      for (let i = 0; i < n; i++) {
        const d = Math.abs(acc[i] - at)
        if (Math.min(d, around - d) < width / 2) keep[i] = 0
      }
      let i = 0
      while (i < n - 1 && acc[i + 1] < at) i++
      nowBreaks.push(as[i])
    }
    prevBreaks = nowBreaks

    // the pieces that are left, going round once
    let from = 0
    while (from < n && keep[from]) from++
    if (from === n) from = 0
    for (let c = 0; c < n; ) {
      let i = (from + c) % n
      if (!keep[i]) {
        c++
        continue
      }
      const px: number[] = []
      const py: number[] = []
      const start = as[i]
      while (c < n && keep[i]) {
        px.push(xs[i])
        py.push(ys[i])
        c++
        i = (from + c) % n
      }
      let length = 0
      for (let k = 1; k < px.length; k++) length += Math.hypot(px[k] - px[k - 1], py[k] - py[k - 1])
      if (length >= 9) raw.push({ level, pts: resample(px, py).map((v) => v * SIZE), start })
    }
  }

  const levels = raw.reduce((m, r) => Math.max(m, r.level), 0) + 1
  raw.sort((a, b) => a.level - b.level || a.start - b.start)
  const dashes = raw.reduce((sum, r) => sum + (r.pts.length / 2 - 1) / 2, 0)

  const strands = tickStrands()
  const print: Print = {
    ridges: [],
    levels,
    dashes,
    hx: new Float32Array(dashes),
    hy: new Float32Array(dashes),
    tx: new Float32Array(dashes),
    ty: new Float32Array(dashes),
    len: new Float32Array(dashes),
    angle: new Float32Array(dashes),
    band: new Uint8Array(dashes),
    strands,
    core: { x: CORE_X * SIZE, y: CORE_Y * SIZE },
  }

  let d = 0
  for (const r of raw) {
    const points = r.pts.length / 2
    const count = (points - 1) / 2
    // bands of equal line length, whole ridges
    const band = Math.min(LENGTH - 1, Math.floor(((d + count / 2) / dashes) * LENGTH))
    const strand = strands[r.level % STRANDS]
    const x0 = strand[0]
    const x1 = strand[(STRAND_POINTS - 1) * 2]
    const tick = new Float32Array(points * 2)
    const order = new Float32Array(points)
    // the outermost ridges leave first, and each one lays itself down from the tick's short arm to its tip
    const depth = 1 - r.level / Math.max(1, levels - 1)
    for (let i = 0; i < points; i++) {
      const u = Math.min(1, Math.max(0, (r.pts[i * 2] + HALF_W) / (2 * HALF_W)))
      const x = x0 + (x1 - x0) * u
      tick[i * 2] = x
      tick[i * 2 + 1] = strandY(strand, x)
      order[i] = 0.86 * depth + 0.14 * u
    }
    for (let j = 0; j < count; j++) {
      const o = j * 4
      const ax = r.pts[o]
      const ay = r.pts[o + 1]
      const bx = r.pts[o + 4]
      const by = r.pts[o + 5]
      const l = Math.hypot(bx - ax, by - ay) || 1
      print.hx[d + j] = r.pts[o + 2]
      print.hy[d + j] = r.pts[o + 3]
      print.tx[d + j] = (bx - ax) / l
      print.ty[d + j] = (by - ay) / l
      print.len[d + j] = l
      print.angle[d + j] = Math.atan2(r.pts[o + 3] - CORE_Y * SIZE, r.pts[o + 2] - CORE_X * SIZE)
      print.band[d + j] = band
    }
    print.ridges.push({ level: r.level, band, pts: r.pts, tick, order, swing: 14 + rnd() * 30, first: d, count })
    d += count
  }
  return print
}
