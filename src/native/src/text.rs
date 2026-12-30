use discord_patch_bot_logic as logic;
use napi_derive::napi;

#[napi]
pub fn clean_text(text: String) -> String {
  logic::clean_text(&text)
}

#[napi]
pub fn stable_update_id(title: String, link: String) -> String {
  logic::stable_update_id(&title, &link)
}

#[napi]
pub fn deal_hash(
  store: String,
  steam_app_id: String,
  id: String,
  title: String,
  sale_price: String,
  normal_price: String,
  savings: String,
) -> String {
  logic::deal_hash(&store, &steam_app_id, &id, &title, &sale_price, &normal_price, &savings)
}
