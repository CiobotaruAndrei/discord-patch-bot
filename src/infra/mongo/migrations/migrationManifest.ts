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
  5: { checksum: "52944b5e6b62d6e8832fa6b31fb3966b" },
  6: { checksum: "270132c621adfce17c9fea2bec4e4c06" },
  7: { checksum: "79c573828bce900253b36ec58f491e0b" },
  8: { checksum: "fb7754565f940442cd4981ea39a446a5", equivalentTo: ["11cb453ad767c4d0cb2101e10dbc966c"] },
  9: { checksum: "f46dffb4353795813fbfb09bf65c87ae", equivalentTo: ["9f383085ee3133a40c06551869560059"] },
  10: { checksum: "c49f6214dc6f7c205a9b98fb4fc58e63", equivalentTo: ["84bd0516d6c82f84f6539a68370d818e"] },
  11: { checksum: "cf5e4c23e55fa916ecfeb51ba08fdc36", equivalentTo: ["d4af223c7a385f649c869e72de38e6e4"] },
  12: { checksum: "d17e5d9e8f44618acf0be611f727a259", equivalentTo: ["c600cc7e97decd29f61bc0f6500183ef"] },
  13: { checksum: "faaabf388cae5947f96f7e325a8f5ffb" },
  14: { checksum: "7fc37ff337e681bba34b71792bcc265c" },
  15: { checksum: "7448a8984ac950f0588afcf250057df4" },
  16: { checksum: "33d1de7bb145e20a3be6b4d16e28c182", equivalentTo: ["f9e6f01d7ed9c5b13dbb87f602806def"] },
  17: { checksum: "00359d16c83b3fb78a18bac6a62c3c9b", equivalentTo: ["a46fa1408c05b24bb1fce49f40863feb", "73c5cb81826fc095cb8593e451c67577"] },
  18: { checksum: "c30076b74e81b161767b09676da9acef", equivalentTo: ["56ce63df694bf7b85c4d25ffee08db87", "c98026ce128c04abb939a065ab67b112"] },
  19: { checksum: "a53b082b2b83ee6a19d301ad05498dc4" },
  20: { checksum: "d8ca4e72e9ffdaff1d4d308e7155b9b9", equivalentTo: ["9ba2259339d8fade04082dde26e2d12f"] },
  21: { checksum: "eae62d01c3c4d90fdd7dd0040a7635b6" },
  22: { checksum: "006eb9f438022799838ee15b09219158" },
  23: { checksum: "5844a4dbafad9a92dd8565e975e757ac" },
  24: { checksum: "8914dd80a610b0bb8d41a20a65315d60" },
  25: { checksum: "d7fd9e9229dd5bed98aac308cd5ecace" },
  26: { checksum: "661ab9d7b4be857cd94f94b51a0d41e0" },
  27: { checksum: "861a545f321d050f732cda9a61e85f6d" },
  28: { checksum: "32b5c3aa3794379f51f4fef4d70716a4" }
};

export { MIGRATION_MANIFEST };
export type { MigrationManifest };
