type EveryDependencySupplied<Deps, Services> = [Exclude<keyof Deps, keyof Services>] extends [never]
  ? unknown
  : { lipsescDinServicii: Exclude<keyof Deps, keyof Services> };

export function buildFromServices<Deps, Services extends Deps, Built>(
  build: (deps: Deps) => Built,
  services: Services & EveryDependencySupplied<Deps, Services>
): Built {
  return build(services);
}
