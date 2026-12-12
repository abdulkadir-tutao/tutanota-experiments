import { EnvProviderSingleton } from "@tutao/app-env"
import { AiComposeFacade } from "@tutao/native-bridge/generatedIpc/types"
import { locator } from "../api/main/CommonLocator.js"

export interface AiKeyStore {
	getApiKey(): Promise<string | null>
	setApiKey(apiKey: string): Promise<void>
	clearApiKey(): Promise<void>
}

export class DesktopAiKeyStore implements AiKeyStore {
	constructor(private readonly aiComposeFacade: AiComposeFacade) {}

	async getApiKey(): Promise<string | null> {
		return this.aiComposeFacade.getApiKey()
	}

	async setApiKey(apiKey: string): Promise<void> {
		await this.aiComposeFacade.setApiKey(apiKey)
	}

	async clearApiKey(): Promise<void> {
		await this.aiComposeFacade.clearApiKey()
	}
}

const DB_NAME = "tuta-ai-keystore"
const STORE_NAME = "keys"
const CRYPTO_KEY_ID = "ai-wrapping-key"
const SECRET_RECORD_ID = "ai-api-key"

interface EncryptedSecretRecord {
	iv: Uint8Array<ArrayBuffer>
	ciphertext: Uint8Array<ArrayBuffer>
}

/**
 * Web key store that wraps the BYOK API key using a non-extractable WebCrypto AES-GCM key
 * persisted in IndexedDB. Never stores plaintext in localStorage.
 */
export class WebEncryptedAiKeyStore implements AiKeyStore {
	private ephemeralKey: string | null = null

	async getApiKey(): Promise<string | null> {
		if (!this.isWebCryptoIdbSupported()) {
			return this.ephemeralKey
		}

		try {
			const db = await this.openDb()
			try {
				const [wrappingKey, secretRecord] = await Promise.all([
					this.idbGet<CryptoKey>(db, CRYPTO_KEY_ID),
					this.idbGet<EncryptedSecretRecord>(db, SECRET_RECORD_ID),
				])
				if (!wrappingKey || !secretRecord) {
					return null
				}
				const decrypted = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv: secretRecord.iv }, wrappingKey, secretRecord.ciphertext)
				return new TextDecoder().decode(decrypted)
			} finally {
				db.close()
			}
		} catch {
			return this.ephemeralKey
		}
	}

	async setApiKey(apiKey: string): Promise<void> {
		const trimmed = apiKey
		if (!trimmed) {
			await this.clearApiKey()
			return
		}

		if (!this.isWebCryptoIdbSupported()) {
			this.ephemeralKey = trimmed
			return
		}

		const db = await this.openDb()
		try {
			let wrappingKey = await this.idbGet<CryptoKey>(db, CRYPTO_KEY_ID)
			if (!wrappingKey) {
				wrappingKey = await globalThis.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
				await this.idbPut(db, CRYPTO_KEY_ID, wrappingKey)
			}

			const iv = new Uint8Array(new ArrayBuffer(12))
			globalThis.crypto.getRandomValues(iv)
			const encoded = new TextEncoder().encode(trimmed)
			const encryptedBuffer = await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrappingKey, encoded)
			const record: EncryptedSecretRecord = {
				iv,
				ciphertext: new Uint8Array(encryptedBuffer),
			}
			await this.idbPut(db, SECRET_RECORD_ID, record)
			this.ephemeralKey = null
		} finally {
			db.close()
		}
	}

	async clearApiKey(): Promise<void> {
		this.ephemeralKey = null
		if (typeof globalThis.indexedDB === "undefined") {
			return
		}
		try {
			const db = await this.openDb()
			try {
				await Promise.all([this.idbDelete(db, SECRET_RECORD_ID), this.idbDelete(db, CRYPTO_KEY_ID)])
			} finally {
				db.close()
			}
		} catch {
			// Ignore cleanup failures if IndexedDB is unavailable or blocked
		}
	}

	private isWebCryptoIdbSupported(): boolean {
		return typeof globalThis.indexedDB !== "undefined" && typeof globalThis.crypto !== "undefined" && globalThis.crypto.subtle != null
	}

	private openDb(): Promise<IDBDatabase> {
		return new Promise((resolve, reject) => {
			const req = globalThis.indexedDB.open(DB_NAME, 1)
			req.onupgradeneeded = () => {
				const db = req.result
				if (!db.objectStoreNames.contains(STORE_NAME)) {
					db.createObjectStore(STORE_NAME)
				}
			}
			req.onsuccess = () => resolve(req.result)
			req.onerror = () => reject(req.error ?? new Error("Failed to open AI key store IndexedDB"))
		})
	}

	private idbGet<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
		return new Promise((resolve, reject) => {
			const tx = db.transaction(STORE_NAME, "readonly")
			const store = tx.objectStore(STORE_NAME)
			const req = store.get(key)
			req.onsuccess = () => resolve(req.result as T | undefined)
			req.onerror = () => reject(req.error)
		})
	}

	private idbPut(db: IDBDatabase, key: string, value: unknown): Promise<void> {
		return new Promise((resolve, reject) => {
			const tx = db.transaction(STORE_NAME, "readwrite")
			const store = tx.objectStore(STORE_NAME)
			const req = store.put(value, key)
			req.onsuccess = () => resolve()
			req.onerror = () => reject(req.error)
		})
	}

	private idbDelete(db: IDBDatabase, key: string): Promise<void> {
		return new Promise((resolve, reject) => {
			const tx = db.transaction(STORE_NAME, "readwrite")
			const store = tx.objectStore(STORE_NAME)
			const req = store.delete(key)
			req.onsuccess = () => resolve()
			req.onerror = () => reject(req.error)
		})
	}
}

export function createAiKeyStore(): AiKeyStore {
	if (EnvProviderSingleton.envProvider.isDesktop()) {
		try {
			if (locator.aiComposeFacade) {
				return new DesktopAiKeyStore(locator.aiComposeFacade)
			}
		} catch {
			// Locator may not be initialized in isolated tests
		}
	}
	return new WebEncryptedAiKeyStore()
}

/**
 * Best-effort clearing of any locally persisted BYOK AI API keys across desktop and web stores.
 */
export async function clearAllAiKeys(): Promise<void> {
	if (EnvProviderSingleton.envProvider.isDesktop()) {
		try {
			await locator.aiComposeFacade?.clearApiKey()
		} catch {
			// Ignore if locator or IPC bridge is unavailable during teardown
		}
	}
	await new WebEncryptedAiKeyStore().clearApiKey().catch(() => {})
}
