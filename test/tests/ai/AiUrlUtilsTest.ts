import o from "@tutao/otest"
import { isLoopbackHost, resolveProviderEndpointUrl, validateAiBaseUrl } from "../../../src/applications/common/ai/AiUrlUtils.js"

o.spec("AiUrlUtils", function () {
	o.spec("isLoopbackHost", function () {
		o.test("detects standard loopback hosts", function () {
			o.check(isLoopbackHost("localhost")).equals(true)
			o.check(isLoopbackHost("LOCALHOST")).equals(true)
			o.check(isLoopbackHost("127.0.0.1")).equals(true)
			o.check(isLoopbackHost("::1")).equals(true)
			o.check(isLoopbackHost("[::1]")).equals(true)
		})

		o.test("rejects non-loopback or deceptive hosts", function () {
			o.check(isLoopbackHost("localhost.evil.com")).equals(false)
			o.check(isLoopbackHost("127.0.0.2")).equals(false)
			o.check(isLoopbackHost("192.168.1.10")).equals(false)
			o.check(isLoopbackHost("0.0.0.0")).equals(false)
			o.check(isLoopbackHost("api.openai.com")).equals(false)
		})
	})

	o.spec("validateAiBaseUrl", function () {
		o.test("accepts https URLs and marks external hosts as non-loopback", function () {
			const res = validateAiBaseUrl("https://api.openai.com/")
			o.check(res.valid).equals(true)
			if (res.valid) {
				o.check(res.normalizedUrl).equals("https://api.openai.com")
				o.check(res.hostname).equals("api.openai.com")
				o.check(res.isLoopback).equals(false)
			}
		})

		o.test("accepts https loopback URLs and marks them as loopback", function () {
			const res = validateAiBaseUrl("https://localhost:8443/v1/")
			o.check(res.valid).equals(true)
			if (res.valid) {
				o.check(res.normalizedUrl).equals("https://localhost:8443/v1")
				o.check(res.isLoopback).equals(true)
			}
		})

		o.test("accepts http for loopback hosts", function () {
			const localhostRes = validateAiBaseUrl("http://localhost:11434")
			o.check(localhostRes.valid).equals(true)
			if (localhostRes.valid) {
				o.check(localhostRes.isLoopback).equals(true)
				o.check(localhostRes.normalizedUrl).equals("http://localhost:11434")
			}

			const ipv4Res = validateAiBaseUrl("http://127.0.0.1:8080/v1/")
			o.check(ipv4Res.valid).equals(true)
			if (ipv4Res.valid) {
				o.check(ipv4Res.isLoopback).equals(true)
				o.check(ipv4Res.normalizedUrl).equals("http://127.0.0.1:8080/v1")
			}

			const ipv6Res = validateAiBaseUrl("http://[::1]:11434")
			o.check(ipv6Res.valid).equals(true)
			if (ipv6Res.valid) {
				o.check(ipv6Res.isLoopback).equals(true)
			}
		})

		o.test("rejects plain http for non-loopback hosts", function () {
			o.check(validateAiBaseUrl("http://api.openai.com").valid).equals(false)
			o.check(validateAiBaseUrl("http://192.168.1.50:11434").valid).equals(false)
			o.check(validateAiBaseUrl("http://localhost.attacker.com").valid).equals(false)
			o.check(validateAiBaseUrl("http://127.0.0.2:11434").valid).equals(false)
		})

		o.test("rejects unsupported schemes, empty strings, and embedded credentials", function () {
			o.check(validateAiBaseUrl("").valid).equals(false)
			o.check(validateAiBaseUrl("   ").valid).equals(false)
			o.check(validateAiBaseUrl("ftp://localhost:21").valid).equals(false)
			o.check(validateAiBaseUrl("file:///etc/passwd").valid).equals(false)
			o.check(validateAiBaseUrl("javascript:alert(1)").valid).equals(false)
			o.check(validateAiBaseUrl("https://user:pass@api.openai.com").valid).equals(false)
		})
	})

	o.spec("resolveProviderEndpointUrl", function () {
		o.test("resolves OpenAI-compatible endpoints without duplicating /v1/chat/completions", function () {
			o.check(resolveProviderEndpointUrl("local", "http://localhost:11434", "llama3.2", true)).equals("http://localhost:11434/v1/chat/completions")
			o.check(resolveProviderEndpointUrl("openai", "https://api.openai.com/v1", "gpt-4o-mini", true)).equals("https://api.openai.com/v1/chat/completions")
			o.check(resolveProviderEndpointUrl("custom", "https://llm.example.com/v1/chat/completions", "model", false)).equals(
				"https://llm.example.com/v1/chat/completions",
			)
		})

		o.test("resolves Anthropic endpoints", function () {
			o.check(resolveProviderEndpointUrl("anthropic", "https://api.anthropic.com", "claude-3-5-haiku-latest", true)).equals(
				"https://api.anthropic.com/v1/messages",
			)
			o.check(resolveProviderEndpointUrl("anthropic", "https://api.anthropic.com/v1", "claude-3-5-haiku-latest", false)).equals(
				"https://api.anthropic.com/v1/messages",
			)
		})

		o.test("resolves Gemini streaming and non-streaming endpoints with URL-encoded model ID", function () {
			o.check(resolveProviderEndpointUrl("gemini", "https://generativelanguage.googleapis.com", "gemini-2.5-flash", true)).equals(
				"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
			)
			o.check(resolveProviderEndpointUrl("gemini", "https://generativelanguage.googleapis.com/v1beta", "gemini/2.5", false)).equals(
				"https://generativelanguage.googleapis.com/v1beta/models/gemini%2F2.5:generateContent",
			)
		})
	})
})
