import {
	type RoadCalibrationAnchor,
	type RouteChainageContext,
	resolveCalibratedRouteChainage,
} from "./route-chainage";

const query = jest.fn().mockResolvedValue([{ valid: true, length: 1040 }]);
const road = "Đường tham chiếu";
const a: RoadCalibrationAnchor = {
	name: "Cổng rừng",
	road,
	meters: 3000,
	sourceUrl: "https://source-a.example/a",
	basis: "EXPLICIT_MARKER",
};
const b: RoadCalibrationAnchor = {
	name: "Trạm quan sát",
	road,
	meters: 4000,
	sourceUrl: "https://source-b.example/b",
	basis: "EXPLICIT_MARKER",
};
const route: RouteChainageContext = {
	source: "MAPTILER",
	from: { name: a.name, position: [105, 21] },
	to: { name: b.name, position: [105.01, 21] },
	geometry: {
		type: "LineString",
		coordinates: [
			[105, 21],
			[105.005, 21],
			[105.01, 21],
		],
	},
};

beforeEach(() => query.mockClear());

it("uses nonzero calibration and multiple source references, not itinerary zero", async () => {
	const result = await resolveCalibratedRouteChainage(
		{ query },
		[route],
		road,
		{ fromMeters: 3500 },
		[a, b]
	);
	expect(result).toMatchObject({
		geometry: { type: "Point", coordinates: [105.005, 21] },
		referenceUrls: [a.sourceUrl, b.sourceUrl],
	});
});

it("resolves a reported range and reversed itinerary consistently", async () => {
	const reverse: RouteChainageContext = {
		...route,
		from: route.to,
		to: route.from,
		geometry: { ...route.geometry, coordinates: [...route.geometry.coordinates].reverse() },
	};
	const result = await resolveCalibratedRouteChainage(
		{ query },
		[route, reverse],
		road,
		{ fromMeters: 3250, toMeters: 3750 },
		[a, b]
	);
	expect(result?.geometry.type).toBe("LineString");
	const coords = result?.geometry.coordinates as number[][];
	expect(coords[0][0]).toBeCloseTo(105.0025, 5);
	expect(coords[coords.length - 1][0]).toBeCloseTo(105.0075, 5);
});

it("does not assume an origin, extrapolate beyond coverage, or use a manually drawn route", async () => {
	for (const [routes, anchors, m] of [
		[[route], [a], 3500],
		[[route], [a, b], 2000],
		[[route], [a, b], 5000],
		[[{ ...route, source: "CTMS" }], [a, b], 3500],
		[[route], [a, { ...b, road: "Đường khác" }], 3500],
	] as [RouteChainageContext[], RoadCalibrationAnchor[], number][]) {
		expect(
			await resolveCalibratedRouteChainage({ query }, routes, road, { fromMeters: m }, anchors)
		).toBeUndefined();
	}
	expect(query).not.toHaveBeenCalled();
});

it("rejects conflicting source offsets and inconsistent route length", async () => {
	expect(
		await resolveCalibratedRouteChainage({ query }, [route], road, { fromMeters: 3500 }, [
			a,
			b,
			{ ...a, meters: 3100 },
		])
	).toBeUndefined();
	query.mockResolvedValueOnce([{ valid: true, length: 2000 }]);
	expect(
		await resolveCalibratedRouteChainage({ query }, [route], road, { fromMeters: 3500 }, [a, b])
	).toBeUndefined();
});

it("rejects alternate alignments with conflicting inferred positions", async () => {
	const alternate: RouteChainageContext = {
		...route,
		geometry: {
			...route.geometry,
			coordinates: [
				[105, 21],
				[105.005, 21.001],
				[105.01, 21],
			],
		},
	};
	expect(
		await resolveCalibratedRouteChainage(
			{ query },
			[route, alternate],
			road,
			{ fromMeters: 3500 },
			[a, b]
		)
	).toBeUndefined();
});

it("requires the documented start and end length estimate to come from the same source", async () => {
	const start = { ...a, basis: "DOCUMENTED_ENDPOINT_LENGTH" as const };
	const end = { ...b, basis: "DOCUMENTED_ENDPOINT_LENGTH" as const };
	expect(
		await resolveCalibratedRouteChainage({ query }, [route], road, { fromMeters: 3500 }, [
			start,
			end,
		])
	).toBeUndefined();
	expect(
		await resolveCalibratedRouteChainage({ query }, [route], road, { fromMeters: 3500 }, [
			start,
			{ ...end, sourceUrl: start.sourceUrl },
		])
	).toBeDefined();
});
