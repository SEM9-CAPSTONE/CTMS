// Only adapters with documented permission may produce evidence for evaluation.
export interface ItinerarySource {
	permissionRef: string;
	find(label: string, signal: AbortSignal): Promise<ItineraryEvidence[]>;
}
type Vertex = { node: string; level: string; position: [number, number] };
export type ItineraryEvidence = {
	name: string;
	sourceUrl: string;
	checkedAt: string;
	reuseAllowed: boolean;
	start?: Vertex;
	finish?: Vertex;
	complete: boolean;
	edges: {
		from: Vertex;
		to: Vertex;
		foot: "yes" | "permit" | "no" | "unknown";
		barrier: boolean;
		conditional: boolean;
	}[];
};
export function inspectItinerary(e: ItineraryEvidence) {
	const same = (a: Vertex, b: Vertex) =>
		Boolean(
			a.node &&
				a.node === b.node &&
				a.level &&
				a.level === b.level &&
				a.position.every((x, i) => Number.isFinite(x) && x === b.position[i])
		);
	const first = e.start;
	const last = e.finish;
	if (
		!e.reuseAllowed ||
		!e.complete ||
		!first ||
		!last ||
		!e.edges.length ||
		!e.edges.every((edge, i) => same(i ? e.edges[i - 1].to : first, edge.from)) ||
		!same(e.edges[e.edges.length - 1].to, last)
	)
		return "INSUFFICIENT_ROUTE_DATA";
	if (e.edges.some((x) => x.foot !== "yes" || x.barrier || x.conditional))
		return "ACCESS_RESTRICTED";
	return "REQUIRES_SPATIAL_VALIDATION";
}
export interface DetourSource {
	avoid(
		candidate: ItineraryEvidence,
		restrictionRevisions: string[],
		signal: AbortSignal
	): Promise<ItineraryEvidence | null>;
}
