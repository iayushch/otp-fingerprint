/**
 * Geometry of the card, in its own pixels (the card is 380 wide and is scaled as a whole on narrow screens).
 *
 *   head     title and status line
 *   pad      the sheet of black glass that holds the fingerprint
 *   print    the fingerprint, centred on the pad; its ridges are in print space (origin at this centre)
 *   boxes    six figures under the pad; their lines fly up into it
 */
export const LENGTH = 6

export const CARD_W = 380
export const CARD_H = 588

export const PAD = { x: 54, y: 112, w: 272, h: 316, r: 82 }
export const PRINT = { cx: PAD.x + PAD.w / 2, cy: PAD.y + PAD.h / 2 }

export const BOX = { x: 32, y: 452, w: 46, h: 56, gap: 8 }
/** Centre of box `i`. */
export const boxX = (i: number) => BOX.x + BOX.w / 2 + i * (BOX.w + BOX.gap)
export const BOX_CY = BOX.y + BOX.h / 2
