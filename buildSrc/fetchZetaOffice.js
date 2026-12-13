/**
 * Build-time helper to fetch self-hosted ZetaOffice (LibreOffice WebAssembly) binaries
 * into `native-cache/zetaoffice/` and copy `zetajs` runtime scripts into `libs/zetajs/`.
 *
 * Usage:
 *   node buildSrc/fetchZetaOffice.js [--force]
 */
import fs from "fs-extra"
import path from "node:path"
import https from "node:https"
import zlib from "node:zlib"
import { pipeline } from "node:stream/promises"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, "..")

const ZETAOFFICE_CDN_BASE = "https://cdn.zetaoffice.net/zetaoffice_latest/"
const CACHE_DIR = path.join(projectRoot, "native-cache", "zetaoffice")
const VENDOR_DIR = path.join(projectRoot, "libs", "zetajs")
const WASM_MAGIC = Buffer.from([0x00, 0x61, 0x73, 0x6d])

const ZETAOFFICE_ASSETS = ["soffice.js", "soffice.wasm", "soffice.data", "soffice.data.js.metadata", "qtloader.js", "qtlogo.svg"]

const ZETAJS_SOURCE_FILES = ["zeta.js", "zetaHelper.js"]

function createDecompressStream(encoding) {
	const normalized = (encoding || "").trim().toLowerCase()
	if (normalized === "br") return zlib.createBrotliDecompress()
	if (normalized === "gzip" || normalized === "x-gzip") return zlib.createGunzip()
	if (normalized === "deflate") return zlib.createInflate()
	return null
}

async function readMagicBytes(filePath, length = 4) {
	const fd = await fs.open(filePath, "r")
	try {
		const buffer = Buffer.alloc(length)
		const { bytesRead } = await fs.read(fd, buffer, 0, length, 0)
		return buffer.subarray(0, bytesRead)
	} finally {
		await fs.close(fd)
	}
}

async function decompressFileInPlace(filePath, encoding) {
	const decompressor = createDecompressStream(encoding)
	if (!decompressor) {
		throw new Error(`Unsupported compression encoding "${encoding}" for ${filePath}`)
	}
	const tempPath = `${filePath}.decomp`
	try {
		await pipeline(fs.createReadStream(filePath), decompressor, fs.createWriteStream(tempPath))
		await fs.move(tempPath, filePath, { overwrite: true })
	} catch (err) {
		await fs.remove(tempPath)
		throw err
	}
}

async function ensureUncompressedAssets(cacheDir) {
	const wasmPath = path.join(cacheDir, "soffice.wasm")
	if (await fs.pathExists(wasmPath)) {
		let magic = await readMagicBytes(wasmPath, 4)
		if (!magic.equals(WASM_MAGIC)) {
			const encoding = magic[0] === 0x1f && magic[1] === 0x8b ? "gzip" : "br"
			console.log(`[fetchZetaOffice] decompressing soffice.wasm (${encoding}) ...`)
			await decompressFileInPlace(wasmPath, encoding)
			magic = await readMagicBytes(wasmPath, 4)
		}
		if (!magic.equals(WASM_MAGIC)) {
			throw new Error(`Invalid soffice.wasm magic header: expected 0061736d, got ${magic.toString("hex")}. Try running with --force.`)
		}
	}

	const dataPath = path.join(cacheDir, "soffice.data")
	const metadataPath = path.join(cacheDir, "soffice.data.js.metadata")
	if ((await fs.pathExists(dataPath)) && (await fs.pathExists(metadataPath))) {
		const metadata = await fs.readJson(metadataPath)
		const expectedSize = metadata?.remote_package_size
		if (typeof expectedSize === "number" && expectedSize > 0) {
			let stat = await fs.stat(dataPath)
			if (stat.size !== expectedSize) {
				const magic = await readMagicBytes(dataPath, 2)
				const encoding = magic[0] === 0x1f && magic[1] === 0x8b ? "gzip" : "br"
				console.log(`[fetchZetaOffice] decompressing soffice.data (${encoding}) ...`)
				await decompressFileInPlace(dataPath, encoding)
				stat = await fs.stat(dataPath)
			}
			if (stat.size !== expectedSize) {
				throw new Error(`Invalid soffice.data size: expected ${expectedSize} bytes (from metadata), got ${stat.size} bytes. Try running with --force.`)
			}
		}
	}
}

function downloadFile(url, destinationPath) {
	return new Promise((resolve, reject) => {
		const tempPath = `${destinationPath}.part`

		const request = https.get(url, { headers: { "Accept-Encoding": "br, gzip, deflate" } }, async (response) => {
			if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
				response.resume()
				const nextUrl = new URL(response.headers.location, url).toString()
				downloadFile(nextUrl, destinationPath).then(resolve, reject)
				return
			}

			if (response.statusCode !== 200) {
				response.resume()
				reject(new Error(`Failed to fetch ${url}: HTTP ${response.statusCode}`))
				return
			}

			try {
				const decompressor = createDecompressStream(response.headers["content-encoding"])
				const fileStream = fs.createWriteStream(tempPath)
				if (decompressor) {
					await pipeline(response, decompressor, fileStream)
				} else {
					await pipeline(response, fileStream)
				}
				await fs.move(tempPath, destinationPath, { overwrite: true })
				resolve()
			} catch (err) {
				await fs.remove(tempPath)
				reject(err)
			}
		})

		request.setTimeout(120_000, () => {
			request.destroy(new Error(`Timed out downloading ${url}`))
		})

		request.on("error", async (err) => {
			await fs.remove(tempPath)
			reject(err)
		})
	})
}

export async function syncZetaJsVendorFiles() {
	const zetaSourceDir = path.join(projectRoot, "node_modules", "zetajs", "source")
	if (!(await fs.pathExists(zetaSourceDir))) {
		throw new Error("node_modules/zetajs/source not found. Run npm install first.")
	}
	await fs.ensureDir(VENDOR_DIR)
	for (const fileName of ZETAJS_SOURCE_FILES) {
		await fs.copyFile(path.join(zetaSourceDir, fileName), path.join(VENDOR_DIR, fileName))
	}
}

export async function copyZetaOfficeAssets(targetRoot, buildDir) {
	const destDir = path.join(targetRoot, buildDir, "zetaoffice")
	const resourcesDir = path.join(targetRoot, "resources", "zetaoffice")
	const vendorDir = path.join(targetRoot, "libs", "zetajs")
	const nodeModulesZetaDir = path.join(targetRoot, "node_modules", "zetajs", "source")
	const cachedWasmDir = path.join(targetRoot, "native-cache", "zetaoffice")

	await fs.ensureDir(destDir)

	if (await fs.pathExists(cachedWasmDir)) {
		await fs.copy(cachedWasmDir, destDir, { overwrite: true })
	}

	const destWasmPath = path.join(destDir, "soffice.wasm")
	if (await fs.pathExists(destWasmPath)) {
		const magic = await readMagicBytes(destWasmPath, 4)
		if (!magic.equals(WASM_MAGIC)) {
			throw new Error(
				`Invalid ZetaOffice WASM binary at ${destWasmPath} (expected magic 0061736d, got ${magic.toString("hex")}). Run \`npm run fetch:zetaoffice\` to decompress/repair local assets.`,
			)
		}
	}

	if (await fs.pathExists(vendorDir)) {
		for (const fileName of ZETAJS_SOURCE_FILES) {
			const srcFile = path.join(vendorDir, fileName)
			if (await fs.pathExists(srcFile)) {
				await fs.copyFile(srcFile, path.join(destDir, fileName))
			}
		}
	} else if (await fs.pathExists(nodeModulesZetaDir)) {
		for (const fileName of ZETAJS_SOURCE_FILES) {
			const srcFile = path.join(nodeModulesZetaDir, fileName)
			if (await fs.pathExists(srcFile)) {
				await fs.copyFile(srcFile, path.join(destDir, fileName))
			}
		}
	}

	if (await fs.pathExists(resourcesDir)) {
		await fs.copy(resourcesDir, destDir, { overwrite: true })
	}
}

export async function fetchZetaOfficeAssets({ force = false } = {}) {
	await syncZetaJsVendorFiles()
	await fs.ensureDir(CACHE_DIR)

	for (const fileName of ZETAOFFICE_ASSETS) {
		const targetPath = path.join(CACHE_DIR, fileName)
		if (!force && (await fs.pathExists(targetPath))) {
			const stat = await fs.stat(targetPath)
			if (stat.size > 0) {
				console.log(`[fetchZetaOffice] cached: ${fileName} (${stat.size} bytes)`)
				continue
			}
		}

		const url = `${ZETAOFFICE_CDN_BASE}${fileName}`
		console.log(`[fetchZetaOffice] downloading ${url} ...`)
		await downloadFile(url, targetPath)
		const stat = await fs.stat(targetPath)
		console.log(`[fetchZetaOffice] saved: ${fileName} (${stat.size} bytes)`)
	}

	await ensureUncompressedAssets(CACHE_DIR)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const force = process.argv.includes("--force")
	fetchZetaOfficeAssets({ force })
		.then(() => {
			console.log("[fetchZetaOffice] Done.")
			process.exit(0)
		})
		.catch((err) => {
			console.error("[fetchZetaOffice] Error:", err)
			process.exit(1)
		})
}
