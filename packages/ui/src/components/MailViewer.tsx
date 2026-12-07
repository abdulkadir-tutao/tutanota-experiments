import { For, Show, createEffect, createSignal } from "solid-js";
import type {
  AttachmentMeta,
  BackendBridge,
  MailBody,
  MailSummary,
  OfflineMutation,
} from "@tuta/bridge";
import { useI18n } from "../i18n";

export interface MailViewerProps {
  bridge: BackendBridge;
  selectedMail: MailSummary | null;
  selectedMailId: string | null;
  onBackToList: () => void;
}

/**
 * Render the complete, untruncated sanitized HTML body with Tuta's warm paper canvas,
 * serif highlight blockquote styling, and strict zero-script CSP isolation.
 */
function buildIsolatedSrcdoc(sanitizedHtml: string): string {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src 'unsafe-inline'; img-src https: http: data: cid:;"
    />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        background: #FCF9F6;
        color: #221A14;
      }
      body {
        padding: 24px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        font-size: 14px;
        line-height: 1.65;
        word-break: break-word;
        overflow-wrap: anywhere;
      }
      p {
        margin: 0 0 12px;
      }
      blockquote {
        margin: 16px 0;
        padding: 8px 0 8px 16px;
        border-left: 3px solid #D93951;
        font-family: Georgia, "Times New Roman", Times, serif;
        font-style: italic;
        line-height: 1.7;
        color: #221A14;
        white-space: pre-wrap;
      }
      a { color: #8F4A4E; }
      pre, code {
        background: #F5EEEA;
        padding: 2px 6px;
        border-radius: 4px;
        font-family: ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
      }
    </style>
  </head>
  <body>${sanitizedHtml}</body>
</html>`;
}

export function MailViewer(props: MailViewerProps) {
  const { t, locale } = useI18n();
  const [body, setBody] = createSignal<MailBody | null>(null);
  const [loading, setLoading] = createSignal(false);

  createEffect(() => {
    const mailId = props.selectedMailId ?? props.selectedMail?.id ?? null;
    if (!mailId) {
      setBody(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    void props.bridge
      .getMailBody(mailId)
      .then((res) => {
        if (!cancelled) {
          setBody(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        console.error("getMailBody failed", err);
        if (!cancelled) {
          setBody(null);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  });

  const handleAction = (mutation: OfflineMutation) => {
    void props.bridge.enqueueMutation(mutation);
  };

  const handleDownloadAttachment = async (attachment: AttachmentMeta) => {
    const mailId = props.selectedMailId ?? props.selectedMail?.id;
    if (!mailId) {
      return;
    }
    const bytes = await props.bridge.getAttachmentBytes(mailId, attachment.id);
    const blob = new Blob([bytes], { type: attachment.mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = attachment.name;
    link.click();
    URL.revokeObjectURL(url);
  };

  const activeMailId = () => props.selectedMailId ?? props.selectedMail?.id ?? null;

  return (
    <article class="pane-viewer" aria-label={t("emails_label")}>
      <Show
        when={activeMailId()}
        fallback={
          <div class="viewer-empty">
            <strong>{t("noMail_msg")}</strong>
          </div>
        }
      >
        {(mailId) => (
          <>
            <header class="viewer-header">
              <div class="viewer-kicker-row">
                <Show when={props.selectedMail}>
                  {(mail) => (
                    <span class="viewer-kicker">
                      {mail().folderId} • {new Date(mail().timestampMs).toLocaleString(locale())}
                    </span>
                  )}
                </Show>
                <Show when={props.selectedMail && !props.selectedMail.isRead}>
                  <span class="pill-badge" data-accent="true">
                    {t("unread_label")}
                  </span>
                </Show>
              </div>

              <div class="viewer-subject-row">
                <div style={{ display: "flex", "align-items": "center", gap: "10px" }}>
                  <button
                    type="button"
                    class="mobile-back-btn"
                    onClick={props.onBackToList}
                  >
                    {t("back_action")}
                  </button>
                  <h1 class="viewer-subject">
                    {props.selectedMail?.subject ?? mailId()}
                  </h1>
                </div>

                <div class="viewer-actions">
                  <Show when={props.selectedMail}>
                    {(mail) => (
                      <button
                        type="button"
                        class="action-btn"
                        onClick={() =>
                          handleAction({
                            kind: "markRead",
                            mailId: mail().id,
                            isRead: !mail().isRead,
                          })
                        }
                      >
                        {mail().isRead ? t("markUnread_action") : t("markRead_action")}
                      </button>
                    )}
                  </Show>
                  <button
                    type="button"
                    class="action-btn"
                    onClick={() =>
                      handleAction({ kind: "archive", mailId: mailId() })
                    }
                  >
                    {t("archive_action")}
                  </button>
                  <button
                    type="button"
                    class="action-btn"
                    onClick={() =>
                      handleAction({ kind: "delete", mailId: mailId() })
                    }
                  >
                    {t("delete_action")}
                  </button>
                </div>
              </div>

              <Show when={props.selectedMail}>
                {(mail) => (
                  <div class="viewer-meta">
                    <span>
                      {t("from_label")}: <strong>{mail().senderName}</strong> &lt;
                      {mail().senderAddress}&gt;
                    </span>
                  </div>
                )}
              </Show>
            </header>

            <Show when={(body()?.attachments.length ?? 0) > 0}>
              <div class="attachment-bar" aria-label={t("attachment_label")}>
                <For each={body()?.attachments ?? []}>
                  {(att) => (
                    <button
                      type="button"
                      class="attachment-chip"
                      onClick={() => void handleDownloadAttachment(att)}
                    >
                      {att.name} ({Math.round(att.sizeBytes / 1024)} KB)
                    </button>
                  )}
                </For>
              </div>
            </Show>

            <Show
              when={!loading()}
              fallback={<div class="viewer-empty">{t("loading_msg")}</div>}
            >
              <Show
                when={body()}
                fallback={
                  <div class="viewer-empty">
                    <span>{t("noEntries_msg")}</span>
                    <Show when={props.selectedMail}>
                      {(mail) => <span>{mail().snippet}</span>}
                    </Show>
                  </div>
                }
              >
                {(mailBody) => (
                  <iframe
                    class="mail-iframe"
                    title={t("emails_label")}
                    sandbox=""
                    referrerpolicy="no-referrer"
                    srcdoc={buildIsolatedSrcdoc(mailBody().sanitizedHtml)}
                  />
                )}
              </Show>
            </Show>
          </>
        )}
      </Show>
    </article>
  );
}
