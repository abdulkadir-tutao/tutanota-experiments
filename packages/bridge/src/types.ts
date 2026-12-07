export interface Folder {
	id: string
	name: string
	folderType: string
	unreadCount: number
	totalCount: number
}

export type MailSortOrder = "dateDesc" | "dateAsc" | "senderAsc" | "subjectAsc"

export interface MailSummary {
	id: string
	folderId: string
	senderName: string
	senderAddress: string
	subject: string
	timestampMs: number
	snippet: string
	isRead: boolean
	hasAttachments: boolean
	isStarred: boolean
}

export interface MailSlice {
	folderId: string
	offset: number
	totalCount: number
	items: MailSummary[]
}

export interface AttachmentMeta {
	id: string
	name: string
	mimeType: string
	sizeBytes: number
}

export interface MailBody {
	mailId: string
	sanitizedHtml: string
	plainText: string
	attachments: AttachmentMeta[]
}

export interface SearchQuery {
	query: string
	folderId?: string | null
	limit: number
	offset: number
}

export interface SearchHit {
	mailId: string
	folderId: string
	score: number
	snippet: string
}

export interface SearchResponse {
	totalHits: number
	elapsedMs: number
	hits: SearchHit[]
}

export type OfflineMutation =
	| { kind: "markRead"; mailId: string; isRead: boolean }
	| { kind: "moveToFolder"; mailId: string; targetFolderId: string }
	| { kind: "archive"; mailId: string }
	| { kind: "delete"; mailId: string }
	| { kind: "sendDraft"; draftId: string }

export type SyncState =
	| { status: "idle" }
	| { status: "syncing" }
	| { status: "offline" }
	| { status: "backoff"; retryAfterMs: number }
	| { status: "error"; message: string }

export type SyncDelta =
	| { kind: "folderUpdated"; folderId: string; affectedCount: number }
	| { kind: "mailBodyReady"; mailId: string }
	| { kind: "syncStateChanged"; state: SyncState }
	| { kind: "mutationFlushed"; queueId: number }
