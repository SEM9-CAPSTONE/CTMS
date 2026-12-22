import { createHash, randomUUID } from "node:crypto";
import type { DataSource, EntityManager } from "typeorm";
import {
	type FieldReconciliation,
	readRouteFieldReconciliation,
} from "../incidents/field-incident-reconciliation";
import type { SearchCalibrationToken } from "./route-chainage";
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
	searchRoadLookups?: {
		sourceUrl: string;
		physicalSearchSignal: true;
		searchRoadTokens: { scope: string; road: string; meters: number; incidentType?: string }[];
	}[];
	searchCalibrationTokens?: SearchCalibrationToken[];
	searchCalibrationOverflow?: boolean;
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
		metadataAuthorized?: true;
		sourceTitle?: string;
		sourceDescription?: string;
		sourcePublisher?: string;
		sourceFaviconUrl?: string;
		sourceThumbnailUrl?: string;
		sourceFaviconAuthorized?: true;
		sourceThumbnailAuthorized?: true;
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
		searchRoadTokens?: { scope: string; road: string; meters: number; incidentType?: string }[];
		incidentSearchTerms?: string[];
		spatialFollowupLeadIds?: string[];
	}[];
	validatedExtractions: (DiscoverySpatialFact & {
		temporalStatus?: string;
		statusObservedDate?: string | null;
		effectiveDate?: string | null;
		effectiveUntil?: string | null;
		currentStatus?: string | null;
		evidenceReferences?: Record<string, string[]>;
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
	investigation?: { status: "QUEUED" | "RUNNING" | "COMPLETE" | "FAILED" };
	fieldReconciliations?: FieldReconciliation[];
};
type StoredReport = IncidentReport & {
	refreshClaimVersion?: number;
	continuationToken?: string;
	job?: { id: string; budget: number; attempts: number };
	claimId?: string;
};
const publicReport = ({
	continuationToken: _token,
	job: _job,
	claimId: _claim,
	refreshClaimVersion: _version,
	...report
}: StoredReport): IncidentReport => ({
	...report,
	candidates: report.candidates.map(authorizedCandidateMetadata),
	validatedExtractions: report.validatedExtractions.map(identifyIncident),
});
/** Only operator-authorized display metadata from the internal AI service.
 * Search snippets are not display metadata and are never copied into this contract. */
function authorizedCandidateMetadata(candidate: IncidentReport["candidates"][number]) {
	const {
		metadataAuthorized,
		sourceTitle,
		sourceDescription,
		sourcePublisher,
		sourceFaviconUrl,
		sourceThumbnailUrl,
		sourceFaviconAuthorized,
		sourceThumbnailAuthorized,
		...lead
	} = candidate;
	if (metadataAuthorized !== true) return lead;
	const bounded = (value: unknown, max: number) =>
		typeof value === "string" && value.trim() ? value.slice(0, max) : undefined;
	const safeAsset = (value: unknown) => {
		if (typeof value !== "string" || value.length > 2048) return undefined;
		try {
			const url = new URL(value);
			return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
		} catch {
			return undefined;
		}
	};
	const favicon = sourceFaviconAuthorized === true ? safeAsset(sourceFaviconUrl) : undefined;
	const thumbnail = sourceThumbnailAuthorized === true ? safeAsset(sourceThumbnailUrl) : undefined;
	return {
		...lead,
		metadataAuthorized: true as const,
		sourceTitle: bounded(sourceTitle, 300),
		sourceDescription: bounded(sourceDescription, 500),
		sourcePublisher: bounded(sourcePublisher, 150),
		...(favicon ? { sourceFaviconUrl: favicon, sourceFaviconAuthorized: true as const } : {}),
		...(thumbnail
			? { sourceThumbnailUrl: thumbnail, sourceThumbnailAuthorized: true as const }
			: {}),
	};
}
function canonical(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(canonical);
	if (value && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value)
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([key, item]) => [key, canonical(item)])
		);
	return value;
}
const keyHash = (value: unknown) =>
	createHash("sha256")
		.update(JSON.stringify(canonical(value)))
		.digest("hex");
type Fact = IncidentReport["validatedExtractions"][number];
export function identifyIncident(f: Fact): Fact {
	const identity = [
		f.eventDate,
		f.administrativeArea,
		f.affectedRoadOrTrail,
		f.location,
		f.incidentType,
	];
	const exact = identity.every(Boolean);
	const incidentId = `incident:${keyHash(exact ? identity : [f.sourceUrl, ...identity, f.restrictionScope, f.statusObservedDate, f.effectiveDate, f.commercialRestriction, f.accessRestriction, f.spatialEvidence?.fields.chainage?.value, f.evidenceReferences?.location, f.evidenceReferences?.eventDate, f.evidenceReferences?.incidentType])}`;
	const evidenceId = `evidence:${keyHash([incidentId, f.sourceUrl, f.eventDate, f.statusObservedDate, f.effectiveDate, f.effectiveUntil, f.currentStatus, f.accessRestriction, f.commercialRestriction, f.physicalCondition, f.spatialEvidence, f.evidenceReferences])}`;
	return { ...f, incidentId, evidenceId };
}

function earliestDocumentedDate(...dates: (string | null | undefined)[]) {
	const known = dates.filter(
		(date): date is string => typeof date === "string" && /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date)
	);
	return known.filter((date) => !known.some((other) => other.startsWith(`${date}-`))).sort()[0];
}

/** Never erase distinct observations merely because they came from one URL. */
function mergeFacts(previous: Fact[], next: Fact[], markRetained = false): Fact[] {
	const facts = new Map(next.map((f) => identifyIncident(f)).map((f) => [f.evidenceId, f]));
	for (const old of previous.map(identifyIncident)) {
		const current = facts.get(old.evidenceId);
		facts.set(
			old.evidenceId,
			current
				? {
						...current,
						recordedOccurrenceDate: earliestDocumentedDate(
							old.recordedOccurrenceDate,
							current.recordedOccurrenceDate
						),
						initialReportDate: earliestDocumentedDate(
							old.initialReportDate,
							current.initialReportDate
						),
						spatialEvidence: retainedSpatialEvidence(old, current),
					}
				: markRetained
					? { ...old, temporalStatus: "RETAINED_REPORT_REVIEW" }
					: old
		);
	}
	const values = [...facts.values()];
	const dates = new Map<string, Pick<Fact, "recordedOccurrenceDate" | "initialReportDate">>();
	for (const fact of values) {
		if (!fact.incidentId) continue;
		const prior = dates.get(fact.incidentId);
		dates.set(fact.incidentId, {
			recordedOccurrenceDate: earliestDocumentedDate(
				prior?.recordedOccurrenceDate,
				fact.eventDate,
				fact.recordedOccurrenceDate
			),
			initialReportDate: earliestDocumentedDate(prior?.initialReportDate, fact.initialReportDate),
		});
	}
	// A bounded history must never evict material claims just because less relevant newer sources arrived.
	const material = (f: Fact) => !!f.commercialRestriction || f.accessRestriction === "CLOSED";
	const selected = new Set(
		[...values.filter(material), ...values.filter((f) => !material(f))].slice(0, 60)
	);
	return values
		.filter((fact) => selected.has(fact))
		.map((fact) => ({
			...fact,
			...(fact.incidentId ? dates.get(fact.incidentId) : undefined),
		}));
}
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
	return authorizedCandidateMetadata({
		...old,
		...next,
		// Revoked/missing metadata authorization on a fresh lead must not inherit old display text.
		metadataAuthorized: next.metadataAuthorized,
		sourceTitle: next.sourceTitle,
		sourceDescription: next.sourceDescription,
		sourcePublisher: next.sourcePublisher,
		sourceFaviconUrl: next.sourceFaviconUrl,
		sourceThumbnailUrl: next.sourceThumbnailUrl,
		sourceFaviconAuthorized: next.sourceFaviconAuthorized,
		sourceThumbnailAuthorized: next.sourceThumbnailAuthorized,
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
		...(old.searchRoadTokens?.length || next.searchRoadTokens?.length
			? {
					searchRoadTokens: Array.from(
						new Map(
							[...(old.searchRoadTokens ?? []), ...(next.searchRoadTokens ?? [])].map((token) => [
								JSON.stringify([token.scope, token.road, token.meters, token.incidentType]),
								token,
							])
						).values()
					).slice(0, 6),
				}
			: {}),
	});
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
	const originA = prior?.fields.chainageOrigin?.value;
	const originB = next.fields.chainageOrigin?.value;
	if (
		prior?.status === "CONFLICT" ||
		(originA &&
			originB &&
			(originA.name.normalize("NFC").trim().toLocaleLowerCase("vi") !==
				originB.name.normalize("NFC").trim().toLocaleLowerCase("vi") ||
				originA.road !== originB.road)) ||
		(a && b && (a.longitude !== b.longitude || a.latitude !== b.latitude || a.crs !== b.crs))
	)
		return { ...next, status: "CONFLICT" as const };
	if (
		prior?.fields.roadReference?.value === next.fields.roadReference?.value &&
		next.fields.chainage &&
		prior
	) {
		const anchors = [
			...(prior.fields.roadCalibrationAnchors ?? []),
			...(next.fields.roadCalibrationAnchors ?? []),
		];
		return {
			...next,
			fields: {
				...next.fields,
				...(prior.fields.chainageOrigin && !originB
					? { chainageOrigin: prior.fields.chainageOrigin }
					: {}),
				...(anchors.length
					? {
							roadCalibrationAnchors: [
								...new Map(anchors.map((a) => [JSON.stringify(a), a])).values(),
							].slice(0, 24),
						}
					: {}),
			},
		};
	}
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
function sanitizeRoadLookups(raw: unknown): NonNullable<IncidentReport["searchRoadLookups"]> {
	if (!Array.isArray(raw)) return [];
	return raw.slice(0, 60).flatMap((row) => {
		if (
			row?.physicalSearchSignal !== true ||
			typeof row.sourceUrl !== "string" ||
			row.sourceUrl.length > 2048 ||
			!Array.isArray(row.searchRoadTokens)
		)
			return [];
		try {
			const url = new URL(row.sourceUrl);
			if (url.protocol !== "https:" || url.username || url.password) return [];
		} catch {
			return [];
		}
		const searchRoadTokens = row.searchRoadTokens
			.slice(0, 6)
			.flatMap((token: Record<string, unknown>) => {
				if (
					!token ||
					typeof token.road !== "string" ||
					token.road.length > 120 ||
					typeof token.scope !== "string" ||
					token.scope.length > 500 ||
					typeof token.meters !== "number" ||
					!Number.isSafeInteger(token.meters) ||
					token.meters < 0 ||
					token.meters > 999999
				)
					return [];
				return [
					{
						road: token.road,
						scope: token.scope,
						meters: token.meters,
						incidentType:
							typeof token.incidentType === "string" ? token.incidentType.slice(0, 30) : undefined,
					},
				];
			});
		return [{ sourceUrl: row.sourceUrl, physicalSearchSignal: true as const, searchRoadTokens }];
	});
}

function sanitizeSearchCalibration(report: Record<string, unknown>) {
	const raw = report.searchCalibrationTokens;
	if (
		report.searchCalibrationOverflow === true ||
		(raw !== undefined && (!Array.isArray(raw) || raw.length > 60))
	)
		return { searchCalibrationOverflow: true, searchCalibrationTokens: [] };
	if (!Array.isArray(raw)) return {};
	const tokens: SearchCalibrationToken[] = [];
	for (const value of raw) {
		if (!value || typeof value !== "object")
			return { searchCalibrationOverflow: true, searchCalibrationTokens: [] };
		const { name, road, scope, meters, sourceUrl, basis } = value;
		if (
			typeof name !== "string" ||
			name.length < 3 ||
			name.length > 100 ||
			typeof road !== "string" ||
			road.length < 3 ||
			road.length > 120 ||
			typeof scope !== "string" ||
			scope.length > 500 ||
			!scope.includes("|") ||
			!Number.isSafeInteger(meters) ||
			meters < 0 ||
			meters > 999999 ||
			typeof sourceUrl !== "string" ||
			sourceUrl.length > 2048 ||
			![
				"EXPLICIT_MARKER",
				"DOCUMENTED_ENDPOINT_LENGTH",
				"ORIGIN_DISTANCE",
				"APPROACH_JUNCTION",
			].includes(basis)
		)
			return { searchCalibrationOverflow: true, searchCalibrationTokens: [] };
		try {
			const url = new URL(sourceUrl);
			if (url.protocol !== "https:" || url.username || url.password)
				throw new Error("invalid source");
		} catch {
			return { searchCalibrationOverflow: true, searchCalibrationTokens: [] };
		}
		tokens.push({ name, road, scope, meters, sourceUrl, basis });
	}
	return { searchCalibrationTokens: tokens, searchCalibrationOverflow: false };
}

export async function fetchIncidentReport(
	scope: string,
	aliases: string[] = [],
	spatialFollowupCalls?: number,
	options?: { deferSpatial?: boolean; continuationToken?: string }
): Promise<StoredReport> {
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
				...options,
			}),
			signal: AbortSignal.timeout(65000),
			redirect: "error",
		});
		if (!response.ok) return unavailableIncident();
		const result = await response.json();
		return Array.isArray(result.candidates) && Array.isArray(result.validatedExtractions)
			? {
					...result,
					...sanitizeSearchCalibration(result),
					...(result.searchRoadLookups !== undefined
						? { searchRoadLookups: sanitizeRoadLookups(result.searchRoadLookups) }
						: {}),
					candidates: result.candidates.map(authorizedCandidateMetadata),
				}
			: unavailableIncident();
	} catch {
		return unavailableIncident();
	}
}
/** A storage outage cannot queue a durable continuation. Return leads only, never leak its token. */
export async function fallbackIncidentReport(
	scope: string,
	aliases: string[] = []
): Promise<IncidentReport> {
	const report = publicReport(await fetchIncidentReport(scope, aliases, 0, { deferSpatial: true }));
	if (report.spatialFollowup?.status === "QUEUED")
		report.spatialFollowup = { ...report.spatialFollowup, status: "INCOMPLETE" };
	return { ...report, investigation: { status: "FAILED" }, searchCoverage: "INCOMPLETE" };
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
async function readStoredReport(db: DataSource, scope: string): Promise<StoredReport | undefined> {
	const [row] = await db.query("SELECT report FROM route_incident_scopes WHERE scope=$1", [scope]);
	return row?.report;
}
const budgetLimit = (value?: number) => {
	const n = value ?? Number(process.env.ROUTE_SPATIAL_FOLLOWUP_CALLS ?? 4);
	return Number.isSafeInteger(n) ? Math.max(0, Math.min(4, n)) : 4;
};

async function refreshScope(
	db: DataSource,
	scope: string,
	aliases: string[],
	spatialFollowupCalls?: number
): Promise<IncidentReport> {
	const old = await readStoredReport(db, scope);
	if (
		old?.job &&
		old.continuationToken &&
		["QUEUED", "RUNNING"].includes(old.investigation?.status ?? "")
	) {
		void investigateScope(db, scope).catch(() => undefined);
		return publicReport(old);
	}
	const id = randomUUID();
	const [claim] = await db.query(
		`WITH claimed AS (UPDATE route_incident_scopes SET next_check=now()+interval '2 minutes',
report=jsonb_set(jsonb_set(report,'{refreshClaimVersion}','13'::jsonb),'{claimId}',to_jsonb($2::text))
 WHERE scope=$1 AND NOT (report ? 'continuationToken' AND COALESCE(report->'investigation'->>'status','') IN ('QUEUED','RUNNING')) AND (next_check<=now() OR (checked_at IS NOT NULL
 AND report->>'refreshClaimVersion' IS DISTINCT FROM '13')) RETURNING scope) SELECT scope FROM claimed`,
		[scope, id]
	);
	if (!claim) return publicReport((await readStoredReport(db, scope)) ?? unavailableIncident());
	const confirmedAliases = aliases.length ? aliases.slice(0, 10) : (old?.confirmedAliases ?? []);
	const budget = budgetLimit(spatialFollowupCalls);
	const report = await fetchIncidentReport(scope, confirmedAliases, budget, { deferSpatial: true });
	const merged = mergeRefresh(scope, old, report, confirmedAliases);
	const token = report.continuationToken;
	if (typeof token === "string" && token.length > 0 && token.length <= 524288) {
		merged.continuationToken = token;
		merged.job = { id, budget, attempts: 0 };
		merged.investigation = { status: "QUEUED" };
	} else {
		merged.continuationToken = undefined;
		merged.job = undefined;
		merged.investigation = { status: report.status === "UNAVAILABLE" ? "FAILED" : "COMPLETE" };
	}
	const saved = await saveReport(db, scope, id, merged, false);
	if (!saved) return publicReport((await readStoredReport(db, scope)) ?? unavailableIncident());
	if (merged.job) void investigateScope(db, scope).catch(() => undefined);
	return publicReport(merged);
}

function mergeRefresh(
	scope: string,
	old: StoredReport | undefined,
	report: StoredReport,
	aliases: string[]
) {
	if (report.discoveryVersion !== 3) {
		report.searchCoverage = "INCOMPLETE";
		if (report.status === "NO_RELEVANT_DATA") report.status = "PARTIAL";
	}
	const byUrl = new Map(report.candidates.map((c) => [c.sourceUrl, c]));
	for (const c of old?.candidates ?? []) {
		const current = byUrl.get(c.sourceUrl);
		// A fresh source policy may have removed lookup permission. Keep the
		// historical link, but never restore its old road keys on refresh.
		const { searchRoadTokens: _priorKeys, ...historical } = c;
		byUrl.set(c.sourceUrl, current ? mergeCandidate(historical, current) : historical);
	}
	const leads = [...byUrl.values()];
	const retainedMaterial = leads.filter((c) => c.commercialCandidate === true);
	const selected = new Set([...new Set([...retainedMaterial, ...leads])].slice(0, 60));
	report.candidates = leads.filter((lead) => selected.has(lead));
	report.confirmedAliases = aliases;
	report.validatedExtractions = mergeFacts(
		old?.validatedExtractions ?? [],
		report.validatedExtractions.map((f) => ({
			...f,
			discoveryScope: scope,
		})),
		true
	);
	if (report.status !== "AVAILABLE" && report.candidates.length) report.status = "PARTIAL";
	return report;
}

async function saveReport(
	db: DataSource,
	scope: string,
	id: string,
	report: StoredReport,
	background: boolean
) {
	// Keep source metadata and validated fields only. Never persist article quotations.
	const persisted = {
		...report,
		refreshClaimVersion: 13,
		claimId: id,
		validatedExtractions: report.validatedExtractions.map((f) => ({
			incidentId: f.incidentId,
			evidenceId: f.evidenceId,
			sourceUrl: f.sourceUrl,
			extractionMethod: f.extractionMethod,
			sourceContentMode: f.sourceContentMode,
			sourcePermissionId: f.sourcePermissionId,
			temporalStatus: f.temporalStatus,
			commercialRestriction: f.commercialRestriction,
			accessRestriction: f.accessRestriction,
			discoveryScope: f.discoveryScope ?? scope,
			location: f.location,
			administrativeArea: f.administrativeArea,
			affectedRoadOrTrail: f.affectedRoadOrTrail,
			restrictionScope: f.restrictionScope,
			spatialPrecision: f.spatialPrecision,
			incidentType: f.incidentType,
			physicalCondition: f.physicalCondition,
			eventDate: f.eventDate,
			spatialEvidence: f.spatialEvidence,
			evidenceReferences: f.evidenceReferences,
			statusObservedDate: f.statusObservedDate,
			effectiveDate: f.effectiveDate,
			effectiveUntil: f.effectiveUntil,
			currentStatus: f.currentStatus,
			verificationStatus: "EVIDENCE_VALIDATED",
		})),
	};
	const rows = await db.query(
		`WITH saved AS (UPDATE route_incident_scopes SET report=$2::jsonb,checked_at=now(),next_check=now()+CASE WHEN $2::jsonb->'investigation'->>'status'='QUEUED' THEN interval '0 seconds' WHEN $2::jsonb->>'discoveryVersion' IS DISTINCT FROM '3' THEN interval '2 minutes' WHEN $2::jsonb->>'status' IN ('UNAVAILABLE','PARTIAL','LOCATION_UNCONFIRMED') OR $2::jsonb->'spatialFollowup'->>'status'='INCOMPLETE' OR $2::jsonb->'investigation'->>'status'='FAILED' THEN interval '5 minutes' WHEN $2::jsonb->>'status' IN ('NO_RELEVANT_DATA','NO_RAW_RESULTS','FILTERED_RESULTS') THEN interval '15 minutes' ELSE interval '1 hour' END,
 commercial_hold=commercial_hold OR $3 WHERE scope=$1 AND report->>'claimId'=$4 RETURNING scope) SELECT scope FROM saved`,
		[scope, JSON.stringify(persisted), materialCommercial(report), id]
	);
	// Force bound route monitoring to reconsider asynchronously updated evidence.
	if (background && rows.length)
		await db.query(
			"UPDATE route_monitor_state SET next_check=now() WHERE route_id IN (SELECT route_id FROM route_incident_bindings WHERE scope=$1)",
			[scope]
		);
	return rows.length > 0;
}

/** Persist a bounded continuation, claim atomically across processes, and recover abandoned leases. */
export async function investigateScope(db: DataSource, scope: string) {
	const claimId = randomUUID();
	const [claim] = await db.query(
		`WITH claimed AS (
 UPDATE route_incident_scopes SET next_check=now()+interval '2 minutes',
 report=jsonb_set(jsonb_set(jsonb_set(report,'{claimId}',to_jsonb($2::text)),'{investigation,status}','"RUNNING"'::jsonb),'{job,attempts}',to_jsonb(COALESCE((report->'job'->>'attempts')::int,0)+1))
 WHERE scope=$1 AND next_check<=now() AND report ? 'continuationToken'
 AND report->'investigation'->>'status' IN ('QUEUED','RUNNING') RETURNING report)
 SELECT report FROM claimed`,
		[scope, claimId]
	);
	if (!claim) return;
	const old = claim.report as StoredReport;
	const job = old.job;
	if (!job || !old.continuationToken) return;
	const result =
		job.attempts > 2
			? unavailableIncident()
			: await fetchIncidentReport(scope, old.confirmedAliases, job.budget, {
					continuationToken: old.continuationToken,
				});
	const failed = result.status === "UNAVAILABLE" || result.discoveryVersion !== 3;
	const report = mergeRefresh(scope, old, result, old.confirmedAliases ?? []);
	if (failed && job.attempts < 2) {
		report.job = job;
		report.continuationToken = old.continuationToken;
		report.investigation = { status: "QUEUED" };
	} else {
		report.continuationToken = undefined;
		report.job = undefined;
		report.investigation = { status: failed ? "FAILED" : "COMPLETE" };
	}
	await saveReport(db, scope, claimId, report, true);
}

/** Existing RouteMonitor resumes due jobs after process restarts; never scans unrequested areas. */
export async function resumeIncidentInvestigations(db: DataSource) {
	const rows: { scope: string }[] = await db.query(
		`SELECT scope FROM route_incident_scopes
 WHERE next_check<=now() AND report ? 'continuationToken' AND report->'investigation'->>'status' IN ('QUEUED','RUNNING')
 ORDER BY EXISTS(SELECT 1 FROM route_incident_bindings b JOIN trips t ON t.route_id=b.route_id WHERE b.scope=route_incident_scopes.scope AND t.status='ongoing') DESC,
 EXISTS(SELECT 1 FROM route_incident_bindings b JOIN trips t ON t.route_id=b.route_id WHERE b.scope=route_incident_scopes.scope AND t.status='published' AND t.starts_at BETWEEN now() AND now()+interval '7 days') DESC,
 EXISTS(SELECT 1 FROM route_incident_bindings b JOIN trekking_routes r ON r.id=b.route_id WHERE b.scope=route_incident_scopes.scope AND r.status='active') DESC,next_check LIMIT 2`
	);
	await Promise.all(rows.map(({ scope }) => investigateScope(db, scope)));
}
export async function routeIncidentReport(
	db: DataSource,
	route: string
): Promise<IncidentReport | undefined> {
	const [row] = await db.query(
		"SELECT s.report FROM route_incident_bindings b JOIN route_incident_scopes s ON s.scope=b.scope WHERE route_id=$1",
		[route]
	);
	if (!row?.report) return undefined;
	const report = publicReport(row.report);
	if (report.validatedExtractions.length)
		report.fieldReconciliations = await readRouteFieldReconciliation(
			db,
			route,
			report.validatedExtractions
		).catch(() => []);
	return report;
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
	const calibration = [
		...new Map(
			[...(area.searchCalibrationTokens ?? []), ...(corridor.searchCalibrationTokens ?? [])].map(
				(token) => [JSON.stringify(token), token]
			)
		).values(),
	];
	const calibrationOverflow =
		area.searchCalibrationOverflow || corridor.searchCalibrationOverflow || calibration.length > 60;
	const leads = new Map(area.candidates.map((c) => [c.sourceUrl, c]));
	for (const c of corridor.candidates) {
		const old = leads.get(c.sourceUrl);
		leads.set(c.sourceUrl, old ? mergeCandidate(old, c) : c);
	}
	const candidates = [...leads.values()];
	const followups = [area.spatialFollowup, corridor.spatialFollowup].filter((r) => r !== undefined);
	const spatialFollowup = followups.length
		? {
				status: followups.some((r) => ["QUEUED", "RUNNING"].includes(r.status))
					? "QUEUED"
					: followups.some((r) => r.status === "INCOMPLETE")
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
		investigation: [area, corridor].some((r) => r.investigation?.status === "RUNNING")
			? { status: "RUNNING" }
			: [area, corridor].some((r) => r.investigation?.status === "QUEUED")
				? { status: "QUEUED" }
				: [area, corridor].some((r) => r.investigation?.status === "FAILED")
					? { status: "FAILED" }
					: { status: "COMPLETE" },
		fieldReconciliations: [
			...(area.fieldReconciliations ?? []),
			...(corridor.fieldReconciliations ?? []),
		],
		spatialFollowup,
		searchRoadLookups: [
			...new Map(
				[...(area.searchRoadLookups ?? []), ...(corridor.searchRoadLookups ?? [])].map((row) => [
					JSON.stringify(row),
					row,
				])
			).values(),
		].slice(0, 60),
		...(calibrationOverflow
			? { searchCalibrationOverflow: true, searchCalibrationTokens: [] }
			: calibration.length
				? { searchCalibrationTokens: calibration }
				: {}),
		candidates,
		validatedExtractions: mergeFacts(area.validatedExtractions, corridor.validatedExtractions),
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
				return fallbackIncidentReport(scope);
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
		investigation: combined?.investigation,
		searchCalibrationTokens: combined?.searchCalibrationTokens,
		searchRoadLookups: combined?.searchRoadLookups,
		searchCalibrationOverflow: combined?.searchCalibrationOverflow,
		candidates: combined?.candidates ?? [],
		validatedExtractions: combined?.validatedExtractions ?? [],
	};
}
