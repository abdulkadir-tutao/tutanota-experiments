import type { BackendBridge } from "./bridge"
import type { Folder, MailBody, MailSlice, MailSortOrder, MailSummary, OfflineMutation, SearchHit, SearchQuery, SearchResponse, SyncDelta } from "./types"

const SENDERS: ReadonlyArray<readonly [string, string]> = [
	["Alice Lindqvist", "alice@tutao.de"],
	["Marcus Weber", "m.weber@tutanota.com"],
	["Elena Rostova", "elena@pqcrypto.org"],
	["Jonas Meyer", "jonas.meyer@rust-lang.example"],
	["Priya Nair", "priya@tauri-apps.example"],
	["Clara Moreau", "clara@billing.example"],
	["Henrik Bauer", "henrik@infra.example"],
	["Sofia Conti", "sofia@security.example"],
]

const SUBJECT_TOPICS = [
	"Post-quantum key rotation rollout",
	"SQLCipher WAL checkpoint tuning",
	"Tauri v2 zero-copy IPC benchmark",
	"Quarterly infrastructure invoice #4821",
	"Migration plan for encrypted mail cache",
	"Weekly engineering architecture review",
	"Tantivy full-text index segment compaction",
	"Mobile viewport virtualization notes",
] as const

const BODY_CLAUSES = [
	"We completed the post-quantum ML-KEM handshake verification across desktop and mobile targets.",
	"The local SQLCipher database maintains sub-millisecond paginated slice queries under 10k rows.",
	"Tauri v2 Channel streaming coalesces WebSocket updates to prevent main-thread event storms.",
	"Please review the attached quarterly invoice before Friday's finance sync.",
	"Database migration v1 creates covering indexes for date, sender, and subject sorting.",
	"Tantivy search indexing runs asynchronously on the dedicated Tokio sync runtime.",
] as const

class XorShift64 {
	private state: bigint

	constructor(seed: bigint) {
		this.state = seed
	}

	next(): number {
		let x = this.state
		x ^= (x << 13n) & 0xffff_ffff_ffff_ffffn
		x ^= x >> 7n
		x ^= (x << 17n) & 0xffff_ffff_ffff_ffffn
		this.state = x
		return Number(x & 0x1f_ffff_ffff_ffffn)
	}

	pick<T>(items: readonly T[]): T {
		return items[this.next() % items.length]!
	}
}

/**
 * In-memory 10,000-email `BackendBridge` mirroring `tuta_core::seeder` for standalone Web preview.
 */
export class MockBackendBridge implements BackendBridge {
	private readonly folders: Folder[] = [
		{ id: "inbox", name: "Inbox", folderType: "inbox", unreadCount: 0, totalCount: 0 },
		{ id: "sent", name: "Sent", folderType: "sent", unreadCount: 0, totalCount: 0 },
		{ id: "drafts", name: "Drafts", folderType: "drafts", unreadCount: 0, totalCount: 0 },
		{ id: "archive", name: "Archive", folderType: "archive", unreadCount: 0, totalCount: 0 },
		{ id: "trash", name: "Trash", folderType: "trash", unreadCount: 0, totalCount: 0 },
		{ id: "spam", name: "Spam", folderType: "spam", unreadCount: 0, totalCount: 0 },
	]

	private readonly mails: MailSummary[] = []
	private readonly mailById = new Map<string, MailSummary>()
	private readonly bodyById = new Map<string, MailBody>()
	private readonly listeners = new Set<(delta: SyncDelta) => void>()
	private nextQueueId = 1

	constructor(count = 10_000) {
		const rng = new XorShift64(0x5eed_707a_2026_0001n)
		const baseTs = 1_765_100_000_000

		for (let i = 0; i < count; i++) {
			const mod = i % 10
			const folderId = mod <= 5 ? "inbox" : mod <= 7 ? "archive" : mod === 8 ? "sent" : i % 3 === 0 ? "drafts" : i % 3 === 1 ? "trash" : "spam"

			const [senderName, senderAddress] = rng.pick(SENDERS)
			const topic = rng.pick(SUBJECT_TOPICS)
			const clauseA = rng.pick(BODY_CLAUSES)
			const clauseB = rng.pick(BODY_CLAUSES)
			const id = `mail-${String(i).padStart(6, "0")}`
			const subject = `${topic} [${String(i).padStart(5, "0")}]`
			const timestampMs = baseTs - i * 60_000
			const isRead = rng.next() % 4 !== 0
			const hasAttachments = rng.next() % 5 === 0
			const isStarred = rng.next() % 17 === 0
			const plainText = `${clauseA} ${clauseB} Reference ID: ${id}.`
			const snippet = plainText.slice(0, 120)

			const summary: MailSummary = {
				id,
				folderId,
				senderName,
				senderAddress,
				subject,
				timestampMs,
				snippet,
				isRead,
				hasAttachments,
				isStarred,
			}

			this.mails.push(summary)
			this.mailById.set(id, summary)

			const sanitizedHtml = `<p>${clauseA}</p><p>${clauseB}</p>` + `<p><strong>Reference:</strong> <code>${id}</code></p>`

			this.bodyById.set(id, {
				mailId: id,
				sanitizedHtml,
				plainText,
				attachments: hasAttachments
					? [
							{
								id: `att-${id}-1`,
								name: "report.pdf",
								mimeType: "application/pdf",
								sizeBytes: 42_180,
							},
						]
					: [],
			})
		}

		this.recomputeFolderCounts()
	}

	private recomputeFolderCounts(): void {
		const counts = new Map<string, { total: number; unread: number }>()
		for (const folder of this.folders) {
			counts.set(folder.id, { total: 0, unread: 0 })
		}
		for (const mail of this.mails) {
			const entry = counts.get(mail.folderId)
			if (entry) {
				entry.total += 1
				if (!mail.isRead) {
					entry.unread += 1
				}
			}
		}
		for (const folder of this.folders) {
			const entry = counts.get(folder.id)
			if (entry) {
				folder.totalCount = entry.total
				folder.unreadCount = entry.unread
			}
		}
	}

	private emit(delta: SyncDelta): void {
		for (const listener of this.listeners) {
			listener(delta)
		}
	}

	async getTranslations(locale: string): Promise<Record<string, string>> {
		const enMod = await import("../../../src/ui/translations/en")
		const base = enMod.default.keys as Record<string, string>
		switch (locale.toLowerCase()) {
			case "de": {
				const mod = await import("../../../src/ui/translations/de")
				return { ...base, ...(mod.default.keys as Record<string, string>) }
			}
			case "fr": {
				const mod = await import("../../../src/ui/translations/fr")
				return { ...base, ...(mod.default.keys as Record<string, string>) }
			}
			case "es": {
				const mod = await import("../../../src/ui/translations/es")
				return { ...base, ...(mod.default.keys as Record<string, string>) }
			}
			default:
				return { ...base }
		}
	}

	async listLocales(): Promise<string[]> {
		return ["de", "en", "es", "fr"]
	}

	async login(_baseUrl: string, mailAddress: string, _passphrase: string): Promise<string> {
		this.emit({ kind: "syncStateChanged", state: { status: "idle" } })
		return `mock-${mailAddress}`
	}

	async triggerSync(): Promise<void> {
		this.emit({
			kind: "folderUpdated",
			folderId: "inbox",
			affectedCount: 0,
		})
	}

	async listFolders(): Promise<Folder[]> {
		return this.folders.map((f) => ({ ...f }))
	}

	async getMailSlice(folderId: string, offset: number, limit: number, sort: MailSortOrder = "dateDesc"): Promise<MailSlice> {
		const filtered = this.mails.filter((m) => m.folderId === folderId)
		filtered.sort((a, b) => {
			switch (sort) {
				case "dateAsc":
					return a.timestampMs - b.timestampMs || a.id.localeCompare(b.id)
				case "senderAsc":
					return a.senderName.localeCompare(b.senderName) || b.timestampMs - a.timestampMs
				case "subjectAsc":
					return a.subject.localeCompare(b.subject) || b.timestampMs - a.timestampMs
				case "dateDesc":
				default:
					return b.timestampMs - a.timestampMs || b.id.localeCompare(a.id)
			}
		})

		return {
			folderId,
			offset,
			totalCount: filtered.length,
			items: filtered.slice(offset, offset + limit).map((m) => ({ ...m })),
		}
	}

	async getMailSliceRaw(_folderId: string, _offset: number, _limit: number, _sort?: MailSortOrder): Promise<ArrayBuffer> {
		return new ArrayBuffer(0)
	}

	async searchMails(query: SearchQuery): Promise<SearchResponse> {
		const start = performance.now()
		const terms = query.query.trim().toLowerCase().split(/\s+/).filter(Boolean)

		if (terms.length === 0) {
			return { totalHits: 0, elapsedMs: 0, hits: [] }
		}

		const matches: SearchHit[] = []
		for (const mail of this.mails) {
			if (query.folderId && mail.folderId !== query.folderId) {
				continue
			}
			const haystack = `${mail.subject} ${mail.senderName} ${mail.senderAddress} ${mail.snippet}`.toLowerCase()
			let score = 0
			let allMatch = true
			for (const term of terms) {
				if (!haystack.includes(term)) {
					allMatch = false
					break
				}
				score += mail.subject.toLowerCase().includes(term) ? 2.0 : 1.0
			}
			if (allMatch) {
				matches.push({
					mailId: mail.id,
					folderId: mail.folderId,
					score,
					snippet: mail.snippet,
				})
			}
		}

		const elapsedMs = Math.max(0, Math.round(performance.now() - start))
		return {
			totalHits: matches.length,
			elapsedMs,
			hits: matches.slice(query.offset, query.offset + query.limit),
		}
	}

	async getMailBody(mailId: string): Promise<MailBody | null> {
		return this.bodyById.get(mailId) ?? null
	}

	async getAttachmentBytes(mailId: string, attachmentId: string): Promise<ArrayBuffer> {
		const text = `%PDF-1.4\n% Mock attachment ${attachmentId} for ${mailId}\n%%EOF\n`
		return new TextEncoder().encode(text).buffer
	}

	async enqueueMutation(mutation: OfflineMutation): Promise<number> {
		const queueId = this.nextQueueId++
		let affectedFolder = "inbox"

		switch (mutation.kind) {
			case "markRead": {
				const mail = this.mailById.get(mutation.mailId)
				if (mail) {
					mail.isRead = mutation.isRead
					affectedFolder = mail.folderId
				}
				break
			}
			case "moveToFolder": {
				const mail = this.mailById.get(mutation.mailId)
				if (mail) {
					affectedFolder = mail.folderId
					mail.folderId = mutation.targetFolderId
				}
				break
			}
			case "archive": {
				const mail = this.mailById.get(mutation.mailId)
				if (mail) {
					affectedFolder = mail.folderId
					mail.folderId = "archive"
				}
				break
			}
			case "delete": {
				const mail = this.mailById.get(mutation.mailId)
				if (mail) {
					affectedFolder = mail.folderId
					const idx = this.mails.indexOf(mail)
					if (idx >= 0) {
						this.mails.splice(idx, 1)
					}
					this.mailById.delete(mutation.mailId)
					this.bodyById.delete(mutation.mailId)
				}
				break
			}
			case "sendDraft":
				break
		}

		this.recomputeFolderCounts()
		this.emit({
			kind: "folderUpdated",
			folderId: affectedFolder,
			affectedCount: 1,
		})
		return queueId
	}

	async subscribeUpdates(callback: (delta: SyncDelta) => void): Promise<() => void> {
		this.listeners.add(callback)
		callback({ kind: "syncStateChanged", state: { status: "idle" } })
		return () => {
			this.listeners.delete(callback)
		}
	}
}
