import { Controller, Get, Header, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Roles } from "../../auth/decorators/roles.decorator";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import type { AuthenticatedUser } from "../../auth/jwt.strategy";
import { UserRole } from "../../users/entities/user.entity";
import { MemberAwaitingRescueDto } from "../dto/member-journey-stop.dto";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { MemberJourneyStopsService } from "../services/member-journey-stops.service";

@ApiTags("trips")
@ApiBearerAuth()
@Controller("host/members-awaiting-rescue")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.HOST)
export class HostRescueController {
	constructor(private readonly stops: MemberJourneyStopsService) {}

	@Get()
	@Header("Cache-Control", "private, no-store")
	@ApiOperation({ summary: "Members waiting for rescue across the Host's Trips (BR-500)" })
	@ApiResponse({ status: 200, type: [MemberAwaitingRescueDto] })
	list(@Req() req: { user: AuthenticatedUser }) {
		return this.stops.listAwaitingRescue(req.user.userId);
	}
}
