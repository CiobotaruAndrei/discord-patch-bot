class FakeTimer {
  _onTimeout: (...args: unknown[]) => void = () => undefined;
  ref(): this { return this; }
  unref(): this { return this; }
  hasRef(): boolean { return true; }
  refresh(): this { return this; }
  close(): this { return this; }
  [Symbol.toPrimitive](): number { return 0; }
  [Symbol.dispose](): void { return undefined; }
}

export function makeFakeTimer<T extends object>(extra: T, onUnref?: () => void): NodeJS.Timeout & T {
  const timer: NodeJS.Timeout & T = {
    ...extra,
    _onTimeout: () => undefined,
    ref: () => timer,
    unref: () => { onUnref?.(); return timer; },
    hasRef: () => true,
    refresh: () => timer,
    close: () => timer,
    [Symbol.toPrimitive]: () => 0,
    [Symbol.dispose]: () => undefined
  };
  return timer;
}

export function fakeTimer(): NodeJS.Timeout {
  return new FakeTimer();
}
