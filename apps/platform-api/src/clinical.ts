import { Router, type Response } from "express";
import type { AuthMiddleware, RoleMiddlewareFactory, PlatformRequest } from "@platform/engine";
import type { createPgPool } from "@platform/engine";

type Pool = ReturnType<typeof createPgPool>;
type Dependencies = { pool: Pool; authMiddleware: AuthMiddleware; requireRole: RoleMiddlewareFactory; hashPassword: (password: string) => Promise<string> };

const text = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const statuses = ["new", "contacted", "closed"] as const;
const bookingStatuses = ["requested", "contacted", "confirmed", "cancelled", "completed"] as const;
const serviceFields = "id, slug, name, description, duration_minutes, price_cents, seo_title, seo_description, published, updated_at";
const publicFields = "slug, name, description, duration_minutes, price_cents, seo_title, seo_description";

function invalid(res: Response, message: string) { return res.status(400).json({ message }); }

function serviceInput(input: Record<string, unknown>) {
  const slug = text(input.slug, 100), name = text(input.name, 150);
  const description = text(input.description, 5000);
  const duration = input.duration_minutes, price = input.price_cents;
  if (!slugPattern.test(slug) || !name || !description ||
      !Number.isInteger(duration) || Number(duration) < 15 || Number(duration) > 480 ||
      !Number.isInteger(price) || Number(price) < 0 || Number(price) > 1000000 ||
      typeof input.published !== "boolean") return null;
  return [slug, name, description, duration, price, text(input.seo_title, 160), text(input.seo_description, 320), input.published];
}

export async function verifyClinicalDatabase(pool: Pool) {
  const result = await pool.query("SELECT current_database() AS db, tenant_key, schema_version FROM clinical_workspace_meta WHERE singleton = true");
  const row = result.rows[0];
  if (result.rowCount !== 1 || !/^clinical_massage_works_[a-z0-9_]+$/.test(row.db) ||
      row.tenant_key !== "clinical-massage-works" || row.schema_version !== 1) {
    throw new Error("Clinical database identity or schema version mismatch");
  }
}

// Mount only after verifyClinicalDatabase succeeds against a dedicated database.
export function createClinicalRouter({ pool, authMiddleware, requireRole, hashPassword }: Dependencies) {
  const router = Router();
  const admin = [authMiddleware, requireRole("root", "admin", "staff")];

  router.get("/api/clinical/admin/staff", authMiddleware, requireRole("root"), async (_req, res) => {
    const result = await pool.query("SELECT id,name,email,role FROM users ORDER BY id");
    res.json(result.rows);
  });
  router.post("/api/clinical/admin/staff", authMiddleware, requireRole("root"), async (req, res) => {
    const name = text(req.body?.name, 100), email = text(req.body?.email, 254).toLowerCase();
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!name || !emailPattern.test(email) || password.length < 12 || Buffer.byteLength(password) > 72)
      return invalid(res, "Name, valid email and a password of 12 characters to 72 bytes required");
    const hash = await hashPassword(password);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(71421, 2)");
      const count = (await client.query("SELECT count(*)::integer AS n FROM users")).rows[0].n;
      if (count >= 3) {
        await client.query("ROLLBACK");
        return res.status(409).json({ message: "Three account limit reached" });
      }
      const result = await client.query(`INSERT INTO users(name,email,password_hash,role)
        VALUES ($1,$2,$3,'staff') RETURNING id,name,email,role`, [name,email,hash]);
      await client.query("COMMIT");
      res.status(201).json(result.rows[0]);
    } catch (e) {
      await client.query("ROLLBACK");
      if ((e as { code?: string }).code === "23505") return res.status(409).json({ message: "Email already exists" });
      throw e;
    } finally { client.release(); }
  });
  router.delete("/api/clinical/admin/staff/:id", authMiddleware, requireRole("root"), async (req, res) => {
    if (!/^\d+$/.test(String(req.params.id))) return invalid(res, "Invalid account id");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(71421, 2)");
      const target = await client.query("SELECT id FROM users WHERE id=$1 AND role='staff' FOR UPDATE", [req.params.id]);
      if (!target.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(404).json({ message: "Staff account not found" });
      }
      await client.query("DELETE FROM sessions WHERE user_id=$1", [req.params.id]);
      await client.query("DELETE FROM users WHERE id=$1 AND role='staff'", [req.params.id]);
      await client.query("COMMIT");
      res.json({ ok: true });
    } catch (e) {
      await client.query("ROLLBACK"); throw e;
    } finally { client.release(); }
  });
  router.get("/api/clinical/services", async (_req, res) => {
    const result = await pool.query(`SELECT ${publicFields} FROM clinical_services WHERE published ORDER BY name`);
    res.json(result.rows);
  });
  router.get("/api/clinical/services/:slug", async (req, res) => {
    const result = await pool.query(`SELECT ${publicFields} FROM clinical_services WHERE published AND slug = $1`, [req.params.slug]);
    if (!result.rows[0]) return res.status(404).json({ message: "Service not found" });
    res.json(result.rows[0]);
  });
  router.get("/api/clinical/admin/services", ...admin, async (_req, res) => {
    const result = await pool.query(`SELECT ${serviceFields} FROM clinical_services ORDER BY name`);
    res.json(result.rows);
  });
  router.post("/api/clinical/admin/services", ...admin, async (req, res) => {
    const values = serviceInput(req.body ?? {});
    if (!values) return invalid(res, "Valid slug, name, description, duration, price and published flag required");
    try {
      const result = await pool.query(`INSERT INTO clinical_services
        (slug,name,description,duration_minutes,price_cents,seo_title,seo_description,published)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${serviceFields}`, values);
      res.status(201).json(result.rows[0]);
    } catch (e) {
      if ((e as { code?: string }).code === "23505") return res.status(409).json({ message: "Slug already exists" });
      throw e;
    }
  });
  router.put("/api/clinical/admin/services/:id", ...admin, async (req, res) => {
    const values = serviceInput(req.body ?? {});
    if (!values || !/^\d+$/.test(String(req.params.id))) return invalid(res, "Invalid service");
    try {
      const result = await pool.query(`UPDATE clinical_services SET slug=$1,name=$2,description=$3,
        duration_minutes=$4,price_cents=$5,seo_title=$6,seo_description=$7,published=$8,updated_at=now()
        WHERE id=$9 RETURNING ${serviceFields}`, [...values, req.params.id]);
      if (!result.rows[0]) return res.status(404).json({ message: "Service not found" });
      res.json(result.rows[0]);
    } catch (e) {
      if ((e as { code?: string }).code === "23505") return res.status(409).json({ message: "Slug already exists" });
      throw e;
    }
  });
  router.post("/api/clinical/inquiries", async (req, res) => {
    const name = text(req.body?.name, 100), email = text(req.body?.email, 254).toLowerCase();
    if (!name || !emailPattern.test(email)) return invalid(res, "Valid name and email required");
    const result = await pool.query(`INSERT INTO clinical_inquiries (name,email,phone)
      VALUES ($1,$2,$3) RETURNING id`, [name, email, text(req.body?.phone, 40)]);
    res.status(201).json({ id: result.rows[0].id });
  });
  router.get("/api/clinical/consent", async (_req, res) => {
    const result = await pool.query("SELECT id, body FROM clinical_consent_versions WHERE active");
    res.json(result.rows[0] ?? null);
  });
  router.post("/api/clinical/admin/consent", authMiddleware, requireRole("root", "admin"), async (req, res) => {
    const body = text(req.body?.body, 10000), actor = (req as PlatformRequest).user;
    if (!body || req.body?.approved !== true || !actor) return invalid(res, "Approved consent text required");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(71421, 1)");
      await client.query("UPDATE clinical_consent_versions SET active=false WHERE active");
      const result = await client.query(`INSERT INTO clinical_consent_versions (body,approved_by,active)
        VALUES ($1,$2,true) RETURNING id,body,approved_by,approved_at`, [body, actor.id]);
      await client.query("COMMIT");
      res.status(201).json(result.rows[0]);
    } catch (e) {
      await client.query("ROLLBACK"); throw e;
    } finally { client.release(); }
  });
  router.post("/api/clinical/booking-requests", async (req, res) => {
    const name = text(req.body?.name, 100), email = text(req.body?.email, 254).toLowerCase();
    const slug = text(req.body?.service_slug, 100);
    if (!name || !emailPattern.test(email) || !slugPattern.test(slug)) return invalid(res, "Valid name, email and service required");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Serialize against consent publication so the stored version is the one acknowledged.
      await client.query("SELECT pg_advisory_xact_lock_shared(71421, 1)");
      const consent = (await client.query("SELECT id FROM clinical_consent_versions WHERE active")).rows[0];
      if (consent && (req.body?.acknowledged !== true || req.body?.consent_version !== consent.id)) {
        await client.query("ROLLBACK");
        return res.status(409).json({ message: "Current consent acknowledgment required" });
      }
      const result = await client.query(`INSERT INTO clinical_booking_requests
        (name,email,phone,service_id,service_name,duration_minutes,price_cents,consent_version,acknowledged_at)
        SELECT $1,$2,$3,id,name,duration_minutes,price_cents,$5,CASE WHEN $5::integer IS NULL THEN NULL ELSE now() END
        FROM clinical_services WHERE slug=$4 AND published RETURNING id,status`,
        [name, email, text(req.body?.phone, 40), slug, consent?.id ?? null]);
      await client.query("COMMIT");
      if (!result.rows[0]) return res.status(404).json({ message: "Published service not found" });
      res.status(201).json(result.rows[0]);
    } catch (e) {
      await client.query("ROLLBACK"); throw e;
    } finally { client.release(); }
  });
  for (const [route, table, allowed] of [
    ["inquiries", "clinical_inquiries", statuses],
    ["booking-requests", "clinical_booking_requests", bookingStatuses],
  ] as const) {
    router.get(`/api/clinical/admin/${route}`, ...admin, async (_req, res) => {
      const result = await pool.query(`SELECT * FROM ${table} ORDER BY created_at DESC LIMIT 200`);
      res.json(result.rows);
    });
    router.patch(`/api/clinical/admin/${route}/:id`, ...admin, async (req, res) => {
      if (!/^\d+$/.test(String(req.params.id)) || !allowed.some(s => s === req.body?.status)) return invalid(res, "Invalid status or id");
      const result = await pool.query(`UPDATE ${table} SET status=$1,updated_at=now() WHERE id=$2 RETURNING *`, [req.body.status, req.params.id]);
      if (!result.rows[0]) return res.status(404).json({ message: "Record not found" });
      res.json(result.rows[0]);
    });
  }
  return router;
}
