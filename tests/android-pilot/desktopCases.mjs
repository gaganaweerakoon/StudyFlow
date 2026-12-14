// Compare Kotlin buckets against the same desktop code used by the chart.
import assert from 'node:assert/strict'
import { projectHistory, focusCredits } from '../../src/utils/focusCredits.ts'
import fixture from '../../src/study/parity.json' with {type: 'json'}

const cases = []
function add(name, zone, start, end, breaks, minutes) {
  const past = {subjectId: 's', source: 'phone', zone, start, end, breaks}
  const make = () => projectHistory({id: name, versions: [past]}, 'Fixture')
  if (minutes === null) {
    assert.throws(make, /Invalid history interval/)
    cases.push({name, past, expected: null})
    return
  }
  const expected = {}
  for (const {day, hour, seconds} of focusCredits(make())) {
    const key = day + '/' + hour
    expected[key] = (expected[key] ?? 0) + Math.round(seconds * 1000)
  }
  assert.equal(Object.values(expected).reduce((a,b) => a+b,0), minutes * 60000)
  cases.push({name, past, expected})
}
const {zone,start,end,breaks} = fixture.past
add('year boundary',zone,start,end,breaks,25)
add('pause across midnight',zone,start,end,[
  {start:'2026-12-31T23:55:00+05:30',end:'2027-01-01T00:05:00+05:30'}
],20)
add('break covers session',zone,start,end,[{start,end}],null)
add('overlapping pauses',zone,start,end,[...breaks,...breaks],null)
add('spring forward','America/New_York','2026-03-08T06:30:00Z','2026-03-08T07:30:00Z',[],60)
add('fall back','America/New_York','2026-11-01T04:30:00Z','2026-11-01T07:30:00Z',[],180)
add('half hour shift','Australia/Lord_Howe','2026-10-03T15:20:00Z','2026-10-03T16:30:00Z',[],70)
add('fractional offset','Asia/Kathmandu','2026-12-31T18:14:59.500Z','2026-12-31T18:15:59.500Z',[],1)
process.stdout.write(JSON.stringify(cases))
