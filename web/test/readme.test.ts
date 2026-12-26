// The repository's README: short, every file and heading it links to is there, every address in it is a recorded one,
// and it links the live site's pages.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')
const readme = read('README.md')
const SITE = 'https://confluence-app.vercel.app'

/** A file's lines without what stands between code fences. */
const prose = (text: string) => {
  let code = false
  return text.split('\n').filter((line) => (line.trimStart().startsWith('```') ? (code = !code, false) : !code))
}
/** Every link's and picture's target. */
const targets = (lines: string[]) => lines.flatMap((line) => [...line.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!))
/** A file's anchors, as GitHub makes them from its headings. */
const anchors = (text: string) => {
  const seen = new Map<string, number>()
  return prose(text).flatMap((line) => {
    const heading = /^#{1,6}\s+(.*?)\s*$/.exec(line)?.[1]
    if (heading === undefined) return []
    const slug = heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')
    const n = seen.get(slug) ?? 0
    seen.set(slug, n + 1)
    return [n ? `${slug}-${n}` : slug]
  })
}
/** The lines under one second-level heading. */
const section = (name: string) => {
  const lines = readme.split('\n')
  const from = lines.indexOf(`## ${name}`)
  assert.ok(from >= 0, `no section “${name}”`)
  const to = lines.findIndex((line, i) => i > from && line.startsWith('## '))
  return lines.slice(from + 1, to < 0 ? undefined : to)
}

describe('test_P305_readme', () => {
  it('is at most 180 lines', () => {
    const lines = readme.replace(/\n$/, '').split('\n').length
    assert.ok(lines <= 180, `${lines} lines`)
  })

  it('every link into the repository, and every anchor, exists', () => {
    const inside = targets(prose(readme)).filter((t) => !/^[a-z]+:/i.test(t))
    assert.ok(inside.length > 0, 'no link into the repository found')
    for (const target of inside) {
      const [path = '', anchor] = decodeURI(target).split('#')
      const file = path || 'README.md'
      assert.ok(existsSync(fileURLToPath(new URL(file, root))), `no file ${target}`)
      if (anchor !== undefined) assert.ok(anchors(read(file)).includes(anchor), `no anchor ${target}`)
    }
  })

  it('every address in it is in deployments/unichain.json or constants.ts', () => {
    const known = (read('deployments/unichain.json') + read('web/src/chain/constants.ts')).toLowerCase()
    const addresses = [...readme.matchAll(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g)].map((m) => m[0])
    assert.ok(addresses.length > 0, 'no address found')
    for (const address of addresses) assert.ok(known.includes(address.toLowerCase()), `${address} is not recorded`)
  })

  it('links the seven pages of the live site, and /docs where it says how a swap works', () => {
    const pages = targets(section('What you can do'))
    for (const page of ['/', '/swap', '/activity', '/maker', '/xray', '/lab', '/docs']) {
      assert.ok(pages.includes(SITE + page), `no link to ${page}`)
    }
    assert.ok(targets(section('How one swap works')).includes(`${SITE}/docs`), 'no link to /docs')
  })
})
