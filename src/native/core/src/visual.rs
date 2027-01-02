pub struct VisualLimits {
  pub max_pixels: u64,
  pub max_dimension: u32,
  pub max_codes: usize,
  pub max_payload_bytes: usize,
  pub max_scanned_pixels: u32,
}

impl Default for VisualLimits {
  fn default() -> Self {
    Self { max_pixels: 16_000_000, max_dimension: 8_000, max_codes: 8, max_payload_bytes: 2_048, max_scanned_pixels: 1_000_000 }
  }
}

pub struct VisualCode {
  pub payload: String,
  pub looks_like_url: bool,
}

pub enum VisualOutcome {
  Unavailable(String),
  NotImage,
  Failed(String),
  Scanned { codes: Vec<VisualCode>, indicators: Vec<String> },
}

pub fn visual_analysis_available() -> bool {
  cfg!(feature = "visual")
}

pub fn looks_like_image(bytes: &[u8]) -> bool {
  if bytes.len() < 8 {
    return false;
  }
  let png = bytes.starts_with(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let jpeg = bytes.starts_with(&[0xff, 0xd8, 0xff]);
  let gif = bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a");
  let bmp = bytes.len() >= 18 && bytes.starts_with(b"BM") && [12, 40, 52, 56, 64, 108, 124].contains(&bytes[14]) && bytes[15..18] == [0, 0, 0];
  let webp = bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP";
  png || jpeg || gif || bmp || webp
}

#[cfg(feature = "visual")]
pub fn png_from_samples(width: u32, height: u32, channels: u32, samples: &[u8]) -> Option<Vec<u8>> {
  if width == 0 || height == 0 {
    return None;
  }
  if u64::from(width) * u64::from(height) * u64::from(channels) != samples.len() as u64 {
    return None;
  }
  let dynamic = match channels {
    1 => image::DynamicImage::ImageLuma8(image::GrayImage::from_raw(width, height, samples.to_vec())?),
    3 => image::DynamicImage::ImageRgb8(image::RgbImage::from_raw(width, height, samples.to_vec())?),
    _ => return None
  };
  let mut png = Vec::new();
  dynamic.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).ok()?;
  Some(png)
}

#[cfg(not(feature = "visual"))]
pub fn png_from_samples(_width: u32, _height: u32, _channels: u32, _samples: &[u8]) -> Option<Vec<u8>> {
  None
}

const ISO_BMFF_IMAGE_BRANDS: &[(&[u8; 4], &str)] = &[
  (b"heic", "HEIC"),
  (b"heix", "HEIC"),
  (b"heim", "HEIC"),
  (b"heis", "HEIC"),
  (b"hevc", "HEIC"),
  (b"mif1", "HEIF"),
  (b"msf1", "HEIF"),
  (b"avif", "AVIF"),
  (b"avis", "AVIF")
];

pub fn iso_bmff_image_brand(bytes: &[u8]) -> Option<&'static str> {
  if bytes.len() < 16 || &bytes[4..8] != b"ftyp" {
    return None;
  }
  let declared = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
  let box_end = declared.clamp(16, bytes.len().min(256));
  let mut cursor = 8;
  while cursor + 4 <= box_end {
    if cursor != 12 {
      let candidate = &bytes[cursor..cursor + 4];
      if let Some((_, label)) = ISO_BMFF_IMAGE_BRANDS.iter().find(|(brand, _)| *brand == candidate) {
        return Some(label);
      }
    }
    cursor += 4;
  }
  None
}

pub fn embedded_jpeg_preview(bytes: &[u8], max_scan: usize) -> Option<&[u8]> {
  let window = &bytes[..bytes.len().min(max_scan)];
  let start = window.windows(3).position(|chunk| chunk == [0xff, 0xd8, 0xff])?;
  let tail = &window[start..];
  let end = tail.windows(2).rposition(|chunk| chunk == [0xff, 0xd9])?;
  if end < 4 {
    return None;
  }
  Some(&tail[..end + 2])
}

pub fn payload_looks_like_url(payload: &str) -> bool {
  let lower = payload.trim().to_lowercase();
  lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("ftp://")
}

#[cfg(feature = "visual")]
fn describe_format(format: zxingcpp::BarcodeFormat) -> &'static str {
  use zxingcpp::BarcodeFormat;
  match format {
    BarcodeFormat::QRCode | BarcodeFormat::MicroQRCode | BarcodeFormat::RMQRCode => "cod QR",
    BarcodeFormat::DataMatrix => "cod DataMatrix",
    BarcodeFormat::Aztec => "cod Aztec",
    BarcodeFormat::PDF417 => "cod PDF417",
    BarcodeFormat::MaxiCode => "cod MaxiCode",
    _ => "cod de bare",
  }
}

#[cfg(feature = "visual")]
mod engine {
  use super::*;
  use super::describe_format;
  use image::ImageReader;
  use std::io::Cursor;

  const UNREADABLE: &str = "imaginea nu a putut fi citita";

  fn shrink_for_scan(luma: image::GrayImage, max_pixels: u32) -> image::GrayImage {
    let (width, height) = luma.dimensions();
    let ratio = (f64::from(max_pixels) / (f64::from(width) * f64::from(height))).sqrt();
    if ratio >= 1.0 {
      return luma;
    }
    let side = |length: u32| ((f64::from(length) * ratio) as u32).max(1);
    image::imageops::thumbnail(&luma, side(width), side(height))
  }

  pub fn scan(bytes: &[u8], limits: &VisualLimits) -> VisualOutcome {
    if !looks_like_image(bytes) {
      return VisualOutcome::NotImage;
    }
    let reader = match ImageReader::new(Cursor::new(bytes)).with_guessed_format() {
      Ok(reader) => reader,
      Err(_) => return VisualOutcome::Failed(UNREADABLE.to_string()),
    };
    let dimensions = match reader.into_dimensions() {
      Ok(dimensions) => dimensions,
      Err(_) => return VisualOutcome::Failed(UNREADABLE.to_string()),
    };
    if dimensions.0 > limits.max_dimension || dimensions.1 > limits.max_dimension {
      return VisualOutcome::Failed(format!(
        "imaginea depaseste plafonul de {} pixeli pe o latura",
        limits.max_dimension
      ));
    }
    if u64::from(dimensions.0) * u64::from(dimensions.1) > limits.max_pixels {
      return VisualOutcome::Failed(format!("imaginea depaseste plafonul de {} pixeli", limits.max_pixels));
    }

    let decoded = match ImageReader::new(Cursor::new(bytes)).with_guessed_format() {
      Ok(reader) => match reader.decode() {
        Ok(image) => image,
        Err(_) => return VisualOutcome::Failed(UNREADABLE.to_string()),
      },
      Err(_) => return VisualOutcome::Failed(UNREADABLE.to_string()),
    };

    let luma = shrink_for_scan(decoded.to_luma8(), limits.max_scanned_pixels);
    let view = match zxingcpp::ImageView::from_slice(
      luma.as_raw(),
      luma.width(),
      luma.height(),
      zxingcpp::ImageFormat::Lum,
    ) {
      Ok(view) => view,
      Err(_) => return VisualOutcome::Failed(UNREADABLE.to_string()),
    };

    let reader = zxingcpp::BarcodeReader::new()
      .try_harder(true)
      .try_rotate(true)
      .try_invert(true)
      .max_number_of_symbols(limits.max_codes as i32 + 1);
    let barcodes = match reader.from(&view) {
      Ok(barcodes) => barcodes,
      Err(_) => return VisualOutcome::Failed(UNREADABLE.to_string()),
    };

    let valid: Vec<&zxingcpp::Barcode> = barcodes.iter().filter(|barcode| barcode.is_valid()).collect();
    let mut codes: Vec<VisualCode> = Vec::new();
    let mut indicators: Vec<String> = Vec::new();

    for barcode in valid.iter().take(limits.max_codes) {
      let mut payload = barcode.text();
      let mut end = payload.len().min(limits.max_payload_bytes);
      while !payload.is_char_boundary(end) {
        end -= 1;
      }
      payload.truncate(end);
      let looks_like_url = payload_looks_like_url(&payload);
      let symbology = describe_format(barcode.format());
      if looks_like_url {
        indicators.push(format!("{} care contine un link", symbology));
      } else {
        indicators.push(format!("{} in imagine", symbology));
      }
      codes.push(VisualCode { payload, looks_like_url });
    }
    if valid.len() > limits.max_codes {
      indicators.push(format!("imaginea contine mai mult de {} coduri; restul nu au fost citite", limits.max_codes));
    }

    let mut deduped: Vec<String> = Vec::new();
    for indicator in indicators {
      if !deduped.contains(&indicator) {
        deduped.push(indicator);
      }
    }
    VisualOutcome::Scanned { codes, indicators: deduped }
  }
}

#[cfg(not(feature = "visual"))]
mod engine {
  use super::*;

  pub fn scan(bytes: &[u8], _limits: &VisualLimits) -> VisualOutcome {
    if !looks_like_image(bytes) {
      return VisualOutcome::NotImage;
    }
    VisualOutcome::Unavailable(
      "analiza vizuala nu este compilata in acest build (feature `visual` dezactivat)".to_string(),
    )
  }
}

pub fn scan_visual_codes(bytes: &[u8], limits: &VisualLimits) -> VisualOutcome {
  engine::scan(bytes, limits)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn detectia_de_imagine_acopera_formatele_uzuale_si_respinge_restul() {
    assert!(looks_like_image(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    assert!(looks_like_image(&[0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]));
    assert!(looks_like_image(b"GIF89a__"));
    assert!(!looks_like_image(b"%PDF-1.7"));
    assert!(!looks_like_image(b"PK\x03\x04____"));
    assert!(!looks_like_image(b""));
  }

  #[test]
  fn un_continut_care_nu_e_imagine_nu_e_tratat_ca_esec() {
    let outcome = scan_visual_codes(b"%PDF-1.7 document", &VisualLimits::default());
    assert!(matches!(outcome, VisualOutcome::NotImage));
  }

  #[test]
  fn payload_ul_de_link_e_recunoscut_dar_textul_obisnuit_nu() {
    assert!(payload_looks_like_url("https://example.com/a"));
    assert!(payload_looks_like_url("  HTTP://EXAMPLE.COM  "));
    assert!(!payload_looks_like_url("doar un text"));
    assert!(!payload_looks_like_url("javascript:alert(1)"));
  }

  #[cfg(feature = "visual")]
  fn render_barcode(format: zxingcpp::BarcodeFormat, payload: &str) -> image::GrayImage {
    let barcode = zxingcpp::BarcodeCreator::new(format).from_str(payload).expect("codul se genereaza");
    let bitmap = barcode
      .to_image_with(&zxingcpp::BarcodeWriter::new().scale(4))
      .expect("codul se randeaza");
    let width = bitmap.width() as u32;
    let height = bitmap.height() as u32;
    image::GrayImage::from_raw(width, height, bitmap.data()).expect("dimensiunile corespund")
  }

  #[cfg(feature = "visual")]
  fn png_of(image: &image::GrayImage) -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageLuma8(image.clone())
      .write_to(&mut out, image::ImageFormat::Png)
      .expect("PNG-ul se codifica");
    out.into_inner()
  }

  #[cfg(feature = "visual")]
  #[test]
  fn formatele_pe_care_un_decodor_doar_qr_nu_le_putea_citi_sunt_acum_decodate() {
    for (format, payload) in [
      (zxingcpp::BarcodeFormat::DataMatrix, "https://exemplu.test/datamatrix"),
      (zxingcpp::BarcodeFormat::Aztec, "https://exemplu.test/aztec"),
      (zxingcpp::BarcodeFormat::PDF417, "https://exemplu.test/pdf417"),
    ] {
      let bytes = png_of(&render_barcode(format, payload));
      match scan_visual_codes(&bytes, &VisualLimits::default()) {
        VisualOutcome::Scanned { codes, indicators } => {
          assert_eq!(codes.len(), 1, "{:?} produce exact un cod decodat", format);
          assert_eq!(codes[0].payload, payload, "payload-ul {:?} e citit integral", format);
          assert!(codes[0].looks_like_url, "payload-ul e recunoscut ca link");
          assert!(
            indicators.iter().any(|value| value.contains("care contine un link")),
            "indicatorul spune ca e un link: {:?}",
            indicators
          );
        }
        other => panic!(
          "{:?} trebuie decodat; un decodor doar-QR il rata complet ({})",
          format,
          match other {
            VisualOutcome::NotImage => "NotImage".to_string(),
            VisualOutcome::Failed(detail) => detail,
            VisualOutcome::Unavailable(detail) => detail,
            _ => "altceva".to_string(),
          }
        ),
      }
    }
  }

  #[cfg(feature = "visual")]
  #[test]
  fn simbologia_decodata_apare_in_indicator_nu_e_toata_numita_cod_qr() {
    let bytes = png_of(&render_barcode(zxingcpp::BarcodeFormat::DataMatrix, "text simplu"));
    match scan_visual_codes(&bytes, &VisualLimits::default()) {
      VisualOutcome::Scanned { indicators, .. } => assert!(
        indicators.iter().any(|value| value.contains("DataMatrix")),
        "raportul spune ce simbologie a fost gasita: {:?}",
        indicators
      ),
      _ => panic!("codul DataMatrix trebuie decodat"),
    }
  }

  #[cfg(feature = "visual")]
  #[test]
  fn o_imagine_corupta_raporteaza_esec_cu_motiv_nu_un_raport_gol() {
    let mut fake_png = vec![0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    fake_png.extend_from_slice(&[0u8; 32]);
    match scan_visual_codes(&fake_png, &VisualLimits::default()) {
      VisualOutcome::Failed(detail) => assert!(!detail.is_empty()),
      VisualOutcome::Scanned { codes, .. } => assert!(codes.is_empty()),
      other => panic!("asteptam esec sau scanare goala: {}", match other {
        VisualOutcome::NotImage => "NotImage",
        VisualOutcome::Unavailable(_) => "Unavailable",
        _ => "altceva",
      }),
    }
  }

  #[cfg(feature = "visual")]
  fn tiny_png() -> Vec<u8> {
    use image::{ImageFormat, RgbImage};
    let mut out = std::io::Cursor::new(Vec::new());
    RgbImage::new(8, 8).write_to(&mut out, ImageFormat::Png).expect("PNG-ul de test se scrie");
    out.into_inner()
  }

  #[cfg(feature = "visual")]
  #[test]
  fn o_imagine_peste_plafonul_de_dimensiune_este_respinsa_inainte_de_decodare() {
    let png = tiny_png();
    let limits = VisualLimits { max_dimension: 4, ..VisualLimits::default() };
    match scan_visual_codes(&png, &limits) {
      VisualOutcome::Failed(detail) => assert!(detail.contains("plafonul"), "{detail}"),
      other => panic!("o imagine peste plafon trebuie respinsa: {}", match other {
        VisualOutcome::Scanned { .. } => "a fost scanata",
        VisualOutcome::NotImage => "NotImage",
        VisualOutcome::Unavailable(_) => "Unavailable",
        VisualOutcome::Failed(_) => unreachable!(),
      }),
    }
  }

  #[cfg(feature = "visual")]
  #[test]
  fn un_cod_dintr_o_poza_mare_se_citeste_dupa_micsorare() {
    let code = render_barcode(zxingcpp::BarcodeFormat::QRCode, "https://exemplu.test/cont");
    let code = image::imageops::resize(&code, code.width() * 3, code.height() * 3, image::imageops::FilterType::Nearest);
    let mut photo = image::GrayImage::from_pixel(4000, 3000, image::Luma([200]));
    image::imageops::overlay(&mut photo, &code, 1200, 900);
    match scan_visual_codes(&png_of(&photo), &VisualLimits::default()) {
      VisualOutcome::Scanned { codes, .. } => assert_eq!(codes.len(), 1),
      _ => panic!("poza mare trebuie scanata"),
    }
  }

  #[cfg(feature = "visual")]
  #[test]
  fn o_imagine_valida_fara_cod_qr_este_scanata_si_nu_produce_indicatori() {
    let png = tiny_png();
    match scan_visual_codes(&png, &VisualLimits::default()) {
      VisualOutcome::Scanned { codes, indicators } => {
        assert!(codes.is_empty(), "o imagine goala nu contine coduri");
        assert!(indicators.is_empty(), "fara cod nu se inventeaza indicatori: {indicators:?}");
      }
      VisualOutcome::Failed(detail) => panic!("o imagine valida trebuie scanata: {detail}"),
      _ => panic!("asteptam o scanare"),
    }
  }
}
