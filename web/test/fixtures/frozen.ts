// The record as it stood at C4: seven swaps, read at block 67,400,788. Every test that asserts a count or a figure
// reads this copy, because `history` makes the committed record longer with each swap. What must hold of the
// committed record at any length is in record.test.ts.
import { readFileSync } from 'node:fs'
import { readRecord, type RecordFile } from '../../src/log/row.ts'

export const FROZEN_TEXT = readFileSync(new URL('./history-c4.json', import.meta.url), 'utf8')
export const FROZEN_FILE = JSON.parse(FROZEN_TEXT) as RecordFile
export const frozenRecord = readRecord(FROZEN_FILE)
