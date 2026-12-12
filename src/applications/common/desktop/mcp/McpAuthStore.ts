import crypto from "node:crypto"
import { DesktopConfigKey } from "@tutao/app-env"
import { DesktopConfig } from "../config/DesktopConfig.js"
import { log } from "../DesktopLog.js"

const TAG = "[McpAuthStore]"
const SAFE_STORAGE_PREFIX = "safe:"
const FALLBACK_PLAIN_PREFIX = "plain:"
const BEARER_PREFIX = "Bearer "

export type McpSafeStorage = Pick<Electron.SafeStorage, "isEncryptionAvailable" | "encryptString" | "decryptString">

export type McpTokenConfigStore = Pick<DesktopConfig, "getVar" | "setVar">

/**
 * Generates, encrypts at rest (via Electron safeStorage with DesktopConfig fallback),
 * rotates, and constant-time verifies the Bearer token for the local MCP server.
 */
export class McpAuthStore {
	private cachedToken: string | null = null
	private pendingLoad: Promise<string> | null = null

	constructor(
		private readonly conf: McpTokenConfigStore,
		private readonly safeStorage: McpSafeStorage,
	) {}

	async getOrCreateToken(): Promise<string> {
		if (this.cachedToken != null) {
			return this.cachedToken
		}
		if (this.pendingLoad != null) {
			return this.pendingLoad
		}

		this.pendingLoad = this.loadOrGenerateToken().finally(() => {
			this.pendingLoad = null
		})
		return this.pendingLoad
	}

	async regenerateToken(): Promise<string> {
		const token = generateBearerToken()
		await this.persistToken(token)
		this.cachedToken = token
		return token
	}

	async verifyBearerHeader(authHeader: string | string[] | undefined): Promise<boolean> {
		if (typeof authHeader !== "string" || !authHeader.startsWith(BEARER_PREFIX)) {
			return false
		}
		const providedToken = authHeader.slice(BEARER_PREFIX.length)
		if (providedToken.length === 0) {
			return false
		}

		const expectedToken = await this.getOrCreateToken()
		const providedDigest = crypto.createHash("sha256").update(providedToken, "utf8").digest()
		const expectedDigest = crypto.createHash("sha256").update(expectedToken, "utf8").digest()
		return crypto.timingSafeEqual(providedDigest, expectedDigest)
	}

	private async loadOrGenerateToken(): Promise<string> {
		const stored = await this.conf.getVar(DesktopConfigKey.mcpServerToken)
		if (typeof stored === "string" && stored.length > 0) {
			const decoded = this.decodeStoredToken(stored)
			if (decoded != null && decoded.length > 0) {
				this.cachedToken = decoded
				return decoded
			}
			log.warn(TAG, "Stored MCP token could not be decrypted; generating a new token")
		}

		const fresh = generateBearerToken()
		await this.persistToken(fresh)
		this.cachedToken = fresh
		return fresh
	}

	private decodeStoredToken(stored: string): string | null {
		if (stored.startsWith(SAFE_STORAGE_PREFIX)) {
			if (!this.safeStorage.isEncryptionAvailable()) {
				return null
			}
			try {
				const encrypted = Buffer.from(stored.slice(SAFE_STORAGE_PREFIX.length), "base64")
				return this.safeStorage.decryptString(encrypted)
			} catch (e) {
				log.warn(TAG, "Failed to decrypt MCP token with safeStorage:", e)
				return null
			}
		}

		if (stored.startsWith(FALLBACK_PLAIN_PREFIX)) {
			return stored.slice(FALLBACK_PLAIN_PREFIX.length)
		}

		return null
	}

	private async persistToken(token: string): Promise<void> {
		let encoded: string
		if (this.safeStorage.isEncryptionAvailable()) {
			const encrypted = this.safeStorage.encryptString(token)
			encoded = SAFE_STORAGE_PREFIX + encrypted.toString("base64")
		} else {
			// Fallback to desktop config storage only when OS keychain/safeStorage is unavailable.
			encoded = FALLBACK_PLAIN_PREFIX + token
		}
		await this.conf.setVar(DesktopConfigKey.mcpServerToken, encoded)
	}
}

function generateBearerToken(): string {
	return crypto.randomBytes(32).toString("hex")
}
