import { SignatureKind, SymbolFlags, TypeFlags, type Checker, type Type } from "@typescript/native/sync";

interface ShapeTools {
  isPackageType: (type: Type) => boolean;
  argumentsOf: (type: Type) => readonly Type[];
  losesIndex: (source: Type, target: Type) => boolean;
}

const DEEPEST = 12;

export function createHiddenShapeReader(checker: Checker, { isPackageType, argumentsOf, losesIndex }: ShapeTools): (source: Type, target: Type) => string | null {
  const answers = new Map<Type, Map<Type, string | null>>();
  const partsOf = (type: Type): readonly Type[] => type.isUnionType() ? type.getTypes() : [type];
  const isShape = (type: Type): boolean => (type.flags & (TypeFlags.Object | TypeFlags.Intersection)) !== 0;

  const withinPart = (source: Type, target: Type, depth: number): string | null => {
    const given = argumentsOf(source);
    const wanted = argumentsOf(target);
    if (given.length > 0 && given.length === wanted.length) {
      for (const [index, part] of given.entries()) {
        const slot = wanted[index];
        const found = slot ? find(part, slot, depth + 1) : null;
        if (found !== null) return `[]${found}`;
      }
      return null;
    }
    const [answer] = checker.getSignaturesOfType(source, SignatureKind.Call);
    const [expected] = checker.getSignaturesOfType(target, SignatureKind.Call);
    if (answer && expected) {
      const found = find(checker.getReturnTypeOfSignature(answer), checker.getReturnTypeOfSignature(expected), depth + 1);
      if (found !== null) return `()${found}`;
      const given = expected.getParameters();
      for (const [index, parameter] of answer.getParameters().entries()) {
        const passed = given[index];
        const lost = passed ? find(checker.getTypeOfSymbol(passed), checker.getTypeOfSymbol(parameter), depth + 1) : null;
        if (lost !== null) return `(${parameter.name})${lost}`;
      }
      return null;
    }
    for (const property of checker.getPropertiesOfType(target)) {
      if ((property.flags & SymbolFlags.Prototype) !== 0) continue;
      const own = checker.getPropertyOfType(source, property.name);
      if (!own || own === property) continue;
      const found = find(checker.getTypeOfSymbol(own), checker.getTypeOfSymbol(property), depth + 1);
      if (found !== null) return `.${property.name}${found}`;
    }
    return null;
  };

  const find = (source: Type, target: Type, depth: number): string | null => {
    if (source === target || depth > DEEPEST) return null;
    const known = answers.get(source) ?? new Map<Type, string | null>();
    answers.set(source, known);
    const answered = known.get(target);
    if (answered !== undefined) return answered;
    known.set(target, null);
    const targets = partsOf(target);
    let result: string | null = null;
    for (const part of partsOf(source)) {
      if (targets.includes(part)) continue;
      if (losesIndex(part, target)) result = "";
      else if (isShape(part) && !isPackageType(part)) {
        const slots = targets.filter(slot => isShape(slot) && !isPackageType(slot));
        const found = slots.map(slot => withinPart(part, slot, depth));
        result = found.length > 0 && found.every(path => path !== null) ? found[0] ?? null : null;
      }
      if (result !== null) break;
    }
    known.set(target, result);
    return result;
  };

  return (source, target) => find(source, target, 0);
}
