import { useEffect, useRef, useState } from "react";
import { httpClient } from "../../../core/api";
import type { RouteSafetyResult, SpatialIncident } from "../../route-safety/types";
import type { CreatedTrekkingRoute } from "../types";

type XY = [number, number];
export type DestinationView = {
	bbox?: [number, number, number, number];
	center: XY;
	edges?: XY[][];
	points?: { position: XY; name: string; start: boolean }[];
	line?: XY[];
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
	incidentDiscoveryAvailable?: boolean;
};
type Option = Omit<CreatedTrekkingRoute, "status"> & {
	from?: { name: string; position: XY };
	to?: { name: string; position: XY };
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
	spatialIncidents?: SpatialIncident[];
	alternative?: Option;
	rerouteStatus?: string;
	routeAssessment?: {
		blocked: boolean;
		coverage?: RouteSafetyResult["coverage"];
		findings?: Option["findings"];
		accessDecisions?: Option["accessDecisions"];
	};
	candidates: {
		sourceUrl: string;
		incidentId?: string;
		evidenceId?: string;
		sourceDomain: string;
		extractionStatus: string;
		geographicStatus?: string;
		spatialApplicability?: string;
		sourcePublishedDate?: string | null;
		physicalSearchSignal?: boolean;
		accessSearchSignal?: boolean;
		reopeningSearchSignal?: boolean;
		commercialCandidate?: boolean;
		mentionedChainageMeters?: number[];
	}[];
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
function chainageLabel(m: number) {
	return `Km${Math.floor(m / 1000)}${m % 1000 ? `+${String(m % 1000).padStart(3, "0")}` : ""}`;
}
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
	const active = () => !signal.aborted && isCurrent();
	const run = async () => {
		if (!active()) return;
		try {
			const report = await httpClient.post<IncidentDiscovery>(endpoint, body, { signal });
			if (!active()) return;
			onResult(report);
			if (!investigating(report)) return;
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
				[...previous.candidates, ...next.candidates].map((c) => [sourceKey(c), c])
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
export function IncidentNotices({ result }: { result: IncidentDiscovery }) {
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
	const chainages = new Map<number, number>();
	for (const source of physical)
		for (const m of new Set(source.mentionedChainageMeters ?? []))
			if (Number.isSafeInteger(m) && m >= 0) chainages.set(m, (chainages.get(m) ?? 0) + 1);
	const commonMarkers = [...chainages]
		.sort((a, b) => b[1] - a[1] || a[0] - b[0])
		.slice(0, 3)
		.map(([m]) => chainageLabel(m));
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
	const sourceDetails = visibleEntries.map(({ source, fact }) => {
		return (
			<div
				key={fact ? factKey(fact) : sourceKey(source)}
				className="mt-2 border-t border-amber-200 pt-2"
			>
				{!fact &&
					(source.physicalSearchSignal ||
						source.commercialCandidate ||
						source.accessSearchSignal ||
						source.reopeningSearchSignal) && (
						<p className="font-medium">
							{[
								source.physicalSearchSignal && "Dấu hiệu gián đoạn đường đi",
								source.commercialCandidate && "Dấu hiệu hạn chế tổ chức tour",
								source.accessSearchSignal && "Dấu hiệu hạn chế đi lại",
								source.reopeningSearchSignal && "Thông tin đề cập mở lại",
							]
								.filter(Boolean)
								.join(" · ")}
						</p>
					)}
				{source.sourceUrl.startsWith("https://") && (
					<a
						className="underline"
						href={source.sourceUrl}
						target="_blank"
						rel="noopener noreferrer"
					>
						{source.sourceDomain}
					</a>
				)}
				<p>{fact ? "Đã đối chiếu bằng chứng; chưa xác minh áp dụng" : "Nguồn chưa xác minh"}</p>
				{source.geographicStatus === "ADMIN_CONTEXT_UNRESOLVED" && (
					<p>Chưa xác minh địa bàn của nguồn.</p>
				)}
				{source.geographicStatus === "ADMIN_CONTEXT_SEPARATE" && (
					<p>Địa bàn được nhắc riêng; chưa xác minh phạm vi.</p>
				)}
				{!fact && source.extractionStatus === "NO_AUTHORIZED_CONTENT" && (
					<p>Chưa có nội dung nguồn được phép xử lý tự động.</p>
				)}
				{source.sourcePublishedDate && (
					<p>Ngày đăng theo nguồn tìm kiếm: {source.sourcePublishedDate.slice(0, 10)}.</p>
				)}
				{!!source.mentionedChainageMeters?.length && (
					<p>
						Kết quả tìm kiếm nhắc {source.mentionedChainageMeters.map(chainageLabel).join(", ")} ·
						chưa xác định vị trí trên tuyến.
					</p>
				)}
				{fact && (
					<>
						{(fact.location || fact.affectedRoadOrTrail) && (
							<p>{[fact.location, fact.affectedRoadOrTrail].filter(Boolean).join(" · ")}</p>
						)}
						<p>
							{[
								fact.incidentType,
								fact.physicalCondition,
								reportedAccess[fact.accessRestriction ?? ""],
								reportedCommercial[fact.commercialRestriction ?? ""],
							]
								.filter(Boolean)
								.join(" · ")}
						</p>
						{fact.commercialRestriction && (
							<p>
								{fact.restrictionScope
									? `Phạm vi được nguồn nêu: ${fact.restrictionScope}`
									: "Chưa xác định phạm vi hạn chế thương mại."}
							</p>
						)}
						<p>
							{fact.eventDate && `Ngày xảy ra: ${fact.eventDate}. `}
							{fact.statusObservedDate
								? `Ngày ghi nhận: ${fact.statusObservedDate}. `
								: "Chưa rõ ngày ghi nhận. "}
							{fact.temporalStatus === "HISTORICAL_REPORT" ||
							fact.temporalStatus === "EXPIRED_REPORT_REVIEW"
								? "Thông tin cũ hoặc đã hết hiệu lực được nêu."
								: "Cần kiểm tra lại hiện trạng."}
						</p>
					</>
				)}
			</div>
		);
	});
	const grouped = new Map<string, typeof sourceDetails>();
	for (const [index, { fact }] of visibleEntries.entries()) {
		// Only accepted extraction identities may group evidence; leads stay separate.
		const key = fact?.incidentId ?? `unmatched:${index}`;
		const prior = grouped.get(key) ?? [];
		prior.push(sourceDetails[index]);
		grouped.set(key, prior);
	}
	return (
		<aside
			className="my-3 rounded-xl border border-amber-200 bg-amber-50 p-3"
			aria-label="Thông tin từ nguồn bên ngoài"
		>
			<strong>
				{result.candidates.length ? "Cảnh báo từ nguồn bên ngoài" : "Thông tin sự cố"}
			</strong>
			{investigating(result) && <output className="block">Đang tra cứu vị trí sự cố…</output>}
			{result.investigation?.status === "FAILED" && (
				<p>Tra cứu bổ sung chưa hoàn tất; thông tin đã tìm được vẫn được giữ lại.</p>
			)}
			{result.fieldReconciliations?.some((r) => r.matchedCount > 0) && (
				<p>
					Có ghi nhận thực địa có thể liên quan; chưa xác nhận cùng sự cố.
					{result.fieldReconciliations.some((r) => r.lifecycle === "CONFLICTING") &&
						" Các ghi nhận đang mâu thuẫn."}
				</p>
			)}
			{physical.length > 0 && (
				<p>
					Có nguồn đề cập gián đoạn hoặc hạn chế đi lại.{" "}
					{commonMarkers.length ? `Mốc được nhắc đến: ${commonMarkers.join(", ")}. ` : ""}Chưa xác
					định vị trí sự cố trên tuyến và hiện trạng.
				</p>
			)}
			{physical.length > 0 && result.spatialFollowup?.status === "INCOMPLETE" && (
				<p>Tra cứu vị trí sự cố chưa hoàn tất; thông tin đã tìm được vẫn được giữ lại.</p>
			)}
			{commercial.length > 0 && (
				<p>Có thông tin về hạn chế tổ chức tour; chưa xác minh áp dụng cho chuyến đi.</p>
			)}
			{result.status === "UNAVAILABLE" && (
				<p>Không kết nối được nguồn sự cố. Thử chọn lại địa điểm sau.</p>
			)}
			{result.status === "LOCATION_UNCONFIRMED" && (
				<p>Chưa xác định được địa bàn dọc tuyến để tra cứu sự cố.</p>
			)}
			{result.status === "PARTIAL" && (
				<p>
					{result.candidates.length
						? "Một số khu vực dọc tuyến chưa tra cứu được."
						: "Chưa tìm được nguồn phù hợp; một số khu vực dọc tuyến chưa tra cứu được."}
				</p>
			)}
			{result.status === "NO_RELEVANT_DATA" && (
				<p>Chưa tìm được nguồn phù hợp; không có nghĩa là tuyến an toàn.</p>
			)}
			{result.status === "NO_RAW_RESULTS" && (
				<p>Tra cứu hoàn tất nhưng nguồn tìm kiếm không trả kết quả; chưa kết luận an toàn.</p>
			)}
			{result.status === "FILTERED_RESULTS" && (
				<p>Có kết quả tìm kiếm nhưng chưa đạt điều kiện liên quan hoặc liên kết hợp lệ.</p>
			)}
			{result.parentAreaStatus === "UNRESOLVED" && (
				<p>Chưa xác định thêm khu vực quản lý cấp trên.</p>
			)}
			{unplotted.length > 0 ? (
				<details>
					<summary>Xem {unplotted.length} nguồn tham khảo</summary>
					{[...grouped.entries()].map(([key, details]) =>
						details.length > 1 ? (
							<details key={key} className="mt-2">
								<summary>Thông tin cùng sự cố · {details.length} nguồn</summary>
								{details}
							</details>
						) : (
							details
						)
					)}
				</details>
			) : null}
		</aside>
	);
}
type Search = { items: Choice[]; provider?: string; state: string };
const missing = "Chưa đủ dữ liệu để nối các điểm trên tuyến.";
export function RoutePlanner({
	onUse,
	onView,
	onIncidentContext,
	isIncidentContextCurrent,
}: {
	onView?: (v?: DestinationView) => void;
	onUse: (item: Option) => void;
	onIncidentContext?: (token?: string, report?: IncidentDiscovery) => void;
	isIncidentContextCurrent?: (corridor: boolean) => boolean;
}) {
	const [text, setText] = useState("");
	const [confirmed, setConfirmed] = useState<Choice>();
	const [corridorAvailable, setCorridorAvailable] = useState(false);
	const [locations, setLocations] = useState<Choice[]>([]);
	const [routes, setRoutes] = useState<Option[]>([]);
	const [selected, select] = useState<Option>();
	const [message, notify] = useState("");
	const [incidents, setIncidents] = useState<IncidentDiscovery>();
	const view = useRef<DestinationView>();
	const current = useRef<AbortController>();
	const incidentRequest = useRef<AbortController>();
	const corridorRequest = useRef<AbortController>();
	const areaReport = useRef<IncidentDiscovery>();
	const corridorReport = useRef<IncidentDiscovery>();
	const areaToken = useRef<string>();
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
	useEffect(() => {
		if (confirmed || input.length < 3) return;
		const controller = new AbortController();
		current.current = controller;
		const { signal } = controller;
		const timeout = setTimeout(async () => {
			notify("Đang tìm địa điểm…");
			try {
				const result = await httpClient.post<Search>(
					"/trekking-routes/locations/resolve",
					{ query: input },
					{ signal }
				);
				if (signal.aborted) return;
				setLocations(result.items);
				notify(
					result.provider === "RATE_LIMITED"
						? "Dịch vụ bản đồ đang bận. Vui lòng thử lại sau."
						: result.state === "PROVIDER_UNAVAILABLE"
							? "Không kết nối được dịch vụ bản đồ. Bạn vẫn có thể tự vẽ tuyến."
							: result.items.length
								? result.provider && !["AVAILABLE", "EMPTY"].includes(result.provider)
									? "Tạm thời không khả dụng."
									: ""
								: "Không tìm thấy địa điểm phù hợp. Thử thêm tên xã hoặc tỉnh."
				);
			} catch {
				if (!signal.aborted) notify("Không thể tìm địa điểm lúc này. Vui lòng thử lại.");
			}
		}, 350);
		return () => {
			clearTimeout(timeout);
			controller.abort();
		};
	}, [input, confirmed]);
	useEffect(
		() => () => {
			current.current?.abort();
			if (!keepIncident.current) {
				incidentRequest.current?.abort();
				corridorRequest.current?.abort();
			}
		},
		[]
	);
	function clear() {
		current.current?.abort();
		incidentRequest.current?.abort();
		corridorRequest.current?.abort();
		areaReport.current = undefined;
		corridorReport.current = undefined;
		areaToken.current = undefined;
		setConfirmed(undefined);
		setCorridorAvailable(false);
		keepIncident.current = false;
		view.current = undefined;
		onView?.();
		setRoutes([]);
		setIncidents(undefined);
		onIncidentContext?.();
		select(undefined);
		setLocations([]);
		notify("");
	}
	function preview(item: Option, choice = confirmed, canDiscover = corridorAvailable) {
		select(item);
		const coordinates = item.geometry.coordinates;
		if (coordinates.length < 2) return;
		const origin = { name: item.from?.name, position: coordinates[0] };
		const destination = { name: item.to?.name, position: coordinates[coordinates.length - 1] };
		view.current = {
			...view.current,
			center: view.current?.center ?? coordinates[0],
			line: coordinates,
			spatialIncidents: item.spatialIncidents,
			alternativeLine: undefined,
			origin,
			destination,
			routeId: item.source === "CTMS" || !item.source ? item.id : undefined,
		};
		onView?.(view.current);
		corridorRequest.current?.abort();
		corridorReport.current = undefined;
		if (!choice || !canDiscover) return;
		publishIncidents();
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
						if (alternative)
							setRoutes((previous) => [
								...previous.filter((r) => r.id !== alternative.id),
								alternative,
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
		clear();
		setConfirmed(choice);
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
		if (choice.center) {
			view.current = { center: choice.center, bbox: choice.bbox };
			onView?.(view.current);
		}
		notify("Đang tìm đường mòn, điểm xuất phát và kiểm tra các tuyến kết nối…");
		try {
			const result = await httpClient.post<{
				context?: DestinationView;
				items: Option[];
				discovery?: string;
				incidentRouteContextAvailable?: boolean;
				sources?: { maptiler?: string; maptilerDetails?: string };
			}>("/trekking-routes/suggestions", { token: choice.token }, { signal: controller.signal });
			if (controller.signal.aborted) return;
			const valid = result.items.filter((item) => item.eligible);
			setRoutes(result.items);
			setCorridorAvailable(!!result.incidentRouteContextAvailable);
			if (choice.center) {
				view.current = { ...result.context, center: choice.center, bbox: choice.bbox };
				onView?.(view.current);
			}
			if (valid.length === 1) preview(valid[0], choice, !!result.incidentRouteContextAvailable);
			const note: Record<string, string> = {
				OVERPASS_TIMEOUT:
					"Quá thời gian tải mạng đường mòn. Vị trí đã chọn vẫn được giữ trên bản đồ.",
				SPATIAL_ERROR: "Đã tải mạng đường nhưng chưa kiểm tra được vùng hạn chế.",
				SPATIAL_TIMEOUT: "Quá thời gian kiểm tra vùng hạn chế của tuyến.",
				OVERPASS_HTML: "Overpass trả về trang web thay vì dữ liệu đường mòn.",
				OVERPASS_GATEWAY: "Máy chủ Overpass tạm thời không phản hồi.",
				NO_START: "Có đường đi nhưng chưa xác định được lối vào.",
				NO_END: "Chưa xác định được đích đến trên mạng đường.",
				DISCONNECTED: "Không có đường đi bộ liên tục giữa các điểm đã tìm thấy.",
				NO_NETWORK: "Không tìm thấy đoạn đường đi bộ phù hợp trong vùng tìm kiếm.",
				RATE_LIMITED: "Nguồn đường mòn đang giới hạn lượt tìm. Vui lòng thử lại sau.",
				PROVIDER_UNAVAILABLE:
					"Không tải được mạng đường từ Overpass. Vị trí đã chọn vẫn được giữ trên bản đồ.",
				SOURCE_NOT_AUTHORIZED: "Chưa có nguồn đường mòn được cấp quyền sử dụng.",
				INCOMPLETE: "Dữ liệu đường mòn chưa đầy đủ.",
				NO_VALID_ALTERNATIVE: "Chưa tìm thấy đường thay thế phù hợp.",
			};
			notify(
				[
					choice.label,
					!result.items.length &&
						result.sources?.maptiler &&
						(result.sources.maptilerDetails?.includes("GEOCODING_")
							? "MapTiler chưa tải đủ các mốc trên đường."
							: result.sources.maptiler === "NO_START"
								? "MapTiler chưa xác định được lối vào."
								: result.sources.maptiler === "NO_END"
									? "MapTiler chưa xác định được đích đến."
									: result.sources.maptiler === "ENDPOINT_MISMATCH"
										? "Lộ trình đi bộ lệch khỏi điểm đã tìm thấy."
										: "Chưa có lộ trình đi bộ phù hợp từ MapTiler."),
					note[result.discovery ?? ""] || (!result.items.length ? missing : ""),
				]
					.filter(Boolean)
					.join(" ")
			);
		} catch {
			if (!controller.signal.aborted)
				notify("Không thể tải tuyến. Bản đồ vẫn giữ địa điểm đã chọn.");
		}
	}
	return (
		<section className="relative z-30 rounded-2xl border border-emerald-200 bg-white p-5 text-sm">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<label htmlFor="trek-location" className="font-bold">
					Tìm cung trekking hoặc địa điểm
				</label>
			</div>
			<input
				id="trek-location"
				className="my-2 w-full rounded-xl border p-3"
				placeholder="Nhập tên cung, địa danh hoặc địa chỉ"
				maxLength={120}
				value={confirmed?.label ?? text}
				onKeyDown={(e) => {
					if (e.key === "Enter") e.preventDefault();
				}}
				onChange={(e) => {
					if (confirmed || input !== e.target.value.trim().normalize("NFC").replace(/\s+/g, " "))
						clear();
					setText(e.target.value);
				}}
			/>
			<p aria-live="polite">{message}</p>
			<div className="absolute inset-x-0 top-full max-h-72 overflow-auto rounded-xl bg-white shadow-lg">
				{(["MAP", "CTMS"] as const).map(
					(group) =>
						locations.some((l) => l.source === group) && (
							<div className="p-3" key={group}>
								<strong>{group === "CTMS" ? "Tạo biến thể từ tuyến của bạn" : "Địa điểm"}</strong>
								{locations
									.filter((l) => l.source === group)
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
			{view.current && (
				<div className="flex flex-wrap gap-2">
					{view.current.points?.slice(0, 8).map((pt) => (
						<button
							key={JSON.stringify([pt.name, pt.position, pt.start])}
							type="button"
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
							{pt.start ? "Lối vào" : "Điểm đến"} · {pt.name}
						</button>
					))}
				</div>
			)}
			{incidents && <IncidentNotices result={incidents} />}
			{routes.map((r) => (
				<button
					data-source={r.source}
					key={r.id}
					type="button"
					data-restricted={!r.eligible}
					aria-pressed={selected?.id === r.id}
					title={!r.eligible ? routeRestriction(r) : undefined}
					className="mt-2 block w-full rounded-lg border p-3 text-left aria-pressed:bg-emerald-50 data-[restricted=true]:text-amber-900"
					onClick={() => preview(r)}
				>
					<strong>{r.name}</strong> ·{" "}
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
									onUse(selected);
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
								onUse(selected);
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
