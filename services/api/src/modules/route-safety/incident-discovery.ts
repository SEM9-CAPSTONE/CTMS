import type { DataSource, EntityManager } from "typeorm";
import { type DiscoverySpatialFact, containingDiscoveryArea } from "./spatial-incident";

type PlaceContext = { id?: string; text?: string; country_code?: string; short_code?: string };
type DiscoveryPlace = {
	text?: string;
	place_name?: string;
	center?: number[];
	context?: PlaceContext[];
};
const contextName = (value?: string) =>
	typeof value === "string" && value.trim() && !value.includes("|") ? value.trim() : undefined;
const equalName = (a: string, b: string) =>
	a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();
function contextLevel(context: PlaceContext[], level: string) {
	const entries = context.filter(
		(c) => typeof c?.id === "string" && c.id.startsWith(`${level}.`) && contextName(c.text)
	);
	return {
		ambiguous: entries.length > 1,
		name: entries.length === 1 ? contextName(entries[0].text) : undefined,
	};
}

// MapTiler can expose a current administrative unit as municipality.* rather
// than district.*, including as the reverse-geocoded feature itself.
function administrativeParent(context: PlaceContext[]) {
	const district = contextLevel(context, "district");
	return district.ambiguous || district.name ? district : contextLevel(context, "municipality");
}
function reverseFeatureContext(
	feature?: PlaceContext & { context?: PlaceContext[] }
): PlaceContext[] {
	const context = Array.isArray(feature?.context) ? [...feature.context] : [];
	if (
		typeof feature?.id === "string" &&
		/^(district|municipality)\./.test(feature.id) &&
		contextName(feature.text) &&
		!context.some((c) => c?.id === feature.id && c.text === feature.text)
	) {
		context.push({ id: feature.id, text: feature.text });
	}
	return context;
}
function parentContext(context: PlaceContext[], name: string, area: string) {
	for (const candidate of [
		administrativeParent(context),
		contextLevel(context, "place"),
		contextLevel(context, "locality"),
	]) {
		if (candidate.ambiguous) return candidate;
		if (candidate.name && !equalName(candidate.name, name) && !equalName(candidate.name, area))
			return candidate;
	}
	return { ambiguous: false, name: undefined };
}
export function incidentDiscoveryScope(place: DiscoveryPlace): string | undefined {
	const name = contextName(place.text ?? place.place_name?.split(",")[0]);
	const context = Array.isArray(place.context) ? place.context : [];
	const area = contextLevel(context, "region").name;
	if (!name || !area || equalName(name, area) || name.length + area.length > 299) return undefined;
	const parent = parentContext(context, name, area).name;
	return parent && name.length + area.length + parent.length <= 298
		? `${name}|${area}|${parent}`
		: `${name}|${area}`;
}

/** Enrich only provider-resolved places, with named authorized containment or same-region reverse context. */
export async function resolveIncidentGeographicScope(
	db: Pick<DataSource, "query">,
	place: DiscoveryPlace
) {
	const base = incidentDiscoveryScope(place);
	if (!place.center || place.center.length !== 2 || !place.center.every(Number.isFinite))
		return base;
	const name = contextName(place.text ?? place.place_name?.split(",")[0]);
	const forward = Array.isArray(place.context) ? place.context : [];
	if (!name || contextLevel(forward, "region").ambiguous) return base;
	const admin = contextLevel(forward, "region").name;
	if (admin && equalName(name, admin)) return base;
	const managed = admin ? await containingDiscoveryArea(db, place.center, admin) : undefined;
	const scope = (region: string, candidate?: string) =>
		incidentDiscoveryScope({
			text: name,
			context: [
				{ id: "region.resolved", text: region },
				...(candidate ? [{ id: "district.resolved", text: candidate }] : []),
			],
		});
	if (admin && managed && !equalName(managed, name)) return scope(admin, managed);
	if (
		admin &&
		(administrativeParent(forward).name || parentContext(forward, name, admin).ambiguous)
	)
		return base;
	const key = process.env.MAPTILER_API_KEY;
	if (!key) return base;
	try {
		const url = new URL(`https://api.maptiler.com/geocoding/${place.center.join(",")}.json`);
		url.search = new URLSearchParams({ key, language: "vi", limit: "1" }).toString();
		const response = await fetch(url, { signal: AbortSignal.timeout(3500), redirect: "error" });
		if (!response.ok) return base;
		const context = reverseFeatureContext((await response.json()).features?.[0]);
		if (
			!Array.isArray(context) ||
			!context.some((c) => String(c?.country_code || c?.short_code).toLowerCase() === "vn")
		)
			return base;
		const region = contextLevel(context, "region").name;
		if (!region || (admin && !equalName(region, admin))) return base;
		const covered = admin ? undefined : await containingDiscoveryArea(db, place.center, region);
		return (
			scope(
				region,
				covered && !equalName(covered, name) ? covered : parentContext(context, name, region).name
			) ?? base
		);
	} catch {
		return base;
	}
}

/** Reverse geocoding checks administration/country, never supplies an incident point. */
export async function verifyIncidentCoordinateContext(
	point: [number, number],
	administration: string
): Promise<boolean> {
	const key = process.env.MAPTILER_API_KEY;
	if (!key) return false;
	try {
		const url = new URL(`https://api.maptiler.com/geocoding/${point.join(",")}.json`);
		url.search = new URLSearchParams({ key, language: "vi", limit: "1" }).toString();
		const response = await fetch(url, { signal: AbortSignal.timeout(3500), redirect: "error" });
		if (!response.ok) return false;
		const context = reverseFeatureContext((await response.json()).features?.[0]);
		const region = contextLevel(context, "region");
		return (
			!region.ambiguous &&
			!!region.name &&
			equalName(region.name, administration) &&
			context.some((c) => String(c?.country_code || c?.short_code).toLowerCase() === "vn")
		);
	} catch {
		return false;
	}
}

export type IncidentReport = {
	status: string;
	searchCoverage?: "COMPLETE" | "INCOMPLETE";
	parentAreaStatus?: "RESOLVED" | "UNRESOLVED";
	searchCounts?: {
		planned: number;
		completed: number;
		rawResults: number;
		uniqueCandidates: number;
	};
	candidates: {
		sourceUrl: string;
		sourceDomain?: string;
		geographicStatus?: string;
		spatialApplicability?: string;
		sourcePublishedDate?: string | null;
		searchIntents?: string[];
		commercialCandidate?: boolean;
		extractionStatus?: string;
		physicalSearchSignal?: boolean;
		accessSearchSignal?: boolean;
		reopeningSearchSignal?: boolean;
		searchScopes?: string[];
		mentionedChainageMeters?: number[];
		spatialFollowupLeadIds?: string[];
	}[];
	validatedExtractions: (DiscoverySpatialFact & {
		temporalStatus?: string;
		statusObservedDate?: string | null;
		effectiveDate?: string | null;
		effectiveUntil?: string | null;
		currentStatus?: string | null;
	})[];
	discoveryVersion?: number;
	candidateRankingVersion?: number;
	spatialVersion?: number;
	spatialFollowup?: {
		status: string;
		planned: number;
		completed: number;
		rawResults?: number;
		eligibleTargets?: number;
		searchedTargets?: number;
		deferredTargets?: number;
	};
	confirmedAliases?: string[];
};
export const unavailableIncident = (status = "UNAVAILABLE"): IncidentReport => ({
	status,
	candidates: [],
	validatedExtractions: [],
});
export const discoveryEnabled = () => process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED === "true";

function mergeCandidate(
	old: IncidentReport["candidates"][number],
	next: IncidentReport["candidates"][number]
) {
	return {
		...old,
		...next,
		commercialCandidate: old.commercialCandidate || next.commercialCandidate,
		physicalSearchSignal: old.physicalSearchSignal || next.physicalSearchSignal,
		accessSearchSignal: old.accessSearchSignal || next.accessSearchSignal,
		reopeningSearchSignal: old.reopeningSearchSignal || next.reopeningSearchSignal,
		sourcePublishedDate: next.sourcePublishedDate ?? old.sourcePublishedDate,
		searchScopes: [...new Set([...(old.searchScopes ?? []), ...(next.searchScopes ?? [])])],
		searchIntents: [...new Set([...(old.searchIntents ?? []), ...(next.searchIntents ?? [])])],
		spatialFollowupLeadIds: [
			...new Set([...(old.spatialFollowupLeadIds ?? []), ...(next.spatialFollowupLeadIds ?? [])]),
		].slice(0, 8),
		mentionedChainageMeters: [
			...new Set([...(old.mentionedChainageMeters ?? []), ...(next.mentionedChainageMeters ?? [])]),
		].slice(0, 12),
	};
}

function retainedSpatialEvidence(
	old: IncidentReport["validatedExtractions"][number],
	fresh: IncidentReport["validatedExtractions"][number]
) {
	const sameEvent =
		old.eventDate &&
		old.eventDate === fresh.eventDate &&
		old.location === fresh.location &&
		old.affectedRoadOrTrail === fresh.affectedRoadOrTrail &&
		old.administrativeArea === fresh.administrativeArea;
	if (!sameEvent) return fresh.spatialEvidence;
	const prior = old.spatialEvidence;
	const next = fresh.spatialEvidence;
	if (!next || next.status === "INSUFFICIENT") return prior ?? next;
	const a = prior?.fields.coordinates?.value;
	const b = next.fields.coordinates?.value;
	if (
		prior?.status === "CONFLICT" ||
		(a && b && (a.longitude !== b.longitude || a.latitude !== b.latitude || a.crs !== b.crs))
	)
		return { ...next, status: "CONFLICT" as const };
	return next;
}

/** Only authenticated internal extraction results are stored; no article text or model geometry. */
export function materialCommercial(report: IncidentReport): boolean {
	return (
		report.validatedExtractions.some((f) =>
			["CONDITIONAL", "PROHIBITED"].includes(f.commercialRestriction ?? "")
		) || report.candidates.some((c) => c.commercialCandidate === true)
	);
}
export async function fetchIncidentReport(
	scope: string,
	aliases: string[] = [],
	spatialFollowupCalls?: number
): Promise<IncidentReport> {
	const token = process.env.AI_SURVIVAL_SERVICE_TOKEN?.trim();
	if (!token) return unavailableIncident();
	try {
		const base = (process.env.AI_SERVICE_URL ?? "http://localhost:8000").replace(/\/+$/, "");
		const response = await fetch(`${base}/route-incident-discovery`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "x-ctms-survival-token": token },
			body: JSON.stringify({
				location: scope,
				...(aliases.length ? { aliases: aliases.slice(0, 10) } : {}),
				spatialFollowupCalls,
			}),
			signal: AbortSignal.timeout(65000),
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
export function refreshIncidentScope(
	db: DataSource,
	scope: string,
	aliases: string[] = [],
	spatialFollowupCalls?: number
): Promise<IncidentReport> {
	let pending = pendingScopes.get(db);
	if (!pending) {
		pending = new Map();
		pendingScopes.set(db, pending);
	}
	const active = pending.get(scope);
	if (active) return active;
	const scopeRequests = pending;
	const task = refreshScope(db, scope, aliases, spatialFollowupCalls).finally(() =>
		scopeRequests.delete(scope)
	);
	pending.set(scope, task);
	return task;
}
async function refreshScope(
	db: DataSource,
	scope: string,
	aliases: string[],
	spatialFollowupCalls?: number
): Promise<IncidentReport> {
	const [claim] = await db.query(
		`UPDATE route_incident_scopes SET next_check=now()+interval '2 minutes',
report=jsonb_set(report,'{refreshClaimVersion}','6'::jsonb)
 WHERE scope=$1 AND (next_check<=now() OR (checked_at IS NOT NULL
 AND report->>'refreshClaimVersion' IS DISTINCT FROM '6'
 AND (report->>'spatialVersion' IS DISTINCT FROM '2' OR report->>'candidateRankingVersion' IS DISTINCT FROM '1' OR (report->>'discoveryVersion' IS DISTINCT FROM '3'
 AND report->>'status' IN ('NO_RELEVANT_DATA','NO_RAW_RESULTS','FILTERED_RESULTS','PARTIAL','UNAVAILABLE'))))) RETURNING scope`,
		[scope]
	);
	if (!claim) {
		const [row] = await db.query("SELECT report FROM route_incident_scopes WHERE scope=$1", [
			scope,
		]);
		return row?.report ?? unavailableIncident();
	}
	const [previous] = await db.query(
		"SELECT report,commercial_hold FROM route_incident_scopes WHERE scope=$1",
		[scope]
	);
	const old = previous?.report as IncidentReport | undefined;
	const confirmedAliases = aliases.length ? aliases.slice(0, 10) : (old?.confirmedAliases ?? []);
	const report = await fetchIncidentReport(scope, confirmedAliases, spatialFollowupCalls);
	// A still-running old AI image may return a false negative. Do not label it as version 3.
	if (report.discoveryVersion !== 3) {
		report.searchCoverage = "INCOMPLETE";
		if (report.status === "NO_RELEVANT_DATA") report.status = "PARTIAL";
	}
	report.confirmedAliases = confirmedAliases;
	report.validatedExtractions = report.validatedExtractions.map((f) => ({
		...f,
		discoveryScope: scope,
	}));
	// Retain prior material claims by URL until authoritative reopening/review. Search absence is not reopening.
	if (old) {
		const byUrl = new Map(report.candidates.map((c) => [c.sourceUrl, c]));
		for (const c of old.candidates) {
			const current = byUrl.get(c.sourceUrl);
			if (!current) byUrl.set(c.sourceUrl, c);
			else byUrl.set(c.sourceUrl, mergeCandidate(c, current));
		}
		report.candidates = [...byUrl.values()].slice(0, 30);
		const facts = new Map(report.validatedExtractions.map((f) => [f.sourceUrl, f]));
		for (const f of old.validatedExtractions) {
			const fresh = facts.get(f.sourceUrl);
			if (!fresh || f.commercialRestriction || f.accessRestriction === "CLOSED") {
				const sameEvent =
					fresh?.eventDate &&
					fresh.eventDate === f.eventDate &&
					fresh.location === f.location &&
					fresh.affectedRoadOrTrail === f.affectedRoadOrTrail &&
					fresh.administrativeArea === f.administrativeArea;
				facts.set(f.sourceUrl, {
					...f,
					temporalStatus: "RETAINED_REPORT_REVIEW",
					spatialEvidence:
						sameEvent && fresh ? retainedSpatialEvidence(f, fresh) : f.spatialEvidence,
				});
			} else {
				facts.set(f.sourceUrl, { ...fresh, spatialEvidence: retainedSpatialEvidence(f, fresh) });
			}
		}
		report.validatedExtractions = [...facts.values()].slice(0, 30);
		if (report.status !== "AVAILABLE" && report.candidates.length) report.status = "PARTIAL";
	}
	// Persist only source metadata and validated classifications, not quoted source text.
	const persisted = {
		...report,
		refreshClaimVersion: 6,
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
			eventDate: f.eventDate,
			spatialEvidence: f.spatialEvidence,
			statusObservedDate: f.statusObservedDate,
			effectiveDate: f.effectiveDate,
			effectiveUntil: f.effectiveUntil,
			currentStatus: f.currentStatus,
			verificationStatus: "EVIDENCE_VALIDATED",
		})),
	};
	await db.query(
		`UPDATE route_incident_scopes SET report=$2::jsonb,checked_at=now(),next_check=now()+CASE WHEN $2::jsonb->>'discoveryVersion' IS DISTINCT FROM '3' THEN interval '2 minutes' WHEN $2::jsonb->>'status' IN ('UNAVAILABLE','PARTIAL','LOCATION_UNCONFIRMED') OR $2::jsonb->'spatialFollowup'->>'status'='INCOMPLETE' THEN interval '5 minutes' WHEN $2::jsonb->>'status' IN ('NO_RELEVANT_DATA','NO_RAW_RESULTS','FILTERED_RESULTS') THEN interval '15 minutes' ELSE interval '1 hour' END,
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
					const context = reverseFeatureContext(feature);
					if (!context.some((c) => String(c?.country_code || c?.short_code).toLowerCase() === "vn"))
						return undefined;
					const region = contextLevel(context, "region").name;
					const parent = administrativeParent(context).name;
					return region && parent && !equalName(parent, region) ? `${parent}|${region}` : undefined;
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

/** A missing corridor never discards area leads, and no search result proves route access. */
export function mergeIncidentReports(
	area: IncidentReport | undefined,
	corridor: IncidentReport
): IncidentReport {
	if (!area) return corridor;
	const leads = new Map(area.candidates.map((c) => [c.sourceUrl, c]));
	for (const c of corridor.candidates) {
		const old = leads.get(c.sourceUrl);
		leads.set(c.sourceUrl, old ? mergeCandidate(old, c) : c);
	}
	const candidates = [...leads.values()];
	const followups = [area.spatialFollowup, corridor.spatialFollowup].filter((r) => r !== undefined);
	const spatialFollowup = followups.length
		? {
				status: followups.some((r) => r.status === "INCOMPLETE")
					? "INCOMPLETE"
					: followups.some((r) => r.status === "COMPLETE")
						? "COMPLETE"
						: followups[0].status,
				planned: followups.reduce((sum, r) => sum + r.planned, 0),
				completed: followups.reduce((sum, r) => sum + r.completed, 0),
			}
		: undefined;
	const incomplete = [area, corridor].some(
		(r) =>
			r.searchCoverage === "INCOMPLETE" ||
			["UNAVAILABLE", "PARTIAL", "LOCATION_UNCONFIRMED"].includes(r.status)
	);
	return {
		status: incomplete
			? "PARTIAL"
			: candidates.length
				? "AVAILABLE"
				: [area.status, corridor.status].includes("FILTERED_RESULTS")
					? "FILTERED_RESULTS"
					: corridor.status === "AREA_REUSED"
						? area.status
						: corridor.status,
		searchCoverage: incomplete ? "INCOMPLETE" : "COMPLETE",
		parentAreaStatus: area.parentAreaStatus,
		spatialFollowup,
		candidates,
		validatedExtractions: [
			...new Map(
				[...area.validatedExtractions, ...corridor.validatedExtractions].map((f) => [
					f.sourceUrl,
					f,
				])
			).values(),
		],
	};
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
	const configured = Number(process.env.ROUTE_SPATIAL_FOLLOWUP_CALLS ?? 4);
	const corridorBudget = Number.isSafeInteger(configured)
		? Math.min(4, Math.max(0, configured))
		: 4;
	const reports = await Promise.all(
		extra.map(async (scope, index) => {
			// Shared corridor budget, not four extra calls per reverse-geocoded scope.
			const budget =
				Math.floor(corridorBudget / extra.length) + (index < corridorBudget % extra.length ? 1 : 0);
			try {
				await db.query(
					"INSERT INTO route_incident_scopes(scope) VALUES($1) ON CONFLICT DO NOTHING",
					[scope]
				);
				return await refreshIncidentScope(db, scope, [], budget);
			} catch {
				return fetchIncidentReport(scope, [], budget);
			}
		})
	);
	const complete =
		!incomplete &&
		reports.every(
			(r) =>
				r.searchCoverage !== "INCOMPLETE" &&
				["AVAILABLE", "NO_RAW_RESULTS", "FILTERED_RESULTS", "NO_RELEVANT_DATA"].includes(r.status)
		);
	const combined = reports.reduce<IncidentReport | undefined>(
		(prior, report) => mergeIncidentReports(prior, report),
		undefined
	);
	return {
		status: complete
			? reports.some((r) => r.candidates.length)
				? "AVAILABLE"
				: reports.some((r) => r.status === "FILTERED_RESULTS")
					? "FILTERED_RESULTS"
					: reports.some((r) => r.status === "NO_RELEVANT_DATA")
						? "NO_RELEVANT_DATA"
						: "NO_RAW_RESULTS"
			: "PARTIAL",
		searchCoverage: complete ? "COMPLETE" : "INCOMPLETE",
		spatialFollowup: combined?.spatialFollowup,
		candidates: combined?.candidates ?? [],
		validatedExtractions: [
			...new Map(
				reports.flatMap((r) => r.validatedExtractions).map((f) => [f.sourceUrl, f])
			).values(),
		],
	};
}
