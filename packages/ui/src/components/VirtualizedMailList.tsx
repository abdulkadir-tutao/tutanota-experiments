import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import type {
  BackendBridge,
  MailSortOrder,
  MailSummary,
  OfflineMutation,
  SearchHit,
} from "@tuta/bridge";
import { useI18n } from "../i18n";

/* Matches Tuta component_size.list_row_height = 68px */
const ROW_HEIGHT = 68;
const OVERSCAN = 6;

export interface VirtualizedMailListProps {
  bridge: BackendBridge;
  folderId: string;
  selectedMailId: string | null;
  refreshToken: number;
  onSelectMail: (mail: MailSummary) => void;
  onSelectSearchHit: (mailId: string) => void;
  onBackToFolders: () => void;
}

function formatTimestamp(tsMs: number, localeCode: string): string {
  const date = new Date(tsMs);
  return date.toLocaleDateString(localeCode, {
    month: "short",
    day: "numeric",
  });
}

export function VirtualizedMailList(props: VirtualizedMailListProps) {
  const { t, locale } = useI18n();

  let scrollEl: HTMLDivElement | undefined;
  let rafId: number | null = null;
  let fetchSeq = 0;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  const [scrollTop, setScrollTop] = createSignal(0);
  const [viewportHeight, setViewportHeight] = createSignal(640);
  const [sortOrder, setSortOrder] = createSignal<MailSortOrder>("dateDesc");
  const [totalCount, setTotalCount] = createSignal(0);
  const [windowOffset, setWindowOffset] = createSignal(0);
  const [windowItems, setWindowItems] = createSignal<MailSummary[]>([]);
  const [sliceMs, setSliceMs] = createSignal<number | null>(null);

  const [searchQuery, setSearchQuery] = createSignal("");
  const [searchHits, setSearchHits] = createSignal<SearchHit[] | null>(null);
  const [searchTotalHits, setSearchTotalHits] = createSignal(0);
  const [searchElapsedMs, setSearchElapsedMs] = createSignal<number | null>(null);

  const visibleRange = createMemo(() => {
    const startIdx = Math.max(0, Math.floor(scrollTop() / ROW_HEIGHT) - OVERSCAN);
    const visibleCount = Math.ceil(viewportHeight() / ROW_HEIGHT) + OVERSCAN * 2;
    const limit = Math.max(20, visibleCount);
    return { startIdx, limit };
  });

  const isSearching = createMemo(() => searchQuery().trim().length > 0);

  createEffect(() => {
    const _folder = props.folderId;
    setScrollTop(0);
    if (scrollEl) {
      scrollEl.scrollTop = 0;
    }
  });

  createEffect(() => {
    if (isSearching()) {
      return;
    }
    const folderId = props.folderId;
    const sort = sortOrder();
    const _refresh = props.refreshToken;
    const { startIdx, limit } = visibleRange();
    const seq = ++fetchSeq;
    const started = performance.now();

    void props.bridge
      .getMailSlice(folderId, startIdx, limit, sort)
      .then((slice) => {
        if (seq !== fetchSeq) {
          return;
        }
        setTotalCount(slice.totalCount);
        setWindowOffset(slice.offset);
        setWindowItems(slice.items);
        setSliceMs(Number((performance.now() - started).toFixed(2)));
      })
      .catch((err) => {
        console.error("getMailSlice failed", err);
      });
  });

  createEffect(() => {
    const q = searchQuery().trim();
    const folderId = props.folderId;

    if (searchTimer !== undefined) {
      clearTimeout(searchTimer);
    }

    if (!q) {
      setSearchHits(null);
      setSearchTotalHits(0);
      setSearchElapsedMs(null);
      return;
    }

    searchTimer = setTimeout(() => {
      void props.bridge
        .searchMails({
          query: q,
          folderId,
          limit: 50,
          offset: 0,
        })
        .then((res) => {
          setSearchHits(res.hits);
          setSearchTotalHits(res.totalHits);
          setSearchElapsedMs(res.elapsedMs);
        })
        .catch((err) => {
          console.error("searchMails failed", err);
        });
    }, 90);
  });

  onMount(() => {
    if (!scrollEl) {
      return;
    }
    setViewportHeight(scrollEl.clientHeight || 640);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportHeight(entry.contentRect.height || 640);
      }
    });
    observer.observe(scrollEl);
    onCleanup(() => observer.disconnect());
  });

  onCleanup(() => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
    }
    if (searchTimer !== undefined) {
      clearTimeout(searchTimer);
    }
  });

  const handleScroll = () => {
    if (rafId !== null) {
      return;
    }
    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (scrollEl) {
        setScrollTop(scrollEl.scrollTop);
      }
    });
  };

  const triggerMutation = (event: MouseEvent, mutation: OfflineMutation) => {
    event.stopPropagation();
    void props.bridge.enqueueMutation(mutation);
  };

  return (
    <section class="pane-list" aria-label={t("emails_label")}>
      <div class="list-toolbar">
        <div class="list-toolbar-row">
          <button
            type="button"
            class="mobile-back-btn"
            onClick={props.onBackToFolders}
          >
            {t("folderTitle_label")}
          </button>
          <input
            type="search"
            class="search-input"
            placeholder={t("searchEmails_placeholder")}
            value={searchQuery()}
            onInput={(e) => setSearchQuery(e.currentTarget.value)}
            aria-label={t("search_label")}
          />
          <select
            class="sort-select"
            value={sortOrder()}
            onChange={(e) => setSortOrder(e.currentTarget.value as MailSortOrder)}
            aria-label={t("sortBy_label")}
          >
            <option value="dateDesc">{t("date_label")} ↓</option>
            <option value="dateAsc">{t("date_label")} ↑</option>
            <option value="senderAsc">{t("sender_label")}</option>
            <option value="subjectAsc">{t("subject_label")}</option>
          </select>
        </div>

        <div class="list-meta-bar">
          <Show
            when={isSearching()}
            fallback={
              <>
                <span>
                  {totalCount().toLocaleString(locale())} {t("emails_label")}
                </span>
                <Show when={sliceMs() !== null}>
                  <span class="pill-badge">{sliceMs()} ms</span>
                </Show>
              </>
            }
          >
            <span>
              {searchTotalHits().toLocaleString(locale())} {t("searchResult_label")}
            </span>
            <Show when={searchElapsedMs() !== null}>
              <span class="pill-badge">{searchElapsedMs()} ms</span>
            </Show>
          </Show>
        </div>
      </div>

      <Show
        when={!isSearching()}
        fallback={
          <div class="virtual-scroll-container" role="list" aria-label={t("searchResult_label")}>
            <div
              class="virtual-spacer"
              style={{ height: `${(searchHits()?.length ?? 0) * ROW_HEIGHT}px` }}
            >
              <For each={searchHits() ?? []}>
                {(hit, index) => (
                  <div
                    role="listitem"
                    class="mail-row"
                    data-selected={hit.mailId === props.selectedMailId}
                    style={{
                      transform: `translate3d(0, ${index() * ROW_HEIGHT}px, 0)`,
                    }}
                    onClick={() => props.onSelectSearchHit(hit.mailId)}
                  >
                    <div class="mail-row-top">
                      <span class="mail-sender">{hit.mailId}</span>
                      <span class="mail-time">{hit.folderId}</span>
                    </div>
                    <div class="mail-snippet">{hit.snippet}</div>
                  </div>
                )}
              </For>
            </div>
          </div>
        }
      >
        <div
          ref={scrollEl}
          class="virtual-scroll-container"
          onScroll={handleScroll}
          role="list"
          aria-label={t("emails_label")}
        >
          <div
            class="virtual-spacer"
            style={{ height: `${totalCount() * ROW_HEIGHT}px` }}
          >
            <For each={windowItems()}>
              {(mail, index) => {
                const absoluteIndex = () => windowOffset() + index();
                return (
                  <div
                    role="listitem"
                    class="mail-row"
                    data-unread={!mail.isRead}
                    data-selected={mail.id === props.selectedMailId}
                    style={{
                      transform: `translate3d(0, ${absoluteIndex() * ROW_HEIGHT}px, 0)`,
                    }}
                    onClick={() => props.onSelectMail(mail)}
                  >
                    <div class="mail-row-top">
                      <span class="mail-sender">
                        <Show when={!mail.isRead}>
                          <span class="unread-dot" aria-label={t("unread_label")} />
                        </Show>
                        <span>{mail.senderName}</span>
                      </span>
                      <span class="mail-time">
                        {formatTimestamp(mail.timestampMs, locale())}
                      </span>
                    </div>

                    <div class="mail-subject">{mail.subject}</div>

                    <div class="mail-row-bottom">
                      <span class="mail-snippet">{mail.snippet}</span>
                      <div class="row-actions">
                        <button
                          type="button"
                          class="icon-btn"
                          onClick={(e) =>
                            triggerMutation(e, {
                              kind: "markRead",
                              mailId: mail.id,
                              isRead: !mail.isRead,
                            })
                          }
                        >
                          {mail.isRead ? t("markUnread_action") : t("markRead_action")}
                        </button>
                        <button
                          type="button"
                          class="icon-btn"
                          onClick={(e) =>
                            triggerMutation(e, {
                              kind: "archive",
                              mailId: mail.id,
                            })
                          }
                        >
                          {t("archive_action")}
                        </button>
                        <button
                          type="button"
                          class="icon-btn"
                          onClick={(e) =>
                            triggerMutation(e, {
                              kind: "delete",
                              mailId: mail.id,
                            })
                          }
                        >
                          {t("delete_action")}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }}
            </For>
          </div>
        </div>
      </Show>
    </section>
  );
}
