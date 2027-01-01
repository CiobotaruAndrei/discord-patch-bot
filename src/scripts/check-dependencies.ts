import fs from "node:fs";
import path from "node:path";

import { isRecord, jsonRecord } from "../shared/unknownValues.js";

type DependencyField = "dependencies" | "devDependencies";

type PackageJson = {
  dependencies?: Record<string, string> | undefined;
  devDependencies?: Record<string, string> | undefined;
};

type LockPackage = {
  version?: string | undefined;
  resolved?: string | undefined;
  link?: boolean;
  dependencies?: Record<string, string> | undefined;
  devDependencies?: Record<string, string> | undefined;
};

type PackageLock = {
  lockfileVersion?: number | undefined;
  packages?: Record<string, LockPackage> | undefined;
};

function readJson(filePath: string): Record<string, unknown> {
  return jsonRecord(fs.readFileSync(filePath, "utf8"));
}

function textMapAt(owner: string, field: string, value: unknown): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) fail(`${owner}.${field} must be an object`);
  const entries: [string, string][] = [];
  for (const [name, spec] of Object.entries(value)) {
    if (typeof spec !== "string") fail(`${owner}.${field}.${name} must be a string`);
    entries.push([name, spec]);
  }
  return Object.fromEntries(entries);
}

function optionalTextAt(owner: string, field: string, value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") fail(`${owner}.${field} must be a string`);
  return value;
}

function decodePackageJson(raw: Record<string, unknown>): PackageJson {
  return {
    dependencies: textMapAt("package.json", "dependencies", raw.dependencies),
    devDependencies: textMapAt("package.json", "devDependencies", raw.devDependencies)
  };
}

function decodeLockPackage(owner: string, raw: unknown): LockPackage {
  if (!isRecord(raw)) fail(`${owner} must be an object`);
  return {
    version: optionalTextAt(owner, "version", raw.version),
    resolved: optionalTextAt(owner, "resolved", raw.resolved),
    link: raw.link === true,
    dependencies: textMapAt(owner, "dependencies", raw.dependencies),
    devDependencies: textMapAt(owner, "devDependencies", raw.devDependencies)
  };
}

function decodePackageLock(raw: Record<string, unknown>): PackageLock {
  const packages = raw.packages;
  if (packages !== undefined && !isRecord(packages)) fail("package-lock.json packages must be an object");
  return {
    lockfileVersion: typeof raw.lockfileVersion === "number" ? raw.lockfileVersion : undefined,
    packages: packages === undefined
      ? undefined
      : Object.fromEntries(Object.entries(packages).map(([packagePath, entry]) => [packagePath, decodeLockPackage(`package-lock.json packages["${packagePath}"]`, entry)]))
  };
}

function fail(message: string): never {
  throw new Error(`Dependency policy failed: ${message}`);
}

function exactVersionFromSpec(spec: string) {
  const exactSemver = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
  if (exactSemver.test(spec)) return spec;
  if (!spec.startsWith("npm:")) return undefined;
  const separator = spec.lastIndexOf("@");
  const version = separator > 4 ? spec.slice(separator + 1) : "";
  return exactSemver.test(version) ? version : undefined;
}

function vendoredPathFromSpec(spec: string): string | undefined {
  return /^file:(vendor\/[a-z0-9-]+)$/.exec(spec)?.[1];
}

function assertVendoredDependency(name: string, vendoredPath: string, packageLock: PackageLock) {
  const link = packageLock.packages?.[`node_modules/${name}`];
  if (link?.link !== true || link.resolved !== vendoredPath) {
    fail(`vendored dependency ${name} must be linked to ${vendoredPath} in package-lock.json`);
  }
  const manifest = decodePackageJson(readJson(path.join(process.cwd(), vendoredPath, "package.json")));
  const locked = packageLock.packages?.[vendoredPath]?.dependencies ?? {};
  for (const [dependency, spec] of Object.entries(manifest.dependencies ?? {})) {
    if (!exactVersionFromSpec(spec)) fail(`vendored dependency ${name} must pin ${dependency} to an exact version, got ${spec}`);
    if (locked[dependency] !== spec) fail(`vendored dependency ${name} has ${dependency} out of sync with package-lock.json`);
  }
}

function assertTrustedResolvedUrl(packageName: string, resolved: string | undefined) {
  if (!resolved) return;
  let parsed: URL;
  try {
    parsed = new URL(resolved);
  } catch {
    fail(`${packageName} has an invalid resolved URL in package-lock.json`);
  }
  if (parsed.protocol !== "https:") {
    fail(`${packageName} is resolved over ${parsed.protocol}, expected https:`);
  }
  if (parsed.hostname !== "registry.npmjs.org") {
    fail(`${packageName} is resolved from ${parsed.hostname}, expected registry.npmjs.org`);
  }
}

function assertDirectDependencies(
  label: string,
  field: DependencyField,
  packageDeps: Record<string, string>,
  lockRoot: LockPackage,
  packageLock: PackageLock
) {
  const lockRootDeps = lockRoot[field] || {};
  for (const [name, spec] of Object.entries(packageDeps)) {
    const vendoredPath = vendoredPathFromSpec(spec);
    if (vendoredPath) {
      assertVendoredDependency(name, vendoredPath, packageLock);
      continue;
    }
    const version = exactVersionFromSpec(spec);
    if (!version) {
      fail(`${label} dependency ${name} must be pinned to an exact version, got ${spec}`);
    }
    if (!lockRootDeps[name]) {
      fail(`${label} dependency ${name} is missing from package-lock.json root ${field}`);
    }
    const lockEntry = packageLock.packages?.[`node_modules/${name}`];
    if (!lockEntry) {
      fail(`${label} dependency ${name} is missing from package-lock.json`);
    }
    if (lockEntry.version !== version) {
      fail(`${label} dependency ${name} resolves to ${lockEntry.version || "missing"}, expected ${version}`);
    }
    assertTrustedResolvedUrl(name, lockEntry.resolved);
  }
}

const rootDir = process.cwd();
const packageJson = decodePackageJson(readJson(path.join(rootDir, "package.json")));
const packageLock = decodePackageLock(readJson(path.join(rootDir, "package-lock.json")));
const lockRoot = packageLock.packages?.[""];

if (!packageLock.packages || !lockRoot) {
  fail("package-lock.json must use the npm lockfile package map");
}

if (typeof packageLock.lockfileVersion !== "number" || packageLock.lockfileVersion < 3) {
  fail("package-lock.json must be lockfileVersion 3 or newer");
}

const runtimeDependencies = packageJson.dependencies || {};
const developmentDependencies = packageJson.devDependencies || {};

assertDirectDependencies("runtime", "dependencies", runtimeDependencies, lockRoot, packageLock);
assertDirectDependencies("development", "devDependencies", developmentDependencies, lockRoot, packageLock);

const vendoredLinks = new Set(Object.entries(runtimeDependencies).flatMap(([name, spec]) => vendoredPathFromSpec(spec) ? [`node_modules/${name}`] : []));

for (const [packagePath, lockEntry] of Object.entries(packageLock.packages)) {
  if (!packagePath || !lockEntry.resolved || vendoredLinks.has(packagePath)) continue;
  assertTrustedResolvedUrl(packagePath.replace(/^node_modules\//, ""), lockEntry.resolved);
}

console.log(
  `Dependency policy OK: ${Object.keys(runtimeDependencies).length} runtime and ${Object.keys(developmentDependencies).length} development dependencies pinned; lockfile URLs verified.`
);
