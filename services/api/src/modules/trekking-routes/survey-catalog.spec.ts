import { createHash } from "node:crypto";
import { approvedTracks } from "./survey-catalog";
const line = {
	type: "LineString" as const,
	coordinates: [
		[105, 21],
		[105.01, 21],
	] as [number, number][],
};
const raw = Buffer.from(
	JSON.stringify({
		type: "FeatureCollection",
		features: [
			{
				type: "Feature",
				geometry: line,
				properties: {
					name: "Đường ven suối",
					destination: "Đồi Đá",
					source: "Đo đạc thực địa",
					startRef: "Bìa rừng",
					endRef: "Đỉnh đồi",
					surveyedAt: "2024-01-01",
					validUntil: "2027-01-01",
				},
			},
		],
	})
);
const policy = {
	review: "fixture",
	permission: "fixture",
	file: "",
	distribution: "PUBLIC_TREKKING",
	sha256: createHash("sha256").update(raw).digest("hex"),
	validUntil: "2028-01-01",
};
it("pins independently reviewed survey bytes and expiration", () => {
	const now = Date.parse("2026-12-14");
	expect(approvedTracks(raw, policy, now)).toHaveLength(1);
	expect(approvedTracks(raw, policy, Date.parse("2027-03-01"))).toHaveLength(0);
	expect(() => approvedTracks(Buffer.concat([raw, Buffer.from(" ")]), policy, now)).toThrow();
	expect(() => approvedTracks(raw, { ...policy, distribution: "PRIVATE" }, now)).toThrow();
});
