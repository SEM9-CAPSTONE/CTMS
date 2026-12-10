import {
	Body,
	Controller,
	Delete,
	Get,
	Header,
	HttpCode,
	Param,
	Patch,
	Post,
	Put,
	Query,
	Req,
	UnprocessableEntityException,
	UploadedFiles,
	UseGuards,
	UseInterceptors,
} from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { Roles } from "../../auth/decorators/roles.decorator";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { OptionalJwtAuthGuard } from "../../auth/guards/optional-jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import type { AuthenticatedUser } from "../../auth/jwt.strategy";
import { UserRole } from "../../users/entities/user.entity";
import { PaginatedAvailablePortersResponseDto } from "../dto/available-porter-response.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { AvailablePortersQueryDto } from "../dto/available-porters-query.dto";
// biome-ignore lint/style/useImportType: ValidationPipe runtime metadata
import { CheckpointArrivalParamDto } from "../dto/checkpoint-arrival-param.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { ConfirmCheckpointArrivalDto } from "../dto/confirm-checkpoint-arrival.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { CreatePorterRequestDto } from "../dto/create-porter-request.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import {
	ConfigureTripWaypointsDto,
	CreateTripDto,
	CreateTripWaypointDto,
} from "../dto/create-trip.dto";
import { FinalizeTripUpdateDto } from "../dto/finalize-trip-update.dto";
import { HostPorterAssignmentTripDto } from "../dto/host-porter-assignment-response.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { ListTripReviewsQueryDto } from "../dto/list-trip-reviews-query.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { PendingPorterRequestQueryDto } from "../dto/pending-porter-request-query.dto";
import { PorterAssignedTripResponseDto } from "../dto/porter-assigned-trip-response.dto";
import { PorterRequestResponseDto } from "../dto/porter-request-response.dto";
import { PorterTripOperationsResponseDto } from "../dto/porter-trip-operations-response.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { CancelTripDto, RescheduleTripDto } from "../dto/reschedule-trip.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { ReviewTripDto } from "../dto/review-trip.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { SearchTripsQueryDto } from "../dto/search-trips-query.dto";
// biome-ignore lint/style/useImportType: decorated request DTO needs runtime metadata
import { SubmitTripDto } from "../dto/submit-trip.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { SyncCheckpointArrivalsDto } from "../dto/sync-checkpoint-arrivals.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { TripIdParamDto } from "../dto/trip-id-param.dto";
import { TripOperationalProgressResponseDto } from "../dto/trip-operational-progress-response.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { TripPorterRequestParamDto } from "../dto/trip-porter-request-param.dto";
import {
	PaginatedTripReviewsResponseDto,
	PaginatedTripsResponseDto,
	TripResponseDto,
} from "../dto/trip-response.dto";
import { TripRouteMapResponseDto } from "../dto/trip-route-map-response.dto";
// biome-ignore lint/style/useImportType: decorated NestJS parameter needs runtime metadata
import { TripWaypointParamDto } from "../dto/trip-waypoint-param.dto";
// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI, needs design:paramtypes metadata at runtime
import { CheckpointVisitsService } from "../services/checkpoint-visits.service";

// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI, needs design:paramtypes metadata at runtime
import { AvailablePortersService } from "../services/available-porters.service";
// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI, needs design:paramtypes metadata at runtime
import { PorterRequestsService } from "../services/porter-requests.service";
// biome-ignore lint/style/useImportType: NestJS dependency injection needs runtime metadata
import { TripRouteMapService } from "../services/trip-route-map.service";
// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI, needs design:paramtypes metadata at runtime
import { TripsService } from "../services/trips.service";

interface AuthenticatedRequest {
	user: AuthenticatedUser;
}

interface OptionalAuthenticatedRequest {
	user?: AuthenticatedUser;
}

@ApiTags("trips")
@Controller("trips")
export class TripsController {
	constructor(
		private readonly tripsService: TripsService,

		private readonly availablePortersService: AvailablePortersService,
		private readonly porterRequestsService: PorterRequestsService,
		private readonly tripRouteMapService: TripRouteMapService,
		private readonly checkpointVisitsService: CheckpointVisitsService
	) {}

	@Get()
	@UseGuards(OptionalJwtAuthGuard)
	@ApiOperation({ summary: "Search and list published trekking trips (publicly browsable)" })
	@ApiResponse({ status: 200, type: PaginatedTripsResponseDto })
	@ApiResponse({ status: 422, description: "Invalid search query parameters" })
	search(
		@Query() query: SearchTripsQueryDto,
		@Req() request: OptionalAuthenticatedRequest
	): Promise<PaginatedTripsResponseDto> {
		return this.tripsService.search(query, request.user?.userId);
	}

	@Get("pending-review")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.ADMIN)
	@ApiOperation({ summary: "List Trips pending Admin approval" })
	@ApiResponse({ status: 200, type: TripResponseDto, isArray: true })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Admin role required" })
	listPendingReview(): Promise<TripResponseDto[]> {
		return this.tripsService.listPendingReview();
	}

	@Get("admin-reviews")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.ADMIN)
	@ApiOperation({ summary: "List Trip review outcomes for Admin" })
	@ApiResponse({ status: 200, type: PaginatedTripReviewsResponseDto })
	@ApiResponse({ status: 400, description: "Invalid review filter or pagination query" })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Admin role required" })
	listAdminReviews(
		@Query() query: ListTripReviewsQueryDto
	): Promise<PaginatedTripReviewsResponseDto> {
		return this.tripsService.listAdminReviews(query);
	}

	@Get("mine")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "List trips owned by the current Host" })
	@ApiResponse({ status: 200, type: TripResponseDto, isArray: true })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role required" })
	getMyTrips(@Req() request: AuthenticatedRequest): Promise<TripResponseDto[]> {
		return this.tripsService.getMyTrips(request.user.userId);
	}

	@Get("porter-candidates")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "List upcoming owned Trips available for Porter search" })
	@ApiResponse({ status: 200, type: TripResponseDto, isArray: true })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role required" })
	getPorterCandidateTrips(@Req() request: AuthenticatedRequest): Promise<TripResponseDto[]> {
		return this.tripsService.getUpcomingTripsWithoutPorter(request.user.userId);
	}

	@Get("porter-assignments")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "List Porter assignment history for Trips owned by the current Host" })
	@ApiResponse({ status: 200, type: HostPorterAssignmentTripDto, isArray: true })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role required" })
	getPorterAssignmentHistory(
		@Req() request: AuthenticatedRequest
	): Promise<HostPorterAssignmentTripDto[]> {
		return this.tripsService.getPorterAssignmentHistory(request.user.userId);
	}

	@Get("assigned")
	@Header("Cache-Control", "private, no-store")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.PORTER)
	@ApiOperation({ summary: "List Trips currently assigned to the authenticated Porter" })
	@ApiResponse({ status: 200, type: PorterAssignedTripResponseDto, isArray: true })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Porter role required" })
	getAssignedTrips(@Req() request: AuthenticatedRequest): Promise<PorterAssignedTripResponseDto[]> {
		return this.tripsService.getAssignedTrips(request.user.userId);
	}

	@Get("assigned/:tripId")
	@Header("Cache-Control", "private, no-store")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.PORTER)
	@ApiOperation({
		summary: "View operational data for a Trip assigned to the authenticated Porter",
	})
	@ApiResponse({ status: 200, type: PorterTripOperationsResponseDto })
	@ApiResponse({
		status: 404,
		description: "Trip does not have a valid Assignment for this Porter",
	})
	getAssignedTripOperations(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto
	): Promise<PorterTripOperationsResponseDto> {
		return this.tripsService.getAssignedTripOperations(request.user.userId, params.tripId);
	}

	@Post(":tripId/checkpoints/:checkpointId/arrival")
	@Header("Cache-Control", "private, no-store")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.PORTER)
	@ApiOperation({
		summary: "Confirm Checkpoint arrival for an assigned Trip (CTMS-056 / BR-234)",
	})
	@ApiResponse({ status: 200, type: TripOperationalProgressResponseDto })
	@ApiResponse({ status: 400, description: "Invalid Checkpoint or Trip not operational" })
	@ApiResponse({ status: 403, description: "Porter has no valid assignment for this Trip" })
	@ApiResponse({ status: 404, description: "Trip or Checkpoint not found" })
	confirmCheckpointArrival(
		@Req() request: AuthenticatedRequest,
		@Param() params: CheckpointArrivalParamDto,
		@Body() dto: ConfirmCheckpointArrivalDto
	): Promise<TripOperationalProgressResponseDto> {
		return this.checkpointVisitsService.confirmCheckpointArrival(
			request.user.userId,
			params.tripId,
			params.checkpointId,
			dto
		);
	}

	@Post(":tripId/checkpoints/sync")
	@Header("Cache-Control", "private, no-store")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.PORTER)
	@ApiOperation({
		summary: "Synchronize offline Checkpoint arrival events idempotently (CTMS-056 / BR-234)",
	})
	@ApiResponse({ status: 200, type: TripOperationalProgressResponseDto })
	@ApiResponse({ status: 400, description: "Invalid arrival events or Trip not operational" })
	@ApiResponse({ status: 403, description: "Porter has no valid assignment for this Trip" })
	@ApiResponse({ status: 404, description: "Trip not found" })
	syncCheckpointArrivals(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Body() dto: SyncCheckpointArrivalsDto
	): Promise<TripOperationalProgressResponseDto> {
		return this.checkpointVisitsService.syncCheckpointArrivals(
			request.user.userId,
			params.tripId,
			dto
		);
	}

	@Get(":tripId/progress")
	@Header("Cache-Control", "private, no-store")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.PORTER, UserRole.HOST, UserRole.ADMIN, UserRole.CAMPER)
	@ApiOperation({
		summary:
			"View authoritative operational Trip progress and Checkpoint visits (CTMS-056 / BR-234)",
	})
	@ApiResponse({ status: 200, type: TripOperationalProgressResponseDto })
	@ApiResponse({ status: 404, description: "Trip not found or has no Route context" })
	getTripOperationalProgress(
		@Param() params: TripIdParamDto
	): Promise<TripOperationalProgressResponseDto> {
		return this.checkpointVisitsService.getTripOperationalProgress(params.tripId);
	}

	@Get(":tripId/route-map")
	@Header("Cache-Control", "private, no-store")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.CAMPER)
	@ApiOperation({ summary: "View saved route map for a Trip booked by the current Camper" })
	@ApiResponse({ status: 200, type: TripRouteMapResponseDto })
	@ApiResponse({ status: 404, description: "No eligible Booking for this Trip" })
	getBookedTripMap(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto
	): Promise<TripRouteMapResponseDto> {
		return this.tripRouteMapService.getBookedTripMap(request.user.userId, params.tripId);
	}

	@Get("porter-requests/mine")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.PORTER)
	@ApiOperation({ summary: "List Porter Requests received by the authenticated Porter" })
	@ApiResponse({ status: 200, type: PorterRequestResponseDto, isArray: true })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Porter role required" })
	listMyPorterRequests(@Req() request: AuthenticatedRequest): Promise<PorterRequestResponseDto[]> {
		return this.porterRequestsService.listForPorter(request.user.userId);
	}

	@Get("porter-requests/host")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({
		summary: "List pending, accepted, and declined Porter Requests sent by the Host",
	})
	@ApiResponse({ status: 200, type: PorterRequestResponseDto, isArray: true })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role required" })
	listHostPorterRequests(
		@Req() request: AuthenticatedRequest
	): Promise<PorterRequestResponseDto[]> {
		return this.porterRequestsService.listForHost(request.user.userId);
	}

	@Patch("porter-requests/:requestId/accept")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.PORTER)
	@ApiOperation({ summary: "Accept a Porter Request and create the Trip assignment atomically" })
	@ApiResponse({ status: 200, type: PorterRequestResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Only the requested Porter may accept" })
	@ApiResponse({ status: 404, description: "Porter Request not found" })
	@ApiResponse({ status: 409, description: "Request, Trip, Porter, or Assignment is not eligible" })
	acceptPorterRequest(
		@Req() request: AuthenticatedRequest,
		@Param("requestId") requestId: string
	): Promise<PorterRequestResponseDto> {
		return this.porterRequestsService.accept(request.user.userId, requestId);
	}

	@Patch("porter-requests/:requestId/decline")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.PORTER)
	@ApiOperation({ summary: "Decline a Porter Request" })
	@ApiResponse({ status: 200, type: PorterRequestResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Only the requested Porter may decline" })
	@ApiResponse({ status: 404, description: "Porter Request not found" })
	@ApiResponse({ status: 409, description: "Request is already terminal" })
	declinePorterRequest(
		@Req() request: AuthenticatedRequest,
		@Param("requestId") requestId: string
	): Promise<PorterRequestResponseDto> {
		return this.porterRequestsService.decline(request.user.userId, requestId);
	}

	@Get(":tripId/available-porters")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "List eligible, currently available Porters for an owned Trip" })
	@ApiResponse({ status: 200, type: PaginatedAvailablePortersResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip not found" })
	@ApiResponse({ status: 422, description: "Invalid search query parameters" })
	getAvailablePorters(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Query() query: AvailablePortersQueryDto
	): Promise<PaginatedAvailablePortersResponseDto> {
		return this.availablePortersService.search(request.user.userId, params.tripId, query);
	}

	@Post(":tripId/porter-requests")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "Request an eligible Porter for an owned Trip" })
	@ApiResponse({ status: 201, type: PorterRequestResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip not found" })
	@ApiResponse({ status: 409, description: "Trip or Porter is not eligible for a request" })
	@ApiResponse({ status: 422, description: "Invalid request payload" })
	createPorterRequest(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Body() dto: CreatePorterRequestDto
	): Promise<PorterRequestResponseDto> {
		return this.porterRequestsService.create(request.user.userId, params.tripId, dto);
	}

	@Get(":tripId/porter-requests/pending")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "Get an active pending Porter Request for an owned Trip and Porter" })
	@ApiResponse({ status: 200, type: PorterRequestResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip not found" })
	@ApiResponse({ status: 422, description: "Invalid query parameters" })
	getPendingPorterRequest(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Query() query: PendingPorterRequestQueryDto
	): Promise<PorterRequestResponseDto | null> {
		return this.porterRequestsService.findPending(
			request.user.userId,
			params.tripId,
			query.porterId
		);
	}

	@Get(":tripId/porter-requests")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "List Porter Requests for an owned Trip" })
	@ApiResponse({ status: 200, type: PorterRequestResponseDto, isArray: true })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip not found" })
	listPorterRequestsForTrip(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto
	): Promise<PorterRequestResponseDto[]> {
		return this.porterRequestsService.listForHostTrip(request.user.userId, params.tripId);
	}

	@Patch(":tripId/porter-requests/:requestId/cancel")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "Cancel a pending Porter Request for an owned Trip" })
	@ApiResponse({ status: 200, type: PorterRequestResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Porter Request not found" })
	@ApiResponse({ status: 409, description: "Request is already terminal" })
	cancelPorterRequest(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripPorterRequestParamDto
	): Promise<PorterRequestResponseDto> {
		return this.porterRequestsService.cancel(request.user.userId, params.tripId, params.requestId);
	}

	@Get(":tripId")
	@UseGuards(OptionalJwtAuthGuard)
	@ApiOperation({ summary: "View trip details (publicly viewable for published trips)" })
	@ApiResponse({ status: 200, type: TripResponseDto })
	@ApiResponse({ status: 404, description: "Trip not found" })
	getTripDetails(
		@Req() request: OptionalAuthenticatedRequest,
		@Param() params: TripIdParamDto
	): Promise<TripResponseDto> {
		return this.tripsService.getTripDetails(request.user, params.tripId);
	}

	@Patch(":tripId/waypoints")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "Configure waypoints and submit an owned draft Trip for approval" })
	@ApiResponse({ status: 200, type: TripResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip not found" })
	@ApiResponse({ status: 409, description: "Trip is not in a configurable status" })
	@ApiResponse({ status: 422, description: "Invalid waypoint data" })
	configureWaypoints(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Body() dto: ConfigureTripWaypointsDto
	): Promise<TripResponseDto> {
		return this.tripsService.configureWaypoints(request.user.userId, params.tripId, dto);
	}

	@Post(":tripId/waypoints")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "Add a waypoint to an owned draft Trip" })
	@ApiResponse({ status: 201, type: TripResponseDto })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip not found" })
	@ApiResponse({ status: 409, description: "Trip is not a draft" })
	@ApiResponse({ status: 422, description: "Invalid waypoint data" })
	createWaypoint(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Body() dto: CreateTripWaypointDto
	): Promise<TripResponseDto> {
		return this.tripsService.createWaypoint(request.user.userId, params.tripId, dto);
	}

	@Put(":tripId/waypoints/:waypointId")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "Update a waypoint of an owned draft Trip" })
	@ApiResponse({ status: 200, type: TripResponseDto })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip or waypoint not found" })
	@ApiResponse({ status: 409, description: "Trip is not a draft or endpoint type change" })
	@ApiResponse({ status: 422, description: "Invalid waypoint data" })
	updateWaypoint(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripWaypointParamDto,
		@Body() dto: CreateTripWaypointDto
	): Promise<TripResponseDto> {
		return this.tripsService.updateWaypoint(
			request.user.userId,
			params.tripId,
			params.waypointId,
			dto
		);
	}

	@Delete(":tripId/waypoints/:waypointId")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "Delete a stop waypoint of an owned draft Trip" })
	@ApiResponse({ status: 200, type: TripResponseDto })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip or waypoint not found" })
	@ApiResponse({ status: 409, description: "Trip is not a draft or waypoint is start/finish" })
	deleteWaypoint(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripWaypointParamDto
	): Promise<TripResponseDto> {
		return this.tripsService.deleteWaypoint(request.user.userId, params.tripId, params.waypointId);
	}

	@Post(":tripId/submit")
	@HttpCode(200)
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "Submit an owned draft Trip for approval with its stored waypoints" })
	@ApiResponse({ status: 200, type: TripResponseDto })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip not found" })
	@ApiResponse({ status: 409, description: "Trip is not a draft" })
	@ApiResponse({
		status: 422,
		description:
			"Stored waypoints are not ready, the weather forecast is outdated, or a Red forecast is not acknowledged",
	})
	submitForApproval(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Body() dto: SubmitTripDto
	): Promise<TripResponseDto> {
		return this.tripsService.submitForApproval(request.user.userId, params.tripId, dto);
	}

	@Post()
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "Create a draft Trip from an approved active Route" })
	@ApiResponse({ status: 201, type: TripResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role and Route ownership required" })
	@ApiResponse({ status: 404, description: "Referenced Route not found" })
	@ApiResponse({ status: 409, description: "Route is not active or dependency is invalid" })
	@ApiResponse({ status: 422, description: "Invalid Trip data" })
	create(
		@Req() request: AuthenticatedRequest,
		@Body() dto: CreateTripDto
	): Promise<TripResponseDto> {
		return this.tripsService.create(request.user.userId, dto);
	}

	@Patch(":tripId/pending-update")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@UseInterceptors(
		FilesInterceptor("images", 5, {
			limits: { files: 5, fileSize: 5242880, fields: 1, fieldSize: 65536 },
		})
	)
	async finalizePendingUpdate(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Body("payload") raw: string,
		@UploadedFiles() files: Express.Multer.File[] = []
	) {
		let value: unknown;
		try {
			value = JSON.parse(raw);
		} catch {
			throw new UnprocessableEntityException("Invalid Trip update payload");
		}
		if (!value || typeof value !== "object" || Array.isArray(value))
			throw new UnprocessableEntityException("Invalid Trip update payload");
		const dto = plainToInstance(FinalizeTripUpdateDto, value);
		const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
		if (errors.length) throw new UnprocessableEntityException("Invalid Trip update fields");
		return this.tripsService.finalizePendingUpdate(request.user.userId, params.tripId, dto, files);
	}

	@Patch(":tripId")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({
		summary: "Edit an owned pre-published Trip without changing its identity",
		description:
			"Direct edits are allowed only for draft Trips. Pending Trips must use the atomic pending-update endpoint when Finish Update is pressed.",
	})
	@ApiResponse({ status: 200, type: TripResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip or referenced Route not found" })
	@ApiResponse({
		status: 409,
		description: "Trip is not draft/pending_approval or Route is not active",
	})
	@ApiResponse({ status: 422, description: "Invalid Trip data" })
	updateDraft(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Body() dto: CreateTripDto
	): Promise<TripResponseDto> {
		return this.tripsService.updateDraft(request.user.userId, params.tripId, dto);
	}

	@Patch(":tripId/reschedule")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "Reschedule an owned published Trip" })
	@ApiResponse({ status: 200, type: TripResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip not found" })
	@ApiResponse({ status: 409, description: "Trip state does not allow reschedule" })
	@ApiResponse({ status: 422, description: "Invalid reschedule payload" })
	reschedule(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Body() dto: RescheduleTripDto
	): Promise<TripResponseDto> {
		return this.tripsService.reschedule(request.user.userId, params.tripId, dto);
	}

	@Patch(":tripId/cancel")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.HOST)
	@ApiOperation({ summary: "Cancel an owned Trip before completion" })
	@ApiResponse({ status: 200, type: TripResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Host role and Trip ownership required" })
	@ApiResponse({ status: 404, description: "Trip not found" })
	@ApiResponse({ status: 409, description: "Trip state does not allow cancellation" })
	@ApiResponse({ status: 422, description: "Invalid cancellation payload" })
	cancel(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Body() dto: CancelTripDto
	): Promise<TripResponseDto> {
		return this.tripsService.cancel(request.user.userId, params.tripId, dto);
	}

	@Patch(":tripId/review")
	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(UserRole.ADMIN)
	@ApiOperation({ summary: "Approve (publish) or decline a Trip pending approval" })
	@ApiResponse({ status: 200, type: TripResponseDto })
	@ApiResponse({ status: 401, description: "Authentication required" })
	@ApiResponse({ status: 403, description: "Admin role required" })
	@ApiResponse({ status: 404, description: "Trip not found" })
	@ApiResponse({ status: 409, description: "Trip is not in pending_approval status" })
	@ApiResponse({ status: 422, description: "Invalid review decision or Route no longer active" })
	review(
		@Req() request: AuthenticatedRequest,
		@Param() params: TripIdParamDto,
		@Body() dto: ReviewTripDto
	): Promise<TripResponseDto> {
		return this.tripsService.review(request.user.userId, params.tripId, dto);
	}
}
