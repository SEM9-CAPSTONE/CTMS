import { useCallback, useEffect, useRef, useState } from "react";
import { httpClient } from "../../../core/api";
import type { RouteSafetyResult, SpatialIncident } from "../../route-safety/types";
import type { CreatedTrekkingRoute } from "../types";
import { AccessDiscoveryNotice, type AccessDiscoveryReport } from "./AccessDiscoveryNotice";
import { type IncidentReference, IncidentReferencePanel } from "./IncidentReferencePanel";

type XY = [number, number];
type NamedPoint = {
	name: string;
	position: XY;
	rawName?: string;
	provider?: "MAPTILER" | "NOMINATIM" | "OSM";
	ref?: string;
	sourceUrl?: string;
};
const pointProvenance = (point?: NamedPoint) =>
	point?.provider
		? [point.provider, point.rawName ?? point.name, point.ref].filter(Boolean).join(" · ")
		: undefined;
const namedEndpoint = (name?: string) => name?.trim().replace(/^[-–—]+$/, "") || undefined;
const genericLocationInput =
	/^(?:vuon(?: quoc(?: gia)?)?|khu(?: bao(?: ton(?: thien(?: nhien)?)?)?)?|ban dao|bai bien|rung(?: dac dung)?|nui|dinh|thac|suoi|mui|deo|hang dong|duong mon|cung trekking)$/;
const suggestionName = (name: string) =>
	name
		.replace(/^[-–—]\s+[–—-]\s+/, "Điểm xuất phát chưa có tên – ")
		.replace(/\s+[–—-]\s+[-–—]$/, " – Điểm đến chưa có tên");
export type DestinationView = {
	bbox?: [number, number, number, number];
	center: XY;
	locationPin?: XY;
	edges?: XY[][];
	points?: (NamedPoint & { start: boolean; approach?: boolean })[];
	line?: XY[];
	referencesSelected?: boolean;
	spatialIncidents?: SpatialIncident[];
	alternativeLine?: XY[];
	routeId?: string;
	origin?: { name?: string; position: XY };
	destination?: { name?: string; position: XY };
};
type Choice = {
	bbox?: DestinationView["bbox"];
	center?: XY;
	label: string;
	locationId?: string;
	canonicalName?: string;
	aliases?: string[];
	administrativeContext?: { id?: string; text?: string }[];
	token: string;
	source: "MAP" | "CTMS";
	regionalMatch?: boolean;
	referenceOnly?: boolean;
	mapOnly?: boolean;
	incidentDiscoveryAvailable?: boolean;
};
function locationView({ center, bbox }: Choice): DestinationView | undefined {
	if (!center || !center.every(Number.isFinite)) return undefined;
	return { center, bbox, locationPin: bbox ? undefined : center };
}
type Option = Omit<CreatedTrekkingRoute, "status"> & {
	estimatedDurationMinutes?: number;
	minimumDurationMinutes?: number;
	durationEstimateBasis?: string;
	from?: NamedPoint;
	to?: NamedPoint;
	source?: "MAPTILER" | "OSM" | "CTMS" | "SURVEY";
	attribution?: string;
	assessment?: string;
	assessmentAvailable?: boolean;
	coverage?: RouteSafetyResult["coverage"] | "UNAVAILABLE";
	findings?: NonNullable<RouteSafetyResult["eligibility"]>["findings"];
	warnings?: NonNullable<RouteSafetyResult["eligibility"]>["findings"];
	accessDecisions?: Array<{ effect: string; reason: string; revision?: string }>;
	designStatus?: string;
	operationStatus?: string;
	terrainStatus?: string;
	ascent?: number;
	descent?: number;
	grade?: string;
	alternative?: boolean;
	rerouteMode?: "LOCAL" | "FULL";
	replacement?: { type: "LineString"; coordinates: XY[] };
	spatialIncidents?: SpatialIncident[];
	structure?: boolean;
	ways?: number[];
	eligible: boolean;
	access: string;
	reason?: string;
};
function suggestionPoints(routes: Option[]): NonNullable<DestinationView["points"]> {
	const points = new Map<string, NonNullable<DestinationView["points"]>[number]>();
	for (const { from, to } of routes) {
		for (const { point, start } of [
			{ point: from, start: true },
			{ point: to, start: false },
		]) {
			const name = namedEndpoint(point?.name);
			if (!point?.position || !name) continue;
			const key = JSON.stringify([start, point.position]);
			if (!points.has(key)) points.set(key, { ...point, name, start });
		}
	}
	return [...points.values()];
}
function routeAlerts(route: Option) {
	const mapped = new Set(
		route.spatialIncidents
			?.filter((i) => i.geometry && i.applicability !== "NO_INTERSECTION")
			.map((i) => i.reason)
	);
	return [
		...new Set(
			[
				...(route.warnings ?? []).map((f) => f.message),
				...(route.findings ?? [])
					.filter((f) => f.status === "WARNING" || f.status === "BLOCKED")
					.map((f) => f.message),
				...(route.accessDecisions ?? []).map((d) => d.reason),
			].filter((message) => !!message && !mapped.has(message))
		),
	];
}
function routeRestriction(route: Option) {
	return route.access === "BLOCKED"
		? "Tuyến đang bị cấm"
		: route.assessment === "BLOCKED"
			? "Tuyến không thể sử dụng"
			: route.access === "RESTRICTED"
				? "Cần đáp ứng điều kiện tiếp cận"
				: "Chưa xác minh quyền tiếp cận";
}
export type IncidentDiscovery = {
	status: string;
	investigation?: { status: "QUEUED" | "RUNNING" | "COMPLETE" | "FAILED" };
	spatialFollowup?: { status: string; planned: number; completed: number };
	searchCoverage?: "COMPLETE" | "INCOMPLETE";
	parentAreaStatus?: "RESOLVED" | "UNRESOLVED";
	fieldReconciliations?: {
		incidentId?: string;
		sourceUrl: string;
		matchedCount: number;
		lifecycle: "REPORTED" | "CONFLICTING" | "UNKNOWN";
	}[];
	fieldIncidents?: {
		id: string;
		category: string;
		verificationStatus: "FIELD_OBSERVATION" | "ADMIN_VERIFIED";
		lifecycleStatus: "ACTIVE" | "STALE" | "UNKNOWN" | "RESOLVED";
		applicability: string;
	}[];
	spatialIncidents?: SpatialIncident[];
	alternative?: Option;
	spatialReferenceDiagnostics?: { status: string; providerFailure?: string }[];
	rerouteStatus?: string;
	routeAssessment?: {
		blocked: boolean;
		coverage?: RouteSafetyResult["coverage"];
		findings?: Option["findings"];
		accessDecisions?: Option["accessDecisions"];
	};
	candidates: (IncidentReference & {
		incidentId?: string;
		evidenceId?: string;
		extractionStatus: string;
		geographicStatus?: string;
		spatialApplicability?: string;
		sourcePublishedDate?: string | null;
		physicalSearchSignal?: boolean;
		accessSearchSignal?: boolean;
		reopeningSearchSignal?: boolean;
		commercialCandidate?: boolean;
		mentionedChainageMeters?: number[];
	})[];
	validatedExtractions: {
		sourceUrl: string;
		incidentId?: string;
		evidenceId?: string;
		temporalStatus: string;
		incidentType?: string | null;
		location?: string | null;
		affectedRoadOrTrail?: string | null;
		physicalCondition?: string | null;
		accessRestriction?: string | null;
		commercialRestriction?: string | null;
		restrictionScope?: string | null;
		statusObservedDate?: string | null;
		eventDate?: string | null;
	}[];
};
const reportedAccess: Record<string, string> = {
	CLOSED: "Nguồn báo đóng đường",
	RESTRICTED: "Nguồn báo hạn chế tiếp cận",
	OPEN: "Nguồn báo mở cửa",
};
const reportedCommercial: Record<string, string> = {
	CONDITIONAL: "Nguồn báo hoạt động thương mại có điều kiện",
	PROHIBITED: "Nguồn báo cấm hoạt động thương mại",
};
type Source = IncidentDiscovery["candidates"][number];
type Fact = IncidentDiscovery["validatedExtractions"][number];
function sourceKey(source: Source) {
	return source.evidenceId ?? JSON.stringify([source.incidentId, source.sourceUrl]);
}
function factKey(fact: Fact) {
	return fact.evidenceId ?? JSON.stringify(fact);
}
const investigating = (report?: IncidentDiscovery) =>
	report?.investigation?.status === "QUEUED" ||
	report?.investigation?.status === "RUNNING" ||
	(!report?.investigation && report?.spatialFollowup?.status === "PENDING");
const POLL_DELAY_MS = 4000;
const MAX_DISCOVERY_POLLS = 30;

function pollDiscovery(
	endpoint: string,
	body: { token: string; routeId?: string },
	signal: AbortSignal,
	isCurrent: () => boolean,
	onResult: (report: IncidentDiscovery) => void,
	onFailure: () => void
) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let attempts = 0;
	let retriedSpatialRateLimit = false;
	const active = () => !signal.aborted && isCurrent();
	const run = async () => {
		if (!active()) return;
		try {
			const report = await httpClient.post<IncidentDiscovery>(endpoint, body, { signal });
			if (!active()) return;
			onResult(report);
			if (!investigating(report)) {
				// One bounded follow-up for the selected route only. The server
				// independently enforces each provider's Retry-After deadline.
				if (
					body.routeId &&
					!retriedSpatialRateLimit &&
					report.spatialReferenceDiagnostics?.some((d) => d.providerFailure === "RATE_LIMITED")
				) {
					retriedSpatialRateLimit = true;
					timer = setTimeout(() => void run(), 65000);
				}
				return;
			}
			if (attempts++ >= MAX_DISCOVERY_POLLS) onFailure();
			else timer = setTimeout(() => void run(), POLL_DELAY_MS);
		} catch {
			if (active()) onFailure();
		}
	};
	signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
	void run();
}

function unavailableReport(previous?: IncidentDiscovery): IncidentDiscovery {
	return {
		...(previous ?? { candidates: [], validatedExtractions: [] }),
		status: previous?.candidates.length ? "PARTIAL" : "UNAVAILABLE",
		investigation: { status: "FAILED" },
	};
}
function retainPartialResult(
	previous: IncidentDiscovery | undefined,
	next: IncidentDiscovery
): IncidentDiscovery {
	if (
		!previous ||
		!(
			investigating(next) ||
			["UNAVAILABLE", "PARTIAL"].includes(next.status) ||
			next.investigation?.status === "FAILED"
		)
	)
		return next;
	return {
		...previous,
		...next,
		candidates: [
			...new Map(
				[
					...previous.candidates,
					...next.candidates.map((c) => ({
						...c,
						sourcePublishedDate:
							c.sourcePublishedDate ??
							previous.candidates.find((prior) => sourceKey(prior) === sourceKey(c))
								?.sourcePublishedDate,
					})),
				].map((c) => [sourceKey(c), c])
			).values(),
		],
		validatedExtractions: [
			...new Map(
				[...previous.validatedExtractions, ...next.validatedExtractions].map((f) => [factKey(f), f])
			).values(),
		],
		routeAssessment: previous.routeAssessment?.blocked
			? previous.routeAssessment
			: (next.routeAssessment ?? previous.routeAssessment),
		spatialIncidents: next.spatialIncidents ?? previous.spatialIncidents,
		status: next.status === "UNAVAILABLE" && previous.candidates.length ? "PARTIAL" : next.status,
	};
}
// Area, corridor and location follow-up can describe the same incomplete search.
// Display one status; retain the underlying evidence and independent safety notices.
function incidentSearchNotice(result: IncidentDiscovery, hasUnplottedPhysical: boolean) {
	if (investigating(result)) return "Đang tra cứu vị trí sự cố…";
	if (result.status === "UNAVAILABLE")
		return "Không kết nối được nguồn sự cố. Thử chọn lại địa điểm sau.";
	if (result.status === "LOCATION_UNCONFIRMED")
		return "Chưa xác định được địa bàn dọc tuyến để tra cứu sự cố.";
	if (
		result.status === "PARTIAL" ||
		result.searchCoverage === "INCOMPLETE" ||
		result.investigation?.status === "FAILED" ||
		(hasUnplottedPhysical && result.spatialFollowup?.status === "INCOMPLETE")
	)
		return result.candidates.length || result.validatedExtractions.length
			? "Tra cứu sự cố dọc tuyến chưa đầy đủ."
			: "Chưa tìm được nguồn phù hợp; tra cứu sự cố dọc tuyến chưa đầy đủ.";
	if (result.status === "NO_RELEVANT_DATA")
		return "Chưa tìm được nguồn phù hợp; không có nghĩa là tuyến an toàn.";
	if (result.status === "NO_RAW_RESULTS")
		return "Tra cứu hoàn tất nhưng nguồn tìm kiếm không trả kết quả; chưa kết luận an toàn.";
	if (result.status === "FILTERED_RESULTS")
		return "Có kết quả tìm kiếm nhưng chưa đạt điều kiện liên quan hoặc liên kết hợp lệ.";
	if (result.parentAreaStatus === "UNRESOLVED")
		return "Chưa xác định thêm khu vực quản lý cấp trên.";
}

export function IncidentNotices({
	result,
	compact = false,
}: { result: IncidentDiscovery; compact?: boolean }) {
	const plotted =
		result.spatialIncidents?.filter(
			(i) => i.geometry && i.category !== "INFORMATION" && i.applicability !== "NO_INTERSECTION"
		) ?? [];
	const entries = result.candidates.flatMap<{ source: Source; fact?: Fact }>((source) => {
		const matches = result.validatedExtractions.filter(
			(f) =>
				f.sourceUrl === source.sourceUrl &&
				(!source.evidenceId || source.evidenceId === f.evidenceId) &&
				(!source.incidentId || source.incidentId === f.incidentId)
		);
		return matches.length
			? matches.map((fact) => ({ source, fact }))
			: [{ source, fact: undefined }];
	});
	const factSources = new Set(entries.flatMap(({ fact }) => (fact ? [factKey(fact)] : [])));
	for (const fact of result.validatedExtractions) {
		if (factSources.has(factKey(fact))) continue;
		try {
			const url = new URL(fact.sourceUrl);
			if (url.protocol !== "https:") continue;
			entries.push({
				fact,
				source: {
					sourceUrl: fact.sourceUrl,
					sourceDomain: url.hostname,
					extractionStatus: "EVIDENCE_VALIDATED",
					incidentId: fact.incidentId,
					evidenceId: fact.evidenceId,
					physicalSearchSignal: Boolean(fact.physicalCondition || fact.incidentType),
					accessSearchSignal: Boolean(fact.accessRestriction),
					commercialCandidate: Boolean(fact.commercialRestriction),
				},
			});
		} catch {
			// Invalid URLs are never displayed.
		}
	}
	const distinct = [
		...new Map(entries.map((e) => [e.fact ? factKey(e.fact) : sourceKey(e.source), e])).values(),
	];
	const unplotted = [...new Set(distinct.map(({ source }) => source))]
		.filter((c) =>
			distinct.some(
				({ source, fact }) =>
					source === c &&
					!plotted.some((i) =>
						i.evidenceId
							? i.evidenceId === (fact?.evidenceId ?? c.evidenceId)
							: i.incidentId
								? i.incidentId === (fact?.incidentId ?? c.incidentId) && i.sourceUrl === c.sourceUrl
								: i.sourceUrl === c.sourceUrl &&
									distinct.filter((entry) => entry.source.sourceUrl === c.sourceUrl).length === 1
					)
			)
		)
		.sort(
			(a, b) =>
				Number(!!b.mentionedChainageMeters?.length) - Number(!!a.mentionedChainageMeters?.length)
		);
	const physical = unplotted.filter((c) => c.physicalSearchSignal || c.accessSearchSignal);
	const commercial = unplotted.filter((c) => c.commercialCandidate);
	const searchNotice = incidentSearchNotice(result, physical.length > 0);
	const showSearchNotice =
		!compact ||
		(searchNotice !== "Tra cứu sự cố dọc tuyến chưa đầy đủ." &&
			(!investigating(result) || distinct.length === 0));
	const visibleEntries = distinct.filter(
		({ source, fact }) =>
			unplotted.includes(source) &&
			!plotted.some((i) =>
				i.evidenceId
					? i.evidenceId === (fact?.evidenceId ?? source.evidenceId)
					: i.incidentId
						? i.incidentId === (fact?.incidentId ?? source.incidentId) &&
							i.sourceUrl === source.sourceUrl
						: false
			)
	);
	const reportedConditions = [
		...new Set(
			visibleEntries.flatMap(({ fact }) => {
				if (!fact) return [];
				const condition = [
					fact.incidentType,
					fact.physicalCondition,
					reportedAccess[fact.accessRestriction ?? ""],
					reportedCommercial[fact.commercialRestriction ?? ""],
					fact.location,
					fact.affectedRoadOrTrail,
					fact.restrictionScope,
				]
					.filter(Boolean)
					.join(" · ");
				if (!condition) return [];
				const historical =
					fact.temporalStatus === "HISTORICAL_REPORT" ||
					fact.temporalStatus === "EXPIRED_REPORT_REVIEW";
				const date = fact.statusObservedDate ?? fact.eventDate;
				return [
					condition +
						(date ? ` (${date})` : "") +
						(historical ? " — thông tin cũ hoặc hết hiệu lực." : " — chưa xác minh hiện trạng."),
				];
			})
		),
	];
	return (
		<div className="flex min-w-0 flex-col gap-2 text-sm">
			<aside
				className="order-2 px-1 text-xs text-amber-900"
				aria-label="Thông tin từ nguồn bên ngoài"
			>
				{searchNotice &&
					showSearchNotice &&
					(investigating(result) ? (
						<output className="block">{searchNotice}</output>
					) : (
						<p>{searchNotice}</p>
					))}
				{result.fieldReconciliations?.some((r) => r.matchedCount > 0) && (
					<p>
						Có ghi nhận thực địa có thể liên quan; chưa xác nhận cùng sự cố.
						{result.fieldReconciliations.some((r) => r.lifecycle === "CONFLICTING") &&
							" Các ghi nhận đang mâu thuẫn."}
					</p>
				)}
				{result.fieldIncidents?.some(
					(incident) =>
						incident.lifecycleStatus !== "RESOLVED" &&
						incident.verificationStatus === "FIELD_OBSERVATION"
				) && <p>Có ghi nhận thực địa có thể liên quan; chưa xác minh vị trí sự cố.</p>}
				{!compact && commercial.length > 0 && (
					<p>Có thông tin về hạn chế tổ chức tour; chưa xác minh áp dụng cho chuyến đi.</p>
				)}
				{reportedConditions.length > 0 && <p>{reportedConditions.join(" ")}</p>}
			</aside>
			<IncidentReferencePanel
				sources={[
					...result.candidates,
					...distinct.map(({ source }) => source),
					...plotted.map((incident) => ({
						sourceUrl: incident.sourceUrl,
						sourceDomain: "",
					})),
				]}
			/>
		</div>
	);
}
type Search = { items: Choice[]; provider?: string; state: string };
type Suggestions = {
	context?: DestinationView;
	items: Option[];
	discovery?: string;
	analysisStatus?: "PENDING" | "COMPLETE";
	incidentRouteContextAvailable?: boolean;
};
const MAX_SUGGESTION_POLLS = 40;
const SUGGESTION_POLL_MS = 1500;
const missing = "Chưa có tuyến đi bộ gợi ý. Bạn có thể tự vẽ tuyến trên bản đồ.";
export function RoutePlanner({
	onUse,
	onView,
	onIncidentContext,
	onAccessContext,
	accessReport,
	isIncidentContextCurrent,
}: {
	onView?: (v?: DestinationView) => void;
	onUse: (item: Option) => void;
	onIncidentContext?: (token?: string, report?: IncidentDiscovery) => void;
	onAccessContext?: (report?: AccessDiscoveryReport) => void;
	accessReport?: AccessDiscoveryReport;
	isIncidentContextCurrent?: (corridor: boolean) => boolean;
}) {
	const [text, setText] = useState("");
	const [composing, setComposing] = useState(false);
	const [confirmed, setConfirmed] = useState<Choice>();
	const [corridorAvailable, setCorridorAvailable] = useState(false);
	const [locations, setLocations] = useState<Choice[]>([]);
	const [routes, setRoutes] = useState<Option[]>([]);
	const [selected, select] = useState<Option>();
	const selectedRef = useRef<Option>();
	const [message, notify] = useState("");
	const [locationNotFound, setLocationNotFound] = useState(false);
	const [incidents, setIncidents] = useState<IncidentDiscovery>();
	const view = useRef<DestinationView>();
	const current = useRef<AbortController>();
	const incidentRequest = useRef<AbortController>();
	const corridorRequest = useRef<AbortController>();
	const areaReport = useRef<IncidentDiscovery>();
	const corridorReport = useRef<IncidentDiscovery>();
	const areaToken = useRef<string>();
	const suggestionTimer = useRef<ReturnType<typeof setTimeout>>();
	const routeContextAvailable = useRef(false);
	function publishIncidents() {
		const area = areaReport.current;
		const corridor = corridorReport.current;
		const result: IncidentDiscovery | undefined =
			area && corridor
				? {
						status: ["AREA_REUSED", "NO_RELEVANT_DATA", "NO_RAW_RESULTS"].includes(corridor.status)
							? area.status
							: ["UNAVAILABLE", "PARTIAL", "LOCATION_UNCONFIRMED"].includes(area.status) ||
									["UNAVAILABLE", "PARTIAL", "LOCATION_UNCONFIRMED"].includes(corridor.status)
								? "PARTIAL"
								: area.candidates.length || corridor.candidates.length
									? "AVAILABLE"
									: corridor.status,
						searchCoverage:
							area.searchCoverage === "INCOMPLETE" ||
							corridor.searchCoverage === "INCOMPLETE" ||
							["UNAVAILABLE", "PARTIAL", "LOCATION_UNCONFIRMED"].includes(corridor.status)
								? "INCOMPLETE"
								: (area.searchCoverage ?? corridor.searchCoverage),
						parentAreaStatus: area.parentAreaStatus,
						fieldReconciliations: [
							...(area.fieldReconciliations ?? []),
							...(corridor.fieldReconciliations ?? []),
						],
						fieldIncidents: [
							...new Map(
								[...(area.fieldIncidents ?? []), ...(corridor.fieldIncidents ?? [])].map(
									(incident) => [incident.id, incident]
								)
							).values(),
						],
						investigation: investigating(area)
							? (area.investigation ?? { status: "RUNNING" })
							: investigating(corridor)
								? (corridor.investigation ?? { status: "RUNNING" })
								: area.investigation?.status === "FAILED" ||
										corridor.investigation?.status === "FAILED"
									? { status: "FAILED" }
									: (corridor.investigation ?? area.investigation),
						spatialFollowup:
							corridor.spatialFollowup?.status === "INCOMPLETE" ||
							area.spatialFollowup?.status !== "INCOMPLETE"
								? (corridor.spatialFollowup ?? area.spatialFollowup)
								: area.spatialFollowup,
						candidates: [
							...new Map(
								[
									...area.candidates,
									...corridor.candidates.map((c) => {
										const prior = area.candidates.find((a) => sourceKey(a) === sourceKey(c));
										return prior
											? {
													...prior,
													...c,
													sourcePublishedDate: c.sourcePublishedDate ?? prior.sourcePublishedDate,
													physicalSearchSignal:
														prior.physicalSearchSignal || c.physicalSearchSignal,
													commercialCandidate: prior.commercialCandidate || c.commercialCandidate,
													accessSearchSignal: prior.accessSearchSignal || c.accessSearchSignal,
													reopeningSearchSignal:
														prior.reopeningSearchSignal || c.reopeningSearchSignal,
													mentionedChainageMeters: [
														...new Set([
															...(prior.mentionedChainageMeters ?? []),
															...(c.mentionedChainageMeters ?? []),
														]),
													].slice(0, 3),
												}
											: c;
									}),
								].map((c) => [sourceKey(c), c])
							).values(),
						],
						spatialIncidents: corridor.spatialIncidents,
						rerouteStatus: corridor.rerouteStatus,
						alternative: corridor.alternative,
						routeAssessment: corridor.routeAssessment,
						validatedExtractions: [
							...new Map(
								[...area.validatedExtractions, ...corridor.validatedExtractions].map((f) => [
									factKey(f),
									f,
								])
							).values(),
						],
					}
				: (area ?? corridor);
		if (!keepIncident.current) setIncidents(result);
		onIncidentContext?.(areaToken.current, result);
	}
	const keepIncident = useRef(false);
	function contextCurrent(corridor: boolean) {
		return !keepIncident.current || (isIncidentContextCurrent?.(corridor) ?? true);
	}
	const input = text.trim().normalize("NFC").replace(/\s+/g, " ");
	const foldedInput = input
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/đ/g, "d")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
	const listingNationalParks = foldedInput === "vuon quoc gia";
	const needsPlaceName = !listingNationalParks && genericLocationInput.test(foldedInput);
	const canSearchAccess = !listingNationalParks && !needsPlaceName;
	const locationStatus = needsPlaceName
		? "Nhập thêm tên địa điểm để tìm kiếm."
		: locationNotFound
			? "Chưa xác định được vị trí chính xác trên bản đồ. Thử tìm tên xã hoặc tỉnh để xem khu vực."
			: message;
	const accessRequest = useRef<AbortController>();
	const accessKey = useRef<string>();
	const lookupAccess = useCallback(
		(query: string, token?: string, routeId?: string) => {
			if (!onAccessContext || query.length < 3) return;
			const key = JSON.stringify([query, token, routeId]);
			if (accessKey.current === key) return;
			accessKey.current = key;
			accessRequest.current?.abort();
			const controller = new AbortController();
			accessRequest.current = controller;
			void httpClient
				.post<AccessDiscoveryReport>(
					"/trekking-routes/access-discovery",
					{
						query,
						...(token ? { token } : {}),
						...(routeId ? { routeId } : {}),
					},
					{ signal: controller.signal }
				)
				.then((report) => {
					if (!Array.isArray(report?.findings) || !Array.isArray(report?.mappedRestrictions))
						throw new Error("Invalid access discovery response");
					if (
						!controller.signal.aborted &&
						(!keepIncident.current || (isIncidentContextCurrent?.(true) ?? true))
					) {
						if (report.status === "UNAVAILABLE") accessKey.current = undefined;
						onAccessContext(report);
					}
				})
				.catch(() => {
					if (
						controller.signal.aborted ||
						(keepIncident.current && !(isIncidentContextCurrent?.(true) ?? true))
					)
						return;
					accessKey.current = undefined;
					onAccessContext({ status: "UNAVAILABLE", findings: [], mappedRestrictions: [] });
				});
		},
		[isIncidentContextCurrent, onAccessContext]
	);
	useEffect(() => {
		if (!onAccessContext || confirmed || input.length < 3 || !canSearchAccess) return;
		// Like geocoding, use stable visible text even if the input method has not committed it.
		const timer = setTimeout(() => lookupAccess(input), 1200);
		return () => clearTimeout(timer);
	}, [confirmed, input, lookupAccess, canSearchAccess, onAccessContext]);
	useEffect(
		() => () => {
			if (!keepIncident.current) accessRequest.current?.abort();
		},
		[]
	);
	const resolveLocations = useCallback(
		async (query: string, signal: AbortSignal, explicit = false) => {
			if (signal.aborted) return;
			setLocationNotFound(false);
			notify("Đang tìm địa điểm…");
			try {
				let result = await httpClient.post<Search>(
					"/trekking-routes/locations/resolve",
					{ query, ...(explicit ? { explicit: true } : {}) },
					{ signal }
				);
				if (signal.aborted) return;
				if (
					!explicit &&
					!listingNationalParks &&
					!result.items.some((item) => item.source === "MAP") &&
					result.provider !== "RATE_LIMITED"
				) {
					setLocations(result.items);
					if (result.items.length) notify("");
					// Deepen the automatic search only after a second quiet period.
					// Public Nominatim remains reserved for explicit requests.
					await new Promise<void>((resolve) => {
						const timer = setTimeout(() => {
							signal.removeEventListener("abort", cancel);
							resolve();
						}, 700);
						function cancel() {
							clearTimeout(timer);
							resolve();
						}
						signal.addEventListener("abort", cancel, { once: true });
					});
					if (signal.aborted) return;
					result = await httpClient.post<Search>(
						"/trekking-routes/locations/resolve",
						{ query, automaticFallback: true },
						{ signal }
					);
					if (signal.aborted) return;
				}
				setLocations(result.items);
				const mapResults = result.items.filter((item) => item.source === "MAP");
				const location =
					!listingNationalParks && mapResults.length === 1 && !mapResults[0].regionalMatch
						? locationView(mapResults[0])
						: undefined;
				if (location || view.current) {
					view.current = location;
					onView?.(location);
				}
				setLocationNotFound(
					!listingNationalParks && result.state === "LOCATION_NOT_FOUND" && !result.items.length
				);
				const referenceOnly = mapResults.length === 1 && mapResults[0].referenceOnly;
				notify(
					referenceOnly
						? ""
						: result.provider === "RATE_LIMITED"
							? "Dịch vụ bản đồ đang bận."
							: result.state === "PROVIDER_UNAVAILABLE"
								? "Không kết nối được dịch vụ bản đồ. Bạn vẫn có thể tự vẽ tuyến."
								: result.items.length
									? ""
									: listingNationalParks
										? "Chưa tìm thấy vườn quốc gia. Thử nhập tên vườn."
										: "Không tìm thấy địa điểm phù hợp. Thử thêm tên xã hoặc tỉnh."
				);
			} catch {
				if (!signal.aborted) notify("Không thể tra cứu địa điểm lúc này.");
			}
		},
		[listingNationalParks, onView]
	);
	function submitLocationSearch() {
		if (confirmed || composing || input.length < 3 || needsPlaceName) return;
		current.current?.abort();
		const controller = new AbortController();
		current.current = controller;
		void resolveLocations(input, controller.signal, true);
		if (canSearchAccess) {
			if (accessReport?.status === "UNAVAILABLE") onAccessContext?.();
			lookupAccess(input);
		}
	}
	useEffect(() => {
		if (confirmed || input.length < 3 || needsPlaceName) return;
		const controller = new AbortController();
		current.current = controller;
		const { signal } = controller;
		// Vietnamese IMEs can leave composition active until the next key or blur.
		// Search the stable visible text without requiring Enter to commit it.
		const timeout = setTimeout(() => void resolveLocations(input, signal), composing ? 850 : 350);
		return () => {
			clearTimeout(timeout);
			controller.abort();
		};
	}, [input, confirmed, composing, needsPlaceName, resolveLocations]);
	useEffect(
		() => () => {
			current.current?.abort();
			clearTimeout(suggestionTimer.current);
			if (!keepIncident.current) {
				incidentRequest.current?.abort();
				corridorRequest.current?.abort();
			}
		},
		[]
	);
	function clear(keepAccess = false) {
		if (!keepAccess) {
			accessRequest.current?.abort();
			accessKey.current = undefined;
			onAccessContext?.();
		}
		current.current?.abort();
		clearTimeout(suggestionTimer.current);
		incidentRequest.current?.abort();
		corridorRequest.current?.abort();
		areaReport.current = undefined;
		corridorReport.current = undefined;
		areaToken.current = undefined;
		setConfirmed(undefined);
		setCorridorAvailable(false);
		routeContextAvailable.current = false;
		keepIncident.current = false;
		view.current = undefined;
		onView?.();
		setRoutes([]);
		setIncidents(undefined);
		onIncidentContext?.();
		select(undefined);
		selectedRef.current = undefined;
		setLocations([]);
		setLocationNotFound(false);
		notify("");
	}
	function preview(
		item: Option,
		choice = confirmed,
		canDiscover = corridorAvailable,
		referencesSelected = true
	) {
		if (selectedRef.current?.id !== item.id)
			setRoutes((previous) =>
				previous.filter((candidate) => !candidate.alternative || candidate.id === item.id)
			);
		select(item);
		selectedRef.current = item;
		if (choice && canDiscover)
			lookupAccess(canSearchAccess && input ? input : choice.label, choice.token, item.id);
		const coordinates = item.geometry.coordinates;
		if (coordinates.length < 2) return;
		const origin = { name: item.from?.name, position: coordinates[0] };
		const destination = { name: item.to?.name, position: coordinates[coordinates.length - 1] };
		view.current = {
			...view.current,
			center: view.current?.center ?? coordinates[0],
			line: coordinates,
			referencesSelected,
			spatialIncidents: item.spatialIncidents,
			alternativeLine: undefined,
			origin,
			destination,
			routeId: item.source === "CTMS" || !item.source ? item.id : undefined,
		};
		onView?.(view.current);
		corridorRequest.current?.abort();
		corridorReport.current = undefined;
		publishIncidents();
		if (!choice || !canDiscover) return;
		const controller = new AbortController();
		corridorRequest.current = controller;
		pollDiscovery(
			"/trekking-routes/incident-route-context",
			{ token: choice.token, routeId: item.id },
			controller.signal,
			() => contextCurrent(true),
			(response) => {
				if (!controller.signal.aborted) {
					const result = retainPartialResult(corridorReport.current, response);
					corridorReport.current = result;
					if (!keepIncident.current && view.current) {
						view.current = {
							...view.current,
							spatialIncidents: result.spatialIncidents,
							alternativeLine: result.alternative?.replacement?.coordinates,
						};
						onView?.(view.current);
						const alternative = result.alternative;
						setRoutes((previous) => [
							...previous.filter((r) => !r.alternative || r.id === item.id),
							...(alternative && alternative.id !== item.id ? [alternative] : []),
						]);
					}
					if (result.routeAssessment && !keepIncident.current) {
						const a = result.routeAssessment;
						const updated = {
							...item,
							eligible: item.eligible && !a.blocked,
							findings: a.findings ?? item.findings,
							accessDecisions: a.accessDecisions ?? item.accessDecisions,
							coverage: a.coverage ?? item.coverage,
							spatialIncidents: result.spatialIncidents,
						};
						select(updated);
						selectedRef.current = updated;
						setRoutes((previous) => previous.map((r) => (r.id === item.id ? updated : r)));
					}
					publishIncidents();
				}
			},
			() => {
				if (!controller.signal.aborted) {
					corridorReport.current = unavailableReport(corridorReport.current);
					publishIncidents();
				}
			}
		);
	}
	async function discover(choice: Choice) {
		clear(true);
		setConfirmed(choice);
		lookupAccess(canSearchAccess && input ? input : choice.label, choice.token);
		const focusedLocation = locationView(choice);
		if (focusedLocation) {
			view.current = focusedLocation;
			onView?.(view.current);
		}
		if (choice.mapOnly || choice.regionalMatch) {
			if (!choice.referenceOnly)
				notify("Chọn một điểm trekking cụ thể để tìm tuyến, hoặc tự vẽ tuyến trên bản đồ.");
			return;
		}
		areaToken.current = choice.incidentDiscoveryAvailable ? choice.token : undefined;
		const controller = new AbortController();
		current.current = controller;
		if (choice.incidentDiscoveryAvailable) {
			onIncidentContext?.(choice.token);
			const incidentController = new AbortController();
			incidentRequest.current = incidentController;
			pollDiscovery(
				"/trekking-routes/incident-discovery",
				{ token: choice.token },
				incidentController.signal,
				() => contextCurrent(false),
				(result) => {
					if (!incidentController.signal.aborted) {
						areaReport.current = retainPartialResult(areaReport.current, result);
						publishIncidents();
					}
				},
				() => {
					if (!incidentController.signal.aborted) {
						areaReport.current = unavailableReport(areaReport.current);
						publishIncidents();
					}
				}
			);
		}
		notify("Đang tìm đường mòn, điểm xuất phát và kiểm tra các tuyến kết nối…");
		let attempts = 0;
		const loadSuggestions = async () => {
			try {
				const result = await httpClient.post<Suggestions>(
					"/trekking-routes/suggestions",
					{ token: choice.token, progressive: true },
					{ signal: controller.signal }
				);
				if (controller.signal.aborted) return;
				const pending = result.analysisStatus === "PENDING";
				const valid = result.items.filter((item) => item.eligible);
				const currentRoute = selectedRef.current;
				const incomingSelected = result.items.find((item) => item.id === currentRoute?.id);
				const geometryChanged =
					currentRoute &&
					incomingSelected &&
					JSON.stringify(currentRoute.geometry.coordinates) !==
						JSON.stringify(incomingSelected.geometry.coordinates);
				// Partial rows are already reviewed by the backend. Keep any more recent
				// corridor restriction and never reset a Host's selected route on a poll.
				setRoutes((previous) => {
					const incoming = result.items.map((item) => {
						const old = previous.find((candidate) => candidate.id === item.id);
						return old &&
							!old.eligible &&
							JSON.stringify(old.geometry.coordinates) === JSON.stringify(item.geometry.coordinates)
							? {
									...item,
									eligible: false,
									findings: old.findings ?? item.findings,
									accessDecisions: old.accessDecisions ?? item.accessDecisions,
									spatialIncidents: old.spatialIncidents ?? item.spatialIncidents,
								}
							: item;
					});
					return pending
						? [...new Map([...previous, ...incoming].map((item) => [item.id, item])).values()]
						: [
								...incoming,
								...previous.filter(
									(item) => item.alternative && !incoming.some((next) => next.id === item.id)
								),
							];
				});
				const becameAvailable =
					!!result.incidentRouteContextAvailable && !routeContextAvailable.current;
				routeContextAvailable.current = !!result.incidentRouteContextAvailable;
				setCorridorAvailable(routeContextAvailable.current);
				if (choice.center) {
					const points = suggestionPoints(result.items);
					view.current = {
						...view.current,
						...result.context,
						points,
						center: view.current?.center ?? choice.center,
						bbox: choice.bbox,
						...(currentRoute
							? {
									line: view.current?.line,
									origin: view.current?.origin,
									destination: view.current?.destination,
									spatialIncidents: view.current?.spatialIncidents,
									alternativeLine: view.current?.alternativeLine,
									routeId: view.current?.routeId,
								}
							: {}),
					};
					onView?.(view.current);
				}
				if (!currentRoute && valid.length === 1)
					preview(valid[0], choice, routeContextAvailable.current, false);
				else if (incomingSelected && currentRoute && (becameAvailable || geometryChanged))
					preview(
						geometryChanged
							? incomingSelected
							: {
									...incomingSelected,
									eligible: incomingSelected.eligible && currentRoute.eligible,
									findings: currentRoute.findings ?? incomingSelected.findings,
									accessDecisions: currentRoute.accessDecisions ?? incomingSelected.accessDecisions,
									spatialIncidents:
										currentRoute.spatialIncidents ?? incomingSelected.spatialIncidents,
								},
						choice,
						routeContextAvailable.current,
						view.current?.referencesSelected ?? false
					);
				else if (
					currentRoute &&
					incomingSelected &&
					!incomingSelected.eligible &&
					currentRoute.eligible
				) {
					const updated = { ...incomingSelected, eligible: false };
					selectedRef.current = updated;
					select(updated);
				} else if (!pending && currentRoute && !incomingSelected && !currentRoute.alternative) {
					corridorRequest.current?.abort();
					corridorReport.current = undefined;
					selectedRef.current = undefined;
					select(undefined);
					if (focusedLocation)
						view.current = {
							...focusedLocation,
							...result.context,
							points: suggestionPoints(result.items),
						};
					else view.current = undefined;
					onView?.(view.current);
					publishIncidents();
				} else if (currentRoute && incomingSelected) {
					const updated = {
						...incomingSelected,
						eligible: incomingSelected.eligible && currentRoute.eligible,
						findings: currentRoute.findings ?? incomingSelected.findings,
						accessDecisions: currentRoute.accessDecisions ?? incomingSelected.accessDecisions,
						spatialIncidents: currentRoute.spatialIncidents ?? incomingSelected.spatialIncidents,
					};
					selectedRef.current = updated;
					select(updated);
				}
				if (pending && attempts++ < MAX_SUGGESTION_POLLS) {
					notify(
						result.items.length
							? "Đang tiếp tục tìm các tuyến phù hợp. Bạn có thể chọn tuyến đã có."
							: "Đang tìm lộ trình đi bộ."
					);
					suggestionTimer.current = setTimeout(() => void loadSuggestions(), SUGGESTION_POLL_MS);
					return;
				}
				if (pending) {
					notify("Tra cứu tuyến chưa hoàn tất; các tuyến đã tìm được vẫn được giữ lại.");
					return;
				}
				if (result.discovery === "SPATIAL_ERROR" || result.discovery === "SPATIAL_TIMEOUT") {
					notify("Chưa kiểm tra được vùng hạn chế của tuyến.");
				} else {
					notify(result.items.length ? "" : missing);
				}
			} catch {
				if (!controller.signal.aborted)
					notify("Không thể tải thêm tuyến. Bản đồ và các tuyến đã tìm được vẫn được giữ lại.");
			}
		};
		await loadSuggestions();
	}
	return (
		<section className="relative z-30 rounded-2xl border border-emerald-200 bg-white p-5 text-sm">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<label htmlFor="trek-location" className="font-bold">
					Tìm cung trekking hoặc địa điểm
				</label>
			</div>
			<div className="relative">
				<input
					id="trek-location"
					className="my-2 w-full rounded-xl border p-3"
					placeholder="Nhập tên cung, địa danh hoặc địa chỉ"
					maxLength={120}
					value={confirmed?.label ?? text}
					onCompositionStart={() => {
						current.current?.abort();
						setComposing(true);
					}}
					onCompositionEnd={(e) => {
						setText(e.currentTarget.value);
						setComposing(false);
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.nativeEvent.isComposing) {
							e.preventDefault();
							submitLocationSearch();
						}
					}}
					onChange={(e) => {
						if (confirmed || input !== e.target.value.trim().normalize("NFC").replace(/\s+/g, " "))
							clear();
						setText(e.target.value);
					}}
				/>
			</div>
			<p aria-live="polite" className={locationNotFound ? "text-sm text-slate-600" : undefined}>
				{locationStatus}
			</p>
			{accessReport && (canSearchAccess || confirmed) && (
				<div className="mt-2 empty:hidden">
					<AccessDiscoveryNotice
						report={accessReport}
						unlocated={!confirmed && locationNotFound}
						showReferences={!confirmed && !locations.length}
					/>
				</div>
			)}
			<div className="absolute inset-x-0 top-full max-h-72 overflow-auto rounded-xl bg-white shadow-lg">
				{(["MAP", "REGIONAL", "CTMS"] as const).map(
					(group) =>
						locations.some((l) => (l.regionalMatch ? "REGIONAL" : l.source) === group) && (
							<div className="p-3" key={group}>
								<strong>
									{group === "CTMS"
										? "Tạo biến thể từ tuyến của bạn"
										: group === "REGIONAL"
											? "Khu vực tham khảo"
											: "Địa điểm"}
								</strong>
								{locations
									.filter((l) => (l.regionalMatch ? "REGIONAL" : l.source) === group)
									.map((c) => (
										<button
											type="button"
											data-source={c.source}
											key={c.token}
											className="block w-full border-b py-3 text-left hover:bg-emerald-50"
											onClick={() => discover(c)}
										>
											{c.label} {c.source === "CTMS" && "· Tuyến của bạn"}
										</button>
									))}
							</div>
						)
				)}
			</div>
			{!!view.current?.points?.length && (
				<div className="flex flex-wrap gap-2">
					{view.current.points.map((pt) => (
						<button
							key={JSON.stringify([pt.name, pt.position, pt.start])}
							type="button"
							title={pointProvenance(pt)}
							className="underline"
							onClick={() => {
								// A landmark may identify an existing suggestion, not a new route.
								const samePoint = (a?: XY, b?: XY) => !!a && !!b && a[0] === b[0] && a[1] === b[1];
								const matching = routes.filter((r) => {
									const endpoint = pt.start ? r.from : r.to;
									const fixed = pt.start ? r.to : r.from;
									const currentFixed = pt.start ? selected?.to : selected?.from;
									return (
										!!endpoint &&
										samePoint(endpoint.position, pt.position) &&
										(!currentFixed || samePoint(fixed?.position, currentFixed.position))
									);
								});
								if (matching.length === 1) preview(matching[0]);
								else onView?.({ ...view.current, center: pt.position });
							}}
						>
							{pt.start ? (pt.approach ? "Điểm xuất phát" : "Lối vào") : "Điểm đến"} · {pt.name}
						</button>
					))}
				</div>
			)}
			{incidents && selected && !onIncidentContext && <IncidentNotices result={incidents} />}
			{routes.map((r) => (
				<button
					data-source={r.source}
					key={r.id}
					type="button"
					data-restricted={!r.eligible}
					aria-pressed={selected?.id === r.id}
					title={
						[
							!r.eligible ? routeRestriction(r) : undefined,
							pointProvenance(r.from),
							pointProvenance(r.to),
						]
							.filter(Boolean)
							.join("\n") || undefined
					}
					className="mt-2 block w-full rounded-lg border p-3 text-left aria-pressed:bg-emerald-50 data-[restricted=true]:text-amber-900"
					onClick={() => preview(r)}
				>
					<strong>{suggestionName(r.name)}</strong> ·{" "}
					{(r.lengthMeters / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} km ·{" "}
					{r.expectedDurationMinutes} phút
				</button>
			))}
			{selected && (
				<div className="mt-4 grid gap-3">
					{selected.source === "SURVEY" && selected.attribution && (
						<p className="text-xs">{selected.attribution}</p>
					)}
					{!selected.eligible && (
						<output className="text-sm text-amber-900">
							{[routeRestriction(selected), selected.reason, ...routeAlerts(selected)]
								.filter(
									(message, index, messages) => message && messages.indexOf(message) === index
								)
								.join(" · ")}
						</output>
					)}
					{selected.rerouteMode && (
						<p className="text-sm text-emerald-800">
							{selected.rerouteMode === "LOCAL"
								? "Chỉ thay đoạn bị cản trở."
								: "Đã tìm tuyến thay thế."}
						</p>
					)}
					{incidents?.rerouteStatus === "NO_VERIFIED_ALTERNATIVE" && (
						<p className="text-sm text-amber-900">Chưa tìm được đường thay thế đủ bằng chứng.</p>
					)}
					{!selected.eligible &&
						(incidents?.rerouteStatus === "NO_VERIFIED_ALTERNATIVE" ||
							selected.access === "BLOCKED" ||
							selected.designStatus === "BLOCKED") && (
							<button
								type="button"
								className="justify-self-start rounded-xl border px-4 py-2"
								onClick={() => {
									keepIncident.current = true;
									onUse({
										...selected,
										name: suggestionName(selected.name),
										spatialIncidents: view.current?.spatialIncidents ?? selected.spatialIncidents,
									});
								}}
							>
								Chỉnh sửa bản nháp
							</button>
						)}
					{selected.eligible && (
						<button
							type="button"
							className="justify-self-start rounded-xl bg-emerald-900 px-4 py-3 font-bold text-white"
							onClick={() => {
								keepIncident.current = true;
								onUse({
									...selected,
									name: suggestionName(selected.name),
									spatialIncidents: view.current?.spatialIncidents ?? selected.spatialIncidents,
								});
							}}
						>
							Sử dụng tuyến
						</button>
					)}
				</div>
			)}
		</section>
	);
}
