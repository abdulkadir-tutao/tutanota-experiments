use tuta_core::i18n::I18nCatalog;
use tuta_core::sanitizer::EmailHtmlSanitizer;

const UI_KEYS: &[&str] = &[
    "received_action",
    "sent_label",
    "drafts_label",
    "archive_label",
    "trash_label",
    "spam_label",
    "folderTitle_label",
    "login_action",
    "login_label",
    "loginCredentials_label",
    "refresh_action",
    "archive_action",
    "delete_action",
    "markRead_action",
    "markUnread_action",
    "back_action",
    "close_alt",
    "searchEmails_placeholder",
    "search_label",
    "searchResult_label",
    "sortBy_label",
    "date_label",
    "sender_label",
    "subject_label",
    "from_label",
    "mailAddress_label",
    "passphrase_label",
    "url_label",
    "emails_label",
    "language_label",
    "online_label",
    "loading_msg",
    "offline_label",
    "retry_action",
    "unknownError_msg",
    "noMail_msg",
    "noEntries_msg",
    "attachment_label",
    "unread_label",
];

#[test]
fn all_ui_keys_resolve_across_locales() {
    for locale in ["en", "de", "fr", "es"] {
        let catalog = I18nCatalog::load(locale).expect("load locale");
        assert_eq!(catalog.locale(), locale);
        for key in UI_KEYS {
            let val = catalog
                .t(key)
                .unwrap_or_else(|| panic!("missing key {key} in locale {locale}"));
            assert!(
                !val.trim().is_empty(),
                "empty translation for {key} in {locale}"
            );
        }
    }
}

#[test]
fn supports_disk_locales_and_interpolation() {
    let locales = I18nCatalog::supported_locales();
    assert!(locales.len() >= 40, "expected all Tuta locales, got {}", locales.len());

    let it = I18nCatalog::load("it").expect("load Italian locale from disk");
    assert_eq!(it.locale(), "it");
    assert!(it.t("archive_action").is_some());

    let en = I18nCatalog::load("en").expect("load en");
    let formatted = en.format("addToDict_action", &[("word", "Tutanota")]);
    assert!(formatted.contains("Tutanota"), "unexpected formatted string: {formatted}");
}

#[test]
fn sanitizer_preserves_full_untruncated_multi_paragraph_blockquote() {
    let sanitizer = EmailHtmlSanitizer::new();
    let para1 = "Paragraph one ".repeat(40);
    let para2 = "Paragraph two ".repeat(40);
    let html = format!("<blockquote><p>{para1}</p><p>{para2}</p></blockquote>");
    let sanitized = sanitizer.sanitize(&html);

    assert!(sanitized.contains("<blockquote>"));
    assert!(sanitized.contains(&para1.trim()));
    assert!(sanitized.contains(&para2.trim()));
    assert!(sanitized.len() > html.len() - 20);
}
