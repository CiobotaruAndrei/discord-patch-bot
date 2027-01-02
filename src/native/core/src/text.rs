pub fn levenshtein(a: &str, b: &str) -> usize {
  if a.is_empty() {
    return b.chars().count();
  }
  if b.is_empty() {
    return a.chars().count();
  }

  let a_chars: Vec<char> = a.chars().collect();
  let b_chars: Vec<char> = b.chars().collect();
  let mut row: Vec<usize> = (0..=b_chars.len()).collect();

  for (i, a_char) in a_chars.iter().enumerate() {
    let mut prev_diag = row[0];
    row[0] = i + 1;
    for (j, b_char) in b_chars.iter().enumerate() {
      let prev_above = row[j + 1];
      let insertion = row[j] + 1;
      let deletion = prev_above + 1;
      let substitution = prev_diag + usize::from(a_char != b_char);
      row[j + 1] = insertion.min(deletion).min(substitution);
      prev_diag = prev_above;
    }
  }

  row[b_chars.len()]
}

pub fn normalize_title_for_dedupe(value: &str) -> String {
  let mut normalized = String::with_capacity(value.len());
  let mut previous_was_space = false;

  for ch in value.to_lowercase().chars() {
    if matches!(ch, '\u{00ae}' | '\u{00a9}' | '\u{2122}') {
      continue;
    }
    if ch.is_ascii_alphanumeric() {
      normalized.push(ch);
      previous_was_space = false;
    } else if !previous_was_space {
      normalized.push(' ');
      previous_was_space = true;
    }
  }

  normalized.trim().to_string()
}

pub(crate) fn is_text_space(character: char) -> bool {
  (character.is_whitespace() && character != '\u{0085}') || character == '\u{feff}'
}

const ENTITIES: [(&str, char); 7] = [
  ("nbsp;", ' '), ("amp;", '&'), ("quot;", '"'), ("#39;", '\''), ("apos;", '\''), ("lt;", '<'), ("gt;", '>')
];

fn entity_at(after_ampersand: &str) -> Option<(usize, char)> {
  ENTITIES.iter().find_map(|(name, character)| {
    let written = after_ampersand.as_bytes().get(..name.len())?;
    written.eq_ignore_ascii_case(name.as_bytes()).then_some((name.len(), *character))
  })
}

fn starts_tag(after_bracket: &str) -> bool {
  after_bracket.as_bytes().first().is_some_and(|byte| byte.is_ascii_alphabetic() || matches!(byte, b'/' | b'!' | b'?'))
}

pub fn clean_text(input: &str) -> String {
  let last_close = input.rfind('>').unwrap_or(0);
  let mut out = String::with_capacity(input.len());
  let mut position = 0usize;

  while let Some(character) = input[position..].chars().next() {
    let next = position + character.len_utf8();
    let (written, end) = if character == '<' && position < last_close && starts_tag(&input[next..]) {
      (' ', next + input[next..].find('>').map_or(0, |at| at + 1))
    } else if character == '&' {
      entity_at(&input[next..]).map_or(('&', next), |(length, decoded)| (decoded, next + length))
    } else {
      (character, next)
    };
    if !is_text_space(written) {
      out.push(written);
    } else if !out.is_empty() && !out.ends_with(' ') {
      out.push(' ');
    }
    position = end;
  }

  if out.ends_with(' ') {
    out.pop();
  }
  out
}
