import { AiProviderPreset } from "./AiComposeTypes.js"

export interface SseEvent {
	event?: string
	data: string
}

/**
 * Incremental Server-Sent Events (SSE) parser supporting partial chunks, CRLF/LF, comments, and multi-line data.
 */
export class SseLineParser {
	private buffer = ""
	private currentEvent: string | undefined = undefined
	private dataLines: string[] = []

	feed(chunk: string): SseEvent[] {
		this.buffer += chunk
		const events: SseEvent[] = []

		let lineEnd = this.findLineBreak(this.buffer)
		while (lineEnd !== -1) {
			const rawLine = this.buffer.slice(0, lineEnd)
			const skipLength = this.buffer[lineEnd] === "\r" && this.buffer[lineEnd + 1] === "\n" ? 2 : 1
			this.buffer = this.buffer.slice(lineEnd + skipLength)

			this.processLine(rawLine, events)
			lineEnd = this.findLineBreak(this.buffer)
		}

		return events
	}

	flush(): SseEvent[] {
		const events: SseEvent[] = []
		if (this.buffer.length > 0) {
			const remaining = this.buffer.replace(/\r$/, "")
			this.buffer = ""
			this.processLine(remaining, events)
		}
		this.emitCurrentEvent(events)
		return events
	}

	private findLineBreak(str: string): number {
		for (let i = 0; i < str.length; i++) {
			const ch = str[i]
			if (ch === "\n" || ch === "\r") {
				// If a chunk ends with a lone '\r', wait for the next chunk to see if '\n' follows.
				if (ch === "\r" && i === str.length - 1) {
					return -1
				}
				return i
			}
		}
		return -1
	}

	private processLine(line: string, events: SseEvent[]): void {
		if (line === "") {
			this.emitCurrentEvent(events)
			return
		}

		if (line.startsWith(":")) {
			// Comment / keep-alive line
			return
		}

		const colonIndex = line.indexOf(":")
		let field: string
		let value: string
		if (colonIndex === -1) {
			field = line
			value = ""
		} else {
			field = line.slice(0, colonIndex)
			value = line.slice(colonIndex + 1)
			if (value.startsWith(" ")) {
				value = value.slice(1)
			}
		}

		if (field === "event") {
			this.currentEvent = value
		} else if (field === "data") {
			this.dataLines.push(value)
		}
	}

	private emitCurrentEvent(events: SseEvent[]): void {
		if (this.dataLines.length === 0 && this.currentEvent === undefined) {
			return
		}
		if (this.dataLines.length > 0) {
			events.push({
				...(this.currentEvent !== undefined ? { event: this.currentEvent } : {}),
				data: this.dataLines.join("\n"),
			})
		}
		this.currentEvent = undefined
		this.dataLines = []
	}
}

export async function* parseSseChunks(chunks: AsyncIterable<string>): AsyncIterable<SseEvent> {
	const parser = new SseLineParser()
	for await (const chunk of chunks) {
		for (const evt of parser.feed(chunk)) {
			yield evt
		}
	}
	for (const evt of parser.flush()) {
		yield evt
	}
}

export interface ProviderStreamDelta {
	text?: string
	done?: boolean
	error?: string
}

/**
 * Extracts text delta, completion, or error payload from a parsed SSE event according to provider format.
 */
export function extractProviderDelta(preset: AiProviderPreset, sseEvent: SseEvent): ProviderStreamDelta {
	const trimmed = sseEvent.data.trim()
	if (!trimmed) {
		return {}
	}
	if (trimmed === "[DONE]") {
		return { done: true }
	}

	let parsed: any
	try {
		parsed = JSON.parse(trimmed)
	} catch {
		return {}
	}

	if (parsed == null || typeof parsed !== "object") {
		return {}
	}

	switch (preset) {
		case "local":
		case "openai":
		case "custom": {
			if (parsed.error?.message) {
				return { error: String(parsed.error.message) }
			}
			const deltaContent = parsed.choices?.[0]?.delta?.content
			if (typeof deltaContent === "string" && deltaContent.length > 0) {
				return { text: deltaContent }
			}
			const messageContent = parsed.choices?.[0]?.message?.content
			if (typeof messageContent === "string" && messageContent.length > 0) {
				return { text: messageContent }
			}
			return {}
		}
		case "anthropic": {
			if (parsed.type === "error") {
				return { error: String(parsed.error?.message ?? "Anthropic stream error") }
			}
			if (parsed.type === "message_stop") {
				return { done: true }
			}
			if (parsed.type === "content_block_delta" && parsed.delta?.type === "text_delta" && typeof parsed.delta.text === "string") {
				return { text: parsed.delta.text }
			}
			return {}
		}
		case "gemini": {
			if (parsed.error?.message) {
				return { error: String(parsed.error.message) }
			}
			const parts = parsed.candidates?.[0]?.content?.parts
			if (Array.isArray(parts)) {
				const text = parts
					.map((p: any) => (typeof p?.text === "string" ? p.text : ""))
					.filter((t: string) => t.length > 0)
					.join("")
				if (text.length > 0) {
					return { text }
				}
			}
			return {}
		}
	}
}
