import { Show, createSignal, onCleanup, onMount } from "solid-js";
import {
  createBackendBridge,
  isTauriEnvironment,
  type BackendBridge,
  type Folder,
  type MailSummary,
  type SyncState,
} from "@tuta/bridge";
import { LoginModal } from "./components/LoginModal";
import { MailViewer } from "./components/MailViewer";
import { Sidebar } from "./components/Sidebar";
import { VirtualizedMailList } from "./components/VirtualizedMailList";
import { I18nProvider } from "./i18n";

function MailShell(props: { bridge: BackendBridge }) {
  const [folders, setFolders] = createSignal<Folder[]>([]);
  const [selectedFolderId, setSelectedFolderId] = createSignal("inbox");
  const [selectedMail, setSelectedMail] = createSignal<MailSummary | null>(null);
  const [selectedMailId, setSelectedMailId] = createSignal<string | null>(null);
  const [syncState, setSyncState] = createSignal<SyncState>({ status: "idle" });
  const [refreshToken, setRefreshToken] = createSignal(0);
  const [mobilePane, setMobilePane] = createSignal<"folders" | "list" | "viewer">("list");
  const [showLogin, setShowLogin] = createSignal(false);

  const loadFolders = async () => {
    try {
      const next = await props.bridge.listFolders();
      setFolders(next);
      if (next.length > 0 && !next.some((f) => f.id === selectedFolderId())) {
        const inbox = next.find((f) => f.folderType === "inbox") ?? next[0]!;
        setSelectedFolderId(inbox.id);
      }
      return next;
    } catch (err) {
      console.error("listFolders failed", err);
      return [];
    }
  };

  onMount(() => {
    let unsubscribe: (() => void) | null = null;
    let disposed = false;

    void loadFolders().then((loaded) => {
      if (isTauriEnvironment() && loaded.length === 0) {
        setShowLogin(true);
      }
    });

    void props.bridge
      .subscribeUpdates((delta) => {
        switch (delta.kind) {
          case "syncStateChanged":
            setSyncState(delta.state);
            break;
          case "folderUpdated":
            void loadFolders();
            setRefreshToken((n) => n + 1);
            break;
          case "mailBodyReady":
            if (delta.mailId === selectedMailId()) {
              setRefreshToken((n) => n + 1);
            }
            break;
          case "mutationFlushed":
            void loadFolders();
            break;
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unsubscribe = fn;
        }
      })
      .catch((err) => {
        console.error("subscribeUpdates failed", err);
      });

    onCleanup(() => {
      disposed = true;
      unsubscribe?.();
    });
  });

  const handleSelectFolder = (folderId: string) => {
    setSelectedFolderId(folderId);
    setSelectedMail(null);
    setSelectedMailId(null);
    setMobilePane("list");
  };

  const handleSelectMail = (mail: MailSummary) => {
    setSelectedMail(mail);
    setSelectedMailId(mail.id);
    setMobilePane("viewer");
  };

  const handleSelectSearchHit = (mailId: string) => {
    setSelectedMail(null);
    setSelectedMailId(mailId);
    setMobilePane("viewer");
  };

  const handleLoginSuccess = () => {
    setShowLogin(false);
    void loadFolders();
    setRefreshToken((n) => n + 1);
  };

  const handleTriggerSync = () => {
    void props.bridge.triggerSync().catch((err) => {
      console.error("triggerSync failed", err);
    });
  };

  return (
    <>
      <main class="tuta-shell" data-mobile-pane={mobilePane()}>
        <Sidebar
          folders={folders()}
          selectedFolderId={selectedFolderId()}
          syncState={syncState()}
          onSelectFolder={handleSelectFolder}
          onOpenLogin={() => setShowLogin(true)}
          onTriggerSync={handleTriggerSync}
        />

        <VirtualizedMailList
          bridge={props.bridge}
          folderId={selectedFolderId()}
          selectedMailId={selectedMailId()}
          refreshToken={refreshToken()}
          onSelectMail={handleSelectMail}
          onSelectSearchHit={handleSelectSearchHit}
          onBackToFolders={() => setMobilePane("folders")}
        />

        <MailViewer
          bridge={props.bridge}
          selectedMail={selectedMail()}
          selectedMailId={selectedMailId()}
          onBackToList={() => setMobilePane("list")}
        />
      </main>

      <Show when={showLogin()}>
        <LoginModal
          bridge={props.bridge}
          onSuccess={handleLoginSuccess}
          onClose={() => setShowLogin(false)}
        />
      </Show>
    </>
  );
}

export function App() {
  const bridge = createBackendBridge();
  return (
    <I18nProvider bridge={bridge}>
      <MailShell bridge={bridge} />
    </I18nProvider>
  );
}
