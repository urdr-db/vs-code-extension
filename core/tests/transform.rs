//! XSLT transformations, on the stylesheets in `extension/test/fixtures/xslt`.
#![allow(clippy::unwrap_used)] // Tests may unwrap.

use std::collections::HashMap;

use urdr_vscode_core::transform::{TransformRequest, transform, transform_json};

const BASE: &str = "file:///e/";

fn example(path: &str) -> String {
    std::fs::read_to_string(format!(
        "{}/../extension/test/fixtures/{path}",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap()
}

fn uri(path: &str) -> String {
    format!("{BASE}{path}")
}

/// Runs `f` with room for the deep calls of an unoptimized build. The
/// WebAssembly build has a 16 MiB stack (see `.cargo/config.toml`).
fn deep<T: Send>(f: impl FnOnce() -> T + Send) -> T {
    std::thread::scope(|s| {
        std::thread::Builder::new()
            .stack_size(64 << 20)
            .spawn_scoped(s, f)
            .unwrap()
            .join()
            .unwrap()
    })
}

/// Runs `request` as the extension does: reads what the answer says it
/// needed from the fixtures, and runs it again.
fn converse(mut request: TransformRequest) -> urdr_vscode_core::transform::TransformAnswer {
    for _ in 0..10 {
        let answer = deep(|| transform(&request));
        if answer.answer.needed.is_empty() {
            return answer;
        }
        for n in answer.answer.needed {
            let path = n.strip_prefix(BASE).unwrap();
            request.files.insert(n.clone(), example(path));
        }
    }
    panic!("the conversation did not end");
}

#[test]
fn transforms_with_an_included_module() {
    let request = TransformRequest {
        stylesheet: uri("xslt/letters-to-html.xsl"),
        stylesheet_text: example("xslt/letters-to-html.xsl"),
        source: Some(uri("schemas/letters-valid.xml")),
        source_text: Some(example("schemas/letters-valid.xml")),
        ..TransformRequest::default()
    };
    let first = deep(|| transform(&request));
    assert_eq!(first.answer.needed, [uri("xslt/common.xsl")]);
    assert!(first.answer.problems.is_empty());
    let answer = converse(request);
    assert!(
        answer.answer.problems.is_empty(),
        "{:?}",
        answer.answer.problems
    );
    let page = &answer.results[0];
    assert_eq!(
        (page.method, page.media_type.as_str()),
        ("html", "text/html")
    );
    assert!(
        page.text
            .contains("<h2>Dorothy to Mary, 14 March 1802</h2>"),
        "{}",
        page.text
    );
    assert!(
        page.text
            .contains(r#"<a href="https://example.org/coleridge">Coleridge</a>"#)
    );
}

#[test]
fn reads_documents_writes_secondary_results_and_keeps_messages() {
    let answer = converse(TransformRequest {
        stylesheet: uri("xslt/letter-pages.xsl"),
        stylesheet_text: example("xslt/letter-pages.xsl"),
        initial_template: Some("main".to_owned()),
        parameters: vec![("title".to_owned(), "Dorothy's letters".to_owned())],
        output: Some(uri("out/index.html")),
        ..TransformRequest::default()
    });
    assert!(
        answer.answer.problems.is_empty(),
        "{:?}",
        answer.answer.problems
    );
    assert_eq!(answer.messages, ["1 letter(s) found"]);
    let hrefs: Vec<_> = answer.results.iter().map(|r| r.href.as_str()).collect();
    assert_eq!(hrefs, ["", "letter-1.html"]);
    assert!(
        answer.results[0]
            .text
            .contains("<title>Dorothy's letters</title>")
    );
    assert!(answer.results[1].text.contains("William sends his love"));
}

#[test]
fn tei_letter_to_html() {
    let answer = converse(TransformRequest {
        stylesheet: uri("xslt/tei-to-html.xsl"),
        stylesheet_text: example("xslt/tei-to-html.xsl"),
        source: Some(uri("tei/letter.xml")),
        source_text: Some(example("tei/letter.xml")),
        ..TransformRequest::default()
    });
    assert!(
        answer.answer.problems.is_empty(),
        "{:?}",
        answer.answer.problems
    );
    let html = &answer.results[0].text;
    assert!(
        html.contains(r#"<span class="place">Keswick</span>"#),
        "{html}"
    );
    assert!(!html.contains("xmlns:tei"));
}

#[test]
fn dynamic_errors_are_problems_and_the_clock_comes_from_the_caller() {
    let stylesheet = r#"<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0">
      <xsl:output method="text"/>
      <xsl:template name="xsl:initial-template">
        <xsl:value-of select="year-from-dateTime(current-dateTime())"/>
        <xsl:message>before</xsl:message>
        <xsl:value-of select="1 div 0"/>
      </xsl:template>
    </xsl:stylesheet>"#;
    let request = |s: &str| TransformRequest {
        stylesheet: uri("t.xsl"),
        stylesheet_text: s.to_owned(),
        now: Some(1_764_096_000_000),
        timezone: 60,
        ..TransformRequest::default()
    };
    let failed = deep(|| transform(&request(stylesheet)));
    assert!(failed.results.is_empty());
    assert_eq!(failed.answer.problems[0].code, "FOAR0001");
    assert_eq!(failed.messages, ["before"]);
    let fine = deep(|| transform(&request(&stylesheet.replace("1 div 0", "'!'"))));
    assert_eq!(fine.results[0].text, "2025!");
    assert_eq!(fine.results[0].method, "text");
}

#[test]
fn json_in_and_out() {
    let files: HashMap<&str, &str> = HashMap::new();
    let request = serde_json::json!({
        "stylesheet": uri("t.xsl"),
        "stylesheetText": r#"<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0"><xsl:param name="who"/><xsl:template match="/"><hi to="{$who}"><xsl:copy-of select="*"/></hi></xsl:template></xsl:stylesheet>"#,
        "source": uri("d.xml"),
        "sourceText": "<d/>",
        "files": files,
        "parameters": {"who": "you"},
    });
    let answer: serde_json::Value =
        serde_json::from_str(&deep(|| transform_json(&request.to_string()))).unwrap();
    assert_eq!(
        answer["results"][0]["text"],
        r#"<?xml version="1.0" encoding="UTF-8"?><hi to="you"><d/></hi>"#
    );
    assert_eq!(answer["results"][0]["mediaType"], "application/xml");
    let bad: serde_json::Value = serde_json::from_str(&transform_json("{}")).unwrap();
    assert_eq!(bad["problems"][0]["code"], "REQUEST");
}

/// A stylesheet that writes `expression`, beside the folder `d`, whose
/// files are given as the extension gives them.
fn over_folder(expression: &str, listings: &[(&str, &str)]) -> Result<String, (String, String)> {
    let mut request = TransformRequest {
        stylesheet: "vscode-vfs://github/o/r/main.xsl".to_owned(),
        stylesheet_text: format!(
            r#"<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0">
              <xsl:output method="text"/>
              <xsl:template name="xsl:initial-template"><xsl:value-of select="{expression}"/></xsl:template>
            </xsl:stylesheet>"#
        ),
        files: listings
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect(),
        ..TransformRequest::default()
    };
    // The folder first, then all its files at once.
    for _ in 0..2 {
        let needed = transform(&request).answer.needed;
        for n in needed {
            assert!(
                !n.starts_with("urdr-folder:"),
                "{n} is not among the listings"
            );
            let name = n.rsplit('/').next().unwrap().to_owned();
            request.files.insert(n, format!("<x>{name}</x>"));
        }
    }
    let answer = transform(&request);
    match answer.answer.problems.first() {
        Some(p) => Err((p.code.clone(), p.message.clone())),
        None => Ok(answer.results[0].text.clone()),
    }
}

#[test]
fn a_folder_is_a_collection_of_its_files() {
    let d = "vscode-vfs://github/o/r/d";
    let files = format!(
        r#"{{"files": [["a b.xml", "{d}/a%20b.xml"], ["c.json", "{d}/c.json"], ["z.xml", "{d}/z.xml"]]}}"#
    );
    let tree = format!(r#"{{"files": [["a b.xml", "{d}/a%20b.xml"], ["c.xml", "{d}/s/c.xml"]]}}"#);
    let listings = [
        (
            "urdr-folder:files:vscode-vfs://github/o/r/d",
            files.as_str(),
        ),
        ("urdr-folder:tree:vscode-vfs://github/o/r/d", tree.as_str()),
        (
            "urdr-folder:files:vscode-vfs://github/o/r/no",
            r#"{"error": "there is no such folder"}"#,
        ),
    ];
    let run = |e: &str| over_folder(e, &listings);
    assert_eq!(run("collection('d')/x").unwrap(), "a%20b.xml z.xml");
    assert_eq!(run("collection('d?select=z*')/x").unwrap(), "z.xml");
    assert_eq!(
        run("collection('d?recurse=yes;select=*.xml')/x").unwrap(),
        "a%20b.xml c.xml"
    );
    assert_eq!(run("count(collection('d?select=none'))").unwrap(), "0");
    // The document that doc() gives.
    assert_eq!(
        run("collection('d?select=z.xml') is doc('d/z.xml')").unwrap(),
        "true"
    );
    // Any file has an address; none is read for it.
    assert_eq!(
        run("uri-collection('d?select=*.json')").unwrap(),
        format!("{d}/c.json")
    );
    for (expression, code, message) in [
        (
            "collection('no')",
            "FODC0002",
            "vscode-vfs://github/o/r/no: there is no such folder",
        ),
        ("collection()", "FODC0002", "no default collection"),
        (
            "collection('https://example.org/d')",
            "FODC0002",
            "on the web",
        ),
        (
            "collection('d?on-error=ignore')",
            "FODC0004",
            "r/d?on-error=ignore' is not a folder",
        ),
        ("collection('d#x')", "FODC0004", "fragment"),
    ] {
        let (c, m) = run(expression).unwrap_err();
        assert_eq!(c, code, "{expression}");
        assert!(m.contains(message), "{expression}: {m}");
    }
}

#[test]
fn a_folder_and_then_all_its_files_are_asked_for() {
    let mut request = TransformRequest {
        stylesheet: "file:///e/a.xsl".to_owned(),
        stylesheet_text: r#"<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0"><xsl:template name="xsl:initial-template"><xsl:copy-of select="collection('d/')"/></xsl:template></xsl:stylesheet>"#.to_owned(),
        ..TransformRequest::default()
    };
    let answer = transform(&request);
    assert_eq!(answer.answer.needed, ["urdr-folder:files:file:///e/d/"]);
    assert!(answer.answer.problems.is_empty());
    request.files.insert(
        "urdr-folder:files:file:///e/d/".to_owned(),
        r#"{"files": [["1.xml", "file:///e/d/1.xml"], ["2.xml", "file:///e/d/2.xml"]]}"#.to_owned(),
    );
    assert_eq!(
        transform(&request).answer.needed,
        ["file:///e/d/1.xml", "file:///e/d/2.xml"]
    );
}
