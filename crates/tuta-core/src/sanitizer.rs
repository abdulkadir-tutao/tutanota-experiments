use std::collections::{HashMap, HashSet};

/// Sanitizes untrusted email HTML in Rust using `ammonia` before it ever reaches the WebView.
#[derive(Debug, Clone)]
pub struct EmailHtmlSanitizer {
    allowed_tags: HashSet<&'static str>,
    generic_attributes: HashSet<&'static str>,
    url_schemes: HashSet<&'static str>,
}

impl Default for EmailHtmlSanitizer {
    fn default() -> Self {
        Self::new()
    }
}

impl EmailHtmlSanitizer {
    /// Construct a sanitizer configured for untrusted email HTML bodies.
    #[must_use]
    pub fn new() -> Self {
        let allowed_tags = HashSet::from([
            "a",
            "abbr",
            "b",
            "blockquote",
            "br",
            "caption",
            "code",
            "col",
            "colgroup",
            "dd",
            "del",
            "details",
            "div",
            "dl",
            "dt",
            "em",
            "figcaption",
            "figure",
            "h1",
            "h2",
            "h3",
            "h4",
            "h5",
            "h6",
            "hr",
            "i",
            "img",
            "ins",
            "li",
            "mark",
            "ol",
            "p",
            "pre",
            "q",
            "s",
            "small",
            "span",
            "strong",
            "sub",
            "summary",
            "sup",
            "table",
            "tbody",
            "td",
            "tfoot",
            "th",
            "thead",
            "tr",
            "u",
            "ul",
        ]);

        let generic_attributes = HashSet::from(["class", "dir", "lang", "title"]);
        let url_schemes = HashSet::from(["http", "https", "mailto", "cid"]);

        Self {
            allowed_tags,
            generic_attributes,
            url_schemes,
        }
    }

    /// Sanitize an HTML email body, stripping scripts, iframes, forms, and inline event handlers.
    #[must_use]
    pub fn sanitize(&self, raw_html: &str) -> String {
        let mut tag_attributes: HashMap<&str, HashSet<&str>> = HashMap::new();
        tag_attributes.insert("a", HashSet::from(["href", "target"]));
        tag_attributes.insert("img", HashSet::from(["src", "alt", "width", "height"]));
        tag_attributes.insert("td", HashSet::from(["colspan", "rowspan", "align"]));
        tag_attributes.insert("th", HashSet::from(["colspan", "rowspan", "align", "scope"]));

        ammonia::Builder::new()
            .tags(self.allowed_tags.clone())
            .generic_attributes(self.generic_attributes.clone())
            .tag_attributes(tag_attributes)
            .url_schemes(self.url_schemes.clone())
            .link_rel(Some("noopener noreferrer"))
            .strip_comments(true)
            .clean(raw_html)
            .to_string()
    }
}
