import { Injectable } from "@nestjs/common";
import { Repository } from "typeorm";
import type { HealthProfile } from "../entities/health-profile.entity";

@Injectable()
export class HealthProfileRepository extends Repository<HealthProfile> {
	async findChatPreparationFacts(
		userId: string,
		topic: { activity: boolean; meals: boolean },
		consent: { version: string; revision: number }
	) {
		return this.createQueryBuilder("profile")
			.innerJoin(
				"ai_health_consents",
				"consent",
				"consent.user_id = profile.user_id AND consent.granted = true AND consent.version = :consentVersion AND consent.revision = :revision",
				{ consentVersion: consent.version, revision: consent.revision }
			)
			.select(
				topic.activity ? "profile.activity_profile -> 'comfortableDistanceKm'" : "NULL",
				"distanceKm"
			)
			.addSelect(
				topic.activity ? "profile.activity_profile -> 'comfortableWalkingMinutes'" : "NULL",
				"walkingMinutes"
			)
			.addSelect(
				topic.meals ? "jsonb_array_length(profile.allergies) > 0" : "false",
				"hasAllergies"
			)
			.addSelect(
				topic.activity ? "jsonb_array_length(profile.medical_conditions) > 0" : "false",
				"hasConditions"
			)
			.addSelect(
				topic.meals ? "NULLIF(btrim(profile.dietary_restrictions), '') IS NOT NULL" : "false",
				"hasDietaryRestrictions"
			)
			.where("profile.user_id = :userId", { userId })
			.getRawOne<{
				distanceKm: number | null;
				walkingMinutes: number | null;
				hasAllergies: boolean;
				hasConditions: boolean;
				hasDietaryRestrictions: boolean;
			}>();
	}

	async findByUserId(userId: string): Promise<HealthProfile | null> {
		return this.findOne({
			where: { userId },
			relations: { user: true },
		});
	}
}
