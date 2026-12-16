import { type ItineraryEvidence, inspectItinerary } from "./itinerary-source";
const vertex = (node: string, level = "0") => ({
	node,
	level,
	position: [105, 21] as [number, number],
});
const edge = (a: string, b: string) => ({
	from: vertex(a),
	to: vertex(b),
	foot: "yes" as const,
	barrier: false,
	conditional: false,
});
const path: ItineraryEvidence = {
	name: "Synthetic",
	sourceUrl: "https://example.invalid",
	checkedAt: new Date().toISOString(),
	reuseAllowed: true,
	complete: true,
	start: vertex("a"),
	finish: vertex("c"),
	edges: [edge("a", "b"), edge("b", "c")],
};
it("rejects incomplete, disconnected and grade separated evidence", () => {
	for (const patch of [
		{ edges: [] },
		{ complete: false },
		{ reuseAllowed: false },
		{ edges: [edge("a", "b"), edge("d", "c")] },
		{ edges: [edge("a", "b"), { ...edge("b", "c"), from: vertex("b", "1") }] },
	])
		expect(inspectItinerary({ ...path, ...patch })).toBe("INSUFFICIENT_ROUTE_DATA");
});
it("holds permits, barriers and conditions", () => {
	for (const patch of [{ foot: "permit" as const }, { conditional: true }, { barrier: true }])
		expect(
			inspectItinerary({ ...path, edges: [{ ...path.edges[0], ...patch }, path.edges[1]] })
		).toBe("ACCESS_RESTRICTED");
});
