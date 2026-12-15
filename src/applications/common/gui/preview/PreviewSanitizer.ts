import DOMPurify from "dompurify"
import { stringToUtf8Uint8Array, utf8Uint8ArrayToString } from "@tutao/utils"
import { getHtmlSanitizer } from "../../misc/HtmlSanitizer.js"
import { markdownToHtml } from "./MarkdownParser.js"

const SAFE_LINK_PROTOCOL_REGEX = /^(?:https?:|mailto:|tel:)/i

function isDomAvailable(): boolean {
	return typeof document !== "undefined" && typeof DOMParser !== "undefined"
}

/**
 * Sanitizes arbitrary HTML through Tuta's HtmlSanitizer (when DOM is ready) and
 * enforces strict script/event-handler/dangerous-URI stripping.
 */
export function sanitizeHtmlStrict(rawHtml: string): string {
	let cleaned = rawHtml
	try {
		if (isDomAvailable() && DOMPurify.isSupported) {
			cleaned = getHtmlSanitizer().sanitizeHTML(rawHtml, {
				blockExternalContent: true,
				allowRelativeLinks: false,
				usePlaceholderForInlineImages: true,
			}).html
		}
	} catch {
		// Fallback to DOMPurify / structural stripping in constrained test environments
		if (typeof window !== "undefined" && DOMPurify.isSupported) {
			cleaned = DOMPurify(window).sanitize(rawHtml, {
				FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form"],
				FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover", "onfocus", "onblur"],
			})
		}
	}

	// Defense-in-depth post-pass: strip any residual script/iframe/event/javascript: attributes
	cleaned = cleaned
		.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
		.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "")
		.replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "")
		.replace(/<embed\b[^>]*\/?>/gi, "")
		.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
		.replace(/(href|src|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, "")

	if (isDomAvailable()) {
		const template = document.createElement("template")
		template.innerHTML = cleaned
		const anchors = template.content.querySelectorAll("a")
		for (const anchor of Array.from(anchors)) {
			const href = anchor.getAttribute("href") ?? ""
			if (!SAFE_LINK_PROTOCOL_REGEX.test(href.trim())) {
				anchor.removeAttribute("href")
			} else {
				anchor.setAttribute("target", "_blank")
				anchor.setAttribute("rel", "noopener noreferrer")
			}
		}
		return template.innerHTML
	}

	return cleaned
}

export function renderSanitizedMarkdownHtml(markdown: string): string {
	const html = markdownToHtml(markdown)
	return sanitizeHtmlStrict(html)
}

/**
 * Strips scripts, foreignObject, event handlers, and dangerous URIs from SVG markup
 * so that SVGs rendered inside <img> are safe even if ever inspected directly.
 */
export function sanitizeSvgString(rawSvg: string): string {
	let working = rawSvg
	try {
		if (isDomAvailable() && DOMPurify.isSupported) {
			const sanitized = getHtmlSanitizer().sanitizeSVG(rawSvg, {
				blockExternalContent: true,
				allowRelativeLinks: false,
			}).html
			if (sanitized.trim() !== "") {
				working = sanitized
			}
		}
	} catch {
		// Continue with deterministic structural sanitization below
	}

	working = working
		.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
		.replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/gi, "")
		.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "")
		.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
		.replace(
			/(href|xlink:href|src)\s*=\s*(?:"\s*(?:javascript:|vbscript:|data:text\/html)[^"]*"|'\s*(?:javascript:|vbscript:|data:text\/html)[^']*')/gi,
			"",
		)

	return working
}

export function sanitizeSvgBytes(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
	const raw = utf8Uint8ArrayToString(bytes)
	const clean = sanitizeSvgString(raw)
	return stringToUtf8Uint8Array(clean)
}
