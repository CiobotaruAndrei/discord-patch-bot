use discord_patch_bot_logic as logic;
use napi_derive::napi;

use crate::shapes::{to_game_data, FuzzyMatchResult, GameCandidate};

#[napi]
pub fn find_game_keys(text: String, games: Vec<GameCandidate>, max_input: u32) -> FuzzyMatchResult {
  let result = logic::find_game_keys(&text, &to_game_data(games), max_input as usize);
  FuzzyMatchResult { game_key: result.game_key, suggestion_key: result.suggestion_key }
}
