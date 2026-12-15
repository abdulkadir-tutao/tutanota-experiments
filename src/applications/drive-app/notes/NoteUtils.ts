export function escapeHtml(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
}

const SAFE_URL_PROTOCOLS = /^(https?:|mailto:|tel:)/i

export function sanitizeLinkUrl(rawUrl: string): string | null {
	const trimmed = rawUrl.trim()
	if (!trimmed) return null
	if (trimmed.startsWith("#") || (trimmed.startsWith("/") && !trimmed.startsWith("//"))) {
		return trimmed
	}
	if (SAFE_URL_PROTOCOLS.test(trimmed)) {
		return trimmed
	}
	return null
}

export function formatRelativeTimestamp(date: Date, now: Date = new Date()): string {
	const diffMs = now.getTime() - date.getTime()
	if (diffMs < 0) return date.toLocaleDateString()
	const diffSec = Math.floor(diffMs / 1000)
	if (diffSec < 45) return "Just now"
	const diffMin = Math.floor(diffSec / 60)
	if (diffMin < 60) return `${diffMin}m ago`
	const diffHrs = Math.floor(diffMin / 60)
	if (diffHrs < 24) return `${diffHrs}h ago`
	const diffDays = Math.floor(diffHrs / 24)
	if (diffDays === 1) return "Yesterday"
	if (diffDays < 7) return `${diffDays}d ago`
	return date.toLocaleDateString()
}
