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
	ApproveEarlyLeaveDto,
	DeclineEarlyLeaveDto,
	EarlyLeaveContextDto,
	EarlyLeaveDto,
	EarlyLeaveParamDto,
	RequestEarlyLeaveDto,
} from "../dto/early-leave.dto";
// biome-ignore lint/style/useImportType: ValidationPipe runtime metadata
import { TripIdParamDto } from "../dto/trip-id-param.dto";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { EarlyLeaveService } from "../services/early-leave.service";

@ApiTags("trips")
@ApiBearerAuth()
@Controller("trips/:tripId/early-leave")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiResponse({ status: 404, description: "Trip or request is not accessible to the caller" })
export class EarlyLeaveController {
	constructor(private readonly earlyLeave: EarlyLeaveService) {}

	@Get()
	@Roles(UserRole.CAMPER)
	@Header("Cache-Control", "private, no-store")
	@ApiOperation({ summary: "The commitment to accept and the Camper's latest request (BR-501)" })
	@ApiResponse({ status: 200, type: EarlyLeaveContextDto })
	context(@Req() req: { user: AuthenticatedUser }, @Param() params: TripIdParamDto) {
		return this.earlyLeave.context(req.user.userId, params.tripId);
	}

	@Post()
	@HttpCode(200)
	@Roles(UserRole.CAMPER)
	@ApiOperation({ summary: "Commit and ask to leave the group, idempotent by id (BR-501)" })
	@ApiResponse({ status: 200, type: EarlyLeaveDto })
	@ApiResponse({ status: 409, description: "Not allowed now, or the commitment has changed" })
	request(
		@Req() req: { user: AuthenticatedUser },
		@Param() params: TripIdParamDto,
		@Body() dto: RequestEarlyLeaveDto
	) {
		return this.earlyLeave.request(req.user.userId, params.tripId, dto);
	}

	@Post(":requestId/withdraw")
	@HttpCode(200)
	@Roles(UserRole.CAMPER)
	@ApiOperation({ summary: "Withdraw a request the Porter has not decided (BR-501)" })
	@ApiResponse({ status: 200, type: EarlyLeaveDto })
	withdraw(@Req() req: { user: AuthenticatedUser }, @Param() params: EarlyLeaveParamDto) {
		return this.earlyLeave.withdraw(req.user.userId, params.tripId, params.requestId);
	}

	@Post(":requestId/approve")
	@HttpCode(200)
	@Roles(UserRole.PORTER)
	@ApiOperation({ summary: "Confirm in person; the member leaves the Trip (BR-501)" })
	@ApiResponse({ status: 200, type: EarlyLeaveDto })
	@ApiResponse({ status: 409, description: "Already decided, or the member needs rescue" })
	approve(
		@Req() req: { user: AuthenticatedUser },
		@Param() params: EarlyLeaveParamDto,
		@Body() _dto: ApproveEarlyLeaveDto
	) {
		return this.earlyLeave.approve(req.user.userId, params.tripId, params.requestId);
	}

	@Post(":requestId/decline")
	@HttpCode(200)
	@Roles(UserRole.PORTER)
	@ApiOperation({ summary: "Decline with a reason; the member stays in the group (BR-501)" })
	@ApiResponse({ status: 200, type: EarlyLeaveDto })
	decline(
		@Req() req: { user: AuthenticatedUser },
		@Param() params: EarlyLeaveParamDto,
		@Body() dto: DeclineEarlyLeaveDto
	) {
		return this.earlyLeave.decline(req.user.userId, params.tripId, params.requestId, dto.reason);
	}
}
