import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

await applyD1Migrations(env.OPERATIONS_DB, env.TEST_MIGRATIONS);
await applyD1Migrations(env.CORPUS_DB, env.TEST_CORPUS_MIGRATIONS);
