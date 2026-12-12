import type { McpTimeSlot } from "@tutao/native-bridge/generatedIpc/types"

export interface BusyInterval {
	readonly startMs: number
	readonly endMs: number
}

/**
 * Computes free time slots within [windowStartMs, windowEndMs] after merging all
 * overlapping busy intervals and filtering gaps shorter than `minDurationMinutes`.
 */
export function computeFreeTimeSlots(
	busyIntervals: ReadonlyArray<BusyInterval>,
	windowStartMs: number,
	windowEndMs: number,
	minDurationMinutes: number,
): McpTimeSlot[] {
	if (!Number.isFinite(windowStartMs) || !Number.isFinite(windowEndMs) || windowEndMs <= windowStartMs) {
		return []
	}
	const minDurationMs = Math.max(1, Math.floor(minDurationMinutes)) * 60_000

	const clamped = busyIntervals
		.map((interval) => ({
			startMs: Math.max(windowStartMs, interval.startMs),
			endMs: Math.min(windowEndMs, interval.endMs),
		}))
		.filter((interval) => Number.isFinite(interval.startMs) && Number.isFinite(interval.endMs) && interval.endMs > interval.startMs)
		.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)

	const merged: Array<{ startMs: number; endMs: number }> = []
	for (const interval of clamped) {
		const last = merged[merged.length - 1]
		if (last != null && interval.startMs <= last.endMs) {
			last.endMs = Math.max(last.endMs, interval.endMs)
		} else {
			merged.push({ startMs: interval.startMs, endMs: interval.endMs })
		}
	}

	const freeSlots: McpTimeSlot[] = []
	let cursor = windowStartMs
	for (const busy of merged) {
		if (busy.startMs > cursor) {
			const gapMs = busy.startMs - cursor
			if (gapMs >= minDurationMs) {
				freeSlots.push({
					startIso: new Date(cursor).toISOString(),
					endIso: new Date(busy.startMs).toISOString(),
					durationMinutes: Math.floor(gapMs / 60_000),
				})
			}
		}
		if (busy.endMs > cursor) {
			cursor = busy.endMs
		}
	}

	if (windowEndMs > cursor) {
		const tailMs = windowEndMs - cursor
		if (tailMs >= minDurationMs) {
			freeSlots.push({
				startIso: new Date(cursor).toISOString(),
				endIso: new Date(windowEndMs).toISOString(),
				durationMinutes: Math.floor(tailMs / 60_000),
			})
		}
	}

	return freeSlots
}
