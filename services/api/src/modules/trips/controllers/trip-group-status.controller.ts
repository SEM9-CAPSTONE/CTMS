import {
	Body,
	Controller,
	Get,
	Header,
	HttpCode,
	Param,
	Post,
	Req,
	UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Roles } from "../../auth/decorators/roles.decorator";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import type { AuthenticatedUser } from "../../auth/jwt.strategy";
import { UserRole } from "../../users/entities/user.entity";
// biome-ignore lint/style/useImportType: ValidationPipe runtime metadata
import {
	DeviceLossDto,
	DeviceLossParamDto,
	ReportDeviceLossDto,
	TripGroupStatusDto,
} from "../dto/member-device-loss.dto";
// biome-ignore lint/style/useImportType: ValidationPipe runtime metadata
import {
	HandOverMemberDto,
	JourneyStopDto,
	JourneyStopParamDto,
	StopMemberJourneyDto,
} from "../dto/member-journey-stop.dto";
// biome-ignore lint/style/useImportType: ValidationPipe runtime metadata
import { TripIdParamDto } from "../dto/trip-id-param.dto";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { MemberJourneyStopsService } from "../services/member-journey-stops.service";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { TripGroupStatusService } from "../services/trip-group-status.service";

@ApiTags("trips")
@ApiBearerAuth()
@Controller("trips/:tripId")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiResponse({ status: 404, description: "Trip is not accessible to the caller" })
export class TripGroupStatusController {
	constructor(
		private readonly group: TripGroupStatusService,
		private readonly stops: MemberJourneyStopsService
	) {}

	@Get("group-status")
	@Roles(UserRole.PORTER, UserRole.HOST)
	@Header("Cache-Control", "private, no-store")
	@ApiOperation({ summary: "View each member's device state and checkpoint arrivals (BR-498)" })
	@ApiResponse({ status: 200, type: TripGroupStatusDto })
	status(@Req() req: { user: AuthenticatedUser }, @Param() params: TripIdParamDto) {
		return this.group.groupStatus(req.user, params.tripId);
	}

	@Post("device-losses")
	@HttpCode(200)
	@Roles(UserRole.PORTER)
	@ApiOperation({ summary: "Record that a member's phone is unusable, idempotent by id (BR-498)" })
	@ApiResponse({ status: 200, type: DeviceLossDto })
	@ApiResponse({ status: 409, description: "Trip is not ongoing or the id is already used" })
	report(
		@Req() req: { user: AuthenticatedUser },
		@Param() params: TripIdParamDto,
		@Body() dto: ReportDeviceLossDto
	) {
		return this.group.reportLoss(req.user.userId, params.tripId, dto);
	}

	@Post("device-losses/:lossId/recover")
	@HttpCode(200)
	@Roles(UserRole.PORTER)
	@ApiOperation({ summary: "Record that the member's phone works again (BR-498)" })
	@ApiResponse({ status: 200, type: DeviceLossDto })
	recover(@Req() req: { user: AuthenticatedUser }, @Param() params: DeviceLossParamDto) {
		return this.group.recover(req.user.userId, params.tripId, params.lossId);
	}

	@Post("journey-stops")
	@HttpCode(200)
	@Roles(UserRole.PORTER)
	@ApiOperation({ summary: "Stop an injured member's journey, idempotent by id (BR-500)" })
	@ApiResponse({ status: 200, type: JourneyStopDto })
	@ApiResponse({ status: 409, description: "Trip is not ongoing or the id is already used" })
	stop(
		@Req() req: { user: AuthenticatedUser },
		@Param() params: TripIdParamDto,
		@Body() dto: StopMemberJourneyDto
	) {
		return this.stops.stop(req.user.userId, params.tripId, dto);
	}

	@Post("journey-stops/:stopId/handover")
	@HttpCode(200)
	@Roles(UserRole.PORTER)
	@ApiOperation({ summary: "Hand the member over; they leave the Trip (BR-500)" })
	@ApiResponse({ status: 200, type: JourneyStopDto })
	@ApiResponse({ status: 409, description: "Already resolved, or an invalid handover time" })
	handOver(
		@Req() req: { user: AuthenticatedUser },
		@Param() params: JourneyStopParamDto,
		@Body() dto: HandOverMemberDto
	) {
		return this.stops.handOver(req.user.userId, params.tripId, params.stopId, dto);
	}

	@Post("journey-stops/:stopId/resume")
	@HttpCode(200)
	@Roles(UserRole.PORTER)
	@ApiOperation({ summary: "The member recovered and continues the journey (BR-500)" })
	@ApiResponse({ status: 200, type: JourneyStopDto })
	resume(@Req() req: { user: AuthenticatedUser }, @Param() params: JourneyStopParamDto) {
		return this.stops.resume(req.user.userId, params.tripId, params.stopId);
	}
}
