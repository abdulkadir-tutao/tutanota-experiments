import fs from "node:fs/promises"
import fsSync from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { fileURLToPath } from "node:url"

const pluginDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(pluginDir, "..")

const OFFICE_CSS_MARKERS = [
	"/node_modules/@univerjs/",
	"/node_modules/@tiptap/",
	"/node_modules/prosemirror-",
	"/node_modules/@pptx-editor.dev/",
	"/src/applications/drive-app/drive/editor/",
]

function normalizeSlashes(id) {
	return id.replace(/\\/g, "/")
}

function isOfficeCssModule(id) {
	const cleanId = normalizeSlashes(id.split("?")[0])
	if (!cleanId.endsWith(".css")) return false
	return OFFICE_CSS_MARKERS.some((marker) => cleanId.includes(marker))
}

/**
 * Strips external http(s) @import rules and url(...) references so CSS stays strictly compliant with CSP.
 */
function sanitizeCssForCsp(css) {
	return css
		.replace(/@import\s+(?:url\(\s*)?["']?https?:\/\/[^"')\s;]+["']?\s*\)?[^;]*;/gi, "")
		.replace(/url\(\s*["']?https?:\/\/[^"')\s]+["']?\s*\)/gi, "none")
}

/**
 * Rollup and Rolldown plugin that turns imported editor CSS files into lazy, deduplicated
 * runtime <style> injectors so zero editor CSS loads at app startup and no external assets are referenced.
 */
export function officeCssPlugin() {
	return {
		name: "office-css-injector",
		resolveId(source, importer) {
			if (importer && normalizeSlashes(importer).includes("/node_modules/") && source === "unicount") {
				return path.join(repoRoot, "node_modules/unicount/index.js")
			}
			return null
		},
		async load(id) {
			if (!isOfficeCssModule(id)) return null
			const cleanPath = id.split("?")[0]
			const rawCss = await fs.readFile(cleanPath, "utf-8")
			const sanitizedCss = sanitizeCssForCsp(rawCss)
			const styleId = crypto.createHash("sha256").update(cleanPath).digest("hex").slice(0, 12)
			const code = `const cssText = ${JSON.stringify(sanitizedCss)};
if (typeof document !== "undefined") {
	const styleId = ${JSON.stringify(styleId)};
	if (!document.querySelector('style[data-drive-office-css="' + styleId + '"]')) {
		const style = document.createElement("style");
		style.setAttribute("data-drive-office-css", styleId);
		style.textContent = cssText;
		document.head.appendChild(style);
	}
}
export default cssText;
`
			return { code, moduleSideEffects: true, moduleType: "js" }
		},
	}
}

/**
 * Copies static runtime assets required by the Drive office editors (such as HarfBuzz WASM)
 * into the target build output directory.
 */
export async function copyOfficeAssets(projectRoot, buildDir) {
	const harfbuzzSrc = path.join(projectRoot, "node_modules/@pptx-editor.dev/core/dist/harfbuzz.wasm")
	if (!fsSync.existsSync(harfbuzzSrc)) {
		throw new Error(`Missing harfbuzz.wasm at ${harfbuzzSrc}`)
	}
	await fs.mkdir(buildDir, { recursive: true })
	await fs.copyFile(harfbuzzSrc, path.join(buildDir, "harfbuzz.wasm"))
}
