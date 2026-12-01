import { Module } from "@nestjs/common";
import { NchmfSafetyService } from "../route-safety/nchmf-safety.service";
import { VndmsSafetyService } from "../route-safety/vndms-safety.service";
import { OfflinePackagesRepository } from "./offline-packages.repository";
import { OfflinePackagesService } from "./offline-packages.service";
import { OfflineSafetySources } from "./offline-packages.types";
import { OfflinePackagesWorker } from "./offline-packages.worker";
import { PackageActivationService } from "./package-activation.service";
import { PackageArtifactBuilder } from "./package-artifact.builder";
import { LocalPackageArtifactStorage, PackageArtifactStorage } from "./package-artifact.storage";
import { PackageCamperPreparationService } from "./package-camper-preparation.service";
import { PackageCoreReader } from "./package-core.reader";
import { PackageDepartureNotificationsService } from "./package-departure-notifications.service";
import { PackageFreshnessSource } from "./package-freshness.source";
import { PackageHazardCollector } from "./package-hazard-collector";
import {
	ApprovedGuidanceSelector,
	EligibleHazardResolver,
	PackageEligibilityValidator,
	TripSafetyContextResolver,
} from "./package-policy";
import { PublishedOfflineSafetySources } from "./published-offline-safety-sources";
import { PublishedPackageFreshnessSource } from "./published-package-freshness.source";

@Module({
	providers: [
		NchmfSafetyService,
		VndmsSafetyService,
		PackageHazardCollector,
		PackageCamperPreparationService,
		PackageDepartureNotificationsService,
		PackageActivationService,
		{ provide: PackageFreshnessSource, useClass: PublishedPackageFreshnessSource },
		OfflinePackagesRepository,
		OfflinePackagesService,
		OfflinePackagesWorker,
		PackageCoreReader,
		PackageArtifactBuilder,
		TripSafetyContextResolver,
		EligibleHazardResolver,
		ApprovedGuidanceSelector,
		PackageEligibilityValidator,
		{ provide: OfflineSafetySources, useClass: PublishedOfflineSafetySources },
		{ provide: PackageArtifactStorage, useClass: LocalPackageArtifactStorage },
	],
	exports: [
		OfflinePackagesService,
		PackageActivationService,
		PackageDepartureNotificationsService,
		PackageCamperPreparationService,
	],
})
export class OfflinePackagesModule {}
