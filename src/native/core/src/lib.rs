mod executable;
mod executable_heuristics;
mod executable_types;
mod hashing;
mod inspection;
mod inspection_archives;
mod inspection_budgets;
mod inspection_bytes;
mod inspection_indicators;
mod inspection_ole;
mod inspection_pdf;
mod inspection_verdict;
mod native_archive;
mod magic;
mod magic_encoding;
mod magic_mime_table;
mod magic_signatures;
mod msi_database;
mod pdf_structure;
mod listing_rank;
mod text;
mod updates;
mod url_identity;
mod chm_listing;
mod code_disassembly;
mod mspack_container;
mod similarity_corpus;
mod similarity_hash;
mod document_text;
mod pdf_vector;
mod visual;
mod yara_rules;

pub use code_disassembly::{
  code_indicators, disassemble_code, disassembly_available, DecodedInstruction, DisassemblyLimits,
  DisassemblyOutcome, DisassemblyReport,
};
pub use executable::{analyze_executable, executable_analysis_available, locate_code_region};
pub use executable_heuristics::{analysis_blind_spots, looks_like_executable, shannon_entropy};
pub use executable_types::{CodeRegion, ExecutableLimits, ExecutableOutcome, ExecutableReport, ExecutableSection};
pub use hashing::{deal_hash, normalize_deal_state, stable_update_id};
pub use listing_rank::{
  extract_and_rank_listing_candidates, score_listing_candidate,
  ListingAnchorData, RankedListingCandidate,
};
pub use magic::{inspect_magic, libmagic_available, MagicReport};
pub use msi_database::{
  msi_database_available, read_msi_database, MsiCustomAction, MsiDatabaseOutcome, MsiDatabaseReport, MsiLimits,
};
pub use native_archive::{
  decode_native_archive, native_archive_available, NativeArchiveEntry, NativeArchiveOutcome,
};
pub use similarity_corpus::{categories, fuzzy_sample_count, nearest_fuzzy_sample, similar_sample_indicators, digest_of, known_sample_indicators, hostile_sample_count, lookup_by_digest, LabeledSample, LABELED_CORPUS, LABELED_CORPUS_VERSION};
pub use similarity_hash::{
  classify_distance, fuzzy_digest, fuzzy_digest_len, fuzzy_distance, fuzzy_hashing_available, min_fuzzy_input_bytes,
  FuzzyMatchLimits, Proximity,
};
pub use chm_listing::{is_chm, list_chm_entries, ChmListingLimits};
pub use mspack_container::{
  container_decode_available, decode_ms_container, is_cabinet, is_compiled_help, looks_like_ms_container,
  ContainerDecodeLimits, ContainerOutcome, ContainerReport, DecodedEntry,
};
pub use document_text::{extract_pdf_text, find_url_hosts, DocumentTextLimits};
pub use inspection::{container_signature, uninspectable_format};
pub use inspection::inspect_untrusted_content;
pub use inspection_budgets::InspectionLimits;
pub use inspection_indicators::document_indicators;
pub use inspection_ole::{decode_msi_stream_name, inspect_compound_file_binary};
pub use inspection_pdf::has_obfuscated_pdf_action_name;
pub use inspection_verdict::InspectionReport;
pub use pdf_structure::{
  count_revisions, inspect_pdf_structure, needs_structural_escalation, qpdf_available,
  PdfStructureLimits, PdfStructureOutcome, PdfStructureReport,
};
pub use text::{clean_text, levenshtein, normalize_title_for_dedupe};
pub use updates::extract_date_score;
pub use pdf_vector::{collect_filled_rectangles, rasterize_filled_rectangles, VectorRaster, VectorRasterLimits};
pub use visual::{
  embedded_jpeg_preview, iso_bmff_image_brand, looks_like_image, payload_looks_like_url, png_from_samples, scan_visual_codes, visual_analysis_available, VisualCode,
  VisualLimits, VisualOutcome,
};
pub use url_identity::{analyze_url_host, BrandIdentity, UrlIdentityReport};
pub use yara_rules::{
  load_yara_rules, scan_yara, yara_available, yara_ruleset_info, YaraMatch, YaraRulesetInfo, YaraScanReport,
};

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn levenshtein_known_distances() {
    assert_eq!(levenshtein("abc", "abc"), 0);
    assert_eq!(levenshtein("kitten", "sitting"), 3);
    assert_eq!(levenshtein("", "abc"), 3);
  }

  #[test]
  fn stable_update_id_is_deterministic_and_distinct() {
    let a = stable_update_id("Patch 1", "https://example.com/1");
    let b = stable_update_id("Patch 1", "https://example.com/1");
    let c = stable_update_id("Patch 2", "https://example.com/2");
    assert_eq!(a, b);
    assert_ne!(a, c);
    assert!(!a.is_empty());
  }

  #[test]
  fn deal_hash_is_deterministic_and_distinct() {
    let a = deal_hash("Steam", "570", "", "Dota", "0", "20", "100");
    let b = deal_hash("Steam", "570", "", "Dota", "0", "20", "100");
    let c = deal_hash("Steam", "730", "", "CS", "0", "20", "100");
    assert_eq!(a, b);
    assert_ne!(a, c);
    assert!(!a.is_empty());
  }

  #[test]
  fn deal_hash_epic_strips_prefix_and_fallback_uses_normalized_title() {
    let with_prefix = deal_hash("Epic Games", "", "epic_abc", "Game", "0", "20", "100");
    let without_prefix = deal_hash("Epic Games", "", "abc", "Game", "0", "20", "100");
    assert_eq!(with_prefix, without_prefix);
    let fallback_a = deal_hash("GOG", "", "", "Game\u{2122} Deluxe", "0", "20", "100");
    let fallback_b = deal_hash("GOG", "", "", "game   deluxe", "0", "20", "100");
    assert_eq!(fallback_a, fallback_b);
  }

  #[test]
  fn clean_text_strips_tags_entities_and_whitespace() {
    assert_eq!(clean_text("<p>Hello&nbsp;world</p>"), "Hello world");
    assert_eq!(clean_text("a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39;"), "a & b <c> \"d\" 'e'");
    assert_eq!(clean_text("  spatii \t multiple \n aici  "), "spatii multiple aici");
    assert_eq!(clean_text("diacritice șț rămân"), "diacritice șț rămân");
    assert_eq!(clean_text(""), "");
  }

  #[test]
  fn normalize_title_for_dedupe_drops_marks_and_punctuation() {
    assert_eq!(normalize_title_for_dedupe("Game\u{2122}: Deluxe \u{00ae} Edition!"), "game deluxe edition");
    assert_eq!(normalize_title_for_dedupe("  Spaced   Out  "), "spaced out");
  }

  #[test]
  fn extract_date_score_finds_leftmost_valid_date() {
    let leftmost = extract_date_score("https://x.com/2024-03-15/alt/2025-01-01");
    let single = extract_date_score("https://x.com/2024-03-15/");
    assert_eq!(leftmost, single);
    assert!(single > 0.0);
    assert_eq!(extract_date_score("https://x.com/2024-13-15/"), 0.0);
    assert_eq!(extract_date_score("https://x.com/2023-02-29/"), 0.0);
    assert!(extract_date_score("https://x.com/2024-02-29/") > 0.0);
    assert_eq!(extract_date_score("https://x.com/fara-data/"), 0.0);
  }

  #[test]
  fn score_listing_candidate_counts_keywords_once_each() {
    let keywords = vec!["patch".to_string(), "notes".to_string(), "".to_string()];
    assert_eq!(score_listing_candidate("https://x.com/patch", "Patch notes", &keywords), 2);
    assert_eq!(score_listing_candidate("https://x.com", "nimic", &keywords), 0);
    assert_eq!(score_listing_candidate("https://x.com/patch", "patch", &[]), 0);
  }

  fn anchor(href: &str, raw_text: &str) -> ListingAnchorData {
    ListingAnchorData { href: href.to_string(), raw_text: raw_text.to_string() }
  }

  #[test]
  fn extract_and_rank_batch_cleans_dedupes_filters_and_ranks() {
    let anchors = vec![
      anchor("https://x.com/old", "<b>Community</b> article"),
      anchor("https://x.com/2024-05-01/patch", "  Patch   notes  "),
      anchor("https://x.com/2024-05-01/patch", "duplicate of the same href"),
      anchor("https://x.com/2024-06-01/patch", "Latest patch"),
    ];
    let ranked = extract_and_rank_listing_candidates(&anchors, &["patch".to_string()], 0);
    let order: Vec<&str> = ranked.iter().map(|c| c.href.as_str()).collect();
    assert_eq!(order, vec!["https://x.com/2024-06-01/patch", "https://x.com/2024-05-01/patch"]);
    assert_eq!(ranked[1].text, "Patch notes", "textul e curatat inainte de returnare");
  }

  #[test]
  fn extract_and_rank_batch_without_keywords_keeps_all_by_date_then_position() {
    let anchors = vec![
      anchor("https://x.com/no-date", "prima"),
      anchor("https://x.com/2024-06-01/a", "a doua"),
      anchor("https://x.com/2024-07-01/b", "a treia"),
    ];
    let ranked = extract_and_rank_listing_candidates(&anchors, &[], 0);
    let order: Vec<&str> = ranked.iter().map(|c| c.href.as_str()).collect();
    assert_eq!(order, vec!["https://x.com/2024-07-01/b", "https://x.com/2024-06-01/a", "https://x.com/no-date"]);
  }

  #[test]
  fn extract_and_rank_batch_respects_max_results() {
    let anchors = vec![
      anchor("https://x.com/2024-01-01/patch", "patch one"),
      anchor("https://x.com/2024-02-01/patch", "patch two"),
      anchor("https://x.com/2024-03-01/patch", "patch three"),
    ];
    let ranked = extract_and_rank_listing_candidates(&anchors, &["patch".to_string()], 2);
    assert_eq!(ranked.len(), 2, "returneaza doar cei mai buni max_results candidati");
    assert_eq!(ranked[0].href, "https://x.com/2024-03-01/patch");
  }

  #[test]
  fn extract_and_rank_batch_drops_zero_score_when_keywords_present() {
    let anchors = vec![
      anchor("https://x.com/irrelevant", "nimic relevant"),
      anchor("https://x.com/patch", "patch notes"),
    ];
    let ranked = extract_and_rank_listing_candidates(&anchors, &["patch".to_string()], 0);
    assert_eq!(ranked.len(), 1);
    assert_eq!(ranked[0].href, "https://x.com/patch");
  }

  #[test]
  fn normalize_deal_state_trims_and_lowercases() {
    assert_eq!(normalize_deal_state(" 10.00 ", "20.00", " 50 "), "10.00:20.00:50");
    assert_eq!(normalize_deal_state("Free", "0", "0"), "free:0:0");
  }
}
