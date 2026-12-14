interface MigrationManifestEntry {
  readonly checksum: string;
  readonly equivalentTo?: readonly string[];
}

type MigrationManifest = Readonly<Record<number, MigrationManifestEntry>>;

const MIGRATION_MANIFEST: MigrationManifest = {
  1: { checksum: "6f5cd09dcd41f7c7a13813be2f4c0ea7" },
  2: { checksum: "6a8edab744986b0deda1821c3f8b4b21" },
  3: { checksum: "4c17928f51f705f64eb6782f7d0833ce" },
  4: { checksum: "6c6f57dd499e20b0de8fe6169f492371" },
  5: { checksum: "00a9cb6a43bf6f554023d39302d02002" },
  6: { checksum: "7f2c2a361e15dec7e77a07202f4e6c7b" },
  7: { checksum: "79c573828bce900253b36ec58f491e0b" },
  8: { checksum: "2b66f488386eec21425b936ef0294cea" },
  9: { checksum: "fee9829b9123d57a3e8c7e6c25776815" },
  10: { checksum: "9406613bb6f5d9edd9cdd29502d84a17" },
  11: { checksum: "02958a8c52c06341d60ab255b858c606" },
  12: { checksum: "067f6361f271b0f32304f9485384a171" },
  13: { checksum: "faaabf388cae5947f96f7e325a8f5ffb" },
  14: { checksum: "7fc37ff337e681bba34b71792bcc265c" },
  15: { checksum: "7448a8984ac950f0588afcf250057df4" },
  16: { checksum: "f9e6f01d7ed9c5b13dbb87f602806def" },
  17: { checksum: "a46fa1408c05b24bb1fce49f40863feb" },
  18: { checksum: "56ce63df694bf7b85c4d25ffee08db87" },
  19: { checksum: "a53b082b2b83ee6a19d301ad05498dc4" },
  20: { checksum: "eea9f77faec6ff1db782119118445cb2" }
};

export { MIGRATION_MANIFEST };
export type { MigrationManifest };
