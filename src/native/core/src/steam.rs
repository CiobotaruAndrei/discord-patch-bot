use crate::text::levenshtein;

const STEAM_MATCH_EXTRA_KEYWORDS: &[&str] = &[
  "dlc", "soundtrack", "demo", "expansion", "deluxe upgrade", "season pass", "ost", "artbook",
];
const STEAM_MATCH_EDITION_KEYWORDS: &[&str] = &[
  "collection", "remaster", "remastered", "bundle", "definitive edition",
];
const EXTRA_PENALTY: i64 = 50;
const EDITION_PENALTY: i64 = 5;

pub struct SteamMatchItemData {
  pub name: String,
  pub item_type: String,
}

fn normalize_steam_match(value: &str) -> String {
  let mapped: String = value
    .to_lowercase()
    .chars()
    .map(|c| if c.is_ascii_lowercase() || c.is_ascii_digit() || c.is_whitespace() { c } else { ' ' })
    .collect();
  mapped.split_whitespace().collect::<Vec<&str>>().join(" ")
}

fn names_any(normalized: &str, keywords: &[&str]) -> bool {
  let padded = format!(" {normalized} ");
  keywords.iter().any(|kw| {
    padded
      .match_indices(kw)
      .any(|(start, found)| padded[..start].ends_with(' ') && padded[start + found.len()..].starts_with(' '))
  })
}

pub fn choose_best_steam_match(items: &[SteamMatchItemData], query: &str, force_game_only: bool) -> Option<u32> {
  if items.is_empty() {
    return None;
  }
  let norm_target = normalize_steam_match(query);
  let wants_extra = names_any(&norm_target, STEAM_MATCH_EXTRA_KEYWORDS);
  let wants_edition = names_any(&norm_target, STEAM_MATCH_EDITION_KEYWORDS);

  let mut pool: Vec<usize> = (0..items.len()).collect();
  if force_game_only && !wants_extra {
    let games_only: Vec<usize> = items
      .iter()
      .enumerate()
      .filter(|(_, item)| {
        let type_lc = item.item_type.to_lowercase();
        let may_be_game = type_lc.is_empty() || type_lc == "game" || type_lc == "app";
        may_be_game && !names_any(&normalize_steam_match(&item.name), STEAM_MATCH_EXTRA_KEYWORDS)
      })
      .map(|(index, _)| index)
      .collect();
    if !games_only.is_empty() {
      pool = games_only;
    }
  }
  if pool.is_empty() {
    return None;
  }

  let mut best_index = pool[0];
  let mut best_score = i64::MAX;
  for &index in &pool {
    let item = &items[index];
    let norm_item = normalize_steam_match(&item.name);
    let mut score = levenshtein(&norm_target, &norm_item) as i64;
    if norm_item == norm_target {
      score -= 100;
    } else if norm_item.starts_with(&norm_target) {
      score -= 20;
    } else if norm_item.contains(&norm_target) {
      score -= 10;
    }
    if !wants_extra {
      let type_lc = item.item_type.to_lowercase();
      let is_extra_by_type = type_lc == "dlc" || type_lc == "demo" || type_lc == "music";
      if is_extra_by_type || names_any(&norm_item, STEAM_MATCH_EXTRA_KEYWORDS) {
        score += EXTRA_PENALTY;
      }
    }
    if !wants_edition && names_any(&norm_item, STEAM_MATCH_EDITION_KEYWORDS) {
      score += EDITION_PENALTY;
    }
    if score < best_score {
      best_score = score;
      best_index = index;
    }
  }
  Some(best_index as u32)
}
