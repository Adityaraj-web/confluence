import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { keyOf, listItems, readTx } from '../src/activity/list.ts'
import { readRecord, type RecordFile } from '../src/log/row.ts'
import { liveLine } from '../src/log/words.ts'
import { activity, type ActivityName } from './fixtures/logStates.ts'

const record = readRecord(JSON.parse(readFileSync(new URL('../src/data/history.json', import.meta.url), 'utf8')) as RecordFile)
const list = (name: ActivityName, shown = 25) => {
  const { state, times } = activity(record, name)
  return listItems(state, { opened: record.opened!, times }, shown)
}
const short = (name: ActivityName, shown?: number) => list(name, shown).map((i) =>
  i.kind === 'swap' ? i.head.split(' for ')[0] : i.kind === 'maker' ? i.head : i.kind)

describe('test_P303_list: what the river lists, newest first', () => {
  it('the record: seven swaps, the maker joining between the first and the second, the source at the bottom', () => {
    assert.deepEqual(short('Up to date'), [
      '250 mUSDC', '99.16 mMUMB', '100 mUSDC', '1,000 mMUMB', '1,011.07 mUSDC', '1,000 mUSDC', 'A maker joins', '0.000001 mUSDC', 'source',
    ])
  })

  it('a part not read is a gap between what is above and below it', () => {
    const items = short('Not all read')
    assert.equal(items[2], 'gap')
    assert.equal(items.filter((i) => i === 'gap').length, 1)
  })

  it('no break while the swaps between are still being read: only once the walk has stopped', () => {
    assert.ok(!short('Reading newer swaps').includes('gap'))
  })

  it('a second eviction within a day is said', () => {
    const alarms = list('Evicted twice').flatMap((i) => (i.kind === 'maker' ? [[i.head, i.alarm]] : []))
    assert.deepEqual(alarms.slice(0, 2), [['The maker is back', ''], ['The maker is evicted', 'The second time in a day.']])
  })

  it('25 swaps, then “Further upstream” instead of the source', () => {
    const items = list('Forty swaps')
    assert.equal(items.filter((i) => i.kind === 'swap').length, 25)
    assert.equal(items.at(-1)!.kind, 'more')
    assert.equal(list('Forty swaps', 50).at(-1)!.kind, 'source')
  })

  it('the line under the heading, by what is known', () => {
    const line = (name: ActivityName) => liveLine(activity(record, name).state).text
    assert.equal(line('Up to date'), 'Up to date at block 67,400,788.')
    assert.equal(line('A swap arrives'), 'Just now: 250 mUSDC for ' + line('A swap arrives').split(' for ')[1])
    assert.match(line('Reading newer swaps'), /^2 newer swaps found\. Reading further back…$/)
    // Since the newest swap on the far side of the break, not the oldest one already read on this side.
    assert.equal(line('Not all read'), 'Many swaps since 24 December. Not all are read yet.')
    assert.equal(line('No answer'), 'Unichain didn’t answer. This is complete to block 67,400,600, 24 December.')
    assert.equal(liveLine({ ...activity(record, 'Up to date').state, phase: 'record', completeTo: record.readAt }).text,
      'Complete to block 67,400,788, 24 December.')
  })
})

describe('test_P303_tx: ?tx= is read once and strictly', () => {
  const tx = record.rows[0]!.tx
  it('takes 0x and 64 hex digits, in either case', () => {
    assert.equal(readTx(`?tx=${tx}`), tx.toLowerCase())
    assert.equal(readTx(`?tx=0x${tx.slice(2).toUpperCase()}`), tx.toLowerCase())
  })
  it('takes nothing else', () => {
    for (const search of ['', '?tx=', '?tx=0x12', `?tx=${tx}00`, `?tx=${tx.slice(2)}`, `?tx=${tx}%20`, `?TX=${tx}`, '?tx=<script>'])
      assert.equal(readTx(search), null, search)
  })
  it('a transaction with several swaps chooses the first', () => {
    const rows = [{ ...record.rows[0]!, logIndex: 9 }, record.rows[0]!]
    assert.equal(keyOf(rows, tx), `${tx}:${record.rows[0]!.logIndex}`)
    assert.equal(keyOf(rows, '0x00'), null)
  })
})
