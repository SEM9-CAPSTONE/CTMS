import { describe, expect, it } from "vitest";
import { displayAuditSnapshot } from "./audit-display";

describe("displayAuditSnapshot health privacy redaction", () => {
	it("redacts sensitive health and emergency contact fields while keeping non-sensitive metadata", () => {
		const output = displayAuditSnapshot({
			id: "11111111-1111-4111-8111-111111111111",
			bloodType: "O+",
			allergies: [{ name: "Đậu phộng", severity: "HIGH" }],
			medicalConditions: [{ name: "Hen suyễn", medication: "Ventolin" }],
			dietaryRestrictions: "Kiêng hải sản",
			emergencyNotes: "Có ống hít trong balo",
			activityProfile: { comfortableDistanceKm: 8, activityNotes: "Đau khớp gối" },
			emergencyContacts: [{ name: "Trần Thị Lan", phone: "0911111111" }],
			isConsentGranted: true,
			version: 2,
		});

		expect(output).not.toContain("O+");
		expect(output).not.toContain("Đậu phộng");
		expect(output).not.toContain("Hen suyễn");
		expect(output).not.toContain("Ventolin");
		expect(output).not.toContain("Kiêng hải sản");
		expect(output).not.toContain("0911111111");
		expect(output).toContain("[ĐÃ ẨN DỮ LIỆU NHẠY CẢM]");
		expect(output).toContain('"isConsentGranted": true');
		expect(output).toContain('"version": 2');
	});
});
