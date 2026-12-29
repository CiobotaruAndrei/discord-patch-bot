export function assertDistinctServiceNames(groups: Readonly<Record<string, object>>): void {
  const owners = new Map<string, string>();
  for (const [group, services] of Object.entries(groups)) {
    for (const name of Object.keys(services)) {
      const owner = owners.get(name);
      if (owner) throw new Error(`Serviciul ${name} apare in doua grupuri: ${owner} si ${group}`);
      owners.set(name, group);
    }
  }
}
