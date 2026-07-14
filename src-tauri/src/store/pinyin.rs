//! 中文姓名 → 拼音(plain 无声调、小写连写)。建档写入 `students.pinyin`,
//! matcher 拼音同音判断也用同一函数,保证「入库拼音」与「匹配拼音」同口径。

use pinyin::ToPinyin;

/// 逐字转 plain 拼音拼接(不加分隔符,便于「同音」直接相等判断——
/// "张浩"/"张昊" 都 → `"zhanghao"`)。非汉字:字母转小写保留、空白丢弃、
/// 其余原样(英文名/数字不丢)。
pub fn pinyin_of(name: &str) -> String {
    let mut out = String::new();
    for (ch, py) in name.chars().zip(name.to_pinyin()) {
        match py {
            Some(p) => out.push_str(p.plain()),
            None => {
                if !ch.is_whitespace() {
                    out.extend(ch.to_lowercase());
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn han_names_to_plain_pinyin() {
        assert_eq!(pinyin_of("张浩"), "zhanghao");
        assert_eq!(pinyin_of("王一诺"), "wangyinuo");
    }

    #[test]
    fn homophones_collapse_to_same_pinyin() {
        // matcher 同音匹配的基石:张浩 == 张昊。
        assert_eq!(pinyin_of("张浩"), pinyin_of("张昊"));
    }

    #[test]
    fn non_han_kept_lowercased_whitespace_dropped() {
        assert_eq!(pinyin_of("Anna"), "anna");
        assert_eq!(pinyin_of("张Sir"), "zhangsir");
        assert_eq!(pinyin_of(" 张 浩 "), "zhanghao");
    }
}
