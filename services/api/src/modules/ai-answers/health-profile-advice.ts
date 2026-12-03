import { Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { HealthProfileRepository } from "../profiles/repositories/health-profile.repository";
// biome-ignore lint/style/useImportType: Nest injection
import { HealthProfileConsent } from "./health-profile-consent";

const activityPattern =
	/\b(?:trekk?ing|hik(?:e|ing)|leo nui|di rung|di bo|cung duong|the luc|van dong|walking)\b/u;
const preparationPattern =
	/\b(?:chuan bi|len ke hoach|prepare|preparing|pack(?:ing)?|plan(?:ning)?)\b.{0,60}\b(?:chuyen di|cam trai|camping|trip)\b/u;
const mealPattern =
	/\b(?:do an|thuc an|thuc pham|an gi|bua an|di ung|kieng|food|meals?|allerg(?:y|ies))\b/u;
const preparationAdvicePattern =
	/\b(?:chuan bi|luu y|chu y|can mang|nen mang|phu hop|du suc|suc khoe|the luc|kha nang|co nen|precautions?|prepar\w*|suitable|fitness|health|should i)\b/u;

export function preparationTopic(question: string) {
	const text = question.normalize("NFD").toLowerCase().replace(/\p{M}/gu, "").replace(/đ/gu, "d");
	const preparation = preparationPattern.test(text);
	const activity =
		preparation || (activityPattern.test(text) && preparationAdvicePattern.test(text));
	const meals = preparation || mealPattern.test(text);
	return activity || meals ? { activity, meals } : undefined;
}

@Injectable()
export class HealthProfileAdvice {
	constructor(
		private readonly profiles: HealthProfileRepository,
		private readonly consent: HealthProfileConsent
	) {}

	async authorizedRevision(accountId: string): Promise<number | undefined> {
		const consent = await this.consent.read(accountId);
		return consent.granted ? consent.revision : undefined;
	}

	async forPreparation(
		accountId: string,
		topic: NonNullable<ReturnType<typeof preparationTopic>>,
		locale: string,
		revision: number
	): Promise<string[]> {
		const consent = await this.consent.read(accountId);
		if (!consent.granted || consent.revision !== revision) return [];
		const facts = await this.profiles.findChatPreparationFacts(accountId, topic, consent);
		if (!facts) return [];
		const vi = locale.startsWith("vi");
		const hints: string[] = [];
		if (topic.activity) {
			const walking = [
				typeof facts.distanceKm === "number" &&
				Number.isFinite(facts.distanceKm) &&
				facts.distanceKm >= 0
					? `${facts.distanceKm} km`
					: null,
				typeof facts.walkingMinutes === "number" &&
				Number.isFinite(facts.walkingMinutes) &&
				facts.walkingMinutes >= 0
					? `${facts.walkingMinutes} ${vi ? "phút" : "minutes"}`
					: null,
			].filter(Boolean);
			if (walking.length) {
				const limits = walking.join(vi ? " và " : " and ");
				hints.push(
					vi
						? `Bạn đã khai mức đi bộ quen thuộc là ${limits}. Hãy đối chiếu với quãng đường và thời gian dự kiến trước khi chọn cung.`
						: `Your profile lists a usual walking level of ${limits}. Compare it with the planned distance and walking time before choosing a route.`
				);
			}
		}
		if (topic.meals && (facts.hasAllergies || facts.hasDietaryRestrictions)) {
			hints.push(
				vi
					? "Hồ sơ có lưu ý về dị ứng hoặc ăn uống. Hãy đối chiếu thành phần từng món với hồ sơ trước khi chuẩn bị đồ ăn."
					: "Your profile includes allergy or dietary notes. Check the ingredients of each item against your profile before packing food."
			);
		}
		if (topic.activity && facts.hasConditions) {
			hints.push(
				vi
					? "Hồ sơ có ghi nhận bệnh nền. Nếu chưa rõ mức vận động phù hợp, hãy hỏi nhân viên y tế trước khi chọn cung."
					: "Your profile includes a medical condition. If you are unsure about suitable exertion, consult a healthcare professional before choosing a route."
			);
		}
		// Never return an in-flight personalized result after revoke or revoke/regrant.
		return (await this.authorizedRevision(accountId)) === revision ? hints : [];
	}
}
