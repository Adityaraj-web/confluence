// The committed record, fetched as its own file so that it grows apart from the JavaScript.
import url from '../data/history.json?url&no-inline'
import { readRecord, type RecordFile } from '../log/row.ts'

export async function loadRecord() {
  const answer = await fetch(url)
  if (!answer.ok) throw new Error(`the record: ${answer.status}`)
  return readRecord((await answer.json()) as RecordFile)
}
