import {
	type FieldExternalIncident,
	type FieldObservationRecord,
	readRouteFieldReconciliation,
	reconcileRouteFieldObservations,
} from "./field-incident-reconciliation";

const now = Date.parse("2026-12-20T04:00:00Z");
const a: FieldExternalIncident = {
	sourceUrl: "https://example.org/one",
	incidentId: "external-one",
	eventDate: "2026-12-20",
	location: "Km12",
	affectedRoadOrTrail: "Đường Ánh Sao",
	administrativeArea: "Nam Sơn",
	incidentType: "sạt lở",
};
const row: FieldObservationRecord = {
	evidenceId: "private-report-one",
	category: "slippery_or_landslide",
	description: "Sạt lở Km12, Đường Ánh Sao tại Nam Sơn.",
	observedAt: "2026-12-19T20:05:00Z",
	locationStatus: "fresh",
	accuracyMeters: 10,
	photoAvailable: true,
	status: "open",
	verifiedZoneReference: null,
};
const reconcile = (facts: FieldExternalIncident[], rows: FieldObservationRecord[]) =>
	reconcileRouteFieldObservations(facts, rows, now);

describe("field observations and external incident reconciliation", () => {
	it("matches the same Vietnam calendar day, exact road, administrative name and milestone", () => {
		expect(reconcile([a], [row])).toEqual([
			expect.objectContaining({
				incidentId: "external-one",
				sourceUrl: a.sourceUrl,
				matchedCount: 1,
				freshCount: 1,
				freshGpsCount: 1,
				photoCount: 1,
				lifecycle: "REPORTED",
				verificationStatus: "FIELD_OBSERVATION",
				relationship: "CANDIDATE_IDENTITY_MATCH",
			}),
		]);
	});

	it.each([
		"Km12+900, Đường Ánh Sao tại Nam Sơn.",
		"Km12, Km12+900, Đường Ánh Sao tại Nam Sơn.",
		"Km12, Đường Ánh Sao tại Nam Sơn Tây.",
		"Km12, đường khác tại Nam Sơn.",
		"Km12, Đường Ánh Sao.",
		"Đường Ánh Sao tại Nam Sơn.",
	])("rejects incomplete, different or ambiguous text: %s", (description) => {
		// Partial administrative names can be ambiguous, handled independently below.
		if (description.includes("Nam Sơn Tây")) {
			// Extra direction can be part of text rather than a different admin; require an independent
			// competing identity to model the ambiguity, not language-specific suffixes.
			expect(
				reconcile([a, { ...a, administrativeArea: "Nam Sơn Tây" }], [{ ...row, description }])
			).toEqual([]);
		} else {
			expect(reconcile([a], [{ ...row, description }])).toEqual([]);
		}
	});

	it("does not match identical GPS-only/missing spatial names or another event day", () => {
		expect(reconcile([a], [{ ...row, description: "Sạt lở ở đây" }])).toEqual([]);
		expect(reconcile([{ ...a, eventDate: "2026-12-19" }], [row])).toEqual([]);
		expect(reconcile([{ ...a, eventDate: "2026-02-30" }], [row])).toEqual([]);
		expect(reconcile([{ ...a, eventDate: null }], [row])).toEqual([]);
		expect(reconcile([{ ...a, affectedRoadOrTrail: null }], [row])).toEqual([]);
	});
	it("matches exact named landmarks conservatively and not a second location of the same event", () => {
		const fact = { ...a, location: "Cầu Mây" };
		const report = { ...row, description: "Sạt lở tại Cầu Mây, Đường Ánh Sao, Nam Sơn" };
		expect(reconcile([fact], [report])[0].matchedCount).toBe(1);
		expect(reconcile([fact, { ...fact, location: "Cầu" }], [report])).toEqual([]);
		expect(reconcile([fact], [{ ...report, description: `${report.description} Km12` }])).toEqual(
			[]
		);
	});
	it("preserves source plurality and deduplicates an offline replay by report ID", () => {
		const second = { ...row, evidenceId: "private-two", status: "closed" };
		const results = reconcile(
			[a, { ...a, sourceUrl: "https://example.org/two" }],
			[row, row, second]
		);
		expect(results).toHaveLength(1);
		expect(results[0]).toEqual(
			expect.objectContaining({
				sourceUrls: [a.sourceUrl, "https://example.org/two"],
				matchedCount: 2,
			})
		);
		expect(JSON.stringify(results)).not.toContain("private");
		expect(JSON.stringify(results)).not.toContain(row.description);
		expect(JSON.stringify(results)).not.toContain("geometry");
	});
	it("records conflicts without selecting one incident ID", () => {
		const result = reconcile([a, { ...a, incidentId: "different" }], [row])[0];
		expect(result.lifecycle).toBe("CONFLICTING");
		expect(result.incidentId).toBeUndefined();
	});
	it("retains conflicting ongoing and reopening claims without asserting a reopened road", () => {
		const recovery = { ...row, evidenceId: "two", description: `Đã khắc phục ${row.description}` };
		const ongoing = { ...row, description: `Vẫn bị ${row.description}` };
		const result = reconcile([a], [ongoing, recovery])[0];
		expect(result.lifecycle).toBe("CONFLICTING");
		expect(result.reportedRecoveryCount).toBe(1);
		expect(reconcile([a], [recovery])[0].lifecycle).toBe("UNKNOWN");
	});
	it("retains the actual approved-zone references independently and does not interpret closure of handling", () => {
		const result = reconcile(
			[a],
			[{ ...row, status: "resolved", verifiedZoneReference: "published-zone" }]
		)[0];
		expect(result.lifecycle).toBe("UNKNOWN");
		expect(result.verificationStatus).toBe("ADMIN_ZONE_REFERENCE");
		expect(result.verifiedZoneReferences).toEqual(["published-zone"]);
		expect(result).not.toHaveProperty("geometry");
		expect(result).not.toHaveProperty("effect");
	});
	it("never upgrades inaccurate, stale, missing or private GPS to incident coordinates", () => {
		const result = reconcile(
			[a],
			[
				{ ...row, evidenceId: "low", accuracyMeters: 700 },
				{ ...row, evidenceId: "stale", locationStatus: "stale" },
				{ ...row, evidenceId: "unknown", accuracyMeters: null },
			]
		)[0];
		expect(result.freshCount).toBe(3);
		expect(result.freshGpsCount).toBe(1);
		expect(result.gpsAccuracyRangeMeters).toEqual([700, 700]);
		expect(result).not.toHaveProperty("geometry");
		expect(result).not.toHaveProperty("blockedGeometry");
	});
	it("excludes unrelated and non-physical categories", () => {
		expect(reconcile([a], [{ ...row, category: "injury" }])).toEqual([]);
		expect(reconcile([{ ...a, incidentType: null, physicalCondition: null }], [row])).toEqual([]);
	});
	it("marks old observations as not fresh rather than recovered", () => {
		const old = reconcileRouteFieldObservations([a], [row], now + 2 * 86400000)[0];
		expect(old.freshCount).toBe(0);
		expect(old.lifecycle).toBe("UNKNOWN");
	});
	it("queries only an authorized route's observation records and approved snapshots", async () => {
		const db = { query: jest.fn().mockResolvedValue([]) };
		expect(await readRouteFieldReconciliation(db, "route", [a], "owner")).toEqual([]);
		const [sql, params] = db.query.mock.calls[0];
		expect(params).toEqual(["route", "owner"]);
		expect(sql).toContain("t.host_id=r.host_id");
		expect(sql).toContain("r.host_id=$2");
		expect(sql).toContain("verified_zones");
		expect(sql).toContain("p.incident_id IS NULL");
		expect(sql).not.toContain("media_url");
		expect(sql).not.toContain("i.location,");
	});
});
