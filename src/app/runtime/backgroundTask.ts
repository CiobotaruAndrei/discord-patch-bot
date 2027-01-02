export interface BackgroundTask {
  name: string;
  start: () => void;
  stop: () => void | Promise<void>;
}

export function namedTask(name: string, { start, stop }: Omit<BackgroundTask, "name">): BackgroundTask {
  return { name, start, stop };
}
