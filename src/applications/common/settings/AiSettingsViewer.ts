import m, { Children } from "mithril"
import stream from "mithril/stream"
import { debounce } from "@tutao/utils"
import type { McpServerStatus, McpToolInvocationLog } from "@tutao/native-bridge/generatedIpc/types"
import { DropDownSelector, DropDownSelectorAttrs } from "../../../ui/base/DropDownSelector.js"
import { Autocomplete, LegacyTextField, LegacyTextFieldAttrs, LegacyTextFieldType } from "../../../ui/base/LegacyTextField.js"
import { MessageBanner } from "../../../ui/base/MessageBanner.js"
import { BannerType, InfoBanner } from "../../../ui/base/InfoBanner.js"
import { Switch } from "../../../ui/base/Switch.js"
import { PrimaryButton, SecondaryButton } from "../../../ui/base/buttons/VariantButtons.js"
import { IconButton } from "../../../ui/base/IconButton.js"
import { ButtonSize } from "../../../ui/base/ButtonSize.js"
import { Icons } from "../../../ui/base/icons/Icons.js"
import { Card } from "../../../ui/base/Card.js"
import { TitledCard } from "../../../ui/TitledCard.js"
import { MenuTitle } from "../../../ui/titles/MenuTitle.js"
import { ColumnWidth, Table, TableLineAttrs } from "../../../ui/base/Table.js"
import { ExpanderButton, ExpanderPanel } from "../../../ui/base/Expander.js"
import { Dialog } from "../../../ui/base/Dialog.js"
import { theme } from "../../../ui/theme.js"
import { px } from "../../../ui/size.js"
import { copyToClipboard } from "../../../ui/utils/ClipboardUtils.js"
import { lang } from "../../../ui/utils/LanguageViewModel.js"
import { EntityUpdateData } from "../../../platform-kit/instance-pipeline/utils/EntityUpdateUtils"
import { locator } from "../api/main/CommonLocator.js"
import { createAiComposeProvider } from "../ai/AiComposeProviderImpl.js"
import { AI_PRESET_CONFIGS, AiComposeSettings, AiConnectionTestResult, AiProviderPreset } from "../ai/AiComposeTypes.js"
import { AiKeyStore, createAiKeyStore } from "../ai/AiKeyStore.js"
import { validateAiBaseUrl } from "../ai/AiUrlUtils.js"
import { MCP_PROMPT_CATALOG, MCP_RESOURCE_CATALOG, MCP_TOOL_CATALOG } from "../mcp/McpToolCatalog.js"
import { deviceConfig } from "../misc/DeviceConfig.js"
import { PasswordField } from "../misc/passwords/PasswordField.js"
import { UpdatableSettingsViewer } from "./Interfaces.js"

const PRESET_ORDER: readonly AiProviderPreset[] = ["local", "openai", "anthropic", "gemini", "custom"]

export class AiSettingsViewer implements UpdatableSettingsViewer {
	private settings: AiComposeSettings
	private apiKey: string = ""
	private hasStoredKey: boolean = false
	private isTesting: boolean = false
	private testResult: AiConnectionTestResult | null = null
	private statusNotice: string | null = null
	private testAbortController: AbortController | null = null
	private readonly keyStore: AiKeyStore
	private readonly debouncedPersistApiKey: (value: string) => void

	// Local MCP Server state (Desktop only)
	private mcpStatus: McpServerStatus = {
		enabled: false,
		running: false,
		port: null,
		url: null,
		lastError: null,
	}
	private mcpToken: string = ""
	private mcpTokenVisible: boolean = false
	private mcpLogs: readonly McpToolInvocationLog[] = []
	private mcpBusy: boolean = false
	private mcpFeedback: string | null = null
	private readonly toolsExpanded = stream<boolean>(false)
	private readonly logsExpanded = stream<boolean>(false)

	constructor(keyStore?: AiKeyStore) {
		this.keyStore = keyStore ?? createAiKeyStore()
		this.settings = deviceConfig.getAiComposeSettings()
		this.debouncedPersistApiKey = debounce(400, (value: string) => {
			void this.persistApiKey(value)
		})
	}

	oninit(): void {
		void this.loadStoredKey()
		void this.refreshMcpState()
	}

	onremove(): void {
		this.testAbortController?.abort()
		this.testAbortController = null
		this.toolsExpanded.end(true)
		this.logsExpanded.end(true)
	}

	private async loadStoredKey(): Promise<void> {
		try {
			const stored = await this.keyStore.getApiKey()
			if (stored) {
				this.apiKey = stored
				this.hasStoredKey = true
			} else {
				this.hasStoredKey = false
			}
		} catch {
			this.hasStoredKey = false
		}
		m.redraw()
	}

	private async persistApiKey(value: string): Promise<void> {
		const trimmed = value.trim()
		if (trimmed.length > 0) {
			await this.keyStore.setApiKey(trimmed)
			this.hasStoredKey = true
		} else {
			await this.keyStore.clearApiKey()
			this.hasStoredKey = false
		}
		m.redraw()
	}

	private updateSettings(patch: Partial<AiComposeSettings>): void {
		this.settings = {
			...this.settings,
			...patch,
		}
		deviceConfig.setAiComposeSettings(this.settings)
		this.testResult = null
		this.statusNotice = null
	}

	private handlePresetChanged(newPreset: AiProviderPreset): void {
		const meta = AI_PRESET_CONFIGS[newPreset]
		if (newPreset === "custom") {
			this.updateSettings({ preset: newPreset })
		} else {
			this.updateSettings({
				preset: newPreset,
				baseUrl: meta.defaultBaseUrl,
				modelId: meta.defaultModelId,
			})
		}
	}

	private async runTestConnection(): Promise<void> {
		if (this.isTesting) {
			return
		}
		this.isTesting = true
		this.testResult = null
		this.statusNotice = null
		m.redraw()

		this.testAbortController?.abort()
		const controller = new AbortController()
		this.testAbortController = controller

		try {
			await this.persistApiKey(this.apiKey)
			const provider = createAiComposeProvider(() => this.apiKey.trim() || null)
			this.testResult = await provider.testConnection(controller.signal)
		} catch (e) {
			this.testResult = {
				ok: false,
				error: e instanceof Error ? e.message : String(e),
			}
		} finally {
			if (this.testAbortController === controller) {
				this.testAbortController = null
			}
			this.isTesting = false
			m.redraw()
		}
	}

	private async clearCredentials(): Promise<void> {
		this.testAbortController?.abort()
		this.apiKey = ""
		this.hasStoredKey = false
		this.testResult = null
		await this.keyStore.clearApiKey()
		this.statusNotice = "Stored API key cleared from local device storage."
		m.redraw()
	}

	private async refreshMcpState(): Promise<void> {
		const mcpFacade = locator.mcpServerFacade
		if (!mcpFacade) {
			return
		}
		try {
			const [status, token, logs] = await Promise.all([mcpFacade.getStatus(), mcpFacade.getToken(), mcpFacade.getInvocationLogs()])
			this.mcpStatus = status
			this.mcpToken = token
			this.mcpLogs = logs
		} catch (e) {
			this.mcpStatus = {
				...this.mcpStatus,
				lastError: e instanceof Error ? e.message : String(e),
			}
		}
		m.redraw()
	}

	private async toggleMcpServer(enabled: boolean): Promise<void> {
		const mcpFacade = locator.mcpServerFacade
		if (!mcpFacade) {
			return
		}
		this.mcpBusy = true
		this.mcpFeedback = null
		m.redraw()
		try {
			this.mcpStatus = await mcpFacade.setEnabled(enabled)
			this.mcpToken = await mcpFacade.getToken()
			this.mcpLogs = await mcpFacade.getInvocationLogs()
		} catch (e) {
			this.mcpStatus = {
				...this.mcpStatus,
				enabled,
				running: false,
				lastError: e instanceof Error ? e.message : String(e),
			}
		} finally {
			this.mcpBusy = false
			m.redraw()
		}
	}

	private async regenerateMcpToken(): Promise<void> {
		const mcpFacade = locator.mcpServerFacade
		if (!mcpFacade) {
			return
		}
		this.mcpBusy = true
		this.mcpFeedback = null
		m.redraw()
		try {
			this.mcpToken = await mcpFacade.regenerateToken()
			this.mcpFeedback = "Bearer token rotated. Update your MCP client configuration."
		} finally {
			this.mcpBusy = false
			m.redraw()
		}
	}

	private async copyMcpText(value: string, feedbackMessage: string): Promise<void> {
		await copyToClipboard(value)
		this.mcpFeedback = feedbackMessage
		m.redraw()
	}

	private getMcpClientConfigJson(endpointUrl: string): string {
		return JSON.stringify(
			{
				mcpServers: {
					tuta: {
						url: endpointUrl,
						headers: {
							Authorization: `Bearer ${this.mcpToken}`,
						},
					},
				},
			},
			null,
			2,
		)
	}

	private showConfigPreviewDialog(clientConfigJson: string): void {
		Dialog.showActionDialog({
			title: lang.makeTranslation("mcpConfigPreview_title", "MCP Client Configuration"),
			child: () =>
				m(".flex.flex-column.gap-12", [
					m(
						".small",
						{ style: { color: theme.on_surface_variant } },
						"Paste this configuration into Claude Desktop, Cursor, or MCP Inspector while Tuta Desktop is unlocked:",
					),
					m(
						"pre.p-12.border-radius-8.scroll.selectable",
						{
							style: {
								backgroundColor: theme.surface_container,
								border: `1px solid ${theme.outline_variant}`,
								color: theme.on_surface,
								fontSize: px(12),
								maxHeight: "260px",
								margin: 0,
							},
						},
						clientConfigJson,
					),
				]),
			okActionTextId: lang.makeTranslation("copy_action", "Copy"),
			cancelActionTextId: "close_alt",
			okAction: (dialog: Dialog) => {
				void this.copyMcpText(clientConfigJson, "MCP client config JSON copied to clipboard.")
				dialog.close()
			},
		})
	}

	view(): Children {
		return m(
			".fill-absolute.scroll.plr-24.pt-16.pb-48.scrollbar-gutter-stable-or-fallback",
			{
				style: {
					backgroundColor: theme.surface_container,
				},
			},
			m(
				"",
				{
					style: {
						width: "100%",
						display: "flex",
						flexDirection: "column",
						gap: "16px",
					},
				},
				[this.renderHeaderBanner(), this.renderAiAssistantSection(), this.renderLocalMcpSection()],
			),
		)
	}

	private renderHeaderBanner(): Children {
		const urlValidation = validateAiBaseUrl(this.settings.baseUrl)
		const aiActive = this.settings.enabled && urlValidation.valid && this.settings.modelId.trim().length > 0
		const aiBadge = aiActive ? `Enabled • ${AI_PRESET_CONFIGS[this.settings.preset].label}` : this.settings.enabled ? "Incomplete configuration" : "Off"

		const hasMcp = locator.mcpServerFacade != null
		const mcpRunning = hasMcp && this.mcpStatus.running && this.mcpStatus.url != null
		const mcpBadge = !hasMcp ? "Desktop only" : mcpRunning ? `Running • :${this.mcpStatus.port}` : "Stopped"

		return m(
			TitledCard,
			{
				icon: Icons.Sparkle,
				iconOptions: { color: theme.primary },
				title: lang.makeTranslation("aiAndMcpHeader_title", "AI & MCP").text,
				subTitle:
					"Configure opt-in client-side AI Sparkle writing tools and the local loopback MCP server. Decryption keys stay on this device and data is only shared when you explicitly invoke an action.",
			},
			m(
				"",
				{
					style: {
						display: "flex",
						flexDirection: "row",
						flexWrap: "wrap",
						justifyContent: "center",
						alignItems: "center",
						gap: "8px",
						marginTop: "12px",
					},
				},
				[this.renderStatusPill("AI Sparkle", aiBadge, aiActive), this.renderStatusPill("Local MCP Server", mcpBadge, mcpRunning)],
			),
		)
	}

	private renderStatusPill(label: string, value: string, active: boolean): Children {
		return m(
			"",
			{
				style: {
					display: "inline-flex",
					alignItems: "center",
					gap: "8px",
					whiteSpace: "nowrap",
					padding: "4px 12px",
					borderRadius: "8px",
					backgroundColor: theme.surface,
					border: `1px solid ${theme.outline_variant}`,
				},
			},
			[
				m("span", {
					style: {
						width: "8px",
						height: "8px",
						borderRadius: "50%",
						backgroundColor: active ? theme.primary : theme.on_surface_variant,
						display: "inline-block",
						flexShrink: 0,
					},
				}),
				m("span.small.b", { style: { color: theme.on_surface } }, `${label}:`),
				m("span.small", { style: { color: active ? theme.primary : theme.on_surface_variant } }, value),
			],
		)
	}

	private renderAiAssistantSection(): Children {
		const urlValidation = validateAiBaseUrl(this.settings.baseUrl)
		const presetMeta = AI_PRESET_CONFIGS[this.settings.preset]
		const canTest = !this.isTesting && urlValidation.valid && this.settings.modelId.trim().length > 0

		const presetDropDownAttrs: DropDownSelectorAttrs<AiProviderPreset> = {
			label: lang.makeTranslation("aiProviderPreset_label", "Provider Preset"),
			items: PRESET_ORDER.map((preset) => ({
				name: AI_PRESET_CONFIGS[preset].label,
				value: preset,
			})),
			selectedValue: this.settings.preset,
			selectionChangedHandler: (value) => this.handlePresetChanged(value),
			dropdownWidth: 300,
		}

		const baseUrlAttrs: LegacyTextFieldAttrs = {
			label: lang.makeTranslation("aiBaseUrl_label", "Base URL"),
			value: this.settings.baseUrl,
			type: LegacyTextFieldType.Url,
			oninput: (value) => this.updateSettings({ baseUrl: value }),
			helpLabel: () => m(".small", "Only https:// endpoints or local loopback http://localhost / http://127.0.0.1 addresses are allowed."),
		}

		const modelIdAttrs: LegacyTextFieldAttrs = {
			label: lang.makeTranslation("aiModelId_label", "Model ID"),
			value: this.settings.modelId,
			oninput: (value) => this.updateSettings({ modelId: value }),
			helpLabel: () => m(".small", `Example: ${presetMeta.defaultModelId || "gpt-4o-mini"}`),
		}

		return m(".flex.flex-column.gap-8", [
			m(MenuTitle, { content: "AI Assistant (AI Sparkle)" }),
			m(Card, { style: { padding: px(16) } }, [
				m(".small.mb-12", { style: { color: theme.on_surface_variant } }, "Bring your own local or cloud LLM for Mail, Calendar, and Drive actions."),
				m(
					".mb-8",
					m(
						Switch,
						{
							checked: this.settings.enabled,
							onclick: (checked) => this.updateSettings({ enabled: checked }),
							ariaLabel: "Enable AI Sparkle Assistant",
							variant: "expanded",
						},
						m("span.b", "Enable AI Sparkle Assistant"),
					),
				),
				m("#ai-preset", m(DropDownSelector, presetDropDownAttrs)),
				m("#ai-base-url", m(LegacyTextField, baseUrlAttrs)),
				this.renderUrlValidationAndPrivacyBanner(urlValidation),
				m("#ai-api-key", [
					m(PasswordField, {
						label: lang.makeTranslation("aiApiKey_label", "API Key"),
						value: this.apiKey,
						autocompleteAs: Autocomplete.off,
						oninput: (value) => {
							this.apiKey = value
							this.testResult = null
							this.statusNotice = null
							this.debouncedPersistApiKey(value)
						},
						onblur: () => {
							void this.persistApiKey(this.apiKey)
						},
						helpLabel: () =>
							m(
								".small",
								presetMeta.requiresApiKey
									? "Stored locally using encrypted device storage. Never synced to Tuta."
									: "Optional for Local / Ollama endpoints. Stored locally using encrypted device storage.",
							),
					}),
				]),
				m("#ai-model-id", m(LegacyTextField, modelIdAttrs)),
				m(
					"",
					{
						style: {
							display: "flex",
							flexWrap: "wrap",
							gap: "12px",
							marginTop: "16px",
						},
					},
					[
						m(PrimaryButton, {
							label: lang.makeTranslation("aiTestConnection_action", this.isTesting ? "Testing..." : "Test Connection"),
							disabled: !canTest,
							width: "flex",
							onclick: () => {
								void this.runTestConnection()
							},
						}),
						m(SecondaryButton, {
							label: lang.makeTranslation("aiClearCredentials_action", "Clear Credentials"),
							disabled: !this.hasStoredKey && this.apiKey.length === 0,
							width: "flex",
							onclick: () => {
								void this.clearCredentials()
							},
						}),
					],
				),
				this.testResult
					? m(
							".mt-12",
							m(MessageBanner, {
								type: this.testResult.ok ? "success" : "error",
								translation: lang.makeTranslation("aiTestResult_msg", this.testResult.ok ? this.testResult.message : this.testResult.error),
							}),
						)
					: null,
				this.statusNotice
					? m(
							".mt-12",
							m(MessageBanner, {
								type: "base",
								translation: lang.makeTranslation("aiStatusNotice_msg", this.statusNotice),
							}),
						)
					: null,
			]),
		])
	}

	private renderLocalMcpSection(): Children {
		const mcpFacade = locator.mcpServerFacade
		if (!mcpFacade) {
			return m(".flex.flex-column.gap-8", [
				m(MenuTitle, { content: "Local MCP Server" }),
				m(InfoBanner, {
					message: () => "Local MCP Server is only available in Tuta Desktop so decrypted data stays strictly on loopback (127.0.0.1).",
					icon: Icons.InfoFilled,
					type: BannerType.SettingsInfo,
					buttons: [],
				}),
			])
		}

		const isRunning = this.mcpStatus.running && this.mcpStatus.url != null
		const endpointUrl = this.mcpStatus.url ?? `http://127.0.0.1:${this.mcpStatus.port ?? 38420}/mcp`
		const clientConfigJson = this.getMcpClientConfigJson(endpointUrl)

		const endpointFieldAttrs: LegacyTextFieldAttrs = {
			label: lang.makeTranslation("mcpEndpoint_label", "Loopback Endpoint"),
			value: isRunning ? endpointUrl : "Stopped (disabled)",
			isReadOnly: true,
			oninput: () => {},
			injectionsRight: () =>
				isRunning
					? m(IconButton, {
							label: lang.makeTranslation("mcpCopyUrl_action", "Copy URL"),
							icon: Icons.CopyOutline,
							size: ButtonSize.Compact,
							click: () => {
								void this.copyMcpText(endpointUrl, "MCP endpoint URL copied to clipboard.")
							},
						})
					: null,
		}

		return m(".flex.flex-column.gap-8", [
			m(MenuTitle, { content: "Local MCP Server" }),
			m(
				"#mcp-server-card",
				m(Card, { style: { padding: px(16) } }, [
					m(
						".small.mb-12",
						{ style: { color: theme.on_surface_variant } },
						"Expose decrypted Mail, Calendar, Contacts, and Drive tools over local Streamable HTTP (127.0.0.1 only) while Tuta Desktop is unlocked.",
					),
					m(
						".mb-8",
						m(
							Switch,
							{
								checked: this.mcpStatus.enabled,
								disabled: this.mcpBusy,
								onclick: (checked) => {
									void this.toggleMcpServer(checked)
								},
								ariaLabel: "Enable Local MCP Server",
								variant: "expanded",
							},
							m("span.b", "Enable Local MCP Server"),
						),
					),
					this.mcpStatus.lastError
						? m(
								".mb-8",
								m(MessageBanner, {
									type: "error",
									translation: lang.makeTranslation("mcpLastError_msg", this.mcpStatus.lastError),
								}),
							)
						: null,
					m(LegacyTextField, endpointFieldAttrs),
					this.renderBearerTokenField(),
					m(
						"",
						{
							style: {
								display: "flex",
								flexWrap: "wrap",
								gap: "12px",
								marginTop: "16px",
							},
						},
						[
							m(PrimaryButton, {
								label: lang.makeTranslation("mcpCopyClientConfig_action", "Copy Client Config"),
								disabled: this.mcpBusy || this.mcpToken.length === 0,
								width: "flex",
								onclick: () => {
									void this.copyMcpText(clientConfigJson, "MCP client config JSON copied to clipboard.")
								},
							}),
							m(SecondaryButton, {
								label: lang.makeTranslation("mcpPreviewClientConfig_action", "Preview Config"),
								disabled: this.mcpBusy || this.mcpToken.length === 0,
								width: "flex",
								onclick: () => this.showConfigPreviewDialog(clientConfigJson),
							}),
						],
					),
					this.mcpFeedback
						? m(
								".mt-12",
								m(MessageBanner, {
									type: "success",
									translation: lang.makeTranslation("mcpFeedback_msg", this.mcpFeedback),
								}),
							)
						: null,
					this.renderExposedToolsExpander(),
					this.renderResourcesAndPromptsSection(),
					this.renderActivityLogExpander(),
				]),
			),
		])
	}

	private renderBearerTokenField(): Children {
		const tokenDisplay = this.mcpToken.length === 0 ? "—" : this.mcpTokenVisible ? this.mcpToken : "•".repeat(32)
		return m(
			"#mcp-bearer-token",
			{
				style: {
					marginTop: "16px",
				},
			},
			[
				m(
					"",
					{
						style: {
							fontSize: px(12),
							color: theme.on_surface_variant,
							marginBottom: "4px",
						},
					},
					"Bearer Token",
				),
				m(
					"",
					{
						style: {
							display: "flex",
							alignItems: "center",
							gap: "8px",
							minHeight: "36px",
							paddingBottom: "4px",
							borderBottom: `1px solid ${theme.outline_variant}`,
						},
					},
					[
						m(
							"span",
							{
								title: this.mcpTokenVisible ? this.mcpToken : undefined,
								style: {
									flex: "1 1 auto",
									minWidth: 0,
									whiteSpace: "nowrap",
									overflow: "hidden",
									textOverflow: "ellipsis",
									fontFamily: this.mcpTokenVisible ? "monospace" : "inherit",
									fontSize: px(14),
									color: theme.on_surface,
									userSelect: this.mcpTokenVisible ? "text" : "none",
								},
							},
							tokenDisplay,
						),
						m(
							"",
							{
								style: {
									display: "flex",
									alignItems: "center",
									flexShrink: 0,
									gap: "4px",
								},
							},
							[
								m(IconButton, {
									label: lang.makeTranslation("mcpRevealToken_action", this.mcpTokenVisible ? "Hide token" : "Reveal token"),
									icon: this.mcpTokenVisible ? Icons.EyeCrossedFilled : Icons.EyeFilled,
									size: ButtonSize.Compact,
									click: () => {
										this.mcpTokenVisible = !this.mcpTokenVisible
									},
								}),
								m(IconButton, {
									label: lang.makeTranslation("mcpCopyToken_action", "Copy Token"),
									icon: Icons.CopyOutline,
									size: ButtonSize.Compact,
									click: () => {
										void this.copyMcpText(this.mcpToken, "Bearer token copied to clipboard.")
									},
								}),
								m(IconButton, {
									label: lang.makeTranslation("mcpRegenerateToken_action", "Regenerate Token"),
									icon: Icons.Refresh,
									size: ButtonSize.Compact,
									click: () => {
										void this.regenerateMcpToken()
									},
								}),
							],
						),
					],
				),
				m(
					"",
					{
						style: {
							marginTop: "6px",
							fontSize: px(12),
							color: theme.on_surface_variant,
						},
					},
					"Encrypted locally with your OS keychain via Electron safeStorage.",
				),
			],
		)
	}

	private renderExposedToolsExpander(): Children {
		return m(
			"",
			{
				style: {
					marginTop: "16px",
					paddingTop: "16px",
					borderTop: `1px solid ${theme.outline_variant}`,
				},
			},
			[
				m(
					"",
					{
						style: {
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							width: "100%",
							gap: "12px",
						},
					},
					[
						m("span.b", { style: { color: theme.on_surface } }, `Exposed Tools (${MCP_TOOL_CATALOG.length})`),
						m(ExpanderButton, {
							label: lang.makeTranslation("mcpToggleTools_action", this.toolsExpanded() ? "Hide tools" : "Show tools"),
							expanded: this.toolsExpanded(),
							onExpandedChange: (val) => this.toolsExpanded(val),
						}),
					],
				),
				m(
					ExpanderPanel,
					{ expanded: this.toolsExpanded() },
					m(
						"table",
						{
							style: {
								width: "100%",
								borderCollapse: "collapse",
								tableLayout: "auto",
								marginTop: "8px",
							},
						},
						[
							m(
								"thead",
								m(
									"tr",
									{
										style: {
											borderBottom: `1px solid ${theme.outline_variant}`,
										},
									},
									[
										m(
											"th",
											{
												style: {
													textAlign: "left",
													padding: "8px 16px 8px 0",
													fontSize: px(12),
													fontWeight: 600,
													color: theme.on_surface_variant,
													whiteSpace: "nowrap",
												},
											},
											"Tool",
										),
										m(
											"th",
											{
												style: {
													textAlign: "left",
													padding: "8px 16px 8px 0",
													fontSize: px(12),
													fontWeight: 600,
													color: theme.on_surface_variant,
												},
											},
											"Description",
										),
										m(
											"th",
											{
												style: {
													textAlign: "right",
													padding: "8px 0",
													fontSize: px(12),
													fontWeight: 600,
													color: theme.on_surface_variant,
													whiteSpace: "nowrap",
												},
											},
											"Access",
										),
									],
								),
							),
							m(
								"tbody",
								MCP_TOOL_CATALOG.map((tool, index) => {
									const isLast = index === MCP_TOOL_CATALOG.length - 1
									const isReadOnly = tool.mode === "read"
									const badgeLabel = tool.mode === "read" ? "Read-only" : tool.mode === "organize" ? "Organize" : "Draft / Create"
									return m(
										"tr",
										{
											style: {
												borderBottom: isLast ? "none" : `1px solid ${theme.outline_variant}`,
											},
										},
										[
											m(
												"td",
												{
													style: {
														minWidth: "220px",
														whiteSpace: "nowrap",
														verticalAlign: "top",
														padding: "10px 16px 10px 0",
													},
												},
												[
													m(
														"div",
														{
															style: {
																fontFamily: "monospace",
																fontWeight: 600,
																fontSize: px(13),
																color: theme.on_surface,
															},
														},
														tool.name,
													),
													m(
														"div",
														{
															style: {
																fontSize: px(11),
																color: theme.on_surface_variant,
																marginTop: "2px",
															},
														},
														tool.category,
													),
												],
											),
											m(
												"td",
												{
													style: {
														width: "100%",
														whiteSpace: "normal",
														lineHeight: "1.45",
														fontSize: px(13),
														color: theme.on_surface,
														verticalAlign: "top",
														padding: "10px 16px 10px 0",
													},
												},
												tool.description,
											),
											m(
												"td",
												{
													style: {
														whiteSpace: "nowrap",
														verticalAlign: "top",
														textAlign: "right",
														padding: "10px 0",
													},
												},
												m(
													"span",
													{
														style: {
															display: "inline-block",
															padding: "2px 10px",
															borderRadius: "999px",
															fontSize: px(11),
															fontWeight: 600,
															whiteSpace: "nowrap",
															backgroundColor: isReadOnly
																? theme.surface_container_high
																: tool.mode === "organize"
																	? theme.primary_container
																	: theme.secondary_container,
															color: isReadOnly
																? theme.on_surface_variant
																: tool.mode === "organize"
																	? theme.on_primary_container
																	: theme.on_secondary_container,
															border: `1px solid ${theme.outline_variant}`,
														},
													},
													badgeLabel,
												),
											),
										],
									)
								}),
							),
						],
					),
				),
			],
		)
	}

	private renderResourcesAndPromptsSection(): Children {
		return m(
			"",
			{
				style: {
					marginTop: "16px",
					paddingTop: "16px",
					borderTop: `1px solid ${theme.outline_variant}`,
					display: "grid",
					gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
					gap: "16px",
				},
			},
			[
				m(
					"",
					{
						style: {
							padding: "12px",
							borderRadius: "8px",
							backgroundColor: theme.surface_container_high,
							border: `1px solid ${theme.outline_variant}`,
						},
					},
					[
						m(".b.mb-8", { style: { color: theme.on_surface, fontSize: px(13) } }, `Resources (${MCP_RESOURCE_CATALOG.length})`),
						MCP_RESOURCE_CATALOG.map((res) =>
							m(".mb-8", [
								m(
									"div",
									{
										style: {
											fontFamily: "monospace",
											fontSize: px(12),
											fontWeight: 600,
											color: theme.primary,
										},
									},
									res.uri,
								),
								m(
									"div",
									{
										style: {
											fontSize: px(12),
											color: theme.on_surface_variant,
										},
									},
									res.description,
								),
							]),
						),
					],
				),
				m(
					"",
					{
						style: {
							padding: "12px",
							borderRadius: "8px",
							backgroundColor: theme.surface_container_high,
							border: `1px solid ${theme.outline_variant}`,
						},
					},
					[
						m(".b.mb-8", { style: { color: theme.on_surface, fontSize: px(13) } }, `Prompts (${MCP_PROMPT_CATALOG.length})`),
						MCP_PROMPT_CATALOG.map((prompt) =>
							m(".mb-8", [
								m(
									"div",
									{
										style: {
											display: "flex",
											alignItems: "center",
											justifyContent: "space-between",
											gap: "8px",
										},
									},
									[
										m(
											"span",
											{
												style: {
													fontFamily: "monospace",
													fontSize: px(12),
													fontWeight: 600,
													color: theme.on_surface,
												},
											},
											prompt.name,
										),
										m(
											"span",
											{
												style: {
													fontSize: px(11),
													color: theme.on_surface_variant,
												},
											},
											prompt.argsSummary,
										),
									],
								),
								m(
									"div",
									{
										style: {
											fontSize: px(12),
											color: theme.on_surface_variant,
										},
									},
									prompt.description,
								),
							]),
						),
					],
				),
			],
		)
	}

	private renderActivityLogExpander(): Children {
		const logLines: TableLineAttrs[] = this.mcpLogs.map((entry) => ({
			cells: () => [
				{
					main: new Date(entry.timestamp).toLocaleTimeString(),
				},
				{
					main: entry.toolName,
					info: entry.errorSummary ? [entry.errorSummary] : undefined,
				},
				{
					main: entry.status === "success" ? "Success" : "Error",
				},
			],
		}))

		return m(
			"",
			{
				style: {
					marginTop: "16px",
					paddingTop: "16px",
					borderTop: `1px solid ${theme.outline_variant}`,
				},
			},
			[
				m(
					"",
					{
						style: {
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							width: "100%",
							gap: "12px",
						},
					},
					[
						m("span.b", { style: { color: theme.on_surface } }, `Recent Activity Log (${this.mcpLogs.length}/50)`),
						m(
							"",
							{
								style: {
									display: "flex",
									alignItems: "center",
									gap: "8px",
									flexShrink: 0,
								},
							},
							[
								m(IconButton, {
									label: lang.makeTranslation("mcpRefreshLogs_action", "Refresh"),
									icon: Icons.Refresh,
									size: ButtonSize.Compact,
									click: () => {
										void this.refreshMcpState()
									},
								}),
								m(ExpanderButton, {
									label: lang.makeTranslation("mcpToggleLogs_action", this.logsExpanded() ? "Hide logs" : "Show logs"),
									expanded: this.logsExpanded(),
									onExpandedChange: (val) => this.logsExpanded(val),
								}),
							],
						),
					],
				),
				m(
					ExpanderPanel,
					{ expanded: this.logsExpanded() },
					m(
						".mt-8",
						this.mcpLogs.length === 0
							? m(InfoBanner, {
									message: () => "No MCP tool calls have been recorded during this session.",
									icon: Icons.InfoFilled,
									type: BannerType.SettingsInfo,
									buttons: [],
								})
							: m(Table, {
									columnHeading: [
										lang.makeTranslation("mcpTimeCol_label", "Time"),
										lang.makeTranslation("mcpToolNameCol_label", "Tool"),
										lang.makeTranslation("mcpStatusCol_label", "Status"),
									],
									columnWidths: [ColumnWidth.Small, ColumnWidth.Largest, ColumnWidth.Small],
									showActionButtonColumn: false,
									lines: logLines,
								}),
					),
				),
			],
		)
	}

	private renderUrlValidationAndPrivacyBanner(urlValidation: ReturnType<typeof validateAiBaseUrl>): Children {
		if (!urlValidation.valid) {
			if (this.settings.baseUrl.trim() === "") {
				return null
			}
			return m(
				".mt-8",
				m(MessageBanner, {
					type: "error",
					translation: lang.makeTranslation("aiUrlValidationError_msg", urlValidation.error),
				}),
			)
		}

		if (!urlValidation.isLoopback) {
			return m(
				".mt-8",
				m(MessageBanner, {
					type: "warning",
					translation: lang.makeTranslation(
						"aiExternalPrivacyWarning_msg",
						`Privacy warning: Content from explicit AI actions will be sent directly to ${urlValidation.hostname}. External AI requests bypass Tuta encryption and are governed by that provider's privacy policy.`,
					),
				}),
			)
		}

		return null
	}

	onEntityUpdatesReceived(_updates: ReadonlyArray<EntityUpdateData>): Promise<void> {
		return Promise.resolve()
	}
}
