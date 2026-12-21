import type { MapLayerMouseEvent, Map as MapLibreMap, Marker } from "maplibre-gl";
import { useEffect, useState } from "react";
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
					kind:
						i.category === "INFORMATION" && i.geometryRole === "REFERENCE_COVERAGE"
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
export function SpatialIncidentLayer({
	map,
	ready,
	incidents,
	alternative,
}: {
	map: MapLibreMap | null;
	ready: boolean;
	incidents: SpatialIncident[];
	alternative?: XY[];
}) {
	const [selected, setSelected] = useState<string>();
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
				["in", ["get", "kind"], ["literal", ["hazard", "reference"]]],
			],
			paint: {
				"fill-color": "#f5b62d",
				"fill-opacity": ["case", ["==", ["get", "approximate"], true], 0.08, 0.25],
				"fill-outline-color": "#d97706",
			},
		});
		map.addLayer({
			id: layers[1],
			type: "line",
			source: id,
			filter: [
				"all",
				["==", ["geometry-type"], "LineString"],
				["==", ["get", "kind"], "hazard"],
				["!=", ["get", "approximate"], true],
			],
			paint: { "line-color": "#d97706", "line-width": 5 },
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
				setSelected(featureId);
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
					if (f.geometry.type !== "Point" || f.properties?.kind !== "hazard") continue;
					const incident = incidents.find((i) => i.id === f.properties?.id);
					if (!incident) continue;
					const el = document.createElement("button");
					el.type = "button";
					el.dataset.safetyUi = "";
					el.className = "flex size-11 items-center justify-center bg-transparent";
					el.ariaLabel = `${category[incident.category]}${approximate(incident) ? " - vị trí ước tính" : ""}`;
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
						setSelected(incident.id);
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
		(i) => i.id === selected && i.geometry && i.applicability !== "NO_INTERSECTION"
	);
	if (!incident || !ready) return null;
	return (
		<aside
			className="my-2 rounded-lg border border-amber-200 bg-white p-3 text-sm"
			aria-label="Chi tiết sự cố"
		>
			<div className="flex justify-between gap-3">
				<strong>{category[incident.category]}</strong>
				<button type="button" onClick={() => setSelected(undefined)}>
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
						: "Mốc đường đã được định vị trên bản đồ; vị trí và hiện trạng sự cố chưa được xác minh."
					: incident.precision === "ESTIMATED_POINT"
						? incident.accuracyKind === "ORIGIN_CHAINAGE"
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
