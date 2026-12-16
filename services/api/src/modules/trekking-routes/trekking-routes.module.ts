import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { DataSource } from "typeorm";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { InAppNotificationsModule } from "../in-app-notifications/in-app-notifications.module";
import { RouteSafetyModule } from "../route-safety/route-safety.module";
import { TrekkingRoutesController } from "./controllers/trekking-routes.controller";
import { Checkpoint } from "./entities/checkpoint.entity";
import { RouteDangerZone } from "./entities/route-danger-zone.entity";
import { TrekkingRoute } from "./entities/trekking-route.entity";
import { CheckpointsRepository } from "./repositories/checkpoints.repository";
import { RouteDangerZonesRepository } from "./repositories/route-danger-zones.repository";
import { TrekkingRoutesRepository } from "./repositories/trekking-routes.repository";
import { RouteAccessFilter } from "./route-access.filter";
import { RouteMonitor } from "./route-monitor";
import { RoutePlanningController } from "./route-planning.controller";
import { CheckpointsService } from "./services/checkpoints.service";
import { RouteDangerZonesService } from "./services/route-danger-zones.service";
import { TrekkingRoutesService } from "./services/trekking-routes.service";

@Module({
	imports: [RouteSafetyModule, InAppNotificationsModule],
	controllers: [RoutePlanningController, TrekkingRoutesController],
	providers: [
		RouteMonitor,
		{ provide: APP_FILTER, useClass: RouteAccessFilter },
		TrekkingRoutesService,
		CheckpointsService,
		RouteDangerZonesService,
		JwtAuthGuard,
		RolesGuard,
		{
			provide: CheckpointsRepository,
			useFactory: (dataSource: DataSource) =>
				new CheckpointsRepository(Checkpoint, dataSource.createEntityManager()),
			inject: [DataSource],
		},
		{
			provide: RouteDangerZonesRepository,
			useFactory: (dataSource: DataSource) =>
				new RouteDangerZonesRepository(RouteDangerZone, dataSource.createEntityManager()),
			inject: [DataSource],
		},
		{
			provide: TrekkingRoutesRepository,
			useFactory: (dataSource: DataSource) =>
				new TrekkingRoutesRepository(TrekkingRoute, dataSource.createEntityManager()),
			inject: [DataSource],
		},
	],
	exports: [TrekkingRoutesRepository, CheckpointsService, RouteDangerZonesService],
})
export class TrekkingRoutesModule {}
