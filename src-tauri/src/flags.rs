//! The list of `claude` flags shown in Settings, read from the online docs.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::state::{read_json, write_json, AppState};

/// The docs page as markdown.
const DOCS_URL: &str = "https://code.claude.com/docs/en/cli-reference.md";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Flag {
    /// All spellings: ["--print", "-p"].
    names: Vec<String>,
    description: String,
}

#[derive(Serialize)]
pub struct FlagList {
    flags: Vec<Flag>,
    /// The docs couldn't be loaded, so this is the copy from last time.
    saved_copy: bool,
}

/// Load the flags from the docs. Offline, use the copy saved last time.
#[tauri::command]
pub async fn cli_flags(state: State<'_, AppState>) -> Result<FlagList, String> {
    let copy = state.dir.join("cli-flags.json");
    match download().await {
        Ok(flags) => {
            write_json(&copy, &flags);
            Ok(FlagList { flags, saved_copy: false })
        }
        Err(e) => match read_json(&copy) {
            Some(flags) => Ok(FlagList { flags, saved_copy: true }),
            None => Err(e),
        },
    }
}

async fn download() -> Result<Vec<Flag>, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;
    let page = async { client.get(DOCS_URL).send().await?.error_for_status()?.text().await }
        .await
        .map_err(|e| format!("Couldn't load the docs: {e}"))?;
    let flags = parse_flags(&page);
    if flags.is_empty() {
        return Err("Couldn't find the flags on the docs page".into());
    }
    Ok(flags)
}

/// Read the table under "## CLI flags": `| names | description | example |`.
fn parse_flags(page: &str) -> Vec<Flag> {
    page.lines()
        .skip_while(|l| l.trim() != "## CLI flags")
        .skip(1)
        .take_while(|l| !l.starts_with('#'))
        .filter_map(|l| {
            // "\|" is a literal bar inside a cell.
            let row = l.trim().strip_prefix('|')?.replace("\\|", "\0");
            let mut cells = row.split('|').map(|c| c.trim().replace('\0', "|"));
            let names: Vec<String> = cells
                .next()?
                .split('`')
                .filter(|s| s.starts_with('-'))
                .filter_map(|s| s.split_whitespace().next().map(str::to_string))
                .filter(|s| s.trim_matches('-') != "")
                .collect();
            let description = plain_text(&cells.next()?);
            (!names.is_empty()).then_some(Flag { names, description })
        })
        .collect()
}

/// Drop markdown: `[text](url)` becomes `text`, backticks go away.
fn plain_text(md: &str) -> String {
    let mut out = String::new();
    let mut rest = md;
    while let Some(open) = rest.find('[') {
        out.push_str(&rest[..open]);
        rest = &rest[open..];
        let link = rest.find("](").and_then(|mid| Some((mid, mid + rest[mid..].find(')')?)));
        match link {
            Some((mid, end)) => {
                out.push_str(&rest[1..mid]);
                rest = &rest[end + 1..];
            }
            None => break,
        }
    }
    out.push_str(rest);
    out.replace('`', "")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_flags_table_is_read() {
        let page = "## CLI commands\n| `claude -p` | Query | x |\n\n## CLI flags\n\nIntro\n\n\
| Flag | Description | Example |\n| :--- | :--- | :--- |\n\
| `--print`, `-p` | Print (see [the `SDK` docs](https://x.y/z.md#a)) | `claude -p` |\n\
| `--autocompact <auto\\|tokens>` | Same as `a\\|b` | `x` |\n\n\
### System prompt flags\n| `--system-prompt` | Again | x |\n";
        let flag = |names: &[&str], d: &str| Flag {
            names: names.iter().map(|s| s.to_string()).collect(),
            description: d.into(),
        };
        assert_eq!(
            parse_flags(page),
            [flag(&["--print", "-p"], "Print (see the SDK docs)"), flag(&["--autocompact"], "Same as a|b")]
        );
    }

    #[test]
    fn unknown_page_gives_nothing() {
        assert!(parse_flags("<html>moved</html>").is_empty());
    }

    /// Needs the network: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn live_docs_have_the_flags_we_use() {
        let flags = tauri::async_runtime::block_on(download()).unwrap();
        for name in ["-p", "--system-prompt-file", "--model", "--tools", "--strict-mcp-config", "--output-format"] {
            assert!(flags.iter().any(|f| f.names.iter().any(|n| n == name)), "{name}");
        }
        assert!(flags.iter().all(|f| !f.description.is_empty() && !f.description.contains("](")));
        println!("{} flags", flags.len());
    }
}
