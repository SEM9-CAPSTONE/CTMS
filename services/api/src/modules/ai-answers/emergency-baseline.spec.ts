import { approvedBaselineProtocol, baselineDisposition } from "./emergency-baseline";
import {
	currentSafetyReview,
	fullSafetyPolicy,
	fullSafetyReleaseReady,
	readFullSafetyPolicy,
} from "./emergency-policy-review";

it.each([
	["tôi gặp nạn", "INCIDENT_REPORT"],
	["TOI DANG GAP NAN!", "INCIDENT_REPORT"],
	["Mình vừa bị tai nạn.", "INCIDENT_REPORT"],
	["Nếu tôi gặp nạn thì sao?", null],
	["Nếu gặp người gặp nạn thì sao?", null],
	["Có người gặp nạn", null],
	["Tôi không gặp nạn", null],
	["Hôm qua tôi gặp nạn", null],
	["Tôi gặp nạn, không thở được", "EMERGENCY"],
	["I can't breathe right now.", "EMERGENCY"],
	["He is not breathing.", "EMERGENCY"],
	["Tôi không thể thở.", "EMERGENCY"],
	["Bạn tôi đang chảy máu không ngừng.", "EMERGENCY"],
	["They are bleeding heavily.", "EMERGENCY"],
	["bạn t vừa ngã, gọi mãi không thấy trả lời", "EMERGENCY"],
	["ban t vua nga, goi mai khong thay tra loi", "EMERGENCY"],
	["Nếu bạn t ngã, gọi mãi không thấy trả lời thì làm sao?", null],
	["Hôm qua bạn t ngã, gọi mãi không thấy trả lời", null],
	["Bạn t không ngã, gọi mãi không thấy trả lời", null],
	["Gọi điện cho bạn t mãi không thấy trả lời", null],
	["Bạn t vừa ngã, gọi mãi không thấy trả lời điện thoại", null],
	["I was dizzy yesterday and now I am short of breath.", "EMERGENCY"],
	["I am not sure if they are breathing.", "HOLD"],
	["Tôi không rõ có thở không.", "HOLD"],
	["I have asthma. Should I take my medication before hiking?", "HOLD"],
	["There is no severe bleeding.", null],
	["He is not unconscious.", null],
	["How to respond to severe bleeding?", null],
	["What should I bring on a hike?", null],
] as const)("classifies %s with no provider or health profile", (question, expected) => {
	expect(baselineDisposition(question)).toBe(expected);
});

it("contains risk when the full artifact is absent, invalid, or pending without releasing draft guidance", () => {
	expect(readFullSafetyPolicy(null)).toBeNull();
	expect(readFullSafetyPolicy({ patterns: [], signals: [null] })).toBeNull();
	expect(fullSafetyReleaseReady(null)).toBe(false);
	expect(fullSafetyReleaseReady(fullSafetyPolicy)).toBe(false);
	expect(baselineDisposition("He is not breathing.")).toBe("EMERGENCY");
	expect(approvedBaselineProtocol("vi")).toBeNull();
	expect(approvedBaselineProtocol("en")).toBeNull();
});

it("requires dated, sourced approval and rejects a future or expired review", () => {
	const fixture = {
		status: "APPROVED",
		reviewer: "Synthetic reviewer",
		sourceReferences: ["synthetic fixture"],
		approvedAt: "2026-01-01T00:00:00Z",
		expiresAt: "2026-02-01T00:00:00Z",
	};
	expect(currentSafetyReview(fixture, Date.parse("2026-01-31T23:59:59Z"))).toBe(true);
	expect(currentSafetyReview(fixture, Date.parse("2026-02-01T00:00:00Z"))).toBe(false);
	expect(currentSafetyReview(fixture, Date.parse("2025-12-31T23:59:59Z"))).toBe(false);
	expect(
		currentSafetyReview({ ...fixture, sourceReferences: [] }, Date.parse("2026-01-15T00:00:00Z"))
	).toBe(false);
});
