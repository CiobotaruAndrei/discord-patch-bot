use discord_patch_bot_logic as logic;
use napi_derive::napi;

#[napi(object)]
pub struct ListingAnchor {
  pub href: String,
  pub raw_text: String,
}

#[napi(object)]
pub struct RankedListingResult {
  pub href: String,
  pub text: String,
}

#[napi]
pub fn extract_and_rank_listing_candidates(
  anchors: Vec<ListingAnchor>,
  keywords: Vec<String>,
  max_results: u32,
) -> Vec<RankedListingResult> {
  let data: Vec<logic::ListingAnchorData> = anchors
    .into_iter()
    .map(|anchor| logic::ListingAnchorData { href: anchor.href, raw_text: anchor.raw_text })
    .collect();
  logic::extract_and_rank_listing_candidates(&data, &keywords, max_results as usize)
    .into_iter()
    .map(|candidate| RankedListingResult { href: candidate.href, text: candidate.text })
    .collect()
}
