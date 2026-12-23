# React OTP Fingerprint

An OTP screen where every digit draws one sixth of a fingerprint. The right code folds it into a checkmark. A wrong one
smears like wet ink.

Built with React, TypeScript and GSAP.

## Run it

```bash
npm install
npm run dev
```

Try `482916` (right code) or any other six digits (wrong code, 3 tries).

## Use it in your project
Copy the `src/otp-fingerprint/` folder, install `gsap`, then:

```tsx
import { OtpFingerprint } from './otp-fingerprint'

<OtpFingerprint />
```

## How it works
A one-time code that draws a fingerprint. The card is a sheet of black glass with the outline of a print etched in
it, over six plain boxes. One real `<input autocomplete="one-time-code">` sits over the boxes, so typing, pasting,
phone autofill and screen readers all work as usual.

- **Typing:** each figure breaks into a couple of hundred fine lines that leave the numeral, fly up into the glass
  and draw one sixth of the print, from the core outward. Delete a figure and its lines fly home. A pasted code
  sends six figures one after another.
- **Checking:** when the last line has landed, the answer is shown. If your server has not answered yet, a white
  beam reads the print, pass after pass, until it has; the verdict is the next pass.
- **Right code:** a green beam runs down the glass and the ridges turn green exactly where it passes. The print
  lifts off the glass and tilts (its etched outline stays behind), and every ridge settles onto one strand of a
  big tick. About one second from the answer to the finished tick.
- **Wrong code:** the beam is red. A wipe crosses the glass and drags the lines into streaks, like a thumb over wet
  ink, and what is left runs back into the six boxes, which come back empty. The rejected code is shown struck
  through in the status line. About one second, then the field is ready again.

Out of the box it uses the mock in `service.ts`: `482916` is accepted, any other code is refused (3 tries).

## Connect your API
```tsx
<OtpFingerprint
  destination="+91 98••• ••821"
  verify={async (code) => {
    const res = await fetch('/api/otp/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    })
    const data = await res.json()
    // a thrown error shows "Couldn't check the code · Try again" and keeps the code
    return { ok: data.ok, attemptsLeft: data.attemptsLeft }
  }}
  resend={async () => {
    await fetch('/api/otp/resend', { method: 'POST' })
  }}
  onFeedback={(kind) => navigator.vibrate?.(kind === 'success' ? [12, 60, 18] : [30, 50, 30])}
  onContinue={() => router.push('/home')}
/>
```

## Props
| Prop | Default | |
| --- | --- | --- |
| `verify(code)` | mock | Returns `Promise<{ ok: boolean; attemptsLeft: number }>`. A rejected promise offers a retry. |
| `resend()` | mock | Sends a new code. Restarts the countdown and gives the tries back. |
| `destination` | `+91 98••• ••821` | Where the code was sent, shown under the title. |
| `attempts` | `3` | Tries a code gets. Keep it equal to your server's limit. |
| `resendAfter` | `30` | Seconds before a new code can be requested. |
| `theme` | `'dark'` | `'dark'` or `'light'`. The glass is black in both. |
| `accent` | `#EEF4FF` | The colour of the lit ridges while a code is entered. Any CSS colour. |
| `sound` | `true` | Small sounds for the figures, the beam, the tick and the wipe. |
| `onResult(result)` | | Fires the moment the server answers. |
| `onFeedback(kind)` | | Fires on the frame the tick lands (`'success'`) or the wipe starts (`'error'`). |
| `onVerified(code)` | | Fires once the tick is whole and the button is in. Navigate from here, so the animation is never cut off. |
| `onContinue()` | starts over | The Continue button. |
| `autoFocus` | `false` | Focus the field on mount. |

Through a `ref`: `focus()`, `paste(text)`, `typeDigit(digit)`, `backspace()`, `submit()`, `reset()`.

## Good to know
- Accessible: one labelled input (`inputMode="numeric"`, `autocomplete="one-time-code"`), status messages read out
  by screen readers, `aria-busy` while checking, `aria-invalid` after a wrong code. The glass is decoration and is
  hidden from assistive technology.
- `prefers-reduced-motion` keeps every state and skips the movement.
- Pasting a whole SMS works: the code is picked out of the text.
- The card is 380 px wide and scales down as a whole on narrower screens.
- Colours are CSS variables on `.fp` in `otp-fingerprint.css` (`--fp-ok`, `--fp-err`, `--fp-card`, `--fp-text`, …).
- How it is drawn: `print.ts` builds the ridges from a seed (the same print on every screen), cuts them into about
  1,400 short lines and shares them out in six bands. `engine.ts` holds a few plain numbers (six clocks, the beam,
  the lift, the settle, the smear) and one `draw()` that paints two canvases from them; `choreography.ts` tweens
  those numbers. Every position is a closed form, which is why a deleted figure can simply run backward.
- The lifted print is placed in 3D by hand (a tilt and a perspective divide per point) and drawn as vector lines,
  so it stays sharp at any size.
- Two packages only: React and GSAP.

---

Made by [@starloom.in](https://instagram.com/starloom.in). Leave a ⭐ if you like it!
