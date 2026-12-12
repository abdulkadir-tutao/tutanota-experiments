import o from "@tutao/otest"
import { DefaultAiComposeProvider } from "../../../src/applications/common/ai/AiComposeProviderImpl.js"
import { AiComposeSettings, AiHttpRequest, AiHttpResponse, AiHttpTransport } from "../../../src/applications/common/ai/AiComposeTypes.js"
import { AiKeyStore } from "../../../src/applications/common/ai/AiKeyStore.js"
import { formatGenerateRequest, formatTestConnectionRequest } from "../../../src/applications/common/ai/AiProtocolAdapters.js"

function makeMemoryKeyStore(initialKey: string | null = null): AiKeyStore {
	let key = initialKey
	return {
		async getApiKey() {
			return key
		},
		async setApiKey(v: string) {
			key = v
		},
		async clearApiKey() {
			key = null
		},
	}
}

o.spec("AiProtocolAdapters", function () {
	o.test("formats Local / Ollama request without Authorization header when API key is absent", function () {
		const settings: AiComposeSettings = {
			enabled: true,
			preset: "local",
			baseUrl: "http://localhost:11434",
			modelId: "llama3.2",
		}
		const req = formatGenerateRequest(settings, null, "Shorten", {
			mode: "selection",
			subject: "Project Update",
			selectedText: "We have completed the task successfully.",
		})

		o.check(req.url).equals("http://localhost:11434/v1/chat/completions")
		o.check(req.headers["Authorization"]).equals(undefined)
		const parsed = JSON.parse(req.body)
		o.check(parsed.model).equals("llama3.2")
		o.check(parsed.stream).equals(true)
		o.check(parsed.messages.length).equals(2)
		o.check(parsed.messages[1].content.includes("Project Update")).equals(true)
		o.check(parsed.messages[1].content.includes("We have completed the task successfully.")).equals(true)
	})

	o.test("formats OpenAI request with Bearer token", function () {
		const settings: AiComposeSettings = {
			enabled: true,
			preset: "openai",
			baseUrl: "https://api.openai.com",
			modelId: "gpt-4o-mini",
		}
		const req = formatGenerateRequest(settings, "sk-test-123", "Draft", { mode: "compose" })
		o.check(req.url).equals("https://api.openai.com/v1/chat/completions")
		o.check(req.headers["Authorization"]).equals("Bearer sk-test-123")
	})

	o.test("formats Anthropic request with x-api-key and anthropic-version", function () {
		const settings: AiComposeSettings = {
			enabled: true,
			preset: "anthropic",
			baseUrl: "https://api.anthropic.com",
			modelId: "claude-3-5-haiku-latest",
		}
		const req = formatGenerateRequest(settings, "sk-ant-test", "Draft reply", {
			mode: "reply",
			quotedText: "Can we meet tomorrow?",
		})
		o.check(req.url).equals("https://api.anthropic.com/v1/messages")
		o.check(req.headers["x-api-key"]).equals("sk-ant-test")
		o.check(req.headers["anthropic-version"]).equals("2023-06-01")
		const parsed = JSON.parse(req.body)
		o.check(parsed.stream).equals(true)
		o.check(typeof parsed.system).equals("string")
		o.check(parsed.messages[0].role).equals("user")
	})

	o.test("formats Gemini request with x-goog-api-key header and not in URL", function () {
		const settings: AiComposeSettings = {
			enabled: true,
			preset: "gemini",
			baseUrl: "https://generativelanguage.googleapis.com",
			modelId: "gemini-2.5-flash",
		}
		const req = formatGenerateRequest(settings, "gm-secret-key", "Fix grammar", {
			mode: "selection",
			selectedText: "Helo world",
		})
		o.check(req.url).equals("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse")
		o.check(req.url.includes("gm-secret-key")).equals(false)
		o.check(req.headers["x-goog-api-key"]).equals("gm-secret-key")
		const parsed = JSON.parse(req.body)
		o.check(parsed.contents[0].parts[0].text.includes("Helo world")).equals(true)
	})

	o.test("rejects missing API key for hosted presets and rejects invalid non-loopback http URLs", function () {
		o.check(() => formatTestConnectionRequest({ enabled: true, preset: "openai", baseUrl: "https://api.openai.com", modelId: "gpt-4o-mini" }, null)).throws(
			Error,
		)

		o.check(() => formatTestConnectionRequest({ enabled: true, preset: "custom", baseUrl: "http://example.com", modelId: "foo" }, "key")).throws(Error)
	})

	o.test("DefaultAiComposeProvider streams generated chunks and tests connection", async function () {
		let capturedReq: AiHttpRequest | undefined
		const transport: AiHttpTransport = {
			async request(req: AiHttpRequest): Promise<AiHttpResponse> {
				capturedReq = req
				return { status: 200, body: '{"ok":true}' }
			},
			async *stream(req: AiHttpRequest) {
				capturedReq = req
				yield 'data: {"choices":[{"delta":{"content":"Dear "}}]}\n\n'
				yield 'data: {"choices":[{"delta":{"content":"Alice,"}}]}\n\n'
				yield "data: [DONE]\n\n"
			},
		}

		const provider = new DefaultAiComposeProvider(
			() => ({
				enabled: true,
				preset: "openai",
				baseUrl: "https://api.openai.com",
				modelId: "gpt-4o-mini",
			}),
			makeMemoryKeyStore("sk-123"),
			transport,
		)

		const testRes = await provider.testConnection()
		o.check(testRes.ok).equals(true)
		o.check(capturedReq?.url).equals("https://api.openai.com/v1/chat/completions")

		const chunks: string[] = []
		const controller = new AbortController()
		for await (const chunk of provider.generate("Say hi", { mode: "compose" }, controller.signal)) {
			chunks.push(chunk)
		}
		o.check(chunks.join("")).equals("Dear Alice,")
	})

	o.test("DefaultAiComposeProvider returns structured error on HTTP 401", async function () {
		const transport: AiHttpTransport = {
			async request(): Promise<AiHttpResponse> {
				return { status: 401, body: '{"error":{"message":"Invalid API key"}}' }
			},
			async *stream() {},
		}
		const provider = new DefaultAiComposeProvider(
			() => ({
				enabled: true,
				preset: "openai",
				baseUrl: "https://api.openai.com",
				modelId: "gpt-4o-mini",
			}),
			makeMemoryKeyStore("bad-key"),
			transport,
		)
		const res = await provider.testConnection()
		o.check(res.ok).equals(false)
		if (!res.ok) {
			o.check(res.error.includes("Invalid API key")).equals(true)
		}
	})
})
