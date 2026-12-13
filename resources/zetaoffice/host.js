import { ZetaHelperMain } from "./zetaHelper.js"

const EXPECTED_ORIGIN = window.location.origin && window.location.origin !== "null" ? window.location.origin : null
const TARGET_ORIGIN = EXPECTED_ORIGIN ?? "*"

function postToParent(payload, transferables = []) {
	if (window.parent && window.parent !== window) {
		window.parent.postMessage({ source: "tuta-zetaoffice", ...payload }, TARGET_ORIGIN, transferables)
	}
}

function sanitizeVfsFileName(fileName) {
	const cleaned = String(fileName || "document")
		.replace(/[\\/]/g, "_")
		.replace(/[^a-zA-Z0-9._-]/g, "_")
		.replace(/^\.+/, "_")
	return cleaned.length > 0 ? cleaned : "document"
}

const qtcanvas = document.getElementById("qtcanvas")
if (qtcanvas) {
	qtcanvas.addEventListener("contextmenu", (event) => {
		event.preventDefault()
	})
}

window.addEventListener(
	"keydown",
	(event) => {
		if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
			event.preventDefault()
			event.stopPropagation()
			postToParent({ type: "shortcut-save" })
		} else if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey) {
			event.preventDefault()
			event.stopPropagation()
			postToParent({ type: "shortcut-escape" })
		}
	},
	true,
)

let zHM = null
let workerReady = false
let pendingLoadPayload = null
let currentVfsPath = null
let pendingDisposeResolve = null
let disposed = false

function parseProgressFromStatus(statusText) {
	const text = String(statusText || "")
	const match = /\((\d+)\/(\d+)\)/.exec(text)
	if (match) {
		const loaded = Number(match[1])
		const total = Number(match[2])
		if (total > 0) {
			const ratio = Math.max(0, Math.min(1, loaded / total))
			return Math.round(15 + ratio * 70)
		}
	}
	if (text.toLowerCase().includes("running")) {
		return 92
	}
	return null
}

function openFileInWorker(payload) {
	if (disposed) return
	if (!zHM || !zHM.FS || !workerReady) {
		pendingLoadPayload = payload
		return
	}

	try {
		const safeName = sanitizeVfsFileName(payload.filename)
		currentVfsPath = `/tmp/${safeName}`
		try {
			zHM.FS.mkdirTree("/tmp")
		} catch {
			// /tmp may already exist
		}
		zHM.FS.writeFile(currentVfsPath, new Uint8Array(payload.buffer))
		postToParent({ type: "progress", percent: 95, message: "Opening document..." })
		zHM.thrPort.postMessage({
			cmd: "open",
			vfsPath: currentVfsPath,
			fileName: payload.filename,
		})
	} catch (err) {
		postToParent({
			type: "error",
			code: "OPEN_FAILED",
			message: err instanceof Error ? err.message : String(err),
		})
	}
}

async function handleDispose() {
	if (disposed) {
		postToParent({ type: "disposed" })
		return
	}
	disposed = true

	try {
		if (zHM && zHM.thrPort && workerReady) {
			await new Promise((resolve) => {
				const timer = setTimeout(resolve, 1500)
				pendingDisposeResolve = () => {
					clearTimeout(timer)
					resolve()
				}
				try {
					zHM.thrPort.postMessage({ cmd: "dispose" })
				} catch {
					clearTimeout(timer)
					resolve()
				}
			})
		}
	} finally {
		pendingDisposeResolve = null
		try {
			if (zHM && zHM.FS && currentVfsPath) {
				zHM.FS.unlink(currentVfsPath)
			}
		} catch {
			// ignore VFS unlink errors
		}
		currentVfsPath = null
		postToParent({ type: "disposed" })
	}
}

window.addEventListener("message", (event) => {
	if (event.source !== window.parent) {
		return
	}
	if (EXPECTED_ORIGIN !== null && event.origin !== EXPECTED_ORIGIN) {
		return
	}
	const data = event.data
	if (!data || typeof data !== "object") {
		return
	}

	switch (data.type) {
		case "load":
			openFileInWorker({ filename: data.filename, buffer: data.buffer })
			break
		case "save":
			if (!zHM || !zHM.thrPort || !workerReady || !currentVfsPath) {
				postToParent({ type: "error", code: "NOT_READY", message: "ZetaOffice is not ready to save yet." })
				return
			}
			zHM.thrPort.postMessage({ cmd: "save", vfsPath: currentVfsPath })
			break
		case "dispose":
			void handleDispose()
			break
	}
})

function isWebGLAvailable() {
	try {
		const testCanvas = document.createElement("canvas")
		const testGl = testCanvas.getContext("webgl2") || testCanvas.getContext("webgl")
		if (!testGl) return false
		testGl.getExtension("WEBGL_lose_context")?.loseContext()
		return true
	} catch {
		return false
	}
}

async function boot() {
	if (typeof SharedArrayBuffer === "undefined") {
		postToParent({
			type: "error",
			code: "NO_SHARED_ARRAY_BUFFER",
			message: "SharedArrayBuffer is unavailable. Cross-Origin Isolation (COOP/COEP) is required for ZetaOffice.",
		})
		return
	}

	if (!document.getElementById("qtcanvas")) {
		postToParent({
			type: "error",
			code: "NO_CANVAS",
			message: "ZetaOffice canvas element (#qtcanvas) was not found.",
		})
		return
	}

	if (!isWebGLAvailable()) {
		postToParent({
			type: "error",
			code: "NO_WEBGL",
			message: "WebGL is disabled or unavailable in this environment.",
		})
		return
	}

	postToParent({ type: "progress", percent: 5, message: "Checking local LibreOffice WASM runtime..." })

	try {
		const check = await fetch("./soffice.js", { method: "HEAD" })
		if (!check.ok) {
			throw new Error(`HTTP ${check.status}`)
		}
	} catch {
		postToParent({
			type: "error",
			code: "WASM_ASSETS_MISSING",
			message: "Self-hosted LibreOffice WASM assets are missing. Run `npm run fetch:zetaoffice` and rebuild.",
		})
		return
	}

	postToParent({ type: "progress", percent: 12, message: "Booting LibreOffice WebAssembly..." })

	zHM = new ZetaHelperMain("./office-worker.js", {
		threadJsType: "module",
		wasmPkg: "url:./",
		blockPageScroll: true,
	})

	zHM.Module.setStatus = (statusText) => {
		if (disposed) return
		const percent = parseProgressFromStatus(statusText)
		if (percent != null) {
			postToParent({ type: "progress", percent, message: statusText || "Loading LibreOffice runtime..." })
		}
	}

	zHM.Module.onAbort = (reason) => {
		if (disposed) return
		postToParent({
			type: "error",
			code: "WASM_ABORT",
			message: `ZetaOffice aborted: ${String(reason)}`,
		})
	}

	// Signal host readiness to parent immediately so file bytes can be transferred while WASM boots.
	postToParent({ type: "host-ready" })

	zHM.start(() => {
		if (disposed) return

		zHM.thrPort.onmessage = (event) => {
			if (disposed) return
			const msg = event.data
			if (!msg || typeof msg !== "object") return

			switch (msg.cmd) {
				case "worker-ready":
					workerReady = true
					postToParent({ type: "progress", percent: 90, message: "Starting document engine..." })
					if (pendingLoadPayload) {
						const next = pendingLoadPayload
						pendingLoadPayload = null
						openFileInWorker(next)
					}
					break
				case "opened":
					postToParent({ type: "progress", percent: 100, message: "Ready" })
					postToParent({ type: "ready" })
					break
				case "dirty":
					postToParent({ type: "dirty", isDirty: Boolean(msg.dirty) })
					break
				case "saved":
					try {
						const raw = zHM.FS.readFile(currentVfsPath)
						const copy = new Uint8Array(raw.byteLength)
						copy.set(raw)
						const buffer = copy.buffer
						postToParent({ type: "saved", buffer }, [buffer])
					} catch (err) {
						postToParent({
							type: "error",
							code: "SAVE_READ_FAILED",
							message: err instanceof Error ? err.message : String(err),
						})
					}
					break
				case "disposed":
					if (pendingDisposeResolve) {
						pendingDisposeResolve()
					}
					break
				case "error":
					postToParent({
						type: "error",
						code: msg.code || "WORKER_ERROR",
						message: msg.message || "Unknown ZetaOffice worker error",
					})
					break
			}
		}
	})
}

void boot()
