import {expect,test} from "bun:test"

import {parseDay} from './dates.ts'

test("a day is read as midnight in UTC",()=>{ expect(parseDay("2026-03-01")?.toISOString()).toBe("2026-03-01T00:00:00.000Z") })
test("a day that does not exist is refused",()=>{ expect(parseDay("2026-02-30")).toBeUndefined() })
