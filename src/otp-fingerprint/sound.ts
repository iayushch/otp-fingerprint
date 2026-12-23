/**
 * The card's own small sounds. Plain audio elements, made once and reused.
 * The six figures play six rising notes that stop one short of home; only a code that is right plays the last one.
 */
import note1 from './assets/sfx/note-1.mp3'
import note2 from './assets/sfx/note-2.mp3'
import note3 from './assets/sfx/note-3.mp3'
import note4 from './assets/sfx/note-4.mp3'
import note5 from './assets/sfx/note-5.mp3'
import note6 from './assets/sfx/note-6.mp3'
import noteHome from './assets/sfx/note-home.mp3'
import tap from './assets/sfx/set.mp3'
import bloom from './assets/sfx/bloom.mp3'
import whoosh from './assets/sfx/whoosh.mp3'
import no from './assets/sfx/no.mp3'
import pop from './assets/sfx/pop.mp3'
import drop1 from './assets/sfx/drop-1.mp3'
import drop2 from './assets/sfx/drop-2.mp3'
import drop3 from './assets/sfx/drop-3.mp3'
import drop4 from './assets/sfx/drop-4.mp3'
import drop5 from './assets/sfx/drop-5.mp3'
import drop6 from './assets/sfx/drop-6.mp3'

/** [file, level 0–1, how many may ring at once] */
const CLIPS = {
  'note-1': [note1, 0.6, 2], // a figure is entered
  'note-2': [note2, 0.6, 2],
  'note-3': [note3, 0.6, 2],
  'note-4': [note4, 0.6, 2],
  'note-5': [note5, 0.6, 2],
  'note-6': [note6, 0.6, 2],
  'note-home': [noteHome, 0.8, 1], // the tick is whole: the note the six were leading to
  tap: [tap, 0.6, 3], // the beam starts a pass
  bloom: [bloom, 0.55, 1], // the print leaves the glass
  whoosh: [whoosh, 0.5, 1], // the wipe
  no: [no, 0.7, 1], // refused: two damped notes, falling
  pop: [pop, 0.55, 1], // the next action arrives
  'drop-1': [drop1, 0.42, 1], // a figure is taken back
  'drop-2': [drop2, 0.42, 1],
  'drop-3': [drop3, 0.42, 1],
  'drop-4': [drop4, 0.42, 1],
  'drop-5': [drop5, 0.42, 1],
  'drop-6': [drop6, 0.42, 1],
} as const satisfies Record<string, readonly [string, number, number]>

export type SoundName = keyof typeof CLIPS

type Pool = { els: HTMLAudioElement[]; next: number }
let pools: Record<string, Pool> | null = null

function ready() {
  if (pools || typeof Audio === 'undefined') return pools
  pools = {}
  for (const [name, [src, , voices]] of Object.entries(CLIPS)) {
    pools[name] = {
      next: 0,
      els: Array.from({ length: voices }, () => {
        const a = new Audio(src)
        a.preload = 'auto'
        return a
      }),
    }
  }
  return pools
}

/** Load the clips ahead of the first sound, so it starts on the beat. */
export function preload() {
  ready()
}

/** Play a sound now. Call it on the frame of its cause. */
export function play(name: SoundName, volume = 1) {
  const pool = ready()?.[name]
  if (!pool) return
  const a = pool.els[pool.next]
  pool.next = (pool.next + 1) % pool.els.length
  a.volume = Math.min(1, Math.max(0, CLIPS[name][1] * volume))
  a.currentTime = 0
  a.play().catch(() => {}) // browsers stay silent until the first tap or key: that is fine
}
