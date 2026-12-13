/**
 * Local Express dev server with Cross-Origin Isolation headers (COOP/COEP)
 * required for SharedArrayBuffer and self-hosted ZetaOffice WebAssembly.
 *
 * Usage:
 *   node buildSrc/devServer.js [--app mail|calendar|drive] [--port 9001]
 */
import express from "express"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Command, Option } from "commander"
import { buildDirForApp } from "./DevBuild.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, "..")
const ZETAOFFICE_CSP =
	"default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob: data:; worker-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob:;"

export function startDevServer({ appName = "mail", port = 9001 } = {}) {
	const buildDir = path.join(projectRoot, buildDirForApp(appName))
	if (!fs.existsSync(buildDir)) {
		throw new Error(`Build directory "${buildDir}" does not exist. Run \`node make.js local --app ${appName}\` first.`)
	}

	const app = express()

	app.use((req, res, next) => {
		res.setHeader("Cross-Origin-Opener-Policy", "same-origin")
		res.setHeader("Cross-Origin-Embedder-Policy", "require-corp")
		res.setHeader("Cross-Origin-Resource-Policy", "same-origin")
		if (req.path.startsWith("/zetaoffice/")) {
			res.setHeader("Content-Security-Policy", ZETAOFFICE_CSP)
		}
		next()
	})

	app.use(
		express.static(buildDir, {
			setHeaders(res, filePath) {
				if (filePath.endsWith(".wasm")) {
					res.setHeader("Content-Type", "application/wasm")
				} else if (filePath.endsWith(".mjs") || filePath.endsWith(".js")) {
					res.setHeader("Content-Type", "application/javascript; charset=utf-8")
				}
			},
		}),
	)

	app.get("/{*splat}", (req, res, next) => {
		if (path.extname(req.path)) {
			next()
			return
		}
		const indexPath = path.join(buildDir, "index.html")
		if (fs.existsSync(indexPath)) {
			res.sendFile(indexPath)
		} else {
			res.status(404).send("index.html not found")
		}
	})

	return new Promise((resolve) => {
		const server = app.listen(port, "127.0.0.1", () => {
			const address = server.address()
			const boundPort = typeof address === "object" && address ? address.port : port
			console.log(`[devServer] Serving ${buildDir} at http://127.0.0.1:${boundPort} (COOP/COEP enabled)`)
			resolve({ server, port: boundPort, buildDir })
		})
	})
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const program = new Command()
	program
		.addOption(new Option("--app <app>", "app build directory to serve").choices(["mail", "calendar", "drive"]).default("mail"))
		.option("--port <port>", "port to listen on", "9001")
		.action(async (options) => {
			await startDevServer({
				appName: options.app,
				port: Number(options.port),
			})
		})
	await program.parseAsync(process.argv)
}
