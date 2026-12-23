/**
 * Timelines. They only tween the engine's numbers (and a few boxes of the card); the engine paints.
 *
 * Seconds. T6 = the sixth figure goes in, V = the verdict is shown: the answer is in and the last line has landed.
 *
 *   figure   0.00 the numeral appears as fine marks · 0.00–0.16 they leave it · each flies 0.30–0.36 (SWARM 0.52)
 *   waiting  if the answer is not in at T6 + 0.52, a white beam reads the print every PASS until it is
 *   right    V+0.00 green beam down, ridges turn as it passes        V+0.26 the print lifts off the glass and tilts
 *            V+0.40 ridges settle into the tick, short arm first     V+0.62 it turns to face you
 *            V+1.00 the tick is whole: one ring of light             V+1.06 the next step rises in
 *   wrong    V+0.00 red beam down                                    V+0.30 a wipe crosses, lines drag into streaks
 *            V+0.60 what is left drains back into the boxes          V+1.00 boxes empty · V+1.04 ready again
 */
import gsap from 'gsap'
import { SWARM, type Engine } from './engine'
import { LENGTH } from './layout'
import { SPRINGS, springDuration, springEase } from './spring'

export { SWARM }
/** A pasted code goes in one figure after another, this far apart. */
export const PASTE_GAP = 0.07
/** One pass of the white beam while the answer is awaited. */
export const PASS = 0.4

/** From the last key to the last line landing. */
export const arrival = (run: boolean, count = LENGTH) => (run ? (count - 1) * PASTE_GAP : 0) + SWARM

/** The parts of the card that take part in a verdict. */
export interface Stagehands {
  pad: HTMLElement | null
  row: HTMLElement | null
  boxes: HTMLElement[]
  figures: HTMLElement[]
}

export interface SuccessCues {
  onVerdict(): void
  onLift(): void
  onTick(): void
  onActions(): void
  onDone(): void
}

export interface FailureCues {
  onVerdict(): void
  onSmear(): void
  onDrain(): void
  onCleared(): void
  onReady(): void
}

/** The glass shows its outline, from the core outward. */
export function intro(e: Engine, reduce: boolean) {
  gsap.killTweensOf(e, 'etch')
  if (reduce) {
    e.etch = 1
    return gsap.timeline()
  }
  e.etch = 0.12
  return gsap.to(e, { etch: 1, duration: 0.7, ease: 'power2.out' })
}

/** Figure `i` goes in: its marks leave the numeral and draw its sixth of the print. */
export function figure(e: Engine, i: number, digit: string, delay: number, reduce: boolean) {
  e.setGlyph(i, digit)
  gsap.killTweensOf(e.g, String(i))
  if (reduce) {
    e.g[i] = 1
    return gsap.timeline()
  }
  return gsap.to(e.g, { [i]: 1, duration: SWARM * (1 - e.g[i]), ease: 'none', delay })
}

/** Figure `i` is deleted: its lines fly home and are gone. */
export function unfigure(e: Engine, i: number, reduce: boolean) {
  gsap.killTweensOf(e.g, String(i))
  if (reduce) {
    e.g[i] = 0
    return gsap.timeline()
  }
  return gsap.to(e.g, { [i]: 0, duration: 0.28 * e.g[i], ease: 'power1.in' })
}

/** One pass of the white beam. */
export function read(e: Engine, reduce: boolean) {
  const tl = gsap.timeline()
  if (reduce) return tl
  tl.set(e, { beam: 0, beamA: 1 }, 0)
  tl.to(e, { beam: 1, duration: PASS - 0.04, ease: 'power1.inOut' }, 0)
  tl.set(e, { beamA: 0 }, PASS - 0.04)
  return tl
}

/** No answer came: the beam goes out and the print stays as it is. */
export function release(e: Engine) {
  gsap.killTweensOf(e, 'beam,beamA')
  return gsap.to(e, { beamA: 0, duration: 0.15, ease: 'power1.out' })
}

export function success(e: Engine, stage: Stagehands, cue: SuccessCues, reduce: boolean) {
  const tl = gsap.timeline()
  gsap.killTweensOf(e, 'beam,beamA')

  if (reduce) {
    tl.call(() => {
      e.verdict = 1
      e.wipe = 1
      e.lift = 1
      e.settle = 1
      e.tick = 1
      e.beamA = 0
      cue.onVerdict()
      cue.onLift()
      cue.onTick()
    })
    tl.set(stage.pad, { '--fp-tone': 1 }, 0)
    tl.to(stage.row, { opacity: 0, duration: 0.2 }, 0)
    tl.call(cue.onActions, [], 0.2)
    tl.call(cue.onDone, [], 0.4)
    return tl
  }

  // the beam: green from its first frame, and the ridges turn exactly at its line
  tl.call(() => {
    e.verdict = 1
    e.wipe = 0
    e.beam = 0
    e.beamA = 1
    cue.onVerdict()
  })
  tl.to(e, { beam: 1, wipe: 1, duration: 0.34, ease: 'power1.inOut' }, 0)
  tl.to(e, { beamA: 0, duration: 0.1, ease: 'power1.in' }, 0.28)
  tl.to(stage.pad, { '--fp-tone': 1, duration: 0.5, ease: 'power2.out' }, 0.06)

  // off the glass: the outline stays behind, so the gap can be seen
  tl.call(cue.onLift, [], 0.26)
  tl.to(e, { lift: 1, duration: 0.42, ease: 'power3.out' }, 0.26)
  tl.to(e, { rx: 0.5, ry: -0.34, duration: 0.36, ease: 'power2.out' }, 0.26)

  // every ridge onto its strand of the tick
  tl.to(e, { settle: 1, duration: 0.62, ease: 'none' }, 0.4)
  tl.to(e, { rx: 0, ry: 0, duration: springDuration(SPRINGS.face), ease: springEase(SPRINGS.face) }, 0.62)
  tl.to(e, { tick: 1, duration: 0.12, ease: 'none' }, 0.9)

  tl.call(cue.onTick, [], 1.0)
  tl.fromTo(e, { pulse: 0 }, { pulse: 1, duration: 0.7, ease: 'power2.out', immediateRender: false }, 1.0)

  // the code has done its work
  tl.to(stage.row, { opacity: 0, y: 6, duration: 0.22, ease: 'power1.in' }, 0.5)
  tl.call(cue.onActions, [], 1.06)
  tl.call(cue.onDone, [], 1.4)
  return tl
}

export function failure(e: Engine, stage: Stagehands, cue: FailureCues, reduce: boolean) {
  const tl = gsap.timeline()
  gsap.killTweensOf(e, 'beam,beamA')

  const clear = () => {
    // every tween on these numbers has ended by now; make sure none writes after this
    gsap.killTweensOf(e.g)
    gsap.killTweensOf(e, 'smear,wipe,beam,beamA')
    e.rest()
    cue.onCleared()
  }

  if (reduce) {
    tl.call(() => {
      e.verdict = 2
      e.wipe = 1
      cue.onVerdict()
      cue.onSmear()
    })
    tl.fromTo(stage.boxes, { '--fp-bad': 1 }, { '--fp-bad': 0, duration: 0.8, ease: 'power1.in', immediateRender: false }, 0)
    tl.call(clear, [], 0.6)
    tl.call(cue.onReady, [], 0.64)
    return tl
  }

  tl.call(() => {
    e.verdict = 2
    e.wipe = 0
    e.beam = 0
    e.beamA = 1
    cue.onVerdict()
  })
  tl.to(e, { beam: 1, wipe: 1, duration: 0.3, ease: 'power1.inOut' }, 0)
  tl.to(e, { beamA: 0, duration: 0.1, ease: 'power1.in' }, 0.24)
  tl.fromTo(stage.pad, { '--fp-tone': 0 }, { '--fp-tone': 1, duration: 0.24, ease: 'power2.out', immediateRender: false }, 0.04)
  tl.fromTo(stage.boxes, { '--fp-bad': 0 }, { '--fp-bad': 1, duration: 0.2, ease: 'power2.out', immediateRender: false }, 0.04)

  // the wipe: left to right, like a thumb over wet ink
  tl.call(cue.onSmear, [], 0.3)
  tl.to(e, { smear: 1, duration: 0.46, ease: 'power2.inOut' }, 0.3)
  tl.fromTo(
    stage.row,
    { x: 9 },
    { x: 0, duration: springDuration(SPRINGS.shake), ease: springEase(SPRINGS.shake), immediateRender: false },
    0.3,
  )

  // what is left runs back into the boxes it came from
  tl.call(cue.onDrain, [], 0.58)
  for (let i = 0; i < LENGTH; i++) {
    tl.to(e.g, { [i]: 0, duration: 0.33, ease: 'none' }, 0.58 + i * 0.012)
  }
  tl.to(stage.figures, { opacity: 0, duration: 0.14, ease: 'power1.in' }, 0.86)
  tl.to(stage.pad, { '--fp-tone': 0, duration: 0.3, ease: 'power1.in' }, 0.7)
  tl.to(stage.boxes, { '--fp-bad': 0, duration: 0.24, ease: 'power1.in' }, 0.86)
  tl.call(clear, [], 1.0)
  tl.call(cue.onReady, [], 1.04)
  return tl
}
