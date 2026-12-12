import o from "@tutao/otest"
import { computeFreeTimeSlots } from "../../../src/applications/common/mcp/McpCalendarUtils.js"

o.spec("McpCalendarUtils", function () {
	o("returns entire window when there are no busy intervals and duration satisfies minimum", function () {
		const start = Date.parse("2026-12-15T09:00:00.000Z")
		const end = Date.parse("2026-12-15T12:00:00.000Z")
		const slots = computeFreeTimeSlots([], start, end, 30)
		o(slots).deepEquals([
			{
				startIso: "2026-12-15T09:00:00.000Z",
				endIso: "2026-12-15T12:00:00.000Z",
				durationMinutes: 180,
			},
		])
	})

	o("merges overlapping and adjacent busy intervals, clamps bounds, and filters short gaps", function () {
		const windowStart = Date.parse("2026-12-15T09:00:00.000Z")
		const windowEnd = Date.parse("2026-12-15T17:00:00.000Z")
		const busy = [
			// Starts before window, ends at 09:30 -> busy 09:00–09:30
			{ startMs: Date.parse("2026-12-15T08:00:00.000Z"), endMs: Date.parse("2026-12-15T09:30:00.000Z") },
			// Overlapping 10:00–11:00 and 10:30–12:00 -> leaves 30m gap 09:30–10:00 (filtered if min=45)
			{ startMs: Date.parse("2026-12-15T10:30:00.000Z"), endMs: Date.parse("2026-12-15T12:00:00.000Z") },
			{ startMs: Date.parse("2026-12-15T10:00:00.000Z"), endMs: Date.parse("2026-12-15T11:00:00.000Z") },
			// Adjacent at 12:00–12:30 -> merges into 10:00–12:30
			{ startMs: Date.parse("2026-12-15T12:00:00.000Z"), endMs: Date.parse("2026-12-15T12:30:00.000Z") },
			// 14:00–18:00 (extends past window) -> free slot 12:30–14:00 (90m)
			{ startMs: Date.parse("2026-12-15T14:00:00.000Z"), endMs: Date.parse("2026-12-15T18:00:00.000Z") },
		]

		const slots = computeFreeTimeSlots(busy, windowStart, windowEnd, 45)
		o(slots).deepEquals([
			{
				startIso: "2026-12-15T12:30:00.000Z",
				endIso: "2026-12-15T14:00:00.000Z",
				durationMinutes: 90,
			},
		])
	})

	o("returns empty array when window is fully booked or invalid", function () {
		const start = Date.parse("2026-12-15T09:00:00.000Z")
		const end = Date.parse("2026-12-15T10:00:00.000Z")
		o(computeFreeTimeSlots([{ startMs: start, endMs: end }], start, end, 15)).deepEquals([])
		o(computeFreeTimeSlots([], end, start, 15)).deepEquals([])
	})
})
