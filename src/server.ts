import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { handlePushSubscriptionApi, handleWorkspaceApi } from "./cloud/workspace-api";
import { deliverDueReminders } from "./cloud/reminder-delivery";

type RuntimeEnv = Cloudflare.Env & {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
};

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: Cloudflare.Env | undefined, ctx: unknown) {
    try {
      if (new URL(request.url).pathname === "/api/workspace") {
        const runtimeEnv = (env ??
          (globalThis as typeof globalThis & { __env__?: Cloudflare.Env }).__env__) as
          RuntimeEnv | undefined;
        if (!runtimeEnv?.DB) {
          return Response.json(
            { error: "Cloudflare D1 binding недоступен." },
            { status: 503, headers: { "cache-control": "no-store" } },
          );
        }
        return await handleWorkspaceApi(request, runtimeEnv.DB);
      }
      if (new URL(request.url).pathname === "/api/push-subscription") {
        const runtimeEnv = (env ??
          (globalThis as typeof globalThis & { __env__?: Cloudflare.Env }).__env__) as
          RuntimeEnv | undefined;
        if (!runtimeEnv?.DB)
          return Response.json({ error: "Cloudflare D1 binding недоступен." }, { status: 503 });
        return await handlePushSubscriptionApi(
          request,
          runtimeEnv.DB,
          runtimeEnv.VAPID_PRIVATE_KEY && runtimeEnv.VAPID_SUBJECT
            ? runtimeEnv.VAPID_PUBLIC_KEY
            : undefined,
        );
      }
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
  async scheduled(_controller: ScheduledController, env: RuntimeEnv) {
    if (env.DB) await deliverDueReminders(env.DB, env);
  },
};
