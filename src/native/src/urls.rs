use discord_patch_bot_logic as logic;
use napi_derive::napi;

#[napi(object)]
pub struct BrandIdentityJs {
  pub name: String,
  pub labels: Vec<String>,
  pub domains: Vec<String>,
}

#[napi(object)]
pub struct UrlIdentityReportJs {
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

#[napi]
pub fn analyze_url_host(host: String, brands: Vec<BrandIdentityJs>) -> UrlIdentityReportJs {
  let brands: Vec<logic::BrandIdentity> = brands
    .into_iter()
    .map(|brand| logic::BrandIdentity { name: brand.name, labels: brand.labels, domains: brand.domains })
    .collect();
  let report = logic::analyze_url_host(&host, &brands);
  UrlIdentityReportJs {
    host_unicode: report.host_unicode,
    host_punycode: report.host_punycode,
    registrable_domain: report.registrable_domain,
    public_suffix: report.public_suffix,
    skeleton: report.skeleton,
    scripts: report.scripts,
    restriction_level: report.restriction_level,
    brand_match: report.brand_match,
    brand_findings: report.brand_findings,
    indicators: report.indicators,
    unicode_version: report.unicode_version,
  }
}
