import type { Boxes, Rect, Section } from './geometry.ts'

/** The boxes geometry.ts lays the river around, in document pixels. */
export function measure(): Boxes {
  const rect = (el: Element): Rect => {
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top + scrollY, width: r.width, height: r.height }
  }
  const one = (selector: string) => document.querySelector(selector)!
  const sections = [...document.querySelectorAll<HTMLElement>('section[data-river]:not(.hero)')].map(
    (s): Section => s.dataset.river === 'scene'
      ? { kind: 'scene', box: rect(one('#scene')) }
      : { kind: s.dataset.river as 'left' | 'right', wide: s.hasAttribute('data-wide'), box: rect(s.querySelector('.left,.right')!) },
  )
  return {
    width: document.documentElement.clientWidth,
    height: document.documentElement.scrollHeight,
    hero: rect(one('.hero')),
    run: rect(one('.hero .run')),
    sections,
    footer: rect(one('footer')),
  }
}
