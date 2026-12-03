import type { DataSource, EntityManager } from "typeorm";
import {
	fictionalPackageCore,
	fictionalPackageSafety,
} from "../../../test/support/offline-package-fixture";
import type { OfflinePackagesRepository } from "./offline-packages.repository";
import { OfflinePackagesService } from "./offline-packages.service";
import type { OfflineSafetySources, PackageJob, PackageMetadata } from "./offline-packages.types";
import type { PackageActivationService } from "./package-activation.service";
import type { PackageArtifactBuilder } from "./package-artifact.builder";
import type { PackageArtifactStorage } from "./package-artifact.storage";
import { hasAdditionalGuidance } from "./package-content";
import type { PackageCoreReader } from "./package-core.reader";
import {
	ApprovedGuidanceSelector,
	EligibleHazardResolver,
	PackageEligibilityValidator,
	TripSafetyContextResolver,
} from "./package-policy";

describe("document-driven immutable package versions", () => {
	const unit = () => fictionalPackageSafety().guidance[0];
	it("does not treat re-chunking, whitespace or a retry as new content", () => {
		const old = unit();
		const current = structuredClone(old);
		current.id = "new-unit-id";
		current.chunkSet.id = "new-chunk-set";
		current.chunkIds = ["new-chunk-id"];
		current.content = `\n ${old.content.replace(/ /g, "  ")} \n`;
		expect(hasAdditionalGuidance([old], [current])).toBe(false);
	});
	it("recognizes a new source or new relevant text, but not a removal", () => {
		const old = unit();
		const changed = structuredClone(old);
		changed.content += " Additional relevant instruction.";
		expect(hasAdditionalGuidance([old], [changed])).toBe(true);
		changed.content = old.content;
		changed.source.documentId = "new-published-document";
		expect(hasAdditionalGuidance([old], [changed])).toBe(true);
		expect(hasAdditionalGuidance([old], [])).toBe(false);
	});
	it.each([false, true])(
		"does not build/upload/increment an existing package on a repeated job (unrelated catalog addition=%s)",
		async (unrelated) => {
			const core = fictionalPackageCore();
			const safety = fictionalPackageSafety();
			const previous = structuredClone(safety.guidance);
			if (unrelated) {
				const ignored = structuredClone(safety.guidance[0]);
				ignored.source.documentId = "unrelated-source";
				ignored.applicableConditions = ["not-confirmed-for-this-trip"];
				safety.guidance.push(ignored);
			}
			const latest = {
				id: "existing-package",
				packagedGuidance: previous,
				manifest: {},
				artifact_key: "existing.zip",
				sha256: "digest",
				size_bytes: 10,
			};
			const manager = {
				query: jest.fn(async (sql: string) => {
					if (sql.includes("max(package_version)")) return [{ version: 2 }];
					if (sql.includes("FROM offline_packages p")) return [latest];
					return [];
				}),
			};
			const db = {
				transaction: jest.fn(async (...args: unknown[]) =>
					(args.at(-1) as (manager: unknown) => Promise<unknown>)(manager)
				),
			};
			const jobs = { assertLease: jest.fn(), complete: jest.fn() };
			const builder = { build: jest.fn(), verify: jest.fn() };
			const storage = {
				read: jest.fn().mockResolvedValue(Buffer.from("existing")),
				put: jest.fn(),
			};
			const service = new OfflinePackagesService(
				db as unknown as DataSource,
				jobs as unknown as OfflinePackagesRepository,
				{ read: jest.fn().mockResolvedValue(core) } as unknown as PackageCoreReader,
				{
					prepare: jest.fn(),
					read: jest.fn().mockResolvedValue(safety),
				} as unknown as OfflineSafetySources,
				new TripSafetyContextResolver(),
				new EligibleHazardResolver(),
				new ApprovedGuidanceSelector(),
				new PackageEligibilityValidator(),
				builder as unknown as PackageArtifactBuilder,
				storage as unknown as PackageArtifactStorage,
				{} as PackageActivationService
			);
			const job = { id: "repeat-job", trip_id: core.tripId } as PackageJob;
			await service.generate(job);
			expect(builder.build).not.toHaveBeenCalled();
			expect(storage.put).not.toHaveBeenCalled();
			expect(jobs.complete).toHaveBeenCalledWith(
				manager as unknown as EntityManager,
				job,
				latest as unknown as PackageMetadata
			);
		}
	);
});
