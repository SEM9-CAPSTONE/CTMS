import type { DataSource, EntityManager } from "typeorm";
import type { DiscoverySpatialFact } from "./spatial-incident";

export type IncidentReport = {
	status: string;
	candidates: {
		sourceUrl: string;
		commercialCandidate?: boolean;
		extractionStatus?: string;
		physicalSearchSignal?: boolean;
		mentionedChainageMeters?: number[];
	}[];
	validatedExtractions: (DiscoverySpatialFact & { temporalStatus?: string })[];
	discoveryVersion?: number;
};
export const unavailableIncident = (status = "UNAVAILABLE"): IncidentReport => ({
	status,
	candidates: [],
	validatedExtractions: [],
});
export const discoveryEnabled = () => process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED === "true";

/** Only authenticated internal extraction results are stored; no article text or model geometry. */
export function materialCommercial(report: IncidentReport): boolean {
	return (
		report.validatedExtractions.some((f) =>
			["CONDITIONAL", "PROHIBITED"].includes(f.commercialRestriction ?? "")
		) || report.candidates.some((c) => c.commercialCandidate === true)
	);
}
export async function fetchIncidentReport(scope: string): Promise<IncidentReport> {
	const token = process.env.AI_SURVIVAL_SERVICE_TOKEN?.trim();
	if (!token) return unavailableIncident();
	try {
		const base = (process.env.AI_SERVICE_URL ?? "http://localhost:8000").replace(/\/+$/, "");
		const response = await fetch(`${base}/route-incident-discovery`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "x-ctms-survival-token": token },
			body: JSON.stringify({ location: scope }),
			signal: AbortSignal.timeout(36000),
			redirect: "error",
		});
		if (!response.ok) return unavailableIncident();
		const result = await response.json();
		return Array.isArray(result.candidates) && Array.isArray(result.validatedExtractions)
			? result
			: unavailableIncident();
	} catch {
		return unavailableIncident();
	}
}
export async function registerIncidentSelection(
	db: DataSource,
	token: string,
	host: string,
	scope: string
) {
	await db.query("INSERT INTO route_incident_scopes(scope) VALUES($1) ON CONFLICT DO NOTHING", [
		scope,
	]);
	await db.query(
		"INSERT INTO route_incident_selections(token,host_id,scope,expires_at) VALUES($1,$2,$3,now()+interval '24 hours') ON CONFLICT DO NOTHING",
		[token, host, scope]
	);
}
export async function bindIncidentSelection(
	manager: EntityManager,
	route: string,
	host: string,
	token: string
) {
	await manager.query(
		`INSERT INTO route_incident_bindings(route_id,scope)
 SELECT $1,s.scope FROM route_incident_selections s WHERE s.token=$2 AND s.host_id=$3 AND expires_at>now()
 ON CONFLICT(route_id) DO UPDATE SET scope=excluded.scope`,
		[route, token, host]
	);
}
/** Shared DB lease avoids duplicate calls across hosts/workers. Never erase prior material evidence on outage or silence. */
const pendingScopes = new WeakMap<DataSource, Map<string, Promise<IncidentReport>>>();
export function refreshIncidentScope(db: DataSource, scope: string): Promise<IncidentReport> {
	let pending = pendingScopes.get(db);
	if (!pending) {
		pending = new Map();
		pendingScopes.set(db, pending);
	}
	const active = pending.get(scope);
	if (active) return active;
	const scopeRequests = pending;
	const task = refreshScope(db, scope).finally(() => scopeRequests.delete(scope));
	pending.set(scope, task);
	return task;
}
async function refreshScope(db: DataSource, scope: string): Promise<IncidentReport> {
	const [claim] = await db.query(
		`UPDATE route_incident_scopes SET next_check=now()+interval '2 minutes',
 report=jsonb_set(report,'{discoveryVersion}','2'::jsonb)
 WHERE scope=$1 AND (next_check<=now() OR (checked_at IS NOT NULL
 AND report->>'discoveryVersion' IS DISTINCT FROM '2' AND report->>'status' IN ('NO_RELEVANT_DATA','PARTIAL','UNAVAILABLE'))) RETURNING scope`,
		[scope]
	);
	if (!claim) {
		const [row] = await db.query("SELECT report FROM route_incident_scopes WHERE scope=$1", [
			scope,
		]);
		return row?.report ?? unavailableIncident();
	}
	const report = await fetchIncidentReport(scope);
	report.discoveryVersion = 2;
	report.validatedExtractions = report.validatedExtractions.map((f) => ({
		...f,
		discoveryScope: scope,
	}));
	// Retain prior material claims by URL until authoritative reopening/review. Search absence is not reopening.
	const [previous] = await db.query(
		"SELECT report,commercial_hold FROM route_incident_scopes WHERE scope=$1",
		[scope]
	);
	const old = previous?.report as IncidentReport | undefined;
	if (old) {
		const byUrl = new Map(report.candidates.map((c) => [c.sourceUrl, c]));
		for (const c of old.candidates) {
			const current = byUrl.get(c.sourceUrl);
			if (!current) byUrl.set(c.sourceUrl, c);
			else if (c.commercialCandidate) current.commercialCandidate = true;
		}
		report.candidates = [...byUrl.values()].slice(0, 30);
		const facts = new Map(report.validatedExtractions.map((f) => [f.sourceUrl, f]));
		for (const f of old.validatedExtractions)
			if (!facts.has(f.sourceUrl) || f.commercialRestriction || f.accessRestriction === "CLOSED")
				facts.set(f.sourceUrl, { ...f, temporalStatus: "RETAINED_REPORT_REVIEW" });
		report.validatedExtractions = [...facts.values()].slice(0, 30);
		if (report.status === "UNAVAILABLE" && report.candidates.length) report.status = "PARTIAL";
	}
	// Persist only source metadata and validated classifications, not quoted source text.
	const persisted = {
		...report,
		validatedExtractions: report.validatedExtractions.map((f) => ({
			sourceUrl: f.sourceUrl,
			temporalStatus: f.temporalStatus,
			commercialRestriction: f.commercialRestriction,
			accessRestriction: f.accessRestriction,
			discoveryScope: scope,
			location: f.location,
			administrativeArea: f.administrativeArea,
			affectedRoadOrTrail: f.affectedRoadOrTrail,
			restrictionScope: f.restrictionScope,
			spatialPrecision: f.spatialPrecision,
			incidentType: f.incidentType,
			physicalCondition: f.physicalCondition,
			verificationStatus: "EVIDENCE_VALIDATED",
		})),
	};
	await db.query(
		`UPDATE route_incident_scopes SET report=$2::jsonb,checked_at=now(),next_check=now()+CASE WHEN $2::jsonb->>'status' IN ('UNAVAILABLE','PARTIAL','LOCATION_UNCONFIRMED') THEN interval '5 minutes' WHEN $2::jsonb->>'status'='NO_RELEVANT_DATA' THEN interval '15 minutes' ELSE interval '1 hour' END,
 commercial_hold=commercial_hold OR $3 WHERE scope=$1`,
		[scope, JSON.stringify(persisted), materialCommercial(report)]
	);
	return report;
}
export async function routeIncidentReport(
	db: DataSource,
	route: string
): Promise<IncidentReport | undefined> {
	const [row] = await db.query(
		"SELECT s.report FROM route_incident_bindings b JOIN route_incident_scopes s ON s.scope=b.scope WHERE route_id=$1",
		[route]
	);
	return row?.report;
}
export async function refreshBoundRoute(
	db: DataSource,
	route: string,
	line?: { coordinates: number[][] }
): Promise<void> {
	let [row] = await db.query("SELECT scope FROM route_incident_bindings WHERE route_id=$1", [
		route,
	]);
	if (!row && line) {
		const scope = await reverseIncidentScope(line.coordinates);
		if (scope) {
			await db.query("INSERT INTO route_incident_scopes(scope) VALUES($1) ON CONFLICT DO NOTHING", [
				scope,
			]);
			await db.query(
				"INSERT INTO route_incident_bindings(route_id,scope) VALUES($1,$2) ON CONFLICT DO NOTHING",
				[route, scope]
			);
			[row] = await db.query("SELECT scope FROM route_incident_bindings WHERE route_id=$1", [
				route,
			]);
		}
	}
	if (row) await refreshIncidentScope(db, row.scope);
}

// Reverse geocoding supplies administrative search context only, never hazard geometry.
async function reverseIncidentSamples(coords: number[][]): Promise<(string | undefined)[]> {
	const key = process.env.MAPTILER_API_KEY;
	if (!key || coords.length < 2) return [];
	try {
		const scopes = await Promise.all(
			[coords[0], coords[Math.floor(coords.length / 2)], coords[coords.length - 1]].map(
				async (point) => {
					const url = new URL(`https://api.maptiler.com/geocoding/${point.join(",")}.json`);
					url.search = new URLSearchParams({ key, language: "vi", limit: "1" }).toString();
					const response = await fetch(url, {
						signal: AbortSignal.timeout(3500),
						redirect: "error",
					});
					if (!response.ok) return undefined;
					const feature = (await response.json()).features?.[0];
					const context: {
						id?: string;
						text?: string;
						country_code?: string;
						short_code?: string;
					}[] = Array.isArray(feature?.context) ? feature.context : [];
					if (!context.some((c) => String(c?.country_code || c?.short_code).toLowerCase() === "vn"))
						return undefined;
					const region = context.filter(
						(c) =>
							typeof c?.id === "string" && c.id.startsWith("region.") && typeof c.text === "string"
					);
					const district = context.filter(
						(c) =>
							typeof c?.id === "string" &&
							c.id.startsWith("district.") &&
							typeof c.text === "string"
					);
					if (region.length !== 1 || district.length !== 1) return undefined;
					const districtName = district[0].text;
					const regionName = region[0].text;
					if (typeof districtName !== "string" || typeof regionName !== "string") return undefined;
					const names = [districtName, regionName];
					return names.every((n) => n.trim() && !n.includes("|")) ? names.join("|") : undefined;
				}
			)
		);
		return scopes;
	} catch {
		return [];
	}
}

export async function reverseIncidentScope(coords: number[][]): Promise<string | undefined> {
	const scopes = await reverseIncidentSamples(coords);
	return scopes[0] && scopes.every((s) => s === scopes[0]) ? scopes[0] : undefined;
}

/** Route corridor is administrative search context only; it does not locate an incident. */
export async function discoverIncidentCorridor(
	db: DataSource,
	coordinates: number[][],
	areaScope?: string,
	endpoints?: { origin?: string; destination?: string }
): Promise<IncidentReport> {
	const samples = await reverseIncidentSamples(coordinates);
	const scopes = [...new Set(samples.filter((s): s is string => !!s))];
	if (!scopes.length) return unavailableIncident("LOCATION_UNCONFIRMED");
	const [name, region, parent] = (areaScope ?? "").split("|");
	const areaNames = new Set([
		areaScope,
		name && region ? `${name}|${region}` : "",
		parent && region ? `${parent}|${region}` : "",
	]);
	// Endpoint names come only from server-generated routing landmarks, paired with
	// administrative context obtained at their actual route coordinates.
	const endpointScope = (name: string | undefined, scope: string | undefined) => {
		if (!name?.trim() || name.includes("|") || !scope) return undefined;
		const [district, region] = scope.split("|");
		const value = name === district ? scope : `${name}|${region}`;
		return value.length <= 300 ? value : undefined;
	};
	const requested = [
		...new Set(
			[
				endpointScope(endpoints?.destination, samples.at(-1)),
				endpointScope(endpoints?.origin, samples[0]),
				...scopes,
			].filter((s): s is string => !!s)
		),
	].filter((scope) => !areaNames.has(scope));
	const extra = requested.slice(0, 3);
	const incomplete = samples.some((s) => !s) || requested.length > extra.length;
	if (!extra.length) return unavailableIncident(incomplete ? "PARTIAL" : "AREA_REUSED");
	const reports = await Promise.all(
		extra.map(async (scope) => {
			try {
				await db.query(
					"INSERT INTO route_incident_scopes(scope) VALUES($1) ON CONFLICT DO NOTHING",
					[scope]
				);
				return await refreshIncidentScope(db, scope);
			} catch {
				return fetchIncidentReport(scope);
			}
		})
	);
	return {
		status:
			!incomplete &&
			reports.every((r) => r.status === "AVAILABLE" || r.status === "NO_RELEVANT_DATA")
				? reports.some((r) => r.candidates.length)
					? "AVAILABLE"
					: "NO_RELEVANT_DATA"
				: "PARTIAL",
		candidates: [
			...new Map(reports.flatMap((r) => r.candidates).map((c) => [c.sourceUrl, c])).values(),
		],
		validatedExtractions: [
			...new Map(
				reports.flatMap((r) => r.validatedExtractions).map((f) => [f.sourceUrl, f])
			).values(),
		],
	};
}
