// Phase 0 diagnostics only. No data mutations, paid generation or secrets in output.
// Run from repository root: node --env-file=.env scripts/phase0-nationwide-incidents.cjs
const { request, select } = require("./phase01-providers.cjs");
const api = require("node:module").createRequire(process.cwd() + "/services/api/package.json");
const env = process.env;
const log = (record) => process.stdout.write(JSON.stringify(record) + "\n");
const reason = (e) => String(e.cause?.code || e.code || e.name).replace(/[^A-Za-z0-9_]/g, "");

async function inventory() {
  const t = Date.now();
  let client;
  try {
    if (!env.DATABASE_URL || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(env.DATABASE_URL).hostname)) {
      log({ id: "storage", result: "BLOCKED", reason: "LOCAL_DATABASE_REQUIRED" });
      return;
    }
    client = new (api("pg").Client)({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
    await client.connect();
    await client.query("BEGIN READ ONLY");
    const { rows } = await client.query("SELECT to_regclass('route_access_decisions') IS NOT NULL AS access, to_regclass('external_safety_features') IS NOT NULL AS safety, to_regclass('route_evidence_assertions') IS NOT NULL AS evidence, to_regclass('route_monitor_state') IS NOT NULL AS monitor");
    log({ id: "storage", result: "LIVE_VERIFIED", tables: rows[0], ms: Date.now() - t });
    if (rows[0].access) {
      const result = await client.query("SELECT action,mode,count(*)::int AS count FROM route_access_decisions GROUP BY action,mode ORDER BY action,mode");
      log({ id: "accessInventory", counts: result.rows });
      const match = await client.query("SELECT count(*)::int AS count FROM route_access_decisions WHERE concat_ws(' ',scope_name,reason_vi) ILIKE '%Bạch Mã%' OR concat_ws(' ',scope_name,reason_vi) ILIKE '%Km 12%'");
      log({ id: "accessRegressionMatch", count: match.rows[0].count });
    }
    if (rows[0].safety) {
      const result = await client.query("SELECT count(*)::int AS count FROM external_safety_features");
      log({ id: "safetyInventory", count: result.rows[0].count });
    }
    const spatial = await client.query("SELECT ST_Intersects('LINESTRING(0 0,2 2)'::geometry,'LINESTRING(1 0,1 2)'::geometry) AS hit, ST_Intersects('LINESTRING(0 0,2 2)'::geometry,'LINESTRING(3 0,3 2)'::geometry) AS miss");
    log({ id: "syntheticSpatial", ...spatial.rows[0] });
    await client.query("ROLLBACK");
  } catch (e) {
    log({ id: "storage", result: "BLOCKED", reason: reason(e), ms: Date.now() - t });
  } finally {
    if (client) await client.end().catch(() => {});
  }
}

async function main() {
  const model = env.AI_SURVIVAL_MODEL;
  let policies = [];
  try { policies = JSON.parse(env.ROUTE_ACCESS_POLICIES || "[]"); } catch { /* invalid configuration */ }
  log({ id: "configuration", geminiKeyPresent: Boolean(env.GEMINI_API_KEY), model: /^[a-z0-9.-]+$/i.test(model || "") ? model : null,
    maptilerKeyPresent: Boolean(env.MAPTILER_API_KEY), redisConfigured: Boolean(env.REDIS_URL),
    policyCount: Array.isArray(policies) ? policies.length : null, feedCount: Array.isArray(policies) ? policies.filter(p => p.feedUrl).length : null,
    monitorEnabled: env.ROUTE_MONITOR_ENABLED === "true", osmPermissionConfigured: Boolean(env.ROUTE_OSM_REUSE_POLICY), surveyConfigured: Boolean(env.ROUTE_SURVEY_CATALOG) });
  await inventory();
  // Metadata is non-generation, unlike Grounding API (paid service, account quota unknown).
  if (env.GEMINI_API_KEY && model) await request("geminiMetadata", "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model),
    { headers: { "x-goog-api-key": env.GEMINI_API_KEY } }, j => Array.isArray(j.supportedGenerationMethods) && { methods: j.supportedGenerationMethods });
  log({ id: "groundedGenerateContent", result: "NOT_RUN", reason: "PAID_SERVICE_QUOTA_AND_USE_RIGHTS_UNCONFIRMED" });
  if (env.MAPTILER_API_KEY) {
    for (const q of ["Thất Đại Cổ Thụ", "Cúc Phương", "Bù Gia Mập", "Tân Phú", "abc"]) {
      const j = await request("newLocation", "https://api.maptiler.com/geocoding/" + encodeURIComponent(q) + ".json?country=vn&language=vi&key=" + encodeURIComponent(env.MAPTILER_API_KEY),
        { summary: q }, r => Array.isArray(r.features) && { count: r.features.length });
      if (!j) break; // stop after provider failure; never fabricate a result
      const count = select(q, j.features).length;
      log({ id: "locationDecision", query: q, count, decision: count > 1 ? "AMBIGUOUS" : count === 1 ? "CONFIRM_REQUIRED" : "UNRESOLVED" });
    }
  }
}
main().catch(e => { log({ id: "runner", result: "FAILED", reason: reason(e) }); process.exitCode = 1; });
