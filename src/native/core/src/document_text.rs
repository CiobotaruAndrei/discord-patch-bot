use crate::text::is_text_space;

pub struct DocumentTextLimits {
  pub max_text_bytes: usize,
  pub max_hosts: usize
}

impl Default for DocumentTextLimits {
  fn default() -> Self {
    Self { max_text_bytes: 256 * 1024, max_hosts: 32 }
  }
}

pub fn extract_pdf_text(content: &[u8], limits: &DocumentTextLimits) -> String {
  let mut out = String::new();
  let mut cursor = 0usize;
  while cursor < content.len() && out.len() < limits.max_text_bytes {
    match content[cursor] {
      b'(' => {
        cursor += 1;
        let mut depth = 1usize;
        while cursor < content.len() && depth > 0 && out.len() < limits.max_text_bytes {
          match content[cursor] {
            b'\\' => {
              cursor += 1;
              if cursor < content.len() {
                let escaped = content[cursor];
                if !escaped.is_ascii_digit() {
                  out.push(escaped as char);
                }
                cursor += 1;
              }
            }
            b'(' => {
              depth += 1;
              out.push('(');
              cursor += 1;
            }
            b')' => {
              depth -= 1;
              if depth > 0 {
                out.push(')');
              }
              cursor += 1;
            }
            other => {
              out.push(other as char);
              cursor += 1;
            }
          }
        }
        out.push(' ');
      }
      b'<' if cursor + 1 < content.len() && content[cursor + 1] != b'<' => {
        cursor += 1;
        let mut nibbles: Vec<u8> = Vec::new();
        while cursor < content.len() && content[cursor] != b'>' {
          let digit = content[cursor];
          if digit.is_ascii_hexdigit() {
            nibbles.push(digit);
          }
          cursor += 1;
        }
        cursor += 1;
        for pereche in nibbles.chunks(2) {
          if pereche.len() < 2 || out.len() >= limits.max_text_bytes {
            break;
          }
          let text = std::str::from_utf8(pereche).unwrap_or("");
          if let Ok(value) = u8::from_str_radix(text, 16) {
            if value != 0 {
              out.push(value as char);
            }
          }
        }
        out.push(' ');
      }
      _ => cursor += 1
    }
  }
  out
}

const STANDARDS_HOSTS: &[&str] = &[
  "schemas.openxmlformats.org",
  "schemas.microsoft.com",
  "purl.org",
  "www.w3.org",
  "w3.org",
  "ns.adobe.com",
  "iptc.org",
  "xmlns.com",
  "docs.oasis-open.org",
  "relaxng.org"
];

fn is_standards_host(host: &str) -> bool {
  STANDARDS_HOSTS.iter().any(|known| host == *known || host.ends_with(&format!(".{known}")))
}

const LONGEST_SCHEME_BYTES: usize = 5;
const LONGEST_HOST: usize = 253;

fn ends_with_link_scheme(before: &[u8]) -> bool {
  let tail = before[before.len().saturating_sub(LONGEST_SCHEME_BYTES)..].to_ascii_lowercase();
  tail.ends_with(b"http") || tail.ends_with(b"https") || tail.ends_with(b"ftp")
}

fn host_of(rest: &str) -> Option<String> {
  let end = rest
    .find(|character: char| is_text_space(character) || matches!(character, '/' | '?' | '#' | ')' | '>' | '"' | '\'' | ',' | '\\'))
    .unwrap_or(rest.len());
  let authority = &rest[..end];
  let address = authority.rsplit('@').next().unwrap_or("");
  let host = address.split(':').next().unwrap_or("").trim_end_matches('.');
  if !host.contains('.') || host.encode_utf16().count() > LONGEST_HOST {
    return None;
  }
  Some(host.to_lowercase())
}

pub fn find_url_hosts(text: &str, limits: &DocumentTextLimits) -> Vec<String> {
  let mut hosts: Vec<String> = Vec::new();
  for (position, separator) in text.match_indices("://") {
    if hosts.len() >= limits.max_hosts {
      break;
    }
    if !ends_with_link_scheme(&text.as_bytes()[..position]) {
      continue;
    }
    if let Some(host) = host_of(&text[position + separator.len()..]) {
      if !is_standards_host(&host) && !hosts.contains(&host) {
        hosts.push(host);
      }
    }
  }
  hosts
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn textul_literal_si_cel_hexazecimal_sunt_amandoua_extrase() {
    let limits = DocumentTextLimits::default();
    let literal = extract_pdf_text(b"BT /F1 12 Tf (buna ziua) Tj ET", &limits);
    assert!(literal.contains("buna ziua"));

    let hexa = extract_pdf_text(b"BT <62756E61> Tj ET", &limits);
    assert!(hexa.contains("buna"), "sirurile hexazecimale sunt tot text vizibil: {hexa:?}");
  }

  #[test]
  fn parantezele_imbricate_si_evadate_nu_rup_extragerea() {
    let limits = DocumentTextLimits::default();
    let text = extract_pdf_text(br"((imbricat) si \(evadat\)) Tj", &limits);
    assert!(text.contains("imbricat"), "text: {text:?}");
    assert!(text.contains("evadat"), "text: {text:?}");
  }

  #[test]
  fn gazdele_sunt_extrase_fara_port_utilizator_sau_punctuatie() {
    let limits = DocumentTextLimits::default();
    assert_eq!(find_url_hosts("mergi pe https://exemplu.test/verify acum", &limits), vec!["exemplu.test"]);
    assert_eq!(find_url_hosts("http://user@banca.test:8080/x", &limits), vec!["banca.test"]);
    assert_eq!(find_url_hosts("(https://a.test)", &limits), vec!["a.test"]);
  }

  #[test]
  fn textul_fara_adrese_nu_produce_gazde() {
    let limits = DocumentTextLimits::default();
    assert!(find_url_hosts("doar un text obisnuit, fara linkuri", &limits).is_empty());
    assert!(find_url_hosts("https://fara-punct/x", &limits).is_empty(), "un host fara punct nu e domeniu");
  }

  #[test]
  fn extragerea_respecta_plafonul_de_text() {
    let limits = DocumentTextLimits { max_text_bytes: 16, max_hosts: 32 };
    let mut mare = b"(".to_vec();
    mare.extend_from_slice(&vec![b'a'; 4096]);
    mare.extend_from_slice(b") Tj");
    assert!(extract_pdf_text(&mare, &limits).len() <= 32);
  }

  #[test]
  fn caractere_unicode_cu_lungime_variabila_la_lowercase_nu_panicheaza() {
    let limits = DocumentTextLimits::default();
    let _ = find_url_hosts("\u{0130}http://\u{00e9}", &limits);
    assert_eq!(find_url_hosts("\u{0130}http://example.com/a", &limits), vec!["example.com"]);
    assert_eq!(find_url_hosts("\u{212a}https://banca.test/x", &limits), vec!["banca.test"]);
  }

  #[test]
  fn un_link_ascuns_dupa_altul_sau_la_capat_de_rand_este_gasit() {
    let limits = DocumentTextLimits::default();
    assert_eq!(find_url_hosts("http://http://ascuns.test/x", &limits), vec!["ascuns.test"]);
    assert_eq!(find_url_hosts("http://banca.test\r\ntext", &limits), vec!["banca.test"]);
    assert_eq!(find_url_hosts("http://banca.test.:80/x", &limits), vec!["banca.test"]);
  }

  #[test]
  fn adresele_standard_nu_ocupa_locul_celor_suspecte() {
    let limits = DocumentTextLimits::default();
    let standard: String = (0..40).map(|index| format!("http://s{index}.w3.org/ ")).collect();
    assert_eq!(find_url_hosts(&format!("{standard}http://rau.test/"), &limits), vec!["rau.test"]);
  }
}
