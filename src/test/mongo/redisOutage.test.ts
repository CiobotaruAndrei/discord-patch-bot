import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createRedisRuntime } from "../../infra/redis/redisClient.js";
import { createRedisCache } from "../../infra/redis/redisCache.js";

const logger = () => undefined;
const numberOrNull = (value: unknown) => typeof value === "number" ? value : null;

async function fakeRedisServer() {
  const sockets = new Set<net.Socket>();
  let answering = true;
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    socket.on("data", data => {
      const commands = data.toString().match(/^\*\d+/gm)?.length ?? 0;
      if (answering) socket.write("+OK\r\n".repeat(commands));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return {
    url: `redis://127.0.0.1:${address.port}`,
    stopAnswering: () => { answering = false; },
    kill: async () => {
      const closed = new Promise<void>(resolve => server.close(() => resolve()));
      for (const socket of sockets) socket.destroy();
      await closed;
    }
  };
}

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
}

test("Redis cazut dupa pornire: starea este deconectat, cache-ul cade imediat pe fallback, inchiderea nu asteapta", { timeout: 10_000 }, async () => {
  const server = await fakeRedisServer();
  const runtime = createRedisRuntime({ REDIS_URL: server.url }, logger);
  await runtime.connect();
  assert.equal(runtime.status(), "connected");
  await server.kill();
  await waitFor(() => runtime.status() !== "connected");
  assert.equal(runtime.status(), "disconnected");
  const cache = createRedisCache({ runtime, logger });
  const started = Date.now();
  assert.equal(await cache.getJson("k", numberOrNull), null);
  await cache.setJson("k", 1, 5);
  await runtime.close();
  assert.ok(Date.now() - started < 1000, "nicio operatie nu ramane in asteptarea reconectarii");
});

test("Redis care nu mai raspunde: comanda se opreste dupa termen, nu ramane blocata", { timeout: 10_000 }, async () => {
  const server = await fakeRedisServer();
  const runtime = createRedisRuntime({ REDIS_URL: server.url }, logger);
  await runtime.connect();
  server.stopAnswering();
  assert.equal(await createRedisCache({ runtime, logger }).getJson("k", numberOrNull), null);
  await server.kill();
  await waitFor(() => runtime.status() !== "connected");
  await runtime.close();
});

test("Redis oprit la pornire: conectarea esueaza dupa cateva reincercari, nu blocheaza pornirea", { timeout: 15_000 }, async () => {
  const server = await fakeRedisServer();
  await server.kill();
  const runtime = createRedisRuntime({ REDIS_URL: server.url }, logger);
  await assert.rejects(runtime.connect(), /ECONNREFUSED/);
  assert.equal(runtime.status(), "disconnected");
  await runtime.close();
});
