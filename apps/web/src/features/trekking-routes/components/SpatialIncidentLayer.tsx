import { AlertTriangle, Ban, ShieldAlert } from "lucide-react";
import type { MapLayerMouseEvent, Map as MapLibreMap, Marker } from "maplibre-gl";
import { useEffect, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSafetySymbol } from "../../route-safety/create-safety-symbol";
import type { IncidentGeometry, SpatialIncident } from "../../route-safety/types";

type XY = [number, number];
type Feature = {
	type: "Feature";
	geometry: IncidentGeometry;
	properties: { id?: string; kind: string; approximate?: boolean };
};
type FeatureCollection = { type: "FeatureCollection"; features: Feature[] };
const approximate = (i: SpatialIncident) =>
	["ESTIMATED_POINT", "APPROXIMATE_SEGMENT", "APPROXIMATE_AREA"].includes(i.precision) ||
	i.geometryRole === "REFERENCE_COVERAGE" ||
	i.geometryRole === "GEOGRAPHIC_ADVISORY";
export const hasMappedAccessRestriction = (i: SpatialIncident) =>
	!!i.geometry &&
	!approximate(i) &&
	i.precision.startsWith("VERIFIED_") &&
	i.verificationStatus !== "UNVERIFIED" &&
	i.applicability !== "NO_INTERSECTION" &&
	(i.category === "PEDESTRIAN" || i.category === "COMMERCIAL") &&
	(i.effect === "BLOCKED" || i.effect === "RESTRICTED");

export function spatialIncidentFeatures(
	incidents: SpatialIncident[],
	alternative?: XY[]
): FeatureCollection {
	const features: Feature[] = [];
	for (const i of incidents) {
		if (
			i.precision === "UNRESOLVED" ||
			i.applicability === "NO_INTERSECTION" ||
			(i.category === "INFORMATION" && i.precision === "APPROXIMATE_AREA")
		)
			continue;
		if (i.geometry)
			features.push({
				type: "Feature",
				geometry: i.geometry,
				properties: {
					id: i.id,
					kind: hasMappedAccessRestriction(i)
						? "access"
						: i.category === "INFORMATION" && i.geometryRole === "REFERENCE_COVERAGE"
							? "reference"
							: "hazard",
					approximate: approximate(i),
				},
			});
		if (i.uncertaintyGeometry)
			features.push({
				type: "Feature",
				geometry: i.uncertaintyGeometry,
				properties: { id: i.id, kind: "reference", approximate: true },
			});
		if (
			i.blockedGeometry &&
			!approximate(i) &&
			i.effect === "BLOCKED" &&
			i.applicability === "CONFIRMED_INTERSECTION" &&
			(i.category === "PHYSICAL" || i.category === "PEDESTRIAN")
		)
			features.push({
				type: "Feature",
				geometry: i.blockedGeometry,
				properties: { id: i.id, kind: "blocked" },
			});
	}
	if (alternative && alternative.length >= 2)
		features.push({
			type: "Feature",
			geometry: { type: "LineString", coordinates: alternative },
			properties: { kind: "alternative" },
		});
	return { type: "FeatureCollection", features };
}
const category = {
	PHYSICAL: "Sự cố vật lý",
	PEDESTRIAN: "Hạn chế đi bộ",
	COMMERCIAL: "Hạn chế thương mại",
	INFORMATION: "Thông tin sự cố",
};

export function incidentPopupDetails(incident: SpatialIncident) {
	const coordinates =
		incident.geometry?.type === "Point" ? incident.geometry.coordinates : undefined;
	const location =
		incident.locationLabel?.trim() ||
		coordinates?.map((coordinate) => coordinate.toFixed(6)).join(", ");
	return {
		title:
			incident.title?.trim() ||
			(hasMappedAccessRestriction(incident)
				? incident.effect === "BLOCKED"
					? incident.category === "COMMERCIAL"
						? "Cấm tổ chức tour"
						: "Cấm tiếp cận"
					: "Hạn chế tiếp cận"
				: undefined) ||
			(incident.category === "PHYSICAL" ? "Chưa xác định loại sự cố" : category[incident.category]),
		location: location
			? `${location}${approximate(incident) ? " (ước tính)" : ""}`
			: "Chưa xác định",
	};
}

export function SpatialIncidentLayer({
	map,
	ready,
	incidents,
	alternative,
	markerPopup = false,
}: {
	map: MapLibreMap | null;
	ready: boolean;
	incidents: SpatialIncident[];
	alternative?: XY[];
	markerPopup?: boolean;
}) {
	const [selection, setSelection] = useState<{ id: string; anchor?: XY }>();
	useEffect(() => {
		if (!map || !ready) return;
		const data = spatialIncidentFeatures(incidents, alternative);
		if (!data.features.length) return;
		const id = "route-spatial-incidents";
		const layers = [
			`${id}-area`,
			`${id}-line`,
			`${id}-uncertainty`,
			`${id}-blocked`,
			`${id}-alternative`,
		];
		map.addSource(id, { type: "geojson", data });
		map.addLayer({
			id: layers[0],
			type: "fill",
			source: id,
			filter: [
				"all",
				["==", ["geometry-type"], "Polygon"],
				["in", ["get", "kind"], ["literal", ["hazard", "reference", "access"]]],
			],
			paint: {
				"fill-color": ["case", ["==", ["get", "kind"], "access"], "#8b5cf6", "#f5b62d"],
				"fill-opacity": ["case", ["==", ["get", "approximate"], true], 0.08, 0.25],
				"fill-outline-color": ["case", ["==", ["get", "kind"], "access"], "#6d28d9", "#d97706"],
			},
		});
		map.addLayer({
			id: layers[1],
			type: "line",
			source: id,
			filter: [
				"all",
				["==", ["geometry-type"], "LineString"],
				["in", ["get", "kind"], ["literal", ["hazard", "access"]]],
				["!=", ["get", "approximate"], true],
			],
			paint: {
				"line-color": ["case", ["==", ["get", "kind"], "access"], "#6d28d9", "#d97706"],
				"line-width": 5,
			},
		});
		map.addLayer({
			id: layers[2],
			type: "line",
			source: id,
			filter: [
				"all",
				["==", ["geometry-type"], "LineString"],
				[
					"any",
					["==", ["get", "kind"], "reference"],
					["all", ["==", ["get", "kind"], "hazard"], ["==", ["get", "approximate"], true]],
				],
			],
			paint: {
				"line-color": "#d97706",
				"line-width": 6,
				"line-opacity": 0.65,
				"line-dasharray": [2, 1.5],
			},
		});
		map.addLayer({
			id: layers[3],
			type: "line",
			source: id,
			filter: ["==", ["get", "kind"], "blocked"],
			paint: { "line-color": "#dc2626", "line-width": 7 },
		});
		map.addLayer({
			id: layers[4],
			type: "line",
			source: id,
			filter: ["==", ["get", "kind"], "alternative"],
			paint: { "line-color": "#15803d", "line-width": 5, "line-dasharray": [2, 1] },
		});
		const select = (e: MapLayerMouseEvent) => {
			const featureId = e.features?.[0]?.properties?.id;
			if (typeof featureId === "string") {
				e.originalEvent.stopPropagation();
				setSelection({ id: featureId, anchor: [e.lngLat.lng, e.lngLat.lat] });
			}
		};
		const clickable = layers.slice(0, 4);
		for (const layer of clickable) map.on("click", layer, select);
		let disposed = false;
		const markers: Marker[] = [];
		void import("../../../core/maps/maplibre")
			.then(({ Marker: MapMarker }) => {
				if (disposed) return;
				for (const f of data.features) {
					if (f.geometry.type !== "Point" || !["hazard", "access"].includes(f.properties.kind))
						continue;
					const incident = incidents.find((i) => i.id === f.properties?.id);
					if (!incident) continue;
					const el = document.createElement("button");
					el.type = "button";
					el.dataset.safetyUi = "";
					el.className = "flex size-11 items-center justify-center bg-transparent";
					el.ariaLabel = `${category[incident.category]}${approximate(incident) ? " - vị trí ước tính" : ""}`;
					if (f.properties.kind === "access") {
						el.ariaLabel = incidentPopupDetails(incident).title;
						el.innerHTML = renderToStaticMarkup(
							<span className="rounded-full bg-white p-1 text-violet-800 shadow">
								{incident.effect === "BLOCKED" ? <Ban size={20} /> : <ShieldAlert size={20} />}
							</span>
						);
					} else
						el.append(
							createSafetySymbol(
								"hazard",
								incident.effect === "BLOCKED" &&
									incident.applicability === "CONFIRMED_INTERSECTION" &&
									!approximate(incident) &&
									incident.category !== "COMMERCIAL"
									? "#dc2626"
									: "#ffcc00",
								approximate(incident)
							)
						);
					el.onpointerdown = (e) => e.stopPropagation();
					el.onclick = (e) => {
						e.stopPropagation();
						setSelection({ id: incident.id, anchor: f.geometry.coordinates as XY });
					};
					markers.push(
						new MapMarker({ element: el, anchor: "center" })
							.setLngLat(f.geometry.coordinates as XY)
							.addTo(map)
					);
				}
			})
			.catch(() => undefined);
		return () => {
			disposed = true;
			for (const marker of markers) marker.remove();
			for (const layer of clickable) map.off("click", layer, select);
			for (const layer of layers.slice().reverse()) if (map.getLayer(layer)) map.removeLayer(layer);
			if (map.getSource(id)) map.removeSource(id);
		};
	}, [map, ready, incidents, alternative]);
	const incident = incidents.find(
		(i) => i.id === selection?.id && i.geometry && i.applicability !== "NO_INTERSECTION"
	);
	useEffect(() => {
		if (!markerPopup || !map || !ready || !incident || !selection?.anchor) return;
		const anchor = selection.anchor;
		const { title, location } = incidentPopupDetails(incident);
		let dispose: (() => void) | undefined;
		let cancelled = false;
		void import("../../../core/maps/maplibre")
			.then(({ Popup }) => {
				if (cancelled) return;
				const content = document.createElement("div");
				content.dataset.safetyUi = "";
				content.innerHTML = renderToStaticMarkup(
					<div className="grid gap-2.5 text-sm leading-snug text-slate-600">
						<div className="flex items-start gap-2 pr-6 text-base font-bold text-emerald-950">
							{hasMappedAccessRestriction(incident) && incident.effect === "BLOCKED" ? (
								<Ban className="mt-0.5 size-4 shrink-0 text-violet-800" aria-hidden="true" />
							) : (
								<AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
							)}
							<span>{title}</span>
						</div>
						<p>
							<strong>Vị trí:</strong> {location}
						</p>
					</div>
				);
				const popup = new Popup({
					closeOnClick: true,
					focusAfterOpen: false,
					offset: 16,
					maxWidth: "340px",
					className:
						"ctms-incident-popup [&_.maplibregl-popup-content]:rounded-xl [&_.maplibregl-popup-content]:p-4 [&_.maplibregl-popup-content]:shadow-lg [&_.maplibregl-popup-close-button]:size-8 [&_.maplibregl-popup-close-button]:text-xl",
				})
					.setLngLat(anchor)
					.setDOMContent(content)
					.addTo(map);
				const resize = () => {
					const width = Math.min(340, Math.max(120, map.getContainer().clientWidth - 32));
					content.style.width = `${width - 32}px`;
					popup.setMaxWidth(`${width}px`);
				};
				resize();
				map.on("resize", resize);
				const popupElement = popup.getElement();
				popupElement.querySelector("button")?.setAttribute("aria-label", "Đóng");
				const close = () => setSelection(undefined);
				popup.on("close", close);
				const dismissOutside = (event: PointerEvent) => {
					if (event.target instanceof Node && !map.getContainer().contains(event.target))
						popup.remove();
				};
				document.addEventListener("pointerdown", dismissOutside);
				dispose = () => {
					document.removeEventListener("pointerdown", dismissOutside);
					map.off("resize", resize);
					popup.off("close", close);
					popup.remove();
				};
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
			dispose?.();
		};
	}, [incident, map, markerPopup, ready, selection]);
	if (markerPopup) return null;
	if (!incident || !ready) return null;
	return (
		<aside
			className="my-2 rounded-lg border border-amber-200 bg-white p-3 text-sm"
			aria-label="Chi tiết sự cố"
		>
			<div className="flex justify-between gap-3">
				<strong>{category[incident.category]}</strong>
				<button type="button" onClick={() => setSelection(undefined)}>
					Đóng
				</button>
			</div>
			<p>{incident.reason}</p>
			{incident.reportedStatus === "RESOLVED" && (
				<p>Nguồn ghi nhận đã khắc phục hoặc mở lại; chưa xác minh hiện trạng.</p>
			)}
			{incident.eventDate && <p>Ngày xảy ra theo nguồn: {incident.eventDate}</p>}
			{["HISTORICAL_REPORT", "EXPIRED_REPORT_REVIEW", "RETAINED_REPORT_REVIEW"].includes(
				incident.temporalStatus ?? ""
			) && <p>Thông tin cũ hoặc cần kiểm tra lại hiện trạng.</p>}
			<p>
				{incident.verificationStatus === "UNVERIFIED" &&
				incident.geometryRole === "REFERENCE_COVERAGE" &&
				incident.id.startsWith("search-reference:")
					? incident.category === "INFORMATION"
						? "Đường tham chiếu, không phải vùng sạt lở được xác định."
						: incident.accuracyKind === "SEARCH_CALIBRATED_CHAINAGE"
							? "Vị trí ước tính từ thông tin tìm kiếm và hình học tuyến; chưa xác minh sự cố."
							: "Mốc đường đã được định vị trên bản đồ; vị trí và hiện trạng sự cố chưa được xác minh."
					: incident.precision === "ESTIMATED_POINT"
						? incident.accuracyKind === "ROUTE_CALIBRATED_CHAINAGE"
							? "Vị trí ước tính theo mốc lý trình và hình học tuyến tham chiếu; không phải tọa độ sự cố đã xác minh."
							: incident.accuracyKind === "ORIGIN_CHAINAGE"
								? "Vị trí ước tính theo khoảng cách từ Km0 trên đường đã xác định; chưa biết sai số."
								: "Vị trí ước tính theo các mốc lý trình; đoạn nét đứt là phạm vi tham chiếu, không phải khu vực sạt lở."
						: incident.precision === "APPROXIMATE_SEGMENT"
							? "Đoạn đường tham chiếu theo các mốc lý trình; chưa xác định chính xác phạm vi sự cố."
							: incident.precision === "APPROXIMATE_AREA"
								? incident.category === "INFORMATION"
									? "Khu vực tra cứu, chưa xác định vị trí sự cố"
									: "Phạm vi tham khảo"
								: incident.effect === "UNVERIFIED"
									? "Vị trí có căn cứ; hiện trạng chưa xác minh"
									: incident.applicability === "CONFIRMED_INTERSECTION"
										? "Vị trí giao với tuyến đã xác định"
										: "Cần xác minh phạm vi áp dụng"}
			</p>
			{incident.sourceUrl.startsWith("https://") && (
				<a
					className="underline"
					href={incident.sourceUrl}
					target="_blank"
					rel="noopener noreferrer"
				>
					Nguồn sự cố
				</a>
			)}
			{incident.referenceUrl?.startsWith("https://") && (
				<a
					className="ml-3 underline"
					href={incident.referenceUrl}
					target="_blank"
					rel="noopener noreferrer"
				>
					Nguồn vị trí
				</a>
			)}
			{incident.referenceUrls
				?.filter(
					(url) =>
						url !== incident.referenceUrl &&
						url !== incident.sourceUrl &&
						url.startsWith("https://")
				)
				.map((url, index) => (
					<a
						key={url}
						className="ml-3 underline"
						href={url}
						target="_blank"
						rel="noopener noreferrer"
					>
						Mốc tham chiếu {index + 2}
					</a>
				))}
		</aside>
	);
}
