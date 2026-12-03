import { Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { TripStatus } from "../trips/entities/trip.entity";
// biome-ignore lint/style/useImportType: Nest injection
import {
	type ApprovedGuidanceUnit,
	OfflineSafetySources,
	PackageFailure,
	type PackageManifest,
} from "./offline-packages.types";
import { hasAdditionalGuidance } from "./package-content";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { PackageCoreReader } from "./package-core.reader";
import { PackageFreshnessSource, type PackageSourceFreshness } from "./package-freshness.source";
// biome-ignore lint/style/useImportType: Nest injection metadata
import {
	ApprovedGuidanceSelector,
	EligibleHazardResolver,
	PackageEligibilityValidator,
	TripSafetyContextResolver,
	canonical,
	digest,
	selectedSourceFingerprint,
} from "./package-policy";

@Injectable()
export class PublishedPackageFreshnessSource extends PackageFreshnessSource {
	constructor(
		private readonly sources: OfflineSafetySources,
		private readonly coreReader: PackageCoreReader,
		private readonly contextResolver: TripSafetyContextResolver,
		private readonly hazardResolver: EligibleHazardResolver,
		private readonly selector: ApprovedGuidanceSelector,
		private readonly validator: PackageEligibilityValidator
	) {
		super();
	}
	async read(
		manager: EntityManager,
		tripId: string,
		packageId: string
	): Promise<PackageSourceFreshness> {
		const [pkg]: { manifest: PackageManifest; packagedGuidance?: ApprovedGuidanceUnit[] }[] =
			await manager.query(
				`SELECT manifest,provenance->'guidance' AS "packagedGuidance" FROM offline_packages WHERE trip_id=$1 AND id=$2`,
				[tripId, packageId]
			);
		if (!pkg) return { state: "unknown", expiresAt: null, reasonCodes: ["PACKAGE_NOT_FOUND"] };
		const trip = await this.coreReader.read(manager, tripId);
		// Departure is a separate lock. Starting the Trip alone does not change
		// the safety inputs captured for the locked package.
		const core =
			trip.status === TripStatus.ONGOING ? { ...trip, status: TripStatus.PUBLISHED } : trip;
		const safety = await this.sources.read(manager, core, false);
		const now = Date.now();
		const context = this.contextResolver.resolve(core, safety);
		const hazards = this.hazardResolver.resolve(safety, context, now);
		const guidance = this.selector.select(safety, context, now, hazards);
		let warningCodes: string[];
		try {
			warningCodes = this.validator.validateAvailable(
				core,
				safety,
				context,
				hazards,
				guidance,
				now
			);
		} catch (error) {
			if (!(error instanceof PackageFailure)) throw error;
			return { state: "unknown", expiresAt: null, reasonCodes: error.reasons };
		}
		if (
			digest(canonical(core)) !== pkg.manifest.snapshots.core ||
			(Array.isArray(pkg.packagedGuidance)
				? hasAdditionalGuidance(safety.guidance, pkg.packagedGuidance)
				: selectedSourceFingerprint(safety, guidance, hazards) !== pkg.manifest.snapshots.sources)
		)
			return { state: "expired", expiresAt: null, reasonCodes: ["SOURCE_CHANGED"] };
		// Only packaged authoritative alerts have an expiry. An unavailable feed must
		// not impose an expiry on the route or unchanged published documents.
		const expiries = hazards.map((hazard) => hazard.validUntil);
		if (!expiries.length)
			return { state: "current", expiresAt: null, reasonCodes: [], warningCodes };
		const expiresAt = expiries.sort((a, b) => Date.parse(a) - Date.parse(b))[0];
		return Date.parse(expiresAt) > Date.now()
			? { state: "current", expiresAt, reasonCodes: [], warningCodes }
			: { state: "expired", expiresAt, reasonCodes: ["SOURCE_EXPIRED"] };
	}
}
