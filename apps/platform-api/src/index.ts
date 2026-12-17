import cookieParser from "cookie-parser";
import express from "express";
import {
  createClientPlatformRouter,
  createClientCmsRepository,
  createContractorCoreDb,
  createDrizzleContractorCoreRepositories,
  createPgPool,
} from "@platform/engine";
import type { ClientKey } from "@platform/contracts";
import { clientConfigs } from "@platform/config";
import { createAuthHelpers, hashPassword, verifyPassword } from "./auth";
import { createWebhookDispatcher } from "./webhooks";
import { createClinicalRouter, verifyClinicalDatabase } from "./clinical";

function getClientKey(): ClientKey {
  const configured = process.env.PLATFORM_CLIENT_KEY || "reign-services";

  if (!(configured in clientConfigs)) {
    throw new Error(`Unknown PLATFORM_CLIENT_KEY: ${configured}`);
  }

  return configured as ClientKey;
}

const clientKey = getClientKey();
const pool = createPgPool();
const db = createContractorCoreDb(pool);
const repositories = createDrizzleContractorCoreRepositories(db);
const cmsRepository = createClientCmsRepository(clientConfigs[clientKey], repositories.blog, repositories.services, repositories.ratings);
const auth = createAuthHelpers(repositories.auth);
const fireWebhooks = createWebhookDispatcher(repositories.ratings);

const app = express();

app.use(cookieParser());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: false }));

app.get("/healthz", (_req, res) => {
  res.json({
    ok: true,
    client: clientKey,
    modules: clientConfigs[clientKey].modules,
  });
});

if (clientKey === "clinical-massage-works") {
  const configuredOrigin = process.env.CLINICAL_ALLOWED_ORIGIN;
  if (!configuredOrigin || new URL(configuredOrigin).origin !== configuredOrigin ||
      !configuredOrigin.startsWith("https://")) {
    throw new Error("CLINICAL_ALLOWED_ORIGIN must be an HTTPS origin");
  }
  const attempts = new Map<string, { count: number; until: number }>();
  app.use((req, res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      if (req.get("x-launchworks-request") !== "1" ||
          (req.get("origin") && req.get("origin") !== configuredOrigin)) {
        return res.status(403).json({ message: "Request rejected" });
      }
    }
    // Shared proxy addresses can share a bucket. Replace with edge rate limiting
    // before production; never trust arbitrary forwarded headers.
    if (req.method === "POST" && ["/api/auth/login", "/api/clinical/inquiries", "/api/clinical/booking-requests"].includes(req.path)) {
      const key = (req.socket.remoteAddress || "unknown") + ":" + req.path;
      const now = Date.now();
      if (attempts.size > 10000) {
        for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
        if (attempts.size > 10000) return res.status(503).json({ message: "Try again later" });
      }
      const entry = attempts.get(key);
      const current = entry && entry.until > now ? entry : { count: 0, until: now + 60000 };
      current.count++; attempts.set(key, current);
      if (current.count > 20) return res.status(429).json({ message: "Try again later" });
    }
    // Use the clinical staff endpoints for capped provisioning.
    if (req.path.startsWith("/api/users") && req.method !== "GET") {
      return res.status(403).json({ message: "Staff provisioning is not enabled" });
    }
    next();
  });
  app.use(createClinicalRouter({ pool, authMiddleware: auth.authMiddleware, requireRole: auth.requireRole, hashPassword }));
}

app.use(createClientPlatformRouter(clientKey, {
  auth: {
    repository: repositories.auth,
    verifyPassword,
    hashPassword,
    createSession: auth.createSession,
    destroySession: auth.destroySession,
    authMiddleware: auth.authMiddleware,
    requireRole: auth.requireRole,
  },
  cms: {
    repository: cmsRepository,
    authMiddleware: auth.authMiddleware,
    requireRole: auth.requireRole,
  },
  blog: {
    repository: repositories.blog,
    authMiddleware: auth.authMiddleware,
    requireRole: auth.requireRole,
    hooks: {
      onPostPublished: (payload) => fireWebhooks("post.published", payload),
    },
  },
  gallery: {
    repository: repositories.gallery,
    authMiddleware: auth.authMiddleware,
    requireRole: auth.requireRole,
  },
  leads: {
    repository: repositories.leads,
    authMiddleware: auth.authMiddleware,
    requireRole: auth.requireRole,
    leadStatuses: clientConfigs[clientKey].leadPipeline.statuses,
    hooks: {
      onLeadCreated: (payload) => fireWebhooks("lead.created", payload),
      onLeadUpdated: (payload) => fireWebhooks("lead.updated", payload),
      onDelivered: async () => {
        // Sentiment email delivery will move here after the ratings module is extracted.
      },
    },
  },
  ratings: {
    repository: repositories.ratings,
    authMiddleware: auth.authMiddleware,
    requireRole: auth.requireRole,
  },
  settings: {
    repository: repositories.ratings,
    authMiddleware: auth.authMiddleware,
    requireRole: auth.requireRole,
  },
  services: {
    repository: repositories.services,
    authMiddleware: auth.authMiddleware,
    requireRole: auth.requireRole,
  },
}));

app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    return next(err);
  }

  if (clientKey === "clinical-massage-works") console.error("Clinical API request failed.");
  else console.error("Unhandled API error:", err);
  res.status(500).json({ message: "Internal Server Error" });
});

const port = parseInt(process.env.PORT || "5000", 10);

async function start() {
  if (clientKey === "clinical-massage-works") await verifyClinicalDatabase(pool);
  app.listen(port, process.env.HOST || "0.0.0.0", () => {
    console.log(`platform-api serving ${clientKey} on port ${port}`);
  });
}
void start().catch(async () => {
  console.error("API startup failed. Check database configuration and migrations.");
  await pool.end();
  process.exitCode = 1;
});
