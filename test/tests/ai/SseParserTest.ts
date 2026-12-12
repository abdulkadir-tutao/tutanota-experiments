import o from "@tutao/otest"
import { extractProviderDelta, parseSseChunks, SseEvent, SseLineParser } from "../../../src/applications/common/ai/SseParser.js"

async function* chunksFrom(parts: string[]): AsyncIterable<string> {
	for (const p of parts) {
		yield p
	}
}

o.spec("SseParser", function () {
	o.test("parses split SSE chunks across CRLF and LF boundaries", async function () {
		const input = [
			": keepalive comment\r\n\r\n",
			'data: {"choices":[{"delta":{"content":"Hel',
			'lo"}}]}\r\n\r\n',
			'event: message\ndata: {"choices":[{"delta":{"content":" world"}}]}\n\n',
			"data: [DONE]\n\n",
		]

		const events: SseEvent[] = []
		for await (const evt of parseSseChunks(chunksFrom(input))) {
			events.push(evt)
		}

		o.check(events.length).equals(3)
		o.check(events[0]).deepEquals({ data: '{"choices":[{"delta":{"content":"Hello"}}]}' })
		o.check(events[1]).deepEquals({ event: "message", data: '{"choices":[{"delta":{"content":" world"}}]}' })
		o.check(events[2]).deepEquals({ data: "[DONE]" })
	})

	o.test("supports multi-line data fields and trailing flush", function () {
		const parser = new SseLineParser()
		const first = parser.feed("data: line1\ndata: line2\n")
		o.check(first.length).equals(0)
		const flushed = parser.flush()
		o.check(flushed).deepEquals([{ data: "line1\nline2" }])
	})

	o.test("extracts OpenAI / Local / Custom deltas and DONE marker", function () {
		o.check(extractProviderDelta("openai", { data: '{"choices":[{"delta":{"content":"Hi"}}]}' })).deepEquals({ text: "Hi" })
		o.check(extractProviderDelta("local", { data: "[DONE]" })).deepEquals({ done: true })
		o.check(extractProviderDelta("custom", { data: '{"error":{"message":"Bad model"}}' })).deepEquals({ error: "Bad model" })
	})

	o.test("extracts Anthropic deltas, message_stop, and errors", function () {
		o.check(
			extractProviderDelta("anthropic", {
				event: "content_block_delta",
				data: '{"type":"content_block_delta","delta":{"type":"text_delta","text":"Bonjour"}}',
			}),
		).deepEquals({ text: "Bonjour" })
		o.check(
			extractProviderDelta("anthropic", {
				event: "message_stop",
				data: '{"type":"message_stop"}',
			}),
		).deepEquals({ done: true })
		o.check(
			extractProviderDelta("anthropic", {
				event: "error",
				data: '{"type":"error","error":{"message":"Overloaded"}}',
			}),
		).deepEquals({ error: "Overloaded" })
	})

	o.test("extracts Gemini candidate parts", function () {
		o.check(
			extractProviderDelta("gemini", {
				data: '{"candidates":[{"content":{"parts":[{"text":"Hello "},{"text":"there"}]}}]}',
			}),
		).deepEquals({ text: "Hello there" })
	})
})
