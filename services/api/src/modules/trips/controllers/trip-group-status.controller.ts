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
import { TripIdParamDto } from "../dto/trip-id-param.dto";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { TripGroupStatusService } from "../services/trip-group-status.service";

@ApiTags("trips")
@ApiBearerAuth()
@Controller("trips/:tripId")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiResponse({ status: 404, description: "Trip is not accessible to the caller" })
export class TripGroupStatusController {
	constructor(private readonly group: TripGroupStatusService) {}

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
}
