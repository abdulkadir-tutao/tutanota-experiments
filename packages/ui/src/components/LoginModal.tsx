import { Show, createSignal } from "solid-js";
import type { BackendBridge } from "@tuta/bridge";
import { useI18n } from "../i18n";

export interface LoginModalProps {
  bridge: BackendBridge;
  onSuccess: (userId: string) => void;
  onClose: () => void;
}

export function LoginModal(props: LoginModalProps) {
  const { t } = useI18n();
  const [baseUrl, setBaseUrl] = createSignal("https://app.tuta.com");
  const [mailAddress, setMailAddress] = createSignal("");
  const [passphrase, setPassphrase] = createSignal("");
  const [submitting, setSubmitting] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const handleSubmit = async (event: Event) => {
    event.preventDefault();
    const email = mailAddress().trim();
    const pass = passphrase();
    const server = baseUrl().trim() || "https://app.tuta.com";

    if (!email || !pass) {
      setError(t("loginCredentials_label"));
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const userId = await props.bridge.login(server, email, pass);
      setPassphrase("");
      props.onSuccess(userId);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("unknownError_msg"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="tuta-login-title">
      <form class="login-card" onSubmit={(e) => void handleSubmit(e)}>
        <div class="login-header">
          <h2 id="tuta-login-title">{t("login_label")}</h2>
          <button
            type="button"
            class="icon-btn"
            onClick={props.onClose}
            disabled={submitting()}
          >
            {t("close_alt")}
          </button>
        </div>

        <label class="login-field">
          <span>{t("url_label")}</span>
          <input
            type="url"
            value={baseUrl()}
            onInput={(e) => setBaseUrl(e.currentTarget.value)}
            required
          />
        </label>

        <label class="login-field">
          <span>{t("mailAddress_label")}</span>
          <input
            type="email"
            value={mailAddress()}
            onInput={(e) => setMailAddress(e.currentTarget.value)}
            autocomplete="username"
            required
          />
        </label>

        <label class="login-field">
          <span>{t("passphrase_label")}</span>
          <input
            type="password"
            value={passphrase()}
            onInput={(e) => setPassphrase(e.currentTarget.value)}
            autocomplete="current-password"
            required
          />
        </label>

        <Show when={error()}>
          {(msg) => <div class="login-error">{msg()}</div>}
        </Show>

        <div class="login-actions">
          <button type="submit" class="primary-btn" disabled={submitting()}>
            {submitting() ? t("loading_msg") : t("login_action")}
          </button>
        </div>
      </form>
    </div>
  );
}
