import { maskSensitiveFields } from "./audit-log-response.dto";

describe("maskSensitiveFields", () => {
	it("masks legacy raw medical and emergency-contact fields in audit snapshots (BR-173)", () => {
		const rawLegacySnapshot = {
			bloodType: "O+",
			physicalFitnessLevel: "INTERMEDIATE",
			dietaryRestrictions: "Kiêng hải sản",
			emergencyNotes: "Mang theo ống hít Ventolin",
			allergies: [{ id: "alg-1", name: "Đậu phộng", severity: "HIGH" }],
			medicalConditions: [{ id: "med-1", name: "Hen suyễn", medication: "Salbutamol" }],
			activityProfile: {
				comfortableDistanceKm: 8,
				activityNotes: "Đau đầu gối khi xuống dốc",
			},
			emergencyContacts: [{ name: "Trần Thị Lan", phone: "+84911111111" }],
			isConsentGranted: true,
			version: 3,
			updatedFields: ["bloodType", "allergies"],
		};

		const masked = maskSensitiveFields(rawLegacySnapshot);

		expect(masked).toMatchObject({
			bloodType: "[MASKED]",
			physicalFitnessLevel: "[MASKED]",
			dietaryRestrictions: "[MASKED]",
			emergencyNotes: "[MASKED]",
			allergies: "[MASKED]",
			medicalConditions: "[MASKED]",
			activityProfile: "[MASKED]",
			emergencyContacts: "[MASKED]",
			isConsentGranted: true,
			version: 3,
			updatedFields: ["bloodType", "allergies"],
		});
		expect(Array.isArray(masked?.updatedFields)).toBe(true);
	});

	it("masks credentials and nested medication/token keys without mutating arrays into objects", () => {
		const result = maskSensitiveFields({
			passwordHash: "secret",
			refresh_token: "rt",
			nested: [{ medication: "Insulin", label: "keep" }],
		});

		expect(result).toEqual({
			passwordHash: "[MASKED]",
			refresh_token: "[MASKED]",
			nested: [{ medication: "[MASKED]", label: "keep" }],
		});
	});
});
