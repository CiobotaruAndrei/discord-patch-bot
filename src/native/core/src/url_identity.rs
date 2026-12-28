pub struct UrlIdentityReport {
  pub host_unicode: String,
  pub host_punycode: String,
  pub registrable_domain: String,
  pub public_suffix: String,
  pub skeleton: String,
  pub scripts: String,
  pub restriction_level: String,
  pub brand_match: String,
  pub brand_findings: Vec<String>,
  pub indicators: Vec<String>,
  pub unicode_version: String,
}

pub struct BrandIdentity {
  pub name: String,
  pub labels: Vec<String>,
  pub domains: Vec<String>,
}

#[cfg(feature = "url-identity")]
const LURE_WORDS: &[&str] = &[
  "airdrop", "gift", "gifts", "login", "nitro", "security", "signin", "support", "verification", "verify",
];

#[cfg(feature = "url-identity")]
mod engine {
  use super::*;
  use unicode_security::mixed_script::AugmentedScriptSet;
  use unicode_security::{skeleton, MixedScript, RestrictionLevel, RestrictionLevelDetection, UNICODE_VERSION};

  fn describe_level(level: RestrictionLevel) -> &'static str {
    match level {
      RestrictionLevel::ASCIIOnly => "doar ASCII",
      RestrictionLevel::SingleScript => "un singur alfabet",
      RestrictionLevel::HighlyRestrictive => "restrictiv",
      RestrictionLevel::ModeratelyRestrictive => "moderat restrictiv",
      RestrictionLevel::MinimallyRestrictive => "minim restrictiv",
      RestrictionLevel::Unrestricted => "nerestrictionat",
    }
  }

  fn split_suffix(host: &str) -> (String, String) {
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).into_owned();
    let domain = psl::domain(host.as_bytes()).map(|value| text(value.as_bytes()));
    let suffix = psl::suffix(host.as_bytes()).map(|value| text(value.as_bytes()));
    (domain.unwrap_or_default(), suffix.unwrap_or_default())
  }

  fn skeleton_of(value: &str) -> String {
    skeleton(value).collect::<String>()
  }

  fn belongs_to(host: &str, domain: &str) -> bool {
    host.strip_suffix(domain).is_some_and(|rest| rest.is_empty() || rest.ends_with('.'))
  }

  fn lure_word(label_skeleton: &str, brand_skeleton: &str) -> Option<&'static str> {
    let tokens: Vec<&str> = label_skeleton.split('-').collect();
    let has_brand = tokens.contains(&brand_skeleton);
    LURE_WORDS.iter().copied().find(|lure| {
      let lure_skeleton = skeleton_of(lure);
      tokens.iter().any(|token| {
        (has_brand && *token == lure_skeleton)
          || token.strip_prefix(brand_skeleton) == Some(lure_skeleton.as_str())
          || token.strip_suffix(brand_skeleton) == Some(lure_skeleton.as_str())
      })
    })
  }

  const TYPO_LABEL_MIN_CHARS: usize = 6;
  const LONG_LABEL_MIN_CHARS: usize = 12;
  const LONG_LABEL_MAX_EDITS: usize = 2;

  fn drops_one(longer: &[char], shorter: &[char], allowed: impl Fn(usize) -> bool) -> bool {
    longer.len() == shorter.len() + 1
      && (0..longer.len()).any(|skip| allowed(skip) && longer[..skip] == shorter[..skip] && longer[skip + 1..] == shorter[skip..])
  }

  fn is_keyboard_slip(candidate: &[char], owned: &[char]) -> bool {
    if drops_one(owned, candidate, |_| true) {
      return true;
    }
    if drops_one(candidate, owned, |index| index > 0 && candidate[index] == candidate[index - 1]) {
      return true;
    }
    if candidate.len() != owned.len() {
      return false;
    }
    let changed: Vec<usize> = (0..owned.len()).filter(|index| candidate[*index] != owned[*index]).collect();
    match changed.as_slice() {
      [only] => matches!((candidate[*only], owned[*only]), ('i' | 'l' | '1' | 'j', 'i' | 'l') | ('0', 'o')),
      [first, second] => *second == first + 1 && candidate[*first] == owned[*second] && candidate[*second] == owned[*first],
      _ => false,
    }
  }

  fn looks_mistyped(candidate: &str, owned: &str) -> bool {
    if candidate == owned {
      return false;
    }
    let candidate_chars: Vec<char> = candidate.chars().collect();
    let owned_chars: Vec<char> = owned.chars().collect();
    if owned_chars.len() < TYPO_LABEL_MIN_CHARS || candidate_chars.len().abs_diff(owned_chars.len()) > LONG_LABEL_MAX_EDITS {
      return false;
    }
    is_keyboard_slip(&candidate_chars, &owned_chars)
      || (owned_chars.len() >= LONG_LABEL_MIN_CHARS && crate::levenshtein(candidate, owned) <= LONG_LABEL_MAX_EDITS)
  }

  fn mistyped_label<'a>(registrable_label: &str, brand: &'a BrandIdentity) -> Option<&'a str> {
    if brand.labels.iter().any(|owned| registrable_label.split('-').any(|token| token == owned)) {
      return None;
    }
    brand
      .labels
      .iter()
      .find(|owned| registrable_label.split('-').any(|token| looks_mistyped(token, owned)))
      .map(String::as_str)
  }

  struct HostParts<'a> {
    ascii: &'a str,
    registrable: &'a str,
    registrable_label: &'a str,
    subdomains: Vec<&'a str>,
  }

  fn brand_finding(host: &HostParts, brand: &BrandIdentity) -> Option<String> {
    let name = &brand.name;
    let registrable = host.registrable;
    let label_skeleton = skeleton_of(host.registrable_label);
    if brand.labels.iter().any(|label| host.registrable_label != label && label_skeleton == skeleton_of(label)) {
      return Some(format!("domeniul {registrable} arata identic cu {name}, dar este scris cu alte caractere"));
    }
    let embedded = brand.domains.iter().find(|domain| host.ascii.starts_with(&format!("{domain}.")) || host.ascii.contains(&format!(".{domain}.")));
    if let Some(domain) = embedded {
      return Some(format!("adresa contine {domain}, dar domeniul inregistrat este {registrable}"));
    }
    if let Some(owned) = mistyped_label(host.registrable_label, brand) {
      return Some(format!("domeniul {registrable} seamana cu {owned} ({name}), dar este scris gresit"));
    }
    let nested = host.subdomains.iter().skip(1).any(|label| {
      let candidate = skeleton_of(label);
      brand.labels.iter().any(|owned| candidate == skeleton_of(owned))
    });
    if nested {
      return Some(format!("numele {name} apare intr-un subdomeniu, dar domeniul inregistrat este {registrable}"));
    }
    brand
      .labels
      .iter()
      .find_map(|label| lure_word(&label_skeleton, &skeleton_of(label)))
      .map(|lure| format!("domeniul {registrable} combina numele {name} cu un cuvant folosit in inselatorii ({lure})"))
  }

  pub fn analyze(host: &str, brands: &[BrandIdentity]) -> UrlIdentityReport {
    let trimmed = host.trim().trim_end_matches('.').to_lowercase();
    let (unicode_host, _) = idna::domain_to_unicode(&trimmed);
    let punycode_host = idna::domain_to_ascii(&trimmed).unwrap_or_else(|_| trimmed.clone());

    let mut indicators: Vec<String> = Vec::new();
    let scripts = AugmentedScriptSet::from(unicode_host.as_str());
    let level = unicode_host.detect_restriction_level();
    let host_skeleton = skeleton(&unicode_host).collect::<String>();

    if punycode_host.contains("xn--") {
      indicators.push("domeniu scris cu caractere non-ASCII (Punycode)".to_string());
    }
    if !unicode_host.is_single_script() && !unicode_host.is_ascii() {
      indicators.push(format!("domeniul amesteca mai multe alfabete ({scripts})"));
    }
    if level > RestrictionLevel::ModeratelyRestrictive {
      indicators.push(format!("domeniul are un nivel de restrictie Unicode slab ({})", describe_level(level)));
    }

    let (registrable_domain, public_suffix) = split_suffix(&punycode_host);
    let (registrable_unicode, _) = idna::domain_to_unicode(&registrable_domain);
    let registrable_label = registrable_unicode.split('.').next().unwrap_or_default();
    let subdomains: Vec<&str> = unicode_host
      .strip_suffix(registrable_unicode.as_str())
      .unwrap_or_default()
      .split('.')
      .filter(|label| !label.is_empty())
      .skip_while(|label| *label == "www")
      .collect();
    let host = HostParts { ascii: &punycode_host, registrable: &registrable_domain, registrable_label, subdomains };
    let official = brands.iter().any(|brand| brand.domains.iter().any(|domain| belongs_to(&punycode_host, domain)));

    let mut brand_match = String::new();
    let mut brand_findings: Vec<String> = Vec::new();
    if !official && !registrable_domain.is_empty() {
      for brand in brands {
        if let Some(finding) = brand_finding(&host, brand) {
          if brand_match.is_empty() {
            brand_match = brand.name.clone();
          }
          brand_findings.push(finding);
        }
      }
    }

    let mut deduped: Vec<String> = Vec::new();
    for indicator in indicators {
      if !deduped.contains(&indicator) {
        deduped.push(indicator);
      }
    }

    UrlIdentityReport {
      host_unicode: unicode_host,
      host_punycode: punycode_host,
      registrable_domain,
      public_suffix,
      skeleton: host_skeleton,
      scripts: scripts.to_string(),
      restriction_level: describe_level(level).to_string(),
      brand_match,
      brand_findings,
      indicators: deduped,
      unicode_version: format!("{}.{}.{}", UNICODE_VERSION.0, UNICODE_VERSION.1, UNICODE_VERSION.2),
    }
  }
}

#[cfg(not(feature = "url-identity"))]
mod engine {
  use super::*;

  pub fn analyze(host: &str, _brands: &[BrandIdentity]) -> UrlIdentityReport {
    UrlIdentityReport {
      host_unicode: host.to_string(),
      host_punycode: host.to_string(),
      registrable_domain: String::new(),
      public_suffix: String::new(),
      skeleton: String::new(),
      scripts: String::new(),
      restriction_level: String::new(),
      brand_match: String::new(),
      brand_findings: Vec::new(),
      indicators: Vec::new(),
      unicode_version: String::new(),
    }
  }
}

pub fn analyze_url_host(host: &str, brands: &[BrandIdentity]) -> UrlIdentityReport {
  engine::analyze(host, brands)
}

#[cfg(all(test, feature = "url-identity"))]
mod tests {
  use super::*;

  fn brands() -> Vec<BrandIdentity> {
    let owned = |values: &[&str]| values.iter().map(|value| value.to_string()).collect::<Vec<String>>();
    vec![
      BrandIdentity {
        name: "Discord".to_string(),
        labels: owned(&["discord", "discordapp"]),
        domains: owned(&["discord.com", "discord.gg", "discordstatus.com"]),
      },
      BrandIdentity {
        name: "Steam".to_string(),
        labels: owned(&["steam", "steamcommunity", "steampowered"]),
        domains: owned(&["steamcommunity.com", "steampowered.com"]),
      },
    ]
  }

  fn findings(host: &str) -> Vec<String> {
    analyze_url_host(host, &brands()).brand_findings
  }

  #[test]
  fn domeniul_inregistrat_tine_cont_de_sufixele_publice_si_de_gazduirile_partajate() {
    for (host, registrable, suffix) in [
      ("login.discord.example.com", "example.com", "com"),
      ("shop.example.co.uk", "example.co.uk", "co.uk"),
      ("discord.github.io", "discord.github.io", "github.io"),
    ] {
      let report = analyze_url_host(host, &[]);
      assert_eq!(report.registrable_domain, registrable);
      assert_eq!(report.public_suffix, suffix);
    }
  }

  #[test]
  fn adresele_care_imita_un_brand_sunt_semnalate_cu_motivul_lor() {
    for (host, reason) in [
      ("login.discord.example.com", "subdomeniu"),
      ("www.login.steam.example.co.uk", "subdomeniu"),
      ("discord.com.evil.xyz", "contine discord.com"),
      ("trade.steamcommunity.com.evil.ru", "contine steamcommunity.com"),
      ("dis\u{0441}ord.com", "identic"),
      ("stearncommunity.com", "identic"),
      ("discord-nitro.xyz", "nitro"),
      ("free.discordgift.site", "gift"),
      ("login-steam.net", "login"),
      ("steamcomunity.com", "scris gresit"),
      ("steamcommunlty.com", "scris gresit"),
      ("steamcomminuty.ru", "scris gresit"),
      ("steampowred.com", "scris gresit"),
      ("steamcomunity-trade.com", "scris gresit"),
      ("trade.steamcomunity.com", "scris gresit"),
      ("dicsord.com", "scris gresit"),
      ("discrod.gg", "scris gresit"),
      ("dlscord.com", "scris gresit"),
      ("disc0rd.org", "scris gresit"),
      ("discorrd.com", "scris gresit"),
    ] {
      let found = findings(host);
      assert!(found.iter().any(|entry| entry.contains(reason)), "{host}: {found:?}");
    }
  }

  #[test]
  fn adresele_legitime_nu_sunt_semnalate() {
    for host in [
      "discord.com", "cdn.discord.com", "support.discord.com", "discordstatus.com", "store.steampowered.com",
      "steam.discord.com", "discord.js.org", "guide.discord.js.org", "discord.github.io", "discord.example.com",
      "www.discord.example.com", "steam.fandom.com", "steamdb.info", "steamcharts.com", "steamunlocked.net",
      "mainstream.example.com", "news.mainstream.com", "discord.ro", "discords.com", "steam-tracker.com",
      "discord-bots.example.com", "upstream.org", "example.com", "discard.com",
      "record.com", "discourse.org", "steal.com", "team.com", "stream.com", "community.com", "discordbots.org",
      "steamcommunity-guides.example.com", "empowered.com", "127.0.0.1", "localhost",
    ] {
      assert!(findings(host).is_empty(), "{host}: {:?}", findings(host));
    }
  }

  #[test]
  fn fara_branduri_raman_doar_indicatorii_de_caractere() {
    let report = analyze_url_host("dis\u{0441}ord.com", &[]);
    assert!(report.host_punycode.contains("xn--"), "{}", report.host_punycode);
    assert_ne!(report.host_unicode, report.host_punycode);
    assert!(report.brand_findings.is_empty());
    assert!(report.indicators.iter().any(|entry| entry.contains("Punycode")), "{:?}", report.indicators);
    assert!(report.indicators.iter().any(|entry| entry.contains("alfabete")), "{:?}", report.indicators);
  }

  #[test]
  fn un_domeniu_ascii_obisnuit_are_nivel_de_restrictie_curat_si_niciun_indicator() {
    let report = analyze_url_host("store.steampowered.com", &brands());
    assert_eq!(report.restriction_level, "doar ASCII");
    assert!(report.indicators.is_empty(), "{:?}", report.indicators);
    assert!(!report.unicode_version.is_empty());
  }
}
