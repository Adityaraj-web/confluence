import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { WATER_FRAG } from '../src/river/water.frag.ts'

describe('the shader is the reference’s', () => {
  it('byte for byte', () => {
    const html = readFileSync(new URL('../../docs/design/p3-01-home.html', import.meta.url), 'utf8')
    const source = html.split('<script id="fs" type="x-shader">')[1]!.split('</script>')[0]!
    assert.equal(WATER_FRAG, source)
  })
})
