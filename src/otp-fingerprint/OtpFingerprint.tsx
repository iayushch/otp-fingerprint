import './otp-fingerprint.css'
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react'
import gsap from 'gsap'
import * as C from './choreography'
import { Engine, rgb, type Palette } from './engine'
import { Swap } from './Swap'
import { CARD_H, CARD_W, LENGTH } from './layout'
import { SPRINGS, springDuration, springEase } from './spring'
import { MAX_ATTEMPTS, resendCode, resetCodeService, verifyCode, type VerifyResult } from './service'
import { play, preload, type SoundName } from './sound'

export interface OtpFingerprintHandle {
  focus(): void
  typeDigit(digit: string): void
  backspace(): void
  /** Paste a code (separators are ignored): the figures go in one after another. */
  paste(text: string): void
  submit(): void
  reset(): void
}

export interface OtpFingerprintProps {
  ref?: Ref<OtpFingerprintHandle>
  theme?: 'light' | 'dark'
  /** The colour of the lit ridges while a code is entered. */
  accent?: string
  /** Where the code was sent, shown under the title. */
  destination?: string
  /** Seconds before a new code can be requested. */
  resendAfter?: number
  /** Tries a code gets. */
  attempts?: number
  autoFocus?: boolean
  sound?: boolean
  verify?: (code: string) => Promise<VerifyResult>
  resend?: () => Promise<void>
  /** Fires the moment the server answers. */
  onResult?: (result: VerifyResult) => void
  /** Fires as the tick lands ('success') or the wipe starts ('error'): play a haptic here. */
  onFeedback?: (kind: 'success' | 'error') => void
  /** Fires once the tick is whole and the button is in: navigate from here, so the animation is never cut off. */
  onVerified?: (code: string) => void
  /** The Continue button. Without it, Continue starts over. */
  onContinue?: () => void
}

type Stage = 'entry' | 'checking' | 'verified' | 'locked'
type Notice =
  | { kind: 'none' }
  | { kind: 'checking' }
  | { kind: 'wrong'; code: string; left: number }
  | { kind: 'locked' }
  | { kind: 'offline' }
  | { kind: 'sending' }
  | { kind: 'sent' }
  | { kind: 'resendFailed' }

const OK = '#30D158'
const ERR = '#FF453A'
const INK_LIGHT = '#0B0B0F'

/** Any CSS colour → #rrggbb. Falls back to the default. */
function toHex(color: string, fallback = '#EEF4FF') {
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) return color
  if (typeof document === 'undefined') return fallback
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return fallback
  const probe = '#010203'
  ctx.fillStyle = probe
  ctx.fillStyle = color
  const v = String(ctx.fillStyle)
  if (v === probe) return fallback
  if (v.startsWith('#')) return v
  const n = v.match(/\d+(\.\d+)?/g)
  return n && n.length >= 3 ? '#' + n.slice(0, 3).map((c) => Math.round(Number(c)).toString(16).padStart(2, '0')).join('') : fallback
}

/** The code inside pasted text: "Your code is 482 916" → 482916; otherwise every digit, in order. */
function extractCode(text: string) {
  const grouped = text.match(/(?<!\d)(\d{3})[\s-]?(\d{3})(?!\d)/)
  return grouped ? grouped[1] + grouped[2] : text.replace(/\D/g, '')
}

function useReducedMotion() {
  const query = '(prefers-reduced-motion: reduce)'
  const [reduce, setReduce] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches)
  useEffect(() => {
    const m = window.matchMedia?.(query)
    if (!m) return
    const on = () => setReduce(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return reduce
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
const NOTES = ['note-1', 'note-2', 'note-3', 'note-4', 'note-5', 'note-6'] as const
const DROPS = ['drop-1', 'drop-2', 'drop-3', 'drop-4', 'drop-5', 'drop-6'] as const

export function OtpFingerprint({
  ref,
  theme = 'dark',
  accent = '#EEF4FF',
  destination = '+91 98••• ••821',
  resendAfter = 30,
  attempts = MAX_ATTEMPTS,
  autoFocus = false,
  sound = true,
  verify = verifyCode,
  resend = resendCode,
  onResult,
  onFeedback,
  onVerified,
  onContinue,
}: OtpFingerprintProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const continueRef = useRef<HTMLButtonElement>(null)
  const inkRef = useRef<HTMLCanvasElement>(null)
  const glowRef = useRef<HTMLCanvasElement>(null)
  const engine = useRef<Engine | null>(null)
  const reduce = useReducedMotion()

  const [code, setCode] = useState('')
  /** What the boxes show: the code, or a rejected code while its lines drain back. */
  const [shown, setShown] = useState('')
  const [stage, setStage] = useState<Stage>('entry')
  const [notice, setNotice] = useState<Notice>({ kind: 'none' })
  const [left, setLeft] = useState(attempts)
  const [verified, setVerified] = useState(false)
  const [denied, setDenied] = useState(false)
  const [done, setDone] = useState(false)
  const [focused, setFocused] = useState(false)
  const [announce, setAnnounce] = useState('')
  const [secondsLeft, setSecondsLeft] = useState(resendAfter)

  const codeRef = useRef('')
  const stageRef = useRef<Stage>('entry')
  const leftRef = useRef(attempts)
  const focusedRef = useRef(false)
  /** Typed on a real keyboard: then focus follows the flow to Continue; taps and paste keep it calm. */
  const keyboardRef = useRef(false)
  const runRef = useRef(0)
  const busyUntil = useRef(0)
  const live = useRef<gsap.core.Animation[]>([])
  const deadline = useRef(0)
  const sendingRef = useRef(false)
  const [sending, setSending] = useState(false)
  /** Focus the input once React has re-enabled it (a disabled input cannot take focus). */
  const focusAfterCommit = useRef(false)
  const soundRef = useRef(sound)
  soundRef.current = sound

  const palette = useMemo<Palette>(() => {
    const line = rgb(toHex(accent))
    return { line, halo: line, ink: theme === 'light' ? rgb(INK_LIGHT) : line, ok: rgb(OK), err: rgb(ERR) }
  }, [accent, theme])
  if (engine.current) engine.current.palette = palette

  const now = () => gsap.globalTimeline.time()
  const track = <T extends gsap.core.Animation>(a: T) => {
    live.current.push(a)
    if (live.current.length > 120) live.current = live.current.filter((x) => x.isActive() || x.progress() < 1)
    return a
  }
  const at = (time: number, fn: () => void) => track(gsap.timeline().call(fn, [], Math.max(0, time - now())))
  const sfx = (name: SoundName, volume = 1) => {
    if (soundRef.current) play(name, volume)
  }
  const setStageNow = (s: Stage) => {
    stageRef.current = s
    setStage(s)
  }
  const setLeftNow = (n: number) => {
    leftRef.current = n
    setLeft(n)
  }
  const parts = (name: string) => Array.from(rootRef.current?.querySelectorAll<HTMLElement>(`[data-part="${name}"]`) ?? [])
  const hands = (): C.Stagehands => ({ pad: parts('pad')[0] ?? null, row: parts('row')[0] ?? null, boxes: parts('box'), figures: parts('figure') })

  /** Everything outside the glass back to its resting look. */
  function restHtml() {
    const html = ['pad', 'row', 'box', 'figure', 'actions', 'continue'].flatMap(parts)
    gsap.killTweensOf(html)
    gsap.set(html, { clearProps: 'all' })
  }

  /* ------------------------------------------------------------------ mount */
  useLayoutEffect(() => {
    const e = new Engine(inkRef.current!, glowRef.current!, palette)
    engine.current = e
    const figure = parts('figure')[0]
    if (figure) e.font = getComputedStyle(figure).font
    restHtml()
    // the mock keeps its attempts in module state: every fresh mount starts with all of them
    if (verify === verifyCode) resetCodeService()
    // the glass opens by showing its outline
    track(C.intro(e, reduce))
    const paint = () => e.draw()
    gsap.ticker.add(paint)
    paint()
    return () => {
      // a request still in flight must not call back into an unmounted card
      runRef.current++
      gsap.ticker.remove(paint)
      live.current.forEach((a) => a.kill())
      live.current = []
      gsap.killTweensOf(e)
      gsap.killTweensOf(e.g)
      engine.current = null
    }
  }, [])

  useLayoutEffect(() => {
    if (focusAfterCommit.current && stage === 'entry') {
      focusAfterCommit.current = false
      focusInput()
    }
  }, [stage])

  useEffect(() => {
    if (sound) preload()
  }, [sound])

  useEffect(() => {
    if (autoFocus) focusInput()
  }, [])

  /* -------------------------------------------------------------- countdown */
  const restartCountdown = () => {
    deadline.current = Date.now() + resendAfter * 1000
    setSecondsLeft(resendAfter)
  }
  useEffect(() => {
    restartCountdown()
    const id = window.setInterval(() => {
      const s = Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000))
      setSecondsLeft((prev) => (prev === s ? prev : s))
    }, 200)
    return () => window.clearInterval(id)
  }, [resendAfter])

  /* ----------------------------------------------------------------- focus */
  function setFocus(on: boolean) {
    focusedRef.current = on
    setFocused(on)
  }

  function focusInput() {
    if (stageRef.current !== 'entry') return
    setFocus(true)
    inputRef.current?.focus({ preventScroll: true })
  }

  /** Paste and Resend belong to typing: they step back while the print is read. */
  function showActions(on: boolean) {
    gsap.to(parts('actions'), { opacity: on ? 1 : 0, duration: on ? 0.25 : 0.16, ease: 'power1.out', overwrite: 'auto' })
  }

  /* --------------------------------------------------------------- the code */
  function apply(raw: string, opts: { run?: boolean } = {}) {
    if (stageRef.current !== 'entry') return
    const e = engine.current
    if (!e) return
    const next = raw.replace(/\D/g, '').slice(0, LENGTH)
    const prev = codeRef.current
    if (next === prev) return

    let same = 0
    while (same < prev.length && same < next.length && prev[same] === next[same]) same++
    const run = opts.run ?? next.length - prev.length > 1

    // figures that are gone: their lines fly home, last one first
    for (let i = prev.length - 1; i >= same; i--) track(C.unfigure(e, i, reduce))
    if (next.length < prev.length) sfx(DROPS[next.length], 0.8)
    // new figures: at once for a key, one after another for a pasted code
    const figures = parts('figure')
    const boxes = parts('box')
    for (let i = same; i < next.length; i++) {
      const delay = run ? (i - same) * C.PASTE_GAP : 0
      track(C.figure(e, i, next[i], delay, reduce))
      gsap.killTweensOf([figures[i], boxes[i]])
      track(gsap.fromTo(figures[i], { opacity: 0 }, { opacity: 1, duration: 0.14, ease: 'power1.out', delay }))
      if (!reduce) track(gsap.fromTo(boxes[i], { '--fp-flash': 1 }, { '--fp-flash': 0, duration: 0.5, ease: 'power2.out', delay }))
      at(now() + delay, () => sfx(NOTES[i]))
    }
    busyUntil.current = now() + C.arrival(run, Math.max(1, next.length - same))

    codeRef.current = next
    setCode(next)
    setShown(next)
    setNotice((n) => (n.kind === 'wrong' || n.kind === 'offline' || n.kind === 'sent' || n.kind === 'resendFailed' ? { kind: 'none' } : n))
    if (next.length === LENGTH) void submit()
  }

  async function submit() {
    const e = engine.current
    const current = codeRef.current
    if (!e || current.length < LENGTH || stageRef.current !== 'entry') return
    const run = ++runRef.current
    const hadFocus = focusedRef.current
    setStageNow('checking')
    setAnnounce('Checking the code')
    showActions(false)
    // the field lets go while the print is read: on a phone the keyboard leaves
    at(now() + 0.12, () => run === runRef.current && inputRef.current?.blur())

    let answered = false
    let result: VerifyResult | null = null
    let passes = 0

    const present = () => {
      if (!result) {
        // no answer (network): the beam goes out, the code stays, offer a retry
        track(C.release(e))
        setStageNow('entry')
        setNotice({ kind: 'offline' })
        setAnnounce('Couldn’t check the code. Try again.')
        showActions(true)
        if (hadFocus) focusInput()
        return
      }

      if (result.ok) {
        setStageNow('verified')
        setAnnounce('Code verified.')
        track(
          C.success(
            e,
            hands(),
            {
              onVerdict: () => {
                sfx('tap')
                setVerified(true)
                setNotice({ kind: 'none' })
              },
              onLift: () => sfx('bloom'),
              onTick: () => {
                sfx('note-home')
                feedback('success')
              },
              onActions: () => {
                sfx('pop')
                setDone(true)
                const row = parts('continue')
                gsap.fromTo(row, { opacity: 0 }, { opacity: 1, duration: 0.2, ease: 'power1.out' })
                if (!reduce) gsap.fromTo(row, { y: 14 }, { y: 0, duration: springDuration(SPRINGS.rise), ease: springEase(SPRINGS.rise) })
              },
              onDone: () => {
                if (keyboardRef.current) continueRef.current?.focus({ preventScroll: true })
                onVerified?.(current)
              },
            },
            reduce,
          ),
        )
        return
      }

      // wrong code: the value is gone and the try is spent now; the glass shows it
      const remaining = Math.max(0, result.attemptsLeft)
      codeRef.current = ''
      setCode('')
      setAnnounce(remaining > 0 ? `Incorrect code. ${remaining} ${remaining === 1 ? 'try' : 'tries'} left.` : 'Too many tries. Get a new code.')
      track(
        C.failure(
          e,
          hands(),
          {
            onVerdict: () => {
              sfx('no')
              setDenied(true)
              setLeftNow(remaining)
              setNotice(remaining > 0 ? { kind: 'wrong', code: current, left: remaining } : { kind: 'locked' })
            },
            onSmear: () => {
              sfx('whoosh')
              feedback('error')
            },
            onDrain: () => sfx(DROPS[0], 0.7),
            onCleared: () => {
              setShown('')
              gsap.set(parts('figure'), { clearProps: 'all' })
            },
            onReady: () => {
              setDenied(false)
              setStageNow(remaining > 0 ? 'entry' : 'locked')
              showActions(true)
              if (remaining > 0 && hadFocus) focusAfterCommit.current = true
            },
          },
          reduce,
        ),
      )
    }

    // once the last line has landed: the verdict if it is in, otherwise the beam reads the print, pass after pass
    const beat = () => {
      if (run !== runRef.current) return
      if (answered) {
        present()
        return
      }
      if (++passes === 1) setNotice({ kind: 'checking' })
      track(C.read(e, reduce))
      if (!reduce) sfx('tap', 0.5)
      at(now() + C.PASS, beat)
    }
    at(Math.max(now(), busyUntil.current), beat)

    try {
      result = await verify(current)
    } catch {
      result = null
    }
    if (run !== runRef.current) return
    answered = true
    if (result) {
      try {
        onResult?.(result)
      } catch (err) {
        console.error(err)
      }
    }
  }

  function feedback(kind: 'success' | 'error') {
    try {
      onFeedback?.(kind)
    } catch (err) {
      console.error(err)
    }
  }

  /* ---------------------------------------------------------------- actions */
  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText()
      pasteText(text)
    } catch {
      focusInput()
    }
  }

  function pasteText(text: string) {
    const digits = extractCode(text)
    if (!focusedRef.current) focusInput()
    apply(digits.length >= LENGTH ? digits : codeRef.current + digits, { run: true })
  }

  async function doResend() {
    if (sendingRef.current || secondsLeft > 0 || stageRef.current === 'verified' || stageRef.current === 'checking') return
    sendingRef.current = true
    setSending(true)
    const run = runRef.current
    setNotice({ kind: 'sending' })
    let sent = true
    try {
      await resend()
    } catch {
      sent = false
    } finally {
      sendingRef.current = false
      setSending(false)
    }
    // a code submitted (or a reset) meanwhile owns the status line now
    if (run !== runRef.current) {
      if (sent) restartCountdown()
      return
    }
    if (!sent) {
      setNotice({ kind: 'resendFailed' })
      setAnnounce('Couldn’t send a new code. Try again.')
      return
    }
    restartCountdown()
    setNotice({ kind: 'sent' })
    setAnnounce('New code sent')
    // a new code comes with all its tries
    setLeftNow(attempts)
    if (stageRef.current === 'locked') {
      focusAfterCommit.current = true
      setStageNow('entry')
    }
  }

  function reset(opts: { refocus?: boolean } = {}) {
    runRef.current++
    live.current.forEach((a) => a.kill())
    live.current = []
    const e = engine.current
    if (e) {
      gsap.killTweensOf(e)
      gsap.killTweensOf(e.g)
      e.rest()
    }
    restHtml()
    busyUntil.current = 0
    codeRef.current = ''
    setCode('')
    setShown('')
    setStageNow('entry')
    setNotice({ kind: 'none' })
    setLeftNow(attempts)
    setVerified(false)
    setDenied(false)
    setDone(false)
    setAnnounce('')
    if (verify === verifyCode) resetCodeService()
    restartCountdown()
    if (e) track(C.intro(e, reduce))
    // the caret only shows for an input that really has focus (or gets it back once React re-enables it)
    setFocus(document.activeElement === inputRef.current)
    if (opts.refocus) focusAfterCommit.current = true
  }

  useImperativeHandle(ref, () => ({
    focus: focusInput,
    typeDigit: (d) => {
      if (!focusedRef.current) focusInput()
      apply(codeRef.current + d)
    },
    backspace: () => apply(codeRef.current.slice(0, -1)),
    paste: pasteText,
    submit: () => void submit(),
    reset: () => reset(),
  }))

  /* ------------------------------------------------------------------- copy */
  const tries = (n: number) => `${n} ${n === 1 ? 'try' : 'tries'} left`
  let noticeKey: string = notice.kind
  let noticeNode: ReactNode = (
    <>
      Sent to <span className="fp__dest">{destination}</span>
    </>
  )
  switch (notice.kind) {
    case 'checking':
      noticeNode = 'Checking…'
      break
    case 'wrong':
      noticeKey = `wrong-${notice.left}`
      noticeNode = (
        <>
          <span className="fp__struck">
            {notice.code.slice(0, 3)} {notice.code.slice(3)}
          </span>{' '}
          <span className="fp__err">didn’t match · {tries(notice.left)}</span>
        </>
      )
      break
    case 'locked':
      noticeNode = <span className="fp__err">Get a new code to try again</span>
      break
    case 'offline':
      noticeNode = (
        <>
          Couldn’t check the code ·{' '}
          <button type="button" className="fp__inline" onClick={() => void submit()}>
            Try again
          </button>
        </>
      )
      break
    case 'sending':
      noticeNode = 'Sending a new code…'
      break
    case 'sent':
      noticeNode = 'New code sent'
      break
    case 'resendFailed':
      noticeNode = (
        <>
          Couldn’t send a new code ·{' '}
          <button type="button" className="fp__inline" onClick={() => void doResend()}>
            Try again
          </button>
        </>
      )
      break
  }
  if (verified) {
    noticeKey = 'verified'
    noticeNode = 'Identity confirmed'
  }

  const titleKey = verified ? 'verified' : denied ? 'denied' : stage === 'locked' ? 'locked' : 'enter'
  const title = verified ? 'Verified' : denied ? 'Not a match' : stage === 'locked' ? 'Too many tries' : 'Enter the code'
  const countdown = clock(secondsLeft)
  const caret = focused && stage === 'entry' ? code.length : -1

  return (
    <FitWidth>
      <div
        ref={rootRef}
        className="fp"
        data-theme={theme}
        data-stage={stage}
        data-verdict={verified ? 'ok' : denied ? 'err' : undefined}
        style={{ '--fp-ok': OK, '--fp-err': ERR } as CSSProperties}
        role="group"
        aria-labelledby={`${uid}-title`}
      >
        <div className="fp__head">
          <h2 className="fp__title" id={`${uid}-title`}>
            <Swap id={titleKey} reduce={reduce}>
              {denied ? <span className="fp__err">{title}</span> : title}
            </Swap>
          </h2>
          <p className="fp__sub" id={`${uid}-status`}>
            <Swap id={noticeKey} delay={0.03} reduce={reduce}>
              {noticeNode}
            </Swap>
          </p>
        </div>

        {/* ---------- the glass: the print is etched in it, the code lights it ---------- */}
        <div className="fp__pad" data-part="pad" aria-hidden>
          <div className="fp__tint" />
          <canvas ref={glowRef} className="fp__glow" />
          <div className="fp__sheen" />
        </div>

        {/* ---------- the code: six boxes over one real input ---------- */}
        <div className="fp__code">
          <div className="fp__row" data-part="row">
            {Array.from({ length: LENGTH }, (_, i) => (
              <div key={i} className="fp__box" data-part="box" data-filled={i < shown.length ? '' : undefined} data-caret={i === caret ? '' : undefined}>
                <span className="fp__figure" data-part="figure">
                  {shown[i] ?? ''}
                </span>
                <span className="fp__caret" />
              </div>
            ))}
          </div>
          <input
            ref={inputRef}
            className="fp__input"
            value={code}
            inputMode="numeric"
            autoComplete="one-time-code"
            name="one-time-code"
            pattern="[0-9]*"
            enterKeyHint="done"
            spellCheck={false}
            aria-label="Verification code"
            aria-describedby={`${uid}-status`}
            aria-invalid={notice.kind === 'wrong'}
            aria-busy={stage === 'checking'}
            readOnly={stage !== 'entry'}
            disabled={stage === 'verified' || stage === 'locked'}
            onFocus={() => setFocus(true)}
            onBlur={() => setFocus(false)}
            onChange={(e) => apply(e.target.value)}
            onPaste={(e) => {
              e.preventDefault()
              pasteText(e.clipboardData.getData('text'))
            }}
            onKeyDown={(e) => {
              keyboardRef.current = true
              if (e.key === 'Enter') void submit()
            }}
            onSelect={(e) => {
              const el = e.currentTarget
              const end = el.value.length
              if (el.selectionStart !== end || el.selectionEnd !== end) el.setSelectionRange(end, end)
            }}
          />
        </div>

        <div className="fp__actions" data-part="actions">
          <button type="button" className="fp__link" disabled={stage !== 'entry'} onClick={() => void pasteFromClipboard()}>
            <PasteIcon />
            Paste code
          </button>
          <span className="fp__dot" aria-hidden />
          <button type="button" className="fp__link" disabled={sending || secondsLeft > 0 || stage === 'checking' || stage === 'verified'} onClick={() => void doResend()}>
            {secondsLeft > 0 ? (
              <>
                {'Resend in '}
                <span className="fp__count">
                  {countdown.split('').map((ch, i) => (
                    <Swap key={i} id={`${i}-${ch}`} reduce={reduce}>
                      {ch}
                    </Swap>
                  ))}
                </span>
              </>
            ) : (
              'Resend code'
            )}
          </button>
        </div>

        <div className="fp__done" data-part="continue">
          <button
            ref={continueRef}
            type="button"
            className="fp__continue"
            tabIndex={done ? 0 : -1}
            disabled={!done}
            onClick={() => (onContinue ? onContinue() : reset({ refocus: keyboardRef.current }))}
          >
            Continue
          </button>
        </div>

        {/* the lines: they start in the boxes and end in the glass, so this covers the whole card */}
        <canvas ref={inkRef} className="fp__ink" aria-hidden />

        <span className="fp__sr" role="status" aria-live="polite">
          {announce}
        </span>
        {left < attempts && stage !== 'verified' && <span className="fp__sr">{tries(left)}</span>}
      </div>
    </FitWidth>
  )
}

/** Keeps the card whole on narrow screens: scales it down to the width it is given, never up. */
function FitWidth({ children }: { children: ReactNode }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  useLayoutEffect(() => {
    const parent = boxRef.current?.parentElement
    if (!parent || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const cs = getComputedStyle(parent)
      const room = parent.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      setScale(room > 0 ? Math.min(1, room / CARD_W) : 1)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(parent)
    return () => ro.disconnect()
  }, [])
  return (
    <div ref={boxRef} className="fp-fit" style={{ width: CARD_W * scale, height: CARD_H * scale }}>
      <div className="fp-fit__inner" style={scale < 1 ? { transform: `scale(${scale})` } : undefined}>
        {children}
      </div>
    </div>
  )
}

function PasteIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="8" y="2" width="8" height="4" rx="1.2" />
      <path d="M16 4h1.5A2.5 2.5 0 0 1 20 6.5v13a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19.5v-13A2.5 2.5 0 0 1 6.5 4H8" />
    </svg>
  )
}
