use std::collections::{BTreeSet, HashMap};

use serde::Deserialize;

use crate::error::{CoreError, CoreResult};

const EN_TS: &str = include_str!("../../../src/ui/translations/en.ts");
const DE_TS: &str = include_str!("../../../src/ui/translations/de.ts");
const FR_TS: &str = include_str!("../../../src/ui/translations/fr.ts");
const ES_TS: &str = include_str!("../../../src/ui/translations/es.ts");

/// Parsed Tuta translation bundle matching `src/ui/translations/*.ts`.
#[derive(Debug, Clone, Deserialize)]
pub struct LocaleBundle {
    pub code: String,
    pub keys: HashMap<String, String>,
}

/// Translation catalog backed directly by Tuta's existing `src/ui/translations/*.ts` files.
#[derive(Debug, Clone)]
pub struct I18nCatalog {
    locale: String,
    active: HashMap<String, String>,
    fallback: HashMap<String, String>,
}

/// Parse one of Tuta's `src/ui/translations/*.ts` source files into a [`LocaleBundle`].
pub fn parse_tuta_translation_ts(source: &str) -> CoreResult<LocaleBundle> {
    let mut trimmed = source.trim();
    loop {
        if let Some(rest) = trimmed.strip_prefix("//") {
            match rest.find('\n') {
                Some(idx) => trimmed = rest[idx + 1..].trim_start(),
                None => trimmed = "",
            }
        } else {
            break;
        }
    }

    let json_body = trimmed
        .strip_prefix("export default")
        .map(str::trim)
        .unwrap_or(trimmed)
        .trim_end_matches(';')
        .trim();

    serde_json::from_str::<LocaleBundle>(json_body)
        .map_err(|err| CoreError::Serialization(format!("invalid translation file: {err}")))
}

fn embedded_source(locale: &str) -> Option<&'static str> {
    match locale {
        "en" => Some(EN_TS),
        "de" => Some(DE_TS),
        "fr" => Some(FR_TS),
        "es" => Some(ES_TS),
        _ => None,
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn read_locale_from_disk(locale: &str) -> Option<String> {
    if !locale
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return None;
    }

    let filename = format!("{locale}.ts");
    let candidates = [
        std::path::PathBuf::from("src/ui/translations").join(&filename),
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../src/ui/translations")
            .join(&filename),
    ];

    for path in candidates {
        if let Ok(content) = std::fs::read_to_string(&path) {
            return Some(content);
        }
    }
    None
}

impl I18nCatalog {
    /// Load translations for `locale`, always retaining `en` as the fallback catalog.
    pub fn load(locale: &str) -> CoreResult<Self> {
        let fallback_bundle = parse_tuta_translation_ts(EN_TS)?;
        let normalized = locale.trim().to_ascii_lowercase();

        if normalized.is_empty() || normalized == "en" {
            return Ok(Self {
                locale: "en".to_owned(),
                active: fallback_bundle.keys.clone(),
                fallback: fallback_bundle.keys,
            });
        }

        let active_bundle = if let Some(embedded) = embedded_source(&normalized) {
            parse_tuta_translation_ts(embedded)?
        } else {
            #[cfg(not(target_arch = "wasm32"))]
            {
                if let Some(disk_src) = read_locale_from_disk(&normalized) {
                    parse_tuta_translation_ts(&disk_src)?
                } else {
                    fallback_bundle.clone()
                }
            }
            #[cfg(target_arch = "wasm32")]
            {
                fallback_bundle.clone()
            }
        };

        Ok(Self {
            locale: active_bundle.code,
            active: active_bundle.keys,
            fallback: fallback_bundle.keys,
        })
    }

    /// Active locale code (e.g. `"en"`, `"de"`, `"fr"`, `"es"`).
    #[must_use]
    pub fn locale(&self) -> &str {
        &self.locale
    }

    /// Resolve a translation key from the active locale, falling back to `en`.
    #[must_use]
    pub fn t(&self, key: &str) -> Option<&str> {
        self.active
            .get(key)
            .or_else(|| self.fallback.get(key))
            .map(String::as_str)
    }

    /// Resolve and interpolate `{param}` placeholders in a translation string.
    #[must_use]
    pub fn format(&self, key: &str, params: &[(&str, &str)]) -> String {
        let mut out = self.t(key).unwrap_or(key).to_owned();
        for (name, value) in params {
            let token = format!("{{{name}}}");
            out = out.replace(&token, value);
        }
        out
    }

    /// Return `en` keys merged with active locale overrides for WebView IPC transport.
    #[must_use]
    pub fn merged_keys(&self) -> HashMap<String, String> {
        let mut merged = self.fallback.clone();
        for (k, v) in &self.active {
            merged.insert(k.clone(), v.clone());
        }
        merged
    }

    /// List available locale codes discovered from embedded + disk translation files.
    #[must_use]
    pub fn supported_locales() -> Vec<String> {
        let mut set = BTreeSet::from([
            "de".to_owned(),
            "en".to_owned(),
            "es".to_owned(),
            "fr".to_owned(),
        ]);

        #[cfg(not(target_arch = "wasm32"))]
        {
            let dirs = [
                std::path::PathBuf::from("src/ui/translations"),
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../../src/ui/translations"),
            ];
            for dir in dirs {
                if let Ok(entries) = std::fs::read_dir(dir) {
                    for entry in entries.flatten() {
                        let path = entry.path();
                        if path.extension().and_then(|s| s.to_str()) == Some("ts") {
                            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                                set.insert(stem.to_owned());
                            }
                        }
                    }
                }
            }
        }

        set.into_iter().collect()
    }
}
