import { type IncidentReport, identifyIncident, mergeIncidentReports } from "./incident-discovery";
import { incidentLifecycle } from "./spatial-incident";

const fact = {
	sourceUrl: "https://example.com/road-report",
	eventDate: "2026-12-10",
	incidentType: "landslide",
	affectedRoadOrTrail: "Hill road",
	administrativeArea: "Region",
	location: "Km12+00",
};
const report = (f: IncidentReport["validatedExtractions"]): IncidentReport => ({
	status: "AVAILABLE",
	candidates: [],
	validatedExtractions: f,
});

it("retains the earliest initial report without borrowing dates from another incident", () => {
	const undated = { ...fact, eventDate: null };
	const merged = mergeIncidentReports(
		report([{ ...undated, initialReportDate: "2026-06" }]),
		report([
			{ ...undated, initialReportDate: "2026-09-02" },
			{ ...fact, eventDate: "2025-03-03" },
		])
	);
	expect(merged.validatedExtractions.find((item) => !item.eventDate)?.initialReportDate).toBe(
		"2026-06"
	);
	expect(
		merged.validatedExtractions.find((item) => item.eventDate)?.initialReportDate
	).toBeUndefined();
});

it("preserves separate incidents and observations from one URL", () => {
	const merged = mergeIncidentReports(
		report([fact]),
		report([
			{ ...fact, location: "Km12+900" },
			{ ...fact, eventDate: "2026-12-11" },
		])
	);
	expect(merged.validatedExtractions).toHaveLength(3);
	expect(new Set(merged.validatedExtractions.map((f) => f.incidentId)).size).toBe(3);
});

it("groups exact dated named evidence without merging distinct sources", () => {
	const second = { ...fact, sourceUrl: "https://example.com/other-report" };
	const merged = mergeIncidentReports(report([fact]), report([second]));
	expect(merged.validatedExtractions).toHaveLength(2);
	expect(identifyIncident(second).incidentId).toBe(identifyIncident(fact).incidentId);
	expect(identifyIncident(second).evidenceId).not.toBe(identifyIncident(fact).evidenceId);
});

it("does not merge ambiguous identities solely by location", () => {
	const first = { ...fact, eventDate: null };
	expect(identifyIncident(first).incidentId).not.toBe(
		identifyIncident({ ...first, sourceUrl: "https://example.org/other" }).incidentId
	);
});

it("retains incomplete corridor and an ongoing investigation", () => {
	const area = { ...report([fact]), investigation: { status: "RUNNING" as const } };
	const corridor = {
		...report([]),
		status: "PARTIAL",
		investigation: { status: "FAILED" as const },
	};
	const merged = mergeIncidentReports(area, corridor);
	expect(merged.investigation?.status).toBe("RUNNING");
	expect(merged.status).toBe("PARTIAL");
	expect(merged.validatedExtractions).toHaveLength(1);
});

it("does not interpret retained or expired evidence as recovery", () => {
	const asOf = "2026-12-20";
	expect(
		incidentLifecycle(
			{ ...fact, temporalStatus: "RETAINED_REPORT_REVIEW", currentStatus: "RESOLVED" },
			asOf
		)
	).toBe("UNKNOWN");
	expect(incidentLifecycle({ ...fact, effectiveUntil: "2026-12-19" }, asOf)).toBe("EXPIRED");
	expect(
		incidentLifecycle(
			{ ...fact, currentStatus: "RESOLVED", statusObservedDate: "2026-12-19" },
			asOf
		)
	).toBe("RECOVERED");
	expect(
		incidentLifecycle(
			{ ...fact, currentStatus: "PERSISTING", statusObservedDate: "2026-12-19" },
			asOf
		)
	).toBe("ONGOING");
	expect(incidentLifecycle({ ...fact, temporalStatus: "HISTORICAL_REPORT" }, asOf)).toBe(
		"HISTORICAL"
	);
	expect(incidentLifecycle({ ...fact, eventDate: asOf }, asOf)).toBe("NEWLY_REPORTED");
});
