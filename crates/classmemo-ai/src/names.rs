#[cfg(feature = "local-asr")]
pub fn pinyin_of(value: &str) -> String {
    use pinyin::ToPinyin;
    value
        .to_pinyin()
        .flatten()
        .map(|p| p.plain())
        .collect::<Vec<_>>()
        .join("")
}

/// Only an unambiguous exact name/alias within the selected class may attach an ID.
/// Homophones and model-proposed IDs remain suggestions until teacher confirmation.
pub fn match_student<'a>(candidate: &str, students: &'a [serde_json::Value]) -> Option<&'a str> {
    if candidate.trim().is_empty() {
        return None;
    }
    let matches: Vec<_> = students
        .iter()
        .filter(|s| {
            s["data"]["name"].as_str() == Some(candidate.trim())
                || s["data"]["aliases"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|v| v.as_str() == Some(candidate.trim())))
        })
        .collect();
    if matches.len() == 1 {
        matches[0]["id"].as_str()
    } else {
        None
    }
}
