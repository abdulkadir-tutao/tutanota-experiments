import {
  createContext,
  createEffect,
  createSignal,
  onMount,
  useContext,
  type Accessor,
  type ParentProps,
} from "solid-js";
import type { BackendBridge } from "@tuta/bridge";
import enBundle from "../../../src/ui/translations/en";

export interface I18nContextValue {
  locale: Accessor<string>;
  setLocale: (code: string) => void;
  locales: Accessor<string[]>;
  t: (key: string, params?: Record<string, string | number>) => string;
  folderDisplayName: (folderType: string, fallbackName: string) => string;
}

const I18nContext = createContext<I18nContextValue>();

const SYSTEM_FOLDER_KEYS: Record<string, string> = {
  inbox: "received_action",
  sent: "sent_label",
  drafts: "drafts_label",
  archive: "archive_label",
  trash: "trash_label",
  spam: "spam_label",
};

export function I18nProvider(
  props: ParentProps<{ bridge: BackendBridge; initialLocale?: string }>,
) {
  const [locale, setLocale] = createSignal(props.initialLocale ?? "en");
  const [locales, setLocales] = createSignal<string[]>(["de", "en", "es", "fr"]);
  const [messages, setMessages] = createSignal<Record<string, string>>(
    enBundle.keys as Record<string, string>,
  );

  onMount(() => {
    void props.bridge
      .listLocales()
      .then((available) => {
        if (available.length > 0) {
          setLocales(available);
        }
      })
      .catch((err) => {
        console.error("listLocales failed", err);
      });
  });

  createEffect(() => {
    const active = locale();
    let cancelled = false;
    void props.bridge
      .getTranslations(active)
      .then((loaded) => {
        if (!cancelled && Object.keys(loaded).length > 0) {
          setMessages(loaded);
        }
      })
      .catch((err) => {
        console.error("getTranslations failed", err);
      });
    return () => {
      cancelled = true;
    };
  });

  const t = (key: string, params?: Record<string, string | number>): string => {
    const template = messages()[key] ?? key;
    if (!params) {
      return template;
    }
    let out = template;
    for (const [paramKey, paramValue] of Object.entries(params)) {
      out = out.replaceAll(`{${paramKey}}`, String(paramValue));
    }
    return out;
  };

  const folderDisplayName = (folderType: string, fallbackName: string): string => {
    const key = SYSTEM_FOLDER_KEYS[folderType.toLowerCase()];
    if (key) {
      return t(key);
    }
    return fallbackName;
  };

  return (
    <I18nContext.Provider
      value={{
        locale,
        setLocale,
        locales,
        t,
        folderDisplayName,
      }}
    >
      {props.children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used inside <I18nProvider>");
  }
  return ctx;
}
