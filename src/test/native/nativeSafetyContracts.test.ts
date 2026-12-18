import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const coreSrc = path.resolve(process.cwd(), "native", "core", "src");

test("nucleul Rust pastreaza garzile de siguranta UTF-8, bugete si homografe", () => {
  const docText = fs.readFileSync(path.join(coreSrc, "document_text.rs"), "utf8");
  assert.ok(docText.includes("host_din_url(&lower[start..])"));

  const visual = fs.readFileSync(path.join(coreSrc, "visual.rs"), "utf8");
  assert.ok(visual.includes("is_char_boundary"));

  const pdfVector = fs.readFileSync(path.join(coreSrc, "pdf_vector.rs"), "utf8");
  assert.ok(pdfVector.includes("committed.len() + pending.len() < limits.max_rectangles"));
  assert.ok(pdfVector.includes("max_pixel_writes"));

  const urlIdentity = fs.readFileSync(path.join(coreSrc, "url_identity.rs"), "utf8");
  assert.ok(urlIdentity.includes("idna::domain_to_unicode(&registrable_domain)"));
  assert.ok(urlIdentity.includes("is_brand_owned_label"));

  const pdfStructure = fs.readFileSync(path.join(coreSrc, "pdf_structure.rs"), "utf8");
  assert.ok(pdfStructure.includes("self.stop_reason = message.to_string();"));

  const nativeArchive = fs.readFileSync(path.join(coreSrc, "native_archive.rs"), "utf8");
  assert.ok(nativeArchive.includes("pub truncated: bool"));

  const archives = fs.readFileSync(path.join(coreSrc, "inspection_archives.rs"), "utf8");
  assert.ok(archives.includes("if entry.truncated"));
  assert.ok(archives.includes("if name.ends_with('/')"));

  const mspack = fs.readFileSync(path.join(coreSrc, "mspack_container.rs"), "utf8");
  assert.ok(mspack.includes("let mut attempted = 0usize;"));
});
