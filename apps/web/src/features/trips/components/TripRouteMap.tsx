import { trackMapRenderReadiness } from "../../trekking-routes/utils/map-render-readiness";
import "maplibre-gl/dist/maplibre-gl.css";
import { MapPin } from "lucide-react";
import type { Map as MapLibreMap, MapMouseEvent, Marker } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { getStoredAuthUser } from "../../auth/utils/tokenStorage";
import { VerifiedDangerZonesLayer } from "../../route-safety/components/VerifiedDangerZonesLayer";
import { SAFETY_REFRESH_MS } from "../../route-safety/constants";
import { routeSafetyService } from "../../route-safety/services/route-safety.service";
import type { RouteSafetyResult } from "../../route-safety/types";
import { SpatialIncidentLayer } from "../../trekking-routes/components/SpatialIncidentLayer";
import type { CreatedTrekkingRoute, Position } from "../../trekking-routes/types";
import { approximateLengthMeters } from "../../trekking-routes/utils/route-import";
import { DEFAULT_ROUTE_CENTER, getRouteMapStyleUrl } from "../../trekking-routes/utils/route-map";
import { RequiredFieldMark } from "./TripFormSection";

interface TripRouteMapProps {
	route: CreatedTrekkingRoute | null;
	meetingPoint: Position | null;
	disabled?: boolean;
	onMeetingPointChange: (position: Position) => void;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function pointerPosition(clientX: number, clientY: number, element: HTMLDivElement): Position {
	const rect = element.getBoundingClientRect();
	if (!rect.width || !rect.height) return DEFAULT_ROUTE_CENTER;
	return [
		Number((-180 + clamp((clientX - rect.left) / rect.width, 0, 1) * 360).toFixed(6)),
		Number((90 - clamp((clientY - rect.top) / rect.height, 0, 1) * 180).toFixed(6)),
	];
}

function fallbackPosition([longitude, latitude]: Position) {
	return { left: `${((longitude + 180) / 360) * 100}%`, top: `${((90 - latitude) / 180) * 100}%` };
}

function fallbackPolyline(coordinates: Position[]) {
	return coordinates
		.map(
			([longitude, latitude]) =>
				`${((longitude + 180) / 360) * 100},${((90 - latitude) / 180) * 100}`
		)
		.join(" ");
}

function canUseMapLibre(): boolean {
	if (typeof window === "undefined") return false;
	if (window.navigator.userAgent.toLowerCase().includes("jsdom")) return false;
	try {
		const canvas = document.createElement("canvas");
		return Boolean(canvas.getContext("webgl2"));
	} catch {
		return false;
	}
}

export function TripRouteMap({
	route,
	meetingPoint,
	disabled = false,
	onMeetingPointChange,
}: TripRouteMapProps) {
	const containerRef = useRef<HTMLDivElement | null>(null);
	const mapRef = useRef<MapLibreMap | null>(null);
	const markerRef = useRef<Marker | null>(null);
	const centeredRouteIdRef = useRef<string | null>(null);
	const routeRef = useRef(route);
	const meetingPointRef = useRef<Position | null>(meetingPoint);
	const disabledRef = useRef(disabled);
	const onMeetingPointChangeRef = useRef(onMeetingPointChange);
	const [mapReady, setMapReady] = useState(false);
	const [mapError, setMapError] = useState("");
	const key = import.meta.env.VITE_MAPTILER_API_KEY as string | undefined;
	const styleUrl = getRouteMapStyleUrl(key);
	const fallback = !styleUrl || Boolean(mapError);
	const selectedRouteId = route?.id ?? null;
	const coordinates = route?.geometry.coordinates ?? [];
	const hostId = getStoredAuthUser()?.id;
	const geometryKey = route ? JSON.stringify(route.geometry) : "";
	const safetyKey = JSON.stringify([hostId, selectedRouteId, geometryKey]);
	const [safetySnapshot, setSafetySnapshot] = useState<{
		key: string;
		data?: RouteSafetyResult;
		failed?: boolean;
	}>();
	const safety = safetySnapshot?.key === safetyKey ? safetySnapshot : undefined;
	useEffect(() => {
		if (!hostId || !selectedRouteId || !geometryKey) return;
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout>;
		async function refresh() {
			try {
				const data = await routeSafetyService.analyze(
					JSON.parse(geometryKey),
					selectedRouteId ?? undefined,
					controller.signal
				);
				if (!controller.signal.aborted) setSafetySnapshot({ key: safetyKey, data });
			} catch {
				if (!controller.signal.aborted)
					setSafetySnapshot((previous) => ({
						key: safetyKey,
						data: previous?.key === safetyKey ? previous.data : undefined,
						failed: true,
					}));
			} finally {
				if (!controller.signal.aborted) timer = setTimeout(() => void refresh(), SAFETY_REFRESH_MS);
			}
		}
		void refresh();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [hostId, selectedRouteId, geometryKey, safetyKey]);
	const incidents =
		safety?.data?.spatialIncidents?.filter((i) => i.applicability !== "NO_INTERSECTION") ?? [];
	const findings =
		safety?.data?.eligibility?.findings.filter((f) =>
			[
				"INCIDENT_COVERAGE",
				"INCIDENT_UNVERIFIED",
				"COMMERCIAL_DISCOVERY_HOLD",
				"COMMERCIAL_CONFIRMED",
			].includes(f.code)
		) ?? [];

	useEffect(() => {
		routeRef.current = route;
		meetingPointRef.current = meetingPoint;
		disabledRef.current = disabled;
		onMeetingPointChangeRef.current = onMeetingPointChange;
	}, [disabled, meetingPoint, onMeetingPointChange, route]);

	useEffect(() => {
		if (!styleUrl || !containerRef.current) return;
		setMapReady(false);
		if (!canUseMapLibre()) {
			setMapError("Thiết bị không hỗ trợ bản đồ nền; bản đồ dự phòng vẫn hoạt động.");
			return;
		}
		let disposed = false;
		void import("../../../core/maps/maplibre")
			.then((maplibre) => {
				if (disposed || !containerRef.current) return;
				const center =
					routeRef.current?.geometry.coordinates[0] ??
					meetingPointRef.current ??
					DEFAULT_ROUTE_CENTER;
				const map = new maplibre.Map({
					container: containerRef.current,
					style: styleUrl,
					center,
					zoom: 13,
					attributionControl: false,
				});
				trackMapRenderReadiness(map, containerRef.current);
				map.addControl(new maplibre.NavigationControl({ showCompass: false }), "top-right");
				map.on("load", () => {
					map.addSource("trip-route", {
						type: "geojson",
						data: routeRef.current
							? {
									type: "Feature",
									properties: {},
									geometry: routeRef.current.geometry,
								}
							: { type: "FeatureCollection", features: [] },
					});
					map.addLayer({
						id: "trip-route-line",
						type: "line",
						source: "trip-route",
						paint: { "line-color": "#ef6c35", "line-width": 5 },
					});
					setMapReady(true);
				});
				map.on("click", (event: MapMouseEvent) => {
					const target = event.originalEvent?.target;
					if (
						target instanceof Element &&
						target.closest("[data-safety-ui], .maplibregl-popup, .maplibregl-ctrl")
					)
						return;
					if (disabledRef.current || !routeRef.current) return;
					onMeetingPointChangeRef.current([
						Number(event.lngLat.lng.toFixed(6)),
						Number(event.lngLat.lat.toFixed(6)),
					]);
				});
				map.on("error", () =>
					setMapError("Không thể tải bản đồ nền; bản đồ dự phòng vẫn hoạt động.")
				);
				mapRef.current = map;
			})
			.catch(() => setMapError("Không thể tải bản đồ; bản đồ dự phòng vẫn hoạt động."));
		return () => {
			disposed = true;
			markerRef.current?.remove();
			markerRef.current = null;
			mapRef.current?.remove();
			mapRef.current = null;
			centeredRouteIdRef.current = null;
		};
	}, [styleUrl]);

	useEffect(() => {
		if (!mapReady) return;
		const map = mapRef.current;
		if (!map) return;
		const source = map.getSource("trip-route") as { setData?: (data: object) => void } | undefined;
		source?.setData?.(
			route
				? {
						type: "Feature",
						properties: {},
						geometry: route.geometry,
					}
				: { type: "FeatureCollection", features: [] }
		);
		// Updating the meeting marker must never move the camera back to the route start.
		if (centeredRouteIdRef.current !== (route?.id ?? null)) {
			centeredRouteIdRef.current = route?.id ?? null;
			const routeStart = route?.geometry.coordinates[0];
			if (routeStart) map.setCenter(routeStart);
		}
	}, [mapReady, route]);

	useEffect(() => {
		if (!mapReady) return;
		const map = mapRef.current;
		if (!map) return;
		let cancelled = false;

		void import("../../../core/maps/maplibre").then((maplibre) => {
			if (cancelled || mapRef.current !== map) return;
			if (!meetingPoint || !selectedRouteId) {
				markerRef.current?.remove();
				markerRef.current = null;
				return;
			}
			if (!markerRef.current) {
				const element = document.createElement("div");
				element.className = "size-6 rounded-full border-4 border-white bg-[#164027] shadow-lg";
				markerRef.current = new maplibre.Marker({ element, draggable: !disabled })
					.setLngLat(meetingPoint)
					.addTo(map);
				markerRef.current.on("dragend", () => {
					const point = markerRef.current?.getLngLat();
					if (!point || disabledRef.current || !routeRef.current) return;
					onMeetingPointChangeRef.current([
						Number(point.lng.toFixed(6)),
						Number(point.lat.toFixed(6)),
					]);
				});
			}
			markerRef.current.setDraggable(!disabled);
			markerRef.current.setLngLat(meetingPoint);
		});
		return () => {
			cancelled = true;
		};
	}, [disabled, mapReady, meetingPoint, selectedRouteId]);

	return (
		<section className="rounded-2xl border border-[#e0ebe0] bg-white p-5 shadow-sm">
			<div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
				<div>
					<h2 className="font-extrabold text-[#10221b]">
						Tuyến và điểm tập trung
						<RequiredFieldMark />
					</h2>
					<p className="text-sm text-[#667a6d]">
						Chọn tuyến có sẵn, sau đó bấm trên bản đồ để đặt điểm tập trung.
					</p>
				</div>
				{route && (
					<span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
						≈ {approximateLengthMeters(coordinates).toFixed(0)} m
					</span>
				)}
			</div>
			<div
				ref={containerRef}
				data-testid="trip-route-map"
				className="relative mt-4 h-[420px] overflow-hidden rounded-xl border border-[#cbd9ce] bg-[linear-gradient(135deg,#dcebdd,#f7faf5_48%,#cfe3da)]"
			>
				{fallback && (
					<button
						type="button"
						aria-label="Chọn điểm tập trung trên bản đồ"
						disabled={disabled || !route}
						className="absolute inset-0 cursor-crosshair disabled:cursor-not-allowed"
						onClick={(event) => {
							if (!containerRef.current) return;
							onMeetingPointChange(
								pointerPosition(event.clientX, event.clientY, containerRef.current)
							);
						}}
					/>
				)}
				{fallback && coordinates.length > 1 && (
					<svg
						aria-hidden="true"
						viewBox="0 0 100 100"
						preserveAspectRatio="none"
						className="pointer-events-none absolute inset-0 size-full"
					>
						<polyline
							points={fallbackPolyline(coordinates)}
							fill="none"
							stroke="#ef6c35"
							strokeWidth="5"
							vectorEffect="non-scaling-stroke"
							strokeLinecap="round"
							strokeLinejoin="round"
						/>
					</svg>
				)}
				{fallback && route && meetingPoint && (
					<span
						className="-translate-x-1/2 -translate-y-1/2 absolute z-20 flex size-9 items-center justify-center rounded-full border-4 border-white bg-sky-700 text-white shadow-lg"
						style={fallbackPosition(meetingPoint)}
					>
						<MapPin className="size-4" />
					</span>
				)}
				<VerifiedDangerZonesLayer
					map={mapRef.current}
					ready={mapReady}
					fallback={fallback}
					bounds={{ west: -180, south: -90, east: 180, north: 90 }}
					project={([lng, lat]) => [((lng + 180) / 360) * 100, ((90 - lat) / 180) * 100]}
					areaClicksEnabled={disabled}
				/>
				<SpatialIncidentLayer
					map={mapRef.current}
					ready={mapReady && !fallback}
					incidents={incidents}
				/>
				{!route && (
					<div className="absolute inset-0 flex items-center justify-center bg-white/70 p-6 text-center">
						<p className="max-w-sm text-sm font-bold text-[#667a6d]">
							Chọn một tuyến trekking đã duyệt để xem đường đi và đặt điểm tập trung.
						</p>
					</div>
				)}
				{!styleUrl && route && (
					<span className="absolute top-3 left-3 rounded-lg bg-white/90 px-3 py-2 text-xs font-bold text-[#34483b]">
						Đang dùng bản đồ dự phòng.
					</span>
				)}
				{mapError && (
					<span className="absolute top-3 left-3 rounded-lg bg-white/90 px-3 py-2 text-xs font-bold text-amber-800">
						{mapError}
					</span>
				)}
			</div>
			{route && (incidents.length > 0 || findings.length > 0 || safety?.failed) && (
				<aside className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
					{safety?.failed && (
						<p>Chưa làm mới được thông tin an toàn; dữ liệu trước đó có thể đã cũ.</p>
					)}
					{findings.map((f) => (
						<p key={f.code}>{f.message}</p>
					))}
					{incidents.length > 0 && (
						<details>
							<summary>Cảnh báo và hạn chế trên tuyến · {incidents.length}</summary>
							{incidents.map((i) => (
								<p key={i.id} className="mt-2">
									{i.category === "COMMERCIAL" ? "Hạn chế thương mại: " : ""}
									{i.reason} {i.precision === "UNRESOLVED" && "Chưa xác định vị trí. "}
									{i.sourceUrl.startsWith("https://") && (
										<a
											href={i.sourceUrl}
											target="_blank"
											rel="noopener noreferrer"
											className="underline"
										>
											Nguồn
										</a>
									)}
								</p>
							))}
						</details>
					)}
				</aside>
			)}
			<div className="mt-3 text-xs font-bold text-[#667a6d]">
				<p>Điểm tập trung: {route && meetingPoint ? meetingPoint.join(", ") : "Chưa chọn"}</p>
			</div>
		</section>
	);
}
