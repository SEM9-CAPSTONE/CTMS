import { Module } from "@nestjs/common";
import { DataSource } from "typeorm";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { InAppNotificationsModule } from "../in-app-notifications/in-app-notifications.module";
import { OfflinePackagesModule } from "../offline-packages/offline-packages.module";
import { PorterProfile } from "../profiles/entities/porter-profile.entity";
import { RealtimeModule } from "../realtime/realtime.module";
import { UploadsModule } from "../uploads/uploads.module";
import { WeatherModule } from "../weather/weather.module";
import { EarlyLeaveController } from "./controllers/early-leave.controller";
import { TripFormDraftsController } from "./controllers/trip-form-drafts.controller";
import { TripGroupStatusController } from "./controllers/trip-group-status.controller";
import { TripImagesController } from "./controllers/trip-images.controller";
import { TripLifecycleController } from "./controllers/trip-lifecycle.controller";
import { TripsController } from "./controllers/trips.controller";
import { CheckpointVisit } from "./entities/checkpoint-visit.entity";
import { PorterRequest } from "./entities/porter-request.entity";
import { Trip } from "./entities/trip.entity";
import { AvailablePortersRepository } from "./repositories/available-porters.repository";
import { CheckpointVisitsRepository } from "./repositories/checkpoint-visits.repository";
import { EarlyLeaveRepository } from "./repositories/early-leave.repository";
import { MemberJourneyStopsRepository } from "./repositories/member-journey-stops.repository";
import { PorterRequestsRepository } from "./repositories/porter-requests.repository";
import { PorterScheduleConflictSource } from "./repositories/porter-schedule-conflict-source";
import { TripGroupStatusRepository } from "./repositories/trip-group-status.repository";
import { TripLifecycleRepository } from "./repositories/trip-lifecycle.repository";
import { TripsRepository } from "./repositories/trips.repository";
import { AvailablePortersService } from "./services/available-porters.service";
import { CheckpointVisitsService } from "./services/checkpoint-visits.service";
import { EarlyLeaveService } from "./services/early-leave.service";
import { MemberJourneyStopsService } from "./services/member-journey-stops.service";
import { PorterRequestExpiryWorker } from "./services/porter-request-expiry.worker";
import { PorterRequestsService } from "./services/porter-requests.service";
import { TripAutoCancelService } from "./services/trip-auto-cancel.service";
import { TripAutoCancelWorker } from "./services/trip-auto-cancel.worker";
import { TripFormDraftsService } from "./services/trip-form-drafts.service";
import { TripGroupStatusService } from "./services/trip-group-status.service";
import { TripImageCleanupWorker } from "./services/trip-image-cleanup.worker";
import { TripImagesService } from "./services/trip-images.service";
import { TripLifecycleService } from "./services/trip-lifecycle.service";
import { TripReviewDeadlineService } from "./services/trip-review-deadline.service";
import { TripRouteMapService } from "./services/trip-route-map.service";
import { TripStatusScheduleService } from "./services/trip-status-schedule.service";
import { TripStatusScheduleWorker } from "./services/trip-status-schedule.worker";
import { TripsService } from "./services/trips.service";
import { HostWeatherPenaltiesController } from "./weather-decisions/host-weather-penalties.controller";
import { HostWeatherPenaltiesService } from "./weather-decisions/host-weather-penalties.service";
import { TripWeatherDecisionAlertsService } from "./weather-decisions/trip-weather-decision-alerts.service";
import { TripWeatherDecisionService } from "./weather-decisions/trip-weather-decision.service";
import { TripWeatherDecisionWorker } from "./weather-decisions/trip-weather-decision.worker";
import { TripWeatherDecisionsController } from "./weather-decisions/trip-weather-decisions.controller";
import { TripWeatherDecisionsRepository } from "./weather-decisions/trip-weather-decisions.repository";

@Module({
	imports: [
		RealtimeModule,
		UploadsModule,
		WeatherModule,
		OfflinePackagesModule,
		InAppNotificationsModule,
	],
	controllers: [
		TripLifecycleController,
		TripGroupStatusController,
		EarlyLeaveController,
		TripsController,
		TripImagesController,
		TripFormDraftsController,
		TripWeatherDecisionsController,
		HostWeatherPenaltiesController,
	],
	providers: [
		TripLifecycleService,
		TripLifecycleRepository,
		TripGroupStatusService,
		TripGroupStatusRepository,
		MemberJourneyStopsService,
		MemberJourneyStopsRepository,
		EarlyLeaveService,
		EarlyLeaveRepository,
		TripFormDraftsService,
		TripImagesService,
		TripImageCleanupWorker,
		TripRouteMapService,
		TripsService,
		TripWeatherDecisionsRepository,
		TripWeatherDecisionAlertsService,
		TripWeatherDecisionService,
		TripWeatherDecisionWorker,
		HostWeatherPenaltiesService,
		AvailablePortersService,
		PorterRequestsService,
		PorterRequestExpiryWorker,
		PorterScheduleConflictSource,
		TripAutoCancelService,
		TripAutoCancelWorker,
		TripStatusScheduleService,
		TripStatusScheduleWorker,
		CheckpointVisitsService,
		{
			provide: TripReviewDeadlineService,
			useFactory: (tripsService: TripsService) => new TripReviewDeadlineService(tripsService),
			inject: [TripsService],
		},
		JwtAuthGuard,
		RolesGuard,
		{
			provide: AvailablePortersRepository,
			useFactory: (dataSource: DataSource) =>
				new AvailablePortersRepository(PorterProfile, dataSource.createEntityManager()),
			inject: [DataSource],
		},
		{
			provide: TripsRepository,
			useFactory: (dataSource: DataSource) =>
				new TripsRepository(Trip, dataSource.createEntityManager()),
			inject: [DataSource],
		},
		{
			provide: PorterRequestsRepository,
			useFactory: (dataSource: DataSource) =>
				new PorterRequestsRepository(PorterRequest, dataSource.createEntityManager()),
			inject: [DataSource],
		},
		{
			provide: CheckpointVisitsRepository,
			useFactory: (dataSource: DataSource) =>
				new CheckpointVisitsRepository(CheckpointVisit, dataSource.createEntityManager()),
			inject: [DataSource],
		},
	],
	exports: [
		TripsRepository,
		CheckpointVisitsRepository,
		CheckpointVisitsService,
		HostWeatherPenaltiesService,
	],
})
export class TripsModule {}
