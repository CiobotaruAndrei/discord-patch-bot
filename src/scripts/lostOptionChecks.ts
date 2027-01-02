import { SignatureKind, SymbolFlags, TypeFlags, type Checker, type Symbol, type Type } from "@typescript/native/sync";
import type { Node } from "@typescript/native/ast";

interface LostOptionReader {
  canLose: (source: Type) => boolean;
  lost: (value: Node, source: Type, target: Type, isTest: boolean) => string | null;
}

const LONGEST_LIST = 6;
const GIVEN_ONLY_BY_TESTS: ReadonlySet<string> = new Set(["now", "wait", "dnsLookup"]);

function distance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (const [row, letter] of [...left].entries()) {
    const current = [row + 1];
    for (const [column, other] of [...right].entries()) {
      current.push(Math.min((previous[column + 1] ?? 0) + 1, (current[column] ?? 0) + 1, (previous[column] ?? 0) + (letter === other ? 0 : 1)));
    }
    previous = current;
  }
  return previous[right.length] ?? 0;
}

function looksMistyped(written: string, expected: string): boolean {
  const left = written.toLowerCase();
  const right = expected.toLowerCase();
  const shortest = Math.min(left.length, right.length);
  if (left === right) return true;
  if (shortest < 4) return false;
  return distance(left, right) <= (shortest > 7 ? 2 : 1);
}

export function createLostOptionReader(checker: Checker, isPackageType: (type: Type) => boolean, awaited: (type: Type) => Type | undefined): LostOptionReader {
  const answers = new Map<Type, Map<Type, { missing: readonly Symbol[]; extra: readonly string[] } | null>>();
  const partsOf = (type: Type): readonly Type[] => (type.isUnionType() ? type.getTypes() : [type]).flatMap(part => {
    const settled = awaited(part) ?? part;
    return settled.isUnionType() ? settled.getTypes() : [settled];
  });
  const shapes = new Map<Type, boolean>();
  const hasShape = (type: Type): boolean => (type.flags & (TypeFlags.Object | TypeFlags.Intersection)) !== 0 && !isPackageType(type)
    && checker.getIndexInfosOfType(type).length === 0 && checker.getSignaturesOfType(type, SignatureKind.Call).length === 0;

  const isShaped = (type: Type): boolean => {
    const shaped = shapes.get(type) ?? hasShape(type);
    shapes.set(type, shaped);
    return shaped;
  };

  const compare = (source: Type, target: Type) => {
    const given = checker.getPropertiesOfType(source).map(property => property.name);
    const wanted = checker.getPropertiesOfType(target);
    if (given.length === 0 || wanted.length === 0) return null;
    const missing = wanted.filter(property => (property.flags & SymbolFlags.Optional) !== 0 && !given.includes(property.name));
    if (missing.length === 0 || wanted.some(property => (property.flags & SymbolFlags.Optional) === 0 && !given.includes(property.name))) return null;
    return { missing, extra: given.filter(name => !wanted.some(property => property.name === name)) };
  };
  const compared = (source: Type, target: Type) => {
    const known = answers.get(source) ?? new Map<Type, ReturnType<typeof compare>>();
    answers.set(source, known);
    const found = known.get(target);
    if (found !== undefined) return found;
    const result = compare(source, target);
    known.set(target, result);
    return result;
  };
  const isOperation = (property: Symbol, place: Node): boolean => partsOf(checker.getTypeOfSymbolAtLocation(property, place))
    .some(part => checker.getSignaturesOfType(part, SignatureKind.Call).length > 0);

  return {
    canLose: source => partsOf(source).some(isShaped),
    lost(value, source, target, isTest) {
      const targets = partsOf(target).filter(isShaped);
      for (const given of partsOf(source).filter(isShaped)) {
        if (targets.length === 0 || targets.includes(given)) continue;
        const results = targets.map(wanted => compared(given, wanted)).filter(result => result !== null);
        if (results.length === 0 || results.length < targets.length) continue;
        const [closest] = results.sort((left, right) => left.missing.length - right.missing.length);
        if (!closest) continue;
        const mistyped = closest.missing.flatMap(property => closest.extra.filter(name => looksMistyped(name, property.name)).map(name => `${name} in loc de ${property.name}`));
        if (mistyped.length > 0) return mistyped.join(", ");
        const operations = isTest ? [] : closest.missing.filter(property => !GIVEN_ONLY_BY_TESTS.has(property.name) && isOperation(property, value)).map(property => property.name);
        if (operations.length > 0) return `tipul valorii nu spune ca are ${operations.slice(0, LONGEST_LIST).join(", ")}`;
      }
      return null;
    }
  };
}
