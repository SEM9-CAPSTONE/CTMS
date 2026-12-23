import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useState } from "react";
import { RouteSafetyPanel } from "../../route-safety/components/RouteSafetyPanel";
import { SafetyDetailsModal } from "../../route-safety/components/SafetyDetailsModal";
import { SafetyMapFallback } from "../../route-safety/components/SafetyMapFallback";
import { VerifiedDangerZonesLayer } from "../../route-safety/components/VerifiedDangerZonesLayer";
import { useRouteSafety } from "../../route-safety/hooks/useRouteSafety";
import { useSafetyMapLayers } from "../../route-safety/hooks/useSafetyMapLayers";
import type { SpatialIncident } from "../../route-safety/types";
import { excludeSafetyFeatures } from "../../route-safety/utils/verified-zone-map";
import { useRouteDrawing } from "../hooks/useRouteDrawing";
import { useRouteGeometryMap } from "../hooks/useRouteGeometryMap";
import type { GeoJsonLineString, RouteDrawing } from "../types";
import { approximateLengthMeters } from "../utils/route-import";
import type { RouteLineHit } from "../utils/route-line-hit";
import { RouteDrawingControls } from "./RouteDrawingControls";
import { RouteGeometryFallback } from "./RouteGeometryFallback";
import { RouteGeometryToolbar } from "./RouteGeometryToolbar";
import type { DestinationView } from "./RoutePlanner";
import { SpatialIncidentLayer, hasMappedAccessRestriction } from "./SpatialIncidentLayer";

interface Props {
	revision?: number;
	destination?: DestinationView;
	discoveryIncidents?: SpatialIncident[];
	mappedRestrictions?: SpatialIncident[];
	value: GeoJsonLineString;
	disabled?: boolean;
	routeId?: string;
	initialDrawing?: RouteDrawing;
	onChange: (value: GeoJsonLineString, drawing?: RouteDrawing) => void;
	onBlockedChange?: (blocked: boolean) => void;
}

const EMPTY_GEOMETRY: GeoJsonLineString = { type: "LineString", coordinates: [] };

export function RouteGeometryEditor({
	revision,
	destination,
	discoveryIncidents,
	mappedRestrictions,
	value,
	disabled = false,
	onChange,
	routeId,
	initialDrawing,
	onBlockedChange,
}: Props) {
	const [selected, setSelected] = useState<number | null>(null);
	const [verifiedIds, setVerifiedIds] = useState<string[]>([]);
	const drawing = useRouteDrawing({ revision, value, initialDrawing, onChange, onBlockedChange });
	useEffect(() => {
		if (revision) setSelected(null);
	}, [revision]);
	const insertPoint = (hit: RouteLineHit) => {
		setSelected(null);
		drawing.insertPoint(hit);
	};
	const map = useRouteGeometryMap(
		value,
		drawing.waypoints,
		disabled,
		drawing.updateWaypoints,
		setSelected,
		insertPoint
	);
	useEffect(() => {
		const m = map.map;
		if (!m || !map.mapReady || !destination) return;
		const { center, edges, points, line, bbox, locationPin } = destination;
		if (line?.length) {
			const xs = line.map((p) => p[0]);
			const ys = line.map((p) => p[1]);
			m.fitBounds(
				[
					[Math.min(...xs), Math.min(...ys)],
					[Math.max(...xs), Math.max(...ys)],
				],
				{ padding: 48, maxZoom: 16, duration: 400 }
			);
		} else if (bbox && !points?.some((pt) => pt.position === center))
			m.fitBounds(
				[
					[bbox[0], bbox[1]],
					[bbox[2], bbox[3]],
				],
				{ padding: 40, maxZoom: 15, duration: 450 }
			);
		else
			m.flyTo({
				center,
				zoom: locationPin || points?.some((pt) => pt.position === center) ? 15 : 12,
				duration: 500,
			});
		const id = "trek-discovery";
		m.addSource(id, {
			type: "geojson",
			data: {
				type: "FeatureCollection",
				features: [
					...(edges ?? []).map((coordinates) => ({
						type: "Feature" as const,
						properties: {},
						geometry: { type: "LineString" as const, coordinates },
					})),
					...(line
						? [
								{
									type: "Feature" as const,
									properties: { preview: true },
									geometry: { type: "LineString" as const, coordinates: line },
								},
							]
						: []),
					...(points ?? []).map((pt) => ({
						type: "Feature" as const,
						properties: { start: pt.start },
						geometry: { type: "Point" as const, coordinates: pt.position },
					})),
					...(locationPin && !line?.length && !points?.length
						? [
								{
									type: "Feature" as const,
									properties: { locationPin: true },
									geometry: { type: "Point" as const, coordinates: locationPin },
								},
							]
						: []),
				],
			},
		});
		m.addLayer({
			id,
			source: id,
			type: "line",
			filter: ["==", "$type", "LineString"],
			paint: {
				"line-color": ["case", ["has", "preview"], "#ef6c35", "#927347"],
				"line-width": ["case", ["has", "preview"], 5, 1.5],
			},
		});
		m.addLayer({
			id: `${id}-points`,
			source: id,
			type: "circle",
			filter: ["==", "$type", "Point"],
			paint: {
				"circle-radius": ["case", ["has", "locationPin"], 8, 6],
				"circle-color": [
					"case",
					["has", "locationPin"],
					"#2563eb",
					["==", ["get", "start"], true],
					"#15803d",
					"#7e22ce",
				],
				"circle-stroke-width": 2,
				"circle-stroke-color": "white",
			},
		});
		return () => {
			if (m.getLayer(`${id}-points`)) m.removeLayer(`${id}-points`);
			if (m.getLayer(id)) m.removeLayer(id);
			if (m.getSource(id)) m.removeSource(id);
		};
	}, [map.map, map.mapReady, destination]);
	const preview = useMemo<GeoJsonLineString | undefined>(
		() =>
			!value.coordinates.length && destination?.line && destination.line.length >= 2
				? { type: "LineString", coordinates: destination.line }
				: undefined,
		[value.coordinates.length, destination?.line]
	);
	const displayedLine = preview ?? value;
	const safety = useRouteSafety(
		drawing.blocked ? EMPTY_GEOMETRY : displayedLine,
		preview ? destination?.routeId : routeId
	);
	const spatialIncidents = useMemo(() => {
		const official = safety.data?.spatialIncidents ?? [];
		return [
			...new Map(
				[
					...(mappedRestrictions ?? []),
					...(destination?.spatialIncidents ?? discoveryIncidents ?? []),
					...official,
				].map((i) => [i.id, i])
			).values(),
		];
	}, [
		destination?.spatialIncidents,
		discoveryIncidents,
		mappedRestrictions,
		safety.data?.spatialIncidents,
	]);
	const hasUnresolvedIncident = spatialIncidents.some(
		(i) =>
			i.precision === "UNRESOLVED" &&
			i.geometryRole !== "GEOGRAPHIC_ADVISORY" &&
			i.category !== "COMMERCIAL" &&
			i.applicability !== "NO_INTERSECTION"
	);
	const analyzedFeatures = useMemo(
		() => excludeSafetyFeatures(safety.data?.features, verifiedIds),
		[safety.data?.features, verifiedIds]
	);
	const details = useSafetyMapLayers(
		map.map,
		map.mapReady && !map.fallback,
		analyzedFeatures,
		false
	);
	return (
		<section className="rounded-2xl border border-[#e0ebe0] bg-white p-5 shadow-sm">
			<SpatialIncidentLayer
				markerPopup
				map={map.map}
				ready={map.mapReady && !map.fallback}
				incidents={spatialIncidents}
				alternative={destination?.alternativeLine}
			/>
			{map.fallback && spatialIncidents.length > 0 && (
				<details className="my-2 text-sm">
					<summary>Cảnh báo tuyến · bản đồ chưa khả dụng</summary>
					{spatialIncidents.map((i) => (
						<p key={i.id}>
							{i.reason}{" "}
							{i.sourceUrl.startsWith("https://") && (
								<a
									className="underline"
									href={i.sourceUrl}
									target="_blank"
									rel="noopener noreferrer"
								>
									Nguồn
								</a>
							)}
						</p>
					))}
				</details>
			)}
			{!map.fallback && details.feature && (
				<SafetyDetailsModal {...details} feature={details.feature} />
			)}
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h2 className="font-extrabold text-[#10221b]">
						{preview ? "Xem trước tuyến đường" : "Vẽ tuyến đường"}
					</h2>
				</div>
				<p
					data-testid="preview-length"
					className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800"
				>
					{drawing.blocked
						? "–"
						: `≈ ${approximateLengthMeters(displayedLine.coordinates).toFixed(0)} m`}
					{!preview && ` · ${drawing.waypoints.length} điểm vẽ`}
				</p>
			</div>
			<RouteDrawingControls {...drawing} disabled={disabled} />
			<div
				data-testid="route-map-surface"
				className="relative mt-4 h-96 overflow-hidden rounded-xl border border-[#cbd9ce] bg-[linear-gradient(135deg,#dcebdd,#f7faf5_48%,#cfe3da)]"
			>
				<div ref={map.containerRef} style={{ position: "absolute", inset: 0 }} />
				{!map.fallback && hasUnresolvedIncident && (
					<output className="pointer-events-none absolute left-3 top-3 max-w-[65%] rounded-md border border-amber-200 bg-white/95 px-2.5 py-1.5 text-xs font-medium text-amber-900 shadow-sm">
						Có báo cáo sự cố chưa định vị được trên bản đồ.
					</output>
				)}
				{map.fallback && (
					<RouteGeometryFallback
						value={value}
						waypoints={drawing.waypoints}
						disabled={disabled}
						selected={selected}
						containerRef={map.containerRef}
						onChange={drawing.updateWaypoints}
						onSelect={setSelected}
						onInsert={insertPoint}
					/>
				)}
				{map.fallback && (
					<SafetyMapFallback
						areaClicksEnabled={false}
						data={analyzedFeatures}
						project={([lng, lat]) => [((lng + 180) / 360) * 100, ((90 - lat) / 180) * 100]}
					/>
				)}
				{map.fallback && preview && (
					<svg
						aria-hidden="true"
						viewBox="0 0 100 100"
						preserveAspectRatio="none"
						className="pointer-events-none absolute inset-0 h-full w-full"
					>
						<polyline
							points={preview.coordinates
								.map(([lng, lat]) => `${((lng + 180) / 360) * 100},${((90 - lat) / 180) * 100}`)
								.join(" ")}
							fill="none"
							stroke="#ef6c35"
							strokeWidth="5"
							vectorEffect="non-scaling-stroke"
						/>
					</svg>
				)}
				{safety.data?.eligibility?.findings.some((finding) => finding.code === "IMPASSABLE") && (
					<p
						data-safety-ui
						role="alert"
						className="absolute left-3 top-3 z-20 rounded-lg bg-white/95 px-3 py-2 text-xs font-bold text-red-800"
					>
						Tuyến có đoạn không thể đi qua.
					</p>
				)}
				<VerifiedDangerZonesLayer
					map={map.map}
					ready={map.mapReady}
					fallback={map.fallback}
					bounds={{ west: -180, south: -90, east: 180, north: 90 }}
					project={([lng, lat]) => [((lng + 180) / 360) * 100, ((90 - lat) / 180) * 100]}
					areaClicksEnabled={false}
					onZoneIdsChange={setVerifiedIds}
				/>
				{map.fallback && (
					<span className="absolute top-3 left-3 rounded-lg bg-white/90 px-3 py-2 text-xs font-bold text-amber-800">
						Không tải được bản đồ nền; đang dùng chế độ tọa độ dự phòng.
					</span>
				)}
				<RouteSafetyPanel
					showAccessRestriction={spatialIncidents.some(hasMappedAccessRestriction)}
					data={safety.data}
					sources={safety.sources}
					valid={safety.valid}
					loading={safety.pending || safety.isFetching}
					error={safety.isError && !safety.pending && safety.valid}
					onRetry={() => void safety.refetch()}
				/>
			</div>
			<RouteGeometryToolbar
				waypoints={drawing.waypoints}
				canUndo={drawing.canUndo}
				onUndo={drawing.undo}
				disabled={disabled}
				selected={selected}
				onRemove={drawing.remove}
				onClear={drawing.clear}
				onSelect={setSelected}
			/>
		</section>
	);
}
