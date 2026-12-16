import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect } from "react";
import type { GeoJsonLineString } from "../../trekking-routes/types";
import type { RouteSafetyResult } from "../types";

export function EligibilityLayer({
	map,
	ready,
	line,
	result,
}: {
	map: MapLibreMap | null;
	ready: boolean;
	line: GeoJsonLineString;
	result?: RouteSafetyResult["eligibility"];
}) {
	useEffect(() => {
		if (!ready || !map || !result || !map.isStyleLoaded()) return;
		const key = "ctms-eligibility-edges";
		const features = result.findings.flatMap((f) =>
			f.first && f.last && ["NO_PATH_PROOF", "WATER_CROSSING", "IMPASSABLE"].includes(f.code)
				? [
						{
							type: "Feature" as const,
							properties: { code: f.code },
							geometry: {
								type: "LineString" as const,
								coordinates: line.coordinates.slice(f.first - 1, f.last + 1),
							},
						},
					]
				: []
		);
		if (!features.length || map.getSource(key)) return;
		map.addSource(key, { type: "geojson", data: { type: "FeatureCollection", features } });
		map.addLayer({
			id: key,
			type: "line",
			source: key,
			paint: {
				"line-color": [
					"match",
					["get", "code"],
					"IMPASSABLE",
					"#b91c1c",
					"WATER_CROSSING",
					"#9333ea",
					"#d97706",
				],
				"line-width": 6,
				"line-dasharray": [1, 2],
			},
		});
		return () => {
			if (map.getLayer(key)) map.removeLayer(key);
			if (map.getSource(key)) map.removeSource(key);
		};
	}, [map, ready, line, result]);
	return null;
}
