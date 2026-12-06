import { Body, Controller, Get, Header, Patch, UseGuards } from "@nestjs/common";
import { IsBoolean, IsString, MaxLength } from "class-validator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Roles } from "../auth/decorators/roles.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import type { AuthenticatedUser } from "../auth/jwt.strategy";
import { UserRole } from "../users/entities/user.entity";
// biome-ignore lint/style/useImportType: Nest injection
import { HealthProfileConsent } from "./health-profile-consent";

class UpdateHealthConsentDto {
	@IsBoolean()
	granted!: boolean;
	@IsString()
	@MaxLength(100)
	version!: string;
}

@Controller("ai/health-profile-consent")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CAMPER, UserRole.PORTER)
export class HealthProfileConsentController {
	constructor(private readonly consent: HealthProfileConsent) {}

	@Get()
	@Header("Cache-Control", "no-store")
	read(@CurrentUser() actor: AuthenticatedUser) {
		return this.consent.read(actor.userId);
	}

	@Patch()
	@Header("Cache-Control", "no-store")
	update(@CurrentUser() actor: AuthenticatedUser, @Body() body: UpdateHealthConsentDto) {
		return this.consent.update(actor.userId, body.granted, body.version);
	}
}
