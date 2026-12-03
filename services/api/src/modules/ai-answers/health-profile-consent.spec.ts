import { ConflictException } from "@nestjs/common";
import type { DataSource } from "typeorm";
import type { HealthProfileRepository } from "../profiles/repositories/health-profile.repository";
import { HealthProfileAdvice, preparationTopic } from "./health-profile-advice";
import { HEALTH_CONSENT_VERSION, HealthProfileConsent } from "./health-profile-consent";

function setup(row?: Record<string, unknown>) {
	const query = jest.fn().mockResolvedValue(row ? [row] : []);
	const manager = { query: jest.fn().mockResolvedValue([{ revision: 2 }]) };
	const transaction = jest.fn(async (work) => work(manager));
	const service = new HealthProfileConsent({ query, transaction } as unknown as DataSource);
	return { service, query, manager, transaction };
}

it("defaults to denied, never authorizes an obsolete version, and scopes reads to owner", async () => {
	const { service, query } = setup();
	expect(await service.read("owner")).toMatchObject({
		granted: false,
		revision: 0,
		externalHealthContextEnabled: false,
	});
	expect(query).toHaveBeenCalledWith(expect.any(String), ["owner"]);
	query.mockResolvedValue([{ version: "old", granted: true, revision: 1 }]);
	expect((await service.read("owner")).granted).toBe(false);
});

it("rejects stale acceptance without writing but always accepts revocation", async () => {
	const { service, transaction, manager } = setup();
	await expect(service.update("owner", true, "old")).rejects.toBeInstanceOf(ConflictException);
	expect(transaction).not.toHaveBeenCalled();
	await service.update("owner", false, "old");
	expect(manager.query).toHaveBeenCalledTimes(2);
	expect(manager.query.mock.calls[0][1]).toEqual(["owner", HEALTH_CONSENT_VERSION, false]);
	expect(manager.query.mock.calls[1][1]).toEqual(["owner", HEALTH_CONSENT_VERSION, false, 2]);
});

it("records explicit acceptance and its audit event in the same transaction", async () => {
	const { service, manager } = setup();
	await service.update("owner", true, HEALTH_CONSENT_VERSION);
	expect(manager.query.mock.calls[0][1]).toEqual(["owner", HEALTH_CONSENT_VERSION, true]);
	expect(manager.query.mock.calls[1][1]).toEqual(["owner", HEALTH_CONSENT_VERSION, true, 2]);
});

function adviceSetup() {
	const read = jest
		.fn()
		.mockResolvedValue({ granted: true, version: HEALTH_CONSENT_VERSION, revision: 1 });
	const findChatPreparationFacts = jest.fn().mockResolvedValue({
		distanceKm: 5,
		walkingMinutes: 60,
		hasConditions: true,
		hasAllergies: true,
		hasDietaryRestrictions: true,
	});
	const advice = new HealthProfileAdvice(
		{ findChatPreparationFacts } as unknown as HealthProfileRepository,
		{ read } as unknown as HealthProfileConsent
	);
	return { advice, read, findChatPreparationFacts };
}

it("does not read health context just because a general question mentions trekking", () => {
	expect(preparationTopic("Có những cung đường trekking nào ở Đà Nẵng?")).toBeUndefined();
	expect(preparationTopic("Trekking là gì?")).toBeUndefined();
	expect(preparationTopic("Mai tôi đi trekking, cần lưu ý gì?")).toEqual({
		activity: true,
		meals: false,
	});
	expect(preparationTopic("Chuẩn bị đồ ăn cho chuyến đi")).toEqual({ activity: true, meals: true });
});

it("never reads health fields without current consent, even when the client requests it", async () => {
	const { advice, read, findChatPreparationFacts } = adviceSetup();
	read.mockResolvedValue({ granted: false, revision: 1 });
	expect(await advice.forPreparation("owner", { activity: true, meals: false }, "vi", 1)).toEqual(
		[]
	);
	expect(findChatPreparationFacts).not.toHaveBeenCalled();
});

it.each([
	{ granted: false, revision: 2 },
	{ granted: true, revision: 3 },
])("discards in-flight advice after revocation, including regrant: %j", async (next) => {
	const { advice, read } = adviceSetup();
	read
		.mockResolvedValueOnce({ granted: true, version: HEALTH_CONSENT_VERSION, revision: 1 })
		.mockResolvedValueOnce(next);
	expect(await advice.forPreparation("owner", { activity: true, meals: false }, "vi", 1)).toEqual(
		[]
	);
});

it("requests only topic-specific facts and returns advice separately from model input", async () => {
	const { advice, findChatPreparationFacts } = adviceSetup();
	const hints = await advice.forPreparation("owner", { activity: false, meals: true }, "vi", 1);
	expect(hints).toHaveLength(1);
	expect(findChatPreparationFacts).toHaveBeenCalledWith(
		"owner",
		{ activity: false, meals: true },
		{ granted: true, version: HEALTH_CONSENT_VERSION, revision: 1 }
	);
});
