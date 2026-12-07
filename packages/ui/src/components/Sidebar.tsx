import { For } from "solid-js";
import type { Folder, SyncState } from "@tuta/bridge";
import { useI18n } from "../i18n";

export interface SidebarProps {
  folders: Folder[];
  selectedFolderId: string;
  syncState: SyncState;
  onSelectFolder: (folderId: string) => void;
  onOpenLogin: () => void;
  onTriggerSync: () => void;
}

export function Sidebar(props: SidebarProps) {
  const { t, locale, setLocale, locales, folderDisplayName } = useI18n();

  const syncLabel = (state: SyncState): string => {
    switch (state.status) {
      case "idle":
        return t("online_label");
      case "syncing":
        return t("loading_msg");
      case "offline":
        return t("offline_label");
      case "backoff":
        return t("retry_action");
      case "error":
        return t("unknownError_msg");
    }
  };

  return (
    <aside class="pane-sidebar" aria-label={t("folderTitle_label")}>
      <div class="sidebar-header">
        <div class="brand-mark">
          <span class="brand-dot" aria-hidden="true" />
          <span>Tuta</span>
        </div>
        <span class="pill-badge" data-status={props.syncState.status}>
          {syncLabel(props.syncState)}
        </span>
      </div>

      <ul class="folder-list" role="listbox" aria-label={t("folderTitle_label")}>
        <For each={props.folders}>
          {(folder) => (
            <li>
              <button
                type="button"
                class="folder-btn"
                data-active={folder.id === props.selectedFolderId}
                onClick={() => props.onSelectFolder(folder.id)}
              >
                <span>{folderDisplayName(folder.folderType, folder.name)}</span>
                <span class="folder-counts">
                  {folder.unreadCount > 0 && (
                    <span class="unread-pill">{folder.unreadCount}</span>
                  )}
                  <span class="total-count">{folder.totalCount}</span>
                </span>
              </button>
            </li>
          )}
        </For>
      </ul>

      <div class="sidebar-locale">
        <label for="tuta-locale-select">{t("language_label")}</label>
        <select
          id="tuta-locale-select"
          value={locale()}
          onChange={(e) => setLocale(e.currentTarget.value)}
        >
          <For each={locales()}>
            {(code) => <option value={code}>{code.toUpperCase()}</option>}
          </For>
        </select>
      </div>

      <div class="sidebar-footer">
        <button type="button" class="action-btn" onClick={props.onOpenLogin}>
          {t("login_action")}
        </button>
        <button type="button" class="action-btn" onClick={props.onTriggerSync}>
          {t("refresh_action")}
        </button>
      </div>
    </aside>
  );
}
