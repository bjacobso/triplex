import assert from "node:assert/strict";
import { Effect } from "effect";
import { AlchemyContext } from "alchemy/AlchemyContext";
import * as Contributions from "alchemy/Contributions";
import { evalStack } from "alchemy/EvalStack";
import { PlatformServices } from "alchemy/Util/PlatformServices";

// The shared Cloudflare account already runs the version 9 state store.
const { STATE_STORE_VERSION } = await import(
  new URL("./StateStore/Api.js", import.meta.resolve("@alchemy.run/cloudflare"))
);
assert.equal(STATE_STORE_VERSION, 9);

// Compile the real deployment entrypoint without loading remote state or planning resources.
const { default: docsStack } = await import("./alchemy.run.ts");
for (const stage of ["prod", "pr-123", "pr-456"]) {
  await Effect.runPromise(
    evalStack(
      docsStack,
      (stack) =>
        Effect.sync(() => {
          assert.equal(stack.name, "triplex");
          assert.equal(stack.stage, stage);
          const worker = stack.resources.Docs;
          assert.equal(worker.Type, "Cloudflare.Worker");
          assert.equal(
            worker.Props.name,
            stage === "prod" ? "triplex-docs" : `triplex-docs-${stage}`,
          );
          assert.equal(worker.Props.domain, stage === "prod" ? "triplex.build" : undefined);
          assert.equal(worker.Props.workersDev, true);
          assert.equal(worker.Props.assets.notFoundHandling, "404-page");
          assert.equal(worker.RemovalPolicy, "destroy");
        }),
      { stage },
    ).pipe(
      Effect.provideService(AlchemyContext, { dotAlchemy: ".alchemy", dev: false, adopt: false }),
      Effect.provide(PlatformServices),
    ),
  );
}

// Exercise the deployment workspace's provider discovery and lazy state-store imports, used by `alchemy state`.
await Effect.runPromise(
  Effect.gen(function* () {
    const stores = yield* Contributions.stateStores();
    const { provider, store } = stores.get("cloudflare");
    assert.equal(provider.name, "cloudflare");
    const implementation = yield* store.load;
    assert.equal(typeof implementation.layer, "function");
    assert.equal(typeof implementation.lifecycle.bootstrap, "function");
    assert.equal(typeof implementation.lifecycle.teardown, "function");
    yield* provider.auth;
  }).pipe(Effect.provide(PlatformServices)),
);
