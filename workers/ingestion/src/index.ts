import { WorkerEntrypoint } from "cloudflare:workers";

import { AccessJwtUnavailable, AccessJwtVerifier } from "../../../src/lib/auth/access-jwt";
import { authenticateWorkerRequest } from "../../../src/lib/auth/worker-identity";
import { DriveClient, DriveClientError, parseServiceAccountKey } from "../../../src/lib/connectors/drive-client";
import type {
  DriveAccessPort,
  DriveFolderCheck,
  OuterFoldersAnswer,
  SharedFoldersAnswer,
} from "../../../src/lib/connectors/drive-access";
import { outerFolders } from "../../../src/lib/connectors/drive-nesting";
import { writeOperationalLog } from "../../../src/lib/cf/operational-log";
import { resolveRequestId, withRequestId } from "../../../src/lib/cf/request-id";
import { assertWorkerStartup } from "../../../src/lib/cf/startup";
import { workerErrorResponse } from "../../../src/lib/cf/worker-errors";
import {
  IngestQueueMessageError,
  parseIngestQueueMessage,
} from "../../../src/lib/ingest/queue-message";
import { isWorkflowAlreadyExists, workflowInstanceId } from "../../../src/lib/ingest/workflow-id";
import { modelRunner, type ModelBackendEnv } from "../../../src/lib/models/model-backend";
import { isConflictScanId } from "../../../src/lib/store/conflicts";
import type { FileTextAnswer, FileTextPort, FileToRead } from "../../../src/lib/ingest/chat-file";
import { readFileText } from "./file-text";
import { IngestionWorkflow } from "./workflow";

export { IngestionWorkflow };

/**
 * What Brain may ask of the Drive key, over a private binding: the address to
 * share a folder with, the folders shared with it, whether one folder is and
 * which folder it sits inside. The key and its tokens never leave this Worker,
 * and no public route reaches this. Brain's only way in here, so the file someone adds to a chat is read through it too.
 */
export class DriveAccess extends WorkerEntrypoint<Env> implements DriveAccessPort, FileTextPort {
  async readFile(file: FileToRead): Promise<FileTextAnswer> {
    return readFileText(modelRunner(this.env) ?? null, file);
  }

  async shareAddress(): Promise<string | null> {
    try {
      return parseServiceAccountKey(this.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY).clientEmail;
    } catch {
      return null;
    }
  }

  async checkFolder(folderId: string): Promise<DriveFolderCheck> {
    try {
      const client = new DriveClient(parseServiceAccountKey(this.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY));
      const folder = await client.getFolder(folderId);
      if (!folder.isFolder) {
        return { ok: false, code: "NOT_A_FOLDER" };
      }
      if (folder.trashed) {
        return { ok: false, code: "TRASHED" };
      }
      return folder.canListChildren ? { ok: true, name: folder.name } : { ok: false, code: "NOT_SHARED" };
    } catch (error) {
      if (!(error instanceof DriveClientError)) {
        throw error;
      }
      return { ok: false, code: error.code === "NOT_FOUND" ? "NOT_SHARED" : error.code };
    }
  }

  async sharedFolders(): Promise<SharedFoldersAnswer> {
    return this.ask(async (client) => ({ ok: true, ...(await client.listSharedFolders()) }));
  }

  async outerFolders(inner: string[], outer: string[]): Promise<OuterFoldersAnswer> {
    return this.ask(async (client) => ({ ok: true, outer: await outerFolders(client, inner, outer) }));
  }

  /** Runs one read with the key. A Drive failure is its fixed code; anything else is a bug and throws. */
  private async ask<T>(read: (client: DriveClient) => Promise<T>): Promise<T | { ok: false; code: DriveClientError["code"] }> {
    try {
      return await read(new DriveClient(parseServiceAccountKey(this.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY)));
    } catch (error) {
      if (!(error instanceof DriveClientError)) {
        throw error;
      }
      return { ok: false, code: error.code };
    }
  }
}

export type IngestionEnv = ModelBackendEnv & {
  RUNTIME_ENV?: string;
  IDENTITY_MODE?: string;
  RESOURCES_PROVISIONED?: string;
  WRANGLER_ACCESS_DEV?: string;
  LOOPBACK_RUNTIME?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  INGESTION_WORKFLOW?: {
    create(options: {
      id?: string;
      params: { jobId: string; idempotencyKey: string };
      retention?: { successRetention: "1 day"; errorRetention: "1 day" };
    }): Promise<{ id: string }>;
  };
  CORPUS_DB?: {
    prepare(query: string): {
      bind(...values: Array<string | number | null>): {
        run(): Promise<unknown>;
        first<T>(): Promise<T | null>;
      };
      run(): Promise<unknown>;
    };
  };
};

let accessVerifier: AccessJwtVerifier | undefined;

function verifyAccess(env: IngestionEnv, token: string) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
    return Promise.reject(new AccessJwtUnavailable("Access is not configured"));
  }
  accessVerifier ??= new AccessJwtVerifier({
    teamDomain: env.ACCESS_TEAM_DOMAIN,
    audience: env.ACCESS_AUD,
  });
  return accessVerifier.verify(token);
}

const ingestionWorker = {
  async fetch(request: Request, env: IngestionEnv): Promise<Response> {
    const started = Date.now();
    const requestId = resolveRequestId(request.headers);
    try {
      const { identityMode } = assertWorkerStartup(env);
      modelRunner(env);
      const path = new URL(request.url).pathname;
      const publicHealth = request.method === "GET" && path === "/health";
      if (!publicHealth) {
        await authenticateWorkerRequest({
          identityMode,
          headers: request.headers,
          requirePrincipal: false,
          verifyAccess: (token) => verifyAccess(env, token),
        });
      }
      if (path === "/health") {
        writeOperationalLog({
          requestId,
          operation: "health",
          status: "ok",
          durationMs: Date.now() - started,
        });
        return new Response("ok", { headers: withRequestId(new Headers(), requestId) });
      }
      return new Response("not found", {
        status: 404,
        headers: withRequestId(new Headers(), requestId),
      });
    } catch (error) {
      writeOperationalLog({
        requestId,
        operation: "fetch",
        status: "error",
        durationMs: Date.now() - started,
        errorCode: "INTERNAL_ERROR",
      });
      return workerErrorResponse(error, requestId);
    }
  },
  async queue(
    batch: { messages: { body: unknown; ack(): void; retry(): void }[] },
    env: IngestionEnv,
  ): Promise<void> {
    assertWorkerStartup(env);
    modelRunner(env);
    for (const message of batch.messages) {
      try {
        const parsed = parseIngestQueueMessage(message.body);
        if (!env.INGESTION_WORKFLOW) {
          throw new Error("INGESTION_WORKFLOW is not bound");
        }
        try {
          await env.INGESTION_WORKFLOW.create({
            id: workflowInstanceId(parsed.idempotencyKey),
            params: parsed,
            // Its steps hold quotes from documents, and D1 has all that's read later: a finished one is only for debugging.
            ...(isConflictScanId(parsed.jobId) ? { retention: { successRetention: "1 day", errorRetention: "1 day" } } : {}),
          });
        } catch (error) {
          if (!isWorkflowAlreadyExists(error)) {
            throw error;
          }
        }
        message.ack();
      } catch (error) {
        if (error instanceof IngestQueueMessageError) {
          message.ack();
          continue;
        }
        message.retry();
      }
    }
  },
};

export default ingestionWorker;
