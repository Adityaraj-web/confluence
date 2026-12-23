import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { bedPoints, reachLayout } from '../src/swap/reachLayout.ts'

const HTML = readFileSync(new URL('../../docs/design/p3-02-swap.html', import.meta.url), 'utf8')
const code = HTML.slice(HTML.indexOf('function layout(){'), HTML.indexOf('function flat(hw,sh,mid){'))

interface Case { w: number; h: number; share: number; flow: number; flip: number; tags: [number, number] }

/** The reference's own `layout()` and `bed()`, run on stand-ins for the elements it touches. */
function reference({ w, h, share, flow, flip, tags }: Case) {
  const el = (width: number) => ({ offsetWidth: width, style: {} as Record<string, string>, className: '', d: '' })
  const elements: Record<string, ReturnType<typeof el>> = { flip: el(flip), tj: el(tags[0]), ts: el(tags[1]) }
  let d = ''
  const bed = { setAttribute() {}, querySelector: () => ({ setAttribute: (_: string, value: string) => (d = value) }) }
  const full = new Function('box', '$', 'view', 'flat', `
    let K=.5, geo={};
    ${code}
    layout(); return {K, geo}`)
  const out = full({ clientWidth: w, clientHeight: h }, (id: string) => (id === 'bed' ? bed : elements[id]),
    { ts: share, tf: flow }, () => {}) as { K: number; geo: Record<string, number> }
  return { ...out, elements, d }
}

const px = (s: string) => Number(s.replace('px', ''))
const close = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) < 1e-6, `${what}: ${got} != ${want}`)

describe('the reach is the reference’s layout', () => {
  const cases: Case[] = []
  for (const [w, h] of [[580, 265], [580, 224], [350, 224], [280, 224]] as const)
    for (const share of [0, 0.02, 0.3, 0.551, 0.9, 1])
      for (const flow of [0.7, 1, 1.3])
        cases.push({ w, h, share, flow, flip: 78, tags: [86, 82] })

  it(`${4 * 6 * 3} shapes: scale, channels, the button and both labels`, () => {
    for (const c of cases) {
      const want = reference(c)
      const got = reachLayout(c)
      const at = JSON.stringify(c)
      close(got.K, want.K, `K ${at}`)
      for (const key of ['W', 'x', 'hw', 'g', 'jx', 'sx'] as const) close(got[key], want.geo[key]!, `${key} ${at}`)
      assert.equal(got.dry, Boolean(want.geo.dry), at)
      close(got.flip.x, px(want.elements.flip!.style.left!), `flip ${at}`)
      close(got.flip.y, px(want.elements.flip!.style.top!), `flip y ${at}`)
      for (const [i, id] of [[0, 'tj'], [1, 'ts']] as const) {
        close(got.tags[i]!.x, px(want.elements[id]!.style.left!), `${id} ${at}`)
        if (!got.dry) assert.equal(got.tags[i]!.onWater, !want.elements[id]!.className.includes('dry'), `${id} class ${at}`)
      }
      const path = bedPoints(got)
      assert.equal(path === '', want.d === '', `bed ${at}`)
      if (path) assert.equal(path, want.d, `bed ${at}`)
    }
  })
})
