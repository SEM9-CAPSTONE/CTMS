/**
 * CTMS MASTER DATABASE SEED SCRIPT
 *
 * Consolidates all seed scenarios into a single idempotent script:
 * 1. Admin & Porter Accounts & Qualifications
 * 2. Host & Baseline Trekking Route
 * 3. Trips, Campsites, Routes, Equipment Catalog, Campers & Bookings
 * 4. Weather Risk Assessment Scenarios (Green & Red routes)
 * 5. Camper Refund & Dispute Scenarios (Pre-trip cancellation, Post-completion complaint, Already refunded)
 * 6. Settlements, Host Wallets & Payout Requests
 * 7. User Bank Accounts (Host & Camper)
 * 8. Offline Device Telemetry & Sync Scenarios (CTMS-067)
 * 9. Content Moderation Reports
 */
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { hash } from "bcrypt";
import { PDFDocument, StandardFonts } from "pdf-lib";
import type { DataSource, EntityManager } from "typeorm";
import {
	DEFAULT_CANCELLATION_POLICY,
	minorToMoney,
	moneyToMinor,
	parseCancellationPolicy,
} from "../modules/bookings/cancellation-policy";
import { InAppNotificationType } from "../modules/in-app-notifications/in-app-notification.entity";
import { InAppNotificationsService } from "../modules/in-app-notifications/in-app-notifications.service";
import {
	ChunkSetStatus,
	EMBEDDING_DIMENSIONS,
	MAX_TOKENS,
	chunkConfiguration,
} from "../modules/knowledge-chunks/knowledge-chunks.types";
import {
	Classification,
	DocumentStatus,
	MedicalStatus,
	RightsStatus,
	type SourceMetadata,
	type SourceRights,
} from "../modules/survival-documents/survival-documents.types";
import { MAX_TRIP_IMAGES } from "../modules/trips/services/trip-images.service";
import dataSource from "../shared/database/data-source";

import { randomUUID } from "node:crypto";
import { CheckpointArrivalsRepository } from "../modules/checkpoint-arrivals/checkpoint-arrivals.repository";
import type {
	NormalizedPackageHazard,
	PackageCore,
	PackageMetadata,
	PackageSafetyInputs,
} from "../modules/offline-packages/offline-packages.types";
import { PackageArtifactBuilder } from "../modules/offline-packages/package-artifact.builder";
import { LocalPackageArtifactStorage } from "../modules/offline-packages/package-artifact.storage";
import { PackageCoreReader } from "../modules/offline-packages/package-core.reader";
import {
	TripSafetyContextResolver,
	canonical,
	digest,
	sourceFingerprint,
} from "../modules/offline-packages/package-policy";
import { readVerifiedPackageRoute } from "../modules/offline-packages/package-route.reader";
import {
	DEFAULT_TERMS_EFFECTIVE_DATE,
	DEFAULT_TERMS_SUMMARY,
	DEFAULT_TERMS_TITLE,
	DEFAULT_TERMS_V1_SECTIONS,
	DEFAULT_TERMS_VERSION,
} from "../modules/terms/terms-content";
import { CheckpointType } from "../modules/trekking-routes/entities/checkpoint.entity";
import { WaypointType } from "../modules/trips/entities/trip-waypoint.entity";
import { TripStatus, TripType } from "../modules/trips/entities/trip.entity";
import { PENALTY_PAYMENT_DAYS } from "../modules/trips/weather-decisions/host-weather-penalty.policy";
import { AUTO_CANCEL_WEATHER_REASON } from "../modules/trips/weather-decisions/trip-weather-decision.service";

import { BookingsRepository } from "../modules/bookings/bookings.repository";
import { FinancialAdjustment } from "../modules/bookings/entities/financial-adjustment.entity";
import { Payment } from "../modules/bookings/entities/payment.entity";
import { WalletTransactionType } from "../modules/bookings/entities/wallet-transaction.entity";
import { PaymentsRepository } from "../modules/bookings/payments.repository";
import { RefundOrigin } from "../modules/bookings/refund-policy";
import { RefundsService } from "../modules/bookings/refunds.service";
import { PORTER_PROPOSAL_RADIUS_METERS } from "../modules/danger-zone-proposals/danger-zone-proposals.constants";
import { DangerZoneProposalsRepository } from "../modules/danger-zone-proposals/danger-zone-proposals.repository";
import { DangerZoneProposalsService } from "../modules/danger-zone-proposals/danger-zone-proposals.service";
import { Booking } from "../modules/profiles/entities/booking.entity";
import { ROUTE_DEVIATION_ANALYSIS_VERSION } from "../modules/route-deviation-analysis/route-deviation-analysis.constants";
import { HotspotReviewService } from "../modules/safety-hotspots/hotspot-review.service";
import { SafetyHotspotStatus } from "../modules/safety-hotspots/safety-hotspots.enums";
import { SafetyHotspotsRepository } from "../modules/safety-hotspots/safety-hotspots.repository";
import { SafetyHotspotsService } from "../modules/safety-hotspots/safety-hotspots.service";
import {
	RouteDangerZone,
	RouteDangerZoneSeverity,
} from "../modules/trekking-routes/entities/route-danger-zone.entity";
import { RouteDangerZonesRepository } from "../modules/trekking-routes/repositories/route-danger-zones.repository";
import { RouteDangerZonesService } from "../modules/trekking-routes/services/route-danger-zones.service";
import { UserRole } from "../modules/users/entities/user.entity";
import { RiskLevel } from "../modules/weather/entities/weather-risk-assessment.entity";
import { WeatherRiskRule } from "../modules/weather/entities/weather-risk-rule.entity";
import { scoreWeatherReading } from "../modules/weather/services/weather-risk-scoring";

// ==========================================================================
// consolidate-financial-hosts.ts (consolidated into the master seed)
// ==========================================================================

interface WalletRow {
	id: string;
	balance: string;
}
interface LegacyHost {
	id: string;
	fullName: string;
}

/** Retire only the four accounts created by the former financial fixture seed. */
export async function consolidateFinancialHosts(
	manager: EntityManager,
	hostId: string,
	adminId: string,
	fixtureId: (group: number, index: number) => string
): Promise<string> {
	await manager.query(
		"INSERT INTO host_wallets (host_id, balance) VALUES ($1, '0.00') ON CONFLICT (host_id) DO NOTHING",
		[hostId]
	);
	const wallets: WalletRow[] = await manager.query(
		"SELECT id, balance FROM host_wallets WHERE host_id = $1 FOR UPDATE",
		[hostId]
	);
	const wallet = wallets[0];
	let balanceMinor = moneyToMinor(wallet.balance);
	for (let index = 1; index <= 4; index++) {
		const hosts: LegacyHost[] = await manager.query(
			`SELECT id, full_name AS "fullName" FROM users
			 WHERE id = $1 AND email = $2 AND status <> 'deleted' FOR UPDATE`,
			[fixtureId(1, index), `host.adjustment.${index}@ctms.local`]
		);
		const legacy = hosts[0];
		if (!legacy) continue;
		const oldWallets: WalletRow[] = await manager.query(
			"SELECT id, balance FROM host_wallets WHERE host_id = $1 FOR UPDATE",
			[legacy.id]
		);
		const oldWallet = oldWallets[0];
		const transferredMinor = oldWallet ? moneyToMinor(oldWallet.balance) : 0n;
		const previousBalance = minorToMoney(balanceMinor);
		if (oldWallet && transferredMinor > 0n) {
			balanceMinor += transferredMinor;
			await manager.query(
				"UPDATE host_wallets SET balance = '0.00', updated_at = now() WHERE id = $1",
				[oldWallet.id]
			);
			await manager.query(
				`INSERT INTO wallet_transactions (id, wallet_id, type, net_amount, balance_after, description, created_at)
				 VALUES ($1, $2, $3, $4, '0.00', 'Chuyển số dư về ví chính', clock_timestamp()),
				 ($5, $6, $7, $8, $9, 'Tiếp nhận số dư vào ví chính', clock_timestamp())`,
				[
					fixtureId(8, 1000 + index),
					oldWallet.id,
					WalletTransactionType.WALLET_TRANSFER_DEBIT,
					minorToMoney(-transferredMinor),
					fixtureId(8, 2000 + index),
					wallet.id,
					WalletTransactionType.WALLET_TRANSFER_CREDIT,
					minorToMoney(transferredMinor),
					minorToMoney(balanceMinor),
				]
			);
		}
		// Keep original ledger entries, bank references and audit snapshots in place.
		for (const table of [
			"trekking_routes",
			"trips",
			"settlements",
			"financial_adjustments",
			"payouts",
		]) {
			await manager.query(`UPDATE "${table}" SET host_id = $1 WHERE host_id = $2`, [
				hostId,
				legacy.id,
			]);
		}
		await manager.query(
			"UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE user_id = $1",
			[legacy.id]
		);
		await manager.query("UPDATE users SET status = 'deleted', updated_at = now() WHERE id = $1", [
			legacy.id,
		]);
		await manager.query(
			`INSERT INTO audit_logs (actor_id, action, target_type, target_id, before, after, reason)
			 VALUES ($1, 'financial.host_account_consolidated', 'host_wallet', $2, $3::jsonb, $4::jsonb,
			 'Chuyển số dư và dữ liệu người tổ chức về tài khoản chính.')`,
			[
				adminId,
				wallet.id,
				JSON.stringify({
					sourceHostId: legacy.id,
					sourceHostName: legacy.fullName,
					walletBalance: previousBalance,
				}),
				JSON.stringify({
					hostId,
					transferredAmount: minorToMoney(transferredMinor),
					walletBalance: minorToMoney(balanceMinor),
				}),
			]
		);
	}
	if (minorToMoney(balanceMinor) !== wallet.balance) {
		await manager.query("UPDATE host_wallets SET balance = $1, updated_at = now() WHERE id = $2", [
			minorToMoney(balanceMinor),
			wallet.id,
		]);
	}
	return wallet.id;
}

// ==========================================================================
// financial-adjustments.seed.ts (consolidated into the master seed)
// ==========================================================================

const FINANCIAL_ADJUSTMENT_SCENARIOS = [
	{
		index: 1,
		title: "Cắm trại suối Lương – Chân đèo Hải Vân",
		previousTitle: "Trekking vườn quốc gia Bạch Mã",
		description:
			"Cắm trại bên dòng suối Lương dưới chân đèo Hải Vân, tắm suối và nướng cá buổi tối.",
		previousDescription:
			"Khám phá các cung đường rừng và điểm ngắm cảnh tại vườn quốc gia Bạch Mã.",
		path: "108.13305 16.140694, 108.13256 16.141153, 108.131999 16.141506, 108.131274 16.141589, 108.130626 16.141399, 108.129953 16.141335, 108.129744 16.141954, 108.129354 16.14248, 108.13002 16.142649, 108.13045 16.142143, 108.131435 16.142316, 108.132495 16.142062, 108.133294 16.141948, 108.134279 16.141986, 108.13493 16.14222, 108.134724 16.142955, 108.134044 16.142796, 108.133339 16.142884, 108.132498 16.143111, 108.131621 16.143661, 108.131599 16.144541, 108.131428 16.145206, 108.130527 16.144909, 108.129763 16.1447, 108.129321 16.144141, 108.128803 16.143571, 108.128105 16.143927, 108.126382 16.143837, 108.125666 16.14387, 108.124695 16.144099, 108.124559 16.144808, 108.124422 16.145493, 108.123759 16.145601, 108.123206 16.145968, 108.1231 16.146383",
		notes: "Khoản thu thừa đã được xác minh và chuyển xử lý hoàn tiền sau quyết toán.",
		amount: 600000,
		bookings: 1,
		paidOut: false,
		reason: "Khách đã thanh toán thừa, cần hoàn lại sau khi chuyến đi đã quyết toán.",
	},
	{
		index: 2,
		previousTitle: null,
		title: "Khám phá bán đảo Sơn Trà",
		description:
			"Đi bộ khám phá bán đảo Sơn Trà, ngắm biển và tìm hiểu hệ sinh thái rừng ven biển.",
		previousDescription: null,
		path: "108.265916 16.100241, 108.266582 16.098856, 108.267272 16.097886, 108.267867 16.097163, 108.269256 16.097728, 108.269448 16.100152, 108.269733 16.100985, 108.270817 16.101117, 108.27148 16.100561, 108.273103 16.100011, 108.274027 16.100013, 108.274935 16.100847, 108.275799 16.10063, 108.275731 16.099512, 108.276438 16.098329, 108.277465 16.098592, 108.27872 16.098634, 108.279687 16.09844, 108.280769 16.098872, 108.281116 16.100163, 108.280936 16.101249, 108.281103 16.102325, 108.281736 16.103169, 108.282718 16.103617, 108.283598 16.103898, 108.284589 16.103797, 108.285587 16.104101, 108.286467 16.104464, 108.287334 16.10478, 108.288579 16.105093, 108.289499 16.105419, 108.290417 16.106038, 108.291467 16.106404, 108.291999 16.106511",
		notes: "Đã xác định khoản cần thu hồi từ người tổ chức để xử lý yêu cầu hoàn tiền cho khách.",
		amount: 900000,
		bookings: 1,
		paidOut: true,
		reason: "Cần hoàn tiền cho khách nhưng chủ chuyến đã rút tiền, đang chờ thu hồi thủ công.",
	},
	{
		index: 3,
		previousTitle: null,
		title: "Chinh phục đèo Hải Vân",
		description:
			"Chuyến đi trong ngày qua sườn Nam Hải Vân, dừng ngắm vịnh Đà Nẵng và Làng Vân dưới chân đèo.",
		previousDescription: null,
		path: "108.130416 16.177447, 108.129875 16.178346, 108.130444 16.179404, 108.131082 16.180329, 108.130992 16.181178, 108.131252 16.182091, 108.131425 16.183078, 108.131462 16.184202, 108.131477 16.18528, 108.132122 16.186075, 108.133295 16.186468, 108.134185 16.186268, 108.135456 16.185394, 108.136429 16.184857, 108.135761 16.185431, 108.134597 16.186781, 108.133973 16.187385, 108.132742 16.187347, 108.131653 16.187331, 108.13078 16.187278, 108.131052 16.188294, 108.131331 16.189088, 108.131045 16.190109, 108.131074 16.191038, 108.131144 16.191906, 108.130876 16.19278, 108.131203 16.193577, 108.131827 16.194337, 108.132416 16.194953, 108.133427 16.194963, 108.134289 16.195357, 108.135026 16.195821, 108.13482 16.196662, 108.134452 16.197561, 108.134012 16.198492, 108.133292 16.199112, 108.13271 16.199317",
		notes: "Khoản thu thừa đã được đối chiếu và khấu trừ từ số dư ví người tổ chức.",
		amount: 250000,
		bookings: 2,
		paidOut: false,
		reason: "Hoàn lại khoản thu thừa cho khách sau quyết toán, ví chủ chuyến còn đủ số dư.",
	},
	{
		index: 4,
		title: "Săn mây đỉnh Bàn Cờ – Sơn Trà",
		previousTitle: "Săn mây trên đỉnh Langbiang",
		description:
			"Leo đỉnh Bàn Cờ trước bình minh, ngắm mây phủ bán đảo Sơn Trà và toàn cảnh vịnh Đà Nẵng.",
		previousDescription: "Hành trình lên đỉnh Langbiang, ngắm biển mây và toàn cảnh cao nguyên.",
		path: "108.249486 16.112377, 108.250907 16.111058, 108.252677 16.111772, 108.251314 16.113083, 108.251048 16.115113, 108.24965 16.117013, 108.24883 16.118683, 108.248516 16.120516, 108.248657 16.122758, 108.247478 16.124535, 108.246323 16.126047, 108.244406 16.126682, 108.242437 16.127156, 108.241653 16.129786, 108.241878 16.131626, 108.242501 16.133373, 108.244393 16.134121, 108.245831 16.135377, 108.248173 16.135744, 108.250202 16.13521, 108.25133 16.133573, 108.253828 16.132973, 108.256965 16.133043, 108.258432 16.131222, 108.260004 16.130034, 108.261786 16.12798, 108.263323 16.126679, 108.265271 16.125704, 108.267172 16.124511, 108.26863 16.123105, 108.26973 16.121614, 108.271606 16.119784",
		notes: null,
		amount: 450000,
		bookings: 2,
		paidOut: false,
		reason: null,
	},
] as const;

// Identify old fixture annotations without touching administrator-authored notes.
const LEGACY_ADJUSTMENT_NOTE = "Dữ liệu mẫu CTMS-114 để thử trên giao diện.";
const LEGACY_TRIP_DESCRIPTION = "Dữ liệu mẫu CTMS-114 để thử quản lý khoản hoàn và thu hồi.";
const LEGACY_ROUTE_DESCRIPTION = "Tuyến mẫu để xem và thử xử lý điều chỉnh tài chính.";

function fixtureId(group: number, index: number): string {
	return `d1140000-${String(group).padStart(4, "0")}-4114-8114-${String(index).padStart(12, "0")}`;
}

/** Adds isolated demo financial chains; reruns preserve all existing records and UI actions. */
export async function seedFinancialAdjustments(): Promise<void> {
	if (!dataSource.isInitialized) await dataSource.initialize();
	const users: Array<{ id: string; email: string; fullName: string }> = await dataSource.query(
		'SELECT id, email, full_name AS "fullName" FROM users WHERE email = ANY($1)',
		[["admin@ctms.local", "host@ctms.local", "camper@ctms.local"]]
	);
	const admin = users.find((user) => user.email === "admin@ctms.local");
	const host = users.find((user) => user.email === "host@ctms.local");
	const camper = users.find((user) => user.email === "camper@ctms.local");
	if (!admin || !host || !camper) {
		throw new Error(
			"Cần có các tài khoản mẫu admin, host và camper trước khi thêm dữ liệu điều chỉnh."
		);
	}

	await dataSource.transaction(async (manager) => {
		const walletId = await consolidateFinancialHosts(manager, host.id, admin.id, fixtureId);
		await manager.query("UPDATE users SET full_name = $1 WHERE id = $2 AND full_name = $3", [
			"Nguyễn Văn An",
			camper.id,
			"Nguyễn Văn An",
		]);
		await manager.query(
			"UPDATE user_bank_accounts SET account_holder_name = $1 WHERE user_id = $2 AND account_holder_name = $3",
			["NGUYEN VAN AN", camper.id, "CAMPER NGUYEN VAN AN"]
		);
		for (const scenario of FINANCIAL_ADJUSTMENT_SCENARIOS) {
			const { index, amount, bookings, paidOut } = scenario;
			const hostId = host.id;
			const routeId = fixtureId(2, index);
			const tripId = fixtureId(3, index);
			const settlementId = fixtureId(6, index);
			const gross = amount * bookings;
			const fee = gross * 0.05;
			const net = gross - fee;
			await manager.query(
				`INSERT INTO trekking_routes
				 (id, host_id, name, description, route_geom, length_meters, difficulty, expected_duration_minutes, status)
				 VALUES ($1, $2, $3, $4,
				 ST_GeogFromText($5), 3000, 'moderate', 240, 'active')
				 ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, route_geom = EXCLUDED.route_geom`,
				[
					routeId,
					hostId,
					scenario.title,
					scenario.description,
					`SRID=4326;LINESTRING(${scenario.path})`,
				]
			);
			await manager.query(
				`INSERT INTO trips (id, host_id, route_id, title, description, trip_type, duration_nights,
				 starts_at, ends_at, meeting_point, booking_deadline, capacity_min, capacity_max, seats_taken,
				 price_per_person, status)
				 VALUES ($1, $2, $3, $4, $7, 'day_trip', 0,
				 now() - interval '8 days', now() - interval '7 days',
				 ST_GeogFromText($8), now() - interval '9 days', 1, 10, $5, $6, 'completed')
				 ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, meeting_point = EXCLUDED.meeting_point`,
				[
					tripId,
					hostId,
					routeId,
					scenario.title,
					bookings,
					amount.toFixed(2),
					scenario.description,
					`SRID=4326;POINT(${scenario.path.split(",")[0]})`,
				]
			);
			// Replace only text this seed wrote earlier; descriptions a Host edited stay as they are.
			const replaceableDescriptions = [
				LEGACY_TRIP_DESCRIPTION,
				LEGACY_ROUTE_DESCRIPTION,
				scenario.previousDescription,
			].filter((text): text is string => Boolean(text));
			await manager.query(
				"UPDATE trips SET description = $1 WHERE id = $2 AND description = ANY($3)",
				[scenario.description, tripId, replaceableDescriptions]
			);
			await manager.query(
				"UPDATE trekking_routes SET description = $1 WHERE id = $2 AND description = ANY($3)",
				[scenario.description, routeId, replaceableDescriptions]
			);
			if (scenario.notes) {
				await manager.query(
					`UPDATE financial_adjustments SET notes = replace(notes, $1, $2)
					 WHERE booking_id = $3 AND strpos(notes, $1) > 0`,
					[LEGACY_ADJUSTMENT_NOTE, scenario.notes, fixtureId(4, index)]
				);
			}
			for (let bookingIndex = 0; bookingIndex < bookings; bookingIndex++) {
				const bookingId = fixtureId(4, index + bookingIndex * 100);
				const paymentId = fixtureId(5, index + bookingIndex * 100);
				await manager.query(
					`INSERT INTO bookings (id, trip_id, user_id, num_people, status, payment_status,
					 trip_starts_at_snapshot, trip_ends_at_snapshot, base_price, total_amount, completed_at)
					 SELECT $1, id, $2, 1, 'completed', 'paid', starts_at, ends_at, $3, $3, ends_at
					 FROM trips WHERE id = $4 ON CONFLICT (id) DO NOTHING`,
					[bookingId, camper.id, amount.toFixed(2), tripId]
				);
				await manager.query(
					`INSERT INTO payments (id, booking_id, amount, type, status, idempotency_key, request_fingerprint, provider_reference)
					 VALUES ($1, $2, $3, 'charge', 'succeeded', $4, $4, $4) ON CONFLICT (id) DO NOTHING`,
					[paymentId, bookingId, amount.toFixed(2), `seed-ctms114-charge-${index}-${bookingIndex}`]
				);
			}
			await manager.query(
				`INSERT INTO settlements (id, trip_id, host_id, settlement_base, commission_rate, platform_fee, net_amount, settled_at)
				 VALUES ($1, $2, $3, $4, '0.0500', $5, $6, now() - ($7 * interval '1 day')) ON CONFLICT (id) DO NOTHING`,
				[
					settlementId,
					tripId,
					hostId,
					gross.toFixed(2),
					fee.toFixed(2),
					net.toFixed(2),
					paidOut ? 5 : 3,
				]
			);
			const priorCredits: Array<{ id: string }> = await manager.query(
				"SELECT id FROM wallet_transactions WHERE id = $1",
				[fixtureId(8, index)]
			);
			if (priorCredits.length === 0) {
				const credited: Array<{ balance: string }> = await manager.query(
					"UPDATE host_wallets SET balance = balance + $1, updated_at = now() WHERE id = $2 RETURNING balance",
					[net.toFixed(2), walletId]
				);
				let balanceAfter = credited.length > 0 ? credited[0].balance : null;
				if (!balanceAfter) {
					const w: Array<{ balance: string }> = await manager.query(
						"SELECT balance FROM host_wallets WHERE id = $1",
						[walletId]
					);
					balanceAfter = w.length > 0 ? w[0].balance : net.toFixed(2);
				}
				await manager.query(
					`INSERT INTO wallet_transactions (id, wallet_id, settlement_id, trip_id, type,
				 base_amount, fee_amount, net_amount, balance_after, description, created_at)
				 VALUES ($1, $2, $3, $4, 'settlement_credit', $5, $6, $7, $9, $8, now() - ($10 * interval '1 day'))
				 ON CONFLICT (id) DO NOTHING`,
					[
						fixtureId(8, index),
						walletId,
						settlementId,
						tripId,
						gross.toFixed(2),
						fee.toFixed(2),
						net.toFixed(2),
						scenario.title,
						balanceAfter,
						paidOut ? 5 : 3,
					]
				);
			}
			// Wallet entries written by older versions of this seed carried the former Trip name or a
			// "[Mẫu] …" fixture label. Rename only that seed-written text; amounts stay untouched.
			await manager.query(
				`UPDATE wallet_transactions SET description = $1
				 WHERE id = $2 AND (description = $3 OR description LIKE '[Mẫu]%')`,
				[scenario.title, fixtureId(8, index), scenario.previousTitle ?? scenario.title]
			);
			await manager.query(
				`UPDATE wallet_transactions SET description = 'Rút tiền về tài khoản ngân hàng'
				 WHERE id = $1 AND description = 'Rút toàn bộ số dư ví mẫu'`,
				[fixtureId(8, index + 100)]
			);
			if (paidOut) {
				const payoutId = fixtureId(9, index);
				const priorPayouts: Array<{ id: string }> = await manager.query(
					"SELECT id FROM payouts WHERE id = $1",
					[payoutId]
				);
				if (priorPayouts.length === 0) {
					await manager.query(
						`INSERT INTO payouts (id, host_id, wallet_id, amount, status, bank_name, account_number,
					 account_holder_name, transaction_ref, created_at)
					 VALUES ($1, $2, $3, $4, 'succeeded', 'MB Bank', '0987612345', $5, 'FT261111428731',
					 now() - interval '4 days') ON CONFLICT (id) DO NOTHING`,
						[payoutId, hostId, walletId, net.toFixed(2), host.fullName]
					);
					const debited: Array<{ balance: string }> = await manager.query(
						"UPDATE host_wallets SET balance = balance - $1, updated_at = now() WHERE id = $2 RETURNING balance",
						[net.toFixed(2), walletId]
					);
					let debitedBalanceAfter = debited.length > 0 ? debited[0].balance : null;
					if (!debitedBalanceAfter) {
						const w: Array<{ balance: string }> = await manager.query(
							"SELECT balance FROM host_wallets WHERE id = $1",
							[walletId]
						);
						debitedBalanceAfter = w.length > 0 ? w[0].balance : "0.00";
					}
					await manager.query(
						`INSERT INTO wallet_transactions (id, wallet_id, payout_id, trip_id, type,
					 net_amount, balance_after, description, created_at)
					 VALUES ($1, $2, $3, $4, 'payout_debit', $5, $6, 'Rút tiền về tài khoản ngân hàng',
					 now() - interval '4 days') ON CONFLICT (id) DO NOTHING`,
						[
							fixtureId(8, index + 100),
							walletId,
							payoutId,
							tripId,
							(-net).toFixed(2),
							debitedBalanceAfter,
						]
					);
				}
			}
		}
	});

	const paymentsRepository = new PaymentsRepository(Payment, dataSource.manager);
	const service = new RefundsService(
		dataSource,
		paymentsRepository,
		new BookingsRepository(Booking, dataSource.manager)
	);
	for (const scenario of FINANCIAL_ADJUSTMENT_SCENARIOS) {
		const bookingId = fixtureId(4, scenario.index);
		if (
			scenario.reason &&
			!(await dataSource.getRepository(FinancialAdjustment).existsBy({ bookingId }))
		) {
			const request = await service.processRefund(
				camper.id,
				bookingId,
				`financial-refund-${scenario.index}`,
				{
					origin: RefundOrigin.CAMPER_COMPLAINT,
					reason: scenario.reason,
					bankName: "Vietcombank",
					accountNumber: "1012345678",
					accountHolderName: "NGUYEN VAN AN",
				},
				{ userRoles: [UserRole.CAMPER] }
			);
			await service.approveRefund(admin.id, request.refundId, { note: scenario.reason });
		}
		console.log(`${scenario.title} — ${host.fullName} (${host.email})`);
	}
	console.log(
		"Mở Quản lý tài chính → Hoàn tiền sau quyết toán, tìm theo tên chuyến đi hoặc người tổ chức."
	);
}

// ==========================================================================
// revenue-analytics.seed.ts (consolidated into the master seed)
// ==========================================================================

/**
 * CTMS-110 seed: area snapshots for existing Trips plus settled revenue history for
 * host@ctms.local in every inhabited Đà Nẵng district (Hoàng Sa is an offshore island district
 * with no trekking, so it has no Trip).
 *
 * Rules (AGENTS.md):
 * - Reuses host@ctms.local and camper@ctms.local; never creates accounts.
 * - Places, routes and coordinates are real locations in Đà Nẵng. No cover images are seeded:
 *   stock photos would not show the actual place, so the Host uploads real ones.
 * - Area backfill only fills Trips whose `area_code` is still empty; areas a Host already chose
 *   are left alone. No keys, statuses or money values of existing rows are changed.
 * - Ledger rows use fixed ids and `ON CONFLICT DO NOTHING`, so a re-run never rewrites a
 *   payment, refund or settlement. Only the descriptive fields of these seed Trips are refreshed.
 */

/** Title/route keywords → area. The first match wins; title is checked before route name. */
const AREA_KEYWORDS: Array<{ code: string; keywords: string[] }> = [
	{
		code: "DNG-HOA-VANG",
		keywords: [
			"bà nà",
			"núi chúa",
			"hòa bắc",
			"khe ram",
			"suối mơ",
			"hòa trung",
			"hòa vang",
			"hòa phú",
			"tà lang",
			"giàn bí",
			"cu đê",
		],
	},
	{ code: "DNG-LIEN-CHIEU", keywords: ["hải vân", "làng vân", "nam ô", "suối lương"] },
	{ code: "DNG-NGU-HANH-SON", keywords: ["ngũ hành sơn", "non nước", "huyền không", "thủy sơn"] },
	{ code: "DNG-HAI-CHAU", keywords: ["sông hàn", "cầu rồng"] },
	{ code: "DNG-THANH-KHE", keywords: ["thanh bình", "thanh khê"] },
	{ code: "DNG-CAM-LE", keywords: ["cẩm lệ", "la hường"] },
	{
		code: "DNG-SON-TRA",
		keywords: ["sơn trà", "voọc", "bàn cờ", "tiên sa", "mũi nghê", "bãi bụt", "chùa linh ứng"],
	},
];

/**
 * Older performance-report seed Trips that were set outside Đà Nẵng, moved to real Đà Nẵng places.
 * `from` is the former title so existing databases are renamed in place.
 */
export const DA_NANG_TRIP_MOVES = [
	{
		from: "Trekking Tà Năng - Phan Dũng (Lâm Đồng)",
		title: "Trekking Tà Lang – Giàn Bí, bản làng Cơ Tu Hòa Bắc",
		description:
			"Băng rừng Hòa Bắc vào thôn Tà Lang, Giàn Bí, ngủ nhà sàn và nghe già làng Cơ Tu kể chuyện bản.",
		routeName: "Khe Ram - Suối Mơ - Rừng Hòa Bắc",
	},
	{
		from: "Khám phá Rừng Tràm Trà Sư (An Giang)",
		title: "Chèo kayak sông Cu Đê – Hòa Bắc",
		description:
			"Chèo kayak xuôi dòng Cu Đê giữa hai bờ núi Hòa Bắc, dừng tắm suối và ăn trưa bên bãi sỏi.",
		routeName: "Khe Ram - Suối Mơ - Rừng Hòa Bắc",
	},
	{
		from: "Chinh phục đỉnh Bidoup Núi Bà (Lâm Đồng)",
		title: "Xuyên rừng Bà Nà – Chinh phục đỉnh Núi Chúa",
		description:
			"Leo xuyên rừng nguyên sinh Bà Nà, cắm trại trên sườn núi và đón bình minh trên đỉnh Núi Chúa.",
		routeName: "Rừng Nguyên Sinh Bà Nà - Núi Chúa",
	},
	{
		from: "Khám phá VQG Cát Tiên (Đồng Nai)",
		title: "Ngắm voọc chà vá chân nâu – Rừng Sơn Trà",
		description:
			"Đi bộ nhẹ trong rừng Sơn Trà buổi sáng sớm, quan sát đàn voọc chà vá chân nâu kiếm ăn trên tán cây.",
		routeName: "Bán Đảo Sơn Trà Discovery",
	},
	{
		from: "Chinh phục đỉnh Fansipan 3N2Đ Chạm Đỉnh Mây (Lào Cai)",
		title: "Chinh phục đỉnh Núi Chúa – Rừng Bà Nà",
		description:
			"Trekking xuyên rừng Bà Nà lên đỉnh Núi Chúa, nghỉ qua đêm và đón bình minh giữa núi rừng Hòa Vang.",
		routeName: "Cung đường đỉnh Núi Chúa – Bà Nà",
	},
	{
		from: "Cung đường săn mây Tà Xùa (Sơn La)",
		title: "Săn mây Bà Nà – Bình minh trên đỉnh núi",
		description:
			"Men theo đường mòn rừng Bà Nà, dừng nghỉ trên sườn núi và ngắm mây sớm trên thung lũng Hòa Vang.",
		routeName: "Cung đường đỉnh Núi Chúa – Bà Nà",
	},
	{
		from: "Thám hiểm Thác Bản Giốc & Pác Bó (Cao Bằng)",
		title: "Khám phá thác Tóc Tiên – Rừng Bà Nà",
		description:
			"Khám phá cảnh quan thác Tóc Tiên và những đoạn đường rừng dưới chân núi Bà Nà, nghỉ đêm giữa thiên nhiên Hòa Vang.",
		routeName: "Cung đường đỉnh Núi Chúa – Bà Nà",
	},
	{
		from: "Bạch Mộc Lương Tử Expedition (Lai Châu)",
		title: "Xuyên rừng Bà Nà – Hành trình qua suối",
		description:
			"Theo đường mòn dưới tán rừng Bà Nà, vượt những đoạn suối cạn và cắm trại trên sườn núi Hòa Vang.",
		routeName: "Cung đường đỉnh Núi Chúa – Bà Nà",
	},
	{
		from: "Săn mây Y Tý - Bát Xát (Lào Cai)",
		title: "Săn mây đỉnh Núi Chúa – Hòa Vang",
		description:
			"Đi bộ xuyên rừng Bà Nà, nghỉ qua đêm trên sườn Núi Chúa và đón biển mây trong ánh bình minh.",
		routeName: "Cung đường đỉnh Núi Chúa – Bà Nà",
	},
	{
		from: "Trekking Mù Cang Chải mùa vàng (Yên Bái)",
		title: "Trekking rừng Bà Nà – Khám phá thác và suối",
		description:
			"Khám phá những lối mòn rừng Bà Nà, dừng chân bên suối và trải nghiệm cắm trại ở vùng núi Hòa Vang.",
		routeName: "Cung đường đỉnh Núi Chúa – Bà Nà",
	},
] as const;

// Legacy text is lookup metadata only; none of these old labels are inserted.
export const DA_NANG_SEED_TITLE_UPDATES: ReadonlyArray<readonly [string, string]> = [
	...DA_NANG_TRIP_MOVES.map((move) => [move.from, move.title] as const),
	["Trekking Fansipan 3N2Đ Chạm Đỉnh Mây (Lào Cai)", "Chinh phục đỉnh Núi Chúa – Rừng Bà Nà"],
	["[CTMS-024] Khám Phá Bán Đảo Sơn Trà (Bình thường - Còn 12 chỗ)", "Khám Phá Bán Đảo Sơn Trà"],
	[
		"[CTMS-024] Hải Vân Quan - Vịnh Làng Vân (Khẩn cấp: Chỉ còn 2 chỗ)",
		"Hải Vân Quan - Vịnh Làng Vân",
	],
	[
		"[CTMS-024] Thám Hiểm Rừng Bà Nà - Núi Chúa (Đã Hết Chỗ - 0 chỗ)",
		"Thám Hiểm Rừng Bà Nà - Núi Chúa",
	],
	[
		"[CTMS-024] Trekking Khe Ram - Rừng Hòa Bắc (Sắp hết hạn - Còn 8h)",
		"Trekking Khe Ram - Rừng Hòa Bắc",
	],
	[
		"[CTMS-024] Sơn Trà Sunset Trekking Mũi Nghê (Đã Hết Hạn Đặt Vé)",
		"Sơn Trà – Hoàng hôn Mũi Nghê",
	],
	[
		"[Tháng 12] Cắm Trại Đêm Vịnh Làng Vân & Trekking Đèo Hải Vân",
		"Cắm Trại Đêm Vịnh Làng Vân & Trekking Đèo Hải Vân",
	],
	[
		"[Tháng 12] Khám Phá Rừng Nguyên Sinh Sơn Trà - Đỉnh Bàn Cờ",
		"Khám Phá Rừng Nguyên Sinh Sơn Trà - Đỉnh Bàn Cờ",
	],
	["[CTMS-024] Thám Hiểm Rừng Hòa Bắc (Chờ Admin phê duyệt)", "Thám Hiểm Rừng Hòa Bắc"],
	["[CTMS-024] Trekking Suối Mơ Hòa Vang (Bản nháp của Host)", "Trekking Suối Mơ Hòa Vang"],
	["[CTMS-024] Chinh Phục Đỉnh Núi Chúa (Đã hủy do thiếu người)", "Chinh Phục Đỉnh Núi Chúa"],
	["[H-09] Chuyến phân công Porter trùng lịch Khe Ram", "Trekking Khe Ram – Dòng suối giữa rừng"],
	["Trekking Bạch Mã 2N1Đ - Đủ điều kiện Quyết toán", "Trekking bán đảo Sơn Trà qua đêm"],
	["Chèo SUP Hồ Hòa Trung - Đang giữ 72h", "Chèo SUP hồ Hòa Trung"],
	["Khám phá Đỉnh Bàn Cờ - Bị giữ do Khiếu nại", "Khám phá Đỉnh Bàn Cờ"],
	["Cắm trại Đảo Điệp Sơn - Đã quyết toán thành công", "Cắm trại bãi Tiên Sa – Sơn Trà"],
	[
		"Trekking Sơn Trà - Đang Diễn Ra (CTMS-064 Offline Buffer Demo)",
		"Trekking Sơn Trà – Hành trình ven biển",
	],
	["Trekking Sơn Trà Hoàn Thành - Demo Khiếu Nại", "Trekking Nam Hải Vân – Khám phá rừng ven biển"],
	["Bạch Mã — Hết hạn chỉnh sửa", "Bà Nà – Đường rừng buổi sớm"],
	["[Demo thời tiết] Sơn Trà ngày nắng (còn 10 ngày)", "Sơn Trà – Đường mòn dưới tán rừng"],
	["[Demo thời tiết] Bà Nà mưa lớn (Host cần quyết định)", "Bà Nà – Khám phá rừng nguyên sinh"],
	["[Demo thời tiết] Hải Vân dông sét (Host chưa trả lời)", "Hải Vân – Dọc sườn núi ven biển"],
	[
		"[Demo thời tiết] Ngũ Hành Sơn gió mạnh (Host muốn giữ)",
		"Ngũ Hành Sơn – Hành trình qua các hang động",
	],
	["[Demo thời tiết] Cù Lao Chàm (Admin tạm dừng)", "Bãi Bắc – Dã ngoại bán đảo Sơn Trà"],
	["[Demo thời tiết] Bidoup (đã dời lịch vì mưa bão)", "Bà Nà – Hành trình qua suối và rừng"],
	["[Demo thời tiết] Lang Biang gió giật (ngưỡng và AI lệch)", "Đỉnh Bàn Cờ – Đón gió biển"],
	[
		"[Demo thời tiết] Mỹ Sơn mưa rào ngắn (ngưỡng và AI lệch)",
		"Suối Lương – Dạo bước dưới tán cây",
	],
	["[Demo thời tiết] Sơn Trà Tây (còn 10 giờ, Khẩn)", "Sơn Trà – Ngắm biển từ sườn phía tây"],
	[
		"[Demo thời tiết] Bà Nà Núi Chúa (còn 6,5 giờ, sắp tự huỷ)",
		"Núi Chúa – Khám phá đường rừng Hòa Vang",
	],
	[
		"[Demo thời tiết] Tiên Sa (hệ thống đã tự huỷ T-6h)",
		"Tiên Sa – Nghỉ dưỡng và dã ngoại ven biển",
	],
	["[Demo phạt] Hòa Bắc (đã miễn phạt)", "Hòa Bắc – Khám phá bản làng Cơ Tu"],
	["[Demo phạt] Lăng Cô (lần 1, bị từ chối miễn)", "Nam Ô – Đi bộ ven rạn đá"],
	["[Demo phạt] Bạch Mã (lần 2, chờ duyệt miễn)", "Bà Nà – Cắm trại giữa rừng xanh"],
	["[Demo phạt] Phú Ninh (lần 1)", "Hồ Hòa Trung – Dã ngoại bên hồ"],
	["[Demo phạt] Đèo Le (lần 2)", "Sông Cu Đê – Hành trình qua thung lũng"],
	["[Demo phạt] Núi Thần Tài (lần 3, quá hạn xem)", "Núi Thần Tài – Nghỉ chân bên suối"],
];

export const DA_NANG_SEED_ROUTE_UPDATES = [
	{
		from: "Cung đường Tà Năng - Phan Dũng",
		name: "Cung đường Tà Lang – Giàn Bí",
		path: "108.075019 16.117996, 108.076638 16.119109, 108.079239 16.119226, 108.08097 16.119445, 108.082517 16.118368, 108.083272 16.116764, 108.084546 16.115656, 108.085575 16.114167, 108.086605 16.112706, 108.087831 16.110913, 108.087348 16.108553, 108.086529 16.106629, 108.084933 16.107294, 108.083048 16.107685, 108.080957 16.107274, 108.078947 16.107247, 108.076808 16.108192, 108.075171 16.108749, 108.072833 16.109523, 108.071132 16.109793, 108.069351 16.109921, 108.067469 16.110981, 108.06589 16.11168, 108.063999 16.112615, 108.062382 16.113759, 108.061253 16.115289, 108.060078 16.116809, 108.058772 16.118057, 108.05759 16.119268, 108.05754 16.120886, 108.05761 16.122741, 108.056716 16.124135, 108.055829 16.125684, 108.055057 16.12419",
	},
	{
		from: "Cung đường Fansipan Trạm Tôn",
		name: "Cung đường đỉnh Núi Chúa – Bà Nà",
		path: "108.030206 16.003473, 108.030529 16.001835, 108.028709 16.002104, 108.027467 16.001189, 108.025501 16.002078, 108.0235 16.003044, 108.022757 16.001626, 108.020507 16.00127, 108.018807 16.000801, 108.01722 16.000512, 108.015671 16.000889, 108.014044 16.000867, 108.013775 15.999371, 108.014503 15.997919, 108.01277 15.998313, 108.011259 15.99926, 108.009722 15.998775, 108.00851 15.997736, 108.00697 15.997011, 108.005323 15.996582, 108.003777 15.996725, 108.001713 15.996429, 107.99982 15.995909, 107.998492 15.996704, 107.996738 15.997371, 107.995413 15.998434, 107.993715 15.998271, 107.992768 15.997121, 107.99304 15.995529, 107.99424 15.995496",
	},
	{
		from: "Đỉnh Núi Bidoup Trail",
		name: "Hải Vân Pass - Nam Hải Vân Trail",
		path: "108.130416 16.177447, 108.129875 16.178346, 108.130444 16.179404, 108.131082 16.180329, 108.130992 16.181178, 108.131252 16.182091, 108.131425 16.183078, 108.131462 16.184202, 108.131477 16.18528, 108.132122 16.186075, 108.133295 16.186468, 108.134185 16.186268, 108.135456 16.185394, 108.136429 16.184857, 108.135761 16.185431, 108.134597 16.186781, 108.133973 16.187385, 108.132742 16.187347, 108.131653 16.187331, 108.13078 16.187278, 108.131052 16.188294, 108.131331 16.189088, 108.131045 16.190109, 108.131074 16.191038, 108.131144 16.191906, 108.130876 16.19278, 108.131203 16.193577, 108.131827 16.194337, 108.132416 16.194953, 108.133427 16.194963, 108.134289 16.195357, 108.135026 16.195821, 108.13482 16.196662, 108.134452 16.197561, 108.134012 16.198492, 108.133292 16.199112, 108.13271 16.199317",
	},
	{
		from: "Cung Đường An Toàn (Mức Xanh)",
		name: "Đường mòn ven suối Lương",
		path: "108.13305 16.140694, 108.13256 16.141153, 108.131999 16.141506, 108.131274 16.141589, 108.130626 16.141399, 108.129953 16.141335, 108.129744 16.141954, 108.129354 16.14248, 108.13002 16.142649, 108.13045 16.142143, 108.131435 16.142316, 108.132495 16.142062, 108.133294 16.141948, 108.134279 16.141986, 108.13493 16.14222, 108.134724 16.142955, 108.134044 16.142796, 108.133339 16.142884, 108.132498 16.143111, 108.131621 16.143661, 108.131599 16.144541, 108.131428 16.145206, 108.130527 16.144909, 108.129763 16.1447, 108.129321 16.144141, 108.128803 16.143571, 108.128105 16.143927, 108.126382 16.143837, 108.125666 16.14387, 108.124695 16.144099, 108.124559 16.144808, 108.124422 16.145493, 108.123759 16.145601, 108.123206 16.145968, 108.1231 16.146383",
	},
	{
		from: "Cung Đường Bão Nguy Hiểm (Mức Đỏ)",
		name: "Đường rừng Nam Hải Vân",
		path: "108.129637 16.169717, 108.130387 16.170048, 108.130456 16.169309, 108.130144 16.168565, 108.1296 16.168034, 108.128929 16.167606, 108.128208 16.167879, 108.127564 16.168304, 108.126821 16.168091, 108.126258 16.168916, 108.12692 16.169654, 108.127742 16.169871, 108.128449 16.170232, 108.128891 16.171039, 108.129514 16.171993, 108.129868 16.173029, 108.129817 16.173777, 108.12967 16.174697, 108.129648 16.175535, 108.129994 16.176519, 108.130395 16.17724, 108.130037 16.178071, 108.129652 16.178714, 108.130444 16.179404, 108.130992 16.180047, 108.130988 16.180881, 108.131212 16.181849, 108.131326 16.182812, 108.131545 16.183557, 108.131463 16.184478, 108.131477 16.18528, 108.131883 16.185978, 108.133295 16.186468, 108.134185 16.186268, 108.135094 16.185684",
	},
	{
		from: "Cung đường Trekking Demo",
		name: "Đường dạo rừng Hòa Bắc",
		path: "108.075019 16.117996, 108.076638 16.119109, 108.07821 16.119281, 108.080393 16.119274, 108.082093 16.118803, 108.083186 16.117445, 108.084022 16.116118, 108.085325 16.114552, 108.086355 16.11307, 108.087522 16.111375, 108.087785 16.109903, 108.086798 16.107161, 108.084933 16.107294, 108.083048 16.107685, 108.081525 16.107498, 108.080119 16.107043, 108.078232 16.10759, 108.076808 16.108192, 108.075171 16.108749, 108.072833 16.109523, 108.071325 16.109852, 108.069736 16.109759, 108.068194 16.110635, 108.066775 16.111258, 108.06521 16.112072, 108.06349 16.112842, 108.062017 16.11423, 108.061014 16.11576, 108.059655 16.117036, 108.058464 16.11846, 108.057455 16.119528, 108.057774 16.121592, 108.05729 16.123211, 108.056554 16.124495, 108.055715 16.125724, 108.05506 16.124179",
	},
	{
		from: "Đồi Dương - Suối Lương Trail (Chờ Duyệt)",
		name: "Đồi Dương – Suối Lương",
		path: "108.131825 16.143334, 108.133293 16.142785, 108.13437 16.143005, 108.133339 16.142884, 108.131941 16.143376, 108.131599 16.144541, 108.130905 16.145262, 108.129763 16.1447, 108.129202 16.143898, 108.128105 16.143927, 108.126382 16.143837, 108.125079 16.143981, 108.124559 16.144808, 108.124407 16.145925, 108.12418 16.146942, 108.123469 16.147961, 108.123309 16.148922, 108.124018 16.14981, 108.124301 16.150742, 108.12392 16.151701, 108.124121 16.152673, 108.124151 16.153774, 108.125096 16.154403, 108.125425 16.155381, 108.125149 16.156337, 108.124118 16.156761, 108.123101 16.156858, 108.122127 16.156493, 108.121283 16.155952, 108.121287 16.15492, 108.120565 16.154119, 108.120117 16.153247, 108.120195 16.152204, 108.120484 16.151179, 108.119429 16.151049, 108.118485 16.151068",
	},
	{
		from: "Đỉnh Mẹ Suốt Cung Sạt Lở (Tạm Đóng)",
		name: "Đường mòn sườn núi Nam Hải Vân",
		path: "108.127998 16.165407, 108.127264 16.165404, 108.126781 16.165564, 108.126288 16.165525, 108.125994 16.165889, 108.125873 16.166519, 108.125925 16.167098, 108.126117 16.167575, 108.12642 16.16799, 108.126258 16.168916, 108.126498 16.169494, 108.127742 16.169871, 108.128233 16.169969, 108.128891 16.171039, 108.129187 16.171574, 108.129514 16.171993, 108.129868 16.173029, 108.129817 16.173777, 108.129789 16.174287, 108.12963 16.175072, 108.129648 16.175535, 108.129888 16.176163, 108.130096 16.176839, 108.130395 16.17724, 108.130416 16.177447",
	},
] as const;

export const DA_NANG_SEED_COPY_UPDATES: ReadonlyArray<readonly [string, string]> = [
	[
		"Chinh phục đỉnh Fansipan 3.143m ngắm biển mây Tây Bắc.",
		"Trekking xuyên rừng Bà Nà lên đỉnh Núi Chúa, nghỉ qua đêm và đón bình minh giữa núi rừng Hòa Vang.",
	],
	[
		"Chinh phục Nóc nhà Đông Dương 3.143m ngắm trọn biển mây Tây Bắc.",
		"Trekking xuyên rừng Bà Nà lên đỉnh Núi Chúa, nghỉ qua đêm và đón bình minh giữa núi rừng Hòa Vang.",
	],
	[
		"Check-in Sống lưng khủng long Háng Đồng và biển mây bồng bềnh nguyên sơ.",
		"Men theo đường mòn rừng Bà Nà, dừng nghỉ trên sườn núi và ngắm mây sớm trên thung lũng Hòa Vang.",
	],
	[
		"Chiêm ngưỡng thác nước tự nhiên đẹp nhất Việt Nam và dòng suối Lê-nin xanh ngọc.",
		"Khám phá cảnh quan thác Tóc Tiên và những đoạn đường rừng dưới chân núi Bà Nà, nghỉ đêm giữa thiên nhiên Hòa Vang.",
	],
	[
		"Kỳ vĩ đồi Muối và biển mây ngút ngàn trên độ cao 3.046m.",
		"Theo đường mòn dưới tán rừng Bà Nà, vượt những đoạn suối cạn và cắm trại trên sườn núi Hòa Vang.",
	],
	[
		"Cung đường ruộng bậc thang và biển mây ngút ngàn Lào Cai.",
		"Đi bộ xuyên rừng Bà Nà, nghỉ qua đêm trên sườn Núi Chúa và đón biển mây trong ánh bình minh.",
	],
	[
		"Ngắm những triền ruộng bậc thang La Pán Tẩn rực rỡ sắc vàng Tây Bắc.",
		"Khám phá những lối mòn rừng Bà Nà, dừng chân bên suối và trải nghiệm cắm trại ở vùng núi Hòa Vang.",
	],
	[
		"Cung trekking đẹp nhất miền Nam tại Lâm Đồng",
		"Cung đường xuyên rừng Hòa Bắc qua Tà Lang và Giàn Bí, men theo thung lũng sông Cu Đê.",
	],
	[
		"Chinh phục Nóc nhà Đông Dương tại Sa Pa, Lào Cai",
		"Đường mòn xuyên rừng Bà Nà lên đỉnh Núi Chúa, qua các đoạn dốc và điểm nghỉ dưới tán rừng.",
	],
	[
		"Cung đường trekking chinh phục đỉnh núi Bidoup",
		"Trekking sườn Nam Hải Vân, ngắm vịnh Làng Vân và rừng ven biển Đà Nẵng.",
	],
	[
		"Tuyến trekking thời tiết đẹp, đủ điều kiện an toàn đăng ký",
		"Đường đi ven suối Lương dưới chân đèo Hải Vân, qua các bãi đá và rừng cây râm mát.",
	],
	[
		"Tuyến đường rủi ro thời tiết MỨC ĐỎ - Tạm dừng nhận đăng ký mới",
		"Đường mòn rừng Nam Hải Vân qua các sườn dốc hướng ra biển, cần theo dõi thời tiết trước khi khởi hành.",
	],
	[
		"Tuyến đường mẫu cho kịch bản quyết toán",
		"Cung đường đi bộ dưới tán rừng Hòa Bắc, thích hợp dã ngoại và ngắm cảnh.",
	],
	[
		"Chuyến đi trong ngày qua cung đường đèo Hải Vân, dừng ngắm cảnh vịnh Đà Nẵng và Lăng Cô.",
		"Chuyến đi trong ngày qua sườn Nam Hải Vân, dừng ngắm vịnh Đà Nẵng và Làng Vân dưới chân đèo.",
	],
	[
		"Chuyến đi đã kết thúc cách đây 80 giờ, vượt qua mốc bảo lưu 72h và sẵn sàng quyết toán.",
		"Trekking đường rừng bán đảo Sơn Trà, nghỉ qua đêm bên biển và ngắm bình minh trên vịnh Đà Nẵng.",
	],
	[
		"Chuyến đi đã hoàn thành 90 giờ trước nhưng đang có yêu cầu khiếu nại hoàn tiền chưa xử lý.",
		"Khám phá các đường mòn lên Đỉnh Bàn Cờ, ngắm toàn cảnh rừng Sơn Trà và vịnh Đà Nẵng.",
	],
	[
		"Dữ liệu mẫu để test luồng thời tiết và phạt Host.",
		"Hành trình khám phá rừng và biển Đà Nẵng, theo dõi dự báo thời tiết trước giờ khởi hành.",
	],
	[" Trạng thái bình thường, còn nhiều chỗ trống.", ""],
	[" Số lượng chỗ sắp hết, chỉ còn 2 vé cuối cùng!", ""],
	[" Đã đủ 10/10 khách tham gia, toàn bộ chỗ đã được đặt kín.", ""],
	[" Hạn chốt danh sách người tham gia sẽ đóng trong 8 giờ tới.", ""],
	[
		"Thích hợp thuê lều, túi ngủ, đèn pin dã ngoại và test thanh toán trực tuyến.",
		"Lịch trình có cắm trại bãi biển, sử dụng lều, túi ngủ và đèn pin dã ngoại.",
	],
	[
		"Chuyến đi bộ ngắm hoàng hôn rực rỡ tại Mũi Nghê Sơn Trà đã qua hạn chốt danh sách người tham gia (đóng từ 2 giờ trước). Không thể đăng ký thêm.",
		"Đi bộ men theo sườn núi Sơn Trà ra Mũi Nghê, dừng ngắm biển và hoàng hôn cuối ngày.",
	],
	[
		"Bản phác thảo kế hoạch chuyến đi chưa gửi duyệt của Host.",
		"Hành trình đi bộ ven suối Mơ, nghỉ dưới tán cây và khám phá thiên nhiên Hòa Vang.",
	],
	[
		"Chuyến đi tự động bị hủy do đến hạn chót đặt vé mà số lượng người đăng ký không đạt mức tối thiểu (capacity_min).",
		"Đi bộ xuyên rừng lên đỉnh Núi Chúa, dừng nghỉ bên suối và ngắm cảnh núi rừng Hòa Vang.",
	],
	[
		"Chuyến đi đã bị hủy theo quy chế capacity_min.",
		"Tập trung tại chân núi Bà Nà, trekking đường rừng, nghỉ trưa bên suối và trở về trong ngày.",
	],
	["Quyết toán doanh thu chuyến: Bạch Mã", "Quyết toán doanh thu chuyến: Bà Nà"],
	["Trừ phạt thời tiết: Bạch Mã", "Trừ phạt thời tiết: Bà Nà"],
	[
		"Số 123 Đường Nguyễn Huệ, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh",
		"Số 123 Nguyễn Văn Linh, Phường Hải Châu, TP. Đà Nẵng",
	],
	["Host Tây Bắc Trek", "Trần Minh Hoàng"],
	["Host Ban Mai", "Nguyễn Thị Ban Mai"],
	["Camper Nguyễn Văn An", "Nguyễn Văn An"],
	["Quản trị viên hệ thống", "Lê Minh Tuấn"],
	["Administrator", "Lê Minh Tuấn"],
	["Porter Chuyên Nghiệp", "Nguyễn Minh Sơn"],
	["Porter 2", "Trần Quốc Huy"],
];

/** Replace only recognized fixture text, preserving any appended operational notes. */
export function rewriteDaNangSeedCopy(value: string): string {
	let result = value;
	for (const [from, to] of [
		...DA_NANG_SEED_TITLE_UPDATES,
		...DA_NANG_SEED_COPY_UPDATES,
		...DA_NANG_SEED_ROUTE_UPDATES.map((route) => [route.from, route.name] as const),
	])
		result = result.replaceAll(from, to);
	return result;
}

function rewriteDaNangSeedJson(value: unknown): unknown {
	if (typeof value === "string") return rewriteDaNangSeedCopy(value);
	if (Array.isArray(value)) return value.map(rewriteDaNangSeedJson);
	if (value !== null && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value).map(([key, item]) => [key, rewriteDaNangSeedJson(item)])
		);
	return value;
}

function commonsSeedPhoto(file: string, width?: number): string {
	const name = file.replaceAll(" ", "_");
	const hash = createHash("md5").update(name).digest("hex");
	const encoded = encodeURIComponent(name).replaceAll("(", "%28").replaceAll(")", "%29");
	const path = `${hash[0]}/${hash.slice(0, 2)}/${encoded}`;
	return width
		? `https://thumb.wikimedia.org/wikipedia/commons/thumb/${path}/${width}px-${encoded}`
		: `https://upload.wikimedia.org/wikipedia/commons/${path}`;
}

// Wikimedia Commons File pages are named below. They list the author and reuse terms.
const DA_NANG_PHOTOS = {
	sonTra: commonsSeedPhoto("Ban dao Son Tra.jpg"),
	sonTraLookout: commonsSeedPhoto("My Khe Beach seen from the Son Tra Mountain.jpg", 960),
	sonTraCoast: commonsSeedPhoto("Hoàng Sa Road, Son Tra Peninsula.jpg", 960),
	sonTraSunrise: commonsSeedPhoto("Glory Morning (62376451).jpeg", 960), // Khanh Mac, CC BY 3.0
	douc: commonsSeedPhoto(
		"Red-shanked douc langur (Pygathrix nemaeus) female and juvenile Son Tra 2.jpg",
		960
	),
	haiVanGate: commonsSeedPhoto("Hải Vân Gate, Hải Vân Pass, Vietnam (6944533488).jpg", 960),
	haiVanSea: commonsSeedPhoto("Hai Van pass, sea view.jpg", 960),
	haiVanSouth: commonsSeedPhoto("Hai Van Pass, Vietnam, View southwards.jpg", 960),
	haiVanFog: commonsSeedPhoto("Hai Van Pass, Vietnam, View northwards.jpg", 960),
	langCo: commonsSeedPhoto("Da Nang Lang Co Deo Hai Van.jpg", 960),
	cuDe: commonsSeedPhoto("Cu Đê River, Da Nang.jpg", 960),
	baNa: commonsSeedPhoto("Bà Nà Hills mountains (30594984477).jpg", 960),
	baNaClouds: commonsSeedPhoto("Bà Nà Hills in the clouds (45485212342).jpg", 960),
	huyenKhong: commonsSeedPhoto("Sunlight Huyen Khong Cave.jpg"),
	nonNuoc: commonsSeedPhoto("Non nuoc Basket boats.jpg", 960),
	namO: commonsSeedPhoto("Nam Ô, Đà Nẵng.jpg", 960),
	thanhBinh: commonsSeedPhoto("Da Nang North Beach vista.JPG", 960),
	dragonBridge: commonsSeedPhoto("Da Nang Dragon Bridge (I).jpg", 960),
	camLe: commonsSeedPhoto("Sông Cầu Đỏ.jpg", 960),
	thanTai: commonsSeedPhoto("CVKSN Núi Thần Tài.jpg", 960),
};

const DA_NANG_TRIP_PHOTOS: ReadonlyArray<{
	titles: readonly string[];
	photos: readonly [string, ...string[]];
}> = [
	{
		titles: [
			"Khám phá bán đảo Sơn Trà",
			"Khám Phá Bán Đảo Sơn Trà",
			"Trekking bán đảo Sơn Trà qua đêm",
			"Đi bộ ven rừng Sơn Trà",
			"Sơn Trà – Dạo bước dưới tán rừng",
			"Sơn Trà – Đường mòn dưới tán rừng",
			"Sơn Trà – Hẹn mùa lá mới",
			"Khám phá Sơn Trà – Trải nghiệm thiên nhiên",
		],
		photos: [DA_NANG_PHOTOS.sonTra, DA_NANG_PHOTOS.sonTraCoast],
	},
	{
		titles: [
			"Khám Phá Rừng Nguyên Sinh Sơn Trà - Đỉnh Bàn Cờ",
			"Săn mây đỉnh Bàn Cờ – Sơn Trà",
			"Khám phá Đỉnh Bàn Cờ",
			"Ngắm biển từ đỉnh Bàn Cờ",
			"Đỉnh Bàn Cờ – Đón gió biển",
			"Trekking Sơn Trà – Đỉnh Bàn Cờ",
			"Sơn Trà – Bình minh trên đỉnh Bàn Cờ",
			"Săn mây đỉnh Bàn Cờ buổi sớm",
			"Sơn Trà – Ngắm biển từ sườn phía tây",
		],
		photos: [DA_NANG_PHOTOS.sonTraLookout, DA_NANG_PHOTOS.sonTra],
	},
	{
		titles: [
			"Sơn Trà – Hoàng hôn Mũi Nghê",
			"Dạo bộ rừng ven biển Bãi Bụt – Sơn Trà",
			"Trekking Sơn Trà – Hành trình ven biển",
			"Sơn Trà – Hành trình ven biển",
			"[DEMO CTMS-316] Sơn Trà - Quay lại tuyến",
			"Trekking Sơn Trà – Lối mòn ven biển",
			"Cắm trại bãi Tiên Sa – Sơn Trà",
			"Tiên Sa – Nghỉ dưỡng và dã ngoại ven biển",
			"Bãi Bắc – Dã ngoại bán đảo Sơn Trà",
			"Hành trình cắm trại bãi Rạng Sơn Trà",
		],
		photos: [DA_NANG_PHOTOS.sonTraCoast, DA_NANG_PHOTOS.sonTra],
	},
	{
		titles: [
			"Đón bình minh trên bán đảo Sơn Trà",
			"Trekking Sơn Trà – Đón bình minh",
			"Khám phá Sơn Trà – Bình minh trên biển",
		],
		photos: [DA_NANG_PHOTOS.sonTraSunrise, DA_NANG_PHOTOS.sonTraCoast],
	},
	{
		titles: ["Ngắm voọc chà vá chân nâu – Rừng Sơn Trà"],
		photos: [DA_NANG_PHOTOS.douc, DA_NANG_PHOTOS.sonTra],
	},
	{
		titles: ["Hải Vân Quan - Vịnh Làng Vân"],
		photos: [DA_NANG_PHOTOS.haiVanSouth, DA_NANG_PHOTOS.haiVanGate],
	},
	{
		titles: ["Cắm Trại Đêm Vịnh Làng Vân & Trekking Đèo Hải Vân"],
		photos: [DA_NANG_PHOTOS.haiVanSouth, DA_NANG_PHOTOS.haiVanSea],
	},
	{
		titles: [
			"Chinh phục đèo Hải Vân",
			"Hành trình xanh Hải Vân",
			"Trekking Nam Hải Vân – Khám phá rừng ven biển",
			"Hải Vân – Dọc sườn núi ven biển",
			"Cắm trại suối Lương – Chân đèo Hải Vân",
			"Suối Lương – Dạo bước dưới tán cây",
		],
		photos: [DA_NANG_PHOTOS.haiVanSouth],
	},
	{
		titles: ["Vượt đèo Hải Vân ngắm vịnh Lăng Cô"],
		photos: [DA_NANG_PHOTOS.langCo, DA_NANG_PHOTOS.haiVanSouth],
	},
	{
		// The river photo is from downstream. It illustrates the Cu Đê valley trips.
		titles: [
			"Trekking Khe Ram - Rừng Hòa Bắc",
			"Trekking Khe Ram – Dòng suối giữa rừng",
			"Thám Hiểm Rừng Hòa Bắc",
			"Vượt suối khám phá rừng sâu Hòa Bắc",
			"Trekking Tà Lang – Giàn Bí, bản làng Cơ Tu Hòa Bắc",
			"Chèo kayak sông Cu Đê – Hòa Bắc",
			"Hòa Bắc – Khám phá bản làng Cơ Tu",
			"Sông Cu Đê – Hành trình qua thung lũng",
		],
		photos: [DA_NANG_PHOTOS.cuDe],
	},
	{
		titles: [
			"Thám Hiểm Rừng Bà Nà - Núi Chúa",
			"Chinh Phục Đỉnh Núi Chúa",
			"Chinh phục đỉnh Núi Chúa – Rừng Bà Nà",
			"Chinh phục sống lưng núi Chúa – Hòa Vang",
			"Xuyên rừng Bà Nà – Chinh phục đỉnh Núi Chúa",
			"Xuyên rừng Bà Nà – Hành trình qua suối",
			"Khám phá thác Tóc Tiên – Rừng Bà Nà",
			"Trekking rừng Bà Nà – Khám phá thác và suối",
			"Trekking Suối Mơ Hòa Vang",
			"Khám phá suối Mơ và rừng nguyên sinh",
			"Bà Nà – Đường rừng buổi sớm",
			"Bà Nà – Khám phá rừng nguyên sinh",
			"Bà Nà – Hành trình qua suối và rừng",
			"Bà Nà – Cắm trại giữa rừng xanh",
			"Núi Chúa – Khám phá đường rừng Hòa Vang",
		],
		photos: [DA_NANG_PHOTOS.baNa],
	},
	{
		titles: [
			"Cắm trại đón bình minh trên sườn Bà Nà",
			"Săn mây Bà Nà – Bình minh trên đỉnh núi",
			"Săn mây đỉnh Núi Chúa – Hòa Vang",
		],
		photos: [DA_NANG_PHOTOS.baNaClouds, DA_NANG_PHOTOS.baNa],
	},
	{
		titles: [
			"Leo núi Ngũ Hành Sơn – Động Huyền Không",
			"Ngũ Hành Sơn – Hành trình qua các hang động",
			"Đón gió đông trên đỉnh Ngũ Hành Sơn",
			"Khám phá hang động Thủy Sơn đầu xuân",
			"Chinh phục Ngũ Hành Sơn dịp nghỉ lễ",
		],
		photos: [DA_NANG_PHOTOS.huyenKhong],
	},
	{
		titles: [
			"Leo núi Thủy Sơn – Ngắm bình minh Non Nước",
			"Hành trình ngắm bình minh Ngũ Hành Sơn giữa hè",
		],
		photos: [DA_NANG_PHOTOS.nonNuoc, DA_NANG_PHOTOS.huyenKhong],
	},
	{
		titles: ["Cắm trại rạn Nam Ô – Ngắm hoàng hôn", "Nam Ô – Đi bộ ven rạn đá"],
		photos: [DA_NANG_PHOTOS.namO],
	},
	{
		titles: [
			"Bình minh biển Thanh Bình – Làng chài Thanh Khê",
			"Bình minh làng chài Thanh Bình tháng Ba",
			"Đón nắng sớm bãi biển Thanh Bình",
		],
		photos: [DA_NANG_PHOTOS.thanhBinh],
	},
	{
		titles: [
			"Đi bộ đêm ven sông Hàn – Xem cầu Rồng phun lửa",
			"Dạo bộ đầu xuân ven sông Hàn",
			"Đi bộ hoàng hôn ven sông Hàn tháng Năm",
		],
		photos: [DA_NANG_PHOTOS.dragonBridge],
	},
	{
		titles: ["Đi bộ ven sông Cẩm Lệ – Làng rau La Hường"],
		photos: [DA_NANG_PHOTOS.camLe],
	},
	{
		titles: ["Núi Thần Tài – Nghỉ chân bên suối"],
		photos: [DA_NANG_PHOTOS.thanTai],
	},
];

const DA_NANG_PUBLISHED_SEED_ROUTES = new Map([
	["Khám Phá Bán Đảo Sơn Trà", "Bán Đảo Sơn Trà Discovery"],
	["Hải Vân Quan - Vịnh Làng Vân", "Hải Vân Pass - Nam Hải Vân Trail"],
	["Thám Hiểm Rừng Bà Nà - Núi Chúa", "Rừng Nguyên Sinh Bà Nà - Núi Chúa"],
	["Trekking Khe Ram - Rừng Hòa Bắc", "Khe Ram - Suối Mơ - Rừng Hòa Bắc"],
	["Sơn Trà – Hoàng hôn Mũi Nghê", "Bán Đảo Sơn Trà Discovery"],
	["Cắm Trại Đêm Vịnh Làng Vân & Trekking Đèo Hải Vân", "Hải Vân Pass - Nam Hải Vân Trail"],
	["Khám Phá Rừng Nguyên Sinh Sơn Trà - Đỉnh Bàn Cờ", "Bán Đảo Sơn Trà Discovery"],
]);

const DA_NANG_GALLERY_ADDITIONS = new Map<string, readonly string[]>([
	[
		"Dạo bộ rừng ven biển Bãi Bụt – Sơn Trà",
		[
			commonsSeedPhoto("Da Nang and the Son Tra Peninsula.jpg", 960),
			commonsSeedPhoto("2024-12-07 Linh Ung Pagoda 5.jpg", 960),
		],
	],
	[
		"Khám Phá Rừng Nguyên Sinh Sơn Trà - Đỉnh Bàn Cờ",
		[
			commonsSeedPhoto("Road on the Son Tra Mountain.jpg", 960),
			commonsSeedPhoto("Da Nang view from top of Son Tra.jpg", 960),
		],
	],
	[
		"Cắm trại đón bình minh trên sườn Bà Nà",
		[commonsSeedPhoto("Bà Nà Hills mountains (44621781075).jpg", 960)],
	],
	[
		"Chinh phục sống lưng núi Chúa – Hòa Vang",
		[
			commonsSeedPhoto("Bà Nà Hills mountains (44621781075).jpg", 960),
			commonsSeedPhoto("Bà Nà Hills mountains (30594986297).jpg", 960),
		],
	],
	[
		"Cắm Trại Đêm Vịnh Làng Vân & Trekking Đèo Hải Vân",
		[
			DA_NANG_PHOTOS.haiVanGate,
			commonsSeedPhoto("Hai Van Pass, Vietnam, North-South Railway.jpg", 960),
		],
	],
]);

// Match only known stock photos with the cover or gallery URL parameters used by the app.
const LEGACY_DA_NANG_PHOTOS = new Set([
	...[
		"1448375240586-882707db888b",
		"1464822759023-fed622ff2c3b",
		"1478131143081-80f7f84ca84d",
		"1504280390367-361c6d9f38f4",
		"1506744038136-46273834b3fb",
		"1507525428034-b723cf961d3e",
		"1510312305653-8ed496efae75",
		"1519681393784-d120267933ba",
	].flatMap((id) =>
		[800, 1200, 1600].map(
			(width) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${width}&q=80`
		)
	),
]);

export async function refreshDaNangSeedImages(
	ds: DataSource = dataSource,
	publishedOnly = false
): Promise<number> {
	if (process.env.NODE_ENV === "production")
		throw new Error("Da Nang seed image maintenance refuses production.");
	if (!ds.isInitialized) {
		ds.setOptions({ migrationsRun: false });
		await ds.initialize();
	}
	const photosByTitle = new Map(
		DA_NANG_TRIP_PHOTOS.flatMap(({ titles, photos }) =>
			titles.map((title) => [title, photos] as const)
		)
	);
	// These older names already describe the same route. Geographic moves are handled by the full seed.
	const legacyTitles = new Map(
		DA_NANG_SEED_TITLE_UPDATES.filter(([from, title]) => {
			if (!photosByTitle.has(title)) return false;
			if (DA_NANG_PUBLISHED_SEED_ROUTES.has(title)) return true;
			const previous = from.toLowerCase();
			const current = title.toLowerCase();
			return AREA_KEYWORDS.some(({ keywords }) =>
				keywords.some((keyword) => previous.includes(keyword) && current.includes(keyword))
			);
		})
	);
	legacyTitles.set(
		"[CTMS-024] Khám Phá Sơn Trà (Bình thường - Còn 12 chỗ)",
		"Khám Phá Bán Đảo Sơn Trà"
	);
	legacyTitles.set(
		"[Demo phạt] Núi Thần Tài (lần 3, quá hạn xem)",
		"Núi Thần Tài – Nghỉ chân bên suối"
	);
	const inboxTitles = new Set(HAI_VAN_INBOX_TRIP_TITLES);
	for (const title of inboxTitles) {
		const cover = title.toLowerCase().includes("mây")
			? DA_NANG_PHOTOS.haiVanFog
			: DA_NANG_PHOTOS.haiVanSouth;
		photosByTitle.set(title, [cover, DA_NANG_PHOTOS.haiVanGate]);
	}
	const seedHosts = [
		"host@ctms.local",
		"host2@ctms.local",
		"host.blocked@ctms.local",
		"host.suspended@ctms.local",
	];

	return ds.transaction(async (manager) => {
		const trips: Array<{
			id: string;
			title: string;
			route_name: string | null;
			cover_image_url: string | null;
			itinerary: { images?: unknown } | null;
		}> = await manager.query(
			`SELECT t.id, t.title, r.name AS route_name, t.cover_image_url, t.itinerary
			 FROM trips t JOIN users u ON u.id=t.host_id
			 LEFT JOIN trekking_routes r ON r.id=t.route_id
			 WHERE u.email=ANY($1::text[]) AND t.title=ANY($2::text[])
			 AND (NOT $3::boolean OR (t.status='published' AND t.ends_at > now()))
			 ORDER BY t.id FOR UPDATE OF t`,
			[seedHosts, [...photosByTitle.keys(), ...legacyTitles.keys()], publishedOnly]
		);

		let updated = 0;
		for (const trip of trips) {
			const title = legacyTitles.get(trip.title) ?? trip.title;
			const publishedRoute = DA_NANG_PUBLISHED_SEED_ROUTES.get(title);
			if (publishedRoute && trip.route_name !== publishedRoute) continue;
			if (inboxTitles.has(title) && !/hải vân|hai van/i.test(trip.route_name ?? "")) continue;
			const photos = photosByTitle.get(title);
			if (!photos) continue;
			const gallery: Array<{
				id: string;
				url: string;
				sort_order: number;
				storage_key: string | null;
				media_type: string;
			}> = await manager.query(
				"SELECT id,url,sort_order,storage_key,media_type FROM trip_images WHERE trip_id=$1 ORDER BY sort_order",
				[trip.id]
			);
			const obsoleteRows = gallery.filter(
				(image) =>
					image.storage_key === null &&
					image.media_type === "legacy" &&
					LEGACY_DA_NANG_PHOTOS.has(image.url)
			);
			const currentCover = trip.cover_image_url;
			const retainedCover =
				currentCover?.trim() && !LEGACY_DA_NANG_PHOTOS.has(currentCover) ? currentCover : null;
			const retained = gallery.filter((image) => !obsoleteRows.includes(image));
			const firstRetained = retained[0];
			const cover = retainedCover ?? firstRetained?.url ?? photos[0];
			const initialPhotos = firstRetained
				? []
				: photos.includes(cover)
					? [cover, ...photos.filter((photo) => photo !== cover)]
					: obsoleteRows.length
						? [cover]
						: [];
			const additions = photos.includes(cover) ? (DA_NANG_GALLERY_ADDITIONS.get(title) ?? []) : [];
			const retainedUrls = new Set(retained.map((image) => image.url));
			const insertPhotos = [...new Set([...initialPhotos, ...additions])]
				.filter((url) => !retainedUrls.has(url))
				.slice(0, Math.max(0, MAX_TRIP_IMAGES - retained.length));
			if (obsoleteRows.length) {
				await manager.query("DELETE FROM trip_images WHERE id=ANY($1::uuid[])", [
					obsoleteRows.map((image) => image.id),
				]);
			}
			if (insertPhotos.length) {
				const nextSortOrder = (retained.at(-1)?.sort_order ?? -1) + 1;
				await manager.query(
					`INSERT INTO trip_images(trip_id,url,content_hash,media_type,sort_order)
					 SELECT $1,url,md5(url),'legacy',($3::int + position - 1)::int
					 FROM unnest($2::text[]) WITH ORDINALITY AS photo(url,position)`,
					[trip.id, insertPhotos, nextSortOrder]
				);
			}

			const currentImages = trip.itinerary?.images;
			const seedItineraryImages =
				Array.isArray(currentImages) &&
				currentImages.some(
					(image) => typeof image === "string" && LEGACY_DA_NANG_PHOTOS.has(image)
				);
			const nextImages = seedItineraryImages
				? [
						...new Set([
							...insertPhotos,
							...currentImages.filter(
								(image) => typeof image !== "string" || !LEGACY_DA_NANG_PHOTOS.has(image)
							),
						]),
					]
				: null;
			const itineraryChanged =
				nextImages !== null && JSON.stringify(nextImages) !== JSON.stringify(currentImages);
			if (
				obsoleteRows.length ||
				insertPhotos.length ||
				cover !== currentCover ||
				itineraryChanged
			) {
				await manager.query(
					`UPDATE trips SET cover_image_url=$2,
					 itinerary=CASE WHEN $3::jsonb IS NULL THEN itinerary
					  ELSE jsonb_set(itinerary,'{images}',$3::jsonb) END,
					 updated_at=GREATEST(date_trunc('milliseconds',clock_timestamp()),updated_at+interval '1 millisecond')
					 WHERE id=$1`,
					[trip.id, cover, itineraryChanged ? JSON.stringify(nextImages) : null]
				);
				updated++;
			}
		}
		return updated;
	});
}

/** Copy/location-only repair: no accounts or records are created; links and money stay intact. */
export async function refreshDaNangSeedData(ds: DataSource = dataSource) {
	if (process.env.NODE_ENV === "production")
		throw new Error("Da Nang seed maintenance refuses production.");
	if (!ds.isInitialized) {
		ds.setOptions({ migrationsRun: false });
		await ds.initialize();
	}
	return ds.transaction(async (manager) => {
		const emails = [
			"host@ctms.local",
			"host2@ctms.local",
			"host.blocked@ctms.local",
			"host.suspended@ctms.local",
		];
		let tripsUpdated = 0;
		let routesUpdated = 0;
		const trips: Array<{
			id: string;
			title: string;
			description: string | null;
			itinerary: unknown;
		}> = await manager.query(
			`SELECT t.id,t.title,t.description,t.itinerary FROM trips t JOIN users u ON u.id=t.host_id
			 WHERE u.email=ANY($1) FOR UPDATE OF t`,
			[emails]
		);
		for (const trip of trips) {
			const title = rewriteDaNangSeedCopy(trip.title);
			const description =
				trip.description === null ? null : rewriteDaNangSeedCopy(trip.description);
			let itinerary = rewriteDaNangSeedJson(trip.itinerary);
			if (trip.title.startsWith("[Demo thời tiết]") || trip.title.startsWith("[Demo phạt]"))
				itinerary = {
					...(itinerary as Record<string, unknown> | null),
					seedFixture: "weather-operations",
				};
			if (
				title !== trip.title ||
				description !== trip.description ||
				JSON.stringify(itinerary) !== JSON.stringify(trip.itinerary)
			) {
				await manager.query(
					"UPDATE trips SET title=$2,description=$3,itinerary=$4::jsonb WHERE id=$1",
					[trip.id, title, description, JSON.stringify(itinerary)]
				);
				tripsUpdated++;
			}
			if (title !== trip.title) {
				for (const table of [
					"booking_cancellation_notices",
					"host_weather_penalties",
					"trip_weather_change_notices",
					"trip_weather_decision_alerts",
				])
					await manager.query(
						`UPDATE "${table}" SET trip_title=$2 WHERE trip_id=$1 AND trip_title=$3`,
						[trip.id, title, trip.title]
					);
			}
		}
		const routes: Array<{ id: string; name: string; description: string | null }> =
			await manager.query(
				`SELECT r.id,r.name,r.description FROM trekking_routes r JOIN users u ON u.id=r.host_id
			 WHERE u.email=ANY($1) FOR UPDATE OF r`,
				[emails]
			);
		for (const route of routes) {
			const move = DA_NANG_SEED_ROUTE_UPDATES.find((item) => item.from === route.name);
			const description =
				route.description === null ? null : rewriteDaNangSeedCopy(route.description);
			if (move) {
				await manager.query(
					"UPDATE trekking_routes SET name=$2,description=$3,route_geom=ST_GeogFromText($4) WHERE id=$1",
					[route.id, move.name, description, `SRID=4326;LINESTRING(${move.path})`]
				);
				routesUpdated++;
			} else if (description !== route.description) {
				await manager.query("UPDATE trekking_routes SET description=$2 WHERE id=$1", [
					route.id,
					description,
				]);
				routesUpdated++;
			}
		}
		const ledger: Array<{ id: string; description: string }> = await manager.query(
			`SELECT wt.id,wt.description FROM wallet_transactions wt JOIN host_wallets w ON w.id=wt.wallet_id
			 JOIN users u ON u.id=w.host_id WHERE u.email=ANY($1) FOR UPDATE OF wt`,
			[emails]
		);
		for (const entry of ledger) {
			const description = rewriteDaNangSeedCopy(entry.description);
			if (description !== entry.description)
				await manager.query("UPDATE wallet_transactions SET description=$2 WHERE id=$1", [
					entry.id,
					description,
				]);
		}
		const users: Array<{ id: string; full_name: string; address: string | null }> =
			await manager.query("SELECT id,full_name,address FROM users WHERE email=ANY($1) FOR UPDATE", [
				[
					...emails,
					"camper@ctms.local",
					"camper2@ctms.local",
					"admin@ctms.local",
					"porter@ctms.local",
					"porter2@ctms.local",
				],
			]);
		for (const user of users) {
			const name = rewriteDaNangSeedCopy(user.full_name);
			const address = user.address === null ? null : rewriteDaNangSeedCopy(user.address);
			if (name !== user.full_name || address !== user.address)
				await manager.query("UPDATE users SET full_name=$2,address=$3 WHERE id=$1", [
					user.id,
					name,
					address,
				]);
		}
		const areasUpdated = await backfillTripAreaSnapshots(manager);
		return { tripsUpdated, routesUpdated, areasUpdated };
	});
}

interface SeedRoute {
	id: string;
	name: string;
	description: string;
	/** Real path as [longitude, latitude] pairs. */
	path: Array<[number, number]>;
	lengthMeters: number;
	difficulty: "easy" | "moderate";
	durationMinutes: number;
}

const ROUTES: SeedRoute[] = [
	{
		id: "e1100000-0000-4000-8110-000000000401",
		name: "Thủy Sơn – Ngũ Hành Sơn",
		description:
			"Leo bậc đá Thủy Sơn qua chùa Linh Ứng, động Huyền Không, động Tàng Chơn lên đài Vọng Giang.",
		path: [
			[108.261429, 16.005508],
			[108.26053, 16.005314],
			[108.25994, 16.005209],
			[108.259463, 16.005619],
			[108.259323, 16.006076],
			[108.259285, 16.00559],
			[108.259408, 16.00508],
			[108.259473, 16.004517],
			[108.259496, 16.003551],
			[108.259513, 16.002853],
			[108.260994, 16.002643],
			[108.261492, 16.002583],
			[108.26224, 16.002381],
			[108.262794, 16.002567],
			[108.263273, 16.002682],
			[108.263955, 16.002957],
			[108.264379, 16.002757],
			[108.264758, 16.003038],
			[108.26542, 16.00307],
			[108.265797, 16.002752],
			[108.266076, 16.002377],
			[108.266491, 16.001666],
			[108.266587, 16.001189],
			[108.265208, 16.000877],
		],
		lengthMeters: 1600,
		difficulty: "easy",
		durationMinutes: 180,
	},
	{
		id: "e1100000-0000-4000-8110-000000000402",
		name: "Ven sông Hàn – Cầu Sông Hàn đến cầu Trần Thị Lý",
		description: "Đi bộ dọc đường Bạch Đằng bên bờ tây sông Hàn, qua chân cầu Rồng.",
		path: [
			[108.226609, 16.049939],
			[108.225711, 16.049822],
			[108.224863, 16.04979],
			[108.223899, 16.0497],
			[108.223761, 16.050438],
			[108.223733, 16.051361],
			[108.223721, 16.052052],
			[108.223692, 16.052971],
			[108.223646, 16.054446],
			[108.223645, 16.055215],
			[108.223779, 16.057154],
			[108.223933, 16.059575],
			[108.223974, 16.060443],
			[108.224002, 16.061128],
			[108.224122, 16.062283],
			[108.224115, 16.062938],
			[108.224119, 16.063624],
			[108.224132, 16.064332],
			[108.224165, 16.06504],
			[108.224485, 16.065869],
			[108.224783, 16.066606],
			[108.2249, 16.067329],
			[108.22495, 16.06819],
			[108.225033, 16.069369],
			[108.225082, 16.070001],
			[108.225146, 16.071193],
			[108.22477, 16.07171],
		],
		lengthMeters: 2700,
		difficulty: "easy",
		durationMinutes: 150,
	},
	{
		id: "e1100000-0000-4000-8110-000000000403",
		name: "Biển Thanh Bình – Làng chài Thanh Khê",
		description: "Đi bộ trên bãi biển Thanh Bình về phía xóm chài, xem thuyền thúng vào bờ.",
		path: [
			[108.201837, 16.074459],
			[108.20249, 16.074983],
			[108.20327, 16.074782],
			[108.20396, 16.075146],
			[108.204315, 16.07612],
			[108.205158, 16.076344],
			[108.206645, 16.076937],
			[108.20702, 16.076368],
			[108.208136, 16.077131],
			[108.20942, 16.078401],
			[108.210574, 16.079759],
			[108.211086, 16.080215],
			[108.211581, 16.079628],
			[108.211731, 16.078957],
			[108.21287, 16.079228],
			[108.213278, 16.079821],
			[108.213721, 16.080509],
			[108.214371, 16.080102],
			[108.213721, 16.080509],
			[108.213732, 16.081253],
			[108.214261, 16.082319],
			[108.21461, 16.083201],
			[108.214879, 16.083963],
			[108.215078, 16.084609],
			[108.215123, 16.085327],
			[108.21542, 16.086159],
			[108.2158, 16.08676],
			[108.21637, 16.086259],
			[108.216917, 16.085806],
			[108.217846, 16.08524],
			[108.218667, 16.084801],
			[108.218886, 16.084859],
		],
		lengthMeters: 1300,
		difficulty: "easy",
		durationMinutes: 120,
	},
	{
		id: "e1100000-0000-4000-8110-000000000404",
		name: "Ven sông Cẩm Lệ – Làng rau La Hường",
		description: "Đi bộ từ cầu Cẩm Lệ dọc bờ sông về làng rau La Hường, phường Hòa Xuân.",
		path: [
			[108.208454, 16.007927],
			[108.209541, 16.008316],
			[108.210636, 16.008523],
			[108.211397, 16.008544],
			[108.211952, 16.008556],
			[108.213018, 16.008467],
			[108.21359, 16.008444],
			[108.21399, 16.008171],
			[108.214277, 16.00779],
			[108.214596, 16.007365],
			[108.214904, 16.006954],
			[108.215355, 16.006355],
			[108.215667, 16.005928],
			[108.216011, 16.005483],
			[108.214915, 16.004705],
			[108.215423, 16.004029],
			[108.215735, 16.003613],
			[108.216023, 16.00323],
			[108.216425, 16.002694],
			[108.216085, 16.002311],
			[108.215931, 16.001783],
			[108.216043, 16.000064],
			[108.216111, 15.998794],
			[108.216142, 15.998255],
			[108.216613, 15.997636],
			[108.217593, 15.997322],
			[108.218587, 15.997381],
		],
		lengthMeters: 2900,
		difficulty: "easy",
		durationMinutes: 180,
	},
];

interface HistoryTrip {
	id: string;
	bookingId: string;
	chargeId: string;
	/** Seeded route id, or the name of an existing host@ route. */
	route: { id: string } | { name: string };
	title: string;
	description: string;
	areaCode: string;
	tripType: "day_trip" | "overnight";
	startsAt: string;
	endsAt: string;
	numPeople: number;
	pricePerPerson: number;
	paidAt: string;
	refund?: { id: string; amount: number; succeededAt: string; reason: string };
	settledAt: string;
}

const HISTORY_TRIPS: HistoryTrip[] = [
	{
		id: "e1100000-0000-4000-8110-000000000001",
		bookingId: "e1100000-0000-4000-8110-000000000101",
		chargeId: "e1100000-0000-4000-8110-000000000201",
		route: { id: ROUTES[0].id },
		title: "Leo núi Ngũ Hành Sơn – Động Huyền Không",
		description:
			"Leo Thủy Sơn qua các hang động, chùa cổ và ngắm toàn cảnh biển Non Nước lúc bình minh.",
		areaCode: "DNG-NGU-HANH-SON",
		tripType: "day_trip",
		startsAt: "2026-08-15T22:30:00Z",
		endsAt: "2026-08-16T05:00:00Z",
		numPeople: 6,
		pricePerPerson: 650000,
		paidAt: "2026-08-08T09:12:00Z",
		settledAt: "2026-08-20T02:00:00Z",
	},
	{
		id: "e1100000-0000-4000-8110-000000000002",
		bookingId: "e1100000-0000-4000-8110-000000000102",
		chargeId: "e1100000-0000-4000-8110-000000000202",
		route: { name: "Rừng Nguyên Sinh Bà Nà - Núi Chúa" },
		title: "Trekking suối Hoa – Hòa Phú Thành",
		description: "Băng rừng dọc suối Hoa, tắm thác và cắm trại một đêm bên bờ suối ở Hòa Vang.",
		areaCode: "DNG-HOA-VANG",
		tripType: "overnight",
		startsAt: "2026-09-12T23:00:00Z",
		endsAt: "2026-09-13T09:00:00Z",
		numPeople: 8,
		pricePerPerson: 750000,
		paidAt: "2026-09-03T14:40:00Z",
		refund: {
			id: "e1100000-0000-4000-8110-000000000302",
			amount: 750000,
			succeededAt: "2026-09-09T03:15:00Z",
			reason: "Một thành viên trong nhóm báo bận việc gia đình trước ngày khởi hành.",
		},
		settledAt: "2026-09-17T02:00:00Z",
	},
	{
		id: "e1100000-0000-4000-8110-000000000003",
		bookingId: "e1100000-0000-4000-8110-000000000103",
		chargeId: "e1100000-0000-4000-8110-000000000203",
		route: { name: "Hải Vân Pass - Nam Hải Vân Trail" },
		title: "Cắm trại rạn Nam Ô – Ngắm hoàng hôn",
		description: "Đi bộ dọc ghềnh đá Nam Ô, dựng lều bên bờ biển và thưởng thức gỏi cá làng chài.",
		areaCode: "DNG-LIEN-CHIEU",
		tripType: "overnight",
		startsAt: "2026-10-17T08:00:00Z",
		endsAt: "2026-10-18T02:00:00Z",
		numPeople: 10,
		pricePerPerson: 550000,
		paidAt: "2026-10-06T11:05:00Z",
		settledAt: "2026-10-22T02:00:00Z",
	},
	{
		id: "e1100000-0000-4000-8110-000000000004",
		bookingId: "e1100000-0000-4000-8110-000000000104",
		chargeId: "e1100000-0000-4000-8110-000000000204",
		route: { id: ROUTES[1].id },
		title: "Đi bộ đêm ven sông Hàn – Xem cầu Rồng phun lửa",
		description:
			"Dạo bộ đường Bạch Đằng lúc lên đèn, dừng ở chân cầu Rồng xem phun lửa, phun nước lúc 21 giờ tối thứ Bảy.",
		areaCode: "DNG-HAI-CHAU",
		tripType: "day_trip",
		startsAt: "2026-10-24T12:30:00Z",
		endsAt: "2026-10-24T15:00:00Z",
		numPeople: 6,
		pricePerPerson: 350000,
		paidAt: "2026-10-18T08:20:00Z",
		settledAt: "2026-10-28T02:00:00Z",
	},
	{
		id: "e1100000-0000-4000-8110-000000000005",
		bookingId: "e1100000-0000-4000-8110-000000000105",
		chargeId: "e1100000-0000-4000-8110-000000000205",
		route: { id: ROUTES[2].id },
		title: "Bình minh biển Thanh Bình – Làng chài Thanh Khê",
		description:
			"Đón bình minh trên bãi Thanh Bình, xem ngư dân kéo thuyền thúng vào bờ và ăn sáng ở chợ cá.",
		areaCode: "DNG-THANH-KHE",
		tripType: "day_trip",
		startsAt: "2026-10-30T22:00:00Z",
		endsAt: "2026-10-31T01:30:00Z",
		numPeople: 8,
		pricePerPerson: 250000,
		paidAt: "2026-10-22T13:45:00Z",
		refund: {
			id: "e1100000-0000-4000-8110-000000000305",
			amount: 250000,
			succeededAt: "2026-10-28T04:10:00Z",
			reason: "Một khách đổi lịch công tác nên hủy trước ngày đi.",
		},
		settledAt: "2026-11-04T02:00:00Z",
	},
	{
		id: "e1100000-0000-4000-8110-000000000006",
		bookingId: "e1100000-0000-4000-8110-000000000106",
		chargeId: "e1100000-0000-4000-8110-000000000206",
		route: { id: ROUTES[3].id },
		title: "Đi bộ ven sông Cẩm Lệ – Làng rau La Hường",
		description:
			"Đi bộ sáng sớm dọc sông Cẩm Lệ, thăm vườn rau La Hường và tự tay hái rau nấu bữa trưa.",
		areaCode: "DNG-CAM-LE",
		tripType: "day_trip",
		startsAt: "2026-10-31T23:00:00Z",
		endsAt: "2026-11-01T04:00:00Z",
		numPeople: 10,
		pricePerPerson: 300000,
		paidAt: "2026-10-24T10:30:00Z",
		settledAt: "2026-11-05T02:00:00Z",
	},
	{
		id: "e1100000-0000-4000-8110-000000000007",
		bookingId: "e1100000-0000-4000-8110-000000000107",
		chargeId: "e1100000-0000-4000-8110-000000000207",
		route: { id: ROUTES[0].id },
		title: "Leo núi Thủy Sơn – Ngắm bình minh Non Nước",
		description:
			"Leo Thủy Sơn trước khi trời sáng, đón bình minh trên đài Vọng Giang rồi xuống làng đá Non Nước.",
		areaCode: "DNG-NGU-HANH-SON",
		tripType: "day_trip",
		startsAt: "2026-11-06T22:00:00Z",
		endsAt: "2026-11-07T02:30:00Z",
		numPeople: 7,
		pricePerPerson: 400000,
		paidAt: "2026-10-30T09:05:00Z",
		settledAt: "2026-11-11T02:00:00Z",
	},
];

const COMMISSION_RATE_BPS = 500n; // 5.00%, the rate in force when these Trips were settled.

function minorOf(vnd: number): bigint {
	return BigInt(Math.round(vnd)) * 100n;
}

function money(minor: bigint): string {
	return `${minor / 100n}.${(minor % 100n).toString().padStart(2, "0")}`;
}

function providerRef(prefix: string, at: string): string {
	return `${prefix}${at.replace(/\D/g, "").slice(0, 12)}`;
}

export async function backfillTripAreaSnapshots(ds: Pick<DataSource, "query">): Promise<number> {
	let updated = 0;
	for (const field of ["title", "route"] as const) {
		for (const { code, keywords } of AREA_KEYWORDS) {
			const patterns = keywords.map((keyword) => `%${keyword}%`);
			const column = field === "title" ? `t."title"` : `r."name"`;
			const rows = (await ds.query(
				`UPDATE "trips" t
				 SET "area_code" = ga."code", "area_name" = ga."name",
					"province_code" = ga."province_code", "province_name" = ga."province_name"
				 FROM "geo_areas" ga, "trekking_routes" r
				 WHERE ga."code" = $1 AND r."id" = t."route_id"
					AND t."area_code" IS NULL
					AND lower(${column}) LIKE ANY($2::text[])
				 RETURNING t."id"`,
				[code, patterns]
			)) as [unknown[], number] | unknown[];
			updated += Array.isArray(rows[0]) ? (rows[0] as unknown[]).length : rows.length;
		}
	}
	return updated;
}

async function ensureRoutes(ds: DataSource, hostId: string): Promise<void> {
	for (const route of ROUTES) {
		const lineString = `SRID=4326;LINESTRING(${route.path.map(([lon, lat]) => `${lon} ${lat}`).join(", ")})`;
		await ds.query(
			`INSERT INTO "trekking_routes" ("id", "host_id", "name", "description", "route_geom", "length_meters", "difficulty", "expected_duration_minutes", "status")
			 VALUES ($1, $2, $3, $4, ST_GeomFromEWKT($5), $6, $7, $8, 'active')
			 ON CONFLICT ("id") DO UPDATE SET "name" = EXCLUDED."name", "description" = EXCLUDED."description", "route_geom" = EXCLUDED."route_geom", "length_meters" = EXCLUDED."length_meters"`,
			[
				route.id,
				hostId,
				route.name,
				route.description,
				lineString,
				route.lengthMeters,
				route.difficulty,
				route.durationMinutes,
			]
		);
	}
}

async function resolveRouteId(
	ds: DataSource,
	hostId: string,
	route: HistoryTrip["route"]
): Promise<string | null> {
	if ("id" in route) return route.id;
	const rows = (await ds.query(
		`SELECT "id" FROM "trekking_routes" WHERE "host_id" = $1
		 ORDER BY ("name" = $2) DESC, "created_at" ASC LIMIT 1`,
		[hostId, route.name]
	)) as Array<{ id: string }>;
	return rows[0]?.id ?? null;
}

export async function seedRevenueAnalyticsScenarios(ds: DataSource): Promise<void> {
	if (!ds.isInitialized) await ds.initialize();
	console.log("[seed:revenue-analytics] Seeding CTMS-110 revenue history and area snapshots...");

	const [host] = (await ds.query(
		`SELECT "id" FROM "users" WHERE "email" = 'host@ctms.local'`
	)) as Array<{ id: string }>;
	const [camper] = (await ds.query(
		`SELECT "id" FROM "users" WHERE "email" = 'camper@ctms.local'`
	)) as Array<{ id: string }>;
	if (!host || !camper) {
		console.warn("[seed:revenue-analytics] host@ctms.local or camper@ctms.local missing; skipped.");
		return;
	}

	await ensureRoutes(ds, host.id);
	await refreshDaNangSeedData(ds);

	for (const trip of HISTORY_TRIPS) {
		const routeId = await resolveRouteId(ds, host.id, trip.route);
		if (!routeId) {
			console.warn(`[seed:revenue-analytics] No route for "${trip.title}"; skipped.`);
			continue;
		}
		const firstPoint =
			"id" in trip.route ? ROUTES.find((route) => route.id === routeId)?.path[0] : undefined;
		const meetingPoint = JSON.stringify({
			type: "Point",
			coordinates: firstPoint ?? [108.2022, 16.0544],
		});
		const durationNights = trip.tripType === "day_trip" ? 0 : 1;

		const totalMinor = minorOf(trip.numPeople * trip.pricePerPerson);
		const refundMinor = trip.refund ? minorOf(trip.refund.amount) : 0n;
		const baseMinor = totalMinor - refundMinor;
		const feeMinor = (baseMinor * COMMISSION_RATE_BPS) / 10000n;
		const netMinor = baseMinor - feeMinor;

		await ds.query(
			`INSERT INTO "trips" ("id", "host_id", "route_id", "title", "description", "trip_type", "duration_nights",
				"starts_at", "ends_at", "meeting_point", "meeting_at", "booking_deadline", "capacity_min", "capacity_max",
				"seats_taken", "price_per_person", "status", "created_at",
				"area_code", "area_name", "province_code", "province_name")
			 SELECT $1::uuid, $2::uuid, $3::uuid, $4::varchar, $5::text, $12::trip_type, $13::int,
				$6::timestamptz, $7::timestamptz,
				ST_SetSRID(ST_GeomFromGeoJSON($8), 4326)::geography, $6::timestamptz - interval '30 minutes',
				$6::timestamptz - interval '2 days', 4, 12, $9::int, $10::numeric, 'completed',
				$6::timestamptz - interval '21 days',
				ga."code", ga."name", ga."province_code", ga."province_name"
			 FROM "geo_areas" ga WHERE ga."code" = $11
			 ON CONFLICT ("id") DO UPDATE SET
				"title" = EXCLUDED."title", "description" = EXCLUDED."description",
				"route_id" = EXCLUDED."route_id", "meeting_point" = EXCLUDED."meeting_point",
				"trip_type" = EXCLUDED."trip_type", "duration_nights" = EXCLUDED."duration_nights"`,
			[
				trip.id,
				host.id,
				routeId,
				trip.title,
				trip.description,
				trip.startsAt,
				trip.endsAt,
				meetingPoint,
				trip.numPeople,
				trip.pricePerPerson,
				trip.areaCode,
				trip.tripType,
				durationNights,
			]
		);

		await ds.query(
			`INSERT INTO "bookings" ("id", "trip_id", "user_id", "num_people", "status", "payment_status", "total_amount", "created_at")
			 VALUES ($1, $2, $3, $4, 'completed', 'paid', $5, $6::timestamptz - interval '10 minutes')
			 ON CONFLICT ("id") DO NOTHING`,
			[trip.bookingId, trip.id, camper.id, trip.numPeople, money(totalMinor), trip.paidAt]
		);

		const chargeRef = providerRef("VNP", trip.paidAt);
		await ds.query(
			`INSERT INTO "payments" ("id", "booking_id", "amount", "type", "status", "provider_reference", "succeeded_at", "created_at", "updated_at")
			 VALUES ($1, $2, $3, 'charge', 'succeeded', $4, $5, $5, $5)
			 ON CONFLICT ("id") DO NOTHING`,
			[trip.chargeId, trip.bookingId, money(totalMinor), chargeRef, trip.paidAt]
		);
		await ds.query(
			`INSERT INTO "payment_transactions" ("payment_id", "transaction_ref", "status", "created_at")
			 SELECT $1, $2, 'succeeded', $3
			 WHERE NOT EXISTS (SELECT 1 FROM "payment_transactions" WHERE "payment_id" = $1)`,
			[trip.chargeId, chargeRef, trip.paidAt]
		);

		if (trip.refund) {
			await ds.query(
				`INSERT INTO "payments" ("id", "booking_id", "amount", "type", "status", "review_status", "parent_payment_id", "succeeded_at", "created_at", "updated_at")
				 VALUES ($1, $2, $3, 'refund', 'succeeded', 'approved', $4, $5, $5::timestamptz - interval '1 day', $5)
				 ON CONFLICT ("id") DO NOTHING`,
				[trip.refund.id, trip.bookingId, money(refundMinor), trip.chargeId, trip.refund.succeededAt]
			);
			await ds.query(
				`INSERT INTO "payment_transactions" ("payment_id", "transaction_ref", "status", "raw_payload", "created_at")
				 SELECT $1, $2, 'succeeded', $3::jsonb, $4
				 WHERE NOT EXISTS (SELECT 1 FROM "payment_transactions" WHERE "payment_id" = $1)`,
				[
					trip.refund.id,
					providerRef("RF", trip.refund.succeededAt),
					JSON.stringify({ reason: trip.refund.reason }),
					trip.refund.succeededAt,
				]
			);
		}

		await ds.query(
			`INSERT INTO "settlements" ("trip_id", "host_id", "settlement_base", "commission_rate", "platform_fee", "net_amount", "settled_at", "created_at", "updated_at")
			 VALUES ($1, $2, $3, '0.0500', $4, $5, $6, $6, $6)
			 ON CONFLICT ("trip_id") DO NOTHING`,
			[trip.id, host.id, money(baseMinor), money(feeMinor), money(netMinor), trip.settledAt]
		);
	}

	const areaCount = await backfillTripAreaSnapshots(ds);
	console.log(
		`[seed:revenue-analytics] ${HISTORY_TRIPS.length} settled Trips ensured; ${areaCount} Trips received an area snapshot.`
	);
}

// ==========================================================================
// safety-hotspots.seed.ts (consolidated into the master seed)
// ==========================================================================

/**
 * CTMS-116/117/118 seed: route-deviation evidence on host@ctms.local's Routes, the hotspots the
 * real CTMS-116 detector finds in it, and a review state for each, so the Admin
 * "Điểm nóng an toàn" page has pending reviews and confirmed evidence on several Routes.
 *
 * Rules (AGENTS.md):
 * - Reuses host@ctms.local, admin@ctms.local and the Campers already booked on completed Trips;
 *   never creates accounts, Routes, Trips or bookings.
 * - Deviation events sit at separate places along each Route and carry fixed GPS-log ids,
 *   so a re-run inserts nothing new.
 * - Hotspots come from SafetyHotspotsService.detect (BR-417 criteria), not hand-written rows.
 *   A Route is skipped when its completed Trips cannot meet those criteria.
 * - Only newly detected fixtures receive their initial review through the real review service.
 *   Existing Admin decisions and notes are preserved on re-runs.
 */

const HOST_EMAIL = "host@ctms.local";
const ADMIN_EMAIL = "admin@ctms.local";
const METERS_PER_DEGREE_LAT = 111_320;

interface Spot {
	/** Fixed prefix of the GPS-log ids, keeps every event unique and re-runs idempotent. */
	key: string;
	/** Fixed position; when omitted the spot is placed on the Route line at `routeFraction`. */
	lng?: number;
	lat?: number;
	routeFraction: number;
	reviewStatus: "UNDER_REVIEW" | "CONFIRMED";
	reviewNote?: string;
}

interface HotspotRouteFixture {
	routeName: string;
	spots: Spot[];
}

/** Places on each Route where several groups left the trail in the last weeks. */
const HOTSPOT_ROUTES: HotspotRouteFixture[] = [
	{
		routeName: "Bán Đảo Sơn Trà Discovery",
		spots: [
			{
				key: "a1180000-0000-4000-8118-0000000001",
				routeFraction: 0.74,
				reviewStatus: "CONFIRMED",
				reviewNote:
					"Đối chiếu nhật ký của Host: sau mưa các đoàn tránh đoạn dốc trơn bằng lối mòn sát mép vực ở Dốc Vọng Cảnh. Xác nhận là điểm nguy hiểm cần cập nhật hướng dẫn.",
			},
			{
				key: "a1180000-0000-4000-8118-0000000002",
				routeFraction: 0.5,
				reviewStatus: "UNDER_REVIEW",
				reviewNote:
					"Đang hỏi Host về việc đoàn rẽ xuống suối lấy nước tại Trạm Suối Đá; cần xác minh lối xuống suối có an toàn không.",
			},
			{
				key: "a1180000-0000-4000-8118-0000000003",
				routeFraction: 0.2,
				reviewStatus: "UNDER_REVIEW",
				reviewNote:
					"Các đoàn cùng rẽ vào lối mòn phía trên ngã ba. Đang đối chiếu với Host về biển chỉ hướng bị cây che khuất sau mưa.",
			},
			{
				key: "a1180000-0000-4000-8118-0000000004",
				routeFraction: 0.4,
				reviewStatus: "UNDER_REVIEW",
				reviewNote:
					"Nhiều đoàn đi vòng qua đoạn đường có đá rơi. Đang xác minh độ ổn định của sườn dốc trước khi bổ sung cảnh báo.",
			},
			{
				key: "a1180000-0000-4000-8118-0000000005",
				routeFraction: 0.85,
				reviewStatus: "UNDER_REVIEW",
			},
		],
	},
	{
		routeName: "Cung đường đỉnh Núi Chúa – Bà Nà",
		spots: [
			{
				key: "a1180000-0000-4000-8118-0000000011",
				routeFraction: 0.18,
				reviewStatus: "CONFIRMED",
				reviewNote:
					"Host xác nhận sau mưa các đoàn rời lối chính để tránh phiến đá trơn trước khe suối đầu tiên. Cần bổ sung cảnh báo trơn trượt và dây bám ở đoạn này.",
			},
			{
				key: "a1180000-0000-4000-8118-0000000012",
				routeFraction: 0.47,
				reviewStatus: "UNDER_REVIEW",
				reviewNote:
					"Nhiều đoàn rẽ nhầm vào lối mòn của người đi rừng ở ngã ba lên đỉnh. Đang hỏi Host về biển chỉ hướng tại ngã ba.",
			},
			{
				key: "a1180000-0000-4000-8118-0000000013",
				routeFraction: 0.73,
				reviewStatus: "UNDER_REVIEW",
			},
		],
	},
];

/** Offsets in metres (north, east) of each event's start from the spot; all within 25 m. */
const OFFSETS: Array<[number, number]> = [
	[0, 0],
	[8, -6],
	[-10, 4],
	[14, 9],
	[-6, -12],
	[4, 15],
];

interface Participant {
	tripId: string;
	userId: string;
	startsAt: Date;
}

interface HotspotRouteContext {
	fixture: HotspotRouteFixture;
	routeId: string;
	routeVersion: string;
	spots: Array<Spot & { lng: number; lat: number }>;
}

/** Writes the deviation evidence for one Route; returns null when its Trips are not enough. */
async function seedHotspotRouteEvidence(
	ds: DataSource,
	fixture: HotspotRouteFixture
): Promise<HotspotRouteContext | null> {
	const [route] = (await ds.query(
		`SELECT r."id", md5(ST_AsBinary(r."route_geom")) AS "routeVersion"
		 FROM "trekking_routes" r JOIN "users" u ON u."id" = r."host_id"
		 WHERE u."email" = $1 AND r."name" = $2`,
		[HOST_EMAIL, fixture.routeName]
	)) as Array<{ id: string; routeVersion: string }>;
	if (!route) {
		console.log(`   ⚠️  Bỏ qua: chưa có tuyến "${fixture.routeName}".`);
		return null;
	}

	// Two Campers from each of the three completed Trips with the most joined Campers:
	// named booking members and the Campers who made the booking themselves.
	const participants = (await ds.query(
		`WITH joined AS (
		   SELECT t."id" AS "tripId", bm."user_id" AS "userId", t."starts_at" AS "startsAt"
		   FROM "trips" t
		   JOIN "bookings" b ON b."trip_id" = t."id" AND b."status" IN ('completed', 'confirmed')
		   JOIN "booking_members" bm ON bm."booking_id" = b."id" AND bm."user_id" IS NOT NULL
		   WHERE t."route_id" = $1 AND t."status" = 'completed'
		     AND t."starts_at" > now() - interval '28 days'
		   UNION
		   SELECT t."id", b."user_id", t."starts_at"
		   FROM "trips" t
		   JOIN "bookings" b ON b."trip_id" = t."id" AND b."status" IN ('completed', 'confirmed')
		   JOIN "users" u ON u."id" = b."user_id" AND u."role" = 'camper'
		   WHERE t."route_id" = $1 AND t."status" = 'completed'
		     AND t."starts_at" > now() - interval '28 days'
		 ), members AS (
		   SELECT "tripId", "userId", "startsAt",
		          row_number() OVER (PARTITION BY "tripId" ORDER BY "userId") AS rn,
		          count(*) OVER (PARTITION BY "tripId") AS total
		   FROM joined
		 ), trips AS (
		   SELECT "tripId" FROM members GROUP BY "tripId" ORDER BY max(total) DESC, "tripId" LIMIT 3
		 )
		 SELECT "tripId", "userId", "startsAt" FROM members
		 WHERE "tripId" IN (SELECT "tripId" FROM trips) AND rn <= 2
		 ORDER BY "tripId", "userId"`,
		[route.id]
	)) as Participant[];
	const tripCount = new Set(participants.map((p) => p.tripId)).size;
	const memberCount = new Set(participants.map((p) => p.userId)).size;
	if (tripCount < 3 || memberCount < 3 || participants.length < 5) {
		console.log(
			`   ⚠️  Bỏ qua tuyến "${fixture.routeName}": cần ít nhất 3 chuyến đã hoàn thành trong 28 ngày qua có khách tham gia.`
		);
		return null;
	}

	const spots: HotspotRouteContext["spots"] = [];
	for (const spot of fixture.spots) {
		if (spot.lng !== undefined && spot.lat !== undefined) {
			spots.push({ ...spot, lng: spot.lng, lat: spot.lat });
			continue;
		}
		const [point] = (await ds.query(
			`SELECT ST_X(p) AS "lng", ST_Y(p) AS "lat"
			 FROM (SELECT ST_LineInterpolatePoint(r."route_geom"::geometry, $2) AS p
			       FROM "trekking_routes" r WHERE r."id" = $1) line`,
			[route.id, spot.routeFraction]
		)) as Array<{ lng: number; lat: number }>;
		spots.push({ ...spot, lng: Number(point.lng), lat: Number(point.lat) });
	}

	await ds.transaction(async (manager) => {
		const analysisIds = new Map<string, string>();
		for (const tripId of new Set(participants.map((p) => p.tripId))) {
			await manager.query(
				`INSERT INTO "route_deviation_trip_analyses"
				   ("trip_id", "analysis_version", "route_id", "route_version", "runtime_context",
				    "participants", "samples_total", "samples_used", "episodes", "analyzed_at")
				 SELECT $1, $2, $3, $4, '{}'::jsonb, $5, 0, 0, 0, t."ends_at" + interval '1 hour'
				 FROM "trips" t WHERE t."id" = $1
				 ON CONFLICT ("trip_id", "analysis_version") DO NOTHING`,
				[
					tripId,
					ROUTE_DEVIATION_ANALYSIS_VERSION,
					route.id,
					route.routeVersion,
					participants.filter((p) => p.tripId === tripId).length,
				]
			);
			const [row] = (await manager.query(
				`SELECT "id" FROM "route_deviation_trip_analyses" WHERE "trip_id" = $1 AND "analysis_version" = $2`,
				[tripId, ROUTE_DEVIATION_ANALYSIS_VERSION]
			)) as Array<{ id: string }>;
			analysisIds.set(tripId, row.id);
		}

		for (const spot of spots) {
			for (const [index, participant] of participants.entries()) {
				const [north, east] = OFFSETS[index % OFFSETS.length];
				const lat = spot.lat + north / METERS_PER_DEGREE_LAT;
				const lng =
					spot.lng + east / (METERS_PER_DEGREE_LAT * Math.cos((spot.lat * Math.PI) / 180));
				const suffix = String(index).padStart(2, "0");
				// Events start 2–4 hours into the Trip, a few minutes apart per member.
				const startedAt = new Date(
					new Date(participant.startsAt).getTime() + (2 * 60 + index * 7) * 60_000
				);
				await manager.query(
					`INSERT INTO "route_deviation_events"
					   ("analysis_id", "analysis_version", "config_version", "trip_id", "route_id", "route_version",
					    "package_version", "user_id", "participant_role", "started_at", "confirmed_at", "ended_at",
					    "end_reason", "sample_count", "valid_sample_count", "max_distance_meters", "avg_distance_meters",
					    "start_location", "max_distance_location", "start_route_fraction", "start_gps_log_id",
					    "end_gps_log_id", "runtime_context", "authoritative", "context_issues")
					 VALUES ($1, $2, 'v3', $3, $4, $5, '1', $6, 'camper', $7,
					   $7::timestamptz + interval '1 minute', $7::timestamptz + interval '9 minutes', 'RECOVERED',
					   18, 16, $8, $9,
					   ST_SetSRID(ST_MakePoint($10, $11), 4326)::geography,
					   ST_SetSRID(ST_MakePoint($10, $11 + 0.0006), 4326)::geography,
					   $12, $13, $14, '{}'::jsonb, true, '{}'::text[])
					 ON CONFLICT ("analysis_version", "start_gps_log_id") DO NOTHING`,
					[
						analysisIds.get(participant.tripId),
						ROUTE_DEVIATION_ANALYSIS_VERSION,
						participant.tripId,
						route.id,
						route.routeVersion,
						participant.userId,
						startedAt,
						72 + index * 6,
						58 + index * 4,
						lng,
						lat,
						spot.routeFraction,
						`${spot.key}${suffix}`,
						`${spot.key.slice(0, -2)}99${suffix}`,
					]
				);
			}
		}
	});
	return { fixture, routeId: route.id, routeVersion: route.routeVersion, spots };
}

export async function seedSafetyHotspotScenarios(ds: DataSource): Promise<void> {
	const [admin] = (await ds.query(`SELECT "id" FROM "users" WHERE "email" = $1`, [
		ADMIN_EMAIL,
	])) as Array<{
		id: string;
	}>;
	if (!admin) {
		console.log(`   ⚠️  Bỏ qua: chưa có tài khoản ${ADMIN_EMAIL}.`);
		return;
	}

	const routes: HotspotRouteContext[] = [];
	for (const fixture of HOTSPOT_ROUTES) {
		const context = await seedHotspotRouteEvidence(ds, fixture);
		if (context) routes.push(context);
	}
	if (routes.length === 0) return;

	// Real CTMS-116 detection over the evidence; idempotent, it skips places already covered.
	const detection = await new SafetyHotspotsService(new SafetyHotspotsRepository(ds)).detect(
		admin.id
	);
	console.log(
		`   • Phát hiện điểm nóng: ${detection.candidatesCreated} mới từ ${detection.eventsConsidered} lần lệch tuyến.`
	);

	// Initialize only candidates created in this run; never undo a user's review.
	const reviews = new HotspotReviewService(ds);
	for (const route of routes) {
		for (const spot of route.spots) {
			if (spot.reviewStatus === "UNDER_REVIEW" || !spot.reviewNote) continue;
			const candidates = (await ds.query(
				`SELECT "id" FROM "potential_safety_hotspots"
				 WHERE "route_id" = $1 AND "route_version" = $2 AND "status" = 'UNDER_REVIEW'
				   AND "id" = ANY($5::uuid[])
				   AND ST_DWithin("center", ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, 60)`,
				[route.routeId, route.routeVersion, spot.lng, spot.lat, detection.createdHotspotIds]
			)) as Array<{ id: string }>;
			for (const { id } of candidates) {
				await reviews.review(admin.id, id, {
					status: SafetyHotspotStatus.CONFIRMED,
					reason: spot.reviewNote,
				});
			}
		}

		const summary = (await ds.query(
			`SELECT "status", count(*)::int AS "count" FROM "potential_safety_hotspots"
			 WHERE "route_id" = $1 GROUP BY "status" ORDER BY "status"`,
			[route.routeId]
		)) as Array<{ status: string; count: number }>;
		console.log(
			`   • Điểm nóng trên tuyến ${route.fixture.routeName}: ${summary.map((row) => `${row.status} ${row.count}`).join(", ")}`
		);
	}
}

// ==========================================================================
// Porter danger-zone reports (CTMS-117 amendment)
// ==========================================================================

/**
 * Field reports from porter@ctms.local on Trips they are already assigned to, so the Admin
 * "Đề xuất điểm nguy hiểm" page has pending reports (with and without field photos) and
 * decided ones.
 *
 * Rules (AGENTS.md):
 * - Reuses porter@ctms.local and admin@ctms.local plus existing assigned Trips; creates no
 *   accounts, Routes or Trips.
 * - Fixed client request ids keep re-runs idempotent; existing rows are never rewritten.
 * - Decisions go through DangerZoneProposalsService, and only for rows inserted in this run,
 *   so an Admin's own approval or rejection is preserved.
 * - Photo URLs reuse the public landscape images already used by the Trip seed.
 */
interface PorterDangerReportFixture {
	clientRequestId: string;
	hazardType: string;
	severity: RouteDangerZoneSeverity;
	description: string;
	/** Position along the Trip's Route line (0–1), so reports sit on the trail. */
	routeFraction: number;
	accuracyMeters: number;
	/** Minutes before the end of the observation window. */
	minutesAgo: number;
	photos: string[];
	decision?:
		| { kind: "approve"; description: string; reason?: string }
		| { kind: "reject"; reason: string };
}

const PORTER_DANGER_REPORT_PHOTOS = {
	forest:
		"https://images.unsplash.com/photo-1448375240586-882707db888b?auto=format&fit=crop&w=1200&q=80",
	ridge:
		"https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=1200&q=80",
	valley:
		"https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1200&q=80",
} as const;

const PORTER_DANGER_REPORTS: PorterDangerReportFixture[] = [
	{
		clientRequestId: "d2a50117-0000-4000-8117-000000000001",
		hazardType: "SLIPPERY_OR_LANDSLIDE",
		severity: RouteDangerZoneSeverity.HIGH,
		description:
			"Đoạn dốc đất đỏ sau cơn mưa đêm qua rất trơn, hai khách trượt chân khi xuống dốc. Nên bám theo rễ cây bên phải và đi từng người một.",
		routeFraction: 0.32,
		accuracyMeters: 6,
		minutesAgo: 25,
		photos: [PORTER_DANGER_REPORT_PHOTOS.forest, PORTER_DANGER_REPORT_PHOTOS.valley],
	},
	{
		clientRequestId: "d2a50117-0000-4000-8117-000000000002",
		hazardType: "ROUTE_OBSTRUCTION",
		severity: RouteDangerZoneSeverity.MEDIUM,
		description:
			"Cây keo lớn đổ chắn ngang lối mòn sau trạm nghỉ thứ hai. Đoàn phải vòng qua bụi rậm khoảng 20 m, lối vòng chưa có dấu chỉ hướng.",
		routeFraction: 0.55,
		accuracyMeters: 9,
		minutesAgo: 70,
		photos: [PORTER_DANGER_REPORT_PHOTOS.forest],
	},
	{
		clientRequestId: "d2a50117-0000-4000-8117-000000000003",
		hazardType: "WILDLIFE",
		severity: RouteDangerZoneSeverity.MEDIUM,
		description:
			"Đàn khỉ xuống sát lối đi gần bãi đá, một con đực giật túi đồ ăn của khách khi đoàn dừng chụp ảnh. Nên nhắc khách cất kín đồ ăn trước đoạn này.",
		routeFraction: 0.68,
		accuracyMeters: 12,
		minutesAgo: 110,
		photos: [],
	},
	{
		clientRequestId: "d2a50117-0000-4000-8117-000000000004",
		hazardType: "DAMAGED_BARRIER",
		severity: RouteDangerZoneSeverity.HIGH,
		description:
			"Lan can gỗ ở điểm ngắm cảnh bị gãy hai thanh, mép vực phía dưới không còn rào chắn. Đoàn đã đứng lùi vào trong khi chụp ảnh.",
		routeFraction: 0.82,
		accuracyMeters: 5,
		minutesAgo: 150,
		photos: [PORTER_DANGER_REPORT_PHOTOS.ridge],
		decision: {
			kind: "approve",
			description:
				"Lan can gỗ tại điểm ngắm cảnh bị gãy, mép vực không có rào chắn. Đứng lùi vào trong khi chụp ảnh.",
			reason: "Host đã xác nhận lan can gãy, chờ ban quản lý sửa chữa.",
		},
	},
	{
		clientRequestId: "d2a50117-0000-4000-8117-000000000005",
		hazardType: "OTHER",
		severity: RouteDangerZoneSeverity.LOW,
		description:
			"Tổ ong vò vẽ trên cành cây cạnh lối đi, chưa thấy ong bay ra nhưng nên đi nhanh qua đoạn này.",
		routeFraction: 0.44,
		accuracyMeters: 15,
		minutesAgo: 190,
		photos: [],
		decision: {
			kind: "reject",
			reason: "Đội kiểm lâm đã di dời tổ ong vào sáng nay, lối đi đã an toàn trở lại.",
		},
	},
];

export async function seedPorterDangerZoneReports(ds: DataSource): Promise<void> {
	if (!ds.isInitialized) await ds.initialize();
	const [porter] = (await ds.query(
		`SELECT "id" FROM "users" WHERE "email" = 'porter@ctms.local' AND "role" = 'porter'`
	)) as Array<{ id: string }>;
	const [admin] = (await ds.query(`SELECT "id" FROM "users" WHERE "email" = $1`, [
		ADMIN_EMAIL,
	])) as Array<{ id: string }>;
	if (!porter || !admin) {
		console.log("   ⚠️  Bỏ qua: cần tài khoản porter@ctms.local và admin@ctms.local.");
		return;
	}
	// Trips the Porter is assigned to and has actually been out on (ongoing first).
	const trips = (await ds.query(
		`SELECT t."id", t."route_id" AS "routeId",
		        COALESCE(t."actual_started_at", t."starts_at") AS "windowStart",
		        CASE WHEN t."status" = 'ongoing' THEN now()
		             ELSE COALESCE(t."actual_ended_at", t."ends_at") END AS "windowEnd"
		 FROM "trips" t JOIN "trip_porters" tp ON tp."trip_id" = t."id"
		 WHERE tp."porter_id" = $1 AND tp."status" = 'assigned'
		   AND t."status" IN ('ongoing', 'completed')
		   AND COALESCE(t."actual_started_at", t."starts_at") < now()
		 ORDER BY (t."status" = 'ongoing') DESC, t."starts_at" DESC LIMIT 2`,
		[porter.id]
	)) as Array<{ id: string; routeId: string; windowStart: Date; windowEnd: Date }>;
	if (trips.length === 0) {
		console.log(
			"   ⚠️  Bỏ qua: porter@ctms.local chưa được phân công chuyến đang diễn ra hoặc đã kết thúc."
		);
		return;
	}

	const inserted: Array<{ id: string; fixture: PorterDangerReportFixture }> = [];
	await ds.transaction(async (manager) => {
		for (const [index, fixture] of PORTER_DANGER_REPORTS.entries()) {
			const trip = trips[index % trips.length];
			const windowStart = new Date(trip.windowStart).getTime();
			const windowEnd = new Date(trip.windowEnd).getTime();
			const observedAt = new Date(
				Math.max(windowStart + 60_000, windowEnd - fixture.minutesAgo * 60_000)
			).toISOString();
			const [point] = (await manager.query(
				`SELECT ST_X(p) AS "longitude", ST_Y(p) AS "latitude"
				 FROM (SELECT ST_LineInterpolatePoint(r."route_geom"::geometry, $2) AS p
				       FROM "trekking_routes" r WHERE r."id" = $1) line`,
				[trip.routeId, fixture.routeFraction]
			)) as Array<{ longitude: number; latitude: number }>;
			if (!point) continue;
			const location = {
				latitude: Number(point.latitude),
				longitude: Number(point.longitude),
				accuracyMeters: fixture.accuracyMeters,
				capturedAt: observedAt,
			};
			const payload = {
				tripId: trip.id,
				clientRequestId: fixture.clientRequestId,
				hazardType: fixture.hazardType,
				severity: fixture.severity,
				description: fixture.description,
				observedAt,
				location,
			};
			const rows = (await manager.query(
				`INSERT INTO "danger_zone_proposals"
				   ("source", "route_id", "trip_id", "proposer_id", "client_request_id", "request_payload",
				    "hazard_type", "geom", "radius_m", "severity", "description", "location_accuracy_meters",
				    "observed_at", "created_at")
				 VALUES ('PORTER', $1, $2, $3, $4, $5::jsonb, $6,
				   ST_SetSRID(ST_MakePoint($7, $8), 4326)::geography, $9, $10, $11, $12, $13,
				   $13::timestamptz + interval '1 minute')
				 ON CONFLICT ("proposer_id", "client_request_id") WHERE "source" = 'PORTER' DO NOTHING
				 RETURNING "id"`,
				[
					trip.routeId,
					trip.id,
					porter.id,
					fixture.clientRequestId,
					JSON.stringify(payload),
					fixture.hazardType,
					location.longitude,
					location.latitude,
					PORTER_PROPOSAL_RADIUS_METERS,
					fixture.severity,
					fixture.description,
					fixture.accuracyMeters,
					observedAt,
				]
			)) as Array<{ id: string }>;
			if (!rows[0]) continue;
			inserted.push({ id: rows[0].id, fixture });
			for (const [photoIndex, url] of fixture.photos.entries()) {
				await manager.query(
					`INSERT INTO "danger_zone_proposal_photos"
					   ("proposal_id", "url", "content_type", "size_bytes", "sha256", "created_at")
					 VALUES ($1, $2, 'image/jpeg', $3, $4, $5::timestamptz + make_interval(secs => $6))
					 ON CONFLICT ("proposal_id", "sha256") DO NOTHING`,
					[
						rows[0].id,
						url,
						240_000 + photoIndex * 18_000,
						createHash("sha256").update(url).digest("hex"),
						observedAt,
						90 + photoIndex * 5,
					]
				);
			}
		}
	});

	const proposals = new DangerZoneProposalsService(
		new DangerZoneProposalsRepository(ds),
		new RouteDangerZonesService(new RouteDangerZonesRepository(RouteDangerZone, ds.manager), ds)
	);
	for (const { id, fixture } of inserted) {
		if (fixture.decision?.kind === "approve") {
			await proposals.approve(admin.id, id, {
				severity: fixture.severity,
				description: fixture.decision.description,
				radiusMeters: PORTER_PROPOSAL_RADIUS_METERS,
				reason: fixture.decision.reason,
			});
		} else if (fixture.decision?.kind === "reject") {
			await proposals.reject(admin.id, id, { reason: fixture.decision.reason });
		}
	}

	const summary = (await ds.query(
		`SELECT "status", count(*)::int AS "count" FROM "danger_zone_proposals"
		 WHERE "source" = 'PORTER' GROUP BY "status" ORDER BY "status"`
	)) as Array<{ status: string; count: number }>;
	console.log(
		`   • Báo cáo điểm nguy hiểm của Porter: ${inserted.length} mới; ${summary
			.map((row) => `${row.status} ${row.count}`)
			.join(", ")}`
	);
}

const BCRYPT_COST_FACTOR = 10;
export const DEMO_SYNC_TRIP_ID = "a1736fee-62be-4991-9478-a62288e9b80a";
export const DEMO_OFFLINE_BUFFER_TRIP_ID = "c3958000-0064-4064-8064-000000000064";

// ==========================================================================
// PORTER SEED FIXTURES & DATA DEFINITIONS
// ==========================================================================

export const PORTER_SEED_ROUTE_NAMES = [
	"Bán Đảo Sơn Trà Discovery",
	"Hải Vân Pass - Nam Hải Vân Trail",
	"Rừng Nguyên Sinh Bà Nà - Núi Chúa",
	"Khe Ram - Suối Mơ - Rừng Hòa Bắc",
] as const;

export type PorterSeedRouteName = (typeof PORTER_SEED_ROUTE_NAMES)[number];
export type PorterSeedAvailability = "available" | "unavailable";
export type PorterSeedProficiency = "learning" | "proficient" | "expert";
export type PorterSeedUserStatus = "active" | "suspended";

export const PORTER_STANDARD_SKILLS = {
	BASIC_PREPARATION: "Chuẩn bị hành trang",
	GROUP_FOLLOWING: "Đi theo đoàn",
	ROUTE_NAVIGATION: "Định hướng trên tuyến",
	BASIC_FIRST_AID: "Sơ cứu cơ bản",
	ITINERARY_PLANNING: "Lập kế hoạch hành trình",
	RESCUE_COORDINATION: "Điều phối cứu hộ",
} as const;

export interface PorterSeedCertificate {
	type: "wfa" | "rescue" | "guide_card" | "other";
	name: string;
	certificateNumber?: string;
	issuedBy: string;
	issueDaysAgo?: number;
	expiryDaysFromNow: number;
	fileUrl: string;
	status: "pending" | "verified" | "rejected";
	rejectionReason?: string;
}

export interface PorterSeedFixture {
	key: string;
	email: string;
	phone: string;
	fullName: string;
	userStatus: PorterSeedUserStatus;
	profile: {
		experienceYears: number;
		availabilityStatus: PorterSeedAvailability;
		ratingAvg: number;
		completedTrips: number;
		languages: string[];
	} | null;
	qualification: {
		proficiency: PorterSeedProficiency;
		timesLed: number;
		routeNames: readonly PorterSeedRouteName[];
	} | null;
	certificates?: readonly PorterSeedCertificate[];
	skills?: readonly string[];
	conflictingTripTitle?: string;
}

export interface PorterSeedTripScenario {
	title: string;
	window: {
		startsAfterDays: number;
		startHour: number;
		endsAfterDays: number;
		endHour: number;
	};
}

export const PORTER_CONFLICT_TARGET_TRIP: PorterSeedTripScenario = {
	title: "Trekking Khe Ram - Rừng Hòa Bắc",
	window: { startsAfterDays: 2, startHour: 6, endsAfterDays: 3, endHour: 17 },
};

export const PORTER_NON_CONFLICT_TARGET_TRIP: PorterSeedTripScenario = {
	title: "Khám Phá Bán Đảo Sơn Trà",
	window: { startsAfterDays: 4, startHour: 7, endsAfterDays: 4, endHour: 16 },
};

export const PORTER_CONFLICT_ASSIGNMENT_TRIP: PorterSeedTripScenario = {
	title: "Trekking Khe Ram – Dòng suối giữa rừng",
	window: { startsAfterDays: 2, startHour: 12, endsAfterDays: 2, endHour: 16 },
};

export const PORTER_CONFLICT_TRIP_TITLE = PORTER_CONFLICT_ASSIGNMENT_TRIP.title;

export function porterSeedTripWindowsOverlap(
	left: PorterSeedTripScenario["window"],
	right: PorterSeedTripScenario["window"]
): boolean {
	const leftStart = left.startsAfterDays * 24 + left.startHour;
	const leftEnd = left.endsAfterDays * 24 + left.endHour;
	const rightStart = right.startsAfterDays * 24 + right.startHour;
	const rightEnd = right.endsAfterDays * 24 + right.endHour;
	return leftStart < rightEnd && leftEnd > rightStart;
}

export const PORTER_SEED_FIXTURES: readonly PorterSeedFixture[] = [
	{
		key: "expert-lead",
		email: "porter@ctms.local",
		phone: "0900000001",
		fullName: "Nguyễn Minh Sơn",
		userStatus: "active",
		profile: {
			experienceYears: 5,
			availabilityStatus: "available",
			ratingAvg: 4.95,
			completedTrips: 42,
			languages: ["Tiếng Việt", "Tiếng Anh"],
		},
		qualification: {
			proficiency: "expert",
			timesLed: 28,
			routeNames: PORTER_SEED_ROUTE_NAMES,
		},
		certificates: [
			{
				type: "wfa",
				name: "Sơ cấp cứu nơi hoang dã WFA",
				certificateNumber: "WFA-VN-2024-019",
				issuedBy: "Hội Chữ thập đỏ Việt Nam",
				issueDaysAgo: 180,
				expiryDaysFromNow: 520,
				fileUrl: "/uploads/certificates/cert-wfa-demo.png",
				status: "verified",
			},
			{
				type: "rescue",
				name: "Kỹ thuật cứu hộ đường sông và suối thác",
				certificateNumber: "RIVER-RES-005",
				issuedBy: "Trung tâm Đào tạo Cứu hộ Đường thủy",
				issueDaysAgo: 100,
				expiryDaysFromNow: 200,
				fileUrl: "/uploads/certificates/cert-river-rescue-demo.png",
				status: "rejected",
				rejectionReason:
					"Ảnh chụp chứng chỉ bị mờ góc dưới bên phải, không đọc được số hiệu và ngày cấp. Vui lòng chụp lại rõ nét cả 4 góc.",
			},
		],
		skills: [
			PORTER_STANDARD_SKILLS.ROUTE_NAVIGATION,
			PORTER_STANDARD_SKILLS.BASIC_FIRST_AID,
			PORTER_STANDARD_SKILLS.BASIC_PREPARATION,
			PORTER_STANDARD_SKILLS.GROUP_FOLLOWING,
			PORTER_STANDARD_SKILLS.ITINERARY_PLANNING,
			PORTER_STANDARD_SKILLS.RESCUE_COORDINATION,
		],
	},
	{
		key: "proficient-lead",
		email: "porter.proficient@ctms.local",
		phone: "0900000021",
		fullName: "Trần Hoàng An",
		userStatus: "active",
		profile: {
			experienceYears: 4,
			availabilityStatus: "available",
			ratingAvg: 4.7,
			completedTrips: 24,
			languages: ["Tiếng Việt"],
		},
		qualification: {
			proficiency: "proficient",
			timesLed: 9,
			routeNames: PORTER_SEED_ROUTE_NAMES,
		},
		certificates: [
			{
				type: "wfa",
				name: "Sơ cấp cứu nơi hoang dã WFA",
				certificateNumber: "WFA-VN-2025-042",
				issuedBy: "Viện Cứu hộ & Hoang dã Việt Nam",
				issueDaysAgo: 60,
				expiryDaysFromNow: 640,
				fileUrl: "/uploads/certificates/cert-wfa-demo.png",
				status: "verified",
			},
			{
				type: "other",
				name: "Kỹ năng sinh tồn và định vị rừng sâu",
				certificateNumber: "SURV-VN-2026-11",
				issuedBy: "Hiệp hội Kỹ năng Dã ngoại",
				issueDaysAgo: 15,
				expiryDaysFromNow: 365,
				fileUrl: "/uploads/certificates/cert-survival-demo.png",
				status: "pending",
			},
		],
	},
	{
		key: "learning-support",
		email: "porter.learning@ctms.local",
		phone: "0900000022",
		fullName: "Lê Thị Mai",
		userStatus: "active",
		profile: {
			experienceYears: 1,
			availabilityStatus: "available",
			ratingAvg: 4.2,
			completedTrips: 5,
			languages: ["Tiếng Việt"],
		},
		qualification: {
			proficiency: "learning",
			timesLed: 0,
			routeNames: PORTER_SEED_ROUTE_NAMES,
		},
		certificates: [
			{
				type: "wfa",
				name: "Sơ cấp cứu cơ bản (WFA)",
				certificateNumber: "WFA-VN-2023-007",
				issuedBy: "Viện Sơ cứu Y tế Cộng đồng",
				issueDaysAgo: 730,
				expiryDaysFromNow: -30,
				fileUrl: "/uploads/certificates/cert-wfa-expired.png",
				status: "verified",
			},
		],
	},
	{
		key: "support-no-qualification",
		email: "porter.support@ctms.local",
		phone: "0900000023",
		fullName: "Phạm Quốc Bảo",
		userStatus: "active",
		profile: {
			experienceYears: 2,
			availabilityStatus: "available",
			ratingAvg: 4.4,
			completedTrips: 11,
			languages: ["Tiếng Việt"],
		},
		qualification: null,
	},
	{
		key: "second-expert-lead",
		email: "porter.expert@ctms.local",
		phone: "0900000024",
		fullName: "Đỗ Thanh Tùng",
		userStatus: "active",
		profile: {
			experienceYears: 8,
			availabilityStatus: "available",
			ratingAvg: 4.85,
			completedTrips: 67,
			languages: ["Tiếng Việt", "Tiếng Anh"],
		},
		qualification: {
			proficiency: "expert",
			timesLed: 41,
			routeNames: PORTER_SEED_ROUTE_NAMES,
		},
		certificates: [
			{
				type: "wfa",
				name: "Sơ cấp cứu nơi hoang dã WFA",
				certificateNumber: "WFA-VN-2025-089",
				issuedBy: "Viện Cứu hộ & Hoang dã Việt Nam",
				issueDaysAgo: 120,
				expiryDaysFromNow: 550,
				fileUrl: "/uploads/certificates/cert-wfa-demo.png",
				status: "verified",
			},
			{
				type: "rescue",
				name: "Cứu hộ địa hình núi dốc",
				certificateNumber: "RESCUE-MT-104",
				issuedBy: "Hội Cứu nạn Ngoài trời Quốc gia",
				issueDaysAgo: 90,
				expiryDaysFromNow: 430,
				fileUrl: "/uploads/certificates/cert-mountain-rescue-demo.png",
				status: "verified",
			},
			{
				type: "guide_card",
				name: "Thẻ hướng dẫn viên du lịch quốc tế",
				certificateNumber: "HDV-QT-7749",
				issuedBy: "Tổng cục Du lịch",
				issueDaysAgo: 300,
				expiryDaysFromNow: 695,
				fileUrl: "/uploads/certificates/cert-guide-license-demo.png",
				status: "verified",
			},
		],
	},
	{
		key: "unavailable",
		email: "porter.unavailable@ctms.local",
		phone: "0900000025",
		fullName: "Võ Ngọc Hà",
		userStatus: "active",
		profile: {
			experienceYears: 6,
			availabilityStatus: "unavailable",
			ratingAvg: 4.6,
			completedTrips: 31,
			languages: ["Tiếng Việt"],
		},
		qualification: {
			proficiency: "expert",
			timesLed: 17,
			routeNames: PORTER_SEED_ROUTE_NAMES,
		},
	},
	{
		key: "inactive-account",
		email: "porter.inactive@ctms.local",
		phone: "0900000026",
		fullName: "Bùi Đức Long",
		userStatus: "suspended",
		profile: {
			experienceYears: 7,
			availabilityStatus: "available",
			ratingAvg: 4.8,
			completedTrips: 38,
			languages: ["Tiếng Việt"],
		},
		qualification: null,
	},
	{
		key: "missing-profile",
		email: "porter.no-profile@ctms.local",
		phone: "0900000027",
		fullName: "Ngô Hải Nam",
		userStatus: "active",
		profile: null,
		qualification: null,
	},
	{
		key: "schedule-conflict",
		email: "porter.conflict@ctms.local",
		phone: "0900000028",
		fullName: "Hoàng Gia Huy",
		userStatus: "active",
		profile: {
			experienceYears: 3,
			availabilityStatus: "available",
			ratingAvg: 4.5,
			completedTrips: 16,
			languages: ["Tiếng Việt"],
		},
		qualification: {
			proficiency: "proficient",
			timesLed: 6,
			routeNames: PORTER_SEED_ROUTE_NAMES,
		},
		conflictingTripTitle: PORTER_CONFLICT_TRIP_TITLE,
	},
];

// ==========================================================================
// REPAIR DEMO BOOKING CANCELLATION HELPER
// ==========================================================================

export interface DemoBooking {
	id: string;
	status: string;
	paymentStatus: string;
	email: string;
	title: string;
	totalAmount: string;
	policy: unknown;
	snapshot: unknown;
	idempotencyKey: string | null;
	fingerprint: string | null;
}

export const DEMO_EMAILS = new Set([
	"camper@ctms.local",
	"camper.lan@ctms.local",
	"camper.nam@ctms.local",
	"camper.tuan@ctms.local",
	"camper.nhu@ctms.local",
]);

/** Repair synthetic seed data only. Never call from a booking/payment request. */
export async function repairDemoBookingCancellation(
	dataSource: DataSource,
	bookingId: string
): Promise<{ policyRepaired: boolean; chargeCreated: boolean }> {
	if (process.env.NODE_ENV === "production") {
		throw new Error("Demo repair is disabled in production");
	}
	return dataSource.transaction(async (manager) => {
		const rows: DemoBooking[] = await manager.query(
			`SELECT b.id,b.status,b.payment_status AS "paymentStatus",u.email,t.title,b.total_amount AS "totalAmount",t.cancellation_policy AS policy,b.cancellation_policy_snapshot AS snapshot,b.idempotency_key AS "idempotencyKey",b.request_fingerprint AS fingerprint
   FROM bookings b JOIN users u ON u.id=b.user_id JOIN trips t ON t.id=b.trip_id WHERE b.id=$1 FOR UPDATE OF b,t`,
			[bookingId]
		);
		const booking = rows[0];
		if (
			!booking ||
			!DEMO_EMAILS.has(booking.email) ||
			!booking.title.startsWith("[CTMS-024]") ||
			booking.idempotencyKey ||
			booking.fingerprint
		) {
			throw new Error("Refusing to repair a non-seed Booking");
		}
		if (booking.status !== "confirmed" || booking.paymentStatus !== "paid") {
			return { policyRepaired: false, chargeCreated: false };
		}
		const policy = parseCancellationPolicy(booking.policy);
		let policyRepaired = false;
		if (booking.snapshot === null) {
			await manager.query(
				"UPDATE bookings SET cancellation_policy_snapshot=$2::jsonb WHERE id=$1",
				[bookingId, JSON.stringify(policy)]
			);
			policyRepaired = true;
		}
		const payments: { id: string }[] = await manager.query(
			"SELECT id FROM payments WHERE booking_id=$1",
			[bookingId]
		);
		let chargeCreated = false;
		if (!payments.length && Number(booking.totalAmount) > 0) {
			const key = `demo-seed:charge:${bookingId}`;
			const charge: { id: string }[] = await manager.query(
				`INSERT INTO payments (booking_id,type,status,amount,idempotency_key,request_fingerprint,provider_reference) VALUES ($1,'charge','succeeded',$2,$3,$4,'DEMO-SEED-NO-REAL-PAYMENT') RETURNING id`,
				[bookingId, booking.totalAmount, key, createHash("sha256").update(key).digest("hex")]
			);
			await manager.query(
				`INSERT INTO payment_transactions (payment_id,status,raw_payload) VALUES ($1,'succeeded',$2::jsonb)`,
				[charge[0].id, JSON.stringify({ source: "demo-seed-repair", simulated: true })]
			);
			chargeCreated = true;
		}
		if (policyRepaired || chargeCreated) {
			await manager.query(
				`INSERT INTO audit_logs (actor_id,action,target_type,target_id,before,after,reason) SELECT user_id,'demo.booking_repaired','booking',id,$2::jsonb,$3::jsonb,'Repair synthetic seed policy/payment evidence; no real payment' FROM bookings WHERE id=$1`,
				[
					bookingId,
					JSON.stringify({ policySnapshot: booking.snapshot, paymentCount: payments.length }),
					JSON.stringify({ policyRepaired, chargeCreated }),
				]
			);
		}
		return { policyRepaired, chargeCreated };
	});
}

// ==========================================================================
// [0/9] CLEAN / WIPE DATABASE (FRESH SEED)
// ==========================================================================
export const SYSTEM_PRESERVED_TABLES = ["migrations", "spatial_ref_sys", "geo_areas"] as const;

export const SURVIVAL_DOCUMENT_PRESERVED_TABLES = [
	"survival_documents",
	"survival_document_uploads",
	"survival_document_versions",
	"survival_document_outbox",
	"survival_document_edit_drafts",
	"survival_document_edit_requests",
	"knowledge_chunk_sets",
	"knowledge_chunks",
	"knowledge_chunk_publications",
	"knowledge_chunk_event_receipts",
	"knowledge_embeddings",
] as const;

const SURVIVAL_SELECTIVE_CLEAN_TABLES = ["users", "user_roles", "audit_logs"] as const;

export interface CleanDatabaseOptions {
	preserveSurvivalDocuments?: boolean;
}

function quotePgIdentifier(identifier: string): string {
	return `"${identifier.replace(/"/g, '""')}"`;
}

export async function cleanDatabase(
	ds = dataSource,
	options: CleanDatabaseOptions = {}
): Promise<void> {
	if (process.env.NODE_ENV === "production") {
		throw new Error("[cleanDatabase] Refusing to truncate database in production!");
	}
	if (!ds.isInitialized) {
		await ds.initialize();
	}

	const preserveSurvivalDocuments = options.preserveSurvivalDocuments ?? true;
	const existingTablesRes: Array<{ tablename: string }> = await ds.query(`
		SELECT tablename
		FROM pg_tables
		WHERE schemaname = 'public'
	`);
	const existingTables = new Set(existingTablesRes.map((row) => row.tablename));

	const excludedTables = new Set<string>(SYSTEM_PRESERVED_TABLES);
	if (preserveSurvivalDocuments) {
		for (const table of SURVIVAL_DOCUMENT_PRESERVED_TABLES) excludedTables.add(table);
		for (const table of SURVIVAL_SELECTIVE_CLEAN_TABLES) excludedTables.add(table);
	}

	const tablesToTruncate = [...existingTables].filter((table) => !excludedTables.has(table)).sort();

	if (tablesToTruncate.length > 0) {
		const tableList = tablesToTruncate.map(quotePgIdentifier).join(", ");
		console.log(
			preserveSurvivalDocuments
				? "[cleanDatabase] 🧹 Truncating operational tables (preserving /admin/survival-documents & RAG data)..."
				: "[cleanDatabase] 🧹 Truncating all user tables with CASCADE..."
		);
		await ds.query(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`);
	}

	if (preserveSurvivalDocuments) {
		if (existingTables.has("audit_logs")) {
			await ds.query(
				`DELETE FROM "audit_logs" WHERE "target_type" IS DISTINCT FROM 'survival_document'`
			);
		}

		const userIdSources: string[] = [];
		if (existingTables.has("survival_documents")) {
			userIdSources.push(
				`SELECT "created_by" AS user_id FROM "survival_documents" WHERE "created_by" IS NOT NULL`
			);
		}
		if (existingTables.has("survival_document_versions")) {
			userIdSources.push(
				`SELECT "created_by" AS user_id FROM "survival_document_versions" WHERE "created_by" IS NOT NULL`,
				`SELECT "reviewed_by" AS user_id FROM "survival_document_versions" WHERE "reviewed_by" IS NOT NULL`,
				`SELECT "published_by" AS user_id FROM "survival_document_versions" WHERE "published_by" IS NOT NULL`
			);
		}
		if (existingTables.has("survival_document_edit_drafts")) {
			userIdSources.push(
				`SELECT "created_by" AS user_id FROM "survival_document_edit_drafts" WHERE "created_by" IS NOT NULL`
			);
		}
		if (existingTables.has("audit_logs")) {
			userIdSources.push(
				`SELECT "actor_id" AS user_id FROM "audit_logs" WHERE "target_type" = 'survival_document' AND "actor_id" IS NOT NULL`
			);
		}

		const preservedUserRows: Array<{ user_id: string }> =
			userIdSources.length > 0 ? await ds.query(userIdSources.join("\nUNION\n")) : [];
		const preservedUserIds = preservedUserRows.map((row) => row.user_id);

		if (existingTables.has("user_roles")) {
			if (preservedUserIds.length > 0) {
				await ds.query(`DELETE FROM "user_roles" WHERE NOT ("user_id" = ANY($1::uuid[]))`, [
					preservedUserIds,
				]);
			} else {
				await ds.query(`DELETE FROM "user_roles"`);
			}
		}

		if (existingTables.has("users")) {
			if (preservedUserIds.length > 0) {
				await ds.query(`DELETE FROM "users" WHERE NOT ("id" = ANY($1::uuid[]))`, [
					preservedUserIds,
				]);
			} else {
				await ds.query(`DELETE FROM "users"`);
			}
		}
	}

	if (existingTables.has("geo_areas")) {
		await ds.query(`
			INSERT INTO "geo_areas" ("code", "province_code", "province_name", "name", "sort_order") VALUES
			('DNG-HOA-VANG', '48', 'Thành phố Đà Nẵng', 'Huyện Hòa Vang', 1),
			('DNG-LIEN-CHIEU', '48', 'Thành phố Đà Nẵng', 'Quận Liên Chiểu', 2),
			('DNG-NGU-HANH-SON', '48', 'Thành phố Đà Nẵng', 'Quận Ngũ Hành Sơn', 3),
			('DNG-HAI-CHAU', '48', 'Thành phố Đà Nẵng', 'Quận Hải Châu', 4),
			('DNG-THANH-KHE', '48', 'Thành phố Đà Nẵng', 'Quận Thanh Khê', 5),
			('DNG-CAM-LE', '48', 'Thành phố Đà Nẵng', 'Quận Cẩm Lệ', 6),
			('DNG-SON-TRA', '48', 'Thành phố Đà Nẵng', 'Quận Sơn Trà', 7)
			ON CONFLICT ("code") DO NOTHING
		`);
	}

	console.log(
		preserveSurvivalDocuments
			? `[cleanDatabase] ✅ Successfully wiped ${tablesToTruncate.length} operational tables while preserving survival documents & RAG data.\n`
			: `[cleanDatabase] ✅ Successfully wiped ${tablesToTruncate.length} tables clean (RESTART IDENTITY CASCADE).\n`
	);
}

// ==========================================================================
// [1/6] ADMIN & PORTER ACCOUNTS
// ==========================================================================
interface SeedAccount {
	label: string;
	email: string;
	phone: string;
	password: string;
	role: "admin" | "porter" | "camper" | "host";
	fullName?: string;
	avatarUrl?: string;
	dateOfBirth?: string;
	address?: string;
	gender?: "male" | "female" | "other";
}

export const SEED_ACCOUNTS: SeedAccount[] = [
	{
		label: "admin",
		email: "admin@ctms.local",
		phone: "0900000000",
		password: "Admin@123",
		role: "admin",
		fullName: "Lê Minh Tuấn",
	},
	{
		label: "host",
		email: "host@ctms.local",
		phone: "0900000002",
		password: "Host@123",
		role: "host",
		fullName: "Nguyễn Thị Ban Mai",
	},
	{
		label: "porter",
		email: "porter@ctms.local",
		phone: "0900000001",
		password: "Porter@123",
		role: "porter",
		fullName: "Nguyễn Minh Sơn",
		avatarUrl: "https://i.pravatar.cc/160?img=12",
	},
	{
		label: "porter2",
		email: "porter2@ctms.local",
		phone: "0900000004",
		password: "Porter2@123",
		role: "porter",
		fullName: "Trần Quốc Huy",
		avatarUrl: "https://i.pravatar.cc/160?img=68",
	},
	{
		label: "camper",
		email: "camper@ctms.local",
		phone: "0900000003",
		password: "Camper@123",
		role: "camper",
		fullName: "Nguyễn Văn An",
		dateOfBirth: "1998-10-20",
		gender: "male",
		address: "Số 123 Nguyễn Văn Linh, Phường Hải Châu, TP. Đà Nẵng",
	},
	{
		label: "camper2",
		email: "camper2@ctms.local",
		phone: "0900000005",
		password: "Camper@123",
		role: "camper",
		fullName: "Phạm Minh Khôi",
		dateOfBirth: "1999-05-14",
		gender: "male",
		address: "Số 48 Võ Nguyên Giáp, Phường Mỹ An, Quận Ngũ Hành Sơn, TP. Đà Nẵng",
	},
];

export async function seedDevAdmin(): Promise<void> {
	if (process.env.NODE_ENV === "production") {
		throw new Error("[seed:dev-admin] Refusing to run with NODE_ENV=production.");
	}

	if (!dataSource.isInitialized) {
		await dataSource.initialize();
	}

	for (const account of SEED_ACCOUNTS) {
		await seedAccount(account);
	}
}

async function seedAccount(account: SeedAccount): Promise<void> {
	const existing: Array<{ id: string; email: string | null }> = await dataSource.query(
		'SELECT "id", "email" FROM "users" WHERE "email" = $1 OR "phone" = $2',
		[account.email, account.phone]
	);

	if (existing.length > 0) {
		await grantRole(existing[0].id, account.role);
		await dataSource.query(
			`UPDATE "users" 
			 SET "full_name" = COALESCE("full_name", $2), 
			     "avatar_url" = COALESCE("avatar_url", $3),
			     "date_of_birth" = COALESCE($4, "date_of_birth"),
			     "address" = COALESCE($5, "address"),
			     "gender" = COALESCE($6, "gender")
			 WHERE "id" = $1`,
			[
				existing[0].id,
				account.fullName ?? account.label,
				account.avatarUrl ?? null,
				account.dateOfBirth ?? null,
				account.address ?? null,
				account.gender ?? null,
			]
		);
		console.log(
			`[seed:dev-admin] ${account.label} already exists (id=${existing[0].id}, email=${existing[0].email}) — ensured role=${account.role}.`
		);
		return;
	}

	const passwordHash = await hash(account.password, BCRYPT_COST_FACTOR);

	const inserted: Array<{ id: string }> = await dataSource.query(
		`INSERT INTO "users" (email, phone, password_hash, role, status, full_name, avatar_url, date_of_birth, address, gender)
				 VALUES ($1, $2, $3, $4, 'active', $5, $6, $7, $8, $9)
			 ON CONFLICT (email) DO NOTHING
			 RETURNING id`,
		[
			account.email,
			account.phone,
			passwordHash,
			account.role,
			account.fullName ?? account.label,
			account.avatarUrl ?? null,
			account.dateOfBirth ?? null,
			account.address ?? null,
			account.gender ?? null,
		]
	);

	if (inserted.length === 0) {
		const concurrentExisting: Array<{ id: string; email: string | null }> = await dataSource.query(
			'SELECT "id", "email" FROM "users" WHERE "email" = $1 OR "phone" = $2',
			[account.email, account.phone]
		);
		if (concurrentExisting.length > 0) {
			await grantRole(concurrentExisting[0].id, account.role);
		}
		console.log(
			`[seed:dev-admin] ${account.label} insert skipped by ON CONFLICT — ensured role if row now exists.`
		);
		return;
	}

	await grantRole(inserted[0].id, account.role);
	console.log(
		`[seed:dev-admin] Created dev ${account.label} account (id=${inserted[0].id}, email=${account.email}).`
	);
}

async function grantRole(userId: string, role: SeedAccount["role"]): Promise<void> {
	await dataSource.query(
		`INSERT INTO "user_roles" ("user_id", "role")
		 VALUES ($1, $2)
		 ON CONFLICT ("user_id", "role") DO NOTHING`,
		[userId, role]
	);
}

// ==========================================================================
// [2/6] HOST & BASELINE TREKKING ROUTE
// ==========================================================================
export async function seedDevHostAndRoute(): Promise<void> {
	if (!dataSource.isInitialized) {
		await dataSource.initialize();
	}
	console.log("[seed:dev-host] Database initialized.");

	// 1. Create Host user
	const hostEmail = "host@ctms.local";
	const hostPhone = "0900000002";
	const hostPassword = "Host@123";

	const existingUser: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "users" WHERE "email" = $1 OR "phone" = $2',
		[hostEmail, hostPhone]
	);

	let hostId = "";
	if (existingUser.length > 0) {
		hostId = existingUser[0].id;
		const passwordHash = await hash(hostPassword, BCRYPT_COST_FACTOR);
		await dataSource.query('UPDATE "users" SET password_hash = $1 WHERE id = $2', [
			passwordHash,
			hostId,
		]);
		console.log(`[seed:dev-host] Host already exists with ID: ${hostId}`);
	} else {
		const passwordHash = await hash(hostPassword, BCRYPT_COST_FACTOR);
		const insertedUser: Array<{ id: string }> = await dataSource.query(
			`INSERT INTO "users" (email, phone, password_hash, role, status, full_name)
			 VALUES ($1, $2, $3, 'host', 'active', 'Nguyễn Thị Ban Mai')
			 RETURNING id`,
			[hostEmail, hostPhone, passwordHash]
		);
		hostId = insertedUser[0].id;
		await dataSource.query(
			`INSERT INTO "user_roles" (user_id, role) VALUES ($1, 'host') ON CONFLICT DO NOTHING`,
			[hostId]
		);
		console.log(`[seed:dev-host] Created Host user with ID: ${hostId}`);
	}

	// 2. Create active Trekking Route
	const routeName = "Hải Vân Pass - Nam Hải Vân Trail";
	const existingRoute: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "trekking_routes" WHERE "host_id" = $1 AND "name" = $2',
		[hostId, routeName]
	);

	if (existingRoute.length > 0) {
		console.log(`[seed:dev-host] Route already exists with ID: ${existingRoute[0].id}`);
	} else {
		const insertedRoute: Array<{ id: string }> = await dataSource.query(
			`INSERT INTO "trekking_routes" (host_id, name, description, route_geom, length_meters, difficulty, expected_duration_minutes, status)
			 VALUES ($1, $2, 'Trekking sườn Nam Hải Vân, ngắm vịnh Làng Vân và rừng ven biển Đà Nẵng.', ST_GeogFromText('SRID=4326;LINESTRING(108.130416 16.177447, 108.129875 16.178346, 108.130444 16.179404, 108.131082 16.180329, 108.130992 16.181178, 108.131252 16.182091, 108.131425 16.183078, 108.131462 16.184202, 108.131477 16.18528, 108.132122 16.186075, 108.133295 16.186468, 108.134185 16.186268, 108.135456 16.185394, 108.136429 16.184857, 108.135761 16.185431, 108.134597 16.186781, 108.133973 16.187385, 108.132742 16.187347, 108.131653 16.187331, 108.13078 16.187278, 108.131052 16.188294, 108.131331 16.189088, 108.131045 16.190109, 108.131074 16.191038, 108.131144 16.191906, 108.130876 16.19278, 108.131203 16.193577, 108.131827 16.194337, 108.132416 16.194953, 108.133427 16.194963, 108.134289 16.195357, 108.135026 16.195821, 108.13482 16.196662, 108.134452 16.197561, 108.134012 16.198492, 108.133292 16.199112, 108.13271 16.199317)'), 2500, 'moderate', 180, 'active')
			 RETURNING id`,
			[hostId, routeName]
		);
		console.log(`[seed:dev-host] Created active Trekking Route with ID: ${insertedRoute[0].id}`);
	}

	console.log("[seed:dev-host] Seeding completed successfully!");
}

// ==========================================================================
// [3/6] FULL TRIPS ECOSYSTEM (EQUIPMENT, ROUTES, CAMPSITES, CAMPERS, TRIPS)
// ==========================================================================
export async function seedDevTrips(): Promise<void> {
	if (!dataSource.isInitialized) {
		await dataSource.initialize();
	}
	console.log("[seed:dev-trips] Database initialized.");

	try {
		// 1. Ensure Host user
		const hostEmail = "host@ctms.local";
		const hostPhone = "0900000002";
		const hostPassword = "Host@123";

		const existingUser: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "users" WHERE "email" = $1 OR "phone" = $2',
			[hostEmail, hostPhone]
		);

		let hostId = "";
		if (existingUser.length > 0) {
			hostId = existingUser[0].id;
		} else {
			const passwordHash = await hash(hostPassword, BCRYPT_COST_FACTOR);
			const insertedUser: Array<{ id: string }> = await dataSource.query(
				`INSERT INTO "users" (email, phone, password_hash, role, status, full_name)
				 VALUES ($1, $2, $3, 'host', 'active', 'Nguyễn Thị Ban Mai')
				 RETURNING id`,
				[hostEmail, hostPhone, passwordHash]
			);
			hostId = insertedUser[0].id;
			await dataSource.query(
				`INSERT INTO "user_roles" (user_id, role) VALUES ($1, 'host') ON CONFLICT DO NOTHING`,
				[hostId]
			);
			console.log(`[seed:dev-trips] Created Host user: ${hostId}`);
		}

		// 2. Ensure Equipment Catalog Items for Host
		const equipmentData = [
			{
				name: "Lều cắm trại 2 người Naturehike chống nước",
				category: "Lều bạt",
				quantityTotal: 15,
				rentalPricePerDay: 80000,
				maintenanceSchedule: "Kiểm tra khung nhôm và vải lều sau mỗi chuyến đi",
			},
			{
				name: "Lều cắm trại 4 người Coleman cao cấp",
				category: "Lều bạt",
				quantityTotal: 10,
				rentalPricePerDay: 140000,
				maintenanceSchedule: "Vệ sinh, phơi khô và kiểm tra cọc ghim định kỳ",
			},
			{
				name: "Túi ngủ dã ngoại du lịch (10°C - 15°C)",
				category: "Túi & đệm ngủ",
				quantityTotal: 25,
				rentalPricePerDay: 40000,
				maintenanceSchedule: "Giặt sấy tiệt trùng sau mỗi lần sử dụng",
			},
			{
				name: "Đệm hơi cách nhiệt dã ngoại xếp gọn",
				category: "Túi & đệm ngủ",
				quantityTotal: 20,
				rentalPricePerDay: 35000,
				maintenanceSchedule: "Kiểm tra van khí và áp lực giữ hơi",
			},
			{
				name: "Balo trekking trợ lực 50L Deuter",
				category: "Balo & túi",
				quantityTotal: 12,
				rentalPricePerDay: 70000,
				maintenanceSchedule: "Kiểm tra hệ thống đai hông, khóa cài và khóa kéo",
			},
			{
				name: "Gậy leo núi Carbon siêu nhẹ (Cặp)",
				category: "Trang bị dã ngoại",
				quantityTotal: 30,
				rentalPricePerDay: 30000,
				maintenanceSchedule: "Kiểm tra khớp vặn khóa và đầu bọc cao su",
			},
			{
				name: "Đèn pin đội đầu chống nước IPX8 Black Diamond",
				category: "Đèn & chiếu sáng",
				quantityTotal: 25,
				rentalPricePerDay: 35000,
				maintenanceSchedule: "Sạc đầy pin lithium và kiểm tra roong chống nước",
			},
			{
				name: "Bếp ga dã ngoại mini và bộ nồi nhôm xếp gọn",
				category: "Dụng cụ nấu nướng",
				quantityTotal: 10,
				rentalPricePerDay: 65000,
				maintenanceSchedule: "Kiểm tra van ngắt an toàn và vệ sinh đầu đốt",
			},
			{
				name: "Bộ sơ cứu y tế sinh tồn Trekking",
				category: "An toàn & y tế",
				quantityTotal: 20,
				rentalPricePerDay: 25000,
				maintenanceSchedule: "Bổ sung gạc y tế và kiểm tra hạn thuốc sát khuẩn",
			},
		];

		for (const eq of equipmentData) {
			const existingEq: Array<{ id: string }> = await dataSource.query(
				'SELECT "id" FROM "equipment_catalog_items" WHERE "host_id" = $1 AND "name" = $2',
				[hostId, eq.name]
			);
			if (existingEq.length > 0) {
				await dataSource.query(
					`UPDATE "equipment_catalog_items" SET
						category = $2,
						quantity_total = $3,
						rental_price_per_day = $4,
						status = 'active',
						maintenance_schedule = $5,
						updated_at = NOW()
					WHERE id = $1`,
					[
						existingEq[0].id,
						eq.category,
						eq.quantityTotal,
						eq.rentalPricePerDay,
						eq.maintenanceSchedule,
					]
				);
			} else {
				await dataSource.query(
					`INSERT INTO "equipment_catalog_items" (
						host_id, name, category, quantity_total, rental_price_per_day, status, maintenance_schedule
					) VALUES ($1, $2, $3, $4, $5, 'active', $6)`,
					[
						hostId,
						eq.name,
						eq.category,
						eq.quantityTotal,
						eq.rentalPricePerDay,
						eq.maintenanceSchedule,
					]
				);
				console.log(`[seed:dev-trips] Created equipment item: ${eq.name}`);
			}
		}

		// 3. Ensure active Trekking Routes around Da Nang
		const routesData = [
			{
				name: "Bán Đảo Sơn Trà Discovery",
				legacyNames: ["Bán Đảo Sơn Trà Discovery"],
				description:
					"Cung đường ven biển và rừng nguyên sinh Sơn Trà, khám phá Đỉnh Bàn Cờ và Mũi Nghê, thích hợp cho người mới bắt đầu.",
				lengthMeters: 2900,
				difficulty: "easy",
				durationMinutes: 240,
				geom: "SRID=4326;LINESTRING(108.276055 16.098747, 108.276438 16.098329, 108.276918 16.098278, 108.277465 16.098592, 108.278035 16.098672, 108.27872 16.098634, 108.279226 16.098572, 108.279687 16.09844, 108.280141 16.098428, 108.280769 16.098872, 108.281112 16.099226, 108.281116 16.100163, 108.281013 16.100789, 108.280936 16.101249, 108.280879 16.101798, 108.281103 16.102325, 108.281736 16.103169, 108.282146 16.103425, 108.282718 16.103617, 108.283347 16.103838, 108.283799 16.103931, 108.284341 16.10383, 108.284821 16.103809, 108.285587 16.104101, 108.286467 16.104464, 108.286981 16.104666, 108.287614 16.104852, 108.288579 16.105093, 108.289238 16.105312, 108.28972 16.10552, 108.290198 16.105877, 108.290569 16.106123, 108.291124 16.106312, 108.291756 16.106467, 108.292334 16.10651, 108.29275 16.106357, 108.293255 16.10608, 108.293684 16.105957, 108.294082 16.106101, 108.294507 16.106369, 108.295025 16.106627, 108.295545 16.106504, 108.295916 16.106198, 108.29654 16.106069, 108.297137 16.106419, 108.297408 16.106588)",
			},
			{
				name: "Hải Vân Pass - Nam Hải Vân Trail",
				legacyNames: ["Đỉnh Núi Bidoup Trail", "Hải Vân Pass - Nam Hải Vân Trail"],
				description:
					"Tuyến trekking dọc sườn núi Hải Vân hùng vĩ, ngắm trọn vịnh Làng Vân hoang sơ và biển Đà Nẵng từ trên cao.",
				lengthMeters: 9500,
				difficulty: "moderate",
				durationMinutes: 360,
				geom: "SRID=4326;LINESTRING(108.130416 16.177447, 108.129875 16.178346, 108.130444 16.179404, 108.131082 16.180329, 108.130992 16.181178, 108.131252 16.182091, 108.131425 16.183078, 108.131462 16.184202, 108.131477 16.18528, 108.132122 16.186075, 108.133295 16.186468, 108.134185 16.186268, 108.135456 16.185394, 108.136429 16.184857, 108.135761 16.185431, 108.134597 16.186781, 108.133973 16.187385, 108.132742 16.187347, 108.131653 16.187331, 108.13078 16.187278, 108.131052 16.188294, 108.131331 16.189088, 108.131045 16.190109, 108.131074 16.191038, 108.131144 16.191906, 108.130876 16.19278, 108.131203 16.193577, 108.131827 16.194337, 108.132416 16.194953, 108.133427 16.194963, 108.134289 16.195357, 108.135026 16.195821, 108.13482 16.196662, 108.134452 16.197561, 108.134012 16.198492, 108.133292 16.199112, 108.13271 16.199317)",
			},
			{
				name: "Rừng Nguyên Sinh Bà Nà - Núi Chúa",
				legacyNames: ["Bạch Mộc Lương Tử Expedition", "Rừng Nguyên Sinh Bà Nà - Núi Chúa"],
				description:
					"Hành trình thám hiểm lõi rừng nguyên sinh Bà Nà - Núi Chúa, chinh phục các dốc đá và hệ sinh thái nhiệt đới đặc sắc.",
				lengthMeters: 16000,
				difficulty: "hard",
				durationMinutes: 720,
				geom: "SRID=4326;LINESTRING(108.030206 16.003473, 108.030529 16.001835, 108.028709 16.002104, 108.027467 16.001189, 108.025501 16.002078, 108.0235 16.003044, 108.022757 16.001626, 108.020507 16.00127, 108.018807 16.000801, 108.01722 16.000512, 108.015671 16.000889, 108.014044 16.000867, 108.013775 15.999371, 108.014503 15.997919, 108.01277 15.998313, 108.011259 15.99926, 108.009722 15.998775, 108.00851 15.997736, 108.00697 15.997011, 108.005323 15.996582, 108.003777 15.996725, 108.001713 15.996429, 107.99982 15.995909, 107.998492 15.996704, 107.996738 15.997371, 107.995413 15.998434, 107.993715 15.998271, 107.992768 15.997121, 107.99304 15.995529, 107.99424 15.995496)",
			},
			{
				name: "Khe Ram - Suối Mơ - Rừng Hòa Bắc",
				legacyNames: [
					"Tà Năng - Phan Dũng Cung Đường Huyền Thoại",
					"Khe Ram - Suối Mơ - Rừng Hòa Bắc",
				],
				description:
					"Cung đường trekking lội suối, vượt ghềnh đá Khe Ram, xuyên rừng đại ngàn thung lũng sông Cu Đê xã Hòa Bắc.",
				lengthMeters: 22000,
				difficulty: "expert",
				durationMinutes: 1080,
				geom: "SRID=4326;LINESTRING(108.075019 16.117996, 108.076638 16.119109, 108.079239 16.119226, 108.08097 16.119445, 108.082517 16.118368, 108.083272 16.116764, 108.084546 16.115656, 108.085575 16.114167, 108.086605 16.112706, 108.087831 16.110913, 108.087348 16.108553, 108.086529 16.106629, 108.084933 16.107294, 108.083048 16.107685, 108.080957 16.107274, 108.078947 16.107247, 108.076808 16.108192, 108.075171 16.108749, 108.072833 16.109523, 108.071132 16.109793, 108.069351 16.109921, 108.067469 16.110981, 108.06589 16.11168, 108.063999 16.112615, 108.062382 16.113759, 108.061253 16.115289, 108.060078 16.116809, 108.058772 16.118057, 108.05759 16.119268, 108.05754 16.120886, 108.05761 16.122741, 108.056716 16.124135, 108.055829 16.125684, 108.055057 16.12419)",
			},
		];

		const routeIds: Record<string, string> = {};

		for (const r of routesData) {
			const existing: Array<{ id: string }> = await dataSource.query(
				'SELECT "id" FROM "trekking_routes" WHERE "name" = ANY($1)',
				[r.legacyNames]
			);
			if (existing.length > 0) {
				const existingId = existing[0].id;
				await dataSource.query(
					`UPDATE "trekking_routes" SET
						name = $2,
						description = $3,
						route_geom = ST_GeogFromText($4),
						length_meters = $5,
						difficulty = $6,
						expected_duration_minutes = $7,
						status = 'active',
						updated_at = NOW()
					WHERE id = $1`,
					[
						existingId,
						r.name,
						r.description,
						r.geom,
						r.lengthMeters,
						r.difficulty,
						r.durationMinutes,
					]
				);
				routeIds[r.name] = existingId;
				console.log(`[seed:dev-trips] Updated route: ${r.name} (${existingId})`);
			} else {
				const inserted: Array<{ id: string }> = await dataSource.query(
					`INSERT INTO "trekking_routes" (host_id, name, description, route_geom, length_meters, difficulty, expected_duration_minutes, status)
					 VALUES ($1, $2, $3, ST_GeogFromText($4), $5, $6, $7, 'active')
					 RETURNING id`,
					[hostId, r.name, r.description, r.geom, r.lengthMeters, r.difficulty, r.durationMinutes]
				);
				routeIds[r.name] = inserted[0].id;
				console.log(`[seed:dev-trips] Created route: ${r.name} (${inserted[0].id})`);
			}
		}

		// 4. Ensure weather risk assessments for all Da Nang routes
		const existingRules: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "weather_risk_rules" ORDER BY "created_at" DESC LIMIT 1'
		);
		let ruleVersionId = "";
		if (existingRules.length > 0) {
			ruleVersionId = existingRules[0].id;
		} else {
			const insertedRule: Array<{ id: string }> = await dataSource.query(
				`INSERT INTO "weather_risk_rules" (
					"rainfall_yellow_threshold", "rainfall_red_threshold",
					"wind_yellow_threshold", "wind_red_threshold",
					"temp_low_yellow", "temp_low_red", "temp_high_yellow", "temp_high_red",
					"visibility_yellow_threshold", "visibility_red_threshold",
					"thunderstorm_yellow", "thunderstorm_red",
					"rainfall_weight", "wind_weight", "temperature_weight", "visibility_weight", "thunderstorm_weight",
					"green_max_score", "yellow_max_score",
					"is_active", "created_by"
				) VALUES (
					10.0, 50.0,
					40.0, 70.0,
					5.0, 0.0, 38.0, 42.0,
					5000.0, 1000.0,
					true, true,
					0.30, 0.25, 0.15, 0.15, 0.15,
					0.5, 1.2,
					true, $1
				) RETURNING id`,
				[hostId]
			);
			ruleVersionId = insertedRule[0].id;
		}

		const weatherRisks = [
			{
				routeName: "Bán Đảo Sơn Trà Discovery",
				riskLevel: "green",
				score: 0.15,
			},
			{
				routeName: "Hải Vân Pass - Nam Hải Vân Trail",
				riskLevel: "yellow",
				score: 0.45,
			},
			{
				routeName: "Rừng Nguyên Sinh Bà Nà - Núi Chúa",
				riskLevel: "green",
				score: 0.2,
			},
			{
				routeName: "Khe Ram - Suối Mơ - Rừng Hòa Bắc",
				riskLevel: "red",
				score: 0.78,
			},
		];

		for (const wr of weatherRisks) {
			const rId = routeIds[wr.routeName];
			if (!rId) continue;
			const existing = await dataSource.query(
				'SELECT "id" FROM "weather_risk_assessments" WHERE "route_id" = $1',
				[rId]
			);
			if (existing.length === 0) {
				const snapshotRes: Array<{ id: string }> = await dataSource.query(
					`INSERT INTO "weather_snapshots" (route_id, status, observed_at, rainfall_mm, wind_kph, temperature_c, visibility_m, thunderstorm)
					 VALUES ($1, 'success', NOW(), $2, $3, $4, $5, $6)
					 RETURNING id`,
					[
						rId,
						wr.riskLevel === "red" ? 150 : wr.riskLevel === "yellow" ? 30 : 0,
						wr.riskLevel === "red" ? 65 : wr.riskLevel === "yellow" ? 35 : 10,
						24,
						10000,
						wr.riskLevel === "red",
					]
				);
				const snapshotId = snapshotRes[0].id;
				await dataSource.query(
					`INSERT INTO "weather_risk_assessments" (route_id, snapshot_id, rule_version_id, risk_level, composite_score, criteria_scores, created_by)
					 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
					[
						rId,
						snapshotId,
						ruleVersionId,
						wr.riskLevel,
						wr.score,
						JSON.stringify({
							rainfall: {
								value: 0,
								level: wr.riskLevel,
								weight: 0.3,
								score: 0,
							},
							wind: { value: 10, level: wr.riskLevel, weight: 0.25, score: 0 },
							temperature: {
								value: 24,
								level: wr.riskLevel,
								weight: 0.15,
								score: 0,
							},
							visibility: {
								value: 10000,
								level: wr.riskLevel,
								weight: 0.15,
								score: 0,
							},
							thunderstorm: {
								value: wr.riskLevel === "red",
								level: wr.riskLevel,
								weight: 0.15,
								score: 0,
							},
						}),
						hostId,
					]
				);
				console.log(
					`[seed:dev-trips] Created weather risk assessment for ${wr.routeName}: ${wr.riskLevel}`
				);
			}
		}

		// Updating fixture geography must not cancel existing bookings or Trips.
		await refreshDaNangSeedData(dataSource);

		// 6. Seed published Trips with fresh dates calculated from NOW (Da Nang locations only)
		const now = new Date();
		const inDays = (d: number, hours = 7) => {
			const date = new Date(now.getTime() + d * 86400000);
			date.setHours(hours, 0, 0, 0);
			return date.toISOString();
		};
		const inHours = (h: number) => {
			const date = new Date(now.getTime() + h * 3600000);
			return date.toISOString();
		};

		const sampleTrips = [
			// Scenario 1: Normal capacity (12 seats remaining)
			{
				title: "Khám Phá Bán Đảo Sơn Trà",
				legacyTitles: [
					"[CTMS-024] Khám Phá Sơn Trà (Bình thường - Còn 12 chỗ)",
					"[CTMS-024] Khám Phá Bán Đảo Sơn Trà (Bình thường - Còn 12 chỗ)",
					"Khám Phá Bán Đảo Sơn Trà",
				],
				routeName: "Bán Đảo Sơn Trà Discovery",
				description:
					"Chuyến đi bộ dã ngoại trong ngày ngắm voọc chà vá chân nâu và Đỉnh Bàn Cờ tại bán đảo Sơn Trà, Đà Nẵng.",
				coverImageUrl: DA_NANG_PHOTOS.sonTra,
				tripType: "day_trip",
				durationNights: 0,
				startsAt: inDays(8, 7),
				endsAt: inDays(8, 16),
				meetingPointGeom: "SRID=4326;POINT(108.276055 16.098747)",
				meetingAt: inDays(8, 6),
				bookingDeadline: inDays(7, 18),
				capacityMin: 5,
				capacityMax: 20,
				seatsTaken: 8,
				pricePerPerson: "450000",
				itinerary: {
					summary:
						"06:30 tập trung Chùa Linh Ứng, 07:00 bắt đầu trekking, 11:30 picnic trưa Bãi Rạng, 16:00 kết thúc.",
				},
				includes: null,
				excludes: null,
				cancellationPolicy: DEFAULT_CANCELLATION_POLICY,
				waypoints: [
					{
						name: "Điểm tập kết Chùa Linh Ứng - Sơn Trà",
						type: "start",
						day: 1,
						seq: 1,
						duration: 30,
						geom: "SRID=4326;POINT(108.276055 16.098747)",
					},
					{
						name: "Trạm quan sát Đỉnh Bàn Cờ",
						type: "checkpoint",
						day: 1,
						seq: 2,
						duration: 60,
						geom: "SRID=4326;POINT(108.285033 16.10389)",
					},
					{
						name: "Bãi Rạng - Nghỉ chân & Ăn trưa",
						type: "meal",
						day: 1,
						seq: 3,
						duration: 90,
						geom: "SRID=4326;POINT(108.291255 16.106344)",
					},
					{
						name: "Về lại chân núi Sơn Trà",
						type: "finish",
						day: 1,
						seq: 4,
						duration: 30,
						geom: "SRID=4326;POINT(108.297408 16.106588)",
					},
				],
			},
			// Scenario 2: Low capacity urgency (<= 3 seats remaining -> exactly 2 remaining)
			{
				title: "Hải Vân Quan - Vịnh Làng Vân",
				legacyTitles: [
					"[CTMS-024] Đỉnh Núi Bidoup Trail (Khẩn cấp: Chỉ còn 2 chỗ)",
					"[CTMS-024] Hải Vân Quan - Vịnh Làng Vân (Khẩn cấp: Chỉ còn 2 chỗ)",
					"[CTMS-024] Hải Vân Pass - Nam Hải Vân Trail (Khẩn cấp: Chỉ còn 2 chỗ)",
					"Hải Vân Quan - Vịnh Làng Vân",
				],
				routeName: "Hải Vân Pass - Nam Hải Vân Trail",
				description:
					"Hành trình trekking 2N1Đ vượt sườn đèo Hải Vân và cắm trại vịnh biển Làng Vân hoang sơ dưới chân đèo.",
				coverImageUrl: DA_NANG_PHOTOS.haiVanSouth,
				tripType: "overnight",
				durationNights: 1,
				startsAt: inDays(6, 6),
				endsAt: inDays(7, 16),
				meetingPointGeom: "SRID=4326;POINT(108.130 16.185)",
				meetingAt: inDays(6, 5),
				bookingDeadline: inDays(4, 23),
				capacityMin: 5,
				capacityMax: 10,
				seatsTaken: 8,
				pricePerPerson: "1650000",
				itinerary: {
					summary:
						"Ngày 1: Chân đèo Hải Vân - Cửa Rừng Nam Hải Vân - Hạ trại Bãi Biển Làng Vân. Ngày 2: Đón bình minh biển - Lên đồn Nhất Hải Vân Quan - Kết thúc.",
				},
				includes: null,
				excludes: null,
				cancellationPolicy: DEFAULT_CANCELLATION_POLICY,
				waypoints: [
					{
						name: "Điểm tập kết Chân đèo Hải Vân - Hòa Hiệp Bắc",
						type: "start",
						day: 1,
						seq: 1,
						duration: 45,
						geom: "SRID=4326;POINT(108.130 16.185)",
					},
					{
						name: "Rừng dẻ Nam Hải Vân",
						type: "rest",
						day: 1,
						seq: 2,
						duration: 30,
						geom: "SRID=4326;POINT(108.138 16.195)",
					},
					{
						name: "Bãi biển Làng Vân - Cắm trại đêm",
						type: "overnight",
						day: 1,
						seq: 3,
						duration: 600,
						geom: "SRID=4326;POINT(108.145 16.205)",
					},
					{
						name: "Đỉnh Hải Vân Quan lịch sử",
						type: "activity",
						day: 2,
						seq: 4,
						duration: 90,
						geom: "SRID=4326;POINT(108.132 16.198)",
					},
					{
						name: "Xuống chân đèo - Kết thúc hành trình",
						type: "finish",
						day: 2,
						seq: 5,
						duration: 60,
						geom: "SRID=4326;POINT(108.130 16.185)",
					},
				],
			},
			// Scenario 3: Completely Sold Out (seatsTaken == capacityMax -> 0 seats)
			{
				title: "Thám Hiểm Rừng Bà Nà - Núi Chúa",
				legacyTitles: [
					"[CTMS-024] Bạch Mộc Lương Tử Expedition (Đã Hết Chỗ - 0 chỗ)",
					"[CTMS-024] Thám Hiểm Rừng Bà Nà - Núi Chúa (Đã Hết Chỗ - 0 chỗ)",
					"Thám Hiểm Rừng Bà Nà - Núi Chúa",
				],
				routeName: "Rừng Nguyên Sinh Bà Nà - Núi Chúa",
				description:
					"Cung trekking thám hiểm lõi rừng nguyên sinh Bà Nà - Núi Chúa tại huyện Hòa Vang, Đà Nẵng.",
				coverImageUrl: DA_NANG_PHOTOS.baNa,
				tripType: "overnight",
				durationNights: 1,
				startsAt: inDays(8, 6),
				endsAt: inDays(9, 17),
				meetingPointGeom: "SRID=4326;POINT(108.010 15.990)",
				meetingAt: inDays(8, 5),
				bookingDeadline: inDays(6, 18),
				capacityMin: 6,
				capacityMax: 10,
				seatsTaken: 10,
				pricePerPerson: "2200000",
				itinerary: {
					summary:
						"Ngày 1: Trạm Kiểm lâm Hòa Ninh - Lán Thác Tóc Tiên - Cắm trại đêm. Ngày 2: Chinh phục đỉnh Núi Chúa 1.487m - Xuống núi.",
				},
				includes: null,
				excludes: null,
				cancellationPolicy: DEFAULT_CANCELLATION_POLICY,
				waypoints: [
					{
						name: "Trạm Kiểm lâm Hòa Ninh - Hòa Vang",
						type: "start",
						day: 1,
						seq: 1,
						duration: 30,
						geom: "SRID=4326;POINT(108.010 15.990)",
					},
					{
						name: "Thung lũng Rừng Mơ",
						type: "checkpoint",
						day: 1,
						seq: 2,
						duration: 45,
						geom: "SRID=4326;POINT(108.018 16.002)",
					},
					{
						name: "Lán cắm trại Thác Tóc Tiên",
						type: "overnight",
						day: 1,
						seq: 3,
						duration: 600,
						geom: "SRID=4326;POINT(108.025 16.015)",
					},
					{
						name: "Đỉnh Núi Chúa 1.487m",
						type: "activity",
						day: 2,
						seq: 4,
						duration: 120,
						geom: "SRID=4326;POINT(108.030 16.025)",
					},
					{
						name: "Về lại Trạm Kiểm lâm",
						type: "finish",
						day: 2,
						seq: 5,
						duration: 60,
						geom: "SRID=4326;POINT(108.010 15.990)",
					},
				],
			},
			// Scenario 4: Deadline approaching soon (< 24 hours -> 8 hours left)
			{
				title: "Trekking Khe Ram - Rừng Hòa Bắc",
				legacyTitles: [
					"[CTMS-024] Tà Năng - Phan Dũng (Sắp hết hạn đặt chỗ - Còn 8h)",
					"[CTMS-024] Trekking Khe Ram - Rừng Hòa Bắc (Sắp hết hạn - Còn 8h)",
					"Trekking Khe Ram - Rừng Hòa Bắc",
				],
				routeName: "Khe Ram - Suối Mơ - Rừng Hòa Bắc",
				description:
					"Cung trekking băng rừng thung lũng sông Cu Đê, vượt suối ghềnh đá Khe Ram tại Hòa Bắc, Đà Nẵng.",
				coverImageUrl: DA_NANG_PHOTOS.cuDe,
				tripType: "overnight",
				durationNights: 1,
				startsAt: inDays(2, 6),
				endsAt: inDays(3, 17),
				meetingPointGeom: "SRID=4326;POINT(108.020 16.090)",
				meetingAt: inDays(2, 5),
				bookingDeadline: inHours(8),
				capacityMin: 6,
				capacityMax: 15,
				seatsTaken: 5,
				pricePerPerson: "1850000",
				itinerary: {
					summary:
						"Ngày 1: Thôn Tà Lang - Lội suối Khe Ram - Cắm trại bãi cỏ Thác Mơ. Ngày 2: Khám phá Vách Đá Trắng - Trở về trạm sinh thái Hòa Bắc.",
				},
				includes: null,
				excludes: null,
				cancellationPolicy: DEFAULT_CANCELLATION_POLICY,
				waypoints: [
					{
						name: "Nhà Gươl Thôn Tà Lang - Hòa Bắc",
						type: "start",
						day: 1,
						seq: 1,
						duration: 40,
						geom: "SRID=4326;POINT(108.020 16.090)",
					},
					{
						name: "Ghềnh đá Khe Ram",
						type: "checkpoint",
						day: 1,
						seq: 2,
						duration: 60,
						geom: "SRID=4326;POINT(108.035 16.105)",
					},
					{
						name: "Bãi cỏ Thác Mơ - Cắm trại đêm",
						type: "overnight",
						day: 1,
						seq: 3,
						duration: 600,
						geom: "SRID=4326;POINT(108.050 16.120)",
					},
					{
						name: "Vách Đá Trắng Hoang Sơ",
						type: "activity",
						day: 2,
						seq: 4,
						duration: 90,
						geom: "SRID=4326;POINT(108.065 16.135)",
					},
					{
						name: "Trạm Sinh Thái Hòa Bắc - Kết thúc",
						type: "finish",
						day: 2,
						seq: 5,
						duration: 45,
						geom: "SRID=4326;POINT(108.020 16.090)",
					},
				],
			},
			// Scenario 5: Past booking deadline (Deadline was 2 hours ago -> booking closed)
			{
				title: "Sơn Trà – Hoàng hôn Mũi Nghê",
				legacyTitles: [
					"[CTMS-024] Sơn Trà Sunset Trek (Đã Hết Hạn Đặt Vé)",
					"[CTMS-024] Sơn Trà Sunset Trekking Mũi Nghê (Đã Hết Hạn Đặt Vé)",
					"Sơn Trà – Hoàng hôn Mũi Nghê",
				],
				routeName: "Bán Đảo Sơn Trà Discovery",
				description:
					"Đi bộ men theo sườn núi Sơn Trà ra Mũi Nghê, dừng ngắm biển và hoàng hôn cuối ngày.",
				coverImageUrl: DA_NANG_PHOTOS.sonTraCoast,
				tripType: "day_trip",
				durationNights: 0,
				startsAt: inDays(2, 14),
				endsAt: inDays(2, 18),
				meetingPointGeom: "SRID=4326;POINT(108.276055 16.098747)",
				meetingAt: inDays(2, 13),
				bookingDeadline: inHours(-2),
				capacityMin: 4,
				capacityMax: 12,
				seatsTaken: 4,
				pricePerPerson: "350000",
				itinerary: {
					summary:
						"14:00 tập kết Bãi Trẹm, 15:00 trekking ngắm hoàng hôn Mũi Nghê, 18:00 kết thúc.",
				},
				includes: null,
				excludes: null,
				cancellationPolicy: DEFAULT_CANCELLATION_POLICY,
				waypoints: [
					{
						name: "Điểm tập kết Bãi Trẹm - Sơn Trà",
						type: "start",
						day: 1,
						seq: 1,
						duration: 30,
						geom: "SRID=4326;POINT(108.276055 16.098747)",
					},
					{
						name: "Mũi Nghê ngắm hoàng hôn vịnh biển",
						type: "activity",
						day: 1,
						seq: 2,
						duration: 90,
						geom: "SRID=4326;POINT(108.285033 16.10389)",
					},
					{
						name: "Kết thúc hành trình tại Bãi Trẹm",
						type: "finish",
						day: 1,
						seq: 3,
						duration: 30,
						geom: "SRID=4326;POINT(108.297408 16.106588)",
					},
				],
			},
			// Scenario 6: December 2026 Trekking & Equipment Rental Test (Overnight 2D1N)
			{
				title: "Cắm Trại Đêm Vịnh Làng Vân & Trekking Đèo Hải Vân",
				legacyTitles: [
					"[Tháng 12] Cắm Trại Đêm Vịnh Làng Vân & Trekking Đèo Hải Vân",
					"Cắm Trại Đêm Vịnh Làng Vân & Trekking Đèo Hải Vân",
				],
				routeName: "Hải Vân Pass - Nam Hải Vân Trail",
				description:
					"Chuyến đi trekking khám phá đèo Hải Vân và cắm trại đêm tại bãi biển hoang sơ Vịnh Làng Vân vào tháng 12/2026. Lịch trình có cắm trại bãi biển, sử dụng lều, túi ngủ và đèn pin dã ngoại.",
				coverImageUrl: DA_NANG_PHOTOS.haiVanSouth,
				tripType: "overnight",
				durationNights: 1,
				startsAt: "2026-12-19T06:00:00.000Z",
				endsAt: "2026-12-20T17:00:00.000Z",
				meetingPointGeom: "SRID=4326;POINT(108.130 16.185)",
				meetingAt: "2026-12-19T05:30:00.000Z",
				bookingDeadline: "2026-12-18T18:00:00.000Z",
				capacityMin: 4,
				capacityMax: 20,
				seatsTaken: 2,
				pricePerPerson: "1200000",
				itinerary: {
					summary:
						"Ngày 1: Tập kết chân đèo Hải Vân, trekking xuyên rừng dẻ xuống Vịnh Làng Vân, dựng trại và tiệc BBQ bãi biển. Ngày 2: Đón bình minh, khám phá Hải Vân Quan, kết thúc hành trình.",
					images: [DA_NANG_PHOTOS.haiVanSouth, DA_NANG_PHOTOS.haiVanSea],
				},
				includes: null,
				excludes: null,
				cancellationPolicy: DEFAULT_CANCELLATION_POLICY,
				waypoints: [
					{
						name: "Điểm tập kết Chân đèo Hải Vân",
						type: "start",
						day: 1,
						seq: 1,
						duration: 30,
						geom: "SRID=4326;POINT(108.130 16.185)",
					},
					{
						name: "Bãi biển Làng Vân - Hạ trại & BBQ",
						type: "overnight",
						day: 1,
						seq: 2,
						duration: 600,
						geom: "SRID=4326;POINT(108.145 16.205)",
					},
					{
						name: "Di tích Hải Vân Quan",
						type: "activity",
						day: 2,
						seq: 3,
						duration: 90,
						geom: "SRID=4326;POINT(108.132 16.198)",
					},
					{
						name: "Về lại chân đèo Hải Vân",
						type: "finish",
						day: 2,
						seq: 4,
						duration: 45,
						geom: "SRID=4326;POINT(108.130 16.185)",
					},
				],
			},
			// Scenario 7: December 2026 Day Trip Test
			{
				title: "Khám Phá Rừng Nguyên Sinh Sơn Trà - Đỉnh Bàn Cờ",
				legacyTitles: [
					"[Tháng 12] Khám Phá Rừng Nguyên Sinh Sơn Trà - Đỉnh Bàn Cờ",
					"Khám Phá Rừng Nguyên Sinh Sơn Trà - Đỉnh Bàn Cờ",
				],
				routeName: "Bán Đảo Sơn Trà Discovery",
				description:
					"Trekking khám phá thảm thực vật bán đảo Sơn Trà trong tiết trời dịu mát của tháng 12/2026. Lộ trình nhẹ nhàng, dễ đi, có sẵn nhiều thiết bị hỗ trợ trợ lực gậy trekking, balo cho thuê.",
				coverImageUrl: DA_NANG_PHOTOS.sonTraLookout,
				tripType: "day_trip",
				durationNights: 0,
				startsAt: "2026-12-12T07:00:00.000Z",
				endsAt: "2026-12-12T16:00:00.000Z",
				meetingPointGeom: "SRID=4326;POINT(108.276055 16.098747)",
				meetingAt: "2026-12-12T06:30:00.000Z",
				bookingDeadline: "2026-12-11T18:00:00.000Z",
				capacityMin: 2,
				capacityMax: 25,
				seatsTaken: 5,
				pricePerPerson: "450000",
				itinerary: {
					summary:
						"06:30 tập trung Chùa Linh Ứng, 07:00 trekking đường mòn râm mát, 11:30 ngắm vịnh Đà Nẵng tại Đỉnh Bàn Cờ và ăn trưa picnic, 16:00 kết thúc.",
					images: [DA_NANG_PHOTOS.sonTraLookout, DA_NANG_PHOTOS.sonTra],
				},
				includes: null,
				excludes: null,
				cancellationPolicy: DEFAULT_CANCELLATION_POLICY,
				waypoints: [
					{
						name: "Điểm tập kết Chùa Linh Ứng",
						type: "start",
						day: 1,
						seq: 1,
						duration: 30,
						geom: "SRID=4326;POINT(108.276055 16.098747)",
					},
					{
						name: "Đỉnh Bàn Cờ - Ngắm toàn cảnh",
						type: "checkpoint",
						day: 1,
						seq: 2,
						duration: 60,
						geom: "SRID=4326;POINT(108.285033 16.10389)",
					},
					{
						name: "Khu vực Bãi Rạng - Nghỉ trưa",
						type: "meal",
						day: 1,
						seq: 3,
						duration: 90,
						geom: "SRID=4326;POINT(108.291255 16.106344)",
					},
					{
						name: "Về lại điểm xuất phát",
						type: "finish",
						day: 1,
						seq: 4,
						duration: 30,
						geom: "SRID=4326;POINT(108.297408 16.106588)",
					},
				],
			},
		];

		for (const st of sampleTrips) {
			const routeId = routeIds[st.routeName];
			if (!routeId) {
				console.warn(`[seed:dev-trips] Route not found for ${st.routeName}`);
				continue;
			}

			const existingTrip: Array<{ id: string }> = await dataSource.query(
				'SELECT "id" FROM "trips" WHERE "title" = ANY($1)',
				[st.legacyTitles]
			);

			let tripId = "";
			if (existingTrip.length > 0) {
				tripId = existingTrip[0].id;
				await dataSource.query(
					`UPDATE "trips" SET
						route_id = $2,
						title = $3,
						description = $4,
						cover_image_url = COALESCE(cover_image_url, $5),
						trip_type = $6,
						duration_nights = $7,
						starts_at = $8,
						ends_at = $9,
						meeting_point = ST_GeogFromText($10),
						meeting_at = $11,
						booking_deadline = $12,
						capacity_min = $13,
						capacity_max = $14,
						seats_taken = GREATEST($15, (
							SELECT COALESCE(SUM(b.num_people), 0)
							FROM bookings b
							WHERE b.trip_id = $1 AND b.status IN ('confirmed', 'pending_payment')
						)),
						price_per_person = $16,
						itinerary = CASE WHEN itinerary ? 'images'
							THEN jsonb_set($17::jsonb, '{images}', itinerary->'images')
							ELSE $17::jsonb END,
						includes = $18::jsonb,
						excludes = $19::jsonb,
						cancellation_policy = $20::jsonb,
						status = 'published',
						updated_at = NOW()
					WHERE id = $1`,
					[
						tripId,
						routeId,
						st.title,
						st.description,
						st.coverImageUrl,
						st.tripType,
						st.durationNights,
						st.startsAt,
						st.endsAt,
						st.meetingPointGeom,
						st.meetingAt,
						st.bookingDeadline,
						st.capacityMin,
						st.capacityMax,
						st.seatsTaken,
						st.pricePerPerson,
						JSON.stringify(st.itinerary),
						st.includes ? JSON.stringify(st.includes) : null,
						st.excludes ? JSON.stringify(st.excludes) : null,
						JSON.stringify(st.cancellationPolicy),
					]
				);
				console.log(`[seed:dev-trips] Updated trip for scenario: ${st.title} (${tripId})`);
			} else {
				const insertedTrip: Array<{ id: string }> = await dataSource.query(
					`INSERT INTO "trips" (
						host_id, route_id, title, description, cover_image_url,
						trip_type, duration_nights, starts_at, ends_at,
						meeting_point, meeting_at, booking_deadline,
						capacity_min, capacity_max, seats_taken, price_per_person,
						itinerary, includes, excludes, cancellation_policy, status
					) VALUES (
						$1, $2, $3, $4, $5,
						$6, $7, $8, $9,
						ST_GeogFromText($10), $11, $12,
						$13, $14, $15, $16,
						$17, $18, $19, $20, 'published'
					) RETURNING id`,
					[
						hostId,
						routeId,
						st.title,
						st.description,
						st.coverImageUrl,
						st.tripType,
						st.durationNights,
						st.startsAt,
						st.endsAt,
						st.meetingPointGeom,
						st.meetingAt,
						st.bookingDeadline,
						st.capacityMin,
						st.capacityMax,
						st.seatsTaken,
						st.pricePerPerson,
						JSON.stringify(st.itinerary),
						st.includes ? JSON.stringify(st.includes) : null,
						st.excludes ? JSON.stringify(st.excludes) : null,
						JSON.stringify(st.cancellationPolicy),
					]
				);
				tripId = insertedTrip[0].id;
				console.log(`[seed:dev-trips] Created published trip: ${st.title} (${tripId})`);
			}

			// Refresh waypoints for the trip
			await dataSource.query('DELETE FROM "trip_waypoints" WHERE "trip_id" = $1', [tripId]);
			for (const wp of st.waypoints) {
				await dataSource.query(
					`INSERT INTO "trip_waypoints" (
						trip_id, type, name, location, day_number, sequence_order, duration_minutes
					) VALUES (
						$1, $2, $3, ST_GeogFromText($4), $5, $6, $7
					)`,
					[tripId, wp.type, wp.name, wp.geom, wp.day, wp.seq, wp.duration]
				);
			}
		}

		// Seed Route Checkpoints & Danger Zones
		await seedRouteCheckpointsAndDangerZones(routeIds);

		// Seed Diverse Trip & Route Statuses (Pending Approval, Draft, Cancelled, Closed)
		await seedDiverseTripAndRouteStatuses(hostId, routeIds);

		// Seed Porter Profiles, Qualifications & Assignments
		await seedPorterProfileAndAssignments(routeIds);

		// Seed Camper Health Profiles & Emergency Contacts
		await seedCamperHealthAndContacts();

		// Seed extra members for check-in testing (present/absent)
		await seedDemoBookingMembers();

		// Seed multi-person bookings with equipment rentals for host@ctms.local
		await seedHostGroupBookingsWithEquipment();

		console.log("[seed:dev-trips] Seeding completed successfully!");
	} catch (error) {
		console.error("[seed:dev-trips] Error seeding trips:", error);
	}
}

async function seedDemoBookingMembers(): Promise<void> {
	const demoCampers = [
		{
			email: "camper.lan@ctms.local",
			phone: "0900000011",
			name: "Trần Thị Lan",
		},
		{
			email: "camper.nam@ctms.local",
			phone: "0900000012",
			name: "Lê Hoàng Nam",
		},
		{
			email: "camper.tuan@ctms.local",
			phone: "0900000013",
			name: "Phạm Minh Tuấn",
		},
		{
			email: "camper.nhu@ctms.local",
			phone: "0900000014",
			name: "Võ Quỳnh Như",
		},
	];

	const passwordHash = await hash("Camper@123", BCRYPT_COST_FACTOR);
	const userMap = new Map<string, string>();

	for (const c of demoCampers) {
		const existing: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "users" WHERE "email" = $1 OR "phone" = $2',
			[c.email, c.phone]
		);
		let userId = "";
		if (existing.length > 0) {
			userId = existing[0].id;
			await dataSource.query(
				'UPDATE "users" SET "full_name" = $2, "role" = \'camper\', "status" = \'active\' WHERE "id" = $1',
				[userId, c.name]
			);
		} else {
			const inserted: Array<{ id: string }> = await dataSource.query(
				`INSERT INTO "users" (email, phone, password_hash, role, status, full_name)
				 VALUES ($1, $2, $3, 'camper', 'active', $4) RETURNING id`,
				[c.email, c.phone, passwordHash, c.name]
			);
			userId = inserted[0].id;
		}
		await dataSource.query(
			`INSERT INTO "user_roles" (user_id, role) VALUES ($1, 'camper') ON CONFLICT DO NOTHING`,
			[userId]
		);
		userMap.set(c.email, userId);
	}

	// Target trip: Hải Vân Quan - Vịnh Làng Vân
	const tripRows: Array<{
		id: string;
		starts_at: Date;
		ends_at: Date;
		price_per_person: string | number;
	}> = await dataSource.query(
		'SELECT "id", "starts_at", "ends_at", "price_per_person" FROM "trips" WHERE "id" = $1 OR "title" ILIKE \'%Chỉ còn 2 chỗ%\' LIMIT 1',
		["467797d6-3ae5-43aa-9849-c65701680b32"]
	);
	if (tripRows.length === 0) return;
	const trip = tripRows[0];
	const tripId = trip.id;

	// Primary Demo Camper: camper@ctms.local (Nguyễn Văn An)
	const mainCamperRows: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "users" WHERE "email" = $1',
		["camper@ctms.local"]
	);
	const mainCamperId = mainCamperRows.length > 0 ? mainCamperRows[0].id : null;

	if (mainCamperId) {
		await ensureBookingWithMembers(tripId, mainCamperId, trip, [
			{ userId: mainCamperId, isPrimary: true },
		]);
	}

	// Booking 1: Lan (Single member)
	const lanId = userMap.get("camper.lan@ctms.local");
	if (lanId) {
		await ensureBookingWithMembers(tripId, lanId, trip, [{ userId: lanId, isPrimary: true }]);
	}

	// Booking 2: Nam (Single member)
	const namId = userMap.get("camper.nam@ctms.local");
	if (namId) {
		await ensureBookingWithMembers(tripId, namId, trip, [{ userId: namId, isPrimary: true }]);
	}

	// Booking 3: Tuấn + Như (Group 2 members)
	const tuanId = userMap.get("camper.tuan@ctms.local");
	const nhuId = userMap.get("camper.nhu@ctms.local");
	if (tuanId && nhuId) {
		await ensureBookingWithMembers(tripId, tuanId, trip, [
			{ userId: tuanId, isPrimary: true },
			{ userId: nhuId, isPrimary: false },
		]);
	}

	// Reset all members of this trip back to 'registered' so test is fresh
	await dataSource.query(
		`UPDATE "booking_members"
		 SET "member_status" = 'registered', "checked_in_at" = NULL, "no_show_at" = NULL, "left_at" = NULL
		 WHERE "booking_id" IN (SELECT "id" FROM "bookings" WHERE "trip_id" = $1)`,
		[tripId]
	);

	await dataSource.query(
		`UPDATE "bookings"
		 SET "status" = 'confirmed'
		 WHERE "trip_id" = $1 AND "status" != 'cancelled'`,
		[tripId]
	);

	console.log(`[seed:dev-trips] Seeded demo check-in roster members for trip: ${tripId}`);

	// Also seed for ongoing trip (Sơn Trà Sunset)
	// Sets starts_at = NOW() - interval '2 hours' so [Không tham gia] (no_show) can be tested directly
	await dataSource.query(`
		UPDATE "trips"
		SET "status" = 'ongoing',
		    "booking_deadline" = NOW() - interval '1 day',
		    "meeting_at" = NOW() - interval '3 hours',
		    "starts_at" = NOW() - interval '2 hours',
		    "ends_at" = NOW() + interval '4 hours'
		WHERE "title" ILIKE '%Sơn Trà Sunset%' OR "title" ILIKE '%Hết Hạn Đặt Vé%'
	`);

	const ongoingTripRows: Array<{
		id: string;
		starts_at: Date;
		ends_at: Date;
		price_per_person: string | number;
	}> = await dataSource.query(`
		SELECT "id", "starts_at", "ends_at", "price_per_person"
		FROM "trips"
		WHERE "title" ILIKE '%Sơn Trà Sunset%' OR "title" ILIKE '%Hết Hạn Đặt Vé%'
		LIMIT 1
	`);

	if (ongoingTripRows.length > 0) {
		const ongoingTrip = ongoingTripRows[0];
		if (mainCamperId) {
			await ensureBookingWithMembers(ongoingTrip.id, mainCamperId, ongoingTrip, [
				{ userId: mainCamperId, isPrimary: true },
			]);
		}
		if (lanId) {
			await ensureBookingWithMembers(ongoingTrip.id, lanId, ongoingTrip, [
				{ userId: lanId, isPrimary: true },
			]);
		}
		if (namId) {
			await ensureBookingWithMembers(ongoingTrip.id, namId, ongoingTrip, [
				{ userId: namId, isPrimary: true },
			]);
		}
		if (tuanId && nhuId) {
			await ensureBookingWithMembers(ongoingTrip.id, tuanId, ongoingTrip, [
				{ userId: tuanId, isPrimary: true },
				{ userId: nhuId, isPrimary: false },
			]);
		}
		await dataSource.query(
			`UPDATE "booking_members"
			 SET "member_status" = 'registered', "checked_in_at" = NULL, "no_show_at" = NULL, "left_at" = NULL
			 WHERE "booking_id" IN (SELECT "id" FROM "bookings" WHERE "trip_id" = $1)`,
			[ongoingTrip.id]
		);
		await dataSource.query(
			`UPDATE "bookings"
			 SET "status" = 'confirmed'
			 WHERE "trip_id" = $1 AND "status" != 'cancelled'`,
			[ongoingTrip.id]
		);
		console.log(`[seed:dev-trips] Seeded ongoing demo trip for no-show testing: ${ongoingTrip.id}`);
	}
}

async function ensureBookingWithMembers(
	tripId: string,
	ownerId: string,
	trip: { starts_at: Date; ends_at: Date; price_per_person: string | number },
	members: Array<{ userId: string; isPrimary: boolean }>
): Promise<void> {
	const existingBooking: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "bookings" WHERE "trip_id" = $1 AND "user_id" = $2',
		[tripId, ownerId]
	);

	let bookingId = "";
	if (existingBooking.length > 0) {
		bookingId = existingBooking[0].id;
		await dataSource.query(
			`UPDATE "bookings"
			 SET "status" = 'confirmed', "payment_status" = 'paid', "num_people" = $2
			 WHERE "id" = $1`,
			[bookingId, members.length]
		);
	} else {
		const price = Number(trip.price_per_person) || 1650000;
		const total = price * members.length;
		const inserted: Array<{ id: string }> = await dataSource.query(
			`INSERT INTO "bookings" (
				trip_id, user_id, num_people, status, payment_status,
				trip_starts_at_snapshot, trip_ends_at_snapshot, base_price, total_amount
			) VALUES (
				$1, $2, $3, 'confirmed', 'paid',
				$4, $5, $6, $7
			) RETURNING id`,
			[tripId, ownerId, members.length, trip.starts_at, trip.ends_at, price, total]
		);
		bookingId = inserted[0].id;
	}

	await repairDemoBookingCancellation(dataSource, bookingId);

	for (const m of members) {
		const existingMember: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "booking_members" WHERE "booking_id" = $1 AND "user_id" = $2',
			[bookingId, m.userId]
		);
		if (existingMember.length > 0) {
			await dataSource.query(
				`UPDATE "booking_members"
				 SET "member_status" = 'registered', "is_primary" = $2, "checked_in_at" = NULL, "no_show_at" = NULL, "left_at" = NULL
				 WHERE "id" = $1`,
				[existingMember[0].id, m.isPrimary]
			);
		} else {
			await dataSource.query(
				`INSERT INTO "booking_members" (
					booking_id, user_id, is_primary, member_status
				) VALUES ($1, $2, $3, 'registered')`,
				[bookingId, m.userId, m.isPrimary]
			);
		}
	}
}

// --------------------------------------------------------------------------
// Helper: Seed Multi-person Bookings with Equipment Rentals for host@ctms.local
// --------------------------------------------------------------------------
export async function seedHostGroupBookingsWithEquipment(): Promise<void> {
	if (!dataSource.isInitialized) {
		await dataSource.initialize();
	}
	console.log(
		"[seed:group-bookings] Seeding multi-person bookings with equipment rentals for host@ctms.local..."
	);

	const hostRows: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "users" WHERE "email" = $1',
		["host@ctms.local"]
	);
	if (hostRows.length === 0) {
		console.warn("[seed:group-bookings] Host host@ctms.local not found, skipping.");
		return;
	}
	const hostId = hostRows[0].id;

	// 1. Ensure all demo campers exist with full profiles
	const demoCampers: Array<{
		email: string;
		phone: string;
		name: string;
		dateOfBirth: string;
		gender: "male" | "female" | "other";
		address: string;
	}> = [
		{
			email: "camper.lan@ctms.local",
			phone: "0900000011",
			name: "Trần Thị Lan",
			dateOfBirth: "1999-05-15",
			gender: "female",
			address: "Số 45 Lê Duẩn, Quận Hải Châu, TP. Đà Nẵng",
		},
		{
			email: "camper.nam@ctms.local",
			phone: "0900000012",
			name: "Lê Hoàng Nam",
			dateOfBirth: "1997-08-22",
			gender: "male",
			address: "Số 88 Hùng Vương, Quận Thanh Khê, TP. Đà Nẵng",
		},
		{
			email: "camper.tuan@ctms.local",
			phone: "0900000013",
			name: "Phạm Minh Tuấn",
			dateOfBirth: "1995-12-03",
			gender: "male",
			address: "Số 12 Quang Trung, Quận Hải Châu, TP. Đà Nẵng",
		},
		{
			email: "camper.nhu@ctms.local",
			phone: "0900000014",
			name: "Võ Quỳnh Như",
			dateOfBirth: "2000-03-18",
			gender: "female",
			address: "Số 32 Nguyễn Văn Linh, Quận Hải Châu, TP. Đà Nẵng",
		},
		{
			email: "camper.long@ctms.local",
			phone: "0900000021",
			name: "Đỗ Hoàng Long",
			dateOfBirth: "1996-07-09",
			gender: "male",
			address: "Số 56 Bạch Đằng, Quận Hải Châu, TP. Đà Nẵng",
		},
		{
			email: "camper.maianh@ctms.local",
			phone: "0900000022",
			name: "Ngô Mai Anh",
			dateOfBirth: "1998-11-25",
			gender: "female",
			address: "Số 102 Trần Phú, Quận Hải Châu, TP. Đà Nẵng",
		},
		{
			email: "camper.bao@ctms.local",
			phone: "0900000023",
			name: "Trịnh Quốc Bảo",
			dateOfBirth: "1994-01-30",
			gender: "male",
			address: "Số 77 Điện Biên Phủ, Quận Thanh Khê, TP. Đà Nẵng",
		},
		{
			email: "camper.thao@ctms.local",
			phone: "0900000024",
			name: "Đinh Thu Thảo",
			dateOfBirth: "2001-09-14",
			gender: "female",
			address: "Số 204 Nguyễn Tri Phương, Quận Hải Châu, TP. Đà Nẵng",
		},
		{
			email: "camper.linh@ctms.local",
			phone: "0900000025",
			name: "Bùi Phương Linh",
			dateOfBirth: "1997-04-12",
			gender: "female",
			address: "Số 33 Phan Châu Trinh, Quận Hải Châu, TP. Đà Nẵng",
		},
		{
			email: "camper.dung@ctms.local",
			phone: "0900000026",
			name: "Lý Thế Dũng",
			dateOfBirth: "1995-10-05",
			gender: "male",
			address: "Số 91 Hoàng Diệu, Quận Hải Châu, TP. Đà Nẵng",
		},
		{
			email: "camper.kien@ctms.local",
			phone: "0900000027",
			name: "Trần Hữu Kiên",
			dateOfBirth: "1993-06-19",
			gender: "male",
			address: "Số 15 Võ Văn Kiệt, Quận Sơn Trà, TP. Đà Nẵng",
		},
		{
			email: "camper.yen@ctms.local",
			phone: "0900000028",
			name: "Nguyễn Hoàng Yến",
			dateOfBirth: "1999-02-28",
			gender: "female",
			address: "Số 48 Ngô Quyền, Quận Sơn Trà, TP. Đà Nẵng",
		},
		{
			email: "camper.huy@ctms.local",
			phone: "0900000029",
			name: "Vũ Đức Huy",
			dateOfBirth: "1996-12-11",
			gender: "male",
			address: "Số 64 Tôn Đức Thắng, Quận Liên Chiểu, TP. Đà Nẵng",
		},
	];

	const defaultPasswordHash = await hash("Camper@123", BCRYPT_COST_FACTOR);
	const userMap = new Map<string, string>();

	// Add main camper
	const mainCamperRows: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "users" WHERE "email" = $1',
		["camper@ctms.local"]
	);
	if (mainCamperRows.length > 0) {
		userMap.set("camper@ctms.local", mainCamperRows[0].id);
	}

	for (const c of demoCampers) {
		const existing: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "users" WHERE "email" = $1 OR "phone" = $2',
			[c.email, c.phone]
		);
		let userId = "";
		if (existing.length > 0) {
			userId = existing[0].id;
			await dataSource.query(
				`UPDATE "users" 
				 SET "full_name" = $2, "role" = 'camper', "status" = 'active',
				     "date_of_birth" = $3, "address" = $4, "gender" = $5
				 WHERE "id" = $1`,
				[userId, c.name, c.dateOfBirth, c.address, c.gender]
			);
		} else {
			const inserted: Array<{ id: string }> = await dataSource.query(
				`INSERT INTO "users" (email, phone, password_hash, role, status, full_name, date_of_birth, address, gender)
				 VALUES ($1, $2, $3, 'camper', 'active', $4, $5, $6, $7) RETURNING id`,
				[c.email, c.phone, defaultPasswordHash, c.name, c.dateOfBirth, c.address, c.gender]
			);
			userId = inserted[0].id;
		}
		await dataSource.query(
			`INSERT INTO "user_roles" (user_id, role) VALUES ($1, 'camper') ON CONFLICT DO NOTHING`,
			[userId]
		);
		userMap.set(c.email, userId);
	}

	// 2. Specifications for group bookings (1 booker + 2-3 companions, 2-3 equipment items)
	interface GroupBookingSpec {
		tripTitlePattern: string;
		bookerEmail: string;
		companionEmails: string[];
		equipment: Array<{ name: string; quantity: number }>;
	}

	const bookingSpecs: GroupBookingSpec[] = [
		// 1. Chuyến Sơn Trà: Đỗ Hoàng Long đặt cho mình + Mai Anh + Quốc Bảo (Tổng 3 người, thuê 3 món)
		{
			tripTitlePattern: "%Khám Phá Bán Đảo Sơn Trà (Bình thường%",
			bookerEmail: "camper.long@ctms.local",
			companionEmails: ["camper.maianh@ctms.local", "camper.bao@ctms.local"],
			equipment: [
				{ name: "Balo trekking trợ lực 50L Deuter", quantity: 2 },
				{ name: "Gậy leo núi Carbon siêu nhẹ (Cặp)", quantity: 2 },
				{ name: "Đèn pin đội đầu chống nước IPX8 Black Diamond", quantity: 3 },
			],
		},
		// 2. Chuyến Sơn Trà: Nguyễn Văn An đặt cho mình + Lan + Nam + Thu Thảo (Tổng 4 người, thuê 3 món)
		{
			tripTitlePattern: "%Khám Phá Bán Đảo Sơn Trà (Bình thường%",
			bookerEmail: "camper@ctms.local",
			companionEmails: ["camper.lan@ctms.local", "camper.nam@ctms.local", "camper.thao@ctms.local"],
			equipment: [
				{ name: "Lều cắm trại 4 người Coleman cao cấp", quantity: 1 },
				{ name: "Đệm hơi cách nhiệt dã ngoại xếp gọn", quantity: 4 },
				{ name: "Bộ sơ cứu y tế sinh tồn Trekking", quantity: 1 },
			],
		},
		// 3. Chuyến Làng Vân Tháng 12: Phạm Minh Tuấn đặt cho mình + Quỳnh Như + Đức Huy (Tổng 3 người, thuê 3 món)
		{
			tripTitlePattern: "%Cắm Trại Đêm Vịnh Làng Vân & Trekking Đèo Hải Vân%",
			bookerEmail: "camper.tuan@ctms.local",
			companionEmails: ["camper.nhu@ctms.local", "camper.huy@ctms.local"],
			equipment: [
				{ name: "Lều cắm trại 2 người Naturehike chống nước", quantity: 2 },
				{ name: "Túi ngủ dã ngoại du lịch (10°C - 15°C)", quantity: 3 },
				{ name: "Bếp ga dã ngoại mini và bộ nồi nhôm xếp gọn", quantity: 1 },
			],
		},
		// 4. Chuyến Làng Vân Tháng 12: Bùi Phương Linh đặt cho mình + Thế Dũng + Hữu Kiên + Hoàng Yến (Tổng 4 người, thuê 3 món)
		{
			tripTitlePattern: "%Cắm Trại Đêm Vịnh Làng Vân & Trekking Đèo Hải Vân%",
			bookerEmail: "camper.linh@ctms.local",
			companionEmails: [
				"camper.dung@ctms.local",
				"camper.kien@ctms.local",
				"camper.yen@ctms.local",
			],
			equipment: [
				{ name: "Lều cắm trại 4 người Coleman cao cấp", quantity: 1 },
				{ name: "Đệm hơi cách nhiệt dã ngoại xếp gọn", quantity: 4 },
				{ name: "Đèn pin đội đầu chống nước IPX8 Black Diamond", quantity: 4 },
			],
		},
		// 5. Chuyến Khe Ram Hòa Bắc: Trần Thị Lan đặt cho mình + Hoàng Nam + Hoàng Long (Tổng 3 người, thuê 2 món)
		{
			tripTitlePattern: "%Trekking Khe Ram - Rừng Hòa Bắc (Sắp hết hạn%",
			bookerEmail: "camper.lan@ctms.local",
			companionEmails: ["camper.nam@ctms.local", "camper.long@ctms.local"],
			equipment: [
				{ name: "Túi ngủ dã ngoại du lịch (10°C - 15°C)", quantity: 3 },
				{ name: "Gậy leo núi Carbon siêu nhẹ (Cặp)", quantity: 3 },
			],
		},
		// 6. Chuyến Rừng Sơn Trà Tháng 12: Vũ Đức Huy đặt cho mình + Mai Anh + Quốc Bảo + Thu Thảo (Tổng 4 người, thuê 2 món)
		{
			tripTitlePattern: "%Khám Phá Rừng Nguyên Sinh Sơn Trà - Đỉnh Bàn Cờ%",
			bookerEmail: "camper.huy@ctms.local",
			companionEmails: [
				"camper.maianh@ctms.local",
				"camper.bao@ctms.local",
				"camper.thao@ctms.local",
			],
			equipment: [
				{ name: "Balo trekking trợ lực 50L Deuter", quantity: 2 },
				{ name: "Gậy leo núi Carbon siêu nhẹ (Cặp)", quantity: 4 },
			],
		},
	];

	for (const spec of bookingSpecs) {
		const tripRows: Array<{
			id: string;
			starts_at: Date;
			ends_at: Date;
			price_per_person: string | number;
			title: string;
		}> = await dataSource.query(
			'SELECT "id", "starts_at", "ends_at", "price_per_person", "title" FROM "trips" WHERE "host_id" = $1 AND "title" ILIKE $2 LIMIT 1',
			[hostId, spec.tripTitlePattern]
		);
		if (tripRows.length === 0) {
			console.warn(
				`[seed:group-bookings] Trip matching pattern "${spec.tripTitlePattern}" not found.`
			);
			continue;
		}
		const trip = tripRows[0];
		const tripId = trip.id;

		const bookerId = userMap.get(spec.bookerEmail);
		if (!bookerId) continue;

		const companionIds = spec.companionEmails
			.map((e) => userMap.get(e))
			.filter(Boolean) as string[];
		const allMembers = [
			{ userId: bookerId, isPrimary: true },
			...companionIds.map((id) => ({ userId: id, isPrimary: false })),
		];

		const diffMs = new Date(trip.ends_at).getTime() - new Date(trip.starts_at).getTime();
		const rentalDays = Math.max(1, Math.ceil(diffMs / 86400000));
		const rentalStartDate = new Date(trip.starts_at).toISOString().slice(0, 10);
		const rentalEndDate = new Date(trip.ends_at).toISOString().slice(0, 10);

		const pricePerPerson = Number(trip.price_per_person) || 450000;
		const basePrice = pricePerPerson * allMembers.length;

		// 2.1 Upsert Booking
		const existingBooking: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "bookings" WHERE "trip_id" = $1 AND "user_id" = $2',
			[tripId, bookerId]
		);

		let bookingId = "";
		if (existingBooking.length > 0) {
			bookingId = existingBooking[0].id;
			await dataSource.query(
				`UPDATE "bookings"
				 SET "num_people" = $2, "status" = 'confirmed', "payment_status" = 'paid',
				     "trip_starts_at_snapshot" = $3, "trip_ends_at_snapshot" = $4,
				     "base_price" = $5, "total_amount" = $5
				 WHERE "id" = $1`,
				[bookingId, allMembers.length, trip.starts_at, trip.ends_at, basePrice.toFixed(2)]
			);
		} else {
			const insertedBooking: Array<{ id: string }> = await dataSource.query(
				`INSERT INTO "bookings" (
					trip_id, user_id, num_people, status, payment_status,
					trip_starts_at_snapshot, trip_ends_at_snapshot, base_price, total_amount
				) VALUES (
					$1, $2, $3, 'confirmed', 'paid',
					$4, $5, $6, $7
				) RETURNING id`,
				[
					tripId,
					bookerId,
					allMembers.length,
					trip.starts_at,
					trip.ends_at,
					basePrice.toFixed(2),
					basePrice.toFixed(2),
				]
			);
			bookingId = insertedBooking[0].id;
		}

		// Seeded group bookings retain the policy used by ordinary cancellation.
		await dataSource.query(
			`UPDATE bookings booking SET cancellation_policy_snapshot = COALESCE(booking.cancellation_policy_snapshot, trip.cancellation_policy)
             FROM trips trip WHERE booking.trip_id = trip.id AND booking.id = $1`,
			[bookingId]
		);

		// 2.2 Upsert Booking Members
		for (const m of allMembers) {
			const existingMember: Array<{ id: string }> = await dataSource.query(
				'SELECT "id" FROM "booking_members" WHERE "booking_id" = $1 AND "user_id" = $2',
				[bookingId, m.userId]
			);
			if (existingMember.length > 0) {
				await dataSource.query(
					`UPDATE "booking_members"
					 SET "member_status" = 'registered', "is_primary" = $2, "checked_in_at" = NULL, "no_show_at" = NULL, "left_at" = NULL
					 WHERE "id" = $1`,
					[existingMember[0].id, m.isPrimary]
				);
			} else {
				await dataSource.query(
					`INSERT INTO "booking_members" (booking_id, user_id, is_primary, member_status)
					 VALUES ($1, $2, $3, 'registered')`,
					[bookingId, m.userId, m.isPrimary]
				);
			}
		}
		await dataSource.query(
			'DELETE FROM "booking_members" WHERE "booking_id" = $1 AND "user_id" NOT IN (SELECT UNNEST($2::uuid[]))',
			[bookingId, allMembers.map((m) => m.userId)]
		);

		// 2.3 Clean old equipment items & reservations for idempotent seed
		await dataSource.query(
			'DELETE FROM "equipment_reservations" WHERE "booking_item_id" IN (SELECT "id" FROM "booking_items" WHERE "booking_id" = $1)',
			[bookingId]
		);
		await dataSource.query('DELETE FROM "booking_items" WHERE "booking_id" = $1', [bookingId]);

		// 2.4 Insert Equipment Items & Reservations
		let equipmentTotal = 0;
		for (const eqItem of spec.equipment) {
			const eqRows: Array<{ id: string; rental_price_per_day: string | number }> =
				await dataSource.query(
					'SELECT "id", "rental_price_per_day" FROM "equipment_catalog_items" WHERE "host_id" = $1 AND "name" = $2 LIMIT 1',
					[hostId, eqItem.name]
				);
			if (eqRows.length === 0) {
				console.warn(`[seed:group-bookings] Equipment item "${eqItem.name}" not found for host.`);
				continue;
			}
			const eq = eqRows[0];
			const unitPrice = Number(eq.rental_price_per_day);
			const itemTotal = unitPrice * eqItem.quantity * rentalDays;
			equipmentTotal += itemTotal;

			const insertedItem: Array<{ id: string }> = await dataSource.query(
				`INSERT INTO "booking_items" (
					"booking_id", "item_type", "equipment_catalog_item_id", "quantity", "unit_price", "rental_days", "total_price"
				) VALUES ($1, 'equipment', $2, $3, $4, $5, $6)
				RETURNING "id"`,
				[bookingId, eq.id, eqItem.quantity, unitPrice.toFixed(2), rentalDays, itemTotal.toFixed(2)]
			);
			const bookingItemId = insertedItem[0].id;

			await dataSource.query(
				`INSERT INTO "equipment_reservations" (
					"booking_item_id", "equipment_catalog_item_id", "quantity", "rental_start_date", "rental_end_date", "status"
				) VALUES ($1, $2, $3, $4, $5, 'active')`,
				[bookingItemId, eq.id, eqItem.quantity, rentalStartDate, rentalEndDate]
			);
		}

		// 2.5 Update Booking total amount with equipment
		const finalTotal = basePrice + equipmentTotal;
		await dataSource.query(
			'UPDATE "bookings" SET "base_price" = $2, "total_amount" = $3 WHERE "id" = $1',
			[bookingId, basePrice.toFixed(2), finalTotal.toFixed(2)]
		);

		// 2.6 Ensure Payment & Transaction
		const paymentRows: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "payments" WHERE "booking_id" = $1 LIMIT 1',
			[bookingId]
		);
		let paymentId = "";
		if (paymentRows.length > 0) {
			paymentId = paymentRows[0].id;
			await dataSource.query(
				'UPDATE "payments" SET "amount" = $2, "status" = \'succeeded\' WHERE "id" = $1',
				[paymentId, finalTotal.toFixed(2)]
			);
		} else {
			const insertedPayment: Array<{ id: string }> = await dataSource.query(
				`INSERT INTO "payments" (
					"booking_id", "type", "status", "amount", "idempotency_key", "request_fingerprint", "provider_reference"
				) VALUES ($1, 'charge', 'succeeded', $2, $3, 'seed-fingerprint', 'PAYOS-DEMO-REF')
				RETURNING "id"`,
				[bookingId, finalTotal.toFixed(2), `charge-group-${bookingId}`]
			);
			paymentId = insertedPayment[0].id;
		}

		await dataSource.query(
			`INSERT INTO "payment_transactions" ("payment_id", "status")
			 SELECT $1, 'succeeded'
			 WHERE NOT EXISTS (SELECT 1 FROM "payment_transactions" WHERE "payment_id" = $1 AND "status" = 'succeeded')`,
			[paymentId]
		);

		console.log(
			`[seed:group-bookings] ✅ Seeded booking for ${spec.bookerEmail} on "${trip.title}": ${allMembers.length} members, ${spec.equipment.length} equipment items, total=${finalTotal.toLocaleString("vi-VN")} VND.`
		);
	}

	// 3. Sync seats_taken across all Host trips
	await dataSource.query(
		`UPDATE "trips" t
		 SET "seats_taken" = (
			SELECT COALESCE(SUM(b."num_people"), 0)
			FROM "bookings" b
			WHERE b."trip_id" = t."id" AND b."status" IN ('confirmed', 'pending_payment')
		 )
		 WHERE t."host_id" = $1`,
		[hostId]
	);

	console.log("[seed:group-bookings] ✅ All group bookings with equipment seeded successfully.");
}

// --------------------------------------------------------------------------
// Helper: Seed Route Checkpoints & Danger Zones (checkpoints, route_danger_zones)
// --------------------------------------------------------------------------
async function seedRouteCheckpointsAndDangerZones(routeIds: Record<string, string>): Promise<void> {
	console.log("[seed:dev-trips] Seeding route checkpoints & danger zones...");
	const sonTraId = routeIds["Bán Đảo Sơn Trà Discovery"];
	if (sonTraId) {
		await dataSource.query('DELETE FROM "checkpoints" WHERE "route_id" = $1', [sonTraId]);

		const sonTraCheckpoints = [
			{
				name: "Điểm xuất phát Chùa Linh Ứng",
				geom: "SRID=4326;POINT(108.276055 16.098747)",
				radiusMeters: 50,
				type: "start",
				offset: 0,
				instructions: "Tập trung tại cổng phụ Chùa Linh Ứng, kiểm tra trang bị và điểm danh",
				waterOrShelter: true,
				routePosition: 0.0,
			},
			{
				name: "Trạm tiếp nước & Trú ẩn Suối Đá",
				geom: "SRID=4326;POINT(108.285033 16.10389)",
				radiusMeters: 50,
				type: "water",
				offset: 120,
				instructions: "Trạm tiếp nước ngọt tự nhiên và chòi trú ẩn kiên cố phòng dông lốc",
				waterOrShelter: true,
				routePosition: 0.5,
			},
			{
				name: "Đích đến - Trạm Hải Đăng Sơn Trà",
				geom: "SRID=4326;POINT(108.297408 16.106588)",
				radiusMeters: 60,
				type: "finish",
				offset: 240,
				instructions:
					"Kết thúc hành trình tại Trạm Hải Đăng Sơn Trà, thu gom rác và bàn giao thiết bị",
				waterOrShelter: true,
				routePosition: 1.0,
			},
		];

		for (const cp of sonTraCheckpoints) {
			await dataSource.query(
				`INSERT INTO "checkpoints" (
					route_id, name, location, radius_m, type, expected_arrival_offset, instructions, nearby_water_or_shelter, route_position
				) VALUES (
					$1, $2, ST_GeogFromText($3), $4, $5, $6, $7, $8, $9
				)`,
				[
					sonTraId,
					cp.name,
					cp.geom,
					cp.radiusMeters,
					cp.type,
					cp.offset,
					cp.instructions,
					cp.waterOrShelter,
					cp.routePosition,
				]
			);
		}

		const sonTraDangerZones = [
			{
				geom: "SRID=4326;POINT(108.292575 16.106421)",
				radiusMeters: 80,
				description: "Vách đá trơn trượt Mũi Nghê - Nguy cơ trượt ngã khi trời mưa ẩm",
				severity: "high",
			},
			{
				geom: "SRID=4326;POINT(108.281399 16.10272)",
				radiusMeters: 50,
				description: "Đoạn dốc sạt lở đất đá mùa mưa bão",
				severity: "medium",
			},
		];
		for (const dz of sonTraDangerZones) {
			const updated = (await dataSource.query(
				`UPDATE "route_danger_zones"
				 SET geom = ST_GeogFromText($2), radius_m = $3, severity = $4::route_danger_zone_severity
				 WHERE route_id = $1 AND description = $5
				 RETURNING id`,
				[sonTraId, dz.geom, dz.radiusMeters, dz.severity, dz.description]
			)) as Array<{ id: string }>;
			if (updated.length === 0) {
				await dataSource.query(
					`INSERT INTO "route_danger_zones" (route_id, geom, radius_m, description, severity)
					 VALUES ($1, ST_GeogFromText($2), $3, $4, $5::route_danger_zone_severity)`,
					[sonTraId, dz.geom, dz.radiusMeters, dz.description, dz.severity]
				);
			}
		}
	}

	const haiVanId = routeIds["Hải Vân Pass - Nam Hải Vân Trail"];
	if (haiVanId) {
		await dataSource.query('DELETE FROM "checkpoints" WHERE "route_id" = $1', [haiVanId]);
		const haiVanCheckpoints = [
			{
				name: "Điểm xuất phát Chân Đèo Hải Vân",
				geom: "SRID=4326;POINT(108.130416 16.177447)",
				radiusMeters: 50,
				type: "start",
				offset: 0,
				instructions: "Tập kết chân đèo phía Đà Nẵng, kiểm tra dây đai và phổ biến an toàn",
				waterOrShelter: true,
				routePosition: 0.0,
			},
			{
				name: "Trạm dừng chân Lưng Đèo",
				geom: "SRID=4326;POINT(108.135456 16.185394)",
				radiusMeters: 40,
				type: "rest",
				offset: 120,
				instructions: "Điểm dừng chân nghỉ ngơi, view toàn cảnh vịnh Làng Vân từ trên cao",
				waterOrShelter: false,
				routePosition: 0.33,
			},
			{
				name: "Điểm trú bão & Sơ cứu Hải Vân Quan",
				geom: "SRID=4326;POINT(108.131144 16.191906)",
				radiusMeters: 50,
				type: "emergency_shelter",
				offset: 240,
				instructions: "Công trình kiên cố di tích Hải Vân Quan, trang bị tủ thuốc sơ cứu và nước",
				waterOrShelter: true,
				routePosition: 0.67,
			},
			{
				name: "Bãi Cắm Trại Vịnh Làng Vân (Đích đến)",
				geom: "SRID=4326;POINT(108.13271 16.199317)",
				radiusMeters: 60,
				type: "finish",
				offset: 360,
				instructions: "Bãi biển hoang sơ Làng Vân, hạ lều cắm trại và chuẩn bị lửa trại",
				waterOrShelter: true,
				routePosition: 1.0,
			},
		];
		for (const cp of haiVanCheckpoints) {
			await dataSource.query(
				`INSERT INTO "checkpoints" (
					route_id, name, location, radius_m, type, expected_arrival_offset, instructions, nearby_water_or_shelter, route_position
				) VALUES (
					$1, $2, ST_GeogFromText($3), $4, $5, $6, $7, $8, $9
				)`,
				[
					haiVanId,
					cp.name,
					cp.geom,
					cp.radiusMeters,
					cp.type,
					cp.offset,
					cp.instructions,
					cp.waterOrShelter,
					cp.routePosition,
				]
			);
		}
	}

	const kheRamId = routeIds["Khe Ram - Suối Mơ - Rừng Hòa Bắc"];
	if (kheRamId) {
		await dataSource.query(
			`INSERT INTO "route_danger_zones" (route_id, geom, radius_m, description, severity)
			 SELECT $1, ST_GeogFromText('SRID=4326;POINT(108.050 16.120)'), 200, $2::varchar, 'high'::route_danger_zone_severity
			 WHERE NOT EXISTS (
			  SELECT 1 FROM route_danger_zones z WHERE z.route_id = $1
			  AND (z.description = $2::varchar OR z.geom = ST_GeogFromText('SRID=4326;POINT(108.050 16.120)'))
			 )`,
			[
				kheRamId,
				"Khu vực lòng suối nước xiết - Nguy cơ lũ quét cực cao khi có mưa lớn ở thượng nguồn",
			]
		);
	}
}

// --------------------------------------------------------------------------
// Helper: Seed Diverse Trip & Route Statuses (Pending Approval, Draft, Cancelled, Closed)
// --------------------------------------------------------------------------
async function seedDiverseTripAndRouteStatuses(
	hostId: string,
	routeIds: Record<string, string>
): Promise<void> {
	console.log("[seed:dev-trips] Seeding diverse route and trip lifecycle statuses...");
	const now = new Date();
	const inDays = (d: number, hours = 7) => {
		const date = new Date(now.getTime() + d * 86400000);
		date.setHours(hours, 0, 0, 0);
		return date.toISOString();
	};

	// 1. Route Pending Approval
	const pendingRouteName = "Đồi Dương – Suối Lương";
	const existingPendingRoute: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "trekking_routes" WHERE "name" = $1',
		[pendingRouteName]
	);
	let pendingRouteId = "";
	if (existingPendingRoute.length > 0) {
		pendingRouteId = existingPendingRoute[0].id;
		await dataSource.query(
			'UPDATE "trekking_routes" SET "status" = \'pending_approval\', "route_geom" = ST_GeogFromText($2) WHERE "id" = $1',
			[
				pendingRouteId,
				"SRID=4326;LINESTRING(108.131825 16.143334, 108.133293 16.142785, 108.13437 16.143005, 108.133339 16.142884, 108.131941 16.143376, 108.131599 16.144541, 108.130905 16.145262, 108.129763 16.1447, 108.129202 16.143898, 108.128105 16.143927, 108.126382 16.143837, 108.125079 16.143981, 108.124559 16.144808, 108.124407 16.145925, 108.12418 16.146942, 108.123469 16.147961, 108.123309 16.148922, 108.124018 16.14981, 108.124301 16.150742, 108.12392 16.151701, 108.124121 16.152673, 108.124151 16.153774, 108.125096 16.154403, 108.125425 16.155381, 108.125149 16.156337, 108.124118 16.156761, 108.123101 16.156858, 108.122127 16.156493, 108.121283 16.155952, 108.121287 16.15492, 108.120565 16.154119, 108.120117 16.153247, 108.120195 16.152204, 108.120484 16.151179, 108.119429 16.151049, 108.118485 16.151068)",
			]
		);
	} else {
		const res: Array<{ id: string }> = await dataSource.query(
			`INSERT INTO "trekking_routes" (
				host_id, name, description, route_geom, length_meters, difficulty, expected_duration_minutes, status
			) VALUES (
				$1, $2, 'Cung đường ven suối râm mát, đang được Host đề xuất chờ Admin phê duyệt',
				ST_GeogFromText('SRID=4326;LINESTRING(108.131825 16.143334, 108.133293 16.142785, 108.13437 16.143005, 108.133339 16.142884, 108.131941 16.143376, 108.131599 16.144541, 108.130905 16.145262, 108.129763 16.1447, 108.129202 16.143898, 108.128105 16.143927, 108.126382 16.143837, 108.125079 16.143981, 108.124559 16.144808, 108.124407 16.145925, 108.12418 16.146942, 108.123469 16.147961, 108.123309 16.148922, 108.124018 16.14981, 108.124301 16.150742, 108.12392 16.151701, 108.124121 16.152673, 108.124151 16.153774, 108.125096 16.154403, 108.125425 16.155381, 108.125149 16.156337, 108.124118 16.156761, 108.123101 16.156858, 108.122127 16.156493, 108.121283 16.155952, 108.121287 16.15492, 108.120565 16.154119, 108.120117 16.153247, 108.120195 16.152204, 108.120484 16.151179, 108.119429 16.151049, 108.118485 16.151068)'),
				3800, 'easy', 150, 'pending_approval'
			) RETURNING id`,
			[hostId, pendingRouteName]
		);
		pendingRouteId = res[0].id;
	}
	routeIds[pendingRouteName] = pendingRouteId;

	// 2. Route Closed (do sạt lở)
	const closedRouteName = "Đường mòn sườn núi Nam Hải Vân";
	const existingClosedRoute: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "trekking_routes" WHERE "name" = $1',
		[closedRouteName]
	);
	if (existingClosedRoute.length > 0) {
		await dataSource.query(
			'UPDATE "trekking_routes" SET "status" = \'closed\', "route_geom" = ST_GeogFromText($2) WHERE "id" = $1',
			[
				existingClosedRoute[0].id,
				"SRID=4326;LINESTRING(108.127998 16.165407, 108.127264 16.165404, 108.126781 16.165564, 108.126288 16.165525, 108.125994 16.165889, 108.125873 16.166519, 108.125925 16.167098, 108.126117 16.167575, 108.12642 16.16799, 108.126258 16.168916, 108.126498 16.169494, 108.127742 16.169871, 108.128233 16.169969, 108.128891 16.171039, 108.129187 16.171574, 108.129514 16.171993, 108.129868 16.173029, 108.129817 16.173777, 108.129789 16.174287, 108.12963 16.175072, 108.129648 16.175535, 108.129888 16.176163, 108.130096 16.176839, 108.130395 16.17724, 108.130416 16.177447)",
			]
		);
	} else {
		await dataSource.query(
			`INSERT INTO "trekking_routes" (
				host_id, name, description, route_geom, length_meters, difficulty, expected_duration_minutes, status
			) VALUES (
				$1, $2, 'Cung đường đang tạm đóng do ảnh hưởng sạt lở sau bão, không mở nhận chuyến',
				ST_GeogFromText('SRID=4326;LINESTRING(108.127998 16.165407, 108.127264 16.165404, 108.126781 16.165564, 108.126288 16.165525, 108.125994 16.165889, 108.125873 16.166519, 108.125925 16.167098, 108.126117 16.167575, 108.12642 16.16799, 108.126258 16.168916, 108.126498 16.169494, 108.127742 16.169871, 108.128233 16.169969, 108.128891 16.171039, 108.129187 16.171574, 108.129514 16.171993, 108.129868 16.173029, 108.129817 16.173777, 108.129789 16.174287, 108.12963 16.175072, 108.129648 16.175535, 108.129888 16.176163, 108.130096 16.176839, 108.130395 16.17724, 108.130416 16.177447)'),
				2800, 'hard', 180, 'closed'
			)`,
			[hostId, closedRouteName]
		);
	}

	// 3. Trips with diverse statuses
	const sonTraId = routeIds["Bán Đảo Sơn Trà Discovery"];
	if (!sonTraId) return;

	// Trip: Pending Approval (Chờ Admin duyệt)
	const pendingTripTitle = "Thám Hiểm Rừng Hòa Bắc";
	const existingPendingTrip: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "trips" WHERE "title" = $1',
		[pendingTripTitle]
	);
	if (existingPendingTrip.length === 0) {
		await dataSource.query(
			`INSERT INTO "trips" (
				host_id, route_id, title, description, cover_image_url,
				trip_type, duration_nights, starts_at, ends_at,
				meeting_point, meeting_at, booking_deadline,
				capacity_min, capacity_max, seats_taken, price_per_person,
				itinerary, includes, excludes, cancellation_policy, status
			) VALUES (
				$1, $2, $3, 'Chuyến thám hiểm mới được Host tạo, đang trong hàng đợi chờ Admin kiểm tra và phê duyệt xuất bản.',
				$9,
				'day_trip', 0, $4, $5,
				ST_GeogFromText('SRID=4326;POINT(108.020 16.090)'), $6, $7,
				6, 15, 0, '650000',
				'{"summary": "07:00 xuất phát, 16:30 hoàn thành."}'::jsonb,
				NULL,
				NULL,
				$8::jsonb,
				'pending_approval'
			)`,
			[
				hostId,
				sonTraId,
				pendingTripTitle,
				inDays(10, 7),
				inDays(10, 17),
				inDays(10, 6),
				inDays(8, 18),
				JSON.stringify(DEFAULT_CANCELLATION_POLICY),
				DA_NANG_PHOTOS.cuDe,
			]
		);
	}

	// Trip: Draft (Host đang lưu nháp)
	const draftTripTitle = "Trekking Suối Mơ Hòa Vang";
	const existingDraftTrip: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "trips" WHERE "title" = $1',
		[draftTripTitle]
	);
	if (existingDraftTrip.length === 0) {
		await dataSource.query(
			`INSERT INTO "trips" (
				host_id, route_id, title, description, cover_image_url,
				trip_type, duration_nights, starts_at, ends_at,
				meeting_point, meeting_at, booking_deadline,
				capacity_min, capacity_max, seats_taken, price_per_person,
				itinerary, includes, excludes, cancellation_policy, status
			) VALUES (
				$1, $2, $3, 'Hành trình đi bộ ven suối Mơ, nghỉ dưới tán cây và khám phá thiên nhiên Hòa Vang.',
				$9,
				'day_trip', 0, $4, $5,
				ST_GeogFromText('SRID=4326;POINT(108.030 16.100)'), $6, $7,
				5, 20, 0, '350000',
				'{"summary": "Đang cập nhật lịch trình."}'::jsonb,
				NULL,
				NULL,
				$8::jsonb,
				'draft'
			)`,
			[
				hostId,
				sonTraId,
				draftTripTitle,
				inDays(14, 8),
				inDays(14, 16),
				inDays(14, 7),
				inDays(12, 18),
				JSON.stringify(DEFAULT_CANCELLATION_POLICY),
				DA_NANG_PHOTOS.baNa,
			]
		);
	}

	// Trip: Cancelled (Đã hủy do thiếu người sau hạn chót đặt chỗ)
	const cancelledTripTitle = "Chinh Phục Đỉnh Núi Chúa";
	const existingCancelledTrip: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "trips" WHERE "title" = $1',
		[cancelledTripTitle]
	);
	if (existingCancelledTrip.length === 0) {
		await dataSource.query(
			`INSERT INTO "trips" (
				host_id, route_id, title, description, cover_image_url,
				trip_type, duration_nights, starts_at, ends_at,
				meeting_point, meeting_at, booking_deadline,
				capacity_min, capacity_max, seats_taken, price_per_person,
				itinerary, includes, excludes, cancellation_policy, status
			) VALUES (
				$1, $2, $3, 'Đi bộ xuyên rừng lên đỉnh Núi Chúa, dừng nghỉ bên suối và ngắm cảnh núi rừng Hòa Vang.',
				$9,
				'day_trip', 0, $4, $5,
				ST_GeogFromText('SRID=4326;POINT(108.010 15.990)'), $6, $7,
				10, 25, 2, '550000',
				'{"summary": "Tập trung tại chân núi Bà Nà, trekking đường rừng, nghỉ trưa bên suối và trở về trong ngày."}'::jsonb,
				NULL,
				NULL,
				$8::jsonb,
				'cancelled'
			)`,
			[
				hostId,
				sonTraId,
				cancelledTripTitle,
				inDays(2, 7),
				inDays(2, 17),
				inDays(2, 6),
				inDays(1, 18),
				JSON.stringify(DEFAULT_CANCELLATION_POLICY),
				DA_NANG_PHOTOS.baNa,
			]
		);
	}
}

/** Readable display names for the explicitly selected development fixtures only. */
export function readableDemoTripTitle(title: string): string {
	return title
		.replace(/^\[(?:DEMO CTMS-306|CTMS-024|UI TEST CTMS-308)\]\s*/u, "")
		.replace(
			/\s*\((?:Bình thường|Khẩn cấp|Đã Hết Chỗ|Đã Hết Hạn|Sắp hết hạn|Chờ Admin|Bản nháp|Đã hủy)[^)]*\)\s*$/iu,
			""
		)
		.replace(/Sơn Trà - Xem dữ liệu ngoại tuyến/u, "Sơn Trà – Hành trình ven biển")
		.trim();
}

/** One-time opt-in cleanup; no Trip status, package, role or review outcome changes. */
export async function tidyDemoCopyForReview(ds: DataSource = dataSource) {
	if (process.env.NODE_ENV === "production" || process.env.CTMS138_DEMO_SEED !== "1")
		throw new Error("Demo cleanup requires CTMS138_DEMO_SEED=1 outside production.");
	return ds.transaction(async (manager) => {
		const trips: Array<{ id: string; title: string }> = await manager.query(
			`SELECT t.id,t.title FROM trips t JOIN users u ON u.id=t.host_id WHERE u.email='host@ctms.local' AND (t.title LIKE '[DEMO CTMS-306]%' OR t.title LIKE '[CTMS-024]%' OR t.title LIKE '[UI TEST CTMS-308]%') FOR UPDATE OF t`
		);
		for (const trip of trips)
			await manager.query("UPDATE trips SET title=$2 WHERE id=$1 AND title=$3", [
				trip.id,
				readableDemoTripTitle(trip.title),
				trip.title,
			]);
		const decisions: Array<{ id: string }> = await manager.query(
			`WITH updated AS (UPDATE porter_level_decisions d SET reason=$1 FROM users u,trekking_routes r WHERE d.porter_id=u.id AND d.route_id=r.id AND u.email='porter.expert@ctms.local' AND r.name='Bán Đảo Sơn Trà Discovery' AND d.source='direct' AND d.outcome='rejected' AND d.reason=$2 RETURNING d.id) SELECT id FROM updated`,
			[
				"Chưa có minh chứng chứng chỉ phù hợp để công nhận cấp đề xuất.",
				"Kiểm thử CTMS-138: chưa có minh chứng chứng chỉ phù hợp, không công nhận cấp đề xuất; giữ nguyên cấp hiện tại.",
			]
		);
		return { tripsRenamed: trips.length, decisionNotesUpdated: decisions.length };
	});
}

export const PORTER_LEVEL_DEMO_COPY = {
	reason:
		"Tôi đã hỗ trợ nhiều đoàn trên tuyến này và muốn đăng ký lên cấp Thành thạo. Tôi có thể bổ sung nhật ký chuyến đi và giấy tờ cần thiết.",
	responsibilities: "Chưa cấu hình phạm vi phụ trách.",
	additionalInfo: "Vui lòng bổ sung thông tin về các chuyến đã tham gia và minh chứng liên quan.",
	cancelled: "Tôi xin rút yêu cầu để bổ sung hồ sơ trước khi gửi lại.",
} as const;

/** Demonstration criteria only, not production qualification standards. */
export const PORTER_LEVEL_DEMO_CRITERIA = {
	learning: {
		name: "Học việc",
		minExperienceYears: 0,
		minTimesLed: 0,
		requiredSkills: [
			PORTER_STANDARD_SKILLS.BASIC_PREPARATION,
			PORTER_STANDARD_SKILLS.GROUP_FOLLOWING,
		],
		requiredCertifications: [],
		responsibilities: "Hỗ trợ chuẩn bị và theo đoàn dưới sự hướng dẫn của người hỗ trợ phụ trách.",
	},
	proficient: {
		name: "Thành thạo",
		minExperienceYears: 2,
		minTimesLed: 10,
		requiredSkills: [
			PORTER_STANDARD_SKILLS.ROUTE_NAVIGATION,
			PORTER_STANDARD_SKILLS.BASIC_FIRST_AID,
		],
		requiredCertifications: ["wfa"],
		responsibilities: "Hỗ trợ điều phối đoàn, kiểm tra trang bị và xử lý tình huống thông thường.",
	},
	expert: {
		name: "Chuyên gia",
		minExperienceYears: 5,
		minTimesLed: 25,
		requiredSkills: [
			PORTER_STANDARD_SKILLS.ITINERARY_PLANNING,
			PORTER_STANDARD_SKILLS.RESCUE_COORDINATION,
			PORTER_STANDARD_SKILLS.BASIC_FIRST_AID,
		],
		requiredCertifications: ["wfa", "rescue"],
		responsibilities: "Phụ trách tuyến và phối hợp xử lý tình huống khẩn cấp.",
	},
} as const;

/** Opt-in refresh limited to untouched demonstration policies. */
export async function refreshPorterLevelDemoCriteria(ds: DataSource = dataSource) {
	if (process.env.NODE_ENV === "production" || process.env.CTMS138_DEMO_SEED !== "1")
		throw new Error("Demo refresh requires CTMS138_DEMO_SEED=1 outside production.");
	return ds.transaction(async (manager) => {
		let policiesUpdated = 0;
		for (const [level, definition] of Object.entries(PORTER_LEVEL_DEMO_CRITERIA)) {
			const rows: Array<{ level: string }> = await manager.query(
				`WITH updated AS (UPDATE porter_level_policies SET definition=$2::jsonb,version=version+1,updated_at=now()
    WHERE level=$1 AND version<=2 AND definition->>'responsibilities'=$3
    AND (definition->>'minExperienceYears') IS NULL AND (definition->>'minTimesLed') IS NULL
    AND definition->'requiredSkills'='[]'::jsonb AND definition->'requiredCertifications'='[]'::jsonb RETURNING level) SELECT level FROM updated`,
				[level, JSON.stringify(definition), PORTER_LEVEL_DEMO_COPY.responsibilities]
			);
			policiesUpdated += rows.length;
		}
		const previousReason =
			"Tôi muốn được xét lên cấp Thành thạo trên tuyến này. Nhờ quản trị viên xem xét hồ sơ và kinh nghiệm đã khai báo.";
		const requests: Array<{ id: string }> = await manager.query(
			`WITH updated AS (UPDATE porter_level_requests r SET reason=$2,submission_hash=$3,version=version+1
   WHERE r.id IN ('c1380000-0000-4000-8000-000000000001','c1380000-0000-4000-8000-000000000002','c1380000-0000-4000-8000-000000000003')
   AND r.reason=$1 AND r.porter_id=(SELECT id FROM users WHERE email='porter.learning@ctms.local')
   AND NOT EXISTS(SELECT 1 FROM porter_level_decisions WHERE request_id=r.id)
   AND NOT EXISTS(SELECT 1 FROM porter_level_request_evidence WHERE request_id=r.id) RETURNING id) SELECT id FROM updated`,
			[
				previousReason,
				PORTER_LEVEL_DEMO_COPY.reason,
				createHash("sha256").update(PORTER_LEVEL_DEMO_COPY.reason).digest("hex"),
			]
		);
		return { policiesUpdated, requestsUpdated: requests.length };
	});
}

/** Explicit non-production maintenance for untouched, deterministic demo rows only. */
export async function refreshPorterLevelDemoCopy(ds: DataSource = dataSource) {
	if (process.env.NODE_ENV === "production")
		throw new Error("Demo copy refresh must not run in production.");
	return ds.transaction(async (manager) => {
		let requestsUpdated = 0;
		const statuses = ["pending", "needs_info", "cancelled"] as const;
		for (const [index, status] of statuses.entries()) {
			const id = `c1380000-0000-4000-8000-00000000000${index + 1}`;
			const oldReason = `[DEMO CTMS-138] Yêu cầu minh họa ${status}; người test tự tải minh chứng nếu cần.`;
			const rows: Array<{ id: string }> = await manager.query(
				`WITH updated AS (UPDATE porter_level_requests r
				SET reason=$2, submission_hash=$3, version=version+1,
				decision_reason=CASE WHEN status='needs_info' THEN $7 ELSE decision_reason END
				WHERE r.id=$1 AND r.reason=$4 AND r.status=$5 AND r.version=$6
				AND r.porter_id=(SELECT id FROM users WHERE email='porter.learning@ctms.local')
				AND (SELECT count(*) FROM porter_level_request_events WHERE request_id=r.id)=$8
				AND NOT EXISTS(SELECT 1 FROM porter_level_decisions WHERE request_id=r.id)
				AND NOT EXISTS(SELECT 1 FROM porter_level_request_evidence WHERE request_id=r.id)
				RETURNING r.id) SELECT id FROM updated`,
				[
					id,
					PORTER_LEVEL_DEMO_COPY.reason,
					createHash("sha256").update(PORTER_LEVEL_DEMO_COPY.reason).digest("hex"),
					oldReason,
					status,
					status === "pending" ? 1 : 2,
					PORTER_LEVEL_DEMO_COPY.additionalInfo,
					status === "pending" ? 1 : 2,
				]
			);
			if (!rows.length) continue;
			requestsUpdated += rows.length;
			// These are original generated demo events, not decisions or user-entered history.
			await manager.query(
				`UPDATE porter_level_request_events SET reason=$3::text,
				snapshot=jsonb_set(snapshot,'{reason}',to_jsonb($3::text))
				WHERE request_id=$1 AND action='created' AND reason=$2`,
				[id, oldReason, PORTER_LEVEL_DEMO_COPY.reason]
			);
			await manager.query(
				`UPDATE porter_level_request_events SET reason=$2,
				snapshot=jsonb_set(snapshot,'{reason}',to_jsonb($3::text))
				WHERE request_id=$1 AND reason LIKE '[DEMO]%'`,
				[
					id,
					status === "needs_info"
						? PORTER_LEVEL_DEMO_COPY.additionalInfo
						: PORTER_LEVEL_DEMO_COPY.cancelled,
					PORTER_LEVEL_DEMO_COPY.reason,
				]
			);
		}
		const policies: Array<{ level: string }> = await manager.query(
			`WITH updated AS (UPDATE porter_level_policies
			SET definition=jsonb_set(definition,'{responsibilities}',to_jsonb($1::text)),version=version+1
			WHERE version=1 AND definition->>'responsibilities'=$2 RETURNING level) SELECT level FROM updated`,
			[
				PORTER_LEVEL_DEMO_COPY.responsibilities,
				"[DEMO CTMS-138] Nội dung minh họa để test UI. Admin cần cấu hình tiêu chí thực tế; chưa quy định ngưỡng nghiệp vụ.",
			]
		);
		return { requestsUpdated, policiesUpdated: policies.length };
	});
}

/** Optional demo records only; never overwrite an Admin policy or reviewed qualification. */
export async function seedPorterLevelDemo(ds: DataSource = dataSource): Promise<void> {
	if (process.env.NODE_ENV === "production") {
		throw new Error("CTMS-138 demo seed must not run in production.");
	}
	await ds.transaction(async (manager) => {
		const accounts: Array<{ id: string; email: string }> = await manager.query(
			"SELECT id,email FROM users WHERE email IN ('admin@ctms.local','porter.learning@ctms.local')"
		);
		const admin = accounts.find((account) => account.email === "admin@ctms.local");
		const porter = accounts.find((account) => account.email === "porter.learning@ctms.local");
		if (!admin || !porter)
			throw new Error("CTMS-138 demo requires existing Admin and learning Porter.");
		for (const [level] of [
			["learning", "Học việc"],
			["proficient", "Thành thạo"],
			["expert", "Chuyên gia"],
		]) {
			await manager.query(
				`INSERT INTO porter_level_policies(level,definition,version,updated_by)
				 VALUES($1,$2::jsonb,1,$3) ON CONFLICT(level) DO NOTHING`,
				[
					level,
					JSON.stringify(
						PORTER_LEVEL_DEMO_CRITERIA[level as keyof typeof PORTER_LEVEL_DEMO_CRITERIA]
					),
					admin.id,
				]
			);
		}
		await manager.query(
			`INSERT INTO porter_profiles(porter_id,experience_years,certifications,languages)
			 VALUES($1,0,'{}','{}') ON CONFLICT(porter_id) DO NOTHING`,
			[porter.id]
		);
		await manager.query(
			`INSERT INTO porter_verifications(porter_id,status,submitted_at,reviewed_at)
			 VALUES($1,'approved',now(),now()) ON CONFLICT(porter_id) DO NOTHING`,
			[porter.id]
		);
		const statuses = ["pending", "needs_info", "cancelled"] as const;
		for (const [index, routeName] of PORTER_SEED_ROUTE_NAMES.entries()) {
			const routes: Array<{ id: string }> = await manager.query(
				"SELECT id FROM trekking_routes WHERE name=$1",
				[routeName]
			);
			if (!routes[0]) throw new Error(`CTMS-138 demo Route missing: ${routeName}`);
			await manager.query(
				`INSERT INTO porter_route_qualifications(porter_id,route_id,proficiency,times_led)
				 VALUES($1,$2,'learning',0) ON CONFLICT(porter_id,route_id) DO NOTHING`,
				[porter.id, routes[0].id]
			);
			// Leave the fourth Route free so Porter can test creating a new request.
			const status = statuses[index];
			if (!status) continue;
			const qualifications: Array<{ id: string; proficiency: string; verified: boolean }> =
				await manager.query(
					`SELECT id,proficiency,verified_by IS NOT NULL AS verified FROM porter_route_qualifications
				 WHERE porter_id=$1 AND route_id=$2 FOR UPDATE`,
					[porter.id, routes[0].id]
				);
			const qualification = qualifications[0];
			if (qualification.proficiency !== "learning") continue;
			// Stable IDs prevent reseeding a request after a tester completes or cancels it.
			const id = `c1380000-0000-4000-8000-00000000000${index + 1}`;
			const reason = PORTER_LEVEL_DEMO_COPY.reason;
			const inserted: Array<{ id: string }> = await manager.query(
				`INSERT INTO porter_level_requests(id,qualification_id,porter_id,route_id,current_level,current_verified,
				 target_level,reason,status,submission_hash)
				 SELECT $1,$2,$3,$4,'learning',$5,'proficient',$6,'pending',$7
				 WHERE NOT EXISTS(SELECT 1 FROM porter_level_requests WHERE porter_id=$3 AND route_id=$4 AND status IN ('pending','needs_info'))
				 ON CONFLICT DO NOTHING RETURNING id`,
				[
					id,
					qualification.id,
					porter.id,
					routes[0].id,
					qualification.verified,
					reason,
					createHash("sha256").update(reason).digest("hex"),
				]
			);
			if (!inserted.length) continue;
			await manager.query(
				`INSERT INTO porter_level_request_events(request_id,actor_id,action,from_status,to_status,reason,snapshot)
				 VALUES($1,$2,'created',NULL,'pending',$3,$4::jsonb)`,
				[
					id,
					porter.id,
					reason,
					JSON.stringify({ version: 1, reason, targetLevel: "proficient", evidence: [] }),
				]
			);
			if (status === "pending") continue;
			const feedback =
				status === "needs_info"
					? PORTER_LEVEL_DEMO_COPY.additionalInfo
					: PORTER_LEVEL_DEMO_COPY.cancelled;
			await manager.query(
				`UPDATE porter_level_requests SET status=$2::varchar,version=2,decision_reason=$3,
				 decided_by=CASE WHEN $2::varchar='needs_info' THEN $4::uuid END,
				 decided_at=CASE WHEN $2::varchar='needs_info' THEN now() END WHERE id=$1`,
				[id, status, status === "needs_info" ? feedback : null, admin.id]
			);
			await manager.query(
				`INSERT INTO porter_level_request_events(request_id,actor_id,action,from_status,to_status,reason,snapshot)
				 VALUES($1,$2,$3,'pending',$4,$5,$6::jsonb)`,
				[
					id,
					status === "needs_info" ? admin.id : porter.id,
					status === "needs_info" ? "needs_info" : "cancelled",
					status,
					feedback,
					JSON.stringify({ version: 2, reason, targetLevel: "proficient", evidence: [] }),
				]
			);
		}
	});
	console.log(
		"[CTMS-138] Demo: porter.learning@ctms.local / Porter@123; pending, needs_info, cancelled; fourth Route free."
	);
}

// --------------------------------------------------------------------------
// Helper: Seed Porter Profile, Route Qualifications & Assignments
// --------------------------------------------------------------------------
async function seedPorterProfileAndAssignments(routeIds: Record<string, string>): Promise<void> {
	console.log("[seed:dev-trips] Seeding Porter profiles, qualifications and trip assignments...");
	const adminRows: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "users" WHERE "email" = $1',
		["admin@ctms.local"]
	);
	const adminId = adminRows.length > 0 ? adminRows[0].id : null;
	if (!adminId) {
		throw new Error("[seed:dev-trips] Admin account is required to verify Porter qualifications.");
	}

	for (const fixture of PORTER_SEED_FIXTURES) {
		await seedAccount({
			label: fixture.key,
			email: fixture.email,
			phone: fixture.phone,
			password: "Porter@123",
			role: "porter",
			fullName: fixture.fullName,
		});

		const porterRows: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "users" WHERE "email" = $1',
			[fixture.email]
		);
		const porterId = porterRows[0]?.id;
		if (!porterId) {
			throw new Error(`[seed:dev-trips] Porter account was not created: ${fixture.email}`);
		}

		await dataSource.query(
			`UPDATE "users"
			 SET "status" = $2, "full_name" = $3, "updated_at" = NOW()
			 WHERE "id" = $1`,
			[porterId, fixture.userStatus, fixture.fullName]
		);
		await grantRole(porterId, "porter");

		await dataSource.query('DELETE FROM "trip_porters" WHERE "porter_id" = $1', [porterId]);
		// Preserve qualification identity, reviewed ranks and request/history foreign keys on reruns.

		if (!fixture.profile) {
			await dataSource.query('DELETE FROM "porter_profiles" WHERE "porter_id" = $1', [porterId]);
			continue;
		}

		await dataSource.query(
			`INSERT INTO "porter_profiles" (
				porter_id, experience_years, certifications, languages,
				availability_status, rating_avg, completed_trips
			) VALUES ($1, $2, '{}', $3, $4, $5, $6)
			ON CONFLICT (porter_id) DO UPDATE SET
				experience_years = EXCLUDED.experience_years,
				certifications = EXCLUDED.certifications,
				languages = EXCLUDED.languages,
				availability_status = EXCLUDED.availability_status,
				rating_avg = EXCLUDED.rating_avg,
				completed_trips = EXCLUDED.completed_trips,
				updated_at = NOW()`,
			[
				porterId,
				fixture.profile.experienceYears,
				fixture.profile.languages,
				fixture.profile.availabilityStatus,
				fixture.profile.ratingAvg,
				fixture.profile.completedTrips,
			]
		);

		// Seed porter certificates (CTMS-138)
		await dataSource.query('DELETE FROM "porter_certificates" WHERE "porter_id" = $1', [porterId]);
		if (fixture.certificates && fixture.certificates.length > 0) {
			for (const cert of fixture.certificates) {
				const isVerified = cert.status === "verified";
				const isRejected = cert.status === "rejected";
				await dataSource.query(
					`INSERT INTO "porter_certificates" (
						porter_id, type, name, certificate_number,
						issued_by, issued_date, expiry_date, file_url,
						status, rejection_reason, verified_by, verified_at
					) VALUES (
						$1, $2, $3, $4,
						$5,
						CASE WHEN $6::int IS NOT NULL THEN (CURRENT_DATE - ($6 || ' days')::interval)::date ELSE NULL END,
						(CURRENT_DATE + ($7 || ' days')::interval)::date,
						$8, $9, $10,
						$11,
						CASE WHEN $12::boolean THEN NOW() ELSE NULL END
					)`,
					[
						porterId,
						cert.type,
						cert.name,
						cert.certificateNumber ?? null,
						cert.issuedBy,
						cert.issueDaysAgo ?? null,
						cert.expiryDaysFromNow,
						cert.fileUrl,
						cert.status,
						cert.rejectionReason ?? null,
						isVerified || isRejected ? adminId : null,
						isVerified || isRejected,
					]
				);
			}
		}

		if (fixture.profile) {
			await dataSource.query(
				`INSERT INTO "porter_verifications" (porter_id, status, submitted_at, reviewed_at)
				 VALUES ($1, 'approved', now(), now())
				 ON CONFLICT (porter_id) DO UPDATE SET
					status = 'approved',
					reviewed_at = COALESCE("porter_verifications".reviewed_at, now()),
					rejection_reason = NULL`,
				[porterId]
			);
		}

		if (fixture.skills && fixture.skills.length > 0) {
			await dataSource.query(
				`INSERT INTO "porter_level_evidence" (porter_id, skills, version)
				 VALUES ($1, $2, 1)
				 ON CONFLICT (porter_id) DO UPDATE SET
					skills = EXCLUDED.skills,
					version = "porter_level_evidence".version + 1,
					updated_at = NOW()`,
				[porterId, fixture.skills]
			);
		}

		if (fixture.qualification) {
			for (const routeName of fixture.qualification.routeNames) {
				const routeId = routeIds[routeName];
				if (!routeId) {
					throw new Error(`[seed:dev-trips] Missing Route for Porter qualification: ${routeName}`);
				}
				await dataSource.query(
					`INSERT INTO "porter_route_qualifications" (
						porter_id, route_id, proficiency, times_led, verified_by, verified_at
					) VALUES ($1, $2, $3, $4, $5, NOW())
					ON CONFLICT (porter_id, route_id) DO NOTHING`,
					[
						porterId,
						routeId,
						fixture.qualification.proficiency,
						fixture.qualification.timesLed,
						adminId,
					]
				);
			}
		}

		if (fixture.conflictingTripTitle) {
			const tripRows: Array<{ id: string }> = await dataSource.query(
				'SELECT "id" FROM "trips" WHERE "title" = $1',
				[fixture.conflictingTripTitle]
			);
			const tripId = tripRows[0]?.id;
			if (!tripId) {
				// No step creates this Trip any more; skip only this assignment instead of
				// throwing, which aborted the rest of seedDevTrips (health profiles, booking
				// members, group bookings with equipment).
				console.warn(
					`[seed:dev-trips] Skipped Porter conflict assignment: no Trip titled ${fixture.conflictingTripTitle}`
				);
			} else {
				await dataSource.query(
					`INSERT INTO "trip_porters" (trip_id, porter_id, status)
					 VALUES ($1, $2, 'assigned')
					 ON CONFLICT (trip_id, porter_id) DO UPDATE SET status = 'assigned'`,
					[tripId, porterId]
				);
			}
		}

		// Seed completed led trips for expert-lead (Nguyễn Minh Sơn) so "Lịch sử chuyến đã dẫn" and Host assignment views have data
		if (fixture.key === "expert-lead") {
			const completedTripRows: Array<{ id: string; host_id: string }> = await dataSource.query(
				`SELECT id, host_id FROM trips WHERE status = 'completed' AND title IN (
					'Sơn Trà – Bình minh trên đỉnh Bàn Cờ',
					'Sơn Trà – Dạo bước dưới tán rừng',
					'Trekking Sơn Trà Hoàn Thành - Demo Khiếu Nại',
					'Chèo SUP Hồ Hòa Trung - Đang giữ 72h',
					'Chèo kayak sông Cu Đê – Hòa Bắc'
				) LIMIT 5`
			);

			for (const cTrip of completedTripRows) {
				await dataSource.query(
					`INSERT INTO "trip_porters" (trip_id, porter_id, status)
					 VALUES ($1, $2, 'assigned')
					 ON CONFLICT (trip_id, porter_id) DO UPDATE SET status = 'assigned'`,
					[cTrip.id, porterId]
				);

				await dataSource.query(
					`INSERT INTO "porter_requests" (
						id, trip_id, porter_id, requested_by, requested_role, status, note, expires_at, responded_at, created_at, updated_at
					) VALUES (
						gen_random_uuid(), $1, $2, $3, 'lead', 'accepted',
						'Phụ trách trưởng đoàn dẫn đường và an toàn cho chuyến đi.',
						NOW() + interval '2 days',
						NOW() - interval '5 days',
						NOW() - interval '7 days',
						NOW() - interval '5 days'
					) ON CONFLICT (id) DO NOTHING`,
					[cTrip.id, porterId, cTrip.host_id]
				);
			}
		}
	}
}

// --------------------------------------------------------------------------
// Helper: Seed Camper Health Profiles & Emergency Contacts
// --------------------------------------------------------------------------
interface SeedCamperHealthFixture {
	email: string;
	required: boolean;
	bloodType: string;
	physicalFitnessLevel: string;
	comfortableDistanceKm: number;
	comfortableWalkingMinutes: number;
	activityNotes: string;
	emergencyNotes: string;
	medicalConditions: Array<{
		id: string;
		name: string;
		medication: string;
	}>;
}

export const CAMPER_HEALTH_PROFILE_SEEDS: SeedCamperHealthFixture[] = [
	{
		email: "camper@ctms.local",
		required: true,
		bloodType: "O+",
		physicalFitnessLevel: "INTERMEDIATE",
		comfortableDistanceKm: 8,
		comfortableWalkingMinutes: 180,
		activityNotes:
			"Tôi hay hụt hơi khi leo dốc dài, nhất là những buổi sáng trời lạnh. Có lúc tôi phải dừng nghỉ vài phút mới đi tiếp được.",
		emergencyNotes: "Có tiền sử hạ đường huyết nhẹ khi vận động cường độ cao liên tục",
		medicalConditions: [
			{
				id: "00000000-0000-4000-8000-000000000501",
				name: "Hen phế quản nhẹ khi gặp không khí lạnh",
				medication: "Thuốc xịt Ventolin (Salbutamol 100mcg)",
			},
		],
	},
	{
		email: "camper2@ctms.local",
		required: false,
		bloodType: "A+",
		physicalFitnessLevel: "INTERMEDIATE",
		comfortableDistanceKm: 7,
		comfortableWalkingMinutes: 160,
		activityNotes:
			"Tôi hay hụt hơi và tức ngực nhẹ khi leo dốc dài vào sáng sớm trời lạnh, thường cần nghỉ ngắn vài phút mới đi tiếp được.",
		emergencyNotes:
			"Có tiền sử hạ đường huyết nhẹ khi vận động kéo dài, luôn mang theo kẹo ngọt và nước điện giải",
		medicalConditions: [
			{
				id: "00000000-0000-4000-8000-000000000502",
				name: "Hen phế quản nhẹ khi vận động gắng sức và trời lạnh",
				medication: "Thuốc xịt Ventolin (Salbutamol 100mcg)",
			},
		],
	},
];

/** Populate seeded local camper accounts without replacing health notes entered through the app. */
export async function seedCamperHealthProfile(ds: DataSource = dataSource): Promise<void> {
	if (process.env.NODE_ENV === "production") {
		throw new Error("Health profile seed is development-only");
	}
	if (!ds.isInitialized) await ds.initialize();
	const seededEmails: string[] = [];
	await ds.transaction(async (manager) => {
		for (const fixture of CAMPER_HEALTH_PROFILE_SEEDS) {
			const [camper]: Array<{ id: string }> = await manager.query(
				"SELECT id FROM users WHERE email = $1 AND role = 'camper' AND status = 'active'",
				[fixture.email]
			);
			if (!camper) {
				if (fixture.required) {
					throw new Error(`Không tìm thấy tài khoản ${fixture.email} đang hoạt động.`);
				}
				continue;
			}
			const activity = JSON.stringify({
				comfortableDistanceKm: fixture.comfortableDistanceKm,
				comfortableWalkingMinutes: fixture.comfortableWalkingMinutes,
				activityNotes: fixture.activityNotes,
				confirmedAt: new Date().toISOString(),
			});
			const medicalConditions = JSON.stringify(fixture.medicalConditions);
			await manager.query(
				`INSERT INTO health_profiles
				 (user_id, blood_type, physical_fitness_level, activity_profile,
				  emergency_notes, medical_conditions,
				  is_consent_granted, consent_granted_at)
				 VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb, true, now())
				 ON CONFLICT (user_id) DO UPDATE SET
				 blood_type = EXCLUDED.blood_type,
				 physical_fitness_level = EXCLUDED.physical_fitness_level,
				 activity_profile = EXCLUDED.activity_profile,
				 emergency_notes = EXCLUDED.emergency_notes,
				 medical_conditions = EXCLUDED.medical_conditions,
				 version = health_profiles.version + 1, updated_at = now()
				 WHERE health_profiles.activity_profile IS NULL
				 AND health_profiles.blood_type = 'UNKNOWN'
				 AND health_profiles.physical_fitness_level = 'BEGINNER'
				 AND health_profiles.dietary_restrictions IS NULL
				 AND health_profiles.emergency_notes IS NULL
				 AND health_profiles.allergies = '[]'::jsonb
				 AND health_profiles.medical_conditions = '[]'::jsonb`,
				[
					camper.id,
					fixture.bloodType,
					fixture.physicalFitnessLevel,
					activity,
					fixture.emergencyNotes,
					medicalConditions,
				]
			);
			// Supply only missing activity facts and default chronic condition, retaining existing edits.
			await manager.query(
				`UPDATE health_profiles SET
				 activity_profile = CASE
				   WHEN activity_profile IS NULL THEN $2::jsonb
				   WHEN NULLIF(btrim(activity_profile->>'activityNotes'), '') IS NULL
				     THEN jsonb_set(activity_profile, '{activityNotes}', $2::jsonb->'activityNotes')
				   ELSE activity_profile
				 END,
				 medical_conditions = CASE
				   WHEN medical_conditions IS NULL OR medical_conditions = '[]'::jsonb THEN $3::jsonb
				   ELSE medical_conditions
				 END,
				 version = version + 1, updated_at = now()
				 WHERE user_id = $1
				 AND (NULLIF(btrim(activity_profile->>'activityNotes'), '') IS NULL
				   OR medical_conditions IS NULL OR medical_conditions = '[]'::jsonb)`,
				[camper.id, activity, medicalConditions]
			);
			seededEmails.push(fixture.email);
		}
	});
	console.log(`Đã bổ sung hồ sơ sức khỏe cho ${seededEmails.join(", ")}.`);
}

async function seedCamperHealthAndContacts(): Promise<void> {
	console.log("[seed:dev-trips] Seeding Camper health profiles & emergency contacts...");
	const camperRows: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "users" WHERE "email" = $1',
		["camper@ctms.local"]
	);
	if (camperRows.length === 0) return;
	const camperId = camperRows[0].id;

	// Camper basic profile information (DOB, address, gender)
	await dataSource.query(
		`UPDATE "users"
		 SET "date_of_birth" = '1998-10-20',
		     "address" = 'Số 123 Nguyễn Văn Linh, Phường Hải Châu, TP. Đà Nẵng',
		     "gender" = 'male'
		 WHERE "id" = $1`,
		[camperId]
	);

	// Emergency contact
	await dataSource.query('DELETE FROM "emergency_contacts" WHERE "user_id" = $1', [camperId]);
	await dataSource.query(
		`INSERT INTO "emergency_contacts" (user_id, name, relationship, phone, email)
		 VALUES ($1, 'Nguyễn Văn Hùng', 'Bố', '0912345678', 'hung.nguyen@gmail.com')`,
		[camperId]
	);

	// Secondary Camper profile & emergency contact (preserve existing edits if already set)
	const camper2Rows: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "users" WHERE "email" = $1',
		["camper2@ctms.local"]
	);
	if (camper2Rows.length > 0) {
		const camper2Id = camper2Rows[0].id;
		await dataSource.query(
			`UPDATE "users"
			 SET "date_of_birth" = COALESCE("date_of_birth", '1999-05-14'),
			     "address" = COALESCE("address", 'Số 48 Võ Nguyên Giáp, Phường Mỹ An, Quận Ngũ Hành Sơn, TP. Đà Nẵng'),
			     "gender" = COALESCE("gender", 'male')
			 WHERE "id" = $1`,
			[camper2Id]
		);
		const existingCamper2Contacts: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "emergency_contacts" WHERE "user_id" = $1 LIMIT 1',
			[camper2Id]
		);
		if (existingCamper2Contacts.length === 0) {
			await dataSource.query(
				`INSERT INTO "emergency_contacts" (user_id, name, relationship, phone, email)
				 VALUES ($1, 'Phạm Văn Bình', 'Bố', '0913456789', 'binh.pham@gmail.com')`,
				[camper2Id]
			);
		}
	}

	await seedCamperHealthProfile(dataSource);
}

interface SeedCamperTripPreferenceFixture {
	email: string;
	tripTypes: string[];
	difficulties: string[];
	regions: string[];
	minPrice: number;
	maxPrice: number;
	campingExperienceYears: number;
	trekkingExperienceDetails: string;
}

const CAMPER_TRIP_PREFERENCE_SEEDS: SeedCamperTripPreferenceFixture[] = [
	{
		email: "camper@ctms.local",
		tripTypes: ["overnight"],
		difficulties: ["moderate", "hard"],
		regions: ["ba_na_hoa_vang", "son_tra"],
		minPrice: 500000,
		maxPrice: 2500000,
		campingExperienceYears: 3,
		trekkingExperienceDetails:
			"Đã trekking bán đảo Sơn Trà, đèo Hải Vân và cắm trại qua đêm ở Bà Nà hai lần.",
	},
	{
		email: "camper2@ctms.local",
		tripTypes: ["overnight"],
		difficulties: ["moderate", "hard"],
		regions: ["ba_na_hoa_vang", "son_tra"],
		minPrice: 500000,
		maxPrice: 2500000,
		campingExperienceYears: 2,
		trekkingExperienceDetails:
			"Đã trekking bán đảo Sơn Trà, đèo Hải Vân và cắm trại qua đêm ở Hòa Bắc.",
	},
];

/**
 * CTMS-106. Trip preferences and camping/trekking experience for seeded Campers so "Gợi ý cho bạn"
 * ranks by preferences and profile experience. Existing preferences are kept: a Camper's own choice wins.
 */
export async function seedCamperTripPreferences(ds: DataSource = dataSource): Promise<void> {
	for (const fixture of CAMPER_TRIP_PREFERENCE_SEEDS) {
		const [camper]: Array<{ id: string }> = await ds.query(
			'SELECT "id" FROM "users" WHERE "email" = $1',
			[fixture.email]
		);
		if (!camper) continue;
		await ds.query(
			`INSERT INTO "camper_trip_preferences"
				("user_id", "trip_types", "difficulties", "regions", "min_price", "max_price")
			 VALUES ($1, $2::text[], $3::text[], $4::text[], $5, $6)
			 ON CONFLICT ("user_id") DO NOTHING`,
			[
				camper.id,
				fixture.tripTypes,
				fixture.difficulties,
				fixture.regions,
				fixture.minPrice,
				fixture.maxPrice,
			]
		);
		// Profile experience, only where the Camper has not written their own.
		await ds.query(
			`UPDATE "users" SET
				"camping_experience_years" = COALESCE("camping_experience_years", $2),
				"trekking_experience_details" = COALESCE("trekking_experience_details", $3)
			 WHERE "id" = $1`,
			[camper.id, fixture.campingExperienceYears, fixture.trekkingExperienceDetails]
		);
	}
}

/**
 * CTMS-106. Additive published Da Nang Trips spanning easy/moderate/overnight/expert effort tiers
 * so the main Camper (camper@ctms.local) can verify health-based ranking, overnight daily averages,
 * and health-fit badges without creating extra accounts or overwriting operational history.
 */
export async function seedHealthRecommendationTrips(ds: DataSource = dataSource): Promise<void> {
	if (process.env.NODE_ENV === "production") {
		throw new Error("Health recommendation seed is development-only");
	}
	if (!ds.isInitialized) await ds.initialize();
	await ds.transaction(async (manager) => {
		const [host]: Array<{ id: string }> = await manager.query(
			"SELECT id FROM users WHERE email = $1 AND role = 'host' AND status = 'active'",
			["host@ctms.local"]
		);
		if (!host) throw new Error("Cần có tài khoản host@ctms.local đang hoạt động.");

		const [rule]: Array<{ id: string }> = await manager.query(
			'SELECT "id" FROM "weather_risk_rules" ORDER BY "created_at" DESC LIMIT 1'
		);
		const ruleVersionId = rule?.id ?? null;

		const fixtures = [
			{
				key: "son-tra-bai-but",
				routeName: "Đường mòn ven biển Bãi Bụt – Sơn Trà",
				routeDescription:
					"Tuyến đường mòn ven biển dễ đi quanh khu vực Bãi Bụt, bóng cây mát và độ dốc nhẹ.",
				routeGeom:
					"SRID=4326;LINESTRING(108.260244 16.102319, 108.261285 16.102444, 108.261935 16.10245, 108.2625 16.102407, 108.263077 16.102345, 108.263816 16.102264, 108.264442 16.102194, 108.265202 16.101556, 108.265731 16.100625, 108.266582 16.098856, 108.267272 16.097886, 108.267774 16.097275, 108.268267 16.096903, 108.269256 16.097728, 108.269468 16.098514, 108.269448 16.100152, 108.269524 16.100787, 108.270077 16.101146, 108.270817 16.101117, 108.27148 16.100561, 108.273103 16.100011, 108.273687 16.09988, 108.274416 16.100363, 108.274935 16.100847, 108.275468 16.101039, 108.275739 16.10013, 108.275731 16.099512, 108.276055 16.098747)",
				meetingPoint: "SRID=4326;POINT(108.260244 16.102319)",
				lengthMeters: 4500,
				difficulty: "easy",
				durationMinutes: 120,
				tripTitle: "Dạo bộ rừng ven biển Bãi Bụt – Sơn Trà",
				tripDescription:
					"Đi bộ nhẹ nhàng qua tán rừng ven biển Bãi Bụt, dừng ngắm vịnh Đà Nẵng và thư giãn bên bãi đá tự nhiên.",
				coverImageUrl: DA_NANG_PHOTOS.sonTraCoast,
				tripType: TripType.DAY_TRIP,
				durationNights: 0,
				startDaysFromNow: 9,
				durationHours: 6,
				capacityMin: 4,
				capacityMax: 16,
				seatsTaken: 4,
				pricePerPerson: 490000,
				itinerarySummary:
					"07:00 tập trung gần Bãi Bụt, 07:30 đi bộ ven rừng Sơn Trà, 10:30 nghỉ chân ngắm biển, 13:00 kết thúc.",
			},
			{
				key: "ba-na-suon-rung-thong",
				routeName: "Sườn rừng thông Bà Nà – Suối Mơ",
				routeDescription:
					"Cung đường kết hợp đi bộ qua rừng thông và bãi trại ven suối trên sườn Bà Nà.",
				routeGeom:
					"SRID=4326;LINESTRING(108.050448 16.012581, 108.050233 16.013067, 108.049755 16.013154, 108.049262 16.013034, 108.048597 16.013287, 108.047882 16.013673, 108.047408 16.013603, 108.046714 16.01343, 108.045451 16.012761, 108.04484 16.01245, 108.044347 16.012009, 108.04375 16.011851, 108.043109 16.012058, 108.042661 16.012236, 108.041679 16.012196, 108.041147 16.012093, 108.040732 16.011694, 108.040106 16.011339, 108.039161 16.011003, 108.039598 16.010678, 108.040097 16.010482, 108.039674 16.010124, 108.03919 16.010147, 108.038933 16.00977, 108.039275 16.009429, 108.038965 16.008963)",
				meetingPoint: "SRID=4326;POINT(108.050448 16.012581)",
				lengthMeters: 11000,
				difficulty: "moderate",
				durationMinutes: 280,
				tripTitle: "Cắm trại đón bình minh trên sườn Bà Nà",
				tripDescription:
					"Cắm trại qua đêm giữa rừng thông sườn Bà Nà, săn mây và đón bình minh buổi sớm cùng nhóm nhỏ.",
				coverImageUrl: DA_NANG_PHOTOS.baNaClouds,
				tripType: TripType.OVERNIGHT,
				durationNights: 1,
				startDaysFromNow: 12,
				durationHours: 28,
				capacityMin: 4,
				capacityMax: 14,
				seatsTaken: 3,
				pricePerPerson: 1350000,
				itinerarySummary:
					"Ngày 1: 13:00 xuất phát lên bãi trại, dựng lều và ăn tối. Ngày 2: 05:30 đón bình minh, 11:00 xuống núi.",
			},
			{
				key: "hoa-bac-thuong-nguon",
				routeName: "Tuyến suối thượng nguồn Hòa Bắc",
				routeDescription:
					"Đường mòn xuyên rừng dọc khe suối thượng nguồn Hòa Bắc, quãng đường dài với nhiều đoạn lội suối.",
				routeGeom:
					"SRID=4326;LINESTRING(108.021434 16.132917, 108.019462 16.132396, 108.018663 16.131629, 108.019015 16.130662, 108.019112 16.129566, 108.019065 16.128499, 108.018691 16.12726, 108.016617 16.127091, 108.015174 16.127155, 108.014054 16.127195, 108.013383 16.126294, 108.012784 16.125313, 108.012051 16.124497, 108.010753 16.124357, 108.009601 16.124118, 108.008004 16.123968, 108.006732 16.123807, 108.005716 16.123693, 108.004674 16.123994, 108.003656 16.123766, 108.002786 16.12318, 108.001915 16.122454, 108.000739 16.122263, 107.999821 16.121666, 107.998708 16.121308, 107.997687 16.121388, 107.996217 16.121068, 107.995124 16.120989, 107.994017 16.12099, 107.992893 16.120851, 107.991404 16.120711, 107.990358 16.120464, 107.988963 16.120426, 107.987371 16.120455, 107.985531 16.120083, 107.9845 16.120474)",
				meetingPoint: "SRID=4326;POINT(108.021434 16.132917)",
				lengthMeters: 12500,
				difficulty: "moderate",
				durationMinutes: 290,
				tripTitle: "Vượt suối khám phá rừng sâu Hòa Bắc",
				tripDescription:
					"Hành trình đi bộ đường dài dọc khe suối thượng nguồn Hòa Bắc, xuyên qua rừng tự nhiên và dừng nghỉ ven thác.",
				coverImageUrl: DA_NANG_PHOTOS.cuDe,
				tripType: TripType.DAY_TRIP,
				durationNights: 0,
				startDaysFromNow: 15,
				durationHours: 9,
				capacityMin: 4,
				capacityMax: 12,
				seatsTaken: 2,
				pricePerPerson: 790000,
				itinerarySummary:
					"06:30 tập trung cầu Phò Nam, 07:00 băng rừng theo khe suối, 12:00 nghỉ trưa ven thác, 15:30 quay về.",
			},
			{
				key: "nui-chua-song-lung",
				routeName: "Sống lưng núi Chúa – Đỉnh Tây Bắc",
				routeDescription:
					"Tuyến leo dốc dài và gắt dọc sống lưng núi Chúa, nhiều đoạn đá trơn và chênh cao lớn.",
				routeGeom:
					"SRID=4326;LINESTRING(108.013453 16.000729, 108.013475 15.999555, 108.014143 15.998784, 108.014503 15.997919, 108.013631 15.998457, 108.012361 15.998433, 108.011373 15.998867, 108.011026 15.999772, 108.010107 15.999524, 108.009784 15.998557, 108.008931 15.998008, 108.00802 15.997711, 108.007279 15.997003, 108.006325 15.996939, 108.005323 15.996582, 108.004201 15.996716, 108.003096 15.99684, 108.001713 15.996429, 108.000517 15.996175, 107.999367 15.996552, 107.998299 15.996833, 107.997152 15.997296, 107.996283 15.997755, 107.995413 15.998434, 107.994976 15.999375, 107.994816 15.998459, 107.993715 15.998271, 107.993334 15.997438, 107.992913 15.99642, 107.992908 15.995368, 107.991677 15.995376, 107.990797 15.995995)",
				meetingPoint: "SRID=4326;POINT(108.013453 16.000729)",
				lengthMeters: 18000,
				difficulty: "expert",
				durationMinutes: 480,
				tripTitle: "Chinh phục sống lưng núi Chúa – Hòa Vang",
				tripDescription:
					"Cung đường dốc liên tục dọc sống lưng núi Chúa với địa hình đá và nhiều đoạn leo kéo dài dành cho người giàu kinh nghiệm.",
				coverImageUrl: DA_NANG_PHOTOS.baNa,
				tripType: TripType.DAY_TRIP,
				durationNights: 0,
				startDaysFromNow: 18,
				durationHours: 11,
				capacityMin: 4,
				capacityMax: 10,
				seatsTaken: 2,
				pricePerPerson: 1850000,
				itinerarySummary:
					"05:30 xuất phát chân núi Chúa, vượt 3 chặng dốc sống lưng, 12:00 chạm đỉnh, 16:30 về điểm tập kết.",
			},
		];

		for (const item of fixtures) {
			const routeId = porterLifecycleFixtureId(`ctms-106-health-rec:route:${item.key}`);
			const tripId = porterLifecycleFixtureId(`ctms-106-health-rec:trip:${item.key}`);
			const startsAt = new Date();
			startsAt.setDate(startsAt.getDate() + item.startDaysFromNow);
			startsAt.setHours(7, 0, 0, 0);
			const endsAt = new Date(startsAt.getTime() + item.durationHours * 3_600_000);
			const meetingAt = new Date(startsAt.getTime() - 30 * 60_000);
			const bookingDeadline = new Date(startsAt.getTime() - 48 * 3_600_000);

			await manager.query(
				`INSERT INTO "trekking_routes"
				 (id, host_id, name, description, route_geom, length_meters, difficulty, expected_duration_minutes, status)
				 VALUES ($1::uuid, $2::uuid, $3, $4, ST_GeogFromText($5), $6, $7, $8, 'active')
				 ON CONFLICT (id) DO UPDATE SET
				   name = EXCLUDED.name,
				   route_geom = EXCLUDED.route_geom,
				   length_meters = EXCLUDED.length_meters,
				   difficulty = EXCLUDED.difficulty,
				   expected_duration_minutes = EXCLUDED.expected_duration_minutes,
				   status = 'active',
				   updated_at = NOW()`,
				[
					routeId,
					host.id,
					item.routeName,
					item.routeDescription,
					item.routeGeom,
					item.lengthMeters,
					item.difficulty,
					item.durationMinutes,
				]
			);

			if (ruleVersionId) {
				const existingWeather: Array<{ id: string }> = await manager.query(
					'SELECT "id" FROM "weather_risk_assessments" WHERE "route_id" = $1::uuid LIMIT 1',
					[routeId]
				);
				if (existingWeather.length === 0) {
					const [snapshot]: Array<{ id: string }> = await manager.query(
						`INSERT INTO "weather_snapshots"
						 (route_id, status, observed_at, rainfall_mm, wind_kph, temperature_c, visibility_m, thunderstorm)
						 VALUES ($1::uuid, 'success', NOW(), 0, 12, 24, 10000, false)
						 RETURNING id`,
						[routeId]
					);
					await manager.query(
						`INSERT INTO "weather_risk_assessments"
						 (route_id, snapshot_id, rule_version_id, risk_level, composite_score, criteria_scores, created_by)
						 VALUES ($1::uuid, $2::uuid, $3::uuid, 'green', 0.15, $4::jsonb, $5::uuid)`,
						[
							routeId,
							snapshot.id,
							ruleVersionId,
							JSON.stringify({
								rainfall: { value: 0, level: "green", weight: 0.3, score: 0 },
								wind: { value: 12, level: "green", weight: 0.25, score: 0 },
								temperature: { value: 24, level: "green", weight: 0.15, score: 0 },
								visibility: { value: 10000, level: "green", weight: 0.15, score: 0 },
								thunderstorm: { value: false, level: "green", weight: 0.15, score: 0 },
							}),
							host.id,
						]
					);
				}
			}

			await manager.query(
				`INSERT INTO "trips" (
					id, host_id, route_id, title, description, cover_image_url,
					trip_type, duration_nights, starts_at, ends_at,
					meeting_point, meeting_at, booking_deadline,
					capacity_min, capacity_max, seats_taken, price_per_person,
					itinerary, cancellation_policy, status
				) VALUES (
					$1::uuid, $2::uuid, $3::uuid, $4, $5, $6,
					$7, $8, $9, $10,
					ST_GeogFromText($11), $12, $13,
					$14, $15, $16, $17,
					$18::jsonb, $19::jsonb, 'published'
				)
				ON CONFLICT (id) DO NOTHING`,
				[
					tripId,
					host.id,
					routeId,
					item.tripTitle,
					item.tripDescription,
					item.coverImageUrl,
					item.tripType,
					item.durationNights,
					startsAt.toISOString(),
					endsAt.toISOString(),
					item.meetingPoint,
					meetingAt.toISOString(),
					bookingDeadline.toISOString(),
					item.capacityMin,
					item.capacityMax,
					item.seatsTaken,
					item.pricePerPerson,
					JSON.stringify({ summary: item.itinerarySummary }),
					JSON.stringify(DEFAULT_CANCELLATION_POLICY),
				]
			);
		}
	});
	console.log(
		"[seed:health-recommendations] Đã bổ sung 4 chuyến đi Đà Nẵng theo các mức vận động cho luồng gợi ý sức khỏe."
	);
}

// ==========================================================================
// [4/6] WEATHER RISK SCENARIOS (GREEN & RED ROUTES)
// ==========================================================================
export async function seedWeatherRiskScenarios(): Promise<void> {
	if (!dataSource.isInitialized) {
		await dataSource.initialize();
	}
	console.log("[seed:weather-scenarios] Database initialized.");

	try {
		// 1. Host User
		const hostEmail = "host@ctms.local";
		const hostPhone = "0900000002";
		const hostPassword = "Host@123";

		const existingUser: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "users" WHERE "email" = $1 OR "phone" = $2',
			[hostEmail, hostPhone]
		);

		let hostId = "";
		if (existingUser.length > 0) {
			hostId = existingUser[0].id;
		} else {
			const passwordHash = await hash(hostPassword, BCRYPT_COST_FACTOR);
			const insertedUser: Array<{ id: string }> = await dataSource.query(
				`INSERT INTO "users" (email, phone, password_hash, role, status, full_name)
				 VALUES ($1, $2, $3, 'host', 'active', 'Nguyễn Thị Ban Mai')
				 RETURNING id`,
				[hostEmail, hostPhone, passwordHash]
			);
			hostId = insertedUser[0].id;
			await dataSource.query(
				`INSERT INTO "user_roles" (user_id, role) VALUES ($1, 'host') ON CONFLICT DO NOTHING`,
				[hostId]
			);
		}

		// 2. Ensure a weather_risk_rule exists
		const existingRules: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "weather_risk_rules" ORDER BY "created_at" DESC LIMIT 1'
		);
		let ruleVersionId = "";
		if (existingRules.length > 0) {
			ruleVersionId = existingRules[0].id;
		} else {
			const insertedRule: Array<{ id: string }> = await dataSource.query(
				`INSERT INTO "weather_risk_rules" (
					"rainfall_yellow_threshold", "rainfall_red_threshold",
					"wind_yellow_threshold", "wind_red_threshold",
					"temp_low_yellow", "temp_low_red", "temp_high_yellow", "temp_high_red",
					"visibility_yellow_threshold", "visibility_red_threshold",
					"thunderstorm_yellow", "thunderstorm_red",
					"rainfall_weight", "wind_weight", "temperature_weight", "visibility_weight", "thunderstorm_weight",
					"green_max_score", "yellow_max_score",
					"is_active", "created_by"
				) VALUES (
					10.0, 50.0,
					40.0, 70.0,
					5.0, 0.0, 38.0, 42.0,
					5000.0, 1000.0,
					true, true,
					0.30, 0.25, 0.15, 0.15, 0.15,
					0.5, 1.2,
					true, $1
				) RETURNING id`,
				[hostId]
			);
			ruleVersionId = insertedRule[0].id;
		}

		// 3. Scenario 1: GREEN Risk Route (Allowed)
		const greenRouteName = "Đường mòn ven suối Lương";
		const existingGreenRoute: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "trekking_routes" WHERE "host_id" = $1 AND "name" = $2',
			[hostId, greenRouteName]
		);

		let greenRouteId = "";
		if (existingGreenRoute.length > 0) {
			greenRouteId = existingGreenRoute[0].id;
			await dataSource.query(
				'UPDATE "trekking_routes" SET "route_geom" = ST_GeogFromText($2) WHERE "id" = $1',
				[
					greenRouteId,
					"SRID=4326;LINESTRING(108.13305 16.140694, 108.13256 16.141153, 108.131999 16.141506, 108.131274 16.141589, 108.130626 16.141399, 108.129953 16.141335, 108.129744 16.141954, 108.129354 16.14248, 108.13002 16.142649, 108.13045 16.142143, 108.131435 16.142316, 108.132495 16.142062, 108.133294 16.141948, 108.134279 16.141986, 108.13493 16.14222, 108.134724 16.142955, 108.134044 16.142796, 108.133339 16.142884, 108.132498 16.143111, 108.131621 16.143661, 108.131599 16.144541, 108.131428 16.145206, 108.130527 16.144909, 108.129763 16.1447, 108.129321 16.144141, 108.128803 16.143571, 108.128105 16.143927, 108.126382 16.143837, 108.125666 16.14387, 108.124695 16.144099, 108.124559 16.144808, 108.124422 16.145493, 108.123759 16.145601, 108.123206 16.145968, 108.1231 16.146383)",
				]
			);
		} else {
			const res: Array<{ id: string }> = await dataSource.query(
				`INSERT INTO "trekking_routes" (host_id, name, description, route_geom, length_meters, difficulty, expected_duration_minutes, status)
				 VALUES ($1, $2, 'Đường đi ven suối Lương dưới chân đèo Hải Vân, qua các bãi đá và rừng cây râm mát.', ST_GeogFromText('SRID=4326;LINESTRING(108.13305 16.140694, 108.13256 16.141153, 108.131999 16.141506, 108.131274 16.141589, 108.130626 16.141399, 108.129953 16.141335, 108.129744 16.141954, 108.129354 16.14248, 108.13002 16.142649, 108.13045 16.142143, 108.131435 16.142316, 108.132495 16.142062, 108.133294 16.141948, 108.134279 16.141986, 108.13493 16.14222, 108.134724 16.142955, 108.134044 16.142796, 108.133339 16.142884, 108.132498 16.143111, 108.131621 16.143661, 108.131599 16.144541, 108.131428 16.145206, 108.130527 16.144909, 108.129763 16.1447, 108.129321 16.144141, 108.128803 16.143571, 108.128105 16.143927, 108.126382 16.143837, 108.125666 16.14387, 108.124695 16.144099, 108.124559 16.144808, 108.124422 16.145493, 108.123759 16.145601, 108.123206 16.145968, 108.1231 16.146383)'), 2000, 'easy', 120, 'active')
				 RETURNING id`,
				[hostId, greenRouteName]
			);
			greenRouteId = res[0].id;
		}

		// Insert Snapshot & Assessment for Green
		const greenSnapshot: Array<{ id: string }> = await dataSource.query(
			`INSERT INTO "weather_snapshots" (route_id, status, observed_at, rainfall_mm, wind_kph, temperature_c, visibility_m, thunderstorm)
			 VALUES ($1, 'success', NOW(), 0, 10, 24, 10000, false)
			 RETURNING id`,
			[greenRouteId]
		);
		await dataSource.query(
			`INSERT INTO "weather_risk_assessments" (route_id, snapshot_id, rule_version_id, risk_level, composite_score, criteria_scores, created_by)
			 VALUES ($1, $2, $3, 'green', 0.00, $4, $5)`,
			[
				greenRouteId,
				greenSnapshot[0].id,
				ruleVersionId,
				JSON.stringify({
					rainfall: { value: 0, level: "green", weight: 0.3, score: 0 },
					wind: { value: 10, level: "green", weight: 0.25, score: 0 },
					temperature: { value: 24, level: "green", weight: 0.15, score: 0 },
					visibility: { value: 10000, level: "green", weight: 0.15, score: 0 },
					thunderstorm: {
						value: false,
						level: "green",
						weight: 0.15,
						score: 0,
					},
				}),
				hostId,
			]
		);

		// 4. Scenario 2: RED Risk Route (Blocked)
		const redRouteName = "Đường rừng Nam Hải Vân";
		const existingRedRoute: Array<{ id: string }> = await dataSource.query(
			'SELECT "id" FROM "trekking_routes" WHERE "host_id" = $1 AND "name" = $2',
			[hostId, redRouteName]
		);

		let redRouteId = "";
		if (existingRedRoute.length > 0) {
			redRouteId = existingRedRoute[0].id;
			await dataSource.query(
				'UPDATE "trekking_routes" SET "route_geom" = ST_GeogFromText($2) WHERE "id" = $1',
				[
					redRouteId,
					"SRID=4326;LINESTRING(108.129637 16.169717, 108.130387 16.170048, 108.130456 16.169309, 108.130144 16.168565, 108.1296 16.168034, 108.128929 16.167606, 108.128208 16.167879, 108.127564 16.168304, 108.126821 16.168091, 108.126258 16.168916, 108.12692 16.169654, 108.127742 16.169871, 108.128449 16.170232, 108.128891 16.171039, 108.129514 16.171993, 108.129868 16.173029, 108.129817 16.173777, 108.12967 16.174697, 108.129648 16.175535, 108.129994 16.176519, 108.130395 16.17724, 108.130037 16.178071, 108.129652 16.178714, 108.130444 16.179404, 108.130992 16.180047, 108.130988 16.180881, 108.131212 16.181849, 108.131326 16.182812, 108.131545 16.183557, 108.131463 16.184478, 108.131477 16.18528, 108.131883 16.185978, 108.133295 16.186468, 108.134185 16.186268, 108.135094 16.185684)",
				]
			);
		} else {
			const res: Array<{ id: string }> = await dataSource.query(
				`INSERT INTO "trekking_routes" (host_id, name, description, route_geom, length_meters, difficulty, expected_duration_minutes, status)
				 VALUES ($1, $2, 'Đường mòn rừng Nam Hải Vân qua các sườn dốc hướng ra biển, cần theo dõi thời tiết trước khi khởi hành.', ST_GeogFromText('SRID=4326;LINESTRING(108.129637 16.169717, 108.130387 16.170048, 108.130456 16.169309, 108.130144 16.168565, 108.1296 16.168034, 108.128929 16.167606, 108.128208 16.167879, 108.127564 16.168304, 108.126821 16.168091, 108.126258 16.168916, 108.12692 16.169654, 108.127742 16.169871, 108.128449 16.170232, 108.128891 16.171039, 108.129514 16.171993, 108.129868 16.173029, 108.129817 16.173777, 108.12967 16.174697, 108.129648 16.175535, 108.129994 16.176519, 108.130395 16.17724, 108.130037 16.178071, 108.129652 16.178714, 108.130444 16.179404, 108.130992 16.180047, 108.130988 16.180881, 108.131212 16.181849, 108.131326 16.182812, 108.131545 16.183557, 108.131463 16.184478, 108.131477 16.18528, 108.131883 16.185978, 108.133295 16.186468, 108.134185 16.186268, 108.135094 16.185684)'), 3500, 'hard', 240, 'active')
				 RETURNING id`,
				[hostId, redRouteName]
			);
			redRouteId = res[0].id;
		}

		// Insert Snapshot & Assessment for Red
		const redSnapshot: Array<{ id: string }> = await dataSource.query(
			`INSERT INTO "weather_snapshots" (route_id, status, observed_at, rainfall_mm, wind_kph, temperature_c, visibility_m, thunderstorm)
			 VALUES ($1, 'success', NOW(), 85.5, 75.0, 4.0, 500, true)
			 RETURNING id`,
			[redRouteId]
		);
		await dataSource.query(
			`INSERT INTO "weather_risk_assessments" (route_id, snapshot_id, rule_version_id, risk_level, composite_score, criteria_scores, created_by)
			 VALUES ($1, $2, $3, 'red', 1.50, $4, $5)`,
			[
				redRouteId,
				redSnapshot[0].id,
				ruleVersionId,
				JSON.stringify({
					rainfall: { value: 85.5, level: "red", weight: 0.3, score: 2 },
					wind: { value: 75.0, level: "red", weight: 0.25, score: 2 },
					temperature: { value: 4.0, level: "red", weight: 0.15, score: 2 },
					visibility: { value: 500, level: "red", weight: 0.15, score: 2 },
					thunderstorm: { value: true, level: "red", weight: 0.15, score: 2 },
				}),
				hostId,
			]
		);

		// Seed Weather Advice (LLM advice text & actionable recommendations)
		await seedWeatherAdvice(hostId);

		console.log("\n========================================================");
		console.log(" [seed:weather-scenarios] SUCCESS!");
		console.log(" - Host Login: host@ctms.local / Host@123");
		console.log(` - Scenario 1 (Green / Allowed Route ID): ${greenRouteId}`);
		console.log(` - Scenario 2 (Red / Blocked Route ID): ${redRouteId}`);
		console.log("========================================================\n");
	} catch (error) {
		console.error("[seed:weather-scenarios] Error seeding data:", error);
		throw error;
	}
}

// --------------------------------------------------------------------------
// Helper: Seed Weather Advice for Assessments (weather_advice table)
// --------------------------------------------------------------------------
async function seedWeatherAdvice(hostId: string): Promise<void> {
	console.log("[seed:weather-scenarios] Seeding weather advice for assessments...");
	const assessments: Array<{ id: string; risk_level: string }> = await dataSource.query(`
		SELECT "id", "risk_level" FROM "weather_risk_assessments" ORDER BY "created_at" DESC
	`);

	for (const a of assessments) {
		const isRed = a.risk_level === "red";
		const adviceText = isRed
			? "CẢNH BÁO NGUY HIỂM: Tuyến đường chịu ảnh hưởng áp thấp nhiệt đới gây mưa dông lớn và gió giật mạnh cấp 8. Tầm nhìn giảm dưới 500m, nguy cơ sạt lở đất và lũ quét rất cao. Đề nghị tạm hoãn mọi hoạt động xuất phát."
			: "Thời tiết rất thuận lợi cho hoạt động dã ngoại và trekking. Trời quang đãng, khô ráo, gió nhẹ 10 km/h và tầm nhìn xa trên 10km. Đủ điều kiện an toàn tuyệt đối để khởi hành.";
		const actions = isRed
			? [
					"Tạm ngưng tiếp nhận khách đăng ký mới",
					"Thông báo các đoàn trên tuyến di chuyển về trạm trú ẩn khẩn cấp",
					"Kích hoạt phương án cứu hộ dự phòng",
				]
			: [
					"Khởi hành đúng theo lịch trình quy định",
					"Bổ sung tối thiểu 1.5L nước cho mỗi thành viên",
					"Tuân thủ nghiêm ngặt lộ trình của Porter trưởng",
				];

		await dataSource.query(
			`INSERT INTO "weather_advice" (assessment_id, advice_text, actions, created_by)
			 VALUES ($1, $2, $3::jsonb, $4)
			 ON CONFLICT (assessment_id) DO UPDATE SET
				advice_text = EXCLUDED.advice_text,
				actions = EXCLUDED.actions`,
			[a.id, adviceText, JSON.stringify(actions), hostId]
		);
	}
}

// ==========================================================================
// [5/6] CAMPER REFUND & DISPUTE SCENARIOS
// ==========================================================================
export async function seedCamperRefunds(): Promise<{
	preTripBookingId: string;
	completedBookingId: string;
	alreadyRefundedBookingId: string;
}> {
	if (!dataSource.isInitialized) {
		await dataSource.initialize();
	}
	console.log("[seed:camper-refunds] Database initialized.");

	// 1. Get camper@ctms.local user
	const camperRows = (await dataSource.query('SELECT "id" FROM "users" WHERE "email" = $1', [
		"camper@ctms.local",
	])) as Array<{ id: string }>;
	if (camperRows.length === 0) {
		throw new Error("User camper@ctms.local not found. Please ensure accounts are seeded.");
	}
	const camperId = camperRows[0].id;

	// 2. Get host and route
	const tripRows = (await dataSource.query(
		`SELECT t.id, t.title, t.route_id, t.host_id, t.price_per_person
		 FROM trips t
		 WHERE t.status = 'published' AND t.price_per_person > 0
		 LIMIT 3`
	)) as Array<{
		id: string;
		title: string;
		route_id: string;
		host_id: string;
		price_per_person: string;
	}>;

	if (tripRows.length === 0) {
		throw new Error("Refund seed requires a published trip with a positive price.");
	}

	const trip1 = tripRows[0];
	const trip2Source = tripRows[1] ?? tripRows[0];
	const trip3 = tripRows[2] ?? tripRows[0];

	// Create a completed trip for Scenario 2 (ended 3 hours ago)
	const meetingPoint = { type: "Point", coordinates: [108.2022, 16.0544] };
	const completedTripRows = (await dataSource.query(
		`INSERT INTO "trips" (
			"id", "host_id", "route_id", "title", "description", "trip_type", "duration_nights",
			"starts_at", "ends_at", "meeting_point", "booking_deadline",
			"capacity_min", "capacity_max", "price_per_person", "status", "cancellation_policy"
		 ) VALUES (
			$1, $2, $3, 'Trekking Nam Hải Vân – Khám phá rừng ven biển', 'Chuyến đi vừa hoàn thành cách đây 3 giờ', 'day_trip', 0,
			now() - interval '10 hours', now() - interval '3 hours',
			ST_SetSRID(ST_GeomFromGeoJSON($4), 4326)::geography, now() - interval '1 day',
			1, 10, '850000.00', 'completed',
			$5::jsonb
		 ) ON CONFLICT ("id") DO UPDATE SET "title" = EXCLUDED."title", "status" = 'completed' RETURNING "id"`,
		[
			DEMO_SYNC_TRIP_ID,
			trip2Source.host_id,
			trip2Source.route_id,
			JSON.stringify(meetingPoint),
			JSON.stringify(DEFAULT_CANCELLATION_POLICY),
		]
	)) as Array<{ id: string }>;
	const completedTripId = completedTripRows[0].id;

	// Add waypoints for the completed trip
	await dataSource.query(
		`INSERT INTO "trip_waypoints" ("trip_id", "type", "name", "location", "day_number", "sequence_order")
		 VALUES
		 ($1, 'start', 'Điểm xuất phát', ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)::geography, 1, 1),
		 ($1, 'finish', 'Điểm về đích', ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)::geography, 1, 2)
		 ON CONFLICT ("trip_id", "sequence_order") DO NOTHING`,
		[completedTripId, JSON.stringify(meetingPoint)]
	);

	// SCENARIO 1: Pre-trip cancelled booking with paid charge (Eligible for pre-trip refund)
	const b1Rows = (await dataSource.query(
		`INSERT INTO "bookings" (
			"trip_id", "user_id", "num_people", "status", "payment_status",
			"trip_starts_at_snapshot", "trip_ends_at_snapshot", "base_price", "total_amount",
			"cancelled_at", "cancellation_reason", "cancellation_policy_snapshot"
		 )
		 SELECT "id", $2, 1, 'cancelled', 'paid', "starts_at", "ends_at", $3, $3,
		        now() - interval '2 hours', 'Bận việc gia đình đột xuất', "cancellation_policy"
		 FROM "trips" WHERE "id" = $1
		 RETURNING "id"`,
		[trip1.id, camperId, trip1.price_per_person || "650000.00"]
	)) as Array<{ id: string }>;
	const b1Id = b1Rows[0].id;

	await dataSource.query(
		`INSERT INTO "booking_members" ("booking_id", "user_id", "is_primary", "member_status")
		 VALUES ($1, $2, true, 'registered')`,
		[b1Id, camperId]
	);

	const p1Rows = (await dataSource.query(
		`INSERT INTO "payments" (
			"booking_id", "type", "status", "amount", "idempotency_key", "request_fingerprint", "provider_reference"
		 ) VALUES (
			$1, 'charge', 'succeeded', $2, $3, 'fp-b1', 'PAYOS-DEMO-001'
		 ) RETURNING "id"`,
		[b1Id, trip1.price_per_person || "650000.00", `demo-pay-${b1Id}`]
	)) as Array<{ id: string }>;

	await dataSource.query(
		`INSERT INTO "payment_transactions" ("payment_id", "status") VALUES ($1, 'succeeded')`,
		[p1Rows[0].id]
	);

	// SCENARIO 2: Post-completion completed participation (Eligible for complaint refund within 24h)
	const b2Rows = (await dataSource.query(
		`INSERT INTO "bookings" (
			"trip_id", "user_id", "num_people", "status", "payment_status",
			"trip_starts_at_snapshot", "trip_ends_at_snapshot", "base_price", "total_amount",
			"cancellation_policy_snapshot"
		 )
		 SELECT "id", $2, 1, 'completed', 'paid', "starts_at", "ends_at", '850000.00', '850000.00',
		        "cancellation_policy"
		 FROM "trips" WHERE "id" = $1
		 RETURNING "id"`,
		[completedTripId, camperId]
	)) as Array<{ id: string }>;
	const b2Id = b2Rows[0].id;

	await dataSource.query(
		`INSERT INTO "booking_members" ("booking_id", "user_id", "is_primary", "member_status", "checked_in_at")
		 VALUES ($1, $2, true, 'joined', now() - interval '9 hours')`,
		[b2Id, camperId]
	);

	const p2Rows = (await dataSource.query(
		`INSERT INTO "payments" (
			"booking_id", "type", "status", "amount", "idempotency_key", "request_fingerprint", "provider_reference"
		 ) VALUES (
			$1, 'charge', 'succeeded', '850000.00', $2, 'fp-b2', 'PAYOS-DEMO-002'
		 ) RETURNING "id"`,
		[b2Id, `demo-pay-${b2Id}`]
	)) as Array<{ id: string }>;

	await dataSource.query(
		`INSERT INTO "payment_transactions" ("payment_id", "status") VALUES ($1, 'succeeded')`,
		[p2Rows[0].id]
	);

	// SCENARIO 3: Already refunded booking (Fully processed refund)
	const b3Rows = (await dataSource.query(
		`INSERT INTO "bookings" (
			"trip_id", "user_id", "num_people", "status", "payment_status",
			"trip_starts_at_snapshot", "trip_ends_at_snapshot", "base_price", "total_amount",
			"cancelled_at", "cancellation_reason", "cancellation_policy_snapshot"
		 )
		 SELECT "id", $2, 1, 'cancelled', 'paid', "starts_at", "ends_at", '500000.00', '500000.00',
		        now() - interval '1 day', 'Hủy do thay đổi lịch trình', "cancellation_policy"
		 FROM "trips" WHERE "id" = $1
		 RETURNING "id"`,
		[trip3.id, camperId]
	)) as Array<{ id: string }>;
	const b3Id = b3Rows[0].id;

	await dataSource.query(
		`INSERT INTO "booking_members" ("booking_id", "user_id", "is_primary", "member_status")
		 VALUES ($1, $2, true, 'registered')`,
		[b3Id, camperId]
	);

	const p3Charge = (await dataSource.query(
		`INSERT INTO "payments" (
			"booking_id", "type", "status", "amount", "idempotency_key", "request_fingerprint", "provider_reference"
		 ) VALUES (
			$1, 'charge', 'succeeded', '500000.00', $2, 'fp-b3-charge', 'PAYOS-DEMO-003'
		 ) RETURNING "id"`,
		[b3Id, `demo-pay-${b3Id}`]
	)) as Array<{ id: string }>;

	await dataSource.query(
		`INSERT INTO "payment_transactions" ("payment_id", "status") VALUES ($1, 'succeeded')`,
		[p3Charge[0].id]
	);

	// Refund payment referencing the charge
	const p3Refund = (await dataSource.query(
		`INSERT INTO "payments" (
			"booking_id", "type", "status", "amount", "parent_payment_id", "idempotency_key", "request_fingerprint", "provider_reference"
		 ) VALUES (
			$1, 'refund', 'succeeded', '500000.00', $2, $3, 'fp-b3-refund', 'PAYOS-REF-500000'
		 ) RETURNING "id"`,
		[b3Id, p3Charge[0].id, `demo-refund-${b3Id}`]
	)) as Array<{ id: string }>;

	await dataSource.query(
		`INSERT INTO "payment_transactions" ("payment_id", "status", "transaction_ref") VALUES ($1, 'succeeded', 'PAYOS-REF-500000')`,
		[p3Refund[0].id]
	);

	console.log(
		`[seed:camper-refunds] Scenario 1 (Pre-Trip Cancelled): http://localhost:5173/bookings/${b1Id}`
	);
	console.log(
		`[seed:camper-refunds] Scenario 2 (Post-Completion Complaint): http://localhost:5173/bookings/${b2Id}`
	);
	console.log(
		`[seed:camper-refunds] Scenario 3 (Already Refunded): http://localhost:5173/bookings/${b3Id}`
	);

	return {
		preTripBookingId: b1Id,
		completedBookingId: b2Id,
		alreadyRefundedBookingId: b3Id,
	};
}

// ==========================================================================
// [6/6] SETTLEMENTS, HOST WALLETS & PAYOUT REQUESTS
// ==========================================================================
interface SeedSettlementUser {
	email: string;
	phone: string;
	fullName: string;
	role: "admin" | "host" | "camper";
	password: string;
	dateOfBirth?: string;
	address?: string;
	gender?: "male" | "female" | "other";
}

const SEED_SETTLEMENT_USERS: SeedSettlementUser[] = [
	{
		email: "admin@ctms.local",
		phone: "0900000000",
		fullName: "Lê Minh Tuấn",
		role: "admin",
		password: "Admin@123",
	},
	{
		email: "host@ctms.local",
		phone: "0900000002",
		fullName: "Nguyễn Thị Ban Mai",
		role: "host",
		password: "Host@123",
	},
	{
		email: "camper@ctms.local",
		phone: "0900000003",
		fullName: "Nguyễn Văn An",
		role: "camper",
		password: "Camper@123",
		dateOfBirth: "1998-10-20",
		gender: "male",
		address: "Số 123 Nguyễn Văn Linh, Phường Hải Châu, TP. Đà Nẵng",
	},
];

const SEED_TRIP_TITLES = [
	"Trekking bán đảo Sơn Trà qua đêm",
	"Chèo SUP hồ Hòa Trung",
	"Khám phá Đỉnh Bàn Cờ",
	"Cắm trại bãi Tiên Sa – Sơn Trà",
];

async function ensureSettlementUser(user: SeedSettlementUser): Promise<string> {
	const existing = (await dataSource.query(
		'SELECT "id" FROM "users" WHERE "email" = $1 OR "phone" = $2',
		[user.email, user.phone]
	)) as Array<{ id: string }>;

	let userId = "";
	if (existing.length > 0) {
		userId = existing[0].id;
		const passwordHash = await hash(user.password, BCRYPT_COST_FACTOR);
		await dataSource.query(
			`UPDATE "users" 
			 SET "password_hash" = $1, 
			     "status" = 'active', 
			     "full_name" = $2,
			     "date_of_birth" = COALESCE($4, "date_of_birth"),
			     "address" = COALESCE($5, "address"),
			     "gender" = COALESCE($6, "gender")
			 WHERE "id" = $3`,
			[
				passwordHash,
				user.fullName,
				userId,
				user.dateOfBirth ?? null,
				user.address ?? null,
				user.gender ?? null,
			]
		);
	} else {
		const passwordHash = await hash(user.password, BCRYPT_COST_FACTOR);
		const inserted = (await dataSource.query(
			`INSERT INTO "users" ("email", "phone", "password_hash", "role", "status", "full_name", "date_of_birth", "address", "gender")
			 VALUES ($1, $2, $3, $4, 'active', $5, $6, $7, $8)
			 RETURNING "id"`,
			[
				user.email,
				user.phone,
				passwordHash,
				user.role,
				user.fullName,
				user.dateOfBirth ?? null,
				user.address ?? null,
				user.gender ?? null,
			]
		)) as Array<{ id: string }>;
		userId = inserted[0].id;
	}

	await dataSource.query(
		`INSERT INTO "user_roles" ("user_id", "role")
		 VALUES ($1, $2)
		 ON CONFLICT ("user_id", "role") DO NOTHING`,
		[userId, user.role]
	);

	return userId;
}

export async function seedSettlementsAndPayouts(): Promise<void> {
	if (!dataSource.isInitialized) {
		await dataSource.initialize();
	}
	console.log("[seed:settlements] Database connected successfully.");

	// 1. Ensure required user accounts exist
	const userMap: Record<string, string> = {};
	for (const u of SEED_SETTLEMENT_USERS) {
		userMap[u.email] = await ensureSettlementUser(u);
	}
	const hostId = userMap["host@ctms.local"];
	const camperId = userMap["camper@ctms.local"];

	// 2. Ensure trekking route exists for host
	let routeRows = (await dataSource.query(
		'SELECT "id" FROM "trekking_routes" WHERE "host_id" = $1 LIMIT 1',
		[hostId]
	)) as Array<{ id: string }>;

	if (routeRows.length === 0) {
		routeRows = (await dataSource.query(
			`INSERT INTO "trekking_routes" (
				"host_id", "name", "description", "route_geom", "length_meters",
				"difficulty", "expected_duration_minutes", "status"
			 ) VALUES (
				$1, 'Đường dạo rừng Hòa Bắc', 'Cung đường đi bộ dưới tán rừng Hòa Bắc, thích hợp dã ngoại và ngắm cảnh.',
				ST_GeogFromText('SRID=4326;LINESTRING(108.075019 16.117996, 108.076638 16.119109, 108.07821 16.119281, 108.080393 16.119274, 108.082093 16.118803, 108.083186 16.117445, 108.084022 16.116118, 108.085325 16.114552, 108.086355 16.11307, 108.087522 16.111375, 108.087785 16.109903, 108.086798 16.107161, 108.084933 16.107294, 108.083048 16.107685, 108.081525 16.107498, 108.080119 16.107043, 108.078232 16.10759, 108.076808 16.108192, 108.075171 16.108749, 108.072833 16.109523, 108.071325 16.109852, 108.069736 16.109759, 108.068194 16.110635, 108.066775 16.111258, 108.06521 16.112072, 108.06349 16.112842, 108.062017 16.11423, 108.061014 16.11576, 108.059655 16.117036, 108.058464 16.11846, 108.057455 16.119528, 108.057774 16.121592, 108.05729 16.123211, 108.056554 16.124495, 108.055715 16.125724, 108.05506 16.124179)'), 3000,
				'moderate', 240, 'active'
			 ) RETURNING "id"`,
			[hostId]
		)) as Array<{ id: string }>;
	}
	const routeId = routeRows[0].id;

	// 3. Clean up previously seeded trips & associated records for idempotency
	const oldTrips = (await dataSource.query('SELECT "id" FROM "trips" WHERE "title" = ANY($1)', [
		SEED_TRIP_TITLES,
	])) as Array<{ id: string }>;

	if (oldTrips.length > 0) {
		const oldTripIds = oldTrips.map((t) => t.id);

		// Delete content reports
		await dataSource.query('DELETE FROM "content_reports" WHERE "target_id" = ANY($1)', [
			oldTripIds,
		]);

		// Delete wallet transactions linked to old settlements/trips
		await dataSource.query('DELETE FROM "wallet_transactions" WHERE "trip_id" = ANY($1)', [
			oldTripIds,
		]);

		// Delete settlements
		await dataSource.query('DELETE FROM "settlements" WHERE "trip_id" = ANY($1)', [oldTripIds]);

		// Delete payments & payment_transactions
		const oldBookings = (await dataSource.query(
			'SELECT "id" FROM "bookings" WHERE "trip_id" = ANY($1)',
			[oldTripIds]
		)) as Array<{ id: string }>;

		if (oldBookings.length > 0) {
			const oldBookingIds = oldBookings.map((b) => b.id);
			const oldPayments = (await dataSource.query(
				'SELECT "id" FROM "payments" WHERE "booking_id" = ANY($1)',
				[oldBookingIds]
			)) as Array<{ id: string }>;

			if (oldPayments.length > 0) {
				const oldPaymentIds = oldPayments.map((p) => p.id);
				await dataSource.query('DELETE FROM "payment_transactions" WHERE "payment_id" = ANY($1)', [
					oldPaymentIds,
				]);
				await dataSource.query('DELETE FROM "payments" WHERE "id" = ANY($1)', [oldPaymentIds]);
			}

			await dataSource.query('DELETE FROM "booking_members" WHERE "booking_id" = ANY($1)', [
				oldBookingIds,
			]);
			await dataSource.query('DELETE FROM "bookings" WHERE "id" = ANY($1)', [oldBookingIds]);
		}

		await dataSource.query('DELETE FROM "trip_waypoints" WHERE "trip_id" = ANY($1)', [oldTripIds]);
		await dataSource.query('DELETE FROM "trips" WHERE "id" = ANY($1)', [oldTripIds]);
	}

	// Clean up previous demo payout & its wallet transaction
	const oldDemoPayouts = (await dataSource.query(
		'SELECT "id" FROM "payouts" WHERE "transaction_ref" = $1',
		["PAYOUT-DEMO-001"]
	)) as Array<{ id: string }>;
	if (oldDemoPayouts.length > 0) {
		const oldPayoutIds = oldDemoPayouts.map((p) => p.id);
		await dataSource.query('DELETE FROM "wallet_transactions" WHERE "payout_id" = ANY($1)', [
			oldPayoutIds,
		]);
		await dataSource.query('DELETE FROM "payouts" WHERE "id" = ANY($1)', [oldPayoutIds]);
	}

	const meetingPoint = { type: "Point", coordinates: [108.2022, 16.0544] };

	// Helper to insert trip waypoints
	const insertWaypoints = async (tripId: string) => {
		await dataSource.query(
			`INSERT INTO "trip_waypoints" ("trip_id", "type", "name", "location", "day_number", "sequence_order")
			 VALUES
			 ($1, 'start', 'Điểm xuất phát', ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)::geography, 1, 1),
			 ($1, 'finish', 'Điểm về đích', ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)::geography, 1, 2)`,
			[tripId, JSON.stringify(meetingPoint)]
		);
	};

	// -----------------------------------------------------------------------------------------
	// SCENARIO 1: Eligible for Settlement (> 72h completed, 0 claims/disputes)
	// Ended 80h ago. Revenue: 1.500.000 VNĐ. Expected Fee: 75.000 VNĐ, Net: 1.425.000 VNĐ
	// -----------------------------------------------------------------------------------------
	const trip1Rows = (await dataSource.query(
		`INSERT INTO "trips" (
			"host_id", "route_id", "title", "description", "trip_type", "duration_nights",
			"starts_at", "ends_at", "meeting_point", "booking_deadline",
			"capacity_min", "capacity_max", "price_per_person", "status", "cancellation_policy"
		 ) VALUES (
			$1, $2, 'Trekking bán đảo Sơn Trà qua đêm',
			'Trekking đường rừng bán đảo Sơn Trà, nghỉ qua đêm bên biển và ngắm bình minh trên vịnh Đà Nẵng.',
			'day_trip', 0,
			now() - interval '86 hours', now() - interval '80 hours',
			ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)::geography, now() - interval '4 days',
			1, 15, '1500000.00', 'completed',
			$4::jsonb
		 ) RETURNING "id"`,
		[hostId, routeId, JSON.stringify(meetingPoint), JSON.stringify(DEFAULT_CANCELLATION_POLICY)]
	)) as Array<{ id: string }>;
	const trip1Id = trip1Rows[0].id;
	await insertWaypoints(trip1Id);

	const b1Rows = (await dataSource.query(
		`INSERT INTO "bookings" (
			"trip_id", "user_id", "num_people", "status", "payment_status",
			"trip_starts_at_snapshot", "trip_ends_at_snapshot", "base_price", "total_amount",
			"cancellation_policy_snapshot"
		 )
		 SELECT "id", $2, 1, 'completed', 'paid', "starts_at", "ends_at", '1500000.00', '1500000.00',
		        "cancellation_policy"
		 FROM "trips" WHERE "id" = $1
		 RETURNING "id"`,
		[trip1Id, camperId]
	)) as Array<{ id: string }>;
	const b1Id = b1Rows[0].id;

	await dataSource.query(
		`INSERT INTO "booking_members" ("booking_id", "user_id", "is_primary", "member_status")
		 VALUES ($1, $2, true, 'registered')`,
		[b1Id, camperId]
	);

	const p1Rows = (await dataSource.query(
		`INSERT INTO "payments" (
			"booking_id", "type", "status", "amount", "idempotency_key", "request_fingerprint", "provider_reference"
		 ) VALUES (
			$1, 'charge', 'succeeded', '1500000.00', 'seed-settle-b1-charge', 'fp-settle-1', 'PAYOS-SETTLE-001'
		 ) RETURNING "id"`,
		[b1Id]
	)) as Array<{ id: string }>;

	await dataSource.query(
		`INSERT INTO "payment_transactions" ("payment_id", "status") VALUES ($1, 'succeeded')`,
		[p1Rows[0].id]
	);

	// -----------------------------------------------------------------------------------------
	// SCENARIO 2: Held under 72h Lock (< 72h completed)
	// Ended 20h ago. Revenue: 850.000 VNĐ. Eligible: false (còn ~52h bảo lưu)
	// -----------------------------------------------------------------------------------------
	const trip2Rows = (await dataSource.query(
		`INSERT INTO "trips" (
			"host_id", "route_id", "title", "description", "trip_type", "duration_nights",
			"starts_at", "ends_at", "meeting_point", "booking_deadline",
			"capacity_min", "capacity_max", "price_per_person", "status", "cancellation_policy"
		 ) VALUES (
			$1, $2, 'Chèo SUP hồ Hòa Trung',
			'Chuyến đi vừa kết thúc 20 giờ trước, hệ thống đang giữ bảo lưu phòng khiếu nại (72h).',
			'day_trip', 0,
			now() - interval '26 hours', now() - interval '20 hours',
			ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)::geography, now() - interval '2 days',
			1, 10, '850000.00', 'completed',
			$4::jsonb
		 ) RETURNING "id"`,
		[hostId, routeId, JSON.stringify(meetingPoint), JSON.stringify(DEFAULT_CANCELLATION_POLICY)]
	)) as Array<{ id: string }>;
	const trip2Id = trip2Rows[0].id;
	await insertWaypoints(trip2Id);

	const b2Rows = (await dataSource.query(
		`INSERT INTO "bookings" (
			"trip_id", "user_id", "num_people", "status", "payment_status",
			"trip_starts_at_snapshot", "trip_ends_at_snapshot", "base_price", "total_amount",
			"cancellation_policy_snapshot"
		 )
		 SELECT "id", $2, 1, 'completed', 'paid', "starts_at", "ends_at", '850000.00', '850000.00',
		        "cancellation_policy"
		 FROM "trips" WHERE "id" = $1
		 RETURNING "id"`,
		[trip2Id, camperId]
	)) as Array<{ id: string }>;
	const b2Id = b2Rows[0].id;

	await dataSource.query(
		`INSERT INTO "booking_members" ("booking_id", "user_id", "is_primary", "member_status")
		 VALUES ($1, $2, true, 'registered')`,
		[b2Id, camperId]
	);

	const p2Rows = (await dataSource.query(
		`INSERT INTO "payments" (
			"booking_id", "type", "status", "amount", "idempotency_key", "request_fingerprint", "provider_reference"
		 ) VALUES (
			$1, 'charge', 'succeeded', '850000.00', 'seed-settle-b2-charge', 'fp-settle-2', 'PAYOS-SETTLE-002'
		 ) RETURNING "id"`,
		[b2Id]
	)) as Array<{ id: string }>;

	await dataSource.query(
		`INSERT INTO "payment_transactions" ("payment_id", "status") VALUES ($1, 'succeeded')`,
		[p2Rows[0].id]
	);

	// -----------------------------------------------------------------------------------------
	// SCENARIO 3: Blocked by Claim (> 72h completed, but has pending refund request & report)
	// Ended 90h ago. Revenue: 3.200.000 VNĐ. Eligible: false (Có khiếu nại đang xử lý)
	// -----------------------------------------------------------------------------------------
	const trip3Rows = (await dataSource.query(
		`INSERT INTO "trips" (
			"host_id", "route_id", "title", "description", "trip_type", "duration_nights",
			"starts_at", "ends_at", "meeting_point", "booking_deadline",
			"capacity_min", "capacity_max", "price_per_person", "status", "cancellation_policy"
		 ) VALUES (
			$1, $2, 'Khám phá Đỉnh Bàn Cờ',
			'Khám phá các đường mòn lên Đỉnh Bàn Cờ, ngắm toàn cảnh rừng Sơn Trà và vịnh Đà Nẵng.',
			'day_trip', 0,
			now() - interval '96 hours', now() - interval '90 hours',
			ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)::geography, now() - interval '5 days',
			1, 10, '3200000.00', 'completed',
			$4::jsonb
		 ) RETURNING "id"`,
		[hostId, routeId, JSON.stringify(meetingPoint), JSON.stringify(DEFAULT_CANCELLATION_POLICY)]
	)) as Array<{ id: string }>;
	const trip3Id = trip3Rows[0].id;
	await insertWaypoints(trip3Id);

	const b3Rows = (await dataSource.query(
		`INSERT INTO "bookings" (
			"trip_id", "user_id", "num_people", "status", "payment_status",
			"trip_starts_at_snapshot", "trip_ends_at_snapshot", "base_price", "total_amount",
			"cancellation_policy_snapshot"
		 )
		 SELECT "id", $2, 1, 'completed', 'paid', "starts_at", "ends_at", '3200000.00', '3200000.00',
		        "cancellation_policy"
		 FROM "trips" WHERE "id" = $1
		 RETURNING "id"`,
		[trip3Id, camperId]
	)) as Array<{ id: string }>;
	const b3Id = b3Rows[0].id;

	await dataSource.query(
		`INSERT INTO "booking_members" ("booking_id", "user_id", "is_primary", "member_status")
		 VALUES ($1, $2, true, 'registered')`,
		[b3Id, camperId]
	);

	const p3Charge = (await dataSource.query(
		`INSERT INTO "payments" (
			"booking_id", "type", "status", "amount", "idempotency_key", "request_fingerprint", "provider_reference"
		 ) VALUES (
			$1, 'charge', 'succeeded', '3200000.00', 'seed-settle-b3-charge', 'fp-settle-3-charge', 'PAYOS-SETTLE-003'
		 ) RETURNING "id"`,
		[b3Id]
	)) as Array<{ id: string }>;

	await dataSource.query(
		`INSERT INTO "payment_transactions" ("payment_id", "status") VALUES ($1, 'succeeded')`,
		[p3Charge[0].id]
	);

	// Pending refund claim (PB AC-4 / BR-339 blocker)
	await dataSource.query(
		`INSERT INTO "payments" (
			"booking_id", "type", "status", "amount", "parent_payment_id",
			"idempotency_key", "request_fingerprint", "provider_reference"
		 ) VALUES (
			$1, 'refund', 'pending', '3200000.00', $2,
			'seed-settle-b3-refund', 'fp-settle-3-refund', 'PAYOS-SETTLE-REF-003'
		 )`,
		[b3Id, p3Charge[0].id]
	);

	// Content report claim on the trip
	await dataSource.query(
		`INSERT INTO "content_reports" (
			"reporter_id", "target_type", "target_id", "reason", "status"
		 ) VALUES (
			$1, 'trip', $2, 'Host không chuẩn bị đúng dụng cụ bảo hộ như đã cam kết', 'pending'
		 )`,
		[camperId, trip3Id]
	);

	// -----------------------------------------------------------------------------------------
	// SCENARIO 4: Already Settled Trip (Settled 4 days ago)
	// Base: 4.000.000 VNĐ, Fee (5%): 200.000 VNĐ, Net (95%): 3.800.000 VNĐ credited to Host Wallet
	// -----------------------------------------------------------------------------------------
	const trip4Rows = (await dataSource.query(
		`INSERT INTO "trips" (
			"host_id", "route_id", "title", "description", "trip_type", "duration_nights",
			"starts_at", "ends_at", "meeting_point", "booking_deadline",
			"capacity_min", "capacity_max", "price_per_person", "status", "cancellation_policy"
		 ) VALUES (
			$1, $2, 'Cắm trại bãi Tiên Sa – Sơn Trà',
			'Chuyến đi đã được quyết toán tự động, phí 5% đã thu và 95% đã ghi có vào ví Host.',
			'day_trip', 0,
			now() - interval '6 days', now() - interval '5 days',
			ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)::geography, now() - interval '7 days',
			1, 10, '4000000.00', 'completed',
			$4::jsonb
		 ) RETURNING "id"`,
		[hostId, routeId, JSON.stringify(meetingPoint), JSON.stringify(DEFAULT_CANCELLATION_POLICY)]
	)) as Array<{ id: string }>;
	const trip4Id = trip4Rows[0].id;
	await insertWaypoints(trip4Id);

	const b4Rows = (await dataSource.query(
		`INSERT INTO "bookings" (
			"trip_id", "user_id", "num_people", "status", "payment_status",
			"trip_starts_at_snapshot", "trip_ends_at_snapshot", "base_price", "total_amount",
			"cancellation_policy_snapshot"
		 )
		 SELECT "id", $2, 1, 'completed', 'paid', "starts_at", "ends_at", '4000000.00', '4000000.00',
		        "cancellation_policy"
		 FROM "trips" WHERE "id" = $1
		 RETURNING "id"`,
		[trip4Id, camperId]
	)) as Array<{ id: string }>;
	const b4Id = b4Rows[0].id;

	await dataSource.query(
		`INSERT INTO "booking_members" ("booking_id", "user_id", "is_primary", "member_status")
		 VALUES ($1, $2, true, 'registered')`,
		[b4Id, camperId]
	);

	const p4Rows = (await dataSource.query(
		`INSERT INTO "payments" (
			"booking_id", "type", "status", "amount", "idempotency_key", "request_fingerprint", "provider_reference"
		 ) VALUES (
			$1, 'charge', 'succeeded', '4000000.00', 'seed-settle-b4-charge', 'fp-settle-4', 'PAYOS-SETTLE-004'
		 ) RETURNING "id"`,
		[b4Id]
	)) as Array<{ id: string }>;

	await dataSource.query(
		`INSERT INTO "payment_transactions" ("payment_id", "status") VALUES ($1, 'succeeded')`,
		[p4Rows[0].id]
	);

	// Create Settlement snapshot for Scenario 4
	const settlementRows = (await dataSource.query(
		`INSERT INTO "settlements" (
			"trip_id", "host_id", "settlement_base", "commission_rate", "platform_fee", "net_amount", "settled_at"
		 ) VALUES (
			$1, $2, '4000000.00', '0.0500', '200000.00', '3800000.00', now() - interval '4 days'
		 ) RETURNING "id"`,
		[trip4Id, hostId]
	)) as Array<{ id: string }>;
	const settlement4Id = settlementRows[0].id;

	// -----------------------------------------------------------------------------------------
	// SCENARIO 5: Host Wallet & Payout Requests for UI testing
	// Host 1: Has 3.800.000 VNĐ balance, 0 pending payouts -> Can test "Rút toàn bộ số dư"
	// Host 2: Has 1 pending payout (1.200.000 VNĐ) -> Admin can test Confirm / Reject
	// -----------------------------------------------------------------------------------------

	// Upsert Host 1 Wallet with 3.800.000 VNĐ
	const wallet1Rows = (await dataSource.query(
		`INSERT INTO "host_wallets" ("host_id", "balance")
		 VALUES ($1, '3800000.00')
		 ON CONFLICT ("host_id") DO UPDATE SET "balance" = '3800000.00', "updated_at" = now()
		 RETURNING "id"`,
		[hostId]
	)) as Array<{ id: string }>;
	const wallet1Id = wallet1Rows[0].id;

	// Clean up old transactions and payouts for this wallet
	await dataSource.query('DELETE FROM "wallet_transactions" WHERE "wallet_id" = $1', [wallet1Id]);
	await dataSource.query('DELETE FROM "payouts" WHERE "wallet_id" = $1', [wallet1Id]);

	// Insert credit ledger entry 1: Settled trip revenue
	await dataSource.query(
		`INSERT INTO "wallet_transactions" (
			"wallet_id", "settlement_id", "trip_id", "type",
			"base_amount", "fee_amount", "net_amount", "balance_after",
			"description", "created_at"
		 ) VALUES (
			$1, $2, $3, 'settlement_credit',
			'4000000.00', '200000.00', '3800000.00', '3800000.00',
			'Quyết toán doanh thu chuyến: Cắm trại bãi Tiên Sa – Sơn Trà',
			now() - interval '4 days'
		 )`,
		[wallet1Id, settlement4Id, trip4Id]
	);

	// Insert credit ledger entry 2: Previous tour revenue
	await dataSource.query(
		`INSERT INTO "wallet_transactions" (
			"wallet_id", "type", "base_amount", "fee_amount", "net_amount",
			"balance_after", "description", "created_at"
		 ) VALUES (
			$1, 'settlement_credit', '1263158.00', '63158.00', '1200000.00',
			'5000000.00', 'Quyết toán doanh thu chuyến dã ngoại Sơn Trà', now() - interval '1 day'
		 )`,
		[wallet1Id]
	);

	// Host pending payout request for Admin testing
	const payoutRows = (await dataSource.query(
		`INSERT INTO "payouts" (
			"host_id", "wallet_id", "amount", "status", "bank_name",
			"account_number", "account_holder_name", "transaction_ref",
			"admin_notes", "created_at"
		 ) VALUES (
			$1, $2, '1200000.00', 'pending', 'Vietcombank',
			'0123456789', 'HOST BAN MAI', 'PAYOUT-DEMO-001',
			'Host yêu cầu rút một phần số dư về tài khoản', now() - interval '6 hours'
		 ) RETURNING "id"`,
		[hostId, wallet1Id]
	)) as Array<{ id: string }>;
	const payoutId = payoutRows[0].id;

	// Host payout debit transaction
	await dataSource.query(
		`INSERT INTO "wallet_transactions" (
			"wallet_id", "payout_id", "type", "base_amount", "fee_amount",
			"net_amount", "balance_after", "description", "created_at"
		 ) VALUES (
			$1, $2, 'payout_debit', '1200000.00', '0.00', '-1200000.00',
			'3800000.00', 'Yêu cầu rút tiền về Vietcombank (0123456789)', now() - interval '6 hours'
		 )`,
		[wallet1Id, payoutId]
	);

	// Ensure wallet balance accurately reflects the remaining balance
	await dataSource.query(
		'UPDATE "host_wallets" SET "balance" = \'3800000.00\', "updated_at" = now() WHERE "id" = $1',
		[wallet1Id]
	);

	console.log("\n==========================================================================");
	console.log("            SEED DATA FOR SETTLEMENTS & PAYOUTS READY!                    ");
	console.log("==========================================================================");
	console.log("👉 [1] Chuyến Đủ Điều Kiện Quyết Toán (Admin test Settle):");
	console.log(`       http://localhost:5173/admin/settlements (Trip ID: ${trip1Id})`);
	console.log("👉 [2] Chuyến Đang Giữ 72h (Admin test 72h hold lock):");
	console.log(`       http://localhost:5173/admin/settlements (Trip ID: ${trip2Id})`);
	console.log("👉 [3] Chuyến Bị Giữ Do Khiếu Nại (Admin test Dispute lock):");
	console.log(`       http://localhost:5173/admin/settlements (Trip ID: ${trip3Id})`);
	console.log("👉 [4] Chuyến Đã Quyết Toán (Host Card view & Snapshot):");
	console.log(`       http://localhost:5173/trips/${trip4Id}`);
	console.log("👉 [5] Ví Host & Rút Toàn Bộ Số Dư (Host login: host@ctms.local / Host@123):");
	console.log("       http://localhost:5173/host/wallet (Số dư khả dụng: 3.800.000 VNĐ)");
	console.log("👉 [6] Yêu Cầu Rút Tiền Đang Chờ Duyệt (Admin confirm/reject test):");
	console.log(`       http://localhost:5173/admin/settlements (Payout ID: ${payoutId})`);
	console.log("==========================================================================\n");
}

// ==========================================================================
// [7/7] USER BANK ACCOUNTS
// ==========================================================================
export async function seedUserBankAccounts(): Promise<void> {
	if (!dataSource.isInitialized) {
		await dataSource.initialize();
	}
	console.log("[seed:bank-accounts] Seeding user bank accounts for camper and host...");

	// 1. Host Bank Accounts (host@ctms.local)
	const hostRows: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "users" WHERE "email" = $1',
		["host@ctms.local"]
	);
	if (hostRows.length > 0) {
		const hostId = hostRows[0].id;
		await dataSource.query(
			'UPDATE "user_bank_accounts" SET "is_default" = false WHERE "user_id" = $1',
			[hostId]
		);
		await dataSource.query(
			`INSERT INTO "user_bank_accounts" ("user_id", "bank_name", "account_number", "account_holder_name", "is_default")
			 VALUES 
				($1, 'Vietcombank', '0123456789', 'HOST BAN MAI', true),
				($1, 'MB Bank (Ngân hàng Quân đội)', '9876543210', 'HOST BAN MAI', false)
			 ON CONFLICT ("user_id", "bank_name", "account_number") 
			 DO UPDATE SET 
				"account_holder_name" = EXCLUDED."account_holder_name",
				"is_default" = EXCLUDED."is_default",
				"updated_at" = now()`,
			[hostId]
		);
		console.log("[seed:bank-accounts] ✅ Seeded bank accounts for Host (host@ctms.local).");
	}

	// 2. Camper Bank Accounts (camper@ctms.local)
	const camperRows: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "users" WHERE "email" = $1',
		["camper@ctms.local"]
	);
	if (camperRows.length > 0) {
		const camperId = camperRows[0].id;
		await dataSource.query(
			'DELETE FROM "user_bank_accounts" WHERE "user_id" = $1 AND "account_number" = \'3243234\'',
			[camperId]
		);
		await dataSource.query(
			'UPDATE "user_bank_accounts" SET "is_default" = false WHERE "user_id" = $1',
			[camperId]
		);
		await dataSource.query(
			`INSERT INTO "user_bank_accounts" ("user_id", "bank_name", "account_number", "account_holder_name", "is_default")
			 VALUES 
				($1, 'Vietcombank', '1012345678', 'NGUYEN VAN AN', true),
				($1, 'Techcombank', '19034567890123', 'NGUYEN VAN AN', false)
			 ON CONFLICT ("user_id", "bank_name", "account_number") 
			 DO UPDATE SET 
				"account_holder_name" = EXCLUDED."account_holder_name",
				"is_default" = EXCLUDED."is_default",
				"updated_at" = now()`,
			[camperId]
		);
		console.log("[seed:bank-accounts] ✅ Seeded bank accounts for Camper (camper@ctms.local).");
	}
}

// ==========================================================================
// [8/8] OFFLINE DEVICE TELEMETRY & SYNC SCENARIOS (CTMS-067)
// ==========================================================================
export async function seedDeviceSyncTelemetry(ds = dataSource): Promise<void> {
	if (!ds.isInitialized) {
		await ds.initialize();
	}
	console.log("[seed:device-sync] Seeding CTMS-067 offline GPS logs & safety incidents...");

	// 1. Get Camper and Porter accounts
	const [camperRows, porterRows] = await Promise.all([
		ds.query('SELECT "id" FROM "users" WHERE "email" = $1', ["camper@ctms.local"]) as Promise<
			Array<{ id: string }>
		>,
		ds.query('SELECT "id" FROM "users" WHERE "email" = $1', ["porter@ctms.local"]) as Promise<
			Array<{ id: string }>
		>,
	]);

	if (camperRows.length === 0 || porterRows.length === 0) {
		console.warn(
			"[seed:device-sync] Camper or Porter account not found. Skipping device sync telemetry."
		);
		return;
	}

	const camperId = camperRows[0].id;
	const porterId = porterRows[0].id;

	// 2. Resolve Host and Route to attach demo trips
	const referenceTrips = (await ds.query(
		'SELECT "host_id", "route_id" FROM "trips" LIMIT 1'
	)) as Array<{ host_id: string; route_id: string }>;

	if (referenceTrips.length === 0) {
		console.warn("[seed:device-sync] No trips found to attach device sync.");
		return;
	}
	const defaultHostId = referenceTrips[0].host_id;
	const defaultRouteId = referenceTrips[0].route_id;

	// 3. Ensure Completed Trip exists with ID DEMO_SYNC_TRIP_ID
	const tripRows = (await ds.query(
		'SELECT "id", "host_id", "route_id" FROM "trips" WHERE "id" = $1',
		[DEMO_SYNC_TRIP_ID]
	)) as Array<{ id: string; host_id: string; route_id: string }>;

	if (tripRows.length === 0) {
		const meetingPoint = { type: "Point", coordinates: [108.2022, 16.0544] };
		await ds.query(
			`INSERT INTO "trips" (
				"id", "host_id", "route_id", "title", "description", "trip_type", "duration_nights",
				"starts_at", "ends_at", "meeting_point", "booking_deadline",
				"capacity_min", "capacity_max", "price_per_person", "status", "cancellation_policy"
			 ) VALUES (
				$1, $2, $3, 'Trekking Nam Hải Vân – Khám phá rừng ven biển', 'Chuyến đi phục vụ đồng bộ GPS & an toàn ngoại tuyến', 'day_trip', 0,
				now() - interval '10 hours', now() - interval '3 hours',
				ST_SetSRID(ST_GeomFromGeoJSON($4), 4326)::geography, now() - interval '1 day',
				1, 10, '850000.00', 'completed',
				$5::jsonb
			 ) ON CONFLICT ("id") DO NOTHING`,
			[
				DEMO_SYNC_TRIP_ID,
				defaultHostId,
				defaultRouteId,
				JSON.stringify(meetingPoint),
				JSON.stringify(DEFAULT_CANCELLATION_POLICY),
			]
		);
	}

	// 3. Ensure Porter is assigned to this trip in trip_porters
	await ds.query(
		`INSERT INTO "trip_porters" ("trip_id", "porter_id", "status")
		 VALUES ($1, $2, 'assigned')
		 ON CONFLICT ("trip_id", "porter_id") DO UPDATE SET "status" = 'assigned'`,
		[DEMO_SYNC_TRIP_ID, porterId]
	);

	// 4. Ensure Camper is a joined member on this trip
	const bookingRows = (await ds.query(
		'SELECT "id" FROM "bookings" WHERE "trip_id" = $1 AND "user_id" = $2 LIMIT 1',
		[DEMO_SYNC_TRIP_ID, camperId]
	)) as Array<{ id: string }>;

	let bookingId = bookingRows[0]?.id;
	if (!bookingId) {
		const newBooking = (await ds.query(
			`INSERT INTO "bookings" (
				"trip_id", "user_id", "num_people", "status", "payment_status",
				"trip_starts_at_snapshot", "trip_ends_at_snapshot", "base_price", "total_amount",
				"cancellation_policy_snapshot"
			 )
			 SELECT "id", $2, 1, 'completed', 'paid', "starts_at", "ends_at", '850000.00', '850000.00',
			        "cancellation_policy"
			 FROM "trips" WHERE "id" = $1
			 RETURNING "id"`,
			[DEMO_SYNC_TRIP_ID, camperId]
		)) as Array<{ id: string }>;
		bookingId = newBooking[0].id;
	}

	await ds.query(
		`INSERT INTO "booking_members" ("booking_id", "user_id", "is_primary", "member_status", "checked_in_at")
		 VALUES ($1, $2, true, 'joined', now() - interval '9 hours')
		 ON CONFLICT DO NOTHING`,
		[bookingId, camperId]
	);

	// 5. Seed 15 GPS Logs for Camper and 15 GPS Logs for Porter (BR-226, CTMS-067)
	await ds.query('DELETE FROM "gps_logs" WHERE "trip_id" = $1', [DEMO_SYNC_TRIP_ID]);

	// Insert Camper GPS Logs
	await ds.query(
		`INSERT INTO "gps_logs" (
			"id", "trip_id", "user_id", "participant_role", "event_time", 
			"location", "accuracy_meters", "altitude_meters", "battery_level", 
			"package_version", "config_version", "received_at"
		 )
		 SELECT 
			gen_random_uuid(),
			$1,
			$2,
			'camper',
			now() - (15 - s.i) * interval '1 minute',
			ST_SetSRID(ST_MakePoint(108.43 + s.i * 0.001, 11.53 + s.i * 0.001), 4326)::geography,
			5.0,
			800.0 + s.i * 25.0,
			85 - s.i,
			'pkg-v2',
			'v3',
			now() - (15 - s.i) * interval '1 minute'
		 FROM generate_series(1, 15) AS s(i);`,
		[DEMO_SYNC_TRIP_ID, camperId]
	);

	// Insert Porter GPS Logs
	await ds.query(
		`INSERT INTO "gps_logs" (
			"id", "trip_id", "user_id", "participant_role", "event_time", 
			"location", "accuracy_meters", "altitude_meters", "battery_level", 
			"package_version", "config_version", "received_at"
		 )
		 SELECT 
			gen_random_uuid(),
			$1,
			$2,
			'porter',
			now() - (15 - s.i) * interval '1 minute',
			ST_SetSRID(ST_MakePoint(108.43 + s.i * 0.001, 11.53 + s.i * 0.001), 4326)::geography,
			4.5,
			800.0 + s.i * 25.0,
			90 - s.i,
			'pkg-v2',
			'v3',
			now() - (15 - s.i) * interval '1 minute'
		 FROM generate_series(1, 15) AS s(i);`,
		[DEMO_SYNC_TRIP_ID, porterId]
	);

	// 6. Seed Safety Incident (CTMS-067)
	await ds.query('DELETE FROM "trip_incidents" WHERE "trip_id" = $1', [DEMO_SYNC_TRIP_ID]);
	await ds.query(
		`INSERT INTO "trip_incidents" (
			"id", "trip_id", "reporter_id", "category", "severity", "status", "description",
			"occurred_at", "location_status", "captured_offline", "received_at"
		 ) VALUES (
			gen_random_uuid(),
			$1,
			$2,
			'injury',
			'low',
			'open',
			'Trượt chân nhẹ gần suối, đã xử lý băng bó tại chỗ',
			now() - interval '30 minutes',
			'unavailable',
			false,
			now() - interval '30 minutes'
		 );`,
		[DEMO_SYNC_TRIP_ID, camperId]
	);

	console.log(
		`[seed:device-sync] ✅ Seeded 15 GPS logs & 1 safety incident for trip: ${DEMO_SYNC_TRIP_ID}`
	);

	// 7. Seed CTMS-064 Ongoing Trip for live offline buffering & safety events
	const meetingPointOngoing = { type: "Point", coordinates: [108.26, 16.11] };
	await ds.query(
		`INSERT INTO "trips" (
			"id", "host_id", "route_id", "title", "description", "trip_type", "duration_nights",
			"starts_at", "ends_at", "meeting_point", "booking_deadline",
			"capacity_min", "capacity_max", "price_per_person", "status", "cancellation_policy"
		 ) VALUES (
			$1, $2, $3, 'Trekking Sơn Trà – Hành trình ven biển',
			'Chuyến đi đang diễn ra phục vụ kiểm thử Offline Buffer GPS & Cảnh báo an toàn ngoại tuyến', 'day_trip', 0,
			now() - interval '2 hours', now() + interval '7 days',
			ST_SetSRID(ST_GeomFromGeoJSON($4), 4326)::geography, now() - interval '1 day',
			1, 10, '850000.00', 'ongoing',
			$5::jsonb
		 ) ON CONFLICT ("id") DO UPDATE SET
			"status" = 'ongoing',
			"starts_at" = now() - interval '2 hours',
			"ends_at" = now() + interval '7 days'`,
		[
			DEMO_OFFLINE_BUFFER_TRIP_ID,
			defaultHostId,
			defaultRouteId,
			JSON.stringify(meetingPointOngoing),
			JSON.stringify(DEFAULT_CANCELLATION_POLICY),
		]
	);

	// Ensure Porter is assigned to ongoing trip
	await ds.query(
		`INSERT INTO "trip_porters" ("trip_id", "porter_id", "status")
		 VALUES ($1, $2, 'assigned')
		 ON CONFLICT ("trip_id", "porter_id") DO UPDATE SET "status" = 'assigned'`,
		[DEMO_OFFLINE_BUFFER_TRIP_ID, porterId]
	);

	// Ensure Camper booking exists and is joined
	const ongoingBookingRows = (await ds.query(
		'SELECT "id" FROM "bookings" WHERE "trip_id" = $1 AND "user_id" = $2 LIMIT 1',
		[DEMO_OFFLINE_BUFFER_TRIP_ID, camperId]
	)) as Array<{ id: string }>;

	let ongoingBookingId = ongoingBookingRows[0]?.id;
	if (!ongoingBookingId) {
		const newOngoingBooking = (await ds.query(
			`INSERT INTO "bookings" (
				"trip_id", "user_id", "num_people", "status", "payment_status",
				"trip_starts_at_snapshot", "trip_ends_at_snapshot", "base_price", "total_amount",
				"cancellation_policy_snapshot"
			 )
			 SELECT "id", $2, 1, 'confirmed', 'paid', "starts_at", "ends_at", '850000.00', '850000.00',
			        "cancellation_policy"
			 FROM "trips" WHERE "id" = $1
			 RETURNING "id"`,
			[DEMO_OFFLINE_BUFFER_TRIP_ID, camperId]
		)) as Array<{ id: string }>;
		ongoingBookingId = newOngoingBooking[0].id;
	}

	await ds.query(
		`INSERT INTO "booking_members" ("booking_id", "user_id", "is_primary", "member_status", "checked_in_at")
		 VALUES ($1, $2, true, 'joined', now() - interval '2 hours')
		 ON CONFLICT DO NOTHING`,
		[ongoingBookingId, camperId]
	);
	await ds.query(
		`UPDATE "booking_members"
		 SET "member_status" = 'joined', "checked_in_at" = now() - interval '2 hours'
		 WHERE "booking_id" = $1 AND "user_id" = $2`,
		[ongoingBookingId, camperId]
	);

	// Seed 5 initial server-confirmed GPS logs for camper
	await ds.query('DELETE FROM "gps_logs" WHERE "trip_id" = $1', [DEMO_OFFLINE_BUFFER_TRIP_ID]);
	await ds.query(
		`INSERT INTO "gps_logs" (
			"id", "trip_id", "user_id", "participant_role", "event_time", 
			"location", "accuracy_meters", "altitude_meters", "battery_level", 
			"package_version", "config_version", "received_at"
		 )
		 SELECT 
			gen_random_uuid(),
			$1,
			$2,
			'camper',
			now() - (5 - s.i) * interval '2 minutes',
			ST_SetSRID(ST_MakePoint(108.260 + s.i * 0.0005, 16.110 + s.i * 0.0005), 4326)::geography,
			5.0,
			150.0 + s.i * 10.0,
			95 - s.i,
			'pkg-v3',
			'v3',
			now() - (5 - s.i) * interval '2 minutes'
		 FROM generate_series(1, 5) AS s(i);`,
		[DEMO_OFFLINE_BUFFER_TRIP_ID, camperId]
	);

	console.log(
		`[seed:device-sync] ✅ Seeded CTMS-064 Ongoing trip for live offline buffer test: ${DEMO_OFFLINE_BUFFER_TRIP_ID}`
	);

	// 8. Seed CTMS-061 / CTMS-313 Automatic Checkpoint Arrival Context for Mobile testing
	await seedCheckpointArrivalContexts(ds);
}

export async function seedCheckpointArrivalContexts(ds: DataSource = dataSource): Promise<void> {
	const tripRows = await ds.query("SELECT route_id FROM trips WHERE id = $1", [
		DEMO_OFFLINE_BUFFER_TRIP_ID,
	]);
	const routeId = tripRows[0]?.route_id;
	if (!routeId) return;

	const checkpointRows: Array<{ id: string; latitude: number; longitude: number }> = await ds.query(
		`SELECT cp.id, ST_Y(cp.location::geometry) AS latitude, ST_X(cp.location::geometry) AS longitude
		 FROM checkpoints cp WHERE cp.route_id = $1`,
		[routeId]
	);

	if (checkpointRows.length > 0) {
		const routeVer = "v1";

		await ds.query(
			`INSERT INTO checkpoint_arrival_contexts (trip_id, route_id, route_version, package_id, package_version, checkpoints, context_source)
			 VALUES ($1, $2, $3, $4, 'v1-demo', $5::jsonb, 'demo')
			 ON CONFLICT (trip_id) DO UPDATE SET
				route_id = EXCLUDED.route_id,
				route_version = EXCLUDED.route_version,
				checkpoints = EXCLUDED.checkpoints,
				context_source = EXCLUDED.context_source`,
			[
				DEMO_OFFLINE_BUFFER_TRIP_ID,
				routeId,
				routeVer,
				DEMO_OFFLINE_BUFFER_TRIP_ID,
				JSON.stringify(checkpointRows),
			]
		);

		console.log(
			`[seed:checkpoint-arrivals] ✅ Seeded CTMS-061 Checkpoint arrival context for demo trip: ${DEMO_OFFLINE_BUFFER_TRIP_ID}`
		);
	}
}

// ==========================================================================
// [9/9] CONTENT REPORTS & MODERATION SCENARIOS
// ==========================================================================

export async function seedContentReports(ds = dataSource): Promise<void> {
	if (!ds.isInitialized) {
		await ds.initialize();
	}
	console.log("[seed:content-reports] 🚩 Seeding content moderation reports...");

	const camperRows: Array<{ id: string }> = await ds.query(
		'SELECT "id" FROM "users" WHERE "email" = $1',
		["camper@ctms.local"]
	);
	const camperLanRows: Array<{ id: string }> = await ds.query(
		'SELECT "id" FROM "users" WHERE "email" = $1',
		["camper.lan@ctms.local"]
	);
	const camperId = camperRows[0]?.id;
	const camperLanId = camperLanRows[0]?.id || camperId;

	if (!camperId) {
		console.log("[seed:content-reports] ⚠️ Camper account not found, skipping.");
		return;
	}

	const tripRows: Array<{ id: string; title: string }> = await ds.query(
		'SELECT "id", "title" FROM "trips" LIMIT 5'
	);
	if (tripRows.length === 0) {
		console.log("[seed:content-reports] ⚠️ No trips found, skipping.");
		return;
	}

	const sampleReports = [
		{
			reporterId: camperId,
			targetType: "trip",
			targetId: tripRows[0].id,
			reason:
				"Host không chuẩn bị đúng dụng cụ bảo hộ và lều trại như đã cam kết trong lịch trình.",
			status: "pending",
		},
		{
			reporterId: camperLanId,
			targetType: "trip",
			targetId: tripRows[1] ? tripRows[1].id : tripRows[0].id,
			reason:
				"Lịch trình thực tế bị rút ngắn 3 tiếng so với mô tả mà không có thông báo trước cho đoàn.",
			status: "reviewing",
		},
		{
			reporterId: camperId,
			targetType: "review",
			targetId: "b1111111-1111-4111-8111-111111111111",
			reason: "Đánh giá chứa ngôn từ thô tục, mang tính công kích và vu khống hướng dẫn viên.",
			status: "actioned",
		},
		{
			reporterId: camperLanId,
			targetType: "review",
			targetId: "b2222222-2222-4222-8222-222222222222",
			reason: "Báo cáo nội dung spam quảng cáo dịch vụ du lịch bên ngoài không liên quan.",
			status: "rejected",
		},
	];

	for (const report of sampleReports) {
		await ds.query('DELETE FROM "content_reports" WHERE "reason" = $1', [report.reason]);
		await ds.query(
			`INSERT INTO "content_reports" ("reporter_id", "target_type", "target_id", "reason", "status")
			 VALUES ($1, $2, $3, $4, $5)`,
			[report.reporterId, report.targetType, report.targetId, report.reason, report.status]
		);
	}

	console.log(
		`[seed:content-reports] ✅ Seeded ${sampleReports.length} content reports across multiple moderation statuses.`
	);
}

// ==========================================================================
// [10/10] SOS & EMERGENCY ALERTS (CTMS-074, CTMS-077, CTMS-80)
// ==========================================================================

export async function seedSosAlerts(ds = dataSource): Promise<void> {
	if (!ds.isInitialized) {
		await ds.initialize();
	}

	const [camperRows, hostRows] = (await Promise.all([
		ds.query('SELECT "id" FROM "users" WHERE "email" = $1', ["camper@ctms.local"]),
		ds.query('SELECT "id" FROM "users" WHERE "email" = $1', ["host@ctms.local"]),
	])) as [Array<{ id: string }>, Array<{ id: string }>];

	const camperId = camperRows[0]?.id;
	const hostId = hostRows[0]?.id;
	if (!camperId || !hostId) {
		console.log("[seed:sos] ⚠️ Camper or Host account not found, skipping.");
		return;
	}

	const tripId = "a1736fee-62be-4991-9478-a62288e9b80a";
	const tripRows = (await ds.query('SELECT "id" FROM "trips" WHERE "id" = $1', [tripId])) as Array<{
		id: string;
	}>;
	if (tripRows.length === 0) {
		console.log(`[seed:sos] ⚠️ Trip ${tripId} not found, skipping.`);
		return;
	}

	// Ensure Host owns this demo sync trip for authorized SOS handling (AC1)
	await ds.query('UPDATE "trips" SET "host_id" = $1 WHERE "id" = $2', [hostId, tripId]);

	// Clean existing seeded demo SOS alerts & audit logs
	const demoAlertIds = [
		"e0500000-0000-4000-8000-000000000001",
		"e0500000-0000-4000-8000-000000000002",
		"e0500000-0000-4000-8000-000000000003",
		"e0500000-0000-4000-8000-000000000004",
	];
	await ds.query('DELETE FROM "audit_logs" WHERE "target_id" = ANY($1)', [demoAlertIds]);
	await ds.query('DELETE FROM "sos_alerts" WHERE "id" = ANY($1)', [demoAlertIds]);

	// 1. ACTIVE SOS Alert: Ready for Host to test "Tiếp nhận" (Acknowledge)
	await ds.query(
		`INSERT INTO "sos_alerts" (
			"id", "trip_id", "sender_id", "emergency_type", "location", "battery_level",
			"event_time", "status", "received_at", "created_at", "updated_at"
		 ) VALUES (
			$1, $2, $3, 'medical',
			ST_SetSRID(ST_MakePoint(108.2345, 16.0543), 4326)::geography, 88,
			now() - interval '15 minutes', 'active', now() - interval '15 minutes', now() - interval '15 minutes', now() - interval '15 minutes'
		 )`,
		["e0500000-0000-4000-8000-000000000001", tripId, camperId]
	);

	// 2. ACKNOWLEDGED SOS Alert: Ready for Host to test "Đóng SOS" (Close with resolution note)
	await ds.query(
		`INSERT INTO "sos_alerts" (
			"id", "trip_id", "sender_id", "emergency_type", "location", "battery_level",
			"event_time", "status", "acknowledged_by", "acknowledged_at",
			"received_at", "created_at", "updated_at"
		 ) VALUES (
			$1, $2, $3, 'injury',
			ST_SetSRID(ST_MakePoint(108.2310, 16.0520), 4326)::geography, 75,
			now() - interval '30 minutes', 'acknowledged', $4, now() - interval '20 minutes',
			now() - interval '30 minutes', now() - interval '30 minutes', now() - interval '20 minutes'
		 )`,
		["e0500000-0000-4000-8000-000000000002", tripId, camperId, hostId]
	);
	await ds.query(
		`INSERT INTO "audit_logs" ("actor_id", "action", "target_type", "target_id", "before", "after", "created_at")
		 VALUES ($1, 'SOS_ACKNOWLEDGED', 'sos_alert', $2, '{"status": "active"}'::jsonb, '{"status": "acknowledged"}'::jsonb, now() - interval '20 minutes')`,
		[hostId, "e0500000-0000-4000-8000-000000000002"]
	);

	// 3. CLOSED SOS Alert: Terminal state verification (cannot be reopened / resolution note preserved)
	await ds.query(
		`INSERT INTO "sos_alerts" (
			"id", "trip_id", "sender_id", "emergency_type", "location", "battery_level",
			"event_time", "status", "acknowledged_by", "acknowledged_at", "closed_by", "closed_at", "resolution_note",
			"received_at", "created_at", "updated_at"
		 ) VALUES (
			$1, $2, $3, 'lost',
			ST_SetSRID(ST_MakePoint(108.2280, 16.0490), 4326)::geography, 60,
			now() - interval '2 hours', 'closed', $4, now() - interval '1 hour 45 minutes',
			$4, now() - interval '1 hour',
			'Đã tìm thấy camper tại trạm kiểm lâm số 2, sức khỏe ổn định và đã đoàn tụ cùng đoàn.',
			now() - interval '2 hours', now() - interval '2 hours', now() - interval '1 hour'
		 )`,
		["e0500000-0000-4000-8000-000000000003", tripId, camperId, hostId]
	);
	await ds.query(
		`INSERT INTO "audit_logs" ("actor_id", "action", "target_type", "target_id", "before", "after", "created_at")
		 VALUES
		 ($1, 'SOS_ACKNOWLEDGED', 'sos_alert', $2, '{"status": "active"}'::jsonb, '{"status": "acknowledged"}'::jsonb, now() - interval '1 hour 45 minutes'),
		 ($1, 'SOS_CLOSED', 'sos_alert', $2, '{"status": "acknowledged"}'::jsonb, '{"status": "closed", "resolution_note": "Đã tìm thấy camper tại trạm kiểm lâm số 2, sức khỏe ổn định."}'::jsonb, now() - interval '1 hour')`,
		[hostId, "e0500000-0000-4000-8000-000000000003"]
	);

	// 4. CANCELLED SOS Alert: Accidental SOS cancellation flow preservation (CTMS-077)
	await ds.query(
		`INSERT INTO "sos_alerts" (
			"id", "trip_id", "sender_id", "emergency_type", "location", "battery_level",
			"event_time", "status", "cancelled_by", "cancelled_at", "cancellation_reason",
			"received_at", "created_at", "updated_at"
		 ) VALUES (
			$1, $2, $3, 'other',
			ST_SetSRID(ST_MakePoint(108.2250, 16.0510), 4326)::geography, 92,
			now() - interval '3 hours', 'cancelled', $3, now() - interval '2 hours 55 minutes',
			'Cấn nút SOS trong ba lô khi dừng nghỉ chân tại trạm 1',
			now() - interval '3 hours', now() - interval '3 hours', now() - interval '2 hours 55 minutes'
		 )`,
		["e0500000-0000-4000-8000-000000000004", tripId, camperId]
	);
	await ds.query(
		`INSERT INTO "audit_logs" ("actor_id", "action", "target_type", "target_id", "before", "after", "reason", "created_at")
		 VALUES ($1, 'SOS_CANCELLED', 'sos_alert', $2, '{"status": "active"}'::jsonb, '{"status": "cancelled"}'::jsonb, 'Cấn nút SOS trong ba lô khi dừng nghỉ chân tại trạm 1', now() - interval '2 hours 55 minutes')`,
		[camperId, "e0500000-0000-4000-8000-000000000004"]
	);

	console.log(
		"[seed:sos] ✅ Seeded 4 demo SOS alerts for CTMS-80 & CTMS-077 (ACTIVE, ACKNOWLEDGED, CLOSED, CANCELLED) with audit logs."
	);
}

// ==========================================================================
// [11/11] TRIP INCIDENT MANAGEMENT SCENARIOS (CTMS-086)
// ==========================================================================

export async function seedManageTripIncidents(
	ds = dataSource
): Promise<{ ongoingTripId: string | null; incidentCount: number }> {
	if (!ds.isInitialized) {
		await ds.initialize();
	}

	console.log("[seed:incidents] 🛠️ Seeding CTMS-086 Trip Incident Management scenarios...");

	// 1. Fetch Accounts
	const [hostRows, porterRows, camperRows] = (await Promise.all([
		ds.query('SELECT "id" FROM "users" WHERE "email" = $1', ["host@ctms.local"]),
		ds.query('SELECT "id" FROM "users" WHERE "email" = $1', ["porter@ctms.local"]),
		ds.query('SELECT "id" FROM "users" WHERE "email" = $1', ["camper@ctms.local"]),
	])) as [Array<{ id: string }>, Array<{ id: string }>, Array<{ id: string }>];

	if (hostRows.length === 0 || porterRows.length === 0 || camperRows.length === 0) {
		console.warn(
			"[seed:incidents] ⚠️ Host, Porter or Camper account not found. Skipping incident scenarios."
		);
		return { ongoingTripId: null, incidentCount: 0 };
	}

	const hostId = hostRows[0].id;
	const porterId = porterRows[0].id;
	const camperId = camperRows[0].id;

	const inc1Id = "c1000000-0000-4000-8000-000000000001";
	const ongoingTripRows: Array<{ id: string }> = await ds.query(
		`SELECT t.id FROM trips t
		 LEFT JOIN trip_incidents i ON i.trip_id = t.id AND i.id = $2
		 WHERE t.host_id = $1 AND (i.id IS NOT NULL OR t.status = 'ongoing' OR t.title ILIKE '%Sơn Trà Sunset%')
		 ORDER BY (i.id IS NOT NULL) DESC, (t.id = $3) DESC, t.created_at DESC
		 LIMIT 1`,
		[hostId, inc1Id, DEMO_OFFLINE_BUFFER_TRIP_ID]
	);

	if (ongoingTripRows.length === 0) {
		console.warn("[seed:incidents] ⚠️ Ongoing trip not found. Skipping incident scenarios.");
		return { ongoingTripId: null, incidentCount: 0 };
	}

	const ongoingTripId = ongoingTripRows[0].id;

	await ds.transaction(async (manager) => {
		// Incident 1: OPEN (Chưa phân công, chờ xử lý)
		const inserted1: { id: string }[] = await manager.query(
			`INSERT INTO "trip_incidents" (
				"id", "trip_id", "reporter_id", "assigned_to", "category", "severity", "status",
				"description", "occurred_at", "location", "location_accuracy_meters", "location_captured_at",
				"location_status", "captured_offline", "received_at"
			 ) VALUES (
				$1, $2, $3, NULL, 'route_obstruction', 'medium', 'open',
				'Cành cây lớn gãy chắn lối đi qua trạm quan sát số 2. Cần người dọn dẹp cành lá để đoàn tiếp tục di chuyển an toàn.',
				now() - interval '45 minutes',
				ST_SetSRID(ST_MakePoint(108.280, 16.120), 4326)::geography, 10.0, now() - interval '45 minutes',
				'fresh', false, now() - interval '40 minutes'
			 ) ON CONFLICT ("id") DO NOTHING RETURNING "id"`,
			[inc1Id, ongoingTripId, porterId]
		);
		if (inserted1.length > 0)
			await manager.query(
				`INSERT INTO "incident_actions" (
				"id", "incident_id", "actor_id", "action", "from_status", "to_status", "note", "created_at"
			 ) VALUES (
				gen_random_uuid(), $1, $2, 'reported', NULL, 'open',
				'Porter phát hiện chướng ngại vật khi dẫn đoàn qua km số 3.', now() - interval '40 minutes'
			 );`,
				[inc1Id, porterId]
			);

		// Incident 2: INVESTIGATING (Đang điều tra/xử lý, đã phân công cho Porter)
		const inc2Id = "c1000000-0000-4000-8000-000000000002";
		const inserted2: { id: string }[] = await manager.query(
			`INSERT INTO "trip_incidents" (
				"id", "trip_id", "reporter_id", "assigned_to", "category", "severity", "status",
				"description", "occurred_at", "location", "location_accuracy_meters", "location_captured_at",
				"location_status", "captured_offline", "received_at"
			 ) VALUES (
				$1, $2, $3, $4, 'injury', 'high', 'investigating',
				'Nguyễn Văn An bị trượt chân trên dốc đá gần Bãi Rạng. Cần sơ cứu vết thương và theo dõi sức khỏe.',
				now() - interval '120 minutes',
				ST_SetSRID(ST_MakePoint(108.290, 16.115), 4326)::geography, 8.5, now() - interval '120 minutes',
				'fresh', false, now() - interval '115 minutes'
			 ) ON CONFLICT ("id") DO NOTHING RETURNING "id"`,
			[inc2Id, ongoingTripId, camperId, porterId]
		);
		if (inserted2.length > 0)
			await manager.query(
				`INSERT INTO "incident_actions" (
				"id", "incident_id", "actor_id", "action", "from_status", "to_status", "note", "created_at"
			 ) VALUES
			 (gen_random_uuid(), $1, $2, 'reported', NULL, 'open', 'Camper thông báo chấn thương nhẹ ở mắt cá chân.', now() - interval '115 minutes'),
			 (gen_random_uuid(), $1, $3, 'assigned', NULL, NULL, 'Host phân công Porter Nguyễn Minh Sơn tiếp cận hiện trường để hỗ trợ.', now() - interval '110 minutes'),
			 (gen_random_uuid(), $1, $4, 'status_changed', 'open', 'investigating', 'Đã tiếp cận camper, đang tiến hành rửa vết thương bằng nước muối và băng bó.', now() - interval '90 minutes');`,
				[inc2Id, camperId, hostId, porterId]
			);

		// Incident 3: RESOLVED (Đã khắc phục xong, người phụ trách là Host)
		const inc3Id = "c1000000-0000-4000-8000-000000000003";
		const inserted3: { id: string }[] = await manager.query(
			`INSERT INTO "trip_incidents" (
				"id", "trip_id", "reporter_id", "assigned_to", "category", "severity", "status",
				"description", "occurred_at", "location", "location_accuracy_meters", "location_captured_at",
				"location_status", "captured_offline", "received_at"
			 ) VALUES (
				$1, $2, $3, $3, 'equipment_failure', 'medium', 'resolved',
				'Gió biển giật mạnh làm cong cọc lều số 3 tại khu vực bãi cắm trại. Đã thay thế bằng cọc nhôm dự phòng.',
				now() - interval '180 minutes',
				NULL, NULL, NULL,
				'unavailable', false, now() - interval '175 minutes'
			 ) ON CONFLICT ("id") DO NOTHING RETURNING "id"`,
			[inc3Id, ongoingTripId, hostId]
		);
		if (inserted3.length > 0)
			await manager.query(
				`INSERT INTO "incident_actions" (
				"id", "incident_id", "actor_id", "action", "from_status", "to_status", "note", "created_at"
			 ) VALUES
			 (gen_random_uuid(), $1, $2, 'reported', NULL, 'open', 'Kiểm tra trang thiết bị trước giờ hạ trại.', now() - interval '175 minutes'),
			 (gen_random_uuid(), $1, $2, 'assigned', NULL, NULL, 'Host tự tiếp nhận và xử lý trang thiết bị.', now() - interval '170 minutes'),
			 (gen_random_uuid(), $1, $2, 'status_changed', 'open', 'investigating', 'Đang kiểm tra lều dự phòng từ kho vật dụng dã ngoại.', now() - interval '160 minutes'),
			 (gen_random_uuid(), $1, $2, 'status_changed', 'investigating', 'resolved', 'Đã thay cọc dự phòng và cố định lại dây neo, các camper sinh hoạt an toàn.', now() - interval '140 minutes');`,
				[inc3Id, hostId]
			);

		// Incident 4: CLOSED (Đã đóng - Terminal State)
		const inc4Id = "c1000000-0000-4000-8000-000000000004";
		const inserted4: { id: string }[] = await manager.query(
			`INSERT INTO "trip_incidents" (
				"id", "trip_id", "reporter_id", "assigned_to", "category", "severity", "status",
				"description", "occurred_at", "location", "location_accuracy_meters", "location_captured_at",
				"location_status", "captured_offline", "received_at"
			 ) VALUES (
				$1, $2, $3, $4, 'lost_member', 'low', 'closed',
				'Một thành viên rẽ nhầm nhánh đường mòn phụ khi chụp ảnh. Porter dẫn đoàn đã tìm thấy và đưa về đoàn sau 15 phút.',
				now() - interval '240 minutes',
				ST_SetSRID(ST_MakePoint(108.260, 16.110), 4326)::geography, 15.0, now() - interval '240 minutes',
				'fresh', false, now() - interval '235 minutes'
			 ) ON CONFLICT ("id") DO NOTHING RETURNING "id"`,
			[inc4Id, ongoingTripId, camperId, porterId]
		);
		if (inserted4.length > 0)
			await manager.query(
				`INSERT INTO "incident_actions" (
				"id", "incident_id", "actor_id", "action", "from_status", "to_status", "note", "created_at"
			 ) VALUES
			 (gen_random_uuid(), $1, $2, 'reported', NULL, 'open', 'Báo cáo lạc thành viên qua app ngoại tuyến.', now() - interval '235 minutes'),
			 (gen_random_uuid(), $1, $3, 'assigned', NULL, NULL, 'Host phân công porter dẫn đường quay lại tìm kiếm.', now() - interval '230 minutes'),
			 (gen_random_uuid(), $1, $4, 'status_changed', 'open', 'investigating', 'Đang rà soát theo dấu chân tại ngã ba Suối Mơ.', now() - interval '225 minutes'),
			 (gen_random_uuid(), $1, $4, 'status_changed', 'investigating', 'resolved', 'Đã tìm thấy thành viên, tình trạng sức khỏe tốt.', now() - interval '210 minutes'),
			 (gen_random_uuid(), $1, $3, 'status_changed', 'resolved', 'closed', 'Đoàn đã tập trung đầy đủ, đóng sự cố an toàn.', now() - interval '200 minutes');`,
				[inc4Id, camperId, hostId, porterId]
			);
	});

	console.log(
		`[seed:incidents] ✅ Seeded 4 demo incidents (open, investigating, resolved, closed) with full audit actions for trip: ${ongoingTripId}`
	);

	return { ongoingTripId, incidentCount: 4 };
}

// ==========================================================================
// MASTER RUNNER & SUMMARY
// ==========================================================================

/** CTMS-388: additive review scenarios; never resets unrelated development data. */
export async function seedTripReviewScenarios(ds = dataSource, titlesOnly = false): Promise<void> {
	if (process.env.NODE_ENV === "production") throw new Error("Review seed is development-only");
	if (!ds.isInitialized) await ds.initialize();
	await ds.transaction(async (manager) => {
		const accounts: Array<{ id: string; role: string }> = await manager.query(
			"SELECT id, role FROM users WHERE email IN ('host@ctms.local','camper@ctms.local') AND status='active'"
		);
		const host = accounts.find((item) => item.role === "host");
		const camper = accounts.find((item) => item.role === "camper");
		if (!host || !camper)
			throw new Error("Existing active demo Host and Camper accounts are required");
		const routes: Array<{ id: string }> = await manager.query(
			"SELECT id FROM trekking_routes WHERE host_id=$1 ORDER BY created_at LIMIT 1",
			[host.id]
		);
		if (!routes[0]) throw new Error("Existing demo Host Route is required");
		const scenarios = [
			{
				key: "1",
				title: "Sơn Trà",
				hours: 1,
				noShow: false,
				saved: false,
			},
			{ key: "2", title: "Hải Vân", hours: 2, noShow: false, saved: true },
			{ key: "6", title: "Ngũ Hành Sơn", hours: 1, noShow: false, saved: false },
			{
				key: "5",
				title: "Bà Nà – Đường rừng buổi sớm",
				hours: 48,
				noShow: false,
				saved: true,
			},
			{
				key: "3",
				title: "Bà Nà — Hết hạn đánh giá",
				hours: 80,
				noShow: false,
				saved: true,
			},
			{
				key: "4",
				title: "Hòa Bắc — Không tham gia",
				hours: 1,
				noShow: true,
				saved: false,
			},
		];
		for (const scenario of scenarios) {
			const tripId = `d3880000-0000-4000-8000-00000000000${scenario.key}`;
			const bookingId = `d3880000-0000-4000-8001-00000000000${scenario.key}`;
			const memberId = `d3880000-0000-4000-8002-00000000000${scenario.key}`;
			await manager.query(
				`INSERT INTO trips (id,host_id,route_id,title,trip_type,duration_nights,starts_at,ends_at,meeting_point,booking_deadline,capacity_min,capacity_max,seats_taken,price_per_person,status)
				VALUES ($1,$2,$3,$4,'day_trip',0,now()-interval '4 days',now()-interval '3 days',ST_GeogFromText('POINT(108.22 16.04)'),now()-interval '5 days',1,10,1,0,'completed') ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title`,
				[tripId, host.id, routes[0].id, scenario.title]
			);
			if (titlesOnly) continue;
			await manager.query(
				`INSERT INTO bookings (id,trip_id,user_id,num_people,status,payment_status,completed_at) VALUES ($1,$2,$3,1,'completed','not_required',now()-make_interval(hours=>$4)) ON CONFLICT (id) DO UPDATE SET completed_at=EXCLUDED.completed_at`,
				[bookingId, tripId, camper.id, scenario.hours]
			);
			await manager.query(
				`INSERT INTO booking_members (id,booking_id,user_id,is_primary,member_status,checked_in_at,no_show_at)
				VALUES ($1,$2,$3,true,$4::booking_member_status,CASE WHEN $4::booking_member_status='joined' THEN now()-interval '4 days' ELSE NULL END,CASE WHEN $4::booking_member_status='no_show' THEN now()-interval '4 days' ELSE NULL END) ON CONFLICT (id) DO NOTHING`,
				[memberId, bookingId, camper.id, scenario.noShow ? "no_show" : "joined"]
			);
			await manager.query(
				"UPDATE bookings b SET trip_starts_at_snapshot=t.starts_at, trip_ends_at_snapshot=t.ends_at FROM trips t WHERE b.id=$1 AND t.id=b.trip_id",
				[bookingId]
			);
			if (scenario.saved) {
				// Existing review content is retained when refreshing these demo scenarios.
				for (const target of ["trip", "host"]) {
					await manager.query(
						`WITH inserted AS (
						INSERT INTO trip_reviews (booking_id,member_id,reviewer_id,trip_id,host_id,target,target_id,rating,comment,created_at,updated_at)
						VALUES ($1,$2,$3,$4,$5,$6,$7,4,'Dữ liệu seed: chuyến đi được tổ chức tốt.',now()-($8::double precision * interval '1 hour'),now()-($8::double precision * interval '1 hour')) ON CONFLICT DO NOTHING RETURNING *
					) INSERT INTO trip_review_revisions (review_id,revision,rating,comment,recorded_at) SELECT id,revision,rating,comment,updated_at FROM inserted`,
						[
							bookingId,
							memberId,
							camper.id,
							tripId,
							host.id,
							target,
							target === "trip" ? tripId : host.id,
							scenario.hours - 0.5,
						]
					);
				}
			}
		}
	});
}

/** CTMS-390: opt-in Android review scenarios using existing local accounts. */
async function seedPorterReviewScenarios(ds = dataSource): Promise<void> {
	if (process.env.NODE_ENV === "production") throw new Error("Local review data only");
	const database = new URL(process.env.DATABASE_URL ?? "postgresql://localhost/ctms");
	if (!["localhost", "127.0.0.1", "[::1]"].includes(database.hostname)) {
		throw new Error("Porter review scenarios require a local database");
	}
	if (!ds.isInitialized) await ds.initialize();
	await ds.transaction(async (manager) => {
		const accounts: Array<{ id: string; role: string }> = await manager.query(
			`SELECT id, role FROM users WHERE status='active' AND
			(email, role::text) IN (('host@ctms.local','host'),('camper@ctms.local','camper'),
				('porter@ctms.local','porter'))`
		);
		const host = accounts.find((account) => account.role === "host");
		const camper = accounts.find((account) => account.role === "camper");
		const porter = accounts.find((account) => account.role === "porter");
		if (!host || !camper || !porter)
			throw new Error("Existing Host, Camper and Porter accounts are required");
		const routes: Array<{ id: string }> = await manager.query(
			"SELECT id FROM trekking_routes WHERE host_id=$1 AND name ILIKE '%Sơn Trà%' ORDER BY created_at,id LIMIT 1",
			[host.id]
		);
		const route = routes[0];
		if (!route) throw new Error("An existing Sơn Trà route owned by the local Host is required");
		const scenarios = [
			{ key: 1, title: "Trekking Sơn Trà – Đón bình minh", hours: 1, status: "assigned" },
			{ key: 2, title: "Trekking Sơn Trà – Lối mòn ven biển", hours: 2, status: "unassigned" },
			{ key: 3, title: "Trekking Sơn Trà – Đỉnh Bàn Cờ", hours: 48, status: "assigned" },
		];
		for (const scenario of scenarios) {
			const tripId = `d3900000-0000-4000-8000-00000000000${scenario.key}`;
			const bookingId = `d3900000-0000-4000-8001-00000000000${scenario.key}`;
			const memberId = `d3900000-0000-4000-8002-00000000000${scenario.key}`;
			await manager.query(
				`INSERT INTO trips (id,host_id,route_id,title,trip_type,duration_nights,starts_at,ends_at,
					meeting_point,booking_deadline,capacity_min,capacity_max,seats_taken,price_per_person,status)
				VALUES ($1,$2,$3,$4,'day_trip',0,now()-make_interval(hours=>$5)-interval '4 hours',
					now()-make_interval(hours=>$5),ST_GeogFromText('POINT(108.28 16.12)'),
					now()-make_interval(hours=>$5)-interval '1 day',1,10,1,0,'completed')
				ON CONFLICT (id) DO NOTHING`,
				[tripId, host.id, route.id, scenario.title, scenario.hours]
			);
			await manager.query(
				`INSERT INTO bookings (id,trip_id,user_id,num_people,status,payment_status,completed_at,
					trip_starts_at_snapshot,trip_ends_at_snapshot)
				SELECT $1,t.id,$2,1,'completed','not_required',t.ends_at,t.starts_at,t.ends_at
				FROM trips t WHERE t.id=$3 ON CONFLICT (id) DO NOTHING`,
				[bookingId, camper.id, tripId]
			);
			await manager.query(
				`INSERT INTO booking_members (id,booking_id,user_id,is_primary,member_status,checked_in_at)
				SELECT $1,b.id,$2,true,'joined',b.trip_starts_at_snapshot FROM bookings b WHERE b.id=$3
				ON CONFLICT (id) DO NOTHING`,
				[memberId, camper.id, bookingId]
			);
			await manager.query(
				"INSERT INTO trip_porters (trip_id,porter_id,status) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
				[tripId, porter.id, scenario.status]
			);
			if (scenario.key === 1) continue;
			// The retained scenario represents a review left before the assignment was removed.
			await manager.query(
				`WITH inserted AS (
					INSERT INTO porter_reviews (booking_id,member_id,reviewer_id,trip_id,porter_id,
						rating,comment,edit_expires_at,created_at,updated_at)
					SELECT b.id,$2,$3,b.trip_id,$4,5,'Anh Sơn hướng dẫn kỹ ở đoạn dốc và chờ cả đoàn tập hợp.',
						date_trunc('milliseconds',b.completed_at + interval '24 hours'),
						b.completed_at + interval '5 minutes', b.completed_at + interval '5 minutes'
					FROM bookings b WHERE b.id=$1 ON CONFLICT DO NOTHING RETURNING *
				)
				INSERT INTO porter_review_revisions (review_id,revision,rating,comment,recorded_at)
				SELECT id,revision,rating,comment,updated_at FROM inserted`,
				[bookingId, memberId, camper.id, porter.id]
			);
		}
	});
}

/** CTMS-412: source reviews and completed moderation and analysis scenarios. */
export async function seedReviewAnalysisScenarios(
	ds = dataSource,
	refreshVietnamese = false,
	demoNumber: 1 | 2 = 1
): Promise<void> {
	if (process.env.NODE_ENV === "production") throw new Error("Analysis seed is development-only");
	const database = new URL(
		process.env.DATABASE_URL ?? "postgresql://ctms:ctms@localhost:5432/ctms"
	);
	if (
		!["localhost", "127.0.0.1", "postgres"].includes(database.hostname) ||
		!["/ctms", "/ctms_test", "/ctms_dev"].includes(database.pathname)
	)
		throw new Error("Analysis seed requires a local development/test database");
	if (!ds.isInitialized) await ds.initialize();
	const comments: ReadonlyArray<readonly [number, string]> = [
		[
			5,
			"Cảnh quan Sơn Trà rất đẹp, khâu tổ chức chu đáo và lịch trình phù hợp. Tôi có đủ thời gian nghỉ và chụp ảnh.",
		],
		[
			4,
			"Cảnh quan đẹp và mọi người trong nhóm thân thiện. Lịch trình rõ ràng, tuy nhiên chặng đi bộ đầu tiên hơi gấp.",
		],
		[
			2,
			"Điểm tập trung thông báo muộn, nhóm phải chờ khá lâu. Mong lần sau tổ chức đúng giờ và hướng dẫn rõ hơn.",
		],
		[
			5,
			"Hướng dẫn an toàn đầy đủ trước khi đi. Các điểm nghỉ hợp lý, tôi thấy yên tâm trong suốt hành trình.",
		],
		[
			3,
			"Phong cảnh rất đẹp, nhưng tiện nghi ở điểm nghỉ trưa chưa sạch sẽ. Nhìn chung trải nghiệm tốt nhưng vẫn cần cải thiện.",
		],
		[
			4,
			"Giá tour khá hợp lý so với trải nghiệm, đồ ăn vừa đủ. Phần giao tiếp trước chuyến đi cần phản hồi nhanh hơn.",
		],
		[
			1,
			"Điểm tập trung thay đổi mà không thông báo rõ ràng. Cách trao đổi thông tin và tổ chức cần cải thiện nhiều.",
		],
		[
			5,
			"Lịch trình hợp lý, nhóm đi đúng tốc độ và được hỗ trợ khi cần. Cảnh biển lúc bình minh rất đáng nhớ.",
		],
		[
			3,
			"Chuyến đi đúng như mô tả. Không có vấn đề lớn, nhưng chưa có hoạt động nào thật sự nổi bật.",
		],
		[
			4,
			"Hướng dẫn an toàn rõ ràng và hỗ trợ tận tình. Một số điểm nghỉ nên có thêm bóng mát và nước uống.",
		],
		[
			2,
			"Lịch trình hơi dày, thời gian nghỉ ít. Nhà vệ sinh ở điểm dừng chưa sạch nên trải nghiệm chưa thoải mái.",
		],
		[
			5,
			"Cảnh biển tuyệt đẹp, kế hoạch chu đáo và thông tin trước khi khởi hành đầy đủ. Trải nghiệm xứng đáng với chi phí.",
		],
		[
			4,
			"Tổ chức tốt, thông tin chi phí minh bạch. Tôi thích các điểm ngắm cảnh, mong có thêm thời gian tìm hiểu thiên nhiên.",
		],
		[
			3,
			"Trải nghiệm ở mức trung bình. Tuyến đi đúng mô tả và tiện nghi cơ bản vẫn đáp ứng nhu cầu.",
		],
		[
			2,
			"Chi phí phát sinh chưa được giải thích rõ trước chuyến đi. Cảnh đẹp nhưng tôi chưa hài lòng về cách trao đổi.",
		],
		[
			5,
			"Rất hài lòng với sự hỗ trợ và cách hướng dẫn an toàn. Cả nhóm phối hợp tốt, hành trình nhẹ nhàng và vui vẻ.",
		],
	];
	await ds.transaction(async (manager) => {
		const accounts: { id: string; email: string }[] = await manager.query(
			"SELECT id, email FROM users WHERE email IN ('host@ctms.local','camper@ctms.local') AND status='active'"
		);
		const host = accounts.find((account) => account.email === "host@ctms.local");
		const camper = accounts.find((account) => account.email === "camper@ctms.local");
		if (!host || !camper)
			throw new Error("Review analysis seed requires active Host and Camper accounts");
		let [route]: { id: string }[] = await manager.query(
			"SELECT id FROM trekking_routes WHERE host_id=$1 AND name LIKE '%Sơn Trà%' ORDER BY created_at LIMIT 1",
			[host.id]
		);
		if (!route) {
			[route] = await manager.query(
				"SELECT id FROM trekking_routes WHERE host_id=$1 ORDER BY created_at LIMIT 1",
				[host.id]
			);
		}
		if (!route) throw new Error("Existing demo Host Route required");
		const tripId = `d4120000-0000-4000-8004-${String(demoNumber).padStart(12, "0")}`;
		const title =
			demoNumber === 1
				? "Khám phá Sơn Trà – Trải nghiệm thiên nhiên"
				: "Khám phá Sơn Trà – Bình minh trên biển";
		const description =
			demoNumber === 1
				? "Đi bộ qua rừng bán đảo Sơn Trà, ghé các điểm ngắm biển và nghỉ chân dưới tán cây."
				: "Khởi hành sớm để đón bình minh trên bán đảo Sơn Trà, sau đó đi bộ dọc các lối mòn ven biển.";
		const legacyDescription =
			"Chuyến đi mẫu phục vụ kiểm thử phân tích đánh giá, gồm 32 nhận xét tiếng Việt.";
		await manager.query(
			`INSERT INTO trips(id,host_id,route_id,title,description,trip_type,duration_nights,starts_at,ends_at,meeting_point,booking_deadline,capacity_min,capacity_max,seats_taken,price_per_person,status)
   VALUES($1,$2,$3,$4,$5,'day_trip',0,now()-interval '4 days',now()-interval '3 days',ST_GeogFromText('POINT(108.22 16.04)'),now()-interval '5 days',1,40,32,0,'completed')
   ON CONFLICT(id) DO UPDATE
   SET description = EXCLUDED.description || substring(trips.description FROM char_length($6::text) + 1)
   WHERE starts_with(trips.description, $6)`,
			[tripId, host.id, route.id, title, description, legacyDescription]
		);

		await manager.query(
			"INSERT INTO trip_review_analysis_slots (id) VALUES (1), (2) ON CONFLICT (id) DO NOTHING"
		);

		const batchId = `d4120000-0000-4000-8006-${String(demoNumber).padStart(12, "0")}`;
		await manager.query(
			`INSERT INTO trip_review_analysis_batches(
				id, trip_id, requester_id, provider, model, config_version, prompt_version, status, created_at, completed_at
			) VALUES (
				$1, $2, $3, 'gemini', 'gemini-3.1-flash-lite', 'gemini-v1', 'v1', 'succeeded', now() - interval '2 days', now() - interval '2 days'
			) ON CONFLICT (id) DO NOTHING`,
			[batchId, tripId, host.id]
		);

		const reviewsToRevise: string[] = [];
		const legacyReviewerSurnames = ["Nguyễn", "Trần", "Lê", "Phạm", "Võ", "Hoàng", "Đặng", "Bùi"];
		const legacyReviewerGivenNames = [
			"Minh Khang",
			"Thu Hà",
			"Quốc Huy",
			"Thanh Mai",
			"Đức Anh",
			"Ngọc Linh",
			"Gia Bảo",
			"Phương Thảo",
		];
		for (let index = 0; index < 32; index++) {
			const suffix = String(index + 1 + (demoNumber - 1) * 100).padStart(12, "0");
			const bookingId = `d4120000-0000-4000-8001-${suffix}`;
			const memberId = `d4120000-0000-4000-8002-${suffix}`;
			const reviewId = `d4120000-0000-4000-8003-${suffix}`;
			const isQuarantinedDemo =
				(demoNumber === 1 && index === 9) || (demoNumber === 2 && index === 9);
			const isFlaggedHarassment =
				(demoNumber === 1 && index === 7) || (demoNumber === 2 && index === 7);
			const isFlaggedProfanity =
				(demoNumber === 1 && index === 8) || (demoNumber === 2 && index === 8);
			const isHiddenDemo = demoNumber === 1 && index === 10;
			const isResolvedDemo = demoNumber === 1 && index === 11;

			let [rating, comment] = comments[index % comments.length];
			if (isFlaggedHarassment) {
				rating = 1;
				comment =
					demoNumber === 1
						? "Porter béo ục ịch, đi chậm như rùa bò làm hỏng cả chuyến đi. Nhìn người vừa lùn vừa xấu vừa bẩn bựa không chịu nổi, ban tổ chức đuổi ngay thằng này đi!"
						: "Con bé hướng dẫn viên mặt mụn xấu xí, người thì gầy gò thô kệch nhìn phát tởm, nói chuyện thì vô duyên không có não.";
			} else if (isFlaggedProfanity) {
				rating = 1;
				comment =
					demoNumber === 1
						? "Chuyến đi như cái đ** c**, lũ làm ăn thất đức lừa đảo vcl, đồ ăn như cho chó ăn, đ* mẹ làm ăn tắc trách thế này mà cũng mở tour à!"
						: "Dịch vụ rác rưởi vcl, đcm tụi bay lừa tiền khách à? Đ*o bao giờ quay lại cái tour hãm tài này nữa.";
			} else if (isHiddenDemo) {
				rating = 1;
				comment = "Hướng dẫn viên ngu như bò, bọn lừa đảo đ** có tâm, cút mẹ chúng mày đi.";
			} else if (isResolvedDemo) {
				comment = "Tour bán phá giá, liên hệ Zalo 0905123456 mua vé giá rẻ giảm 50% ngay hôm nay.";
			}

			if (refreshVietnamese) {
				await manager.query(
					`WITH changed AS (
                  UPDATE trip_reviews SET comment=$2, rating=$4, revision=revision+1, updated_at=clock_timestamp()
                  WHERE id=$1 AND trip_id=$3 AND revision=1 AND (comment IS DISTINCT FROM $2 OR rating IS DISTINCT FROM $4) RETURNING *)
                  INSERT INTO trip_review_revisions(review_id,revision,rating,comment,recorded_at)
                  SELECT id,revision,rating,comment,updated_at FROM changed`,
					[reviewId, comment, tripId, rating]
				);
			}

			await manager.query("UPDATE users SET full_name=$2 WHERE id=$1 AND full_name=$3", [
				`d4120000-0000-4000-8000-${suffix}`,
				`${legacyReviewerSurnames[index % 8]} ${legacyReviewerGivenNames[Math.floor(index / 8) + (demoNumber - 1) * 4]}`,
				`Camper Demo ${index + 1}`,
			]);
			await manager.query(
				`INSERT INTO bookings(id,trip_id,user_id,num_people,status,payment_status,completed_at,trip_starts_at_snapshot,trip_ends_at_snapshot)
    SELECT $1,id,$3,1,'completed','not_required',ends_at,starts_at,ends_at FROM trips WHERE id=$2 ON CONFLICT(id) DO NOTHING`,
				[bookingId, tripId, camper.id]
			);
			await manager.query(
				`INSERT INTO booking_members(id,booking_id,user_id,is_primary,member_status,checked_in_at)
    SELECT $1,b.id,b.user_id,true,'joined',t.starts_at
    FROM bookings b JOIN trips t ON t.id=b.trip_id WHERE b.id=$2 AND t.id=$3
    ON CONFLICT(id) DO NOTHING`,
				[memberId, bookingId, tripId]
			);
			const insertedReviews: { review_id: string }[] = await manager.query(
				`WITH inserted AS (INSERT INTO trip_reviews(id,booking_id,member_id,reviewer_id,trip_id,host_id,target,target_id,rating,comment,created_at,updated_at)
    SELECT $1,m.booking_id,m.id,m.user_id,t.id,t.host_id,'trip',t.id,$4,$5,
      t.ends_at - ((32 - $6) || ' days')::interval + (($6 * 3) || ' hours')::interval,
      t.ends_at - ((32 - $6) || ' days')::interval + (($6 * 3) || ' hours')::interval
    FROM booking_members m JOIN bookings b ON b.id=m.booking_id JOIN trips t ON t.id=b.trip_id
    WHERE m.id=$2 AND t.id=$3 ON CONFLICT DO NOTHING RETURNING *)
    INSERT INTO trip_review_revisions(review_id,revision,rating,comment,recorded_at)
    SELECT id,revision,rating,comment,updated_at FROM inserted RETURNING review_id`,
				[reviewId, memberId, tripId, rating, comment, index + 1]
			);
			if (insertedReviews.length === 0) continue;
			if (index >= 30) reviewsToRevise.push(reviewId);

			// CTMS-412: Seed completed moderation run, aspect sentiments, incident signals, and moderation flags
			const runId = `d4120000-0000-4000-8005-${suffix}`;

			await manager.query(
				`INSERT INTO trip_review_moderation_runs(
					id, review_id, source_revision, provider, model, config_version, prompt_version,
					text_scan_status, image_scan_status, aspects_status, incidents_status,
					attempts, created_at, completed_at
				) VALUES (
					$1, $2, 1, 'gemini', 'gemini-1.5-flash', 'v1.0', 'v1.0',
					'completed', $3, 'completed', 'completed',
					1, now() - interval '2 days', now() - interval '2 days'
				) ON CONFLICT (id) DO UPDATE SET aspects_status = 'completed', incidents_status = 'completed'`,
				[runId, reviewId, isQuarantinedDemo ? "completed" : "not_applicable"]
			);

			// Seed 4 aspect sentiments per review
			const safetySentiment = index < 25 ? "positive" : index < 29 ? "neutral" : "negative";
			const guideSentiment = index < 27 ? "positive" : index < 30 ? "neutral" : "negative";
			const equipSentiment = index < 21 ? "positive" : index < 28 ? "neutral" : "negative";
			const valueSentiment = index < 23 ? "positive" : index < 29 ? "neutral" : "negative";

			await manager.query(
				`INSERT INTO trip_review_aspect_sentiments(run_id, review_id, source_revision, aspect, sentiment, confidence, quote)
				 VALUES 
				 ($1, $2, 1, 'safety', $3, 0.95, 'Hướng dẫn an toàn rất chu đáo và chi tiết.'),
				 ($1, $2, 1, 'guide_support', $4, 0.96, 'Hướng dẫn viên nhiệt tình, hỗ trợ chu đáo suốt chuyến đi.'),
				 ($1, $2, 1, 'equipment', $5, 0.90, 'Trang thiết bị trekking và bộ sơ cứu được chuẩn bị tốt.'),
				 ($1, $2, 1, 'value', $6, 0.92, 'Trải nghiệm rất xứng đáng với chi phí bỏ ra.')
				 ON CONFLICT (run_id, aspect) DO UPDATE SET sentiment = EXCLUDED.sentiment`,
				[runId, reviewId, safetySentiment, guideSentiment, equipSentiment, valueSentiment]
			);

			// Seed completed batch analysis item for CTMS-107
			const itemId = `d4120000-0000-4000-8007-${suffix}`;
			const itemSentiment =
				rating >= 4
					? "positive"
					: rating === 3
						? index % 2 === 0
							? "neutral"
							: "mixed"
						: "negative";
			const itemTopics =
				rating >= 4
					? ["scenery", "itinerary", "organization"]
					: rating === 3
						? ["facilities", "scenery"]
						: ["organization", "communication"];
			const positiveSummaries = [
				"Cảnh quan Sơn Trà tuyệt đẹp, công tác tổ chức chu đáo và thời gian nghỉ ngắm cảnh hợp lý.",
				"Hướng dẫn viên tận tình, phổ biến an toàn rõ ràng và hỗ trợ đoàn nhiệt tình suốt chặng đi.",
				"Lịch trình đi bộ ven biển đón bình minh rất đáng nhớ, các điểm dừng chân bố trí hợp lý.",
				"Trang thiết bị bảo hộ và gậy trekking đầy đủ, chất lượng dịch vụ rất xứng đáng với chi phí.",
				"Không khí trong lành, nhóm đi hòa đồng vui vẻ và khâu hậu cần chuẩn bị chu đáo.",
				"Đoàn được hướng dẫn kỹ các quy tắc bảo vệ môi trường và giữ an toàn trên dốc đá.",
				"Trải nghiệm trekking bình minh tuyệt vời, thời gian chụp ảnh và nghỉ ngơi rất thoải mái.",
			];
			const neutralOrMixedSummaries = [
				"Phong cảnh đẹp nhưng tiện nghi vệ sinh ở điểm dừng chân buổi trưa cần được cải thiện.",
				"Giá tour hợp lý và đồ ăn vừa đủ, tuy nhiên tốc độ di chuyển chặng đầu hơi vội.",
				"Chuyến đi diễn ra đúng mô tả, dịch vụ ổn định nhưng chưa có nhiều hoạt động trải nghiệm đặc sắc.",
				"Cung đường đẹp và không khí thoáng đãng, tuy nhiên thông tin tập trung cần phản hồi nhanh hơn.",
			];
			const negativeSummaries = [
				"Thông báo đổi điểm tập trung sát giờ gây lúng túng cho khách, khâu tổ chức cần cải thiện.",
				"Lịch trình di chuyển khá gấp, ít thời gian nghỉ ngơi và thông tin trước chuyến đi chưa rõ ràng.",
				"Phát sinh chi phí phụ chưa được giải thích cặn kẽ trước khi khởi hành, cần minh bạch hơn.",
				"Hướng dẫn viên thiếu lắng nghe ý kiến thành viên trong đoàn, cần chấn chỉnh thái độ phục vụ.",
			];

			const itemSummary =
				rating >= 4
					? positiveSummaries[index % positiveSummaries.length]
					: rating === 3
						? neutralOrMixedSummaries[index % neutralOrMixedSummaries.length]
						: negativeSummaries[index % negativeSummaries.length];

			if (!isHiddenDemo) {
				await manager.query(
					`INSERT INTO trip_review_analysis_items(
						id, review_id, source_revision, provider, model, config_version, prompt_version,
						status, attempts, sentiment, topics, summary, confidence, actual_model, created_at, updated_at
					) VALUES (
						$1, $2, 1, 'gemini', 'gemini-3.1-flash-lite', 'gemini-v1', 'v1',
						'succeeded', 1, $3, $4::jsonb, $5, 0.94, 'gemini-3.1-flash-lite', now() - (($6 || ' days')::interval), now() - (($6 || ' days')::interval)
					) ON CONFLICT (review_id, source_revision, provider, model, config_version, prompt_version) DO UPDATE
					SET status='succeeded', sentiment=EXCLUDED.sentiment, topics=EXCLUDED.topics, summary=EXCLUDED.summary, created_at=EXCLUDED.created_at, updated_at=EXCLUDED.updated_at`,
					[
						itemId,
						reviewId,
						itemSentiment,
						JSON.stringify(itemTopics),
						itemSummary,
						Math.max(1, 32 - index),
					]
				);

				await manager.query(
					`INSERT INTO trip_review_analysis_batch_items(batch_id, item_id, start_attempt, end_attempt, terminal_status)
					 VALUES ($1, $2, 0, 1, 'succeeded')
					 ON CONFLICT (batch_id, item_id) DO NOTHING`,
					[batchId, itemId]
				);
			}

			if (demoNumber === 1) {
				if (index === 0) {
					await manager.query(
						`INSERT INTO trip_review_incident_signals(run_id, review_id, source_revision, incident_type, occurred, severity, quote)
						 VALUES ($1, $2, 1, 'fall_slip', 'yes', 'minor', 'Đoạn dốc gần đỉnh Bàn Cờ có rêu trơn, tôi bị trượt ngã nhẹ nhưng không bị thương.')
						 ON CONFLICT (run_id, incident_type, md5(quote)) DO NOTHING`,
						[runId, reviewId]
					);
				} else if (index === 1) {
					await manager.query(
						`INSERT INTO trip_review_incident_signals(run_id, review_id, source_revision, incident_type, occurred, severity, quote)
						 VALUES ($1, $2, 1, 'fall_slip', 'warning', 'minor', 'Lối đi dốc nhiều lá khô trơn trượt, mọi người nên mang giày có gai bám.')
						 ON CONFLICT (run_id, incident_type, md5(quote)) DO NOTHING`,
						[runId, reviewId]
					);
				} else if (index === 2) {
					await manager.query(
						`INSERT INTO trip_review_incident_signals(run_id, review_id, source_revision, incident_type, occurred, severity, quote)
						 VALUES ($1, $2, 1, 'weather_hazard', 'warning', 'moderate', 'Gió trên sườn biển khá giật và sương mù dày vào sáng sớm.')
						 ON CONFLICT (run_id, incident_type, md5(quote)) DO NOTHING`,
						[runId, reviewId]
					);
				} else if (index === 3) {
					await manager.query(
						`INSERT INTO trip_review_incident_signals(run_id, review_id, source_revision, incident_type, occurred, severity, quote)
						 VALUES ($1, $2, 1, 'lost_path', 'warning', 'minor', 'Đoạn rẽ vào cây đa ngàn năm có vài nhánh đường mòn dễ nhầm.')
						 ON CONFLICT (run_id, incident_type, md5(quote)) DO NOTHING`,
						[runId, reviewId]
					);
				} else if (index === 4) {
					await manager.query(
						`INSERT INTO trip_review_incident_signals(run_id, review_id, source_revision, incident_type, occurred, severity, quote)
						 VALUES ($1, $2, 1, 'other', 'unknown', 'unknown', 'Có biển cảnh báo khỉ hoang có thể giật đồ ăn của du khách.')
						 ON CONFLICT (run_id, incident_type, md5(quote)) DO NOTHING`,
						[runId, reviewId]
					);
				} else if (index === 5) {
					await manager.query(
						`INSERT INTO trip_review_incident_signals(run_id, review_id, source_revision, incident_type, occurred, severity, quote)
						 VALUES ($1, $2, 1, 'fall_slip', 'yes', 'minor', 'Một bạn trong đoàn bị trượt chân ở đoạn dốc đá ven biển.')
						 ON CONFLICT (run_id, incident_type, md5(quote)) DO NOTHING`,
						[runId, reviewId]
					);
				} else if (index === 6) {
					await manager.query(
						`INSERT INTO trip_review_incident_signals(run_id, review_id, source_revision, incident_type, occurred, severity, quote)
						 VALUES ($1, $2, 1, 'injury', 'yes', 'minor', 'Tôi bị cành cây quẹt xước nhẹ ở bắp chân khi băng qua bụi rậm.')
						 ON CONFLICT (run_id, incident_type, md5(quote)) DO NOTHING`,
						[runId, reviewId]
					);
				}
			}

			if (isFlaggedHarassment) {
				const comment =
					demoNumber === 1
						? "Porter béo ục ịch, đi chậm như rùa bò làm hỏng cả chuyến đi. Nhìn người vừa lùn vừa xấu vừa bẩn bựa không chịu nổi, ban tổ chức đuổi ngay thằng này đi!"
						: "Con bé hướng dẫn viên mặt mụn xấu xí, người thì gầy gò thô kệch nhìn phát tởm, nói chuyện thì vô duyên không có não.";
				const quote =
					demoNumber === 1
						? "Porter béo ục ịch, đi chậm như rùa bò... vừa xấu vừa bẩn bựa"
						: "hướng dẫn viên mặt mụn xấu xí, người thì gầy gò thô kệch nhìn phát tởm";
				const evidence =
					"Miệt thị ngoại hình (body shaming), xúc phạm nhân phẩm porter và quấy rối cá nhân";

				await manager.query("UPDATE trip_reviews SET rating=1, comment=$1 WHERE id=$2", [
					comment,
					reviewId,
				]);
				await manager.query(
					`INSERT INTO trip_review_moderation_flags(run_id, review_id, source_revision, channel, flag_type, detection_source, confidence, evidence, quote, lifecycle_status)
					 VALUES ($1, $2, 1, 'text', 'harassment', 'model', 0.98, $3, $4, 'active')
					 ON CONFLICT (run_id, channel, flag_type, COALESCE(target_image_index, -1))
					 DO UPDATE SET evidence=EXCLUDED.evidence, quote=EXCLUDED.quote, confidence=EXCLUDED.confidence, lifecycle_status='active'`,
					[runId, reviewId, evidence, quote]
				);
			} else if (isFlaggedProfanity) {
				const comment =
					demoNumber === 1
						? "Chuyến đi như cái đ** c**, lũ làm ăn thất đức lừa đảo vcl, đồ ăn như cho chó ăn, đ* mẹ làm ăn tắc trách thế này mà cũng mở tour à!"
						: "Dịch vụ rác rưởi vcl, đcm tụi bay lừa tiền khách à? Đ*o bao giờ quay lại cái tour hãm tài này nữa.";
				const quote =
					demoNumber === 1
						? "Chuyến đi như cái đ** c**... đ* mẹ làm ăn tắc trách"
						: "Dịch vụ rác rưởi vcl, đcm tụi bay lừa tiền... Đ*o bao giờ";
				const evidence = "Sử dụng từ ngữ thô tục tục tĩu, chửi thề nặng nề và lăng mạ xúc phạm";

				await manager.query("UPDATE trip_reviews SET rating=1, comment=$1 WHERE id=$2", [
					comment,
					reviewId,
				]);
				await manager.query(
					`INSERT INTO trip_review_moderation_flags(run_id, review_id, source_revision, channel, flag_type, detection_source, confidence, evidence, quote, lifecycle_status)
					 VALUES ($1, $2, 1, 'text', 'profanity_or_insult', 'model', 0.99, $3, $4, 'active')
					 ON CONFLICT (run_id, channel, flag_type, COALESCE(target_image_index, -1))
					 DO UPDATE SET evidence=EXCLUDED.evidence, quote=EXCLUDED.quote, confidence=EXCLUDED.confidence, lifecycle_status='active'`,
					[runId, reviewId, evidence, quote]
				);
			} else if (isQuarantinedDemo) {
				const demoImgName = "img-1793798391368-gxi9wqgt.jpg";
				const liveImgPath = join(__dirname, "..", "..", "uploads", "trip-reviews", demoImgName);
				const quarantineDirPath = join(
					__dirname,
					"..",
					"..",
					"uploads",
					"quarantine",
					"trip-reviews"
				);
				const quarantineImgPath = join(quarantineDirPath, demoImgName);
				try {
					mkdirSync(quarantineDirPath, { recursive: true });
					if (existsSync(liveImgPath) && !existsSync(quarantineImgPath)) {
						copyFileSync(liveImgPath, quarantineImgPath);
					} else if (existsSync(quarantineImgPath) && !existsSync(liveImgPath)) {
						copyFileSync(quarantineImgPath, liveImgPath);
					}
				} catch {
					// Directory/file copy error gracefully tolerated in seed
				}

				await manager.query(
					`UPDATE trip_reviews SET images='["/uploads/trip-reviews/img-1793798391368-gxi9wqgt.jpg"]'::jsonb, image_storage_state='quarantined' WHERE id=$1`,
					[reviewId]
				);
				await manager.query(
					`INSERT INTO trip_review_moderation_image_items(run_id, review_id, source_revision, image_index, storage_key, scan_status, has_violation, flag_type, confidence, evidence)
					 VALUES ($1, $2, 1, 0, 'img-1793798391368-gxi9wqgt.jpg', 'completed', true, 'inappropriate_image', 0.95, 'Hình ảnh chứa nội dung nhạy cảm')
					 ON CONFLICT (run_id, image_index) DO NOTHING`,
					[runId, reviewId]
				);
				await manager.query(
					`INSERT INTO trip_review_moderation_flags(run_id, review_id, source_revision, channel, target_image_index, flag_type, detection_source, confidence, evidence, lifecycle_status)
					 VALUES ($1, $2, 1, 'image', 0, 'inappropriate_image', 'model', 0.95, 'Hình ảnh chứa nội dung nhạy cảm vi phạm tiêu chuẩn cộng đồng', 'active')
					 ON CONFLICT (run_id, channel, flag_type, COALESCE(target_image_index, -1)) DO NOTHING`,
					[runId, reviewId]
				);
			} else if (isHiddenDemo) {
				await manager.query(
					`UPDATE trip_reviews SET rating=1, comment='Hướng dẫn viên ngu như bò, bọn lừa đảo đ** có tâm, cút mẹ chúng mày đi.', moderation_status='hidden', hidden_reason='profanity_or_insult', hidden_at=now() - interval '1 day', hidden_by=$2 WHERE id=$1`,
					[reviewId, host.id]
				);
				await manager.query(
					`INSERT INTO trip_review_moderation_flags(run_id, review_id, source_revision, channel, flag_type, detection_source, confidence, evidence, quote, lifecycle_status, resolved_at, resolved_by)
					 VALUES ($1, $2, 1, 'text', 'profanity_or_insult', 'model', 0.99, 'Chửi thề thô tục lăng mạ nhân viên', 'Hướng dẫn viên ngu như bò, bọn lừa đảo đ** có tâm', 'resolved', now() - interval '1 day', $3)
					 ON CONFLICT (run_id, channel, flag_type, COALESCE(target_image_index, -1))
					 DO UPDATE SET evidence=EXCLUDED.evidence, quote=EXCLUDED.quote, confidence=EXCLUDED.confidence`,
					[runId, reviewId, host.id]
				);
			} else if (isResolvedDemo) {
				await manager.query(
					`UPDATE trip_reviews SET comment='Tour bán phá giá, liên hệ Zalo 0905123456 mua vé giá rẻ giảm 50% ngay hôm nay.' WHERE id=$1`,
					[reviewId]
				);
				await manager.query(
					`INSERT INTO trip_review_moderation_flags(run_id, review_id, source_revision, channel, flag_type, detection_source, confidence, evidence, quote, lifecycle_status, resolved_at, resolved_by)
					 VALUES ($1, $2, 1, 'text', 'spam_or_irrelevant', 'model', 0.95, 'Quảng cáo sản phẩm và lôi kéo liên hệ ngoài nền tảng', 'liên hệ Zalo 0905123456 mua vé giá rẻ', 'resolved', now() - interval '1 day', $3)
					 ON CONFLICT (run_id, channel, flag_type, COALESCE(target_image_index, -1))
					 DO UPDATE SET evidence=EXCLUDED.evidence, quote=EXCLUDED.quote, confidence=EXCLUDED.confidence`,
					[runId, reviewId, host.id]
				);
			}
		}

		// Simulate edits on new fixture reviews for the re-analysis flow.
		if (reviewsToRevise.length > 0) {
			await manager.query(
				`WITH changed AS (
					UPDATE trip_reviews SET revision=2, comment=comment || ' (Cập nhật sau chuyến đi)',
						updated_at=now() - interval '1 hour' WHERE id=ANY($1::uuid[]) RETURNING *
				)
				INSERT INTO trip_review_revisions(review_id, revision, rating, comment, recorded_at)
				SELECT id, revision, rating, comment, updated_at FROM changed`,
				[reviewsToRevise]
			);
		}
	});
	console.log(
		"[seed:review-analysis] Ensured Vietnamese demo source reviews; AI history preserved."
	);
}

/** Additive closed-month demand sources; never seeds AI results or rewrites existing records. */
export async function seedDemandInsightScenarios(ds = dataSource): Promise<void> {
	const database = new URL(
		process.env.DATABASE_URL ?? "postgresql://ctms:ctms@localhost:5432/ctms"
	);
	if (
		process.env.NODE_ENV === "production" ||
		!["localhost", "127.0.0.1", "postgres"].includes(database.hostname) ||
		!["/ctms", "/ctms_test"].includes(database.pathname)
	)
		throw new Error("Demand seed requires a local development/test database");
	if (!ds.isInitialized) await ds.initialize();
	const now = new Date(Date.now() + 7 * 3600000);
	const defaultMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15))
		.toISOString()
		.slice(0, 7);
	const requestedMonth = process.argv
		.find((argument) => argument.startsWith("--demand-month="))
		?.split("=")[1];
	const month = requestedMonth ?? defaultMonth;
	if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > defaultMonth) {
		throw new Error("Demand seed month must be a closed calendar month in YYYY-MM format");
	}
	const alternative = process.argv.includes("--demand-alternative");
	const varied = process.argv.includes("--demand-varied");
	const planning = process.argv.includes("--demand-planning");
	const bookersPerGroup = varied ? [24, 36] : [12, 12];
	if ((alternative || varied) && month === defaultMonth) {
		throw new Error(
			"Alternative demand scenario requires an earlier month to preserve the latest-month fixture"
		);
	}
	const suffix = (n: number) => `${month.replace("-", "")}${String(n).padStart(6, "0")}`;
	const hostId = (n: number) => `d4150000-0000-4000-8100-${String(n).padStart(12, "0")}`;
	const camperId = (n: number) => `d4150000-0000-4000-8200-${String(n).padStart(12, "0")}`;
	const passwordHash = await hash(randomBytes(32).toString("hex"), BCRYPT_COST_FACTOR);
	await ds.transaction(async (m) => {
		if (varied || planning) {
			const reports: { id: string }[] = await m.query(
				"SELECT id FROM demand_insight_reports WHERE month=$1",
				[month]
			);
			if (reports.length) throw new Error("Refusing to change sources for an existing report");
		}
		if (planning) {
			const existing: { id: string }[] = await m.query(
				"SELECT id FROM trips WHERE id::text LIKE $1 LIMIT 1",
				[`d4150000-0000-4000-8400-${month.replace("-", "")}%`]
			);
			if (existing.length) throw new Error("Planning fixture requires a fresh scenario month");
			await m.query(
				"INSERT INTO demand_areas(code,label) VALUES('demo-lowland','Vùng đồng bằng mẫu'),('demo-highland','Vùng cao mẫu') ON CONFLICT(code) DO NOTHING"
			);
		}
		for (let n = 1; n <= 3 + Math.max(...bookersPerGroup); n++) {
			const host = n <= 3;
			const id = host ? hostId(n) : camperId(n - 3);
			const role = host ? "host" : "camper";
			await m.query(
				"INSERT INTO users(id,email,password_hash,role,status) VALUES($1,$2,$3,$4,'active') ON CONFLICT(id) DO NOTHING",
				[id, `demand-${role}-${host ? n : n - 3}@example.test`, passwordHash, role]
			);
			await m.query("INSERT INTO user_roles(user_id,role) VALUES($1,$2) ON CONFLICT DO NOTHING", [
				id,
				role,
			]);
		}
		for (let kind = 0; kind < 2; kind++) {
			for (let h = 1; h <= 3; h++) {
				const index = kind * 3 + h;
				const route = `d4150000-0000-4000-8300-${suffix(index)}`;
				const trip = `d4150000-0000-4000-8400-${suffix(index)}`;
				await m.query(
					"INSERT INTO trekking_routes(id,host_id,name,route_geom,length_meters,difficulty,expected_duration_minutes,status) VALUES($1,$2,$3,ST_GeogFromText('LINESTRING(108.22 16.04,108.25 16.07)'),3000,$4,180,'active') ON CONFLICT(id) DO NOTHING",
					[
						route,
						hostId(h),
						kind ? "Hành trình khám phá thiên nhiên" : "Tuyến dã ngoại thư giãn",
						alternative ? (kind ? "hard" : "moderate") : kind ? "moderate" : "easy",
					]
				);
				await m.query(
					"INSERT INTO trips(id,host_id,route_id,title,trip_type,duration_nights,starts_at,ends_at,meeting_point,booking_deadline,capacity_min,capacity_max,seats_taken,price_per_person,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,ST_GeogFromText('POINT(108.22 16.04)'),$9,1,$10,0,$11,'completed') ON CONFLICT(id) DO NOTHING",
					[
						trip,
						hostId(h),
						route,
						kind ? "Cắm trại giữa thiên nhiên" : "Dã ngoại cuối tuần",
						kind ? "overnight" : "day_trip",
						kind,
						`${month}-15T01:00:00Z`,
						`${month}-${kind ? "16" : "15"}T08:00:00Z`,
						`${month}-10T00:00:00Z`,
						planning && !kind ? 20 : 40,
						planning ? (kind ? 1200000 : 400000) : 0,
					]
				);
				if (planning) {
					await m.query("INSERT INTO trip_demand_contexts(trip_id,area_code) VALUES($1,$2)", [
						trip,
						kind ? "demo-highland" : "demo-lowland",
					]);
				}
				for (let c = h; c <= bookersPerGroup[kind]; c += 3) {
					await m.query(
						"INSERT INTO bookings(id,trip_id,user_id,num_people,status,payment_status,created_at,completed_at,base_price,total_amount) VALUES($1,$2,$3,1,'completed',$6,$4,$5,$7,$7) ON CONFLICT(id) DO NOTHING",
						[
							`d4150000-0000-4000-8500-${suffix(kind * (varied ? 100 : 12) + c)}`,
							trip,
							camperId(c),
							`${month}-05T00:00:00Z`,
							`${month}-17T00:00:00Z`,
							planning ? "paid" : "not_required",
							planning ? (kind ? 1200000 : 400000) : 0,
						]
					);
					if (planning) {
						// Explicit synthetic historical fixture, never inferred from real legacy Bookings.
						await m.query(
							"INSERT INTO booking_demand_snapshots(booking_id,trip_type,difficulty,price_band,capacity_band,duration_band,area_code) VALUES($1,$2,$3,$4,$5,$6,$7)",
							[
								`d4150000-0000-4000-8500-${suffix(kind * (varied ? 100 : 12) + c)}`,
								kind ? "overnight" : "day_trip",
								alternative ? (kind ? "hard" : "moderate") : kind ? "moderate" : "easy",
								kind ? "1m_plus" : "under_500k",
								kind ? "21_to_40" : "11_to_20",
								kind ? "one_night" : "day",
								kind ? "demo-highland" : "demo-lowland",
							]
						);
					}
				}
			}
		}
	});
	console.log(
		`[seed:demand] Ensured synthetic Booking sources for ${month}: two taxonomy cells with ${bookersPerGroup.join(" / ")} distinct bookers and three Hosts per cell. No AI report was seeded.`
	);
}

/** Host 1 Trips moved to real Đà Nẵng places (CTMS-110); old titles stay listed for cleanup. */
function daNangMove(from: string): (typeof DA_NANG_TRIP_MOVES)[number] {
	const move = DA_NANG_TRIP_MOVES.find((item) => item.from === from || item.title === from);
	if (!move) throw new Error(`Missing Đà Nẵng mapping for ${from}`);
	return move;
}

export const SEED_PERF_TRIP_TITLES = [
	...DA_NANG_TRIP_MOVES.map((move) => move.title),
	"Trekking Tà Năng - Phan Dũng (Lâm Đồng)",
	"Chinh phục đỉnh Fansipan 3N2Đ Chạm Đỉnh Mây (Lào Cai)",
	"Cung đường săn mây Tà Xùa (Sơn La)",
	"Khám phá Rừng Tràm Trà Sư (An Giang)",
	"Thám hiểm Thác Bản Giốc & Pác Bó (Cao Bằng)",
	"Chinh phục đỉnh Bidoup Núi Bà (Lâm Đồng)",
	"Bạch Mộc Lương Tử Expedition (Lai Châu)",
	"Săn mây Y Tý - Bát Xát (Lào Cai)",
	"Trekking Mù Cang Chải mùa vàng (Yên Bái)",
	"Khám phá VQG Cát Tiên (Đồng Nai)",
];

/**
 * CTMS-101: Seed realistic performance reporting scenarios
 * (trips, bookings, settlements across multiple hosts & provinces).
 */
export async function seedPerformanceReportsScenarios(ds: DataSource = dataSource): Promise<void> {
	if (!ds.isInitialized) {
		await ds.initialize();
	}
	console.log("[seed:performance-reports] Seeding CTMS-101 demo data...");
	await refreshDaNangSeedData(ds);

	// 1. Get host accounts: host@ctms.local and ensure a second host for cross-host testing
	const host1Rows = await ds.query('SELECT id FROM "users" WHERE email = $1 LIMIT 1', [
		"host@ctms.local",
	]);
	if (host1Rows.length === 0) {
		await seedDevHostAndRoute();
	}
	const host1Id = (
		await ds.query('SELECT id FROM "users" WHERE email = $1 LIMIT 1', ["host@ctms.local"])
	)[0].id;

	// Reuse a legacy secondary Host if it exists; fresh databases use the primary account.
	const host2Rows = await ds.query('SELECT id FROM "users" WHERE email = $1 LIMIT 1', [
		"host2@ctms.local",
	]);
	const host2Id = host2Rows[0]?.id ?? host1Id;

	// Ensure Campers
	const camperRows = await ds.query(
		`SELECT id FROM "users" WHERE role = 'camper' OR email LIKE '%camper%' ORDER BY id LIMIT 10`
	);
	const camperIds: string[] =
		camperRows.length > 0 ? camperRows.map((r: { id: string }) => r.id) : [host1Id];

	// 2. Ensure Routes
	let route1Rows = await ds.query('SELECT id FROM "trekking_routes" WHERE name = $1 LIMIT 1', [
		"Cung đường Tà Lang – Giàn Bí",
	]);
	if (route1Rows.length === 0) {
		route1Rows = await ds.query(
			`INSERT INTO "trekking_routes" (host_id, name, description, route_geom, length_meters, difficulty, expected_duration_minutes, status)
			 VALUES ($1, 'Cung đường Tà Lang – Giàn Bí', 'Cung đường xuyên rừng Hòa Bắc qua Tà Lang và Giàn Bí, men theo thung lũng sông Cu Đê.', ST_GeogFromText('SRID=4326;LINESTRING(108.075019 16.117996, 108.076638 16.119109, 108.079239 16.119226, 108.08097 16.119445, 108.082517 16.118368, 108.083272 16.116764, 108.084546 16.115656, 108.085575 16.114167, 108.086605 16.112706, 108.087831 16.110913, 108.087348 16.108553, 108.086529 16.106629, 108.084933 16.107294, 108.083048 16.107685, 108.080957 16.107274, 108.078947 16.107247, 108.076808 16.108192, 108.075171 16.108749, 108.072833 16.109523, 108.071132 16.109793, 108.069351 16.109921, 108.067469 16.110981, 108.06589 16.11168, 108.063999 16.112615, 108.062382 16.113759, 108.061253 16.115289, 108.060078 16.116809, 108.058772 16.118057, 108.05759 16.119268, 108.05754 16.120886, 108.05761 16.122741, 108.056716 16.124135, 108.055829 16.125684, 108.055057 16.12419)'), 18000, 'moderate', 360, 'active')
			 RETURNING id`,
			[host1Id]
		);
	}
	const route1Id = route1Rows[0].id;

	let route2Rows = await ds.query('SELECT id FROM "trekking_routes" WHERE name = $1 LIMIT 1', [
		"Cung đường đỉnh Núi Chúa – Bà Nà",
	]);
	if (route2Rows.length === 0) {
		route2Rows = await ds.query(
			`INSERT INTO "trekking_routes" (host_id, name, description, route_geom, length_meters, difficulty, expected_duration_minutes, status)
			 VALUES ($1, 'Cung đường đỉnh Núi Chúa – Bà Nà', 'Đường mòn xuyên rừng Bà Nà lên đỉnh Núi Chúa, qua các đoạn dốc và điểm nghỉ dưới tán rừng.', ST_GeogFromText('SRID=4326;LINESTRING(108.030206 16.003473, 108.030529 16.001835, 108.028709 16.002104, 108.027467 16.001189, 108.025501 16.002078, 108.0235 16.003044, 108.022757 16.001626, 108.020507 16.00127, 108.018807 16.000801, 108.01722 16.000512, 108.015671 16.000889, 108.014044 16.000867, 108.013775 15.999371, 108.014503 15.997919, 108.01277 15.998313, 108.011259 15.99926, 108.009722 15.998775, 108.00851 15.997736, 108.00697 15.997011, 108.005323 15.996582, 108.003777 15.996725, 108.001713 15.996429, 107.99982 15.995909, 107.998492 15.996704, 107.996738 15.997371, 107.995413 15.998434, 107.993715 15.998271, 107.992768 15.997121, 107.99304 15.995529, 107.99424 15.995496)'), 12000, 'hard', 480, 'active')
			 RETURNING id`,
			[host2Id]
		);
	}
	const route2Id = route2Rows[0].id;

	// Host 1 Trips run on real Đà Nẵng routes; fall back to route 1 on a fresh database.
	const daNangRouteId = async (name: string): Promise<string> =>
		(
			(await ds.query('SELECT id FROM "trekking_routes" WHERE name = $1 LIMIT 1', [
				name,
			])) as Array<{
				id: string;
			}>
		)[0]?.id ?? route1Id;
	const hoaBacRouteId = await daNangRouteId("Khe Ram - Suối Mơ - Rừng Hòa Bắc");
	const baNaRouteId = await daNangRouteId("Rừng Nguyên Sinh Bà Nà - Núi Chúa");
	const sonTraRouteId = await daNangRouteId("Bán Đảo Sơn Trà Discovery");

	// Existing trips, bookings and settlements retain their IDs and all user actions.

	const meetingPoint = JSON.stringify({ type: "Point", coordinates: [108.2022, 16.0544] });

	interface SeedBookingItem {
		daysAgo: number;
		numPeople: number;
		status: "completed" | "confirmed" | "cancelled" | "pending_payment";
		paymentStatus: "paid" | "unpaid";
	}

	interface SeedTripConfig {
		hostId: string;
		routeId: string;
		title: string;
		description: string;
		tripType: string;
		durationNights: number;
		createdDaysAgo: number;
		startsDaysAgo: number;
		endsDaysAgo: number;
		deadlineDaysAgo: number;
		capacityMin: number;
		capacityMax: number;
		seatsTaken: number;
		pricePerPerson: number;
		status: "completed" | "ongoing" | "published";
		settlement?: {
			settledDaysAgo: number;
			base: number;
			fee: number;
			net: number;
		};
		bookings: SeedBookingItem[];
	}

	const tripConfigs: SeedTripConfig[] = [
		// Trip 1 (Host 1, Lâm Đồng)
		{
			hostId: host1Id,
			routeId: hoaBacRouteId,
			title: daNangMove("Trekking Tà Lang – Giàn Bí, bản làng Cơ Tu Hòa Bắc").title,
			description: daNangMove("Trekking Tà Lang – Giàn Bí, bản làng Cơ Tu Hòa Bắc").description,
			tripType: "overnight",
			durationNights: 2,
			createdDaysAgo: 28,
			startsDaysAgo: 14,
			endsDaysAgo: 12,
			deadlineDaysAgo: 16,
			capacityMin: 5,
			capacityMax: 20,
			seatsTaken: 16,
			pricePerPerson: 2000000,
			status: "completed",
			settlement: {
				settledDaysAgo: 10,
				base: 32000000,
				fee: 1600000,
				net: 30400000,
			},
			bookings: [
				{ daysAgo: 28, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 28, numPeople: 2, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 26, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 26, numPeople: 2, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 25, numPeople: 4, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 25, numPeople: 2, status: "cancelled", paymentStatus: "unpaid" },
				{ daysAgo: 23, numPeople: 2, status: "completed", paymentStatus: "paid" },
			],
		},
		// Trip 2 (Host 2, Lào Cai)
		{
			hostId: host2Id,
			routeId: route2Id,
			title: "Chinh phục đỉnh Núi Chúa – Rừng Bà Nà",
			description:
				"Trekking xuyên rừng Bà Nà lên đỉnh Núi Chúa, nghỉ qua đêm và đón bình minh giữa núi rừng Hòa Vang.",
			tripType: "overnight",
			durationNights: 2,
			createdDaysAgo: 25,
			startsDaysAgo: 10,
			endsDaysAgo: 8,
			deadlineDaysAgo: 12,
			capacityMin: 5,
			capacityMax: 25,
			seatsTaken: 20,
			pricePerPerson: 2500000,
			status: "completed",
			settlement: {
				settledDaysAgo: 7,
				base: 50000000,
				fee: 2500000,
				net: 47500000,
			},
			bookings: [
				{ daysAgo: 25, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 25, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 23, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 23, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 23, numPeople: 2, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 22, numPeople: 4, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 22, numPeople: 2, status: "cancelled", paymentStatus: "unpaid" },
				{ daysAgo: 20, numPeople: 2, status: "completed", paymentStatus: "paid" },
			],
		},
		// Trip 3 (Host 2, Sơn La)
		{
			hostId: host2Id,
			routeId: route2Id,
			title: "Săn mây Bà Nà – Bình minh trên đỉnh núi",
			description:
				"Men theo đường mòn rừng Bà Nà, dừng nghỉ trên sườn núi và ngắm mây sớm trên thung lũng Hòa Vang.",
			tripType: "overnight",
			durationNights: 2,
			createdDaysAgo: 22,
			startsDaysAgo: 8,
			endsDaysAgo: 6,
			deadlineDaysAgo: 10,
			capacityMin: 4,
			capacityMax: 16,
			seatsTaken: 13,
			pricePerPerson: 1800000,
			status: "completed",
			settlement: {
				settledDaysAgo: 5,
				base: 23400000,
				fee: 1170000,
				net: 22230000,
			},
			bookings: [
				{ daysAgo: 22, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 22, numPeople: 2, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 20, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 20, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 19, numPeople: 2, status: "completed", paymentStatus: "paid" },
			],
		},
		// Trip 4 (Host 1, An Giang)
		{
			hostId: host1Id,
			routeId: hoaBacRouteId,
			title: daNangMove("Chèo kayak sông Cu Đê – Hòa Bắc").title,
			description: daNangMove("Chèo kayak sông Cu Đê – Hòa Bắc").description,
			tripType: "day_trip",
			durationNights: 0,
			createdDaysAgo: 19,
			startsDaysAgo: 6,
			endsDaysAgo: 4,
			deadlineDaysAgo: 8,
			capacityMin: 5,
			capacityMax: 20,
			seatsTaken: 15,
			pricePerPerson: 1500000,
			status: "completed",
			settlement: {
				settledDaysAgo: 3,
				base: 22500000,
				fee: 1125000,
				net: 21375000,
			},
			bookings: [
				{ daysAgo: 19, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 19, numPeople: 2, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 17, numPeople: 5, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 17, numPeople: 1, status: "cancelled", paymentStatus: "unpaid" },
				{ daysAgo: 16, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 16, numPeople: 2, status: "completed", paymentStatus: "paid" },
			],
		},
		// Trip 5 (Host 2, Cao Bằng)
		{
			hostId: host2Id,
			routeId: route2Id,
			title: "Khám phá thác Tóc Tiên – Rừng Bà Nà",
			description:
				"Khám phá cảnh quan thác Tóc Tiên và những đoạn đường rừng dưới chân núi Bà Nà, nghỉ đêm giữa thiên nhiên Hòa Vang.",
			tripType: "overnight",
			durationNights: 2,
			createdDaysAgo: 16,
			startsDaysAgo: 4,
			endsDaysAgo: 2,
			deadlineDaysAgo: 6,
			capacityMin: 4,
			capacityMax: 18,
			seatsTaken: 14,
			pricePerPerson: 2200000,
			status: "completed",
			settlement: {
				settledDaysAgo: 1,
				base: 30800000,
				fee: 1540000,
				net: 29260000,
			},
			bookings: [
				{ daysAgo: 16, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 16, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 14, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 14, numPeople: 3, status: "completed", paymentStatus: "paid" },
				{ daysAgo: 12, numPeople: 2, status: "completed", paymentStatus: "paid" },
			],
		},
		// Trip 6 (Host 1, Lâm Đồng)
		{
			hostId: host1Id,
			routeId: baNaRouteId,
			title: daNangMove("Xuyên rừng Bà Nà – Chinh phục đỉnh Núi Chúa").title,
			description: daNangMove("Xuyên rừng Bà Nà – Chinh phục đỉnh Núi Chúa").description,
			tripType: "overnight",
			durationNights: 2,
			createdDaysAgo: 12,
			startsDaysAgo: 1,
			endsDaysAgo: -1,
			deadlineDaysAgo: 3,
			capacityMin: 5,
			capacityMax: 18,
			seatsTaken: 14,
			pricePerPerson: 2400000,
			status: "ongoing",
			bookings: [
				{ daysAgo: 12, numPeople: 3, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 12, numPeople: 2, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 10, numPeople: 5, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 10, numPeople: 2, status: "cancelled", paymentStatus: "unpaid" },
				{ daysAgo: 9, numPeople: 2, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 9, numPeople: 2, status: "confirmed", paymentStatus: "paid" },
			],
		},
		// Trip 7 (Host 2, Lai Châu)
		{
			hostId: host2Id,
			routeId: route2Id,
			title: "Xuyên rừng Bà Nà – Hành trình qua suối",
			description:
				"Theo đường mòn dưới tán rừng Bà Nà, vượt những đoạn suối cạn và cắm trại trên sườn núi Hòa Vang.",
			tripType: "overnight",
			durationNights: 2,
			createdDaysAgo: 9,
			startsDaysAgo: 0,
			endsDaysAgo: -2,
			deadlineDaysAgo: 2,
			capacityMin: 4,
			capacityMax: 15,
			seatsTaken: 12,
			pricePerPerson: 2800000,
			status: "ongoing",
			bookings: [
				{ daysAgo: 9, numPeople: 3, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 9, numPeople: 2, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 7, numPeople: 4, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 7, numPeople: 3, status: "confirmed", paymentStatus: "paid" },
			],
		},
		// Trip 8 (Host 2, Lào Cai)
		{
			hostId: host2Id,
			routeId: route2Id,
			title: "Săn mây đỉnh Núi Chúa – Hòa Vang",
			description:
				"Đi bộ xuyên rừng Bà Nà, nghỉ qua đêm trên sườn Núi Chúa và đón biển mây trong ánh bình minh.",
			tripType: "overnight",
			durationNights: 2,
			createdDaysAgo: 7,
			startsDaysAgo: -5,
			endsDaysAgo: -7,
			deadlineDaysAgo: -3,
			capacityMin: 4,
			capacityMax: 16,
			seatsTaken: 10,
			pricePerPerson: 2000000,
			status: "published",
			bookings: [
				{ daysAgo: 7, numPeople: 3, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 7, numPeople: 2, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 5, numPeople: 3, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 5, numPeople: 1, status: "cancelled", paymentStatus: "unpaid" },
				{ daysAgo: 4, numPeople: 2, status: "confirmed", paymentStatus: "paid" },
			],
		},
		// Trip 9 (Host 2, Yên Bái)
		{
			hostId: host2Id,
			routeId: route2Id,
			title: "Trekking rừng Bà Nà – Khám phá thác và suối",
			description:
				"Khám phá những lối mòn rừng Bà Nà, dừng chân bên suối và trải nghiệm cắm trại ở vùng núi Hòa Vang.",
			tripType: "overnight",
			durationNights: 2,
			createdDaysAgo: 4,
			startsDaysAgo: -8,
			endsDaysAgo: -10,
			deadlineDaysAgo: -5,
			capacityMin: 5,
			capacityMax: 20,
			seatsTaken: 12,
			pricePerPerson: 1900000,
			status: "published",
			bookings: [
				{ daysAgo: 4, numPeople: 3, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 4, numPeople: 2, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 2, numPeople: 4, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 2, numPeople: 3, status: "pending_payment", paymentStatus: "unpaid" },
			],
		},
		// Trip 10 (Host 1, Đồng Nai)
		{
			hostId: host1Id,
			routeId: sonTraRouteId,
			title: daNangMove("Ngắm voọc chà vá chân nâu – Rừng Sơn Trà").title,
			description: daNangMove("Ngắm voọc chà vá chân nâu – Rừng Sơn Trà").description,
			tripType: "day_trip",
			durationNights: 0,
			createdDaysAgo: 2,
			startsDaysAgo: -12,
			endsDaysAgo: -13,
			deadlineDaysAgo: -8,
			capacityMin: 4,
			capacityMax: 15,
			seatsTaken: 8,
			pricePerPerson: 1600000,
			status: "published",
			bookings: [
				{ daysAgo: 2, numPeople: 3, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 2, numPeople: 2, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 1, numPeople: 2, status: "confirmed", paymentStatus: "paid" },
				{ daysAgo: 1, numPeople: 1, status: "pending_payment", paymentStatus: "unpaid" },
			],
		},
	];

	let camperIndex = 0;
	let totalBookingsCreated = 0;

	for (const config of tripConfigs) {
		const existing: Array<{ id: string }> = await ds.query(
			"SELECT id FROM trips WHERE host_id=$1 AND title=$2 LIMIT 1",
			[config.hostId, config.title]
		);
		if (existing.length > 0) continue;
		const tripRes = await ds.query(
			`INSERT INTO "trips" (
				host_id, route_id, title, description, trip_type, duration_nights,
				starts_at, ends_at, meeting_point, booking_deadline, capacity_min, capacity_max,
				seats_taken, price_per_person, status, created_at
			) VALUES (
				$1, $2, $3, $4, $5, $6,
				now() - ($7 || ' days')::interval, now() - ($8 || ' days')::interval,
				ST_SetSRID(ST_GeomFromGeoJSON($9), 4326)::geography, now() - ($10 || ' days')::interval,
				$11, $12, $13, $14, $15, now() - ($16 || ' days')::interval
			) RETURNING id`,
			[
				config.hostId,
				config.routeId,
				config.title,
				config.description,
				config.tripType,
				config.durationNights,
				config.startsDaysAgo,
				config.endsDaysAgo,
				meetingPoint,
				config.deadlineDaysAgo,
				config.capacityMin,
				config.capacityMax,
				config.seatsTaken,
				config.pricePerPerson.toFixed(2),
				config.status,
				config.createdDaysAgo,
			]
		);
		const tripId = tripRes[0].id;

		// Insert bookings
		for (const b of config.bookings) {
			const camperId = camperIds[camperIndex % camperIds.length];
			camperIndex++;
			const totalAmount = (b.numPeople * config.pricePerPerson).toFixed(2);
			const holdExpiry = b.status === "pending_payment" ? "now() + interval '15 minutes'" : "null";

			await ds.query(
				`INSERT INTO "bookings" (
					trip_id, user_id, num_people, status, payment_status, total_amount, hold_expires_at, created_at
				) VALUES (
					$1, $2, $3, $4, $5, $6, ${holdExpiry}, now() - ($7 || ' days')::interval
				)`,
				[tripId, camperId, b.numPeople, b.status, b.paymentStatus, totalAmount, b.daysAgo]
			);
			totalBookingsCreated++;
		}

		// Insert settlement if trip completed and settled
		if (config.settlement) {
			await ds.query(
				`INSERT INTO "settlements" (
					trip_id, host_id, settlement_base, commission_rate, platform_fee, net_amount, settled_at, created_at, updated_at
				) VALUES (
					$1, $2, $3, '0.0500', $4, $5, now() - ($6 || ' days')::interval, now() - ($6 || ' days')::interval, now() - ($6 || ' days')::interval
				)`,
				[
					tripId,
					config.hostId,
					config.settlement.base.toFixed(2),
					config.settlement.fee.toFixed(2),
					config.settlement.net.toFixed(2),
					config.settlement.settledDaysAgo,
				]
			);
		}
	}

	// CTMS-110: recreated Trips get their Đà Nẵng area snapshot straight away.
	await backfillTripAreaSnapshots(ds);

	console.log(
		`[seed:performance-reports] ✅ Seeded ${tripConfigs.length} demo trips with ${totalBookingsCreated} bookings & settlements across 18 dates.`
	);
}
function recoveryDemoCore(): PackageCore {
	return {
		tripId: "trip",
		routeId: "route",
		status: TripStatus.PUBLISHED,
		tripType: TripType.DAY_TRIP,
		startsAt: "2026-12-01T01:00:00.000Z",
		endsAt: "2026-12-01T10:00:00.000Z",
		geometry: {
			type: "LineString",
			coordinates: [
				[108, 16],
				[108.01, 16.01],
			],
		},
		checkpoints: [
			{
				id: "checkpoint",
				routeId: "route",
				name: "Fictional checkpoint",
				type: CheckpointType.REST,
				location: { type: "Point", coordinates: [108, 16] },
				radiusMeters: 30,
				expectedArrivalOffset: 10,
				instructions: "Fictional instructions",
				routePosition: 0.5,
			},
		],
		waypoints: [WaypointType.START, WaypointType.FINISH].map((type, index) => ({
			id: `waypoint-${index}`,
			checkpointId: null,
			type,
			name: "Fictional waypoint",
			location: { type: "Point", coordinates: [108 + index * 0.01, 16 + index * 0.01] },
			dayNumber: 1,
			sequenceOrder: index,
			plannedAt: index ? "2026-12-01T10:00:00.000Z" : "2026-12-01T01:00:00.000Z",
			durationMinutes: 0,
		})),
	};
}

/** Opt-in additive UI demo. Never resets accounts or calls the destructive master seed. */
type RecoveryDemoMode = boolean | { screenshotRun: number; departureDue?: boolean };
function recoveryDemoTripId(mode: RecoveryDemoMode): string {
	if (mode && (process.env.CTMS306_DEMO_SEED !== "1" || process.env.NODE_ENV === "production"))
		throw new Error("CTMS-306 demo seed requires CTMS306_DEMO_SEED=1 outside production");
	if (typeof mode === "object") {
		if (!Number.isInteger(mode.screenshotRun) || mode.screenshotRun < 1 || mode.screenshotRun > 99)
			throw new Error("Screenshot run must be an explicit integer from 1 to 99");
		return `306de000-0000-4000-8000-${String(mode.screenshotRun * 10 + 1).padStart(12, "0")}`;
	}
	return mode ? "306de000-0000-4000-8000-000000000001" : "316de000-0000-4000-8000-000000000001";
}
/** Opt-in setup for the existing demo only; never clears shared development data. */
export async function seedPackagePolicyDemo(
	db: DataSource,
	readableDemo: RecoveryDemoMode = false
): Promise<void> {
	if (process.env.NODE_ENV === "production") throw new Error("Demo setup forbidden in production");
	await db.transaction(async (manager) => {
		const tripId = recoveryDemoTripId(readableDemo);
		const [trip] = (await manager.query("SELECT title,status FROM trips WHERE id=$1 FOR UPDATE", [
			tripId,
		])) as Array<{ title: string; status: string }>;
		if (
			!(
				trip?.title.startsWith(readableDemo ? "[DEMO CTMS-306]" : "[DEMO CTMS-316]") ||
				(readableDemo && trip?.title === "Sơn Trà – Hành trình ven biển")
			) ||
			trip.status !== "published"
		)
			throw new Error("Requires the existing published recovery demo");
		const [porter] = (await manager.query(
			"SELECT id FROM users WHERE email='porter@ctms.local' AND status='active' AND role='porter'"
		)) as Array<{ id: string }>;
		if (!porter) throw new Error("Existing demo Porter account required");
		const [pkg] = (await manager.query(
			"SELECT id FROM offline_packages WHERE trip_id=$1 ORDER BY package_version DESC LIMIT 1",
			[tripId]
		)) as Array<{ id: string }>;
		if (!pkg) throw new Error("Existing demo package required");
		await manager.query(
			"INSERT INTO trip_porters(trip_id,porter_id,status) VALUES($1,$2,'assigned') ON CONFLICT(trip_id,porter_id) DO NOTHING",
			[tripId, porter.id]
		);
		await manager.query(
			"INSERT INTO offline_package_requirements(trip_id,package_id) VALUES($1,$2) ON CONFLICT(trip_id) DO NOTHING",
			[tripId, pkg.id]
		);
	});
	console.log(
		"[seed:package-policy] Existing demo assignment/requirement ensured; no source approval or Trip lifecycle change."
	);
}

/** Explicitly labelled evidence fixture, not the approved safety-package pipeline. */
export async function seedPackagePolicyVersion(
	db: DataSource,
	version: number,
	required = true,
	readableDemo: RecoveryDemoMode = false
): Promise<void> {
	if (process.env.NODE_ENV === "production" || ![2, 3, 4].includes(version))
		throw new Error("Only demo evidence versions 2-4 are supported outside production");
	await db.transaction(async (m) => {
		const tripId = recoveryDemoTripId(readableDemo);
		const [trip] = (await m.query("SELECT title,status FROM trips WHERE id=$1 FOR UPDATE", [
			tripId,
		])) as Array<{ title: string; status: string }>;
		if (
			!(
				trip?.title.startsWith(readableDemo ? "[DEMO CTMS-306]" : "[DEMO CTMS-316]") ||
				(readableDemo && trip?.title === "Sơn Trà – Hành trình ven biển")
			) ||
			trip.status !== "published"
		)
			throw new Error("Requires existing published demo; does not bypass ongoing locks");
		const [existing] = (await m.query(
			"SELECT id FROM offline_packages WHERE trip_id=$1 AND package_version=$2",
			[tripId, version]
		)) as Array<{ id: string }>;
		if (existing) {
			console.log(`[seed:package-policy] Demo v${version} already exists; unchanged.`);
			return;
		}
		const core = await new PackageCoreReader().read(m, tripId);
		const safety: PackageSafetyInputs = {
			revision: `demo-evidence-v${version}-no-safety-advice`,
			blockers: [],
			conditionEvidence: [],
			feeds: [],
			hazards: [],
			guidance: [],
			policy: {
				version: "DEMO-NOT-APPROVED",
				approvalId: "DEMO-NOT-FOR-NAVIGATION",
				requiredGovernmentSources: [],
				baselineTopics: [],
				conditionTopics: [],
				hazardTopics: [],
				requiredConditions: [],
				requireCheckpoints: true,
				requiredWaypointTypes: [WaypointType.START, WaypointType.FINISH],
			},
		};
		const builder = new PackageArtifactBuilder();
		const artifact = builder.build(
			{
				core,
				safety,
				nextVersion: version,
				coreFingerprint: digest(canonical(core)),
				sourceFingerprint: sourceFingerprint(safety),
			},
			new TripSafetyContextResolver().resolve(core, safety),
			[],
			[],
			new Date().toISOString()
		);
		builder.verify(artifact.bytes, artifact.manifest);
		await new LocalPackageArtifactStorage().put(`${artifact.sha256}.zip`, artifact.bytes);
		const id = randomUUID();
		await m.query(
			`INSERT INTO offline_packages(id,trip_id,package_version,generation_key,schema_version,manifest,provenance,sha256,size_bytes,artifact_key,generated_at)
		 VALUES($1,$2,$3,$4,1,$5,$6,$4,$7,$8,$9)`,
			[
				id,
				tripId,
				version,
				artifact.sha256,
				artifact.manifest,
				{ testFixture: true, source: "CTMS-306 DEMO EVIDENCE ONLY; not approved safety pipeline" },
				artifact.bytes.length,
				`${artifact.sha256}.zip`,
				artifact.manifest.generatedAt,
			]
		);
		if (required)
			await m.query(
				"UPDATE offline_package_requirements SET package_id=$2,required_at=now(),last_checked_at=NULL,last_reason_code=NULL WHERE trip_id=$1",
				[tripId, id]
			);
		console.log(
			`[seed:package-policy] Demo v${version} created (required=${required}); source freshness remains unknown.`
		);
	});
}

/** Manual ongoing fixture only: NOT evidence of a successful departure gate. */
export async function seedPackagePolicyOngoing(
	db: DataSource,
	readableDemo: RecoveryDemoMode = false
): Promise<void> {
	if (process.env.NODE_ENV === "production") throw new Error("Fixture forbidden in production");
	await db.transaction(async (m) => {
		const tripId = recoveryDemoTripId(readableDemo);
		const [trip] = (await m.query("SELECT title,status FROM trips WHERE id=$1 FOR UPDATE", [
			tripId,
		])) as Array<{ title: string; status: string }>;
		if (
			!(
				trip?.title.startsWith(readableDemo ? "[DEMO CTMS-306]" : "[DEMO CTMS-316]") ||
				(readableDemo && trip?.title === "Sơn Trà – Hành trình ven biển")
			) ||
			!["published", "ongoing"].includes(trip.status)
		)
			throw new Error("Unexpected demo state");
		const [report] = (await m.query(
			`SELECT r.user_id,r.device_id,r.package_id FROM offline_package_device_reports r
		 JOIN offline_packages p ON p.id=r.package_id JOIN users u ON u.id=r.user_id
		 JOIN trip_porters tp ON tp.trip_id=r.trip_id AND tp.porter_id=r.user_id AND tp.status='assigned'
		 WHERE r.trip_id=$1 AND p.package_version=3 AND r.status='active' AND u.email='porter@ctms.local'
		 ORDER BY r.activated_at DESC LIMIT 1`,
			[tripId]
		)) as Array<{ user_id: string; device_id: string; package_id: string }>;
		if (!report) throw new Error("Real Porter device report for active demo v3 required");
		const newer = await m.query(
			"SELECT id FROM offline_packages WHERE trip_id=$1 AND package_version=4",
			[tripId]
		);
		if (!newer.length) throw new Error("Publish optional demo v4 first");
		await m.query(
			`INSERT INTO offline_package_departures(trip_id,user_id,device_id,package_id,locked_at)
		 VALUES($1,$2,$3,$4,now()) ON CONFLICT(trip_id) DO NOTHING`,
			[tripId, report.user_id, report.device_id, report.package_id]
		);
		const [lock] = (await m.query(
			"SELECT package_id,locked_at FROM offline_package_departures WHERE trip_id=$1",
			[tripId]
		)) as Array<{ package_id: string; locked_at: Date | null }>;
		if (lock.package_id !== report.package_id || !lock.locked_at)
			throw new Error("Conflicting demo lock; not overwritten");
		await m.query(
			"UPDATE trips SET status='ongoing',starts_at=LEAST(starts_at,now()-interval '1 minute'),ends_at=GREATEST(ends_at,now()+interval '1 day'),updated_at=now() WHERE id=$1",
			[tripId]
		);
	});
	console.log(
		"[seed:package-policy] MANUAL ONGOING FIXTURE: v3 locked, v4 optional; no source approval, NOT a successful departure-gate test."
	);
}

export async function seedRouteRecoveryDemo(
	db: DataSource,
	readableDemo: RecoveryDemoMode = false
): Promise<void> {
	if (process.env.NODE_ENV === "production")
		throw new Error("Demo seed is forbidden in production");
	if (
		process.argv.includes("--fresh") ||
		process.argv.includes("--clean") ||
		process.env.SEED_FRESH === "true"
	)
		throw new Error("Recovery demo must not run with destructive seed flags");
	if (!db.isInitialized) await db.initialize();
	const tripId = recoveryDemoTripId(readableDemo);
	const demoPrefix = readableDemo ? "[DEMO CTMS-306]" : "[DEMO CTMS-316]";
	const rows: Array<{ id: string; title: string; host_id: string; route_id: string }> =
		await db.query("SELECT id,title,host_id,route_id FROM trips WHERE id=$1", [tripId]);
	if (rows.length) {
		if (
			!rows[0].title.startsWith(demoPrefix) &&
			!(readableDemo && rows[0].title === "Sơn Trà – Hành trình ven biển")
		)
			throw new Error("Demo identity collision; refusing to modify existing Trip");
		const [metadata] = (await db.query(
			"SELECT * FROM offline_packages WHERE trip_id=$1 ORDER BY package_version DESC LIMIT 1",
			[tripId]
		)) as PackageMetadata[];
		if (!metadata) throw new Error("Demo package missing; refusing to replace existing data");
		const bytes = await new LocalPackageArtifactStorage().read(
			metadata.artifact_key,
			metadata.sha256,
			Number(metadata.size_bytes)
		);
		readVerifiedPackageRoute(bytes, metadata);
		const checkpoints = await db.query(
			"SELECT id,ST_Y(location::geometry) AS latitude,ST_X(location::geometry) AS longitude FROM checkpoints WHERE route_id=$1 ORDER BY route_position",
			[rows[0].route_id]
		);
		await new CheckpointArrivalsRepository(db).registerActivePackage({
			tripId,
			routeId: rows[0].route_id,
			routeVersion: metadata.manifest.route?.fingerprint ?? "",
			packageId: metadata.id,
			packageVersion: String(metadata.package_version),
			checkpoints,
		});
		if (
			process.argv.includes("--route-recovery-start") ||
			process.argv.includes("--route-recovery-prepare")
		) {
			const start = process.argv.includes("--route-recovery-start");
			await db.query(
				"UPDATE trips SET status=$2::trip_status,starts_at=now()+make_interval(mins=>$3),ends_at=now()+interval '7 days',booking_deadline=now()-interval '1 day',updated_at=now() WHERE id=$1",
				[tripId, start ? "ongoing" : "published", start ? -1 : 60]
			);
		}
		console.log(
			"[seed:recovery] Demo already exists; accounts, package and visits retained",
			tripId
		);
		return;
	}
	if (process.argv.includes("--route-recovery-start"))
		throw new Error("Create and download the demo package before starting the Trip");
	const [camperRow] = (await db.query(
		"SELECT id FROM users WHERE email=$1 AND role='camper' AND status='active'",
		[process.env.RECOVERY_DEMO_CAMPER_EMAIL ?? "camper@ctms.local"]
	)) as Array<{ id: string }>;
	const [hostRow] = (await db.query(
		"SELECT id FROM users WHERE email=$1 AND role='host' AND status='active'",
		[process.env.RECOVERY_DEMO_HOST_EMAIL ?? "host@ctms.local"]
	)) as Array<{ id: string }>;
	if (!camperRow || !hostRow)
		throw new Error("Existing active Camper and Host required; no accounts will be created");
	const camper = camperRow.id;
	const host = hostRow.id;
	const booking = randomUUID();
	const core = recoveryDemoCore();
	core.tripId = tripId;
	core.routeId = `${tripId.slice(0, -1)}2`;
	core.startsAt = new Date(
		Date.now() + (typeof readableDemo === "object" && readableDemo.departureDue ? -60000 : 3600000)
	).toISOString();
	core.endsAt = new Date(Date.now() + 7 * 86400000).toISOString();
	core.geometry = {
		type: "LineString",
		coordinates: [
			[108.2754, 16.1002],
			[108.277, 16.101],
			[108.278, 16.1025],
			[108.28, 16.103],
			[108.282, 16.102],
			[108.284, 16.1038],
		],
	};
	core.checkpoints = [0, 2, 5].map((index, order) => ({
		id: randomUUID(),
		routeId: core.routeId,
		name: readableDemo
			? [
					"Điểm tập trung ven biển (Mẫu)",
					"Điểm nghỉ giữa tuyến (Mẫu)",
					"Điểm kết thúc hành trình (Mẫu)",
				][order]
			: `[TEST] Trạm ${order + 1}`,
		type:
			order === 0
				? CheckpointType.START
				: order === 2
					? CheckpointType.FINISH
					: CheckpointType.REST,
		location: { type: "Point" as const, coordinates: core.geometry.coordinates[index] },
		radiusMeters: 30,
		expectedArrivalOffset: order * 30,
		instructions: readableDemo
			? [
					"Đối chiếu danh sách thành viên và thống nhất lịch trình với người hỗ trợ. Đây là điểm mẫu để thử giao diện, không dùng dẫn đường thực tế.",
					"Điểm dừng mẫu để xem mô tả và khoảng cách. Thời gian nghỉ do người phụ trách chuyến thống nhất.",
					"Điểm kết thúc mẫu để kiểm tra danh sách điểm dừng. Xác nhận đủ thành viên theo quy trình của chuyến.",
				][order]
			: "Test fixture only; not real navigation data.",
		routePosition: order / 2,
	}));
	core.waypoints = core.waypoints.map((w, index) => ({
		...w,
		id: randomUUID(),
		location: { type: "Point", coordinates: core.geometry.coordinates[index === 0 ? 0 : 5] },
		plannedAt: index === 0 ? core.startsAt : core.endsAt,
	}));
	const safety: PackageSafetyInputs = {
		revision: "demo-only-no-safety-advice",
		blockers: [],
		conditionEvidence: [],
		feeds: [],
		hazards: [],
		guidance: [],
		policy: {
			version: "DEMO-NOT-APPROVED",
			approvalId: "DEMO-NOT-FOR-NAVIGATION",
			requiredGovernmentSources: [],
			baselineTopics: [],
			conditionTopics: [],
			hazardTopics: [],
			requiredConditions: [],
			requireCheckpoints: true,
			requiredWaypointTypes: [WaypointType.START, WaypointType.FINISH],
		},
	};
	const builder = new PackageArtifactBuilder();
	const artifact = builder.build(
		{
			core,
			safety,
			nextVersion: 1,
			coreFingerprint: digest(canonical(core)),
			sourceFingerprint: sourceFingerprint(safety),
		},
		new TripSafetyContextResolver().resolve(core, safety),
		[],
		safety.guidance,
		new Date().toISOString()
	);
	const packageId = randomUUID();
	const metadata: PackageMetadata = {
		id: packageId,
		trip_id: core.tripId,
		package_version: 1,
		generation_key: artifact.sha256,
		schema_version: 1,
		manifest: artifact.manifest,
		sha256: artifact.sha256,
		size_bytes: artifact.bytes.length,
		artifact_key: `${artifact.sha256}.zip`,
		generated_at: new Date(artifact.manifest.generatedAt),
	};
	builder.verify(artifact.bytes, metadata.manifest);
	readVerifiedPackageRoute(artifact.bytes, metadata);
	const storage = new LocalPackageArtifactStorage();
	await storage.put(metadata.artifact_key, artifact.bytes);

	await db.transaction(async (manager) => {
		await manager.query(
			`INSERT INTO trekking_routes(id,host_id,name,description,route_geom,length_meters,difficulty,expected_duration_minutes,status)
        VALUES($1,$2,'[DEMO CTMS-316] Sơn Trà','Fictional test route; not for real navigation',ST_GeomFromGeoJSON($3)::geography,1500,'easy',120,'active')`,
			[core.routeId, host, JSON.stringify(core.geometry)]
		);
		await manager.query(
			`INSERT INTO trips(id,host_id,route_id,title,description,trip_type,duration_nights,starts_at,ends_at,meeting_point,booking_deadline,capacity_min,capacity_max,price_per_person,status)
        VALUES($1,$2,$3,'[DEMO CTMS-316] Sơn Trà - Quay lại tuyến','Synthetic UI demo; no safety guidance or live hazard sources; not for real navigation','day_trip',0,$4,$5,ST_GeomFromGeoJSON($6)::geography,($4::timestamptz - interval '1 day'),1,10,0,'published')`,
			[
				core.tripId,
				host,
				core.routeId,
				core.startsAt,
				core.endsAt,
				JSON.stringify({ type: "Point", coordinates: core.geometry.coordinates[0] }),
			]
		);
		for (const cp of core.checkpoints)
			await manager.query(
				`INSERT INTO checkpoints(id,route_id,name,location,radius_m,type,expected_arrival_offset,instructions,nearby_water_or_shelter,route_position)
        VALUES($1,$2,$3,ST_GeomFromGeoJSON($4)::geography,$5,$6,$7,$8,false,$9)`,
				[
					cp.id,
					cp.routeId,
					cp.name,
					JSON.stringify(cp.location),
					cp.radiusMeters,
					cp.type,
					cp.expectedArrivalOffset,
					cp.instructions,
					cp.routePosition,
				]
			);
		await manager.query(
			`INSERT INTO bookings(id,trip_id,user_id,num_people,status,payment_status,trip_starts_at_snapshot,trip_ends_at_snapshot,base_price,total_amount)
        VALUES($1,$2,$3,1,'confirmed','paid',$4,$5,0,0)`,
			[booking, core.tripId, camper, core.startsAt, core.endsAt]
		);
		await manager.query(
			`INSERT INTO booking_members(booking_id,user_id,is_primary,member_status,checked_in_at) VALUES($1,$2,true,'joined',$3)`,
			[booking, camper, new Date()]
		);
		await manager.query(
			`INSERT INTO offline_packages(id,trip_id,package_version,generation_key,schema_version,manifest,provenance,sha256,size_bytes,artifact_key,generated_at)
        VALUES($1,$2,1,$3,1,$4,$5,$6,$7,$8,$9)`,
			[
				packageId,
				core.tripId,
				metadata.generation_key,
				metadata.manifest,
				{ testFixture: true, source: "DEMO ONLY; builder-generated; not approved safety pipeline" },
				artifact.sha256,
				artifact.bytes.length,
				metadata.artifact_key,
				metadata.generated_at,
			]
		);
	});
	if (readableDemo) {
		await db.transaction(async (m) => {
			await m.query(
				"UPDATE trips SET title='Sơn Trà – Hành trình ven biển',description='Dữ liệu mẫu thử giao diện; không dùng dẫn đường hay hướng dẫn an toàn thực tế.' WHERE id=$1",
				[tripId]
			);
			await m.query("UPDATE trekking_routes SET name='Sơn Trà – Tuyến ven biển' WHERE id=$1", [
				core.routeId,
			]);
			await m.query(
				"INSERT INTO trip_porters(trip_id,porter_id,status) SELECT $1,id,'assigned' FROM users WHERE email='porter@ctms.local' AND role='porter' AND status='active' ON CONFLICT(trip_id,porter_id) DO NOTHING",
				[tripId]
			);
		});
	}
	await new CheckpointArrivalsRepository(db).registerActivePackage({
		tripId: core.tripId,
		routeId: core.routeId,
		routeVersion: artifact.manifest.route.fingerprint,
		packageId,
		packageVersion: "1",
		checkpoints: core.checkpoints.map((cp) => ({
			id: cp.id,
			latitude: cp.location.coordinates[1],
			longitude: cp.location.coordinates[0],
		})),
	});

	console.log(
		"[seed:recovery] Created DEMO package; no safety guidance. Download before starting Trip:",
		tripId
	);
	console.log(
		"[seed:recovery] Generate the basemap with the existing offline basemap worker after requesting the package metadata."
	);
}

/** CTMS-370: refresh only the existing Host monitoring fixture, retaining source history. */
/** Opt-in local monitoring fixture reusing existing accounts and preserving existing transactions. */
export async function seedHostMonitoringGroup(ds: DataSource): Promise<void> {
	if (!ds.isInitialized) await ds.initialize();
	await ds.transaction(async (manager) => {
		const [source] = await manager.query<
			Array<{ hostId: string; routeId: string; porterId: string }>
		>(`
 SELECT t.host_id AS "hostId",t.route_id AS "routeId",p.porter_id AS "porterId"
 FROM trips t JOIN users u ON u.id=t.host_id JOIN trip_porters p ON p.trip_id=t.id AND p.status='assigned'
 WHERE u.email='host@ctms.local' AND t.title='Chinh phục đèo Hải Vân' LIMIT 1`);
		if (!source) throw new Error("Existing Host monitoring Trip and assigned Porter are required");
		const accounts = await manager.query<Array<{ id: string; name: string }>>(`
 SELECT id,full_name AS name FROM users WHERE role='camper'
 AND (email='camper@ctms.local' OR full_name ~ '^Camper Demo [0-9]+$'
 OR id IN (SELECT user_id FROM booking_members WHERE booking_id=md5('ctms-370-group-booking')::uuid))
 ORDER BY (email='camper@ctms.local') DESC,id LIMIT 24`);
		if (accounts.length !== 24) throw new Error("24 existing Camper accounts are required");
		const names = [
			"Nguyễn Văn An",
			"Trần Quốc Huy",
			"Lê Thanh Mai",
			"Phạm Thanh Bình",
			"Nguyễn Minh Anh",
			"Đặng Ngọc Lan",
			"Võ Hoàng Nam",
			"Bùi Thu Hà",
			"Đỗ Minh Khang",
			"Hồ Phương Thảo",
			"Ngô Đức Anh",
			"Dương Thị Hương",
			"Lý Quang Huy",
			"Phan Bảo Ngọc",
			"Trịnh Hải Đăng",
			"Mai Khánh Linh",
			"Đinh Tuấn Kiệt",
			"Tạ Minh Châu",
			"Cao Thanh Tùng",
			"Lương Ngọc Ánh",
			"Vũ Gia Bảo",
			"Đoàn Thảo Nguyên",
			"Trương Hoài An",
			"Huỳnh Bích Trâm",
		];
		for (const [index, account] of accounts.entries()) {
			await manager.query(
				"UPDATE users SET full_name=$2 WHERE id=$1 AND full_name ~ '^Camper Demo [0-9]+$'",
				[account.id, names[index]]
			);
		}
		const [trip] = await manager.query<Array<{ id: string }>>(
			`
 INSERT INTO trips(id,host_id,route_id,title,description,trip_type,duration_nights,starts_at,ends_at,
 meeting_point,booking_deadline,capacity_min,capacity_max,seats_taken,price_per_person,status)
 SELECT md5('ctms-370-group-trip')::uuid,$1,$2,'Hành trình xanh Hải Vân',
 'Cùng khám phá đèo Hải Vân và thu gom rác dọc tuyến, góp phần giữ gìn cảnh quan thiên nhiên.',
 'day_trip',0,now()-interval '1 hour',now()+interval '6 hours',
 ST_StartPoint(r.route_geom::geometry)::geography,now()-interval '2 hours',1,30,24,0,'ongoing'
 FROM trekking_routes r WHERE r.id=$2
 ON CONFLICT(id) DO UPDATE SET title=EXCLUDED.title,description=EXCLUDED.description RETURNING id`,
			[source.hostId, source.routeId]
		);
		await manager.query(
			`INSERT INTO bookings(id,trip_id,user_id,num_people,status,payment_status,base_price,total_amount)
 VALUES(md5('ctms-370-group-booking')::uuid,$1,$2,24,'confirmed','not_required',0,0)
 ON CONFLICT(id) DO NOTHING`,
			[trip.id, accounts[0].id]
		);
		await manager.query(
			`INSERT INTO trip_porters(trip_id,porter_id,status) VALUES($1,$2,'assigned') ON CONFLICT DO NOTHING`,
			[trip.id, source.porterId]
		);
		for (const [index, account] of accounts.entries()) {
			await manager.query(
				`INSERT INTO booking_members(id,booking_id,user_id,is_primary,member_status,checked_in_at)
 VALUES(md5('ctms-370-group-member:' || $1::text)::uuid,md5('ctms-370-group-booking')::uuid,$1::uuid,$2,'joined',now()-interval '1 hour')
 ON CONFLICT(id) DO NOTHING`,
				[account.id, index === 0]
			);
		}
		const positioned = [
			...accounts.slice(0, 23).map((account) => ({ id: account.id, role: "camper" })),
			{ id: source.porterId, role: "porter" },
		];
		for (const [index, person] of positioned.entries()) {
			await manager.query(
				`INSERT INTO gps_logs(id,trip_id,user_id,participant_role,event_time,location,accuracy_meters,config_version,received_at)
 SELECT md5('ctms-370-group-gps:' || $1::text || ':' || $2::text)::uuid,$1::uuid,$2::uuid,$3::gps_participant_role,
 now()-make_interval(secs=>$4),ST_LineInterpolatePoint(r.route_geom::geometry,$5)::geography,5,'v3',now()
 FROM trekking_routes r WHERE r.id=$6
 ON CONFLICT(id) DO UPDATE SET event_time=EXCLUDED.event_time,received_at=EXCLUDED.received_at`,
				[
					trip.id,
					person.id,
					person.role,
					index === 23 ? 1200 : 30,
					index < 18 ? 0.35 : 0.55,
					source.routeId,
				]
			);
		}
	});
	console.log("[seed:host-monitoring] Existing-account group Trip prepared");
}

export async function seedHostTripMonitoring(ds: DataSource = dataSource): Promise<void> {
	if (!ds.isInitialized) await ds.initialize();
	await ds.transaction(async (manager) => {
		const trips = await manager.query<Array<{ id: string; routeId: string }>>(
			`SELECT t.id,t.route_id AS "routeId" FROM trips t JOIN users u ON u.id=t.host_id
			 JOIN trekking_routes r ON r.id=t.route_id
			 WHERE u.email='host@ctms.local' AND t.status='ongoing'
			 AND t.title IN ('Trekking Nam Hải Vân – Khám phá rừng ven biển','Chinh phục đèo Hải Vân')
			 AND r.name='Hải Vân Pass - Nam Hải Vân Trail' ORDER BY t.id LIMIT 1`
		);
		const trip = trips[0];
		if (!trip) throw new Error("Existing Host monitoring Trip is required");
		await manager.query("UPDATE trips SET title='Chinh phục đèo Hải Vân' WHERE id=$1", [trip.id]);
		await manager.query(
			`UPDATE trips SET title=CASE title
 WHEN '[DEMO CTMS-316] Sơn Trà - Quay lại tuyến' THEN 'Khám phá cung đường Sơn Trà'
 WHEN 'Sơn Trà - Nền mới' THEN 'Khám phá đỉnh Bàn Cờ' END
 WHERE host_id=(SELECT host_id FROM trips WHERE id=$1)
 AND title IN ('[DEMO CTMS-316] Sơn Trà - Quay lại tuyến','Sơn Trà - Nền mới')`,
			[trip.id]
		);
		const participants = await manager.query<Array<{ userId: string; role: string }>>(
			`SELECT DISTINCT m.user_id AS "userId",'camper' AS role FROM booking_members m
			 JOIN bookings b ON b.id=m.booking_id JOIN users u ON u.id=m.user_id
			 WHERE b.trip_id=$1 AND m.member_status='joined'
			 AND b.status IN ('confirmed','completed') AND u.email='camper@ctms.local'
			 UNION ALL SELECT porter_id,'porter' FROM trip_porters WHERE trip_id=$1 AND status='assigned'`,
			[trip.id]
		);
		if (participants.length === 0) throw new Error("Existing monitoring participants are required");
		for (const participant of participants) {
			const isCamper = participant.role === "camper";
			const farLocation = isCamper && process.argv.includes("--host-monitoring-far-location");
			const ageSeconds = isCamper ? 30 : 1200;
			const fraction = isCamper ? 0.35 : 0.55;
			for (let sample = 0; sample < 3; sample++) {
				await manager.query(
					`INSERT INTO gps_logs(id,trip_id,user_id,participant_role,event_time,location,
					 accuracy_meters,config_version,received_at)
					 SELECT md5('ctms-370-gps:' || $1::text || ':' || $2::text || ':' || $3::text || ':' || $6::text)::uuid,
					 $1::uuid,$2::uuid,$3::gps_participant_role,now()-($4::int+(2-$6::int)*10)*interval '1 second',
					 CASE WHEN $8::boolean THEN ST_SetSRID(ST_MakePoint(-122.084,37.4219983),4326)::geography
					 ELSE ST_LineInterpolatePoint(r.route_geom::geometry,$5::double precision)::geography END,5,'v3',now()
					 FROM trekking_routes r WHERE r.id=$7
					 ON CONFLICT(id) DO UPDATE SET event_time=EXCLUDED.event_time,location=EXCLUDED.location,
					 accuracy_meters=EXCLUDED.accuracy_meters,received_at=EXCLUDED.received_at`,
					[
						trip.id,
						participant.userId,
						participant.role,
						ageSeconds,
						fraction,
						sample,
						trip.routeId,
						farLocation,
					]
				);
			}
			if (isCamper) {
				await manager.query(
					`INSERT INTO safety_events(id,trip_id,user_id,participant_role,event_type,event_time,
					 location,accuracy_meters,distance_to_route_meters,consecutive_valid_samples,
					 route_id,route_version,config_version,received_at)
					 SELECT md5((CASE WHEN $4::boolean THEN 'ctms-370-far:' ELSE 'ctms-370-recovery:' END) || $1::text || ':' || $2::text)::uuid,
					 $1::uuid,$2::uuid,'camper',
					 CASE WHEN $4::boolean THEN 'OFF_ROUTE'::safety_event_type ELSE 'ON_ROUTE_RECOVERED'::safety_event_type END,
					 now()-interval '30 seconds',g.location,5,ST_Distance(g.location,r.route_geom),3,r.id,
					 COALESCE((SELECT route_version FROM safety_events WHERE trip_id=$1::uuid AND route_id=r.id
					 ORDER BY event_time DESC LIMIT 1),'v3'),'v3',now()
					 FROM trekking_routes r CROSS JOIN LATERAL (
					 SELECT CASE WHEN $4::boolean THEN ST_SetSRID(ST_MakePoint(-122.084,37.4219983),4326)::geography
					 ELSE ST_LineInterpolatePoint(r.route_geom::geometry,0.35)::geography END AS location
					 ) g WHERE r.id=$3
					 ON CONFLICT(id) DO UPDATE SET event_time=EXCLUDED.event_time,received_at=EXCLUDED.received_at`,
					[trip.id, participant.userId, trip.routeId, farLocation]
				);
			}
		}
	});
	console.log("[seed:host-monitoring] Existing Trip locations refreshed");
}

/** Opt-in operational alerts, sourced from GPS and Porter confirmations rather than warning rows. */
export async function seedHostMonitoringAlerts(ds: DataSource): Promise<void> {
	await ds.transaction(async (manager) => {
		const [trip] = await manager.query<Array<{ id: string; routeId: string; porterId: string }>>(`
 SELECT t.id,t.route_id AS "routeId",p.porter_id AS "porterId" FROM trips t
 JOIN trip_porters p ON p.trip_id=t.id AND p.status='assigned'
 WHERE t.id=md5('ctms-370-group-trip')::uuid AND t.status='ongoing' LIMIT 1`);
		if (!trip) throw new Error("Existing ongoing group Trip is required for alerts");
		const members = await manager.query<Array<{ id: string; userId: string }>>(`
 SELECT m.id,m.user_id AS "userId" FROM booking_members m JOIN users u ON u.id=m.user_id
 WHERE m.booking_id=md5('ctms-370-group-booking')::uuid AND m.member_status='joined'
 ORDER BY (u.email='camper@ctms.local') DESC,u.id`);
		const checkpoints = await manager.query<Array<{ id: string; fraction: number }>>(
			`
 SELECT c.id,ST_LineLocatePoint(r.route_geom::geometry,c.location::geometry) AS fraction
 FROM checkpoints c JOIN trekking_routes r ON r.id=c.route_id WHERE r.id=$1
 ORDER BY fraction DESC LIMIT 2`,
			[trip.routeId]
		);
		if (members.length < 3 || checkpoints.length !== 2 || Number(checkpoints[1].fraction) <= 0.55)
			throw new Error("Existing group members and two later Route checkpoints are required");
		const [finish, reference] = checkpoints;
		for (const [checkpoint, age] of [
			[reference, 65],
			[finish, 40],
		] as const) {
			await manager.query(
				`
 INSERT INTO checkpoint_visits(id,trip_id,checkpoint_id,member_id,confirmed_by_id,arrived_at,location)
 SELECT md5('ctms-374-visit:' || $1::text || ':' || $2::text)::uuid,$1::uuid,$2::uuid,$3::uuid,$4::uuid,
 now()-make_interval(mins=>$5::int),location FROM checkpoints WHERE id=$2::uuid
 ON CONFLICT(id) DO UPDATE SET arrived_at=EXCLUDED.arrived_at`,
				[trip.id, checkpoint.id, members[0].id, trip.porterId, age]
			);
		}
		for (const [index, member] of members.slice(0, 3).entries()) {
			const fraction =
				index === 0
					? 0.35
					: index === 1
						? (Number(reference.fraction) + Number(finish.fraction)) / 2
						: 1;
			await manager.query(
				`
 INSERT INTO gps_logs(id,trip_id,user_id,participant_role,event_time,location,accuracy_meters,config_version,received_at)
 SELECT md5('ctms-374-gps:' || $1::text || ':' || $2::text)::uuid,$1::uuid,$2::uuid,'camper',now()-interval '30 seconds',
 CASE WHEN $4::boolean THEN ST_Project(ST_LineInterpolatePoint(r.route_geom::geometry,$3)::geography,120,pi()/2)
 ELSE ST_LineInterpolatePoint(r.route_geom::geometry,$3)::geography END,5,'v3',now()
 FROM trekking_routes r WHERE r.id=$5
 ON CONFLICT(id) DO UPDATE SET event_time=EXCLUDED.event_time,location=EXCLUDED.location,received_at=EXCLUDED.received_at`,
				[trip.id, member.userId, fraction, index === 0, trip.routeId]
			);
			if (index === 1) continue;
			for (const recovered of index === 2 ? [false, true] : [false]) {
				await manager.query(
					`
 INSERT INTO safety_events(id,trip_id,user_id,participant_role,event_type,event_time,location,
 accuracy_meters,distance_to_route_meters,consecutive_valid_samples,route_id,route_version,config_version,received_at)
 SELECT md5('ctms-374-route:' || $1::text || ':' || $2::text || ':' || $3::text)::uuid,$1::uuid,$2::uuid,'camper',
 CASE WHEN $3::boolean THEN 'ON_ROUTE_RECOVERED'::safety_event_type ELSE 'OFF_ROUTE'::safety_event_type END,
 now()-make_interval(secs=>CASE WHEN $3::boolean THEN 30 ELSE 90 END),g.location,5,
 CASE WHEN $3::boolean THEN 0 ELSE 120 END,3,r.id,md5(ST_AsBinary(r.route_geom)),'v3',now()
 FROM trekking_routes r JOIN gps_logs g ON g.id=md5('ctms-374-gps:' || $1::text || ':' || $2::text)::uuid WHERE r.id=$4
 ON CONFLICT(id) DO UPDATE SET event_time=EXCLUDED.event_time,location=EXCLUDED.location,received_at=EXCLUDED.received_at`,
					[trip.id, member.userId, recovered, trip.routeId]
				);
			}
		}
	});
	console.log("[seed:host-monitoring] GPS, recovery and Porter checkpoint confirmations prepared");
}

const HAI_VAN_INBOX_TRIP_TITLES = [
	"Bình minh trên đèo Hải Vân",
	"Hải Vân – Cung đường ven núi",
	"Hải Vân – Mùa cỏ lau",
	"Hải Vân – Khám phá rừng xanh",
	"Hải Vân – Ngắm vịnh từ trên cao",
	"Hải Vân – Hành trình trong mây",
	"Hải Vân – Dấu chân bên sườn núi",
	"Hải Vân – Đón nắng đầu ngày",
	"Hải Vân – Gió biển và rừng núi",
	"Hải Vân – Cuối tuần giữa thiên nhiên",
	"Hải Vân – Con đường qua triền dốc",
	"Hải Vân – Khám phá đỉnh đèo",
	"Hải Vân – Sắc xanh mùa mới",
	"Hải Vân – Hẹn cùng bình minh",
	"Hải Vân – Về phía biển",
	"Hải Vân – Lắng nghe núi rừng",
	"Hải Vân – Ngày mới trên đỉnh núi",
	"Hải Vân – Bước qua rừng già",
	"Hải Vân – Dọc theo mây trắng",
	"Hải Vân – Vịnh xanh dưới chân đèo",
	"Hải Vân – Ngắm biển mùa thu",
	"Hải Vân – Nắng sớm bên đường mòn",
	"Hải Vân – Hành trình đón gió",
	"Hải Vân – Hoàng hôn trên sườn núi",
	"Hải Vân – Buổi sáng giữa tầng mây",
];

/** CTMS-380: additive inbox scenarios using the existing primary Host/Admin accounts. */
export async function seedInAppNotificationScenarios(ds: DataSource = dataSource): Promise<void> {
	if (!ds.isInitialized) await ds.initialize();
	const notices = new InAppNotificationsService(ds);
	await ds.transaction(async (manager) => {
		const actors: { id: string; email: string }[] = await manager.query(
			"SELECT id,email FROM users WHERE email = ANY($1) AND status = 'active'",
			[["host@ctms.local", "admin@ctms.local"]]
		);
		const host = actors.find((actor) => actor.email === "host@ctms.local");
		const admin = actors.find((actor) => actor.email === "admin@ctms.local");
		if (!host || !admin) throw new Error("Primary Host and Admin seed accounts are required");
		const routes: { id: string }[] = await manager.query(
			`SELECT id FROM trekking_routes WHERE host_id = $1 AND status = 'active'
			 AND (name ILIKE '%Hải Vân%' OR name ILIKE '%Hai Van%') ORDER BY created_at LIMIT 1`,
			[host.id]
		);
		if (!routes[0])
			throw new Error("An existing active Hai Van Route owned by the primary Host is required");
		await manager.query(
			`UPDATE users SET full_name = CASE WHEN id = $1 THEN 'Nguyễn Thị Mai' ELSE 'Nguyễn Minh Anh' END
			WHERE (id = $1 AND full_name = 'Nguyễn Thị Ban Mai') OR (id = $2 AND full_name = 'Lê Minh Tuấn')`,
			[host.id, admin.id]
		);
		for (const [index, title] of HAI_VAN_INBOX_TRIP_TITLES.entries()) {
			// Keep scenario identities stable when adding a new submission for realtime verification.
			const rejected = index === 23;
			const reminder = index === 22;
			const submittedAt = new Date(
				Date.now() - (rejected ? 25 * 60 : reminder ? 23 * 60 + 20 : index * 5) * 60_000
			);
			const startsAt = new Date();
			startsAt.setDate(startsAt.getDate() + 14 + index);
			startsAt.setHours(7, 0, 0, 0);
			const endsAt = new Date(startsAt.getTime() + 8 * 60 * 60_000);
			const key = `ctms-380-trip:${index}`;
			// Stable RFC-4122 version/variant bits are required by the public UUID validators.
			const seedId =
				"(substr(md5($1),1,12)||'4'||substr(md5($1),14,3)||'8'||substr(md5($1),18))::uuid";
			const oldRows: { id: string }[] = await manager.query(
				`SELECT id FROM trips
				WHERE id=md5($1)::uuid AND id<>${seedId} AND host_id=$2`,
				[key, host.id]
			);
			for (const old of oldRows) {
				const protectedRows: { id: string }[] = await manager.query(
					`SELECT id FROM trips WHERE id=$1 AND
					(updated_at<>created_at OR title<>$2 OR status NOT IN ('pending_approval','rejected')
					 OR EXISTS(SELECT 1 FROM bookings WHERE trip_id=$1))`,
					[old.id, title]
				);
				if (protectedRows.length)
					throw new Error("An earlier inbox fixture has user changes; refusing to replace it");
				// Only untouched rows created by this fixture are repaired; operational Trips are never selected.
				await manager.query("DELETE FROM in_app_notifications WHERE trip_id=$1", [old.id]);
				await manager.query("DELETE FROM audit_logs WHERE target_type='trip' AND target_id=$1", [
					old.id,
				]);
				await manager.query("DELETE FROM trips WHERE id=$1", [old.id]);
			}
			const inserted: { id: string }[] = await manager.query(
				`INSERT INTO trips
				(id,host_id,route_id,title,trip_type,duration_nights,starts_at,ends_at,meeting_point,meeting_at,
				 booking_deadline,capacity_min,capacity_max,price_per_person,status,created_at,updated_at)
				SELECT ${seedId},$2,r.id,$3,'day_trip',0,$4,$5,ST_StartPoint(r.route_geom::geometry)::geography,
				$4::timestamptz-interval '30 minutes',$4::timestamptz-interval '2 days',2,20,350000,
				$6::trip_status,$7,$7 FROM trekking_routes r WHERE r.id=$8 ON CONFLICT(id) DO NOTHING RETURNING id`,
				[
					key,
					host.id,
					title,
					startsAt,
					endsAt,
					rejected ? TripStatus.REJECTED : TripStatus.PENDING_APPROVAL,
					submittedAt,
					routes[0].id,
				]
			);
			const trips: { id: string; status: string; updatedAt: Date }[] = await manager.query(
				`SELECT id,status,updated_at AS "updatedAt" FROM trips WHERE id=${seedId}`,
				[key]
			);
			const trip = trips[0];
			// Preserve all existing user decisions, dates, prices, and read state on reruns.
			if (inserted.length === 0) continue;
			await manager.query(
				`INSERT INTO trip_waypoints(id,trip_id,type,name,location,day_number,sequence_order,planned_at)
				SELECT md5($1||':start')::uuid,$2::uuid,'start'::waypoint_type,'Điểm tập trung chân đèo',ST_StartPoint(r.route_geom::geometry)::geography,1,1,$3::timestamptz
				FROM trekking_routes r WHERE r.id=$5
				UNION ALL SELECT md5($1||':finish')::uuid,$2::uuid,'finish'::waypoint_type,'Điểm kết thúc hành trình',ST_EndPoint(r.route_geom::geometry)::geography,1,2,$4::timestamptz
				FROM trekking_routes r WHERE r.id=$5`,
				[key, trip.id, startsAt, endsAt, routes[0].id]
			);
			await manager.query(
				`INSERT INTO audit_logs(id,actor_id,action,target_type,target_id,"before","after",reason,created_at)
				VALUES(md5($1||':submit')::uuid,$2,'trip.submitted_for_approval','trip',$3,
				'{"status":"draft"}'::jsonb,'{"status":"pending_approval"}'::jsonb,'Chủ chuyến gửi lịch trình để xét duyệt.',$4)`,
				[key, host.id, trip.id, submittedAt]
			);
			const type = rejected
				? InAppNotificationType.AUTO_REJECTED
				: reminder
					? InAppNotificationType.REVIEW_REMINDER
					: InAppNotificationType.REVIEW_REQUESTED;
			await notices.enqueueTripReview(
				manager,
				trip.id,
				type,
				trip.updatedAt.toISOString(),
				reminder || rejected ? new Date() : submittedAt
			);
			if (reminder || rejected)
				await manager.query(
					`INSERT INTO audit_logs(id,actor_id,action,target_type,target_id,"before","after",reason)
				VALUES(md5($1||':outcome')::uuid,NULL,$2,'trip',$3,'{"status":"pending_approval"}'::jsonb,$4::jsonb,$5)`,
					[
						key,
						rejected ? "trip.auto_rejected" : "trip.review.reminder_sent",
						trip.id,
						JSON.stringify({ status: trip.status }),
						rejected
							? "Chuyến đi chưa được duyệt trong thời hạn 24 giờ."
							: "Lịch trình đang chờ xét duyệt trước khi hết hạn.",
					]
				);
			if (index === 0)
				await manager.query(
					"UPDATE in_app_notifications SET read_at=now() WHERE trip_id=$1 AND recipient_id=$2",
					[trip.id, admin.id]
				);
		}
		// Historical inbox records retain read state after their original Trip becomes unavailable.
		for (const actor of [host, admin]) {
			await manager.query(
				`DELETE FROM in_app_notifications WHERE recipient_id=$1
				AND id=md5('ctms-380-unavailable:'||$1::text)::uuid AND read_at IS NULL`,
				[actor.id]
			);
			await manager.query(
				`INSERT INTO in_app_notifications
			(id,recipient_id,trip_id,event_type,source_key,occurred_at)
			VALUES(uuid_generate_v4(),$1::uuid,NULL,$2,'ctms-380-unavailable:'||$1::text,now()-interval '1 hour')
			ON CONFLICT(source_key,recipient_id) DO NOTHING`,
				[
					actor.id,
					actor.id === host.id
						? InAppNotificationType.AUTO_REJECTED
						: InAppNotificationType.REVIEW_REQUESTED,
				]
			);
		}
	});
	console.log(
		"[seed:in-app-notifications] Existing primary accounts and additive inbox scenarios prepared"
	);
}

/** Additive reputation scenarios in the default main seed and the targeted rerun. */
async function seedReputationScenarios(ds = dataSource): Promise<void> {
	if (process.env.NODE_ENV === "production") throw new Error("Local reputation data only");
	const database = new URL(process.env.DATABASE_URL ?? "postgresql://localhost/ctms");
	if (!["localhost", "127.0.0.1", "[::1]", "postgres"].includes(database.hostname)) {
		throw new Error("Reputation scenarios require a local database");
	}
	if (!ds.isInitialized) await ds.initialize();
	await ds.transaction(async (manager) => {
		const accounts: Array<{ id: string; email: string }> = await manager.query(
			"SELECT id,email FROM users WHERE status='active' AND email IN ('host@ctms.local','camper@ctms.local','porter@ctms.local')"
		);
		const host = accounts.find((person) => person.email === "host@ctms.local");
		const camper = accounts.find((person) => person.email === "camper@ctms.local");
		const porter = accounts.find((person) => person.email === "porter@ctms.local");
		if (!host || !camper || !porter) throw new Error("Existing local accounts required");
		await manager.query(
			"UPDATE users SET full_name='Nguyễn Thị Mai' WHERE id=$1 AND full_name='Host Ban Mai'",
			[host.id]
		);
		const routes: Array<{ id: string }> = await manager.query(
			"SELECT id FROM trekking_routes WHERE host_id=$1 ORDER BY (name ILIKE '%Sơn Trà%') DESC,created_at,id LIMIT 1",
			[host.id]
		);
		if (!routes[0]) throw new Error("An existing Host route is required");
		const others: Array<{ id: string }> = await manager.query(
			"SELECT id FROM users WHERE role='porter' AND status='active' AND id<>$1 ORDER BY created_at,id LIMIT 1",
			[porter.id]
		);
		if (others[0]) {
			await manager.query(
				"UPDATE users SET full_name='Trần Quốc Huy' WHERE id=$1 AND full_name ~ '^Porter [0-9]+$'",
				[others[0].id]
			);
		}
		for (const scenario of [
			{ key: 1, title: "Sơn Trà – Bình minh trên đỉnh Bàn Cờ", status: "assigned", rating: 4 },
			{ key: 2, title: "Sơn Trà – Dạo bước dưới tán rừng", status: "unassigned", rating: 5 },
		]) {
			const trip = `d4140000-0000-4000-8000-00000000000${scenario.key}`;
			const booking = `d4140000-0000-4000-8001-00000000000${scenario.key}`;
			const member = `d4140000-0000-4000-8002-00000000000${scenario.key}`;
			await manager.query(
				`INSERT INTO trips(id,host_id,route_id,title,trip_type,duration_nights,starts_at,ends_at,
				meeting_point,booking_deadline,capacity_min,capacity_max,seats_taken,price_per_person,status)
				VALUES($1,$2,$3,$4,'day_trip',0,now()-interval '6 hours',now()-interval '2 hours',
				ST_GeogFromText('POINT(108.28 16.12)'),now()-interval '2 days',1,12,1,0,'completed')
				ON CONFLICT(id) DO NOTHING`,
				[trip, host.id, routes[0].id, scenario.title]
			);
			await manager.query(
				`INSERT INTO bookings(id,trip_id,user_id,num_people,status,payment_status,completed_at,
				trip_starts_at_snapshot,trip_ends_at_snapshot)
				SELECT $1,id,$2,1,'completed','not_required',ends_at,starts_at,ends_at FROM trips WHERE id=$3
				ON CONFLICT(id) DO NOTHING`,
				[booking, camper.id, trip]
			);
			await manager.query(
				`INSERT INTO booking_members(id,booking_id,user_id,is_primary,member_status,checked_in_at)
				SELECT $1,id,$2,true,'joined',trip_starts_at_snapshot FROM bookings WHERE id=$3
				ON CONFLICT(id) DO NOTHING`,
				[member, camper.id, booking]
			);
			for (const person of [porter, ...(scenario.key === 1 ? others : [])]) {
				await manager.query(
					"INSERT INTO trip_porters(trip_id,porter_id,status) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
					[trip, person.id, scenario.status]
				);
			}
			await manager.query(
				`WITH saved AS (
				INSERT INTO porter_reviews(booking_id,member_id,reviewer_id,trip_id,porter_id,rating,comment,
				edit_expires_at,created_at,updated_at)
				SELECT id,$2,$3,trip_id,$4,$5,'Hướng dẫn rõ ràng, luôn chờ cả đoàn ở điểm nghỉ.',
				date_trunc('milliseconds',completed_at+interval '24 hours'),
				completed_at+interval '5 minutes',completed_at+interval '5 minutes' FROM bookings WHERE id=$1
				ON CONFLICT DO NOTHING RETURNING *)
				INSERT INTO porter_review_revisions(review_id,revision,rating,comment,recorded_at)
				SELECT id,revision,rating,comment,updated_at FROM saved`,
				[booking, member, camper.id, porter.id, scenario.rating]
			);
			await manager.query(
				`INSERT INTO trip_reviews(booking_id,member_id,reviewer_id,trip_id,host_id,target,target_id,
				rating,comment,created_at,updated_at)
				SELECT id,$2,$3,trip_id,$4,'host',$4,$5,'Tổ chức chu đáo, lịch trình phù hợp với cả đoàn.',
				completed_at+interval '5 minutes',completed_at+interval '5 minutes'
				FROM bookings WHERE id=$1 ON CONFLICT DO NOTHING`,
				[booking, member, camper.id, host.id, scenario.rating]
			);
		}
		const invitationTrip = "d4140000-0000-4000-8000-000000000003";
		await manager.query(
			`INSERT INTO trips(id,host_id,route_id,title,trip_type,duration_nights,starts_at,ends_at,
			meeting_point,booking_deadline,capacity_min,capacity_max,seats_taken,price_per_person,status)
			VALUES($1,$2,$3,'Sơn Trà – Hẹn mùa lá mới','day_trip',0,now()+interval '7 days',
			now()+interval '7 days 6 hours',ST_GeogFromText('POINT(108.28 16.12)'),
			now()+interval '5 days',1,12,0,0,'published') ON CONFLICT(id) DO NOTHING`,
			[invitationTrip, host.id, routes[0].id]
		);
		for (const person of [porter, ...others]) {
			await manager.query(
				`INSERT INTO porter_requests(trip_id,porter_id,requested_by,requested_role,note,status,expires_at)
				SELECT $1,$2,$3,'support','Hỗ trợ đoàn trên tuyến rừng và nhắc cả đoàn tại các điểm nghỉ.',
				'pending',now()+interval '2 days'
				WHERE NOT EXISTS(SELECT 1 FROM porter_requests WHERE trip_id=$1 AND porter_id=$2)`,
				[invitationTrip, person.id, host.id]
			);
		}
	});
}

/** Deterministic UUIDv8 with RFC variant bits, accepted by API UUID validation. */
export function porterLifecycleFixtureId(key: string): string {
	const hex = createHash("sha256").update(key).digest("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Additive operational fixtures; never reset a Trip after a Porter has used it. */
export async function seedPorterTripLifecycle(ds: DataSource = dataSource): Promise<void> {
	if (!ds.isInitialized) await ds.initialize();
	await ds.transaction(async (manager) => {
		const users: Array<{ id: string; email: string }> = await manager.query(
			`SELECT id,email FROM users WHERE status='active'
			 AND ((email='host@ctms.local' AND role='host')
			 OR (email='porter@ctms.local' AND role='porter')
			 OR (email IN ('camper@ctms.local','camper2@ctms.local') AND role='camper'))`
		);
		const host = users.find((user) => user.email === "host@ctms.local");
		const porter = users.find((user) => user.email === "porter@ctms.local");
		const camper = users.find((user) => user.email === "camper@ctms.local");
		const secondCamper = users.find((user) => user.email === "camper2@ctms.local");
		if (!host || !porter || !camper) {
			throw new Error("Cần có tài khoản host, porter và camper chính trước khi bổ sung chuyến đi.");
		}
		const routes: Array<{ id: string }> = await manager.query(
			`SELECT id FROM trekking_routes WHERE host_id=$1 AND status='active'
			 ORDER BY (name ILIKE '%Sơn Trà%') DESC,created_at,id LIMIT 1`,
			[host.id]
		);
		if (!routes[0]) throw new Error("Chủ chuyến cần có ít nhất một tuyến đường đang hoạt động.");
		const scenarios = [
			{
				key: "departure",
				title: "Đi bộ ven rừng Sơn Trà",
				startHours: 0.65,
				endHours: 6,
				status: TripStatus.PUBLISHED,
			},
			{
				key: "return",
				title: "Ngắm biển từ đỉnh Bàn Cờ",
				startHours: -4,
				endHours: -1,
				status: TripStatus.ONGOING,
			},
			{
				key: "upcoming",
				title: "Đón bình minh trên bán đảo Sơn Trà",
				startHours: 24,
				endHours: 30,
				status: TripStatus.PUBLISHED,
			},
		];
		for (const scenario of scenarios) {
			// One set per calendar day; running again retains dates, notes and all user transitions.
			const key = `porter-lifecycle:${new Date().toISOString().slice(0, 10)}:${scenario.key}`;
			// Repair only untouched records from the initial pre-release UUID generation bug.
			// Explicit opt-in; never re-key a Trip or remove records with operational history.
			if (process.argv.includes("--repair-porter-lifecycle-ids")) {
				const legacy: Array<{ id: string }> = await manager.query(
					`SELECT id FROM trips WHERE id=md5($1)::uuid AND host_id=$2
					 AND title=$3 AND status=$4::trip_status AND updated_at=created_at
					 AND NOT EXISTS(SELECT 1 FROM audit_logs WHERE target_id=trips.id)
					 AND NOT EXISTS(SELECT 1 FROM offline_packages WHERE trip_id=trips.id)
					 AND NOT EXISTS(SELECT 1 FROM payments p JOIN bookings b ON b.id=p.booking_id WHERE b.trip_id=trips.id)
					 AND NOT EXISTS(SELECT 1 FROM bookings WHERE trip_id=trips.id AND
					  (id<>md5($1||':booking')::uuid OR status<>'confirmed' OR total_amount<>0))
					 FOR UPDATE`,
					[key, host.id, scenario.title, scenario.status]
				);
				if (legacy[0]) {
					await manager.query("DELETE FROM bookings WHERE trip_id=$1", [legacy[0].id]);
					await manager.query("DELETE FROM trips WHERE id=$1", [legacy[0].id]);
				}
			}
			const trips: Array<{ id: string }> = await manager.query(
				`INSERT INTO trips(id,host_id,route_id,title,description,trip_type,duration_nights,
				 starts_at,ends_at,meeting_point,meeting_at,booking_deadline,capacity_min,capacity_max,
				 seats_taken,price_per_person,status,participation_evaluated_at,actual_started_at,started_by_id)
				 SELECT $1::uuid,$2,r.id,$3,
				 'Hành trình đi bộ cộng đồng, khám phá rừng và ngắm biển. Đơn vị tổ chức hỗ trợ chi phí tham gia.',
				 'day_trip',0,now()+$4*interval '1 hour',now()+$5*interval '1 hour',
				 ST_StartPoint(r.route_geom::geometry)::geography,now()+($4-0.5)*interval '1 hour',
				 now()+($4-2)*interval '1 hour',1,12,1,0,$6::trip_status,
				 CASE WHEN $4<2 THEN now() ELSE NULL END,
				 CASE WHEN $6='ongoing' THEN now()+$4*interval '1 hour' ELSE NULL END,
				 CASE WHEN $6='ongoing' THEN $7::uuid ELSE NULL END
				 FROM trekking_routes r WHERE r.id=$8
				 ON CONFLICT(id) DO NOTHING RETURNING id`,
				[
					porterLifecycleFixtureId(key),
					host.id,
					scenario.title,
					scenario.startHours,
					scenario.endHours,
					scenario.status,
					porter.id,
					routes[0].id,
				]
			);
			const tripId = trips[0]?.id ?? porterLifecycleFixtureId(key);
			const existingWaypoints: Array<{ type: string }> = await manager.query(
				"SELECT type::text AS type FROM trip_waypoints WHERE trip_id=$1",
				[tripId]
			);
			const routeCheckpoints: Array<{ id: string; name: string }> = await manager.query(
				"SELECT id, name FROM checkpoints WHERE route_id=$1 ORDER BY route_position ASC, id ASC",
				[routes[0].id]
			);
			const firstCheckpoint = routeCheckpoints[0] ?? null;
			const lastCheckpoint =
				routeCheckpoints.length > 0 ? routeCheckpoints[routeCheckpoints.length - 1] : null;
			if (!existingWaypoints.some((wp) => wp.type === WaypointType.START)) {
				await manager.query(
					`INSERT INTO trip_waypoints(
						id,trip_id,checkpoint_id,type,name,location,day_number,sequence_order,planned_at
					)
					SELECT $1::uuid,t.id,$2::uuid,'start'::waypoint_type,$3,
						COALESCE(c.location,ST_StartPoint(r.route_geom::geometry)::geography),
						1,1,t.starts_at
					FROM trips t
					JOIN trekking_routes r ON r.id=t.route_id
					LEFT JOIN checkpoints c ON c.id=$2::uuid
					WHERE t.id=$4
					ON CONFLICT(id) DO NOTHING`,
					[
						porterLifecycleFixtureId(`${key}:waypoint:start`),
						firstCheckpoint?.id ?? null,
						firstCheckpoint?.name ?? "Điểm xuất phát tuyến Sơn Trà",
						tripId,
					]
				);
			}
			if (!existingWaypoints.some((wp) => wp.type === WaypointType.FINISH)) {
				await manager.query(
					`INSERT INTO trip_waypoints(
						id,trip_id,checkpoint_id,type,name,location,day_number,sequence_order,planned_at
					)
					SELECT $1::uuid,t.id,$2::uuid,'finish'::waypoint_type,$3,
						COALESCE(c.location,ST_EndPoint(r.route_geom::geometry)::geography),
						1,2,t.ends_at
					FROM trips t
					JOIN trekking_routes r ON r.id=t.route_id
					LEFT JOIN checkpoints c ON c.id=$2::uuid
					WHERE t.id=$4
					ON CONFLICT(id) DO NOTHING`,
					[
						porterLifecycleFixtureId(`${key}:waypoint:finish`),
						lastCheckpoint?.id ?? null,
						lastCheckpoint?.name ?? "Điểm kết thúc tuyến Sơn Trà",
						tripId,
					]
				);
			}
			if (!trips[0]) {
				continue;
			}
			await manager.query(
				"INSERT INTO trip_porters(trip_id,porter_id,status) VALUES($1,$2,'assigned')",
				[tripId, porter.id]
			);
			await manager.query(
				`INSERT INTO bookings(id,trip_id,user_id,num_people,status,payment_status,base_price,total_amount,
				 trip_starts_at_snapshot,trip_ends_at_snapshot,created_at)
				 SELECT $1::uuid,id,$2,1,'confirmed','not_required',0,0,starts_at,ends_at,
				 LEAST(now() - interval '2 days', starts_at - interval '2 days')
				 FROM trips WHERE id=$3`,
				[porterLifecycleFixtureId(`${key}:booking`), camper.id, tripId]
			);
			// Keep departure & upcoming trips 'registered' so Porter can manually check in
			// campers before starting the trip; only the already-ongoing return trip is 'joined'.
			const initialMemberStatus = scenario.key === "return" ? "joined" : "registered";
			await manager.query(
				`INSERT INTO booking_members(id,booking_id,user_id,is_primary,member_status,checked_in_at)
				 VALUES($1::uuid,$2::uuid,$3,true,$4::booking_member_status,CASE WHEN $4::booking_member_status='joined' THEN now() ELSE NULL END)`,
				[
					porterLifecycleFixtureId(`${key}:member`),
					porterLifecycleFixtureId(`${key}:booking`),
					camper.id,
					initialMemberStatus,
				]
			);
			// The ongoing Trip has a second member whose phone was lost, so the Porter can confirm
			// checkpoints for them while the first member's phone still works (BR-498).
			if (scenario.key === "return" && secondCamper) {
				const bookingId = porterLifecycleFixtureId(`${key}:booking-2`);
				const memberId = porterLifecycleFixtureId(`${key}:member-2`);
				await manager.query(
					`INSERT INTO bookings(id,trip_id,user_id,num_people,status,payment_status,base_price,total_amount,
					 trip_starts_at_snapshot,trip_ends_at_snapshot,created_at)
					 SELECT $1::uuid,id,$2,1,'confirmed','not_required',0,0,starts_at,ends_at,starts_at - interval '2 days'
					 FROM trips WHERE id=$3`,
					[bookingId, secondCamper.id, tripId]
				);
				await manager.query(
					`INSERT INTO booking_members(id,booking_id,user_id,is_primary,member_status,checked_in_at)
					 VALUES($1::uuid,$2::uuid,$3,true,'joined',now() - interval '4 hours')`,
					[memberId, bookingId, secondCamper.id]
				);
				await manager.query("UPDATE trips SET seats_taken=2 WHERE id=$1", [tripId]);
				await manager.query(
					`INSERT INTO trip_member_device_losses(id,trip_id,member_id,reason,note,reported_by_id,reported_at)
					 VALUES($1::uuid,$2,$3::uuid,'lost','Điện thoại rơi xuống khe đá khi qua suối, đã tìm nhưng không thấy.',
					 $4,now() - interval '90 minutes')`,
					[porterLifecycleFixtureId(`${key}:device-loss`), tripId, memberId, porter.id]
				);
			}
		}
	});
	console.log(
		"[seed:porter-lifecycle] Đã bổ sung chuyến đi cho các tài khoản chính; giữ nguyên chuyến đã có."
	);
}

/** Refresh telemetry only on the known operational fixture; never change Trip/user/financial state. */
export async function seedMemberLocations(
	ds: DataSource = dataSource,
	required = true
): Promise<void> {
	if (!ds.isInitialized) await ds.initialize();
	const seeded = await ds.transaction(async (manager) => {
		const fixture = porterLifecycleFixtureId(
			`porter-lifecycle:${new Date().toISOString().slice(0, 10)}:return`
		);
		const rows: Array<{ tripId: string; routeId: string; camperId: string; porterId: string }> =
			await manager.query(
				`SELECT t.id AS "tripId",t.route_id AS "routeId",c.id AS "camperId",p.id AS "porterId"
			 FROM trips t JOIN users h ON h.id=t.host_id AND h.email='host@ctms.local'
			 JOIN users c ON c.email='camper@ctms.local' AND c.status='active'
			 JOIN users p ON p.email='porter@ctms.local' AND p.status='active'
			 WHERE t.id=$1 AND t.status='ongoing'
			 AND EXISTS(SELECT 1 FROM trip_porters tp WHERE tp.trip_id=t.id AND tp.porter_id=p.id AND tp.status='assigned')
			 AND EXISTS(SELECT 1 FROM booking_members m JOIN bookings b ON b.id=m.booking_id
			  WHERE b.trip_id=t.id AND b.status='confirmed' AND m.user_id=c.id AND m.member_status='joined' AND m.left_at IS NULL)`,
				[fixture]
			);
		const trip = rows[0];
		if (!trip) {
			if (!required) return false;
			throw new Error(
				"Cần chuyến đi đang diễn ra của seed:porter-lifecycle; không đặt lại chuyến đã kết thúc."
			);
		}
		for (const [userId, role, fraction] of [
			[trip.camperId, "camper", 0.35],
			[trip.porterId, "porter", 0.55],
		] as const) {
			let latestId = "";
			for (let sample = 0; sample < 3; sample++) {
				latestId = randomUUID();
				await manager.query(
					`INSERT INTO gps_logs(id,trip_id,user_id,participant_role,event_time,location,accuracy_meters,config_version,received_at)
					 SELECT $1,$2,$3,$4::gps_participant_role,now()-$6::int*interval '1 second',position.location,5,'v3',now()
					 FROM trekking_routes r CROSS JOIN LATERAL (
					 SELECT CASE WHEN $4='camper'
					 THEN ST_Project(ST_LineInterpolatePoint(r.route_geom::geometry,$5)::geography,100,step*pi()/2)
					 ELSE ST_LineInterpolatePoint(r.route_geom::geometry,$5)::geography END AS location
					 FROM generate_series(0,3) step ORDER BY ST_Distance(
					 CASE WHEN $4='camper' THEN ST_Project(ST_LineInterpolatePoint(r.route_geom::geometry,$5)::geography,100,step*pi()/2)
					 ELSE ST_LineInterpolatePoint(r.route_geom::geometry,$5)::geography END,r.route_geom) DESC LIMIT 1
					 ) position WHERE r.id=$7`,
					[latestId, trip.tripId, userId, role, fraction, (2 - sample) * 10, trip.routeId]
				);
			}
			if (role === "camper")
				await manager.query(
					`INSERT INTO safety_events(id,trip_id,user_id,participant_role,event_type,event_time,location,
				 accuracy_meters,distance_to_route_meters,consecutive_valid_samples,route_id,route_version,config_version,received_at)
				 SELECT $1,g.trip_id,g.user_id,'camper','OFF_ROUTE',g.event_time,g.location,5,
				 ST_Distance(g.location,r.route_geom),3,r.id,md5(ST_AsText(r.route_geom::geometry)),'v3',now()
				 FROM gps_logs g JOIN trekking_routes r ON r.id=$3 WHERE g.id=$2`,
					[randomUUID(), latestId, trip.routeId]
				);
		}
	});
	if (seeded !== false)
		console.log(
			"[seed:member-locations] Đã bổ sung vị trí đồng bộ cho khách tham gia và người dẫn đoàn hiện có."
		);
}

export async function runMasterSeed(): Promise<void> {
	if (process.env.NODE_ENV === "production") {
		throw new Error("[seed:master] Refusing to run seed script in production environment!");
	}
	if (process.argv.includes("--da-nang-images-only")) {
		try {
			const updated = await refreshDaNangSeedImages(
				dataSource,
				process.argv.includes("--published-only")
			);
			console.log("[seed:da-nang-images] Số chuyến đã cập nhật ảnh:", updated);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--member-locations-only")) {
		try {
			await seedMemberLocations();
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--porter-lifecycle-only")) {
		try {
			await seedPorterTripLifecycle();
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--da-nang-only")) {
		try {
			console.log("[seed:da-nang]", await refreshDaNangSeedData(dataSource));
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--reputation-only")) {
		try {
			await seedReputationScenarios();
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--health-recommendations-only")) {
		try {
			await seedCamperHealthProfile(dataSource);
			await seedCamperTripPreferences(dataSource);
			await seedHealthRecommendationTrips(dataSource);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	const standaloneSeed = process.argv.includes("--health-profile-only")
		? seedCamperHealthProfile
		: process.argv.includes("--financial-adjustments-only")
			? seedFinancialAdjustments
			: process.argv.includes("--bank-accounts-only")
				? seedUserBankAccounts
				: process.argv.includes("--group-bookings-only")
					? seedHostGroupBookingsWithEquipment
					: undefined;
	if (standaloneSeed) {
		try {
			await standaloneSeed();
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--porter-reviews-only")) {
		try {
			await seedPorterReviewScenarios();
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--in-app-notifications-only")) {
		try {
			await seedInAppNotificationScenarios(dataSource);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--host-monitoring-only")) {
		try {
			await seedHostTripMonitoring(dataSource);
			if (process.argv.includes("--host-monitoring-group"))
				await seedHostMonitoringGroup(dataSource);
			if (process.argv.includes("--host-monitoring-alerts"))
				await seedHostMonitoringAlerts(dataSource);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--revenue-analytics-only")) {
		try {
			await seedRevenueAnalyticsScenarios(dataSource);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--weather-ai-review-only")) {
		try {
			await seedWeatherAiReview();
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--danger-zone-reports-only")) {
		try {
			await seedPorterDangerZoneReports(dataSource);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--safety-hotspots-only")) {
		try {
			if (!dataSource.isInitialized) await dataSource.initialize();
			await seedSafetyHotspotScenarios(dataSource);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--performance-reports-only")) {
		try {
			await seedPerformanceReportsScenarios(dataSource);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (
		process.argv.some((arg) =>
			["--route-recovery-only", "--route-recovery-start", "--route-recovery-prepare"].includes(arg)
		)
	) {
		try {
			await seedRouteRecoveryDemo(dataSource);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--demand-insights-only")) {
		try {
			await seedDemandInsightScenarios(dataSource);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (
		process.argv.includes("--review-analysis-only") ||
		process.argv.includes("--review-analysis-vietnamese-only") ||
		process.argv.includes("--review-analysis-video-only")
	) {
		try {
			await seedReviewAnalysisScenarios(
				dataSource,
				process.argv.includes("--review-analysis-vietnamese-only"),
				process.argv.includes("--review-analysis-video-only") ? 2 : 1
			);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (
		process.argv.includes("--trip-reviews-only") ||
		process.argv.includes("--trip-review-titles-only")
	) {
		try {
			await seedTripReviewScenarios(dataSource, process.argv.includes("--trip-review-titles-only"));
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	if (process.argv.includes("--survival-knowledge-only")) {
		try {
			await seedSurvivalKnowledge(dataSource);
		} finally {
			if (dataSource.isInitialized) await dataSource.destroy();
		}
		return;
	}
	const startTime = Date.now();
	const isFresh =
		process.argv.includes("--fresh") ||
		process.argv.includes("--clean") ||
		process.env.SEED_FRESH === "true";
	const wipeSurvivalDocuments =
		process.argv.includes("--wipe-survival-documents") ||
		process.env.SEED_WIPE_SURVIVAL_DOCUMENTS === "true";

	console.log("\n==========================================================================");
	console.log(
		`   🚀 STARTING CTMS MASTER DATABASE SEEDING ${isFresh ? (wipeSurvivalDocuments ? "(FRESH / FULL WIPE)" : "(FRESH / PRESERVE SURVIVAL DOCS)") : "(IDEMPOTENT MODE)"}`
	);
	console.log("==========================================================================\n");

	if (!dataSource.isInitialized) {
		console.log("🔌 Connecting to database...");
		await dataSource.initialize();
		console.log("✅ Database connected successfully.\n");
	}

	try {
		if (isFresh) {
			console.log("--------------------------------------------------------------------------");
			console.log(
				wipeSurvivalDocuments
					? "👉 [0/9] Wiping all database tables clean (--fresh --wipe-survival-documents)..."
					: "👉 [0/9] Wiping operational database tables clean (--fresh mode, preserving /admin/survival-documents)..."
			);
			console.log("--------------------------------------------------------------------------");
			await cleanDatabase(dataSource, { preserveSurvivalDocuments: !wipeSurvivalDocuments });
			console.log("✅ Database wiped clean.\n");
		}

		// Step 1: Admin & Porter default accounts
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [1/9] Seeding Admin & Porter accounts...");
		console.log("--------------------------------------------------------------------------");
		await seedDevAdmin();
		console.log("✅ Step 1 completed.\n");

		// Step 2: Host & default trekking route
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [2/9] Seeding Host profile & baseline trekking route...");
		console.log("--------------------------------------------------------------------------");
		await seedDevHostAndRoute();
		console.log("✅ Step 2 completed.\n");

		// Step 3: Full Trips ecosystem (Catalogs, Equipment, Routes, Checkpoints, Danger Zones, Porters, Campers, Health & Contacts, Bookings, Diverse Statuses)
		console.log("--------------------------------------------------------------------------");
		console.log(
			"👉 [3/9] Seeding Trips ecosystem (Routes, Checkpoints, Danger Zones, Equipment, Porters, Health, Bookings & Statuses)..."
		);
		console.log("--------------------------------------------------------------------------");
		await seedDevTrips();
		await seedPorterLevelDemo();
		console.log("✅ Step 3 completed.\n");

		// Step 4: Weather Risk Assessment scenarios (Green / Red routes + Weather Advice)
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [4/9] Seeding Weather Risk Scenarios (Green & Red routes + AI Advice)...");
		console.log("--------------------------------------------------------------------------");
		await seedWeatherRiskScenarios();
		console.log("✅ Step 4 completed.\n");

		// Step 5: Camper Refund Scenarios (Pre-trip cancellation, Post-completion complaint, Already refunded)
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [5/9] Seeding Camper Refund & Dispute Scenarios...");
		console.log("--------------------------------------------------------------------------");
		const refundScenarios = await seedCamperRefunds();
		console.log("✅ Step 5 completed.\n");

		// Step 6: Settlements, Host Wallets & Payout Requests
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [6/9] Seeding Settlements, Host Wallets & Payout Requests...");
		console.log("--------------------------------------------------------------------------");
		await seedSettlementsAndPayouts();
		await seedFinancialAdjustments();
		// Weather decisions, notices and Host weather penalties (debits/refunds use the wallets above).
		await seedWeatherOperationsDemo();
		await seedWeatherAiReview();
		console.log("✅ Step 6 completed.\n");

		// Step 7: User Bank Accounts (Host & Camper)
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [7/9] Seeding User Bank Accounts for Camper & Host...");
		console.log("--------------------------------------------------------------------------");
		await seedUserBankAccounts();
		console.log("✅ Step 7 completed.\n");

		// Step 8: Offline Device Telemetry & Sync Scenarios (CTMS-067)
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [8/9] Seeding Offline Device Telemetry & Sync Scenarios (CTMS-067)...");
		console.log("--------------------------------------------------------------------------");
		await seedDeviceSyncTelemetry();
		console.log("✅ Step 8 completed.\n");

		// Step 9: Content Moderation Reports
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [9/9] Seeding Content Moderation Reports...");
		console.log("--------------------------------------------------------------------------");
		await seedContentReports();
		console.log("✅ Step 9 completed.\n");

		// Step 10: SOS & Emergency Alerts (CTMS-074, CTMS-077)
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [10/10] Seeding SOS Emergency Alerts (CTMS-074, CTMS-077)...");
		console.log("--------------------------------------------------------------------------");
		await seedSosAlerts();
		console.log("✅ Step 10 completed.\n");
		// Step 11: Trip Incident Management Scenarios (CTMS-086)
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [11/12] Seeding Trip Incident Management Scenarios (CTMS-086)...");
		console.log("--------------------------------------------------------------------------");
		const incidentScenarios = await seedManageTripIncidents();
		console.log("✅ Step 11 completed.\n");

		// Step 12: Trip Review Moderation & AI Analytics (CTMS-412)
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [12/13] Seeding Trip Review Moderation & AI Analytics (CTMS-412)...");
		console.log("--------------------------------------------------------------------------");
		await seedReviewAnalysisScenarios(dataSource, false, 1);
		await seedReviewAnalysisScenarios(dataSource, false, 2);
		console.log("✅ Step 12 completed.\n");

		// Step 13: Performance Reports Scenarios (CTMS-101)
		console.log("--------------------------------------------------------------------------");
		console.log("👉 [13/13] Seeding Booking & Trip Performance Reports (CTMS-101)...");
		console.log("--------------------------------------------------------------------------");
		await seedPerformanceReportsScenarios(dataSource);
		console.log("✅ Step 13 completed.\n");

		// Step 14: Camper trip preferences & diverse trips for health-based recommendations (CTMS-106)
		console.log(
			"👉 [14/14] Seeding Camper trip preferences & health recommendation trips (CTMS-106)..."
		);
		await seedCamperTripPreferences(dataSource);
		await seedHealthRecommendationTrips(dataSource);
		console.log("✅ Step 14 completed.\n");

		// Step 15: Revenue analytics history and Trip area snapshots (CTMS-110). Runs after the
		// performance-report seed because that step recreates its own Trips.
		console.log("👉 [15/15] Seeding revenue analytics history and Trip areas (CTMS-110)...");
		await seedRevenueAnalyticsScenarios(dataSource);
		console.log("✅ Step 15 completed.\n");

		await refreshDaNangSeedData(dataSource);

		// Run after accounts, routes and review sources; reruns preserve existing user changes.
		console.log("👉 [17/17] Seeding Host and Porter reputation scenarios...");
		await seedReputationScenarios(dataSource);
		console.log("✅ Step 17 completed.\n");

		console.log("👉 [18/19] Seeding AI auto-moderation review scenarios...");
		await seedAiAutoModerationScenarios(dataSource);
		console.log("✅ Step 18 completed.\n");

		console.log("👉 [19/19] Seeding 12-month Host business analytics history...");
		await seedHostAnalyticsHistoryScenarios(dataSource);
		console.log("✅ Step 19 completed.\n");
		await seedPorterTripLifecycle(dataSource);
		await seedMemberLocations(dataSource, false);
		// Safety hotspots (CTMS-116/117/118) need three completed Sơn Trà Trips with members;
		// the Porter lifecycle Trips above provide the third, so this must run after them.
		console.log("👉 Seeding safety hotspots (CTMS-116/117/118)...");
		await seedSafetyHotspotScenarios(dataSource);
		// After the Porter lifecycle Trips exist, so field reports attach to assigned Trips.
		await seedPorterDangerZoneReports(dataSource);
		// Build verified offline safety packages for operational Sơn Trà/Hải Vân trips so mobile download & deviation work out of the box.
		await seedOperationalOfflinePackages(dataSource);
		// Terms and Conditions baseline version (CTMS-454) — idempotent upsert preserving acceptance history.
		await seedTermsVersions(dataSource);
		// Verified Vietnamese survival knowledge corpus for online RAG and offline BM25 Q&A (CTMS-069).
		await seedSurvivalKnowledge(dataSource);
		// Ensure every seeded booking has a valid cancellation policy & start snapshot (and charge row if paid)
		// so eligible pre-departure bookings can be cancelled cleanly during testing.
		await ensureSeededBookingsCancellable(dataSource);
		console.log(
			"[seed:da-nang-images] Số chuyến đã cập nhật ảnh:",
			await refreshDaNangSeedImages(dataSource)
		);

		const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(2);

		console.log("==========================================================================");
		console.log(`🎉 ALL SEED DATA GENERATED SUCCESSFULLY IN ${elapsedSec}s!`);
		console.log("==========================================================================");
		console.log("\n📋 TÀI KHOẢN ĐĂNG NHẬP MẶC ĐỊNH (4 ROLE CHÍNH):");
		console.log(
			"┌──────────────┬──────────────────────┬─────────────┬────────────────────────────────────┐"
		);
		console.log(
			"│ Role         │ Email                │ Password    │ Full Name / Ghi chú                │"
		);
		console.log(
			"├──────────────┼──────────────────────┼─────────────┼────────────────────────────────────┤"
		);
		console.log("│ Admin        │ admin@ctms.local     │ Admin@123   │ Lê Minh Tuấn             │");
		console.log(
			"│ Host         │ host@ctms.local      │ Host@123    │ Nguyễn Thị Ban Mai (Tất cả tour, ví 3.8M)│"
		);
		console.log(
			"│ Porter       │ porter@ctms.local    │ Porter@123  │ Nguyễn Minh Sơn (chuyên gia Route) │"
		);
		console.log(
			"│ Camper       │ camper@ctms.local    │ Camper@123  │ Nguyễn Văn An               │"
		);
		console.log(
			"│ Camper 2     │ camper2@ctms.local   │ Camper@123  │ Phạm Minh Khôi              │"
		);
		console.log(
			"└──────────────┴──────────────────────┴─────────────┴────────────────────────────────────┘"
		);

		console.log("\n🔗 CÁC KỊCH BẢN KIỂM THỬ SẴN SÀNG TRÊN HỆ THỐNG:");
		console.log("1. Quyết toán & Chi trả Host (Admin):");
		console.log("   👉 http://localhost:5173/admin/settlements");
		console.log("      - Chuyến đủ điều kiện quyết toán (Eligible > 72h)");
		console.log("      - Chuyến bị khóa giữ tiền (< 72h hold)");
		console.log("      - Chuyến bị giữ do khiếu nại (Dispute/Claim)");
		console.log("      - Duyệt/Từ chối yêu cầu rút tiền của Host (Payouts)");
		console.log("\n2. Ví & Rút tiền của Host (Host login: host@ctms.local):");
		console.log("   👉 http://localhost:5173/host/wallet");
		console.log("      - Xem số dư khả dụng (3.800.000 VNĐ), lịch sử biến động sổ cái");
		console.log("      - Thao tác rút toàn bộ số dư về tài khoản ngân hàng");
		console.log("\n3. Hoàn tiền & Khiếu nại của Camper (Camper login: camper@ctms.local):");
		console.log(
			`   👉 Pre-trip hủy trước khởi hành: http://localhost:5173/bookings/${refundScenarios.preTripBookingId}`
		);
		console.log(
			`   👉 Khiếu nại trong 24h sau chuyến: http://localhost:5173/bookings/${refundScenarios.completedBookingId}`
		);
		console.log(
			`   👉 Đã hoàn tiền xong:            http://localhost:5173/bookings/${refundScenarios.alreadyRefundedBookingId}`
		);
		console.log("\n4. Đánh giá rủi ro thời tiết & Lời khuyên AI (Weather Risk):");
		console.log("   👉 Tuyến Xanh: Cho phép đặt chỗ bình thường + Lời khuyên thời tiết");
		console.log("   👉 Tuyến Đỏ: Cảnh báo bão, tự động chặn đăng ký mới + Hướng dẫn khẩn cấp");
		console.log("\n5. Checkpoints & Vùng nguy hiểm trên Route (Trekking Routes):");
		console.log("   👉 Checkpoints trạm nghỉ, trạm cấp nước, điểm trú ẩn, xuất phát, về đích");
		console.log(
			"   👉 Vùng nguy hiểm (vách đá trơn, sạt lở, nước xoáy) với mức độ rủi ro (high/medium)"
		);
		console.log("\n6. Hệ sinh thái Porter & Hồ sơ Camper:");
		console.log(
			"   👉 Porter: hồ sơ đa dạng về availability, kinh nghiệm, qualification và xung đột lịch"
		);
		console.log(
			"   👉 Camper: Hồ sơ sức khỏe (nhóm máu O+, dị ứng, ăn chay) & Người liên hệ khẩn cấp"
		);
		console.log("\n7. Đa dạng trạng thái Vòng đời Tuyến & Chuyến đi:");
		console.log(
			"   👉 Trips: Published, Ongoing (chạy điểm danh/no-show), Pending Approval, Draft, Cancelled"
		);
		console.log(
			"   👉 Routes: Active, Pending Approval (chờ Admin duyệt), Closed (đóng do sạt lở)"
		);
		console.log("\n8. Tài khoản ngân hàng liên kết (User Bank Accounts):");
		console.log(
			"   👉 Host (host@ctms.local): Vietcombank 0123456789 (mặc định), MBBank 9876543210"
		);
		console.log(
			"   👉 Camper (camper@ctms.local): Vietcombank 1012345678 (mặc định), Techcombank 19034567890123"
		);
		console.log(
			"\n9. Đồng bộ thiết bị ngoại tuyến (CTMS-067 & CTMS-064 Offline Device Telemetry & Buffer):"
		);
		console.log("   👉 Completed Trip ID (CTMS-067 Sync): a1736fee-62be-4991-9478-a62288e9b80a");
		console.log(
			"   👉 Ongoing Trip ID (CTMS-064 Live Offline Buffer): c3958000-0064-4064-8064-000000000064"
		);
		console.log(
			"   👉 Camper (camper@ctms.local): Trạng thái JOINED, sẵn sàng kích hoạt live GPS tracking & local buffer"
		);
		console.log(
			"   👉 Porter (porter@ctms.local): Đã phân công (ASSIGNED), đủ điều kiện theo dõi tracking"
		);
		console.log("   👉 Web: http://localhost:5173/trips/c3958000-0064-4064-8064-000000000064");
		console.log("   👉 Mobile: http://localhost:50565/#/camper/overview");
		console.log("\n10. Báo cáo & Kiểm duyệt nội dung (Content Moderation Reports):");
		console.log("   👉 Admin: http://localhost:5173/admin/content-reports");
		console.log(
			"   👉 Đa dạng báo cáo chuyến đi & đánh giá (chờ duyệt, đang xử lý, đã xử lý, từ chối)"
		);
		console.log("\n11. Quản lý sự cố chuyến đi (CTMS-086 Manage Trip Incidents):");
		console.log("   👉 Host login: host@ctms.local / Host@123");
		console.log(
			"   👉 Đầy đủ 4 trạng thái sự cố: Mới báo cáo (open), Đang điều tra (investigating), Đã xử lý (resolved), Đã đóng (closed)"
		);
		console.log(
			"   👉 Phân công phụ trách (assigned_to) cho Porter / Host kèm lịch sử thao tác (incident_actions) và ghi chú."
		);
		if (incidentScenarios?.ongoingTripId) {
			console.log(
				`   👉 Web quản lý sự cố: http://localhost:5173/trips/${incidentScenarios.ongoingTripId}`
			);
		}

		console.log("\n12. Tiếp nhận & Đóng SOS cứu trợ (CTMS-80 Acknowledge and Close SOS):");
		console.log("   👉 Host login: host@ctms.local / Host@123");
		console.log("   👉 Trang Tổng quan Host: http://localhost:5173/host (Mục Yêu cầu cứu trợ)");
		console.log(
			"   👉 Alert 1 (ACTIVE): e0500000-0000-4000-8000-000000000001 -> Test bấm Tiếp nhận"
		);
		console.log(
			"   👉 Alert 2 (ACKNOWLEDGED): e0500000-0000-4000-8000-000000000002 -> Test bấm Đóng SOS kèm ghi chú"
		);
		console.log(
			"   👉 Alert 3 (CLOSED): e0500000-0000-4000-8000-000000000003 -> Trạng thái cuối, không mở lại"
		);
		console.log(
			"   👉 Alert 4 (CANCELLED): e0500000-0000-4000-8000-000000000004 -> Camper đã hủy (CTMS-077)\n"
		);
		console.log("\n13. Báo cáo hiệu suất hoạt động (CTMS-101 Booking & Trip Performance Reports):");
		console.log("   👉 Admin login: admin@ctms.local / Admin@123");
		console.log(
			"   👉 Trang báo cáo Admin: http://localhost:5173/admin/reports/performance (Toàn hệ thống)"
		);
		console.log("   👉 Host login: host@ctms.local / Host@123");
		console.log(
			"   👉 Trang báo cáo Host: http://localhost:5173/host/reports/performance (Phạm vi chuyến của bạn)\n"
		);
		console.log("==========================================================================\n");
	} catch (error) {
		console.error("\n❌ MASTER SEED ENCOUNTERED AN ERROR:", error);
		throw error;
	} finally {
		if (dataSource.isInitialized) {
			await dataSource.destroy();
			console.log("🔌 Database connection closed cleanly.");
		}
	}
}

// ==========================================================================
// WEATHER OPERATIONS & HOST WEATHER PENALTIES DEMO (CTMS-93/97/98/60/94/102/58/62)
// Every time is relative to the moment the seed runs, so "Trip leaves in 20 hours" stays true.
// Fixture ownership is stored in itinerary metadata; old prefixes remain lookup metadata.
// ==========================================================================

const WEATHER_DEMO_PREFIXES = ["[Demo thời tiết]%", "[Demo phạt]%"];

const WEATHER_DEMO_HOSTS: SeedAccount[] = [
	{
		label: "host.blocked",
		email: "host.blocked@ctms.local",
		phone: "0900000091",
		password: "Host@123",
		role: "host",
		fullName: "Phan Văn Lộc",
	},
	{
		label: "host.suspended",
		email: "host.suspended@ctms.local",
		phone: "0900000092",
		password: "Host@123",
		role: "host",
		fullName: "Đỗ Thị Hạnh",
	},
];

type DemoRisk = "green" | "yellow" | "red";

const DEMO_READINGS: Record<
	DemoRisk,
	{
		rainfallMm: number;
		windKph: number;
		temperatureC: number;
		visibilityM: number;
		thunderstorm: boolean;
	}
> = {
	green: {
		rainfallMm: 1.2,
		windKph: 14,
		temperatureC: 27,
		visibilityM: 20000,
		thunderstorm: false,
	},
	yellow: { rainfallMm: 22, windKph: 46, temperatureC: 24, visibilityM: 4000, thunderstorm: false },
	red: { rainfallMm: 68, windKph: 78, temperatureC: 21, visibilityM: 800, thunderstorm: true },
};

const DEMO_ADVICE: Record<DemoRisk, { text: string; actions: string[] }> = {
	green: {
		text: "Thời tiết ngày đi thuận lợi, chỉ có mưa nhỏ rải rác.",
		actions: ["Mang áo mưa mỏng", "Uống đủ nước, đội mũ chống nắng"],
	},
	yellow: {
		text: "Có mưa vừa và gió khá mạnh trên đỉnh, đường có thể trơn.",
		actions: ["Mang giày chống trượt", "Theo dõi thông báo của Host trước giờ đi"],
	},
	red: {
		text: "Mưa lớn, gió mạnh và có dông sét: đi trong điều kiện này rất nguy hiểm.",
		actions: ["Cân nhắc dời hoặc huỷ chuyến", "Không lên đỉnh khi có dông sét"],
	},
};

function demoCriteria(risk: DemoRisk) {
	const r = DEMO_READINGS[risk];
	const level = (red: boolean, yellow: boolean): DemoRisk =>
		red ? "red" : yellow ? "yellow" : "green";
	const score = (l: DemoRisk) => (l === "red" ? 2 : l === "yellow" ? 1 : 0);
	const rainfall = level(r.rainfallMm >= 50, r.rainfallMm >= 10);
	const wind = level(r.windKph >= 70, r.windKph >= 40);
	const temperature: DemoRisk = "green";
	const visibility = level(r.visibilityM <= 1000, r.visibilityM <= 5000);
	const thunderstorm: DemoRisk = r.thunderstorm ? "red" : "green";
	return {
		rainfall: { value: r.rainfallMm, level: rainfall, weight: 0.3, score: score(rainfall) },
		wind: { value: r.windKph, level: wind, weight: 0.25, score: score(wind) },
		temperature: { value: r.temperatureC, level: temperature, weight: 0.15, score: 0 },
		visibility: { value: r.visibilityM, level: visibility, weight: 0.15, score: score(visibility) },
		thunderstorm: {
			value: r.thunderstorm,
			level: thunderstorm,
			weight: 0.15,
			score: score(thunderstorm),
		},
	};
}

const DEMO_COMPOSITE: Record<DemoRisk, number> = { green: 0.15, yellow: 0.95, red: 1.7 };

async function removeWeatherDemoData(): Promise<void> {
	const tripRows: Array<{ id: string }> = await dataSource.query(
		`SELECT "id" FROM "trips" WHERE "title" LIKE ANY($1::text[])
		 OR itinerary->>'seedFixture'='weather-operations'`,
		[WEATHER_DEMO_PREFIXES]
	);
	const tripIds = tripRows.map((row) => row.id);
	if (tripIds.length === 0) return;
	const bookingIds = `SELECT "id" FROM "bookings" WHERE "trip_id" = ANY($1)`;
	await dataSource.query(`DELETE FROM "payments" WHERE "booking_id" IN (${bookingIds})`, [tripIds]);
	await dataSource.query(`DELETE FROM "booking_members" WHERE "booking_id" IN (${bookingIds})`, [
		tripIds,
	]);
	await dataSource.query(`DELETE FROM "bookings" WHERE "trip_id" = ANY($1)`, [tripIds]);
	await dataSource.query(`DELETE FROM "wallet_transactions" WHERE "trip_id" = ANY($1)`, [tripIds]);
	await dataSource.query(`DELETE FROM "host_weather_penalties" WHERE "trip_id" = ANY($1)`, [
		tripIds,
	]);
	await dataSource.query(`DELETE FROM "trip_weather_decision_alerts" WHERE "trip_id" = ANY($1)`, [
		tripIds,
	]);
	await dataSource.query(`DELETE FROM "trip_weather_decisions" WHERE "trip_id" = ANY($1)`, [
		tripIds,
	]);
	await dataSource.query(`DELETE FROM "trip_weather_change_notices" WHERE "trip_id" = ANY($1)`, [
		tripIds,
	]);
	await dataSource.query(`DELETE FROM "trip_weather_forecasts" WHERE "trip_id" = ANY($1)`, [
		tripIds,
	]);
	await dataSource.query(
		`DELETE FROM "audit_logs" WHERE "target_type" = 'trip' AND "target_id" = ANY($1)`,
		[tripIds]
	);
	await dataSource.query(`DELETE FROM "trips" WHERE "id" = ANY($1)`, [tripIds]);
}

/**
 * Seeds one scenario per weather / penalty screen so each can be tested right after `pnpm seed`:
 * forecasts for the Trip dates, change notices, near-departure decisions and reminders, Admin
 * interventions and pause, a weather reschedule waiting for the Camper, and Host penalties in
 * every state (with wallet debits/refunds). Accounts: admin/host/camper@ctms.local plus
 * host.blocked@ / host.suspended@ctms.local (password Host@123).
 */
export async function seedWeatherOperationsDemo(): Promise<void> {
	if (process.env.NODE_ENV === "production") {
		throw new Error("[seed:weather-demo] Refusing to run with NODE_ENV=production.");
	}
	if (!dataSource.isInitialized) await dataSource.initialize();
	console.log("[seed:weather-demo] Seeding weather decisions, notices and Host penalties...");

	for (const account of WEATHER_DEMO_HOSTS) await seedAccount(account);
	const userId = async (email: string): Promise<string> => {
		const rows: Array<{ id: string }> = await dataSource.query(
			`SELECT "id" FROM "users" WHERE "email" = $1`,
			[email]
		);
		if (!rows[0]) throw new Error(`[seed:weather-demo] Missing seed account ${email}`);
		return rows[0].id;
	};
	const adminId = await userId("admin@ctms.local");
	const hostId = await userId("host@ctms.local");
	const camperId = await userId("camper@ctms.local");
	const blockedHostId = await userId("host.blocked@ctms.local");
	const suspendedHostId = await userId("host.suspended@ctms.local");

	const ruleRows: Array<{ id: string }> = await dataSource.query(
		'SELECT "id" FROM "weather_risk_rules" ORDER BY "is_active" DESC, "created_at" DESC LIMIT 1'
	);
	if (!ruleRows[0])
		throw new Error("[seed:weather-demo] No weather risk rule; run the weather step first");
	const ruleId = ruleRows[0].id;
	const routeRows: Array<{ id: string }> = await dataSource.query(
		`SELECT "id" FROM "trekking_routes" WHERE "host_id" = $1 AND "status" = 'active' ORDER BY "created_at" LIMIT 1`,
		[hostId]
	);
	if (!routeRows[0]) throw new Error("[seed:weather-demo] host@ctms.local has no active route");
	const routeId = routeRows[0].id;

	await removeWeatherDemoData();

	const HOUR = 3600_000;
	const now = Date.now();
	const at = (hoursFromNow: number) => new Date(now + hoursFromNow * HOUR);

	const createTrip = async (input: {
		title: string;
		host: string;
		startsInHours: number;
		status?: string;
		pausedHoursAgo?: number;
		price?: number;
	}): Promise<{ id: string; title: string; startsAt: Date; endsAt: Date }> => {
		const startsAt = at(input.startsInHours);
		const endsAt = new Date(startsAt.getTime() + 9 * HOUR);
		const rows: Array<{ id: string }> = await dataSource.query(
			`INSERT INTO "trips" (
				host_id, route_id, title, description, trip_type, duration_nights, starts_at, ends_at,
				meeting_point, booking_deadline, capacity_min, capacity_max, seats_taken, price_per_person,
				status, weather_paused_at, itinerary
			) VALUES (
				$1, $2, $3, 'Hành trình khám phá rừng và biển Đà Nẵng, theo dõi dự báo thời tiết trước giờ khởi hành.', 'day_trip', 0, $4, $5,
				ST_GeogFromText('SRID=4326;POINT(108.2208 16.0471)'), $6, 1, 15, 0, $7, $8, $9,
				'{"seedFixture":"weather-operations"}'::jsonb
			) RETURNING "id"`,
			[
				input.host,
				routeId,
				input.title,
				startsAt,
				endsAt,
				new Date(startsAt.getTime() - 12 * HOUR),
				input.price ?? 1_000_000,
				input.status ?? "published",
				input.pausedHoursAgo === undefined ? null : at(-input.pausedHoursAgo),
			]
		);
		return { id: rows[0].id, title: input.title, startsAt, endsAt };
	};

	const addForecast = async (
		trip: { id: string; startsAt: Date; endsAt: Date },
		risk: DemoRisk,
		createdHoursAgo: number,
		readingsOverride?: Partial<(typeof DEMO_READINGS)[DemoRisk]>
	): Promise<string> => {
		const createdAt = at(-createdHoursAgo);
		const readings = { ...DEMO_READINGS[risk], ...readingsOverride };
		const advice = DEMO_ADVICE[risk];
		const rows: Array<{ id: string }> = await dataSource.query(
			`INSERT INTO "trip_weather_forecasts" (
				trip_id, route_id, status, trip_starts_at, trip_ends_at, forecast_from, forecast_to,
				worst_reading, rule_version_id, risk_level, composite_score, criteria_scores,
				advice_text, advice_actions, advice_generated_at, created_by, created_at, checked_at
			) VALUES (
				$1, $2, 'available', $3, $4, $3, $4, $5::jsonb, $6, $7, $8, $9::jsonb, $10, $11::jsonb,
				$12, $13, $12, $14
			) RETURNING "id"`,
			[
				trip.id,
				routeId,
				trip.startsAt,
				trip.endsAt,
				JSON.stringify({
					...readings,
					hoursCovered: Math.max(
						1,
						Math.round((trip.endsAt.getTime() - trip.startsAt.getTime()) / 3_600_000)
					),
					rainfallAt: trip.startsAt.toISOString(),
					windAt: trip.startsAt.toISOString(),
					temperatureAt: trip.startsAt.toISOString(),
					visibilityAt: trip.startsAt.toISOString(),
					thunderstormAt: readings.thunderstorm ? trip.startsAt.toISOString() : null,
				}),
				ruleId,
				risk,
				DEMO_COMPOSITE[risk],
				JSON.stringify(demoCriteria(risk)),
				advice.text,
				JSON.stringify(advice.actions),
				createdAt,
				hostId,
				at(-Math.min(createdHoursAgo, 1)),
			]
		);
		return rows[0].id;
	};

	/** Hybrid risk: the AI's own opinion on a stored forecast (the official level is untouched). */
	const addAiReview = async (
		forecastId: string,
		level: DemoRisk,
		reason: string,
		confidence: number,
		reviewedHoursAgo: number
	) => {
		await dataSource.query(
			`UPDATE "trip_weather_forecasts"
			 SET "ai_risk_level" = $2, "ai_reason" = $3, "ai_confidence" = $4,
			     "ai_model" = 'gemini-3.1-flash-lite', "ai_reviewed_at" = $5, "ai_review_attempts" = 1
			 WHERE "id" = $1`,
			[forecastId, level, reason, confidence, at(-reviewedHoursAgo)]
		);
	};

	const addNotice = async (
		recipientId: string,
		trip: { id: string; title: string; startsAt: Date },
		forecastId: string,
		previous: DemoRisk,
		risk: DemoRisk,
		createdHoursAgo: number,
		read = false
	) =>
		dataSource.query(
			`INSERT INTO "trip_weather_change_notices" (
				recipient_id, trip_id, forecast_id, trip_title, trip_starts_at, previous_risk_level, risk_level, read_at, created_at
			) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
			[
				recipientId,
				trip.id,
				forecastId,
				trip.title,
				trip.startsAt,
				previous,
				risk,
				read ? at(-createdHoursAgo + 0.5) : null,
				at(-createdHoursAgo),
			]
		);

	const addAlert = async (
		recipientId: string,
		trip: { id: string; title: string; startsAt: Date },
		forecastId: string,
		milestone: string,
		urgency: string,
		createdHoursAgo: number
	) =>
		dataSource.query(
			`INSERT INTO "trip_weather_decision_alerts" (
				recipient_id, trip_id, milestone, urgency, trip_title, trip_starts_at, forecast_id, created_at
			) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
			[
				recipientId,
				trip.id,
				milestone,
				urgency,
				trip.title,
				trip.startsAt,
				forecastId,
				at(-createdHoursAgo),
			]
		);

	const addDecision = async (input: {
		trip: { id: string; startsAt: Date };
		forecastId: string | null;
		by: string;
		role: "host" | "admin";
		decision: string;
		reason: string;
		safetyPlan?: string;
		late?: boolean;
		createdHoursAgo: number;
	}): Promise<string> => {
		const rows: Array<{ id: string }> = await dataSource.query(
			`INSERT INTO "trip_weather_decisions" (
				trip_id, forecast_id, risk_level, decided_by, decider_role, decision, reason, safety_plan, late, trip_starts_at, created_at
			) VALUES ($1, $2, 'red', $3, $4, $5, $6, $7, $8, $9, $10) RETURNING "id"`,
			[
				input.trip.id,
				input.forecastId,
				input.by,
				input.role,
				input.decision,
				input.reason,
				input.safetyPlan ?? null,
				input.late ?? false,
				input.trip.startsAt,
				at(-input.createdHoursAgo),
			]
		);
		return rows[0].id;
	};

	const bookCamper = async (
		trip: { id: string; startsAt: Date; endsAt: Date },
		options: { status?: string; amount?: number; reconfirmBy?: Date } = {}
	): Promise<string> => {
		const amount = options.amount ?? 1_000_000;
		const rows: Array<{ id: string }> = await dataSource.query(
			`INSERT INTO "bookings" (
				trip_id, user_id, num_people, base_price, total_amount, status, payment_status,
				trip_starts_at_snapshot, trip_ends_at_snapshot, reconfirmation_deadline
			) VALUES ($1, $2, 1, $3, $3, $4, 'paid', $5, $6, $7) RETURNING "id"`,
			[
				trip.id,
				camperId,
				amount,
				options.status ?? "confirmed",
				trip.startsAt,
				trip.endsAt,
				options.reconfirmBy ?? null,
			]
		);
		const bookingId = rows[0].id;
		await dataSource.query(
			`INSERT INTO "booking_members" (booking_id, user_id, is_primary, member_status)
			 VALUES ($1, $2, true, 'registered')`,
			[bookingId, camperId]
		);
		await dataSource.query(
			`INSERT INTO "payments" (booking_id, amount, type, status, idempotency_key, request_fingerprint)
			 VALUES ($1, $2, 'charge', 'succeeded', $3, $4)`,
			[bookingId, amount, `weather-demo-${bookingId}`, `weather-demo-${bookingId}`.slice(0, 64)]
		);
		await dataSource.query(`UPDATE "trips" SET "seats_taken" = "seats_taken" + 1 WHERE "id" = $1`, [
			trip.id,
		]);
		return bookingId;
	};

	// --- Weather near departure (policy §2–§5) ---------------------------------------------
	// 1. Green, 10 days ahead: Camper's forecast card ("Dự báo xa") and an improving notice.
	const sunny = await createTrip({
		title: "Sơn Trà – Đường mòn dưới tán rừng",
		host: hostId,
		startsInHours: 240,
	});
	const sunnyBefore = await addForecast(sunny, "yellow", 48);
	const sunnyNow = await addForecast(sunny, "green", 3);
	await bookCamper(sunny);
	await addNotice(camperId, sunny, sunnyNow, "yellow", "green", 3, true);
	await addNotice(hostId, sunny, sunnyNow, "yellow", "green", 3, true);
	void sunnyBefore;

	// 2. Red, 40 h ahead, Host has not decided: Host decision card + T-48h reminder.
	const rainy = await createTrip({
		title: "Bà Nà – Khám phá rừng nguyên sinh",
		host: hostId,
		startsInHours: 40,
	});
	await addForecast(rainy, "yellow", 30);
	const rainyRed = await addForecast(rainy, "red", 6);
	await bookCamper(rainy);
	await addNotice(hostId, rainy, rainyRed, "yellow", "red", 6);
	await addNotice(camperId, rainy, rainyRed, "yellow", "red", 6);
	await addAlert(hostId, rainy, rainyRed, "host_t48", "normal", 2);

	// 3. Red, 20 h ahead, no Host answer: Admin "Cần xử lý" (Host chưa trả lời).
	const storm = await createTrip({
		title: "Hải Vân – Dọc sườn núi ven biển",
		host: hostId,
		startsInHours: 20,
		price: 2_000_000,
	});
	const stormRed = await addForecast(storm, "red", 30);
	await bookCamper(storm, { amount: 2_000_000 });
	await addNotice(camperId, storm, stormRed, "yellow", "red", 30);
	await addAlert(hostId, storm, stormRed, "host_t48", "normal", 28);
	await addAlert(adminId, storm, stormRed, "admin_t24", "normal", 4);
	await addAiReview(
		stormRed,
		"red",
		"Dông sét kèm gió 78 km/h và mưa 68 mm/h, tầm nhìn dưới 1 km: không nên khởi hành.",
		0.93,
		29
	);

	// 4. Red, 50 h ahead, Host keeps the Trip: Admin "Cần xử lý" (Host muốn giữ chuyến).
	const windy = await createTrip({
		title: "Ngũ Hành Sơn – Hành trình qua các hang động",
		host: hostId,
		startsInHours: 50,
	});
	const windyRed = await addForecast(windy, "red", 10);
	await bookCamper(windy);
	await addDecision({
		trip: windy,
		forecastId: windyRed,
		by: hostId,
		role: "host",
		decision: "keep",
		reason: "Đường đi chủ yếu trong rừng, tránh đỉnh trống.",
		safetyPlan: "Đổi lộ trình xuống thấp, quay đầu trước 14h nếu gió vượt 60 km/h, mang bộ đàm.",
		createdHoursAgo: 3,
	});
	await addAlert(adminId, windy, windyRed, "admin_kept", "normal", 3);

	// 5. Red, 30 h ahead, paused by an Admin: locked Host card, bookings blocked.
	const paused = await createTrip({
		title: "Bãi Bắc – Dã ngoại bán đảo Sơn Trà",
		host: hostId,
		startsInHours: 30,
		pausedHoursAgo: 2,
	});
	const pausedRed = await addForecast(paused, "red", 8);
	await addDecision({
		trip: paused,
		forecastId: pausedRed,
		by: adminId,
		role: "admin",
		decision: "pause",
		reason: "Chờ bản tin bão chiều nay rồi quyết định tiếp.",
		createdHoursAgo: 2,
	});

	// 6. Rescheduled for weather: the Camper keeps the new date or cancels with 100% refund.
	const moved = await createTrip({
		title: "Bà Nà – Hành trình qua suối và rừng",
		host: hostId,
		startsInHours: 9 * 24,
	});
	await addForecast(moved, "green", 5);
	await addDecision({
		trip: moved,
		forecastId: null,
		by: hostId,
		role: "host",
		decision: "reschedule",
		reason: "Bão đổ bộ đúng ngày đi, dời sang tuần sau.",
		createdHoursAgo: 5,
	});
	await bookCamper(moved, {
		status: "pending_reconfirmation",
		reconfirmBy: new Date(moved.startsAt.getTime() - 24 * HOUR),
	});
	await dataSource.query(
		`INSERT INTO "audit_logs" ("actor_id", "action", "target_type", "target_id", "before", "after", "reason", "created_at")
		 VALUES ($1, 'trip.rescheduled', 'trip', $2, NULL, NULL, 'weather_reschedule', $3)`,
		[hostId, moved.id, at(-5)]
	);

	// 7. Hybrid risk (thresholds vs AI): Admin › Quản lý thời tiết › "Cần xem lại ngưỡng".
	// Thresholds say Green (wind and visibility only reach Yellow), the AI says Red.
	const gusty = await createTrip({
		title: "Đỉnh Bàn Cờ – Đón gió biển",
		host: hostId,
		startsInHours: 72,
	});
	const gustyGreen = await addForecast(gusty, "green", 4, {
		rainfallMm: 3,
		windKph: 65,
		temperatureC: 9,
		visibilityM: 1500,
		thunderstorm: false,
	});
	await addAiReview(
		gustyGreen,
		"red",
		"Gió 65 km/h trên đỉnh trống, trời lạnh 9°C và tầm nhìn chỉ 1,5 km dễ gây lạc đường và hạ thân nhiệt.",
		0.78,
		3
	);
	// Thresholds say Yellow (one heavy-rain hour), the AI says Green.
	const shower = await createTrip({
		title: "Suối Lương – Dạo bước dưới tán cây",
		host: hostId,
		startsInHours: 60,
	});
	const showerYellow = await addForecast(shower, "yellow", 5, {
		rainfallMm: 52,
		windKph: 12,
		temperatureC: 27,
		visibilityM: 9000,
		thunderstorm: false,
	});
	await addAiReview(
		showerYellow,
		"green",
		"Chỉ có một cơn mưa rào khoảng 1 giờ, gió nhẹ, không dông và tầm nhìn tốt; đi bình thường, mang áo mưa.",
		0.7,
		4
	);

	// 8. T-6h auto-cancel (policy §5.4), all on host@ctms.local.
	// 8a. Red, 10 h ahead, Host never answered: Admin "Cần xử lý" at the urgent (T-12h) level.
	const urgent = await createTrip({
		title: "Sơn Trà – Ngắm biển từ sườn phía tây",
		host: hostId,
		startsInHours: 10,
	});
	const urgentRed = await addForecast(urgent, "red", 20);
	await bookCamper(urgent);
	await addAlert(hostId, urgent, urgentRed, "host_t48", "normal", 38);
	await addAlert(adminId, urgent, urgentRed, "admin_t24", "normal", 14);
	await addAlert(adminId, urgent, urgentRed, "admin_t12", "urgent", 2);

	// 8b. Red, 6.5 h ahead, still undecided: the cards show the auto-cancel time; with
	// TRIP_WEATHER_DECISION_WORKER_ENABLED=true the system cancels it about 30 minutes after seeding.
	const soon = await createTrip({
		title: "Núi Chúa – Khám phá đường rừng Hòa Vang",
		host: hostId,
		startsInHours: 6.5,
		price: 1_500_000,
	});
	const soonRed = await addForecast(soon, "red", 18);
	await bookCamper(soon, { amount: 1_500_000 });
	await addAlert(hostId, soon, soonRed, "host_t48", "normal", 41.5);
	await addAlert(adminId, soon, soonRed, "admin_t24", "normal", 17.5);
	await addAlert(adminId, soon, soonRed, "admin_t12", "urgent", 5.5);

	// 8c. Already cancelled by the system at T-6h: "Hệ thống" in the decision log, notices to the
	// Host and Admin, a pending 100% refund and the Host's open first penalty (still in the waiver
	// window). The Trip earned nothing, so the penalty stays owed: the Host pays it within 7 days.
	const autoCancelled = await createTrip({
		title: "Tiên Sa – Nghỉ dưỡng và dã ngoại ven biển",
		host: hostId,
		startsInHours: 3,
		status: "cancelled",
		price: 1_500_000,
	});
	const cancelledRed = await addForecast(autoCancelled, "red", 20);
	const cancelledBooking = await bookCamper(autoCancelled, { amount: 1_500_000 });
	await dataSource.query(
		`UPDATE "trips" SET "cancelled_at" = $2, "cancellation_reason" = $3, "seats_taken" = 0 WHERE "id" = $1`,
		[autoCancelled.id, at(-3), `Huỷ vì thời tiết: ${AUTO_CANCEL_WEATHER_REASON}`]
	);
	await dataSource.query(`UPDATE "bookings" SET "status" = 'cancelled' WHERE "id" = $1`, [
		cancelledBooking,
	]);
	await dataSource.query(
		`INSERT INTO "payments" (booking_id, amount, type, status, idempotency_key, request_fingerprint, parent_payment_id)
		 SELECT $1, 1500000, 'refund', 'pending', $2, $3, charge."id"
		 FROM "payments" charge WHERE charge."booking_id" = $1 AND charge."type" = 'charge' LIMIT 1`,
		[
			cancelledBooking,
			`ctms-027:trip-cancel:${autoCancelled.id}:booking:${cancelledBooking}`,
			`weather-auto-cancel-${cancelledBooking}`.slice(0, 64),
		]
	);
	const systemDecision: Array<{ id: string }> = await dataSource.query(
		`INSERT INTO "trip_weather_decisions" (
			trip_id, forecast_id, risk_level, decided_by, decider_role, decision, reason, late, trip_starts_at, created_at
		) VALUES ($1, $2, 'red', NULL, 'system', 'cancel', $3, false, $4, $5) RETURNING "id"`,
		[autoCancelled.id, cancelledRed, AUTO_CANCEL_WEATHER_REASON, autoCancelled.startsAt, at(-3)]
	);
	await dataSource.query(
		`INSERT INTO "audit_logs" ("actor_id", "action", "target_type", "target_id", "before", "after", "reason", "created_at")
		 VALUES (NULL, 'trip.cancelled', 'trip', $1, NULL, NULL, $2, $3)`,
		[autoCancelled.id, `Huỷ vì thời tiết: ${AUTO_CANCEL_WEATHER_REASON}`, at(-3)]
	);
	await addAlert(hostId, autoCancelled, cancelledRed, "host_t48", "normal", 45);
	await addAlert(adminId, autoCancelled, cancelledRed, "admin_t24", "normal", 21);
	await addAlert(adminId, autoCancelled, cancelledRed, "admin_t12", "urgent", 9);
	await addAlert(hostId, autoCancelled, cancelledRed, "auto_cancelled", "critical", 3);
	await addAlert(adminId, autoCancelled, cancelledRed, "auto_cancelled", "critical", 3);
	await dataSource.query(
		`INSERT INTO "host_weather_penalties" (
			trip_id, host_id, trip_title, trip_starts_at, decision_id, violation_number, booking_value,
			rate_basis_points, cap_amount, amount, deducted_amount, status, waiver_deadline,
			payment_due_at, created_at, updated_at
		) VALUES ($1, $2, $3, $4, $5, 1, 1425000, 500, 2000000, 71250, 0, 'applied', $6, $7, $8, now())`,
		[
			autoCancelled.id,
			hostId,
			autoCancelled.title,
			autoCancelled.startsAt,
			systemDecision[0].id,
			new Date(autoCancelled.startsAt.getTime() + 48 * HOUR),
			new Date(at(-3).getTime() + PENALTY_PAYMENT_DAYS * 24 * HOUR),
			at(-3),
		]
	);

	// --- Host weather penalties (policy §6) ----------------------------------------------------
	const ensureWallet = async (host: string): Promise<{ id: string; balance: number }> => {
		const rows: Array<{ id: string; balance: string }> = await dataSource.query(
			`INSERT INTO "host_wallets" ("host_id", "balance") VALUES ($1, '0.00')
			 ON CONFLICT ("host_id") DO UPDATE SET "updated_at" = now()
			 RETURNING "id", "balance"`,
			[host]
		);
		return { id: rows[0].id, balance: Number(rows[0].balance) };
	};
	const walletEntry = async (
		wallet: { id: string; balance: number },
		tripId: string,
		type: "settlement_credit" | "penalty_debit" | "penalty_refund",
		amount: number,
		description: string,
		createdHoursAgo: number
	) => {
		wallet.balance += type === "penalty_debit" ? -amount : amount;
		await dataSource.query(
			`INSERT INTO "wallet_transactions" (
				wallet_id, trip_id, type, base_amount, fee_amount, net_amount, balance_after, description, created_at
			) VALUES ($1, $2, $3, 0, 0, $4, $5, $6, $7)`,
			[
				wallet.id,
				tripId,
				type,
				type === "penalty_debit" ? -amount : amount,
				wallet.balance.toFixed(2),
				description,
				at(-createdHoursAgo),
			]
		);
		await dataSource.query(
			`UPDATE "host_wallets" SET "balance" = $2, "updated_at" = now() WHERE "id" = $1`,
			[wallet.id, wallet.balance.toFixed(2)]
		);
	};

	const tiers = [
		{ rate: 500, cap: 2_000_000 },
		{ rate: 1000, cap: 5_000_000 },
		{ rate: 1500, cap: 10_000_000 },
	];
	// Penalty base = the Host's earnings: paid bookings minus the 5% platform commission.
	const hostEarnings = (paid: number) => paid - Math.floor((paid * 5) / 100);
	const addPenalty = async (input: {
		host: string;
		title: string;
		startedHoursAgo: number;
		violation: 1 | 2 | 3;
		/** Paid bookings of the Trip; the penalty base is the Host's 95% share. */
		paidBookings: number;
		/** Taken from settlements so far; "full" = the whole penalty. */
		deducted: number | "full";
		status?: "applied" | "waived";
		blockedDays?: number;
		waiver?: {
			reason: string;
			requestedHoursAgo: number;
			reviewDueInHours: number;
			decision?: "approved" | "rejected";
			note?: string;
			reviewedHoursAgo?: number;
		};
	}): Promise<{ tripId: string; amount: number }> => {
		const trip = await createTrip({
			title: input.title,
			host: input.host,
			startsInHours: -input.startedHoursAgo,
			status: "completed",
		});
		const decisionId = await addDecision({
			trip,
			forecastId: null,
			by: adminId,
			role: "admin",
			decision: "keep",
			reason: "Host không quyết định trước 24 tiếng, Admin giữ chuyến kèm điều kiện an toàn.",
			createdHoursAgo: input.startedHoursAgo + 20,
		});
		const tier = tiers[input.violation - 1];
		const base = hostEarnings(input.paidBookings);
		const amount = Math.min(Math.floor((base * tier.rate) / 10_000), tier.cap);
		const deducted = input.deducted === "full" ? amount : input.deducted;
		const createdAt = at(-(input.startedHoursAgo + 20));
		const waiver = input.waiver;
		await dataSource.query(
			`INSERT INTO "host_weather_penalties" (
				trip_id, host_id, trip_title, trip_starts_at, decision_id, violation_number, booking_value,
				rate_basis_points, cap_amount, amount, deducted_amount, status, hosting_blocked_until,
				waiver_deadline, waiver_reason, waiver_evidence_urls, waiver_requested_at, waiver_review_due_at,
				waiver_decision, waiver_reviewed_by, waiver_reviewed_at, waiver_review_note, payment_due_at,
				created_at, updated_at
			) VALUES (
				$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17, $18,
				$19, $20, $21, $22, $24, $23, now()
			)`,
			[
				trip.id,
				input.host,
				trip.title,
				trip.startsAt,
				decisionId,
				input.violation,
				base,
				tier.rate,
				tier.cap,
				amount,
				input.status === "waived" ? 0 : deducted,
				input.status ?? "applied",
				input.blockedDays ? new Date(createdAt.getTime() + input.blockedDays * 24 * HOUR) : null,
				new Date(trip.startsAt.getTime() + 48 * HOUR),
				waiver?.reason ?? null,
				// No evidence file: a link to a file that does not exist would open an error page.
				JSON.stringify([]),
				waiver ? at(-waiver.requestedHoursAgo) : null,
				waiver ? at(waiver.reviewDueInHours) : null,
				waiver?.decision ?? null,
				waiver?.decision ? adminId : null,
				waiver?.reviewedHoursAgo !== undefined ? at(-waiver.reviewedHoursAgo) : null,
				waiver?.note ?? null,
				createdAt,
				new Date(createdAt.getTime() + PENALTY_PAYMENT_DAYS * 24 * HOUR),
			]
		);
		return { tripId: trip.id, amount };
	};

	// host@ctms.local — one waived penalty (with refund) and one fresh penalty still open to a
	// waiver request; never blocked, so this account can keep creating Trips.
	const hostWallet = await ensureWallet(hostId);
	const waivedOld = await addPenalty({
		host: hostId,
		title: "Hòa Bắc – Khám phá bản làng Cơ Tu",
		startedHoursAgo: 60 * 24,
		violation: 1,
		paidBookings: 8_000_000,
		deducted: 0,
		status: "waived",
		waiver: {
			reason: "Host nhập viện cấp cứu đúng ngày phải quyết định.",
			requestedHoursAgo: 59 * 24,
			reviewDueInHours: -54 * 24,
			decision: "approved",
			note: "Giấy viện hợp lệ, miễn phạt.",
			reviewedHoursAgo: 58 * 24,
		},
	});
	await walletEntry(
		hostWallet,
		waivedOld.tripId,
		"penalty_debit",
		waivedOld.amount,
		"Trừ phạt thời tiết: Hòa Bắc",
		59 * 24 + 12
	);
	await walletEntry(
		hostWallet,
		waivedOld.tripId,
		"penalty_refund",
		waivedOld.amount,
		"Hoàn phạt thời tiết (đã miễn): Hòa Bắc",
		58 * 24
	);
	// host@'s open first penalty is the T-6h auto-cancel demo (8c): one applied penalty only, so
	// host@ is never blocked by the seed. It earned nothing, so nothing is deducted from the wallet:
	// the Host pays it by transfer and the Admin confirms (Phạt Host › Chưa nộp đủ).

	// host.blocked@ctms.local — 2nd violation: blocked 14 days, waiver waiting for the Admin.
	const blockedWallet = await ensureWallet(blockedHostId);
	await addPenalty({
		host: blockedHostId,
		title: "Nam Ô – Đi bộ ven rạn đá",
		startedHoursAgo: 40 * 24,
		violation: 1,
		paidBookings: 6_000_000,
		deducted: "full",
		waiver: {
			reason: "Xe hỏng nên không kịp quyết định.",
			requestedHoursAgo: 39 * 24,
			reviewDueInHours: -34 * 24,
			decision: "rejected",
			note: "Không phải bất khả kháng, Host vẫn có thể báo qua ứng dụng.",
			reviewedHoursAgo: 37 * 24,
		},
	});
	const blockedPenalty = await addPenalty({
		host: blockedHostId,
		title: "Bà Nà – Cắm trại giữa rừng xanh",
		startedHoursAgo: 3 * 24,
		violation: 2,
		paidBookings: 12_000_000,
		deducted: 700_000,
		blockedDays: 14,
		waiver: {
			reason: "Mất điện thoại trên núi, không nhận được nhắc nhở. Có xác nhận của công an xã.",
			requestedHoursAgo: 20,
			reviewDueInHours: 4 * 24,
		},
	});
	// The penalty is taken from the Trip's own settlement, as settleTrip does.
	await walletEntry(
		blockedWallet,
		blockedPenalty.tripId,
		"settlement_credit",
		2_000_000,
		"Quyết toán doanh thu chuyến: Bà Nà",
		2 * 24 + 1
	);
	await walletEntry(
		blockedWallet,
		blockedPenalty.tripId,
		"penalty_debit",
		700_000,
		"Trừ phạt thời tiết: Bà Nà",
		2 * 24
	);

	// host.suspended@ctms.local — 3 applied violations in 90 days: suspended; the last waiver is
	// past its 5-working-day review deadline and its penalty is still unpaid past the 7 days.
	await ensureWallet(suspendedHostId);
	await addPenalty({
		host: suspendedHostId,
		title: "Hồ Hòa Trung – Dã ngoại bên hồ",
		startedHoursAgo: 70 * 24,
		violation: 1,
		paidBookings: 5_000_000,
		deducted: "full",
	});
	await addPenalty({
		host: suspendedHostId,
		title: "Sông Cu Đê – Hành trình qua thung lũng",
		startedHoursAgo: 45 * 24,
		violation: 2,
		paidBookings: 7_000_000,
		deducted: "full",
		blockedDays: 14,
	});
	await addPenalty({
		host: suspendedHostId,
		title: "Núi Thần Tài – Nghỉ chân bên suối",
		startedHoursAgo: 12 * 24,
		violation: 3,
		paidBookings: 9_000_000,
		deducted: 0,
		waiver: {
			reason: "Người thân mất đột ngột, có giấy báo tử.",
			requestedHoursAgo: 10 * 24,
			reviewDueInHours: -24,
		},
	});

	console.log("[seed:weather-demo] Weather and penalty demo ready:");
	console.log(
		"  - Admin › Quản lý thời tiết: 4 Trip cần xử lý (1 Khẩn, 1 sắp tự huỷ), 2 yêu cầu miễn phạt (1 quá hạn), 2 Trip cần xem lại ngưỡng"
	);
	console.log(
		"  - host@ctms.local: Trip đã bị hệ thống tự huỷ T-6h (phạt lần 1), Trip còn 6,5 giờ sẽ tự huỷ khi bật TRIP_WEATHER_DECISION_WORKER_ENABLED (thành phạt lần 2, khoá tạo Trip 14 ngày)"
	);
	console.log(
		"  - host@ctms.local: thẻ quyết định thời tiết, chuông thông báo, ví có phạt/hoàn phạt"
	);
	console.log(
		"  - camper@ctms.local: dự báo theo ngày đi, thông báo đổi dự báo, đơn chờ xác nhận lịch mới"
	);
	console.log(
		"  - host.blocked@ctms.local / host.suspended@ctms.local (Host@123): bị khoá / đình chỉ tạo Trip"
	);
}

/**
 * Append-only, idempotent seed for CTMS-411 AI auto-moderation scenarios.
 * Note: Confidence scores (0.79, 0.80, 0.88, 0.91, etc.) are simulated moderation
 * outputs persisted directly so Host notification & Camper UI states can be verified
 * without invoking live external AI calls. Re-runs never overwrite existing records.
 */
export async function seedAiAutoModerationScenarios(ds: DataSource): Promise<void> {
	const accounts: Array<{ id: string; email: string }> = await ds.query(
		"SELECT id, email FROM users WHERE email IN ('host@ctms.local', 'camper@ctms.local', 'admin@ctms.local')"
	);
	const host = accounts.find((a) => a.email === "host@ctms.local");
	const camper = accounts.find((a) => a.email === "camper@ctms.local");
	const admin = accounts.find((a) => a.email === "admin@ctms.local");
	if (!host || !camper || !admin) {
		console.warn("[seed:ai-auto-moderation] Core accounts missing; skipping.");
		return;
	}

	const routes: Array<{ id: string }> = await ds.query(
		`SELECT id FROM trekking_routes
		 WHERE status = 'active'
		 ORDER BY created_at ASC
		 LIMIT 1`
	);
	const routeId = routes[0]?.id ?? null;

	type SeedFlag = {
		flagType:
			| "profanity_or_insult"
			| "personal_data_leak"
			| "spam_or_irrelevant"
			| "harassment"
			| "inappropriate_image";
		channel: "text" | "image";
		confidence: number;
		evidence: string;
		quote: string | null;
		targetImageIndex: number | null;
	};

	interface ModerationSeedScenario {
		index: number;
		tripTitle: string;
		rating: number;
		comment: string;
		images: string[];
		createdHoursAgo: number;
		moderationStatus: "visible" | "hidden";
		hiddenReason: SeedFlag["flagType"] | null;
		hiddenSource: "ai" | "host" | "admin" | null;
		firstHiddenHoursAgo: number | null;
		imageStorageState: "live" | "quarantined";
		verificationStatus: "verified" | "unverified";
		runFailed?: boolean;
		flags: SeedFlag[];
		hostNotificationEvent:
			| "trip.review.auto_hidden"
			| "trip.review.moderation_flagged"
			| "trip.review.moderation_unverified"
			| null;
		adminActionedReport?: boolean;
	}

	const scenarios: ModerationSeedScenario[] = [
		// 1. Clean review (visible, no flags)
		{
			index: 1,
			tripTitle: "Săn mây đỉnh Bàn Cờ buổi sớm",
			rating: 5,
			comment:
				"Cung đường sạch đẹp, hướng dẫn viên chuẩn bị đồ ăn sáng nóng hổi và rất nhiệt tình.",
			images: [],
			createdHoursAgo: 6,
			moderationStatus: "visible",
			hiddenReason: null,
			hiddenSource: null,
			firstHiddenHoursAgo: null,
			imageStorageState: "live",
			verificationStatus: "verified",
			flags: [],
			hostNotificationEvent: null,
		},
		// 2. AI auto-hidden (simulated confidence 0.91 with quarantined image)
		{
			index: 2,
			tripTitle: "Trekking thác Hòa Phú Thành cuối tuần",
			rating: 2,
			comment: "Chuyến đi đông người và ảnh chụp tại trạm nghỉ có chi tiết không phù hợp.",
			images: ["/uploads/trip-reviews/suoi-hoa-review-01.jpg"],
			createdHoursAgo: 5,
			moderationStatus: "hidden",
			hiddenReason: "inappropriate_image",
			hiddenSource: "ai",
			firstHiddenHoursAgo: 4,
			imageStorageState: "quarantined",
			verificationStatus: "verified",
			flags: [
				{
					flagType: "inappropriate_image",
					channel: "image",
					confidence: 0.91,
					evidence: "Hình ảnh đính kèm chứa nội dung không phù hợp với tiêu chuẩn cộng đồng.",
					quote: null,
					targetImageIndex: 0,
				},
			],
			hostNotificationEvent: "trip.review.auto_hidden",
		},
		// 3. Exact 0.80 boundary routed to Host (visible + notification)
		{
			index: 3,
			tripTitle: "Khám phá suối Mơ và rừng nguyên sinh",
			rating: 2,
			comment: "Lịch trình thay đổi đột ngột khiến cả nhóm bức xúc và trao đổi khá gay gắt.",
			images: [],
			createdHoursAgo: 4,
			moderationStatus: "visible",
			hiddenReason: null,
			hiddenSource: null,
			firstHiddenHoursAgo: null,
			imageStorageState: "live",
			verificationStatus: "verified",
			flags: [
				{
					flagType: "profanity_or_insult",
					channel: "text",
					confidence: 0.8,
					evidence: "Nội dung có cách diễn đạt gay gắt ở mức ngưỡng cần chủ chuyến xem xét.",
					quote: "cả nhóm bức xúc và trao đổi khá gay gắt",
					targetImageIndex: null,
				},
			],
			hostNotificationEvent: "trip.review.moderation_flagged",
		},
		// 4. Below threshold 0.79 routed to Host (visible + notification)
		{
			index: 4,
			tripTitle: "Cắm trại hồ Hòa Trung đón hoàng hôn",
			rating: 3,
			comment: "Cảnh hồ đẹp, tiện thể ai cần thuê lều giá rẻ cuối tuần cứ nhắn mình chỉ chỗ.",
			images: [],
			createdHoursAgo: 7,
			moderationStatus: "visible",
			hiddenReason: null,
			hiddenSource: null,
			firstHiddenHoursAgo: null,
			imageStorageState: "live",
			verificationStatus: "verified",
			flags: [
				{
					flagType: "spam_or_irrelevant",
					channel: "text",
					confidence: 0.79,
					evidence: "Nội dung có dấu hiệu giới thiệu dịch vụ ngoài chuyến đi.",
					quote: "ai cần thuê lều giá rẻ cuối tuần cứ nhắn mình chỉ chỗ",
					targetImageIndex: null,
				},
			],
			hostNotificationEvent: "trip.review.moderation_flagged",
		},
		// 5. Multi-flag (simulated 0.75 + 0.88 -> auto-hidden with 0.88 reason)
		{
			index: 5,
			tripTitle: "Vượt đèo Hải Vân ngắm vịnh Lăng Cô",
			rating: 1,
			comment:
				"Tổ chức quá kém, tôi sẽ đăng bài kêu gọi mọi người tẩy chay và làm phiền trang này.",
			images: [],
			createdHoursAgo: 8,
			moderationStatus: "hidden",
			hiddenReason: "harassment",
			hiddenSource: "ai",
			firstHiddenHoursAgo: 7,
			imageStorageState: "live",
			verificationStatus: "verified",
			flags: [
				{
					flagType: "spam_or_irrelevant",
					channel: "text",
					confidence: 0.75,
					evidence: "Có nội dung kêu gọi không liên quan đến trải nghiệm tuyến đường.",
					quote: "đăng bài kêu gọi mọi người tẩy chay",
					targetImageIndex: null,
				},
				{
					flagType: "harassment",
					channel: "text",
					confidence: 0.88,
					evidence: "Nội dung mang tính đe dọa, quấy rối chủ chuyến.",
					quote: "làm phiền trang này",
					targetImageIndex: null,
				},
			],
			hostNotificationEvent: "trip.review.auto_hidden",
		},
		// 6. AI scan failed > 15m -> unverified, routed to Host
		{
			index: 6,
			tripTitle: "Đi bộ xuyên rừng dừa Bảy Mẫu và đồi chè",
			rating: 4,
			comment: "Hành trình dễ đi, phù hợp người mới, bữa trưa khá ổn định.",
			images: [],
			createdHoursAgo: 3,
			moderationStatus: "visible",
			hiddenReason: null,
			hiddenSource: null,
			firstHiddenHoursAgo: null,
			imageStorageState: "live",
			verificationStatus: "unverified",
			runFailed: true,
			flags: [],
			hostNotificationEvent: "trip.review.moderation_unverified",
		},
		// 7. Admin actioned content report (must stay hidden even if Host restores)
		{
			index: 7,
			tripTitle: "Chinh phục đỉnh Mang Đen mùa sương",
			rating: 1,
			comment: "Đánh giá có nội dung công kích cá nhân đã được quản trị viên xử lý vi phạm.",
			images: [],
			createdHoursAgo: 12,
			moderationStatus: "hidden",
			hiddenReason: "profanity_or_insult",
			hiddenSource: "ai",
			firstHiddenHoursAgo: 11,
			imageStorageState: "live",
			verificationStatus: "verified",
			flags: [
				{
					flagType: "profanity_or_insult",
					channel: "text",
					confidence: 0.93,
					evidence: "Ngôn từ công kích cá nhân vượt ngưỡng vi phạm.",
					quote: "công kích cá nhân",
					targetImageIndex: null,
				},
			],
			hostNotificationEvent: "trip.review.auto_hidden",
			adminActionedReport: true,
		},
		// 8. Hidden review past 24h supplementary edit window (first_hidden_at = 30h ago)
		{
			index: 8,
			tripTitle: "Hành trình cắm trại bãi Rạng Sơn Trà",
			rating: 2,
			comment: "Bài đánh giá đã bị ẩn quá thời hạn 24 giờ chỉnh sửa bổ sung.",
			images: [],
			createdHoursAgo: 40,
			moderationStatus: "hidden",
			hiddenReason: "profanity_or_insult",
			hiddenSource: "ai",
			firstHiddenHoursAgo: 30,
			imageStorageState: "live",
			verificationStatus: "verified",
			flags: [
				{
					flagType: "profanity_or_insult",
					channel: "text",
					confidence: 0.89,
					evidence: "Ngôn từ không phù hợp tiêu chuẩn cộng đồng.",
					quote: "quá thời hạn 24 giờ",
					targetImageIndex: null,
				},
			],
			hostNotificationEvent: "trip.review.auto_hidden",
		},
	];

	await ds.transaction(async (manager) => {
		for (const item of scenarios) {
			const suffix = String(item.index).padStart(12, "0");
			const tripId = `a4110000-0000-4000-8001-${suffix}`;
			const bookingId = `a4110000-0000-4000-8002-${suffix}`;
			const memberId = `a4110000-0000-4000-8003-${suffix}`;
			const reviewId = `a4110000-0000-4000-8004-${suffix}`;
			const runId = `a4110000-0000-4000-8005-${suffix}`;
			const reportId = `a4110000-0000-4000-8006-${suffix}`;

			await manager.query(
				`INSERT INTO trips (
					id, host_id, route_id, title, trip_type, duration_nights, starts_at, ends_at,
					meeting_point, booking_deadline, capacity_min, capacity_max, seats_taken,
					price_per_person, status
				) VALUES (
					$1, $2, $3, $4, 'day_trip', 0,
					now() - interval '6 days',
					now() - interval '4 days',
					ST_GeogFromText('POINT(108.22 16.04)'),
					now() - interval '7 days',
					1, 12, 1, 1250000, 'completed'
				) ON CONFLICT (id) DO NOTHING`,
				[tripId, host.id, routeId, item.tripTitle]
			);

			await manager.query(
				`INSERT INTO bookings (
					id, trip_id, user_id, num_people, status, payment_status, completed_at
				) VALUES (
					$1, $2, $3, 1, 'completed', 'not_required',
					now() - ($4::double precision * interval '1 hour') - interval '2 hours'
				) ON CONFLICT (id) DO NOTHING`,
				[bookingId, tripId, camper.id, item.createdHoursAgo]
			);

			await manager.query(
				`INSERT INTO booking_members (
					id, booking_id, user_id, is_primary, member_status, checked_in_at, no_show_at
				) VALUES (
					$1, $2, $3, true, 'joined'::booking_member_status,
					now() - interval '5 days',
					NULL
				) ON CONFLICT (id) DO NOTHING`,
				[memberId, bookingId, camper.id]
			);

			await manager.query(
				`WITH inserted AS (
					INSERT INTO trip_reviews (
						id, booking_id, member_id, reviewer_id, trip_id, host_id, target, target_id,
						rating, comment, images, revision,
						moderation_status, hidden_at, first_hidden_at, hidden_reason, hidden_by,
						hidden_source, hidden_revision, image_storage_state, moderation_verification_status,
						created_at, updated_at
					) VALUES (
						$1, $2, $3, $4, $5, $6, 'trip', $5,
						$7, $8, $9::jsonb, 1,
						$10::varchar,
						CASE WHEN $11::double precision IS NULL THEN NULL ELSE now() - ($11::double precision * interval '1 hour') END,
						CASE WHEN $11::double precision IS NULL THEN NULL ELSE now() - ($11::double precision * interval '1 hour') END,
						$12, NULL, $13,
						CASE WHEN $10::varchar = 'hidden' THEN 1 ELSE NULL END,
						$14, $15,
						now() - ($16::double precision * interval '1 hour'),
						now() - ($16::double precision * interval '1 hour')
					) ON CONFLICT (id) DO NOTHING RETURNING *
				)
				INSERT INTO trip_review_revisions (review_id, revision, rating, comment, images, recorded_at)
				SELECT id, revision, rating, comment, images, updated_at FROM inserted`,
				[
					reviewId,
					bookingId,
					memberId,
					camper.id,
					tripId,
					host.id,
					item.rating,
					item.comment,
					JSON.stringify(item.images),
					item.moderationStatus,
					item.firstHiddenHoursAgo,
					item.hiddenReason,
					item.hiddenSource,
					item.imageStorageState,
					item.verificationStatus,
					item.createdHoursAgo,
				]
			);

			const scanStatus = item.runFailed ? "failed" : "completed";
			await manager.query(
				`INSERT INTO trip_review_moderation_runs (
					id, review_id, source_revision, provider, model, config_version, prompt_version,
					text_scan_status, image_scan_status, aspects_status, incidents_status,
					attempts, error_code, completed_at
				) VALUES (
					$1, $2, 1, 'gemini', 'gemini-3.1-flash-lite', 'gemini-v1', 'v1',
					$3::varchar, $4::varchar, $3::varchar, $3::varchar,
					$5, $6,
					CASE WHEN $3::varchar = 'completed' THEN now() - ($7::double precision * interval '1 hour') ELSE NULL END
				) ON CONFLICT DO NOTHING`,
				[
					runId,
					reviewId,
					scanStatus,
					item.images.length > 0 ? scanStatus : "not_applicable",
					item.runFailed ? 3 : 1,
					item.runFailed ? "provider_timeout" : null,
					item.createdHoursAgo,
				]
			);

			for (const flag of item.flags) {
				await manager.query(
					`INSERT INTO trip_review_moderation_flags (
						run_id, review_id, source_revision, channel, target_image_index,
						flag_type, detection_source, confidence, evidence, quote, lifecycle_status, created_at
					) VALUES (
						$1, $2, 1, $3, $4, $5, 'model', $6, $7, $8, 'active',
						now() - ($9::double precision * interval '1 hour')
					) ON CONFLICT DO NOTHING`,
					[
						runId,
						reviewId,
						flag.channel,
						flag.targetImageIndex,
						flag.flagType,
						flag.confidence,
						flag.evidence,
						flag.quote,
						item.createdHoursAgo,
					]
				);
			}

			if (item.hostNotificationEvent) {
				const sourcePrefix =
					item.hostNotificationEvent === "trip.review.auto_hidden"
						? "auto-hidden"
						: item.hostNotificationEvent === "trip.review.moderation_unverified"
							? "unverified"
							: "flagged";
				await manager.query(
					`INSERT INTO in_app_notifications (
						recipient_id, trip_id, review_id, event_type, source_key, occurred_at
					) VALUES (
						$1, $2, $3, $4, $5, now() - ($6::double precision * interval '1 hour')
					) ON CONFLICT (source_key, recipient_id) DO NOTHING`,
					[
						host.id,
						tripId,
						reviewId,
						item.hostNotificationEvent,
						`review-moderation:${sourcePrefix}:${reviewId}:rev:1`,
						item.createdHoursAgo,
					]
				);
			}

			if (item.adminActionedReport) {
				await manager.query(
					`INSERT INTO content_reports (
						id, reporter_id, target_type, target_id, reason, status, created_at, updated_at
					) VALUES (
						$1, $2, 'trip_review', $3, 'Nội dung xúc phạm cá nhân đã được quản trị viên xác nhận vi phạm.',
						'actioned', now() - interval '10 hours', now() - interval '9 hours'
					) ON CONFLICT (id) DO NOTHING`,
					[reportId, host.id, reviewId]
				);
			}
		}
	});
}

export async function seedHostAnalyticsHistoryScenarios(ds: DataSource): Promise<void> {
	if (!ds.isInitialized) await ds.initialize();
	console.log(
		"[seed:host-analytics] Seeding 8 earlier months (2025-12..2026-07) for 12-month history..."
	);

	const [host] = (await ds.query("SELECT id FROM users WHERE email = 'host@ctms.local'")) as Array<{
		id: string;
	}>;
	const [camper] = (await ds.query(
		"SELECT id FROM users WHERE email = 'camper@ctms.local'"
	)) as Array<{ id: string }>;
	if (!host || !camper) {
		console.warn("[seed:host-analytics] host@ctms.local or camper@ctms.local missing; skipped.");
		return;
	}

	await ensureRoutes(ds, host.id);

	const earlierTrips: Array<{
		id: string;
		bookingId: string;
		cancelledBookingId?: string;
		chargeId: string;
		routeId: string;
		title: string;
		description: string;
		areaCode: string;
		tripType: "day_trip" | "overnight";
		startsAt: string;
		endsAt: string;
		capacityMax: number | null;
		numPeople: number;
		pricePerPerson: number;
		paidAt: string;
		settledAt: string;
	}> = [
		{
			id: "a4150000-0000-4000-8415-000000000001",
			bookingId: "a4150000-0000-4000-8415-000000000101",
			chargeId: "a4150000-0000-4000-8415-000000000201",
			routeId: ROUTES[0].id,
			title: "Đón gió đông trên đỉnh Ngũ Hành Sơn",
			description:
				"Hành trình leo bộ qua các bậc đá cổ và ngắm toàn cảnh biển Non Nước trong tiết trời se lạnh cuối năm.",
			areaCode: "DNG-NGU-HANH-SON",
			tripType: "day_trip",
			startsAt: "2025-12-14T22:30:00Z",
			endsAt: "2025-12-15T05:00:00Z",
			capacityMax: 12,
			numPeople: 9,
			pricePerPerson: 650000,
			paidAt: "2025-12-05T08:00:00Z",
			settledAt: "2025-12-19T02:00:00Z",
		},
		{
			id: "a4150000-0000-4000-8415-000000000002",
			bookingId: "a4150000-0000-4000-8415-000000000102",
			chargeId: "a4150000-0000-4000-8415-000000000202",
			routeId: ROUTES[1].id,
			title: "Dạo bộ đầu xuân ven sông Hàn",
			description:
				"Khám phá không khí đầu năm dọc bờ sông Hàn và thưởng thức ẩm thực địa phương buổi tối.",
			areaCode: "DNG-HAI-CHAU",
			tripType: "day_trip",
			startsAt: "2026-01-18T11:00:00Z",
			endsAt: "2026-01-18T14:30:00Z",
			capacityMax: 10,
			numPeople: 7,
			pricePerPerson: 350000,
			paidAt: "2026-01-10T09:30:00Z",
			settledAt: "2026-01-22T02:00:00Z",
		},
		{
			id: "a4150000-0000-4000-8415-000000000003",
			bookingId: "a4150000-0000-4000-8415-000000000103",
			cancelledBookingId: "a4150000-0000-4000-8415-000000000303",
			chargeId: "a4150000-0000-4000-8415-000000000203",
			routeId: ROUTES[0].id,
			title: "Khám phá hang động Thủy Sơn đầu xuân",
			description:
				"Leo núi nhẹ buổi sáng, tham quan động Huyền Không và dừng chân uống trà thảo mộc.",
			areaCode: "DNG-NGU-HANH-SON",
			tripType: "day_trip",
			startsAt: "2026-02-22T22:30:00Z",
			endsAt: "2026-02-23T04:30:00Z",
			capacityMax: 12,
			numPeople: 8,
			pricePerPerson: 650000,
			paidAt: "2026-02-12T10:15:00Z",
			settledAt: "2026-02-27T02:00:00Z",
		},
		{
			id: "a4150000-0000-4000-8415-000000000004",
			bookingId: "a4150000-0000-4000-8415-000000000104",
			chargeId: "a4150000-0000-4000-8415-000000000204",
			routeId: ROUTES[2].id,
			title: "Bình minh làng chài Thanh Bình tháng Ba",
			description:
				"Đi bộ dọc bờ biển Thanh Bình lúc rạng sáng và trải nghiệm chợ hải sản sớm cùng ngư dân.",
			areaCode: "DNG-THANH-KHE",
			tripType: "day_trip",
			startsAt: "2026-03-15T22:00:00Z",
			endsAt: "2026-03-16T03:00:00Z",
			capacityMax: 12,
			numPeople: 10,
			pricePerPerson: 450000,
			paidAt: "2026-03-04T07:45:00Z",
			settledAt: "2026-03-20T02:00:00Z",
		},
		{
			id: "a4150000-0000-4000-8415-000000000005",
			bookingId: "a4150000-0000-4000-8415-000000000105",
			chargeId: "a4150000-0000-4000-8415-000000000205",
			routeId: ROUTES[0].id,
			title: "Chinh phục Ngũ Hành Sơn dịp nghỉ lễ",
			description:
				"Chuyến đi trong ngày nắng đẹp, kết hợp chụp ảnh bình minh và tìm hiểu làng đá mỹ nghệ Non Nước.",
			areaCode: "DNG-NGU-HANH-SON",
			tripType: "day_trip",
			startsAt: "2026-04-29T22:30:00Z",
			endsAt: "2026-04-30T05:00:00Z",
			capacityMax: 12,
			numPeople: 11,
			pricePerPerson: 650000,
			paidAt: "2026-04-15T11:00:00Z",
			settledAt: "2026-05-04T02:00:00Z",
		},
		{
			id: "a4150000-0000-4000-8415-000000000006",
			bookingId: "a4150000-0000-4000-8415-000000000106",
			chargeId: "a4150000-0000-4000-8415-000000000206",
			routeId: ROUTES[1].id,
			title: "Đi bộ hoàng hôn ven sông Hàn tháng Năm",
			description:
				"Hành trình nhẹ nhàng đón gió biển vào buổi chiều muộn và ngắm thành phố lên đèn.",
			areaCode: "DNG-HAI-CHAU",
			tripType: "day_trip",
			startsAt: "2026-05-16T10:30:00Z",
			endsAt: "2026-05-16T14:00:00Z",
			capacityMax: 10,
			numPeople: 8,
			pricePerPerson: 350000,
			paidAt: "2026-05-07T09:00:00Z",
			settledAt: "2026-05-21T02:00:00Z",
		},
		{
			id: "a4150000-0000-4000-8415-000000000007",
			bookingId: "a4150000-0000-4000-8415-000000000107",
			chargeId: "a4150000-0000-4000-8415-000000000207",
			routeId: ROUTES[2].id,
			title: "Đón nắng sớm bãi biển Thanh Bình",
			description: "Dạo bộ ven biển, tham gia kéo lưới buổi sáng và nghỉ ngơi dưới hàng dừa mát.",
			areaCode: "DNG-THANH-KHE",
			tripType: "day_trip",
			startsAt: "2026-06-20T22:00:00Z",
			endsAt: "2026-06-21T03:00:00Z",
			capacityMax: 12,
			numPeople: 9,
			pricePerPerson: 450000,
			paidAt: "2026-06-11T08:30:00Z",
			settledAt: "2026-06-25T02:00:00Z",
		},
		{
			id: "a4150000-0000-4000-8415-000000000008",
			bookingId: "a4150000-0000-4000-8415-000000000108",
			chargeId: "a4150000-0000-4000-8415-000000000208",
			routeId: ROUTES[0].id,
			title: "Hành trình ngắm bình minh Ngũ Hành Sơn giữa hè",
			description:
				"Chuyến đi sáng sớm tránh nắng, thưởng ngoạn cảnh biển Non Nước từ đỉnh Vọng Hải Đài.",
			areaCode: "DNG-NGU-HANH-SON",
			tripType: "day_trip",
			startsAt: "2026-07-18T22:30:00Z",
			endsAt: "2026-07-19T05:00:00Z",
			capacityMax: null,
			numPeople: 6,
			pricePerPerson: 650000,
			paidAt: "2026-07-08T10:00:00Z",
			settledAt: "2026-07-23T02:00:00Z",
		},
	];

	for (const trip of earlierTrips) {
		const firstPoint = ROUTES.find((r) => r.id === trip.routeId)?.path[0] ?? [108.2022, 16.0544];
		const meetingPoint = JSON.stringify({ type: "Point", coordinates: firstPoint });
		const durationNights = trip.tripType === "day_trip" ? 0 : 1;

		const totalMinor = minorOf(trip.numPeople * trip.pricePerPerson);
		const feeMinor = (totalMinor * COMMISSION_RATE_BPS) / 10000n;
		const netMinor = totalMinor - feeMinor;

		await ds.query(
			`INSERT INTO "trips" ("id", "host_id", "route_id", "title", "description", "trip_type", "duration_nights",
				"starts_at", "ends_at", "meeting_point", "meeting_at", "booking_deadline", "capacity_min", "capacity_max",
				"seats_taken", "price_per_person", "status", "created_at",
				"area_code", "area_name", "province_code", "province_name")
			 SELECT $1::uuid, $2::uuid, $3::uuid, $4::varchar, $5::text, $12::trip_type, $13::int,
				$6::timestamptz, $7::timestamptz,
				ST_SetSRID(ST_GeomFromGeoJSON($8), 4326)::geography, $6::timestamptz - interval '30 minutes',
				$6::timestamptz - interval '2 days', 4, $14::int, $9::int, $10::numeric, 'completed',
				$6::timestamptz - interval '21 days',
				ga."code", ga."name", ga."province_code", ga."province_name"
			 FROM "geo_areas" ga WHERE ga."code" = $11
			 ON CONFLICT ("id") DO NOTHING`,
			[
				trip.id,
				host.id,
				trip.routeId,
				trip.title,
				trip.description,
				trip.startsAt,
				trip.endsAt,
				meetingPoint,
				trip.numPeople,
				trip.pricePerPerson,
				trip.areaCode,
				trip.tripType,
				durationNights,
				trip.capacityMax,
			]
		);

		await ds.query(
			`INSERT INTO "bookings" ("id", "trip_id", "user_id", "num_people", "status", "payment_status", "total_amount", "trip_starts_at_snapshot", "created_at")
			 VALUES ($1, $2, $3, $4, 'completed', 'paid', $5, $7::timestamptz, $6::timestamptz - interval '10 minutes')
			 ON CONFLICT ("id") DO NOTHING`,
			[
				trip.bookingId,
				trip.id,
				camper.id,
				trip.numPeople,
				money(totalMinor),
				trip.paidAt,
				trip.startsAt,
			]
		);

		if (trip.cancelledBookingId) {
			await ds.query(
				`INSERT INTO "bookings" ("id", "trip_id", "user_id", "num_people", "status", "payment_status", "total_amount", "trip_starts_at_snapshot", "cancelled_at", "created_at")
				 VALUES ($1, $2, $3, 2, 'cancelled', 'unpaid', 0, $4::timestamptz, $5::timestamptz, $5::timestamptz - interval '2 days')
				 ON CONFLICT ("id") DO NOTHING`,
				[trip.cancelledBookingId, trip.id, camper.id, trip.startsAt, trip.paidAt]
			);
		}

		const chargeRef = providerRef("VNP", trip.paidAt);
		await ds.query(
			`INSERT INTO "payments" ("id", "booking_id", "amount", "type", "status", "provider_reference", "succeeded_at", "created_at", "updated_at")
			 VALUES ($1, $2, $3, 'charge', 'succeeded', $4, $5, $5, $5)
			 ON CONFLICT ("id") DO NOTHING`,
			[trip.chargeId, trip.bookingId, money(totalMinor), chargeRef, trip.paidAt]
		);

		await ds.query(
			`INSERT INTO "settlements" ("trip_id", "host_id", "settlement_base", "commission_rate", "platform_fee", "net_amount", "settled_at", "created_at", "updated_at")
			 VALUES ($1, $2, $3, '0.0500', $4, $5, $6, $6, $6)
			 ON CONFLICT ("trip_id") DO NOTHING`,
			[trip.id, host.id, money(totalMinor), money(feeMinor), money(netMinor), trip.settledAt]
		);
	}
}

async function seedOperationalOfflinePackages(ds: DataSource): Promise<void> {
	const targetTrips: Array<{
		id: string;
		title: string;
		status: string;
		route_id: string;
		porter_id: string;
	}> = await ds.query(
		`SELECT DISTINCT ON (t.id)
			t.id,
			t.title,
			t.status::text AS status,
			t.route_id,
			tp.porter_id
		 FROM trips t
		 JOIN trip_porters tp ON tp.trip_id = t.id AND tp.status = 'assigned'
		 WHERE t.status IN ('published', 'ongoing')
		   AND EXISTS (SELECT 1 FROM checkpoints c WHERE c.route_id = t.route_id)
		 ORDER BY t.id, tp.porter_id ASC`
	);

	if (targetTrips.length === 0) return;

	const ensureOngoingDeparture = async (
		manager: EntityManager,
		tripId: string,
		porterId: string,
		packageId: string,
		sha256: string
	): Promise<void> => {
		const [existingDeparture]: Array<{ trip_id: string }> = await manager.query(
			"SELECT trip_id FROM offline_package_departures WHERE trip_id = $1",
			[tripId]
		);
		if (existingDeparture) return;

		const deviceId = porterLifecycleFixtureId(`offline-departure-device:${tripId}:${porterId}`);
		await manager.query(
			`UPDATE offline_package_device_reports
			 SET status = 'verified', activated_at = NULL
			 WHERE trip_id = $1 AND user_id = $2 AND device_id = $3 AND status = 'active' AND package_id <> $4`,
			[tripId, porterId, deviceId, packageId]
		);
		await manager.query(
			`INSERT INTO offline_package_device_reports(
				trip_id, user_id, device_id, package_id, verified_sha256,
				status, downloaded_at, verified_at, activated_at
			) VALUES ($1, $2, $3, $4, $5, 'active', now(), now(), now())
			ON CONFLICT (trip_id, user_id, device_id, package_id) DO UPDATE SET
				verified_sha256 = EXCLUDED.verified_sha256,
				status = 'active',
				verified_at = COALESCE(offline_package_device_reports.verified_at, now()),
				activated_at = COALESCE(offline_package_device_reports.activated_at, now())`,
			[tripId, porterId, deviceId, packageId, sha256]
		);
		await manager.query(
			`INSERT INTO offline_package_departures(
				trip_id, user_id, device_id, package_id, confirmed_at, locked_at
			) VALUES ($1, $2, $3, $4, now(), now())
			ON CONFLICT (trip_id) DO NOTHING`,
			[tripId, porterId, deviceId, packageId]
		);
	};

	const coreReader = new PackageCoreReader();
	const contextResolver = new TripSafetyContextResolver();
	const builder = new PackageArtifactBuilder();
	const storage = new LocalPackageArtifactStorage();
	let seededCount = 0;

	for (const trip of targetTrips) {
		await ds.transaction(async (manager) => {
			const existingTripWaypoints: Array<{ type: string }> = await manager.query(
				"SELECT type::text AS type FROM trip_waypoints WHERE trip_id = $1",
				[trip.id]
			);
			if (
				!existingTripWaypoints.some((wp) => wp.type === WaypointType.START) ||
				!existingTripWaypoints.some((wp) => wp.type === WaypointType.FINISH)
			) {
				const routeCheckpoints: Array<{ id: string; name: string }> = await manager.query(
					"SELECT id, name FROM checkpoints WHERE route_id = $1 ORDER BY route_position ASC, id ASC",
					[trip.route_id]
				);
				const firstCp = routeCheckpoints[0] ?? null;
				const lastCp =
					routeCheckpoints.length > 0 ? routeCheckpoints[routeCheckpoints.length - 1] : null;
				if (!existingTripWaypoints.some((wp) => wp.type === WaypointType.START)) {
					await manager.query(
						`INSERT INTO trip_waypoints(
							id, trip_id, checkpoint_id, type, name, location, day_number, sequence_order, planned_at
						)
						SELECT $1::uuid, t.id, $2::uuid, 'start'::waypoint_type, $3,
							COALESCE(c.location, ST_StartPoint(r.route_geom::geometry)::geography),
							1, 1, t.starts_at
						FROM trips t
						JOIN trekking_routes r ON r.id = t.route_id
						LEFT JOIN checkpoints c ON c.id = $2::uuid
						WHERE t.id = $4
						ON CONFLICT (id) DO NOTHING`,
						[
							porterLifecycleFixtureId(`operational-waypoint:start:${trip.id}`),
							firstCp?.id ?? null,
							firstCp?.name ?? "Điểm xuất phát",
							trip.id,
						]
					);
				}
				if (!existingTripWaypoints.some((wp) => wp.type === WaypointType.FINISH)) {
					await manager.query(
						`INSERT INTO trip_waypoints(
							id, trip_id, checkpoint_id, type, name, location, day_number, sequence_order, planned_at
						)
						SELECT $1::uuid, t.id, $2::uuid, 'finish'::waypoint_type, $3,
							COALESCE(c.location, ST_EndPoint(r.route_geom::geometry)::geography),
							1, 2, t.ends_at
						FROM trips t
						JOIN trekking_routes r ON r.id = t.route_id
						LEFT JOIN checkpoints c ON c.id = $2::uuid
						WHERE t.id = $4
						ON CONFLICT (id) DO NOTHING`,
						[
							porterLifecycleFixtureId(`operational-waypoint:finish:${trip.id}`),
							lastCp?.id ?? null,
							lastCp?.name ?? "Điểm kết thúc",
							trip.id,
						]
					);
				}
			}

			const core = await coreReader.read(manager, trip.id);
			const coreDigest = digest(canonical(core));

			const [latest]: Array<{
				id: string;
				package_version: number;
				artifact_key: string;
				sha256: string;
				size_bytes: string | number;
				manifest: { snapshots?: { core?: string } } | null;
				provenance: { source?: string; guidance?: unknown } | null;
			}> = await manager.query(
				`SELECT id, package_version, artifact_key, sha256, size_bytes, manifest, provenance
				 FROM offline_packages
				 WHERE trip_id = $1
				 ORDER BY package_version DESC
				 LIMIT 1`,
				[trip.id]
			);

			let existingArtifactReady = false;
			if (latest) {
				try {
					await storage.read(latest.artifact_key, latest.sha256, Number(latest.size_bytes));
					existingArtifactReady = true;
				} catch {
					existingArtifactReady = false;
				}
			}

			const [lockedDeparture]: Array<{ trip_id: string }> = await manager.query(
				"SELECT trip_id FROM offline_package_departures WHERE trip_id = $1 AND locked_at IS NOT NULL",
				[trip.id]
			);
			const latestBaselineNeedsRefresh =
				Boolean(latest) &&
				trip.status === "published" &&
				!lockedDeparture &&
				latest?.provenance?.source === "route_safety_baseline" &&
				(latest.manifest?.snapshots?.core !== coreDigest ||
					!Array.isArray(latest.provenance?.guidance));

			const routeFingerprint = digest(canonical(core.geometry));
			const checkpointContextPayload = core.checkpoints.map((cp, index) => ({
				id: cp.id,
				name: cp.name,
				latitude: cp.location.coordinates[1],
				longitude: cp.location.coordinates[0],
				order: index + 1,
				...(cp.instructions ? { description: cp.instructions } : {}),
			}));

			if (latest && existingArtifactReady && !latestBaselineNeedsRefresh) {
				await manager.query(
					`INSERT INTO checkpoint_arrival_contexts (
						trip_id, route_id, route_version, package_id, package_version, checkpoints, context_source
					) VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'authoritative')
					ON CONFLICT (trip_id) DO NOTHING`,
					[
						trip.id,
						trip.route_id,
						routeFingerprint,
						latest.id,
						String(latest.package_version),
						JSON.stringify(checkpointContextPayload),
					]
				);
				if (trip.status === "ongoing") {
					await manager.query(
						`INSERT INTO offline_package_requirements(trip_id, package_id, last_checked_at, last_reason_code)
						 VALUES ($1, $2, now(), 'PACKAGE_DEPARTURE_READY')
						 ON CONFLICT (trip_id) DO NOTHING`,
						[trip.id, latest.id]
					);
					await ensureOngoingDeparture(manager, trip.id, trip.porter_id, latest.id, latest.sha256);
				} else {
					await manager.query(
						`DELETE FROM offline_package_requirements r
						 USING offline_packages p
						 WHERE r.trip_id = $1
						   AND p.id = r.package_id
						   AND p.provenance->>'source' = 'route_safety_baseline'
						   AND NOT EXISTS (SELECT 1 FROM offline_package_departures d WHERE d.trip_id = r.trip_id)`,
						[trip.id]
					);
				}
				return;
			}
			const dangerRows: Array<{
				id: string;
				description: string;
				severity: string;
				radius_m: string | number;
				geom: { type: "Point"; coordinates: [number, number] };
			}> = await manager.query(
				`SELECT id, description, severity, radius_m, ST_AsGeoJSON(geom)::jsonb AS geom
				 FROM route_danger_zones
				 WHERE route_id = $1`,
				[trip.route_id]
			);

			const nowIso = new Date().toISOString();
			const validUntilIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
			const hazards: NormalizedPackageHazard[] = dangerRows
				.filter((row) => row.geom?.type === "Point" && Array.isArray(row.geom.coordinates))
				.map((row) => ({
					id: row.id,
					sourceType: "HOST_DEFINED",
					sourceId: "route-danger-zones",
					sourceVersion: "v1",
					sourceReference: `route_danger_zones:${row.id}`,
					geometry: row.geom,
					geometryRole: "hazard_area",
					accuracyMeters: Number(row.radius_m) || 50,
					hazardType: row.description,
					severity: row.severity,
					issuedAt: nowIso,
					observedAt: nowIso,
					validFrom: nowIso,
					validUntil: validUntilIso,
					lifecycle: "ACTIVE",
					verification: "VERIFIED",
					match: {
						routeFingerprint,
						intersects: true,
						distanceMeters: 0,
						proximityMeters: Number(row.radius_m) || 50,
					},
					containsPersonalData: false,
				}));

			const nextVersion = (latest?.package_version ?? 0) + 1;
			const safety: PackageSafetyInputs = {
				revision: `operational-route-safety-v${nextVersion}`,
				blockers: [],
				conditionEvidence: [],
				feeds: [],
				hazards,
				guidance: [],
				policy: {
					version: "ctms-operational-v1",
					approvalId: "route-safety-baseline-v1",
					requiredGovernmentSources: [],
					baselineTopics: [],
					conditionTopics: [],
					hazardTopics: [],
					requiredConditions: [],
					requireCheckpoints: true,
					requiredWaypointTypes: [WaypointType.START, WaypointType.FINISH],
				},
			};

			const artifact = builder.build(
				{
					core,
					safety,
					nextVersion,
					coreFingerprint: digest(canonical(core)),
					sourceFingerprint: sourceFingerprint(safety),
				},
				contextResolver.resolve(core, safety),
				hazards,
				[],
				nowIso
			);
			builder.verify(artifact.bytes, artifact.manifest);

			const packageId = randomUUID();
			const metadata: PackageMetadata = {
				id: packageId,
				trip_id: core.tripId,
				package_version: nextVersion,
				generation_key: artifact.sha256,
				schema_version: 1,
				manifest: artifact.manifest,
				sha256: artifact.sha256,
				size_bytes: artifact.bytes.length,
				artifact_key: `${artifact.sha256}.zip`,
				generated_at: new Date(artifact.manifest.generatedAt),
			};
			readVerifiedPackageRoute(artifact.bytes, metadata);
			await storage.put(metadata.artifact_key, artifact.bytes);

			await manager.query(
				`INSERT INTO offline_packages(
					id, trip_id, package_version, generation_key, schema_version,
					manifest, provenance, sha256, size_bytes, artifact_key, generated_at
				) VALUES ($1, $2, $3, $4, 1, $5::jsonb, $6::jsonb, $4, $7, $8, $9)`,
				[
					packageId,
					trip.id,
					nextVersion,
					artifact.sha256,
					canonical(artifact.manifest),
					canonical({
						source: "route_safety_baseline",
						tripId: trip.id,
						version: nextVersion,
						guidance: [],
					}),
					artifact.bytes.length,
					metadata.artifact_key,
					artifact.manifest.generatedAt,
				]
			);

			await manager.query(
				`INSERT INTO checkpoint_arrival_contexts (
					trip_id, route_id, route_version, package_id, package_version, checkpoints, context_source
				) VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'authoritative')
				ON CONFLICT (trip_id) DO UPDATE SET
					route_id = EXCLUDED.route_id,
					route_version = EXCLUDED.route_version,
					package_id = EXCLUDED.package_id,
					package_version = EXCLUDED.package_version,
					checkpoints = EXCLUDED.checkpoints,
					context_source = 'authoritative'`,
				[
					trip.id,
					trip.route_id,
					artifact.manifest.route.fingerprint,
					packageId,
					String(nextVersion),
					JSON.stringify(checkpointContextPayload),
				]
			);

			if (trip.status === "ongoing") {
				await manager.query(
					`INSERT INTO offline_package_requirements(trip_id, package_id, required_at, last_checked_at, last_reason_code)
					 VALUES ($1, $2, now(), now(), 'PACKAGE_DEPARTURE_READY')
					 ON CONFLICT (trip_id) DO UPDATE SET
						package_id = EXCLUDED.package_id,
						required_at = now(),
						last_checked_at = now(),
						last_reason_code = 'PACKAGE_DEPARTURE_READY'`,
					[trip.id, packageId]
				);
				await ensureOngoingDeparture(manager, trip.id, trip.porter_id, packageId, artifact.sha256);
			}
			seededCount += 1;
		});
	}

	console.log(
		`✅ Operational offline packages ensured for ${seededCount}/${targetTrips.length} assigned trips.`
	);
}

async function seedTermsVersions(ds: DataSource): Promise<void> {
	await ds.query(
		`INSERT INTO "terms_versions" (
			"version",
			"title",
			"summary",
			"effective_date",
			"sections",
			"is_active",
			"requires_reconsent",
			"published_at"
		)
		VALUES ($1, $2, $3, $4::date, $5::jsonb, true, true, now())
		ON CONFLICT ("version") DO UPDATE SET
			"title" = EXCLUDED."title",
			"summary" = EXCLUDED."summary",
			"effective_date" = EXCLUDED."effective_date",
			"sections" = EXCLUDED."sections",
			"updated_at" = now()`,
		[
			DEFAULT_TERMS_VERSION,
			DEFAULT_TERMS_TITLE,
			DEFAULT_TERMS_SUMMARY,
			DEFAULT_TERMS_EFFECTIVE_DATE,
			JSON.stringify(DEFAULT_TERMS_V1_SECTIONS),
		]
	);
}

async function ensureSeededBookingsCancellable(ds: DataSource): Promise<void> {
	const defaultPolicyJson = JSON.stringify(DEFAULT_CANCELLATION_POLICY);
	await ds.query(
		`UPDATE trips
		 SET cancellation_policy = $1::jsonb
		 WHERE cancellation_policy IS NULL
		    OR (cancellation_policy->>'version') IS DISTINCT FROM '1'
		    OR jsonb_typeof(cancellation_policy->'rules') IS DISTINCT FROM 'array'
		    OR jsonb_array_length(cancellation_policy->'rules') = 0`,
		[defaultPolicyJson]
	);
	await ds.query(
		`UPDATE bookings b
		 SET
			cancellation_policy_snapshot = COALESCE(
				CASE
					WHEN b.cancellation_policy_snapshot IS NOT NULL
					 AND (b.cancellation_policy_snapshot->>'version') = '1'
					 AND jsonb_typeof(b.cancellation_policy_snapshot->'rules') = 'array'
					 AND jsonb_array_length(b.cancellation_policy_snapshot->'rules') > 0
					THEN b.cancellation_policy_snapshot
					ELSE NULL
				END,
				CASE
					WHEN t.cancellation_policy IS NOT NULL
					 AND (t.cancellation_policy->>'version') = '1'
					 AND jsonb_typeof(t.cancellation_policy->'rules') = 'array'
					 AND jsonb_array_length(t.cancellation_policy->'rules') > 0
					THEN t.cancellation_policy
					ELSE NULL
				END,
				$1::jsonb
			),
			trip_starts_at_snapshot = COALESCE(b.trip_starts_at_snapshot, t.starts_at),
			trip_ends_at_snapshot = COALESCE(b.trip_ends_at_snapshot, t.ends_at)
		 FROM trips t
		 WHERE t.id = b.trip_id
		   AND (
			b.cancellation_policy_snapshot IS NULL
			OR b.trip_starts_at_snapshot IS NULL
			OR b.trip_ends_at_snapshot IS NULL
		   )`,
		[defaultPolicyJson]
	);

	// Keep seeded booking dates realistic: booking must always occur before departure.
	await ds.query(
		`UPDATE bookings b
		 SET created_at = LEAST(b.created_at, t.starts_at - interval '2 days')
		 FROM trips t
		 WHERE t.id = b.trip_id
		   AND b.created_at > t.starts_at - interval '1 hour'`
	);

	await ds.query(
		`INSERT INTO payments (booking_id, amount, type, status, provider_reference, succeeded_at, created_at, updated_at)
		 SELECT
			b.id,
			CASE
				WHEN COALESCE(b.total_amount, 0) > 0 THEN b.total_amount
				ELSE GREATEST(COALESCE(t.price_per_person, 100000) * GREATEST(COALESCE(b.num_people, 1), 1), 1000)
			END,
			'charge'::payment_type,
			'succeeded'::payment_status,
			'SEED-CHG-' || substr(b.id::text, 1, 8),
			COALESCE(b.created_at, now()),
			COALESCE(b.created_at, now()),
			COALESCE(b.created_at, now())
		 FROM bookings b
		 JOIN trips t ON t.id = b.trip_id
		 WHERE b.status = 'confirmed'
		   AND b.payment_status = 'paid'
		   AND t.status = 'published'
		   AND NOT EXISTS (
			SELECT 1 FROM payments p
			WHERE p.booking_id = b.id
			  AND p.type = 'charge'
			  AND p.status = 'succeeded'
		   )`
	);

	await ds.query(
		`UPDATE trips t
		 SET seats_taken = GREATEST(COALESCE(t.seats_taken, 0), sub.booked_seats)
		 FROM (
			SELECT trip_id, COALESCE(SUM(num_people), 0)::int AS booked_seats
			FROM bookings
			WHERE status IN ('confirmed', 'pending_payment', 'pending_reconfirmation')
			GROUP BY trip_id
		 ) sub
		 WHERE t.id = sub.trip_id
		   AND t.status = 'published'
		   AND COALESCE(t.seats_taken, 0) < sub.booked_seats`
	);
}

interface SeedSurvivalChunk {
	headings: string[];
	content: string;
}

interface SeedSurvivalDoc {
	filename: string;
	metadata: SourceMetadata;
	chunks: SeedSurvivalChunk[];
}

const SURVIVAL_KNOWLEDGE_SEED_DOCUMENTS: SeedSurvivalDoc[] = [
	{
		filename: "cam-nang-trang-bi-va-dinh-huong-trekking.pdf",
		metadata: {
			sourceTitle: "Cẩm nang chuẩn bị trang bị và kỹ năng định hướng leo núi rừng",
			publisher: "Ban Hướng dẫn An toàn Dã ngoại DiTrek",
			sourceUrl: "https://ditrek.vn/tai-lieu/cam-nang-trang-bi-dinh-huong-trekking.pdf",
			classification: Classification.TREKKING_SAFETY,
			locale: "vi",
			sourcePublishedAt: "2026-01-15",
			retrievedAt: "2026-06-01",
			licenseType: "CC BY-SA 4.0",
			licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
			permissionEvidence:
				"Tài liệu hướng dẫn an toàn dã ngoại phát hành theo giấy phép mở CC BY-SA 4.0 cho cả trực tuyến và ngoại tuyến.",
			attribution: "Ban Hướng dẫn An toàn Dã ngoại DiTrek (CC BY-SA 4.0)",
		},
		chunks: [
			{
				headings: ["1. Đóng gói ba lô và phân bổ trọng lượng"],
				content:
					"Chọn ba lô 20–30L cho cung đi về trong ngày và 40–55L cho hành trình qua đêm, có đai hông trợ lực. " +
					"Xếp đồ nhẹ và ít dùng (túi ngủ, quần áo khô dự phòng) ở đáy ba lô; đặt đồ nặng (nước, thực phẩm, lều) áp sát lưng ở tầng giữa để giữ trọng tâm cân bằng; " +
					"để vật dụng cần lấy nhanh (áo mưa, đèn pin đội đầu, còi, bộ sơ cứu, bản đồ) ở nắp trên hoặc túi hông. " +
					"Bọc toàn bộ quần áo và thiết bị điện tử trong túi chống thấm hoặc túi zip để tránh ướt khi mưa rừng hoặc lội suối.",
			},
			{
				headings: ["2. Chọn giày, tất và trang phục 3 lớp khi trekking"],
				content:
					"Mang giày trekking có đế gai sâu bám bùn đá, mũi cứng bảo vệ ngón chân và dư khoảng 0,5–1 cm ở mũi giày để không dập móng khi xuống dốc. " +
					"Đi làm quen giày mới ít nhất 2–3 buổi trước chuyến đi. Dùng tất len merino hoặc sợi tổng hợp thoát ẩm nhanh, mang thêm 1–2 đôi dự phòng và tránh tất cotton dày giữ nước. " +
					"Áp dụng nguyên tắc trang phục 3 lớp: lớp trong thấm hút mồ hôi nhanh khô; lớp giữa giữ ấm (áo nỉ hoặc áo phao nhẹ); lớp ngoài cản gió chống thấm kèm áo mưa bộ gọn nhẹ.",
			},
			{
				headings: ["3. Dựng trại, chọn vị trí hạ trại và lều ngủ an toàn"],
				content:
					"Ưu tiên dựng lều trên nền đất cao, phẳng, thoát nước tốt và cách xa lòng suối cạn hoặc mép sông tối thiểu 50 mét để tránh lũ quét ban đêm. " +
					"Kiểm tra phía trên đầu trước khi cắm trại, không dựng lều dưới cây cổ thụ khô mục, cành gãy hoặc dưới chân vách đá dễ sạt lở. " +
					"Luôn sử dụng tấm lót cách nhiệt (xốp hoặc hơi) dưới túi ngủ để ngăn mất nhiệt xuống nền đất lạnh và căng đầy đủ dây chằng gió, tấm phủ mưa ngoài.",
			},
			{
				headings: ["4. Đọc bản đồ địa hình và sử dụng la bàn cơ bản"],
				content:
					"Trên bản đồ địa hình, các đường đồng mức càng sát nhau biểu thị sườn dốc đứng; đường đồng mức thưa biểu thị vùng bằng phẳng. " +
					"Đường đồng mức tạo hình chữ V hướng lên vùng cao thường là khe suối hoặc thung lũng; hình chữ U hướng xuống thấp là sống núi. " +
					"Khi dùng la bàn, đặt la bàn phẳng cách xa vật kim loại và điện thoại, xoay vòng chia độ để kim đỏ trùng hướng Bắc từ rồi xoay bản đồ khớp hướng thực địa.",
			},
			{
				headings: ["5. Xử lý khi bị lạc đường trong rừng (Quy tắc STOP)"],
				content:
					"Khi nhận ra bị lạc đường hoặc tách đoàn, lập tức áp dụng quy tắc STOP: " +
					"1) S - Stop (Dừng lại): Ngừng đi tiếp ngay để không lạc sâu hơn và tránh hoảng loạn. " +
					"2) T - Think (Suy nghĩ): Giữ bình tĩnh, nhớ lại mốc đường mòn, ngã rẽ hoặc điểm dừng cuối cùng đã thấy. " +
					"3) O - Observe (Quan sát): Kiểm tra bản đồ ngoại tuyến, định vị GPS, lượng nước, đèn pin, áo ấm và thời gian còn lại trước khi trời tối. " +
					"4) P - Plan (Lập kế hoạch): Nếu không chắc chắn 100% đường quay lại mốc cũ, hãy ở yên tại vị trí thoáng, an toàn, thổi còi 3 tiếng ngắn lặp lại cách nhau 1 phút và chuẩn bị trú ẩn trước khi trời tối.",
			},
		],
	},
	{
		filename: "huong-dan-tim-va-loc-nuoc-an-toan-da-ngoai.pdf",
		metadata: {
			sourceTitle: "Hướng dẫn tìm nguồn nước và lọc nước an toàn khi dã ngoại",
			publisher: "Ban Hướng dẫn An toàn Dã ngoại DiTrek",
			sourceUrl: "https://ditrek.vn/tai-lieu/huong-dan-loc-nuoc-an-toan-da-ngoai.pdf",
			classification: Classification.WATER_SAFETY,
			locale: "vi",
			sourcePublishedAt: "2026-01-20",
			retrievedAt: "2026-06-01",
			licenseType: "CC BY-SA 4.0",
			licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
			permissionEvidence:
				"Tài liệu hướng dẫn xử lý nước sinh tồn phát hành theo giấy phép mở CC BY-SA 4.0 cho trực tuyến và ngoại tuyến.",
			attribution: "Ban Hướng dẫn An toàn Dã ngoại DiTrek (CC BY-SA 4.0)",
		},
		chunks: [
			{
				headings: ["1. Lựa chọn nguồn nước tự nhiên và nguyên tắc an toàn"],
				content:
					"Ưu tiên lấy nước từ dòng suối chảy xiết ở thượng nguồn, khe nước trong chảy ra từ vách đá hoặc nước mưa hứng trực tiếp. " +
					"Tránh lấy nước từ ao tù, vũng nước đọng, nguồn nước có mùi lạ, váng dầu, gần bãi chăn thả gia súc hoặc khu vực khai thác khoáng sản. " +
					"Kể cả nước suối nhìn trong vắt vẫn có thể chứa vi khuẩn, ký sinh trùng Giardia hoặc Cryptosporidium, nên luôn phải xử lý trước khi uống.",
			},
			{
				headings: ["2. Khử trùng nước bằng phương pháp đun sôi"],
				content:
					"Đun sôi là phương pháp diệt vi khuẩn, virus và ký sinh trùng đáng tin cậy nhất ngoài tự nhiên. " +
					"1) Nếu nước đục, lọc sơ qua khăn vải sạch, áo thun hoặc giấy lọc cà phê để loại bỏ cặn đất và lá mục trước khi đun. " +
					"2) Đun nước đến khi sôi bùng (bong bóng lớn nổi mạnh liên tục) và duy trì sôi ít nhất 1 phút ở độ cao dưới 2.000m, hoặc ít nhất 3 phút ở vùng núi cao trên 2.000m. " +
					"3) Để nguội tự nhiên trong bình sạch đậy kín trước khi uống; có thể lắc nhẹ hoặc rót qua lại giữa hai bình sạch để giảm mùi nồng.",
			},
			{
				headings: ["3. Lọc nước cơ học và khử trùng hóa học (Clo / I-ốt)"],
				content:
					"Khi không có bếp hoặc củi để đun sôi: " +
					"1) Bộ lọc cầm tay (màng lọc rỗng 0,1–0,2 micron) loại bỏ hiệu quả vi khuẩn và ký sinh trùng; lưu ý không để lõi lọc bị đóng băng và rửa ngược định kỳ theo hướng dẫn nhà sản xuất. " +
					"2) Viên khử trùng Chlorine Dioxide hoặc Clo/I-ốt: cho đúng hướng dẫn trên bao bì vào nước đã lọc cặn, lắc đều và chờ đủ thời gian tiếp xúc (thường 30 phút cho vi khuẩn/virus, lâu hơn khi nước lạnh hoặc đục). " +
					"3) Bộ lọc tự chế bằng chai nhựa xếp lớp vải sạch, than củi nghiền nhỏ, cát mịn và sỏi chỉ giúp làm trong nước, KHÔNG diệt được mầm bệnh nên vẫn bắt buộc phải đun sôi hoặc khử trùng sau khi lọc.",
			},
			{
				headings: ["4. Phòng tránh mất nước và bù điện giải khi leo núi"],
				content:
					"Uống nước từng ngụm nhỏ đều đặn mỗi 15–20 phút thay vì đợi đến khi quá khát mới uống nhiều cùng lúc. " +
					"Trung bình cần khoảng 0,5 lít nước mỗi giờ vận động vừa, tăng lên 0,75–1 lít/giờ khi leo dốc nắng nóng. " +
					"Dấu hiệu sớm của mất nước gồm khô miệng, đau đầu nhẹ, mệt mỏi, chuột rút và nước tiểu màu vàng sậm. " +
					"Khi ra nhiều mồ hôi trên chặng dài, bổ sung thêm gói oresol hoặc viên điện giải pha đúng tỷ lệ để bù muối khoáng và phòng chuột rút.",
			},
		],
	},
	{
		filename: "so-tay-so-cuu-co-ban-khi-trekking-va-sinh-ton.pdf",
		metadata: {
			sourceTitle: "Sổ tay sơ cứu cơ bản khi trekking và sinh tồn nơi hoang dã",
			publisher: "Ban Hướng dẫn An toàn Dã ngoại DiTrek",
			sourceUrl: "https://ditrek.vn/tai-lieu/so-tay-so-cuu-co-ban-trekking.pdf",
			classification: Classification.FIRST_AID,
			locale: "vi",
			sourcePublishedAt: "2026-01-25",
			retrievedAt: "2026-06-01",
			licenseType: "CC BY-SA 4.0",
			licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
			permissionEvidence:
				"Tài liệu sơ cứu cơ bản nơi hoang dã được rà soát nội dung an toàn và phát hành theo CC BY-SA 4.0.",
			attribution: "Ban Hướng dẫn An toàn Dã ngoại DiTrek (CC BY-SA 4.0)",
		},
		chunks: [
			{
				headings: ["1. Sơ cứu khi bị rắn cắn trong rừng"],
				content:
					"Nếu nghi ngờ bị rắn độc cắn, cần coi là tình huống khẩn cấp và liên hệ cấp cứu / cứu hộ (115) ngay lập tức. " +
					"Các bước sơ cứu đúng trong khi chờ đưa tới cơ sở y tế: " +
					"1) Đưa nạn nhân ra xa khu vực có rắn, giữ bình tĩnh và hạn chế tối đa cử động để làm chậm tốc độ lan truyền nọc độc. " +
					"2) Tháo bỏ ngay nhẫn, đồng hồ, vòng tay hoặc giày chật quanh chi bị cắn trước khi sưng phù. " +
					"3) Rửa nhẹ vùng vết cắn bằng nước sạch, băng cố định nhẹ và nẹp bất động chi bị cắn ở vị trí ngang hoặc thấp hơn tim. " +
					"4) Ghi nhớ thời điểm bị cắn và hình dáng/màu sắc con rắn (nếu nhìn thấy an toàn) để báo bác sĩ. " +
					"TUYỆT ĐỐI KHÔNG rạch vết cắn, KHÔNG dùng miệng hút nọc độc, KHÔNG ga-rô siết chặt làm hoại tử chi, KHÔNG đắp lá cây và KHÔNG cho nạn nhân uống rượu hoặc cà phê.",
			},
			{
				headings: ["2. Sơ cứu vết thương chảy máu và phòng nhiễm trùng"],
				content:
					"Với vết thương chảy máu nhiều, gọi cấp cứu ngay và thực hiện cầm máu trực tiếp: " +
					"1) Đeo găng tay y tế hoặc dùng túi sạch che tay nếu có, đặt gạc vô trùng hoặc vải sạch ép trực tiếp, mạnh và liên tục lên miệng vết thương trong ít nhất 10–15 phút. " +
					"2) Nếu máu thấm qua gạc, KHÔNG giật bỏ lớp gạc cũ mà đắp chồng thêm lớp gạc mới lên trên và tiếp tục ép chặt. " +
					"3) Với vết trầy xước nhỏ đã cầm máu: rửa sạch đất cát dưới vòi nước sạch hoặc nước muối sinh lý, sát khuẩn nhẹ quanh rìa vết thương rồi băng kín bằng gạc sạch, thay băng hằng ngày.",
			},
			{
				headings: ["3. Xử lý bong gân cổ chân, chuột rút và phồng rộp chân"],
				content:
					"Khi bị bong gân cổ chân trên đường trek, áp dụng nguyên tắc RICE: " +
					"1) Rest (Nghỉ ngơi): Dừng di chuyển và tránh tì trọng lượng lên chân đau. " +
					"2) Ice (Chườm lạnh): Chườm lạnh bằng nước suối mát hoặc túi chườm bọc vải 15–20 phút mỗi lần để giảm sưng. " +
					"3) Compression (Băng ép): Quấn băng thun vừa phải từ bàn chân lên cổ chân, kiểm tra đầu ngón chân không bị tím tái hay tê bì. " +
					"4) Elevation (Kê cao): Kê chân cao hơn mức tim khi nghỉ. " +
					"Với phồng rộp chân: không tự ý cắt bỏ lớp da phồng; rửa sạch, dán miếng đệm bảo vệ để giảm ma sát và đổi tất khô.",
			},
			{
				headings: ["4. Phòng ngừa và xử lý hạ thân nhiệt"],
				content:
					"Hạ thân nhiệt xảy ra khi cơ thể mất nhiệt nhanh hơn khả năng sinh nhiệt, thường gặp khi gặp mưa lạnh, gió lớn hoặc quần áo ướt. " +
					"Dấu hiệu: run rẩy dữ dội, nói lắp, lú lẫn, cử động tay vụng về, buồn ngủ bất thường. " +
					"Các bước xử lý: " +
					"1) Di chuyển nạn nhân vào nơi kín gió, đặt cách ly khỏi mặt đất lạnh bằng tấm lót cách nhiệt. " +
					"2) Nhẹ nhàng thay bỏ quần áo ướt, lau khô người và bọc kín bằng quần áo khô, túi ngủ và chăn giữ nhiệt khẩn cấp, che ấm vùng đầu và cổ. " +
					"3) Làm ấm từ từ vùng trung tâm (ngực, cổ, nách, bẹn) bằng chai nước ấm bọc vải; nếu nạn nhân tỉnh táo hoàn toàn, cho uống từng ngụm nước ấm ngọt. " +
					"4) KHÔNG chà xát mạnh tay chân, KHÔNG cho uống rượu bia; nếu nạn nhân lơ mơ hoặc ngừng run, coi là tình huống cấp cứu đe dọa tính mạng.",
			},
			{
				headings: ["5. Xử lý say nắng, kiệt sức vì nhiệt"],
				content:
					"Dấu hiệu kiệt sức vì nhiệt: vã mồ hôi nhiều, hoa mắt, buồn nôn, đau đầu, mạch nhanh, mệt lả. " +
					"Cách xử lý: " +
					"1) Đưa ngay nạn nhân vào chỗ râm mát, tháo ba lô và nới lỏng quần áo. " +
					"2) Làm mát cơ thể bằng cách đắp khăn ướt lên cổ, nách, bẹn, trán kết hợp quạt gió liên tục. " +
					"3) Nếu nạn nhân tỉnh táo, cho uống từng ngụm nhỏ nước mát hoặc dung dịch điện giải. " +
					"CẢNH BÁO SỐC NHIỆT: nếu nạn nhân lú lẫn, co giật, ngất xỉu, da nóng rực hoặc thân nhiệt rất cao, cần làm mát tích cực ngay lập tức và gọi cấp cứu (115) khẩn cấp.",
			},
			{
				headings: ["6. Xử lý khi bị vắt rừng bám, ong đốt và côn trùng cắn"],
				content:
					"Khi bị vắt cắn: không giật mạnh làm đứt đầu vắt gây nhiễm trùng; dùng móng tay, cạnh thẻ cứng đẩy nhẹ phần đầu bám (miệng hút) cho nhả ra hoặc chấm chút nước muối/cồn xung quanh. Rửa sạch vết cắn và băng gạc nhẹ vì chất chống đông của vắt khiến máu rỉ lâu hơn bình thường. " +
					"Khi bị ong đốt: di chuyển nhanh khỏi khu vực tổ ong; nếu còn ngòi ong trên da, gạt nhẹ bằng cạnh thẻ cứng (không dùng nhíp bóp túi nọc), rửa sạch và chườm mát giảm sưng. " +
					"Theo dõi sát dấu hiệu sốc phản vệ (khó thở, sưng môi/mắt, nổi mề đay toàn thân, chóng mặt): nếu xuất hiện, phải gọi cấp cứu ngay lập tức.",
			},
			{
				headings: ["7. Xử lý khi bị té ngã, đập đầu, gãy xương và chấn thương cột sống"],
				content:
					"Khi bị té ngã, đập đầu hoặc nghi ngờ gãy xương, chấn thương cột sống: " +
					"1) Đánh giá hiện trường an toàn, giữ nạn nhân nằm yên và KHÔNG di chuyển nếu nghi ngờ chấn thương cổ, lưng hoặc cột sống (trừ khi vị trí đang có nguy hiểm trực tiếp như sạt lở hay lũ quét). " +
					"2) Với chấn thương đầu hoặc chảy máu da đầu: đặt gạc sạch ấn nhẹ đều lên vết thương để cầm máu (không ấn mạnh nếu nghi ngờ lún sọ), giữ đầu và cổ thẳng trục, theo dõi sát ý thức. " +
					"3) Gọi cấp cứu (115) hoặc cứu hộ ngay nếu có dấu hiệu nguy hiểm sau va đập đầu: bất tỉnh dù chỉ vài giây, đau đầu dữ dội tăng dần, nôn ói nhiều lần, lú lẫn, nói khó, chảy máu/dịch từ tai mũi, co giật hoặc yếu tê tay chân. " +
					"4) Với nghi ngờ gãy xương tay chân: cố định chi ở tư thế hiện tại bằng nẹp mềm, không tự ý nắn chỉnh xương và kê đỡ nhẹ khi chờ hỗ trợ y tế.",
			},
			{
				headings: ["8. Sơ cứu bỏng và dị vật vào mắt ngoài trời"],
				content:
					"Khi bị bỏng nhiệt hoặc bỏng nước sôi: " +
					"1) Đưa nạn nhân ra khỏi nguồn nhiệt, làm mát ngay vùng bỏng dưới dòng nước sạch mát (không dùng nước đá) ít nhất 20 phút để giảm tổn thương mô sâu. " +
					"2) Nhẹ nhàng tháo nhẫn, đồng hồ, quần áo quanh vùng bỏng (không giật phần vải đã dính chặt vào da), che phủ lỏng bằng gạc sạch không dính. Không bôi kem đánh răng, dầu gió hay chọc vỡ bóng nước. " +
					"Khi có bụi hoặc dị vật vào mắt: không dụi mắt; rửa trôi nhẹ nhàng bằng nước sạch hoặc nước muối sinh lý từ góc mắt trong ra ngoài. Nếu có dị vật cắm sâu vào nhãn cầu hoặc bỏng hóa chất, che nhẹ mắt và đưa đi cấp cứu ngay.",
			},
		],
	},
	{
		filename: "phong-tranh-thien-tai-lu-quet-sat-lo-va-giong-set.pdf",
		metadata: {
			sourceTitle: "Phòng tránh thiên tai, giông sét, lũ quét và sạt lở đất vùng núi",
			publisher: "Ban Hướng dẫn An toàn Dã ngoại DiTrek",
			sourceUrl: "https://ditrek.vn/tai-lieu/phong-tranh-lu-quet-sat-lo-giong-set.pdf",
			classification: Classification.NATURAL_HAZARDS,
			locale: "vi",
			sourcePublishedAt: "2026-02-01",
			retrievedAt: "2026-06-01",
			licenseType: "CC BY-SA 4.0",
			licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
			permissionEvidence:
				"Tài liệu hướng dẫn phòng tránh thiên tai miền núi theo giấy phép mở CC BY-SA 4.0 cho cả trực tuyến và ngoại tuyến.",
			attribution: "Ban Hướng dẫn An toàn Dã ngoại DiTrek (CC BY-SA 4.0)",
		},
		chunks: [
			{
				headings: ["1. Nhận biết và ứng phó lũ quét, lũ ống khi vượt suối"],
				content:
					"Dấu hiệu sắp có lũ quét hoặc lũ ống: mưa lớn kéo dài ở thượng nguồn (kể cả nơi bạn đứng chưa mưa), nước suối đột ngột chuyển màu đục ngầu, mực nước dâng nhanh, cuốn theo nhiều cành cây rác mục và có tiếng ầm ầm từ phía đầu nguồn. " +
					"Cách ứng phó: " +
					"1) Lập tức rời khỏi lòng suối, khe cạn và di chuyển vuông góc lên sườn đồi cao, ổn định. " +
					"2) Tuyệt đối KHÔNG cố băng qua dòng suối chảy xiết khi nước ngập quá đầu gối hoặc nước đục không thấy đáy. " +
					"3) Nếu buộc phải vượt suối an toàn ở mực nước nông: tháo khóa đai hông và đai ngực ba lô để dễ thoát thân nếu trượt chân, mang giày bám nước, dùng gậy trekking dò đáy và đi chéo xuôi dòng.",
			},
			{
				headings: ["2. Nhận biết nguy cơ sạt lở đất và chọn nơi trú ẩn"],
				content:
					"Dấu hiệu cảnh báo sạt lở đất vùng núi: xuất hiện vết nứt mới trên sườn dốc hoặc mặt đường mòn, cây cối nghiêng bất thường, đất đá nhỏ lăn liên tục từ ta-luy dương, có tiếng rạn nứt hoặc tiếng rền dưới mặt đất sau mưa lớn kéo dài. " +
					"Cách xử lý: " +
					"1) Tránh xa chân vách đất dốc, bờ taluy cắt ngang đường và khe tụ thủy. " +
					"2) Di chuyển nhanh theo phương ngang ra khỏi hướng trượt của khối đất đá đến vùng đất cao có nền đá vững hoặc rừng cây rễ sâu ổn định. " +
					"3) Không quay lại khu vực vừa sạt lở vì các đợt trượt thứ cấp thường xảy ra ngay sau đó.",
			},
			{
				headings: ["3. Kỹ năng phòng tránh sét đánh khi trekking trên núi"],
				content:
					"Khi thấy mây dông đen kéo tới và nghe tiếng sấm (quy tắc 30/30: khoảng cách giữa chớp và sấm dưới 30 giây là vùng nguy hiểm): " +
					"1) Rời ngay đỉnh núi, sống núi trọc, khoảng đất trống rộng, mặt nước mở và tránh đứng dưới gốc cây cao đơn độc. " +
					"2) Di chuyển xuống khu vực thấp hơn có tán rừng cây thấp đồng đều; tránh xa các vật kim loại (gậy trekking, khung lều kim loại, dây cáp). " +
					"3) Nếu không có nơi trú ẩn kiên cố và cảm thấy tóc dựng đứng hoặc không khí tê rần: ngồi xổm khép hai chân sát nhau trên tấm lót cách nhiệt hoặc ba lô khô, cúi đầu che tai, hạn chế tối đa diện tích tiếp xúc mặt đất và tuyệt đối KHÔNG nằm bẹt xuống đất. Các thành viên nên tản ra cách nhau ít nhất 5–10 mét.",
			},
			{
				headings: ["4. Phát tín hiệu cầu cứu quốc tế và duy trì sinh tồn khi chờ cứu hộ"],
				content:
					"Tín hiệu cầu cứu quốc tế tiêu chuẩn dựa trên quy tắc số 3 (3 tín hiệu liên tiếp, dừng nghỉ rồi lặp lại): " +
					"1) Âm thanh: thổi 3 tiếng còi dài rõ ràng, nghỉ 1 phút rồi lặp lại (tiết kiệm sức hơn la hét và vang xa hơn nhiều). " +
					"2) Ánh sáng ban đêm: nháy đèn pin 3 lần liên tiếp hướng về khu vực tìm kiếm hoặc trực thăng. " +
					"3) Ban ngày: dùng gương tín hiệu hoặc vật phản quang, trải áo mưa / chăn sinh tồn màu sáng (cam, vàng, bạc) ở khoảng trống dễ nhìn từ trên cao. " +
					"Trong thời gian chờ cứu hộ, ưu tiên theo thứ tự: giữ nơi trú ẩn khô ráo chống hạ thân nhiệt → giữ đủ nước uống → tiết kiệm pin điện thoại (bật chế độ máy bay, chỉ bật lại khi kiểm tra sóng hoặc gửi tọa độ GPS).",
			},
		],
	},
	{
		filename: "huong-dan-xu-tri-su-co-khan-cap-va-dieu-phoi-doan-trekking.pdf",
		metadata: {
			sourceTitle: "Hướng dẫn xử trí sự cố khẩn cấp và điều phối đoàn trekking",
			publisher: "Ban Hướng dẫn An toàn Dã ngoại DiTrek",
			sourceUrl: "https://ditrek.vn/tai-lieu/huong-dan-xu-tri-su-co-va-dieu-phoi-doan.pdf",
			classification: Classification.FIRST_AID,
			locale: "vi",
			sourcePublishedAt: "2026-02-10",
			retrievedAt: "2026-06-01",
			licenseType: "CC BY-SA 4.0",
			licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
			permissionEvidence:
				"Tài liệu hướng dẫn xử trí sự cố khẩn cấp và điều phối đoàn dã ngoại phát hành theo giấy phép mở CC BY-SA 4.0 cho cả trực tuyến và ngoại tuyến.",
			attribution: "Ban Hướng dẫn An toàn Dã ngoại DiTrek (CC BY-SA 4.0)",
		},
		chunks: [
			{
				headings: ["Xử lý ngộ độc thực phẩm, nấm rừng và quả dại"],
				content:
					"Tuyệt đối không ăn nấm rừng, quả dại hoặc lá cây lạ không chắc chắn nguồn gốc. Khi nghi ngờ ngộ độc thực phẩm hoặc ăn nhầm nấm, quả lạ:\n" +
					"• Dừng ngay thức ăn, nước uống nghi ngờ và giữ lại một phần mẫu (hoặc chụp ảnh) để nhân viên y tế xác định độc tố.\n" +
					"• Nếu nạn nhân tỉnh táo và chỉ đau bụng nhẹ, buồn nôn hoặc tiêu chảy: cho nghỉ ngơi, uống từng ngụm nhỏ nước sạch hoặc dung dịch bù điện giải để tránh mất nước.\n" +
					"• Không tự ý gây nôn nếu nạn nhân lơ mơ, co giật hoặc nghi ngờ nuốt phải hóa chất ăn mòn.\n" +
					"• Gọi cấp cứu (115) hoặc đưa đi cơ sở y tế khẩn cấp ngay nếu ăn nhầm nấm rừng, nôn ói liên tục không giữ được nước, đi ngoài ra máu, sốt cao, lú lẫn, nhìn mờ hoặc khó thở.",
			},
			{
				headings: ["Sơ cứu đuối nước và ngạt nước khi qua suối, thác"],
				content:
					"Khi có người trượt chân đuối nước ở suối sâu hoặc thác:\n" +
					"• Ưu tiên an toàn người cứu: đứng trên bờ hoặc vị trí vững, ném dây, phao, ba lô kín khí hoặc đưa gậy dài để kéo nạn nhân vào bờ; tránh nhảy xuống vùng nước xoáy nếu không có thiết bị hỗ trợ.\n" +
					"• Đưa nạn nhân lên nơi khô phẳng, gọi cấp cứu (115) ngay và kiểm tra phản ứng cùng nhịp thở.\n" +
					"• Nếu nạn nhân không thở bình thường: lập tức thực hiện hồi sinh tim phổi (CPR), bắt đầu ép tim giữa ngực kết hợp thổi ngạt nếu đã được tập huấn; không dốc ngược nạn nhân chạy lòng vòng vì làm chậm cấp cứu.\n" +
					"• Nếu nạn nhân tự thở lại: đặt nằm nghiêng ở tư thế hồi phục, thay đồ ướt, ủ ấm chống hạ thân nhiệt và vẫn phải đưa đến cơ sở y tế kiểm tra vì nguy cơ biến chứng phổi muộn.",
			},
			{
				headings: ["Xử lý hóc dị vật và nghẹt thở"],
				content:
					"Khi có người bị hóc thức ăn hoặc dị vật đường thở:\n" +
					"• Nếu nạn nhân vẫn còn ho mạnh, nói hoặc thở được: động viên tiếp tục ho để tự đẩy dị vật ra ngoài, theo dõi sát và không dùng tay móc mù trong cổ họng.\n" +
					"• Nếu nạn nhân không ho ra tiếng, không nói được hoặc ôm cổ tím tái: gọi cấp cứu (115), đứng chếch phía sau, đỡ ngực cho nạn nhân cúi nhẹ về trước rồi vỗ dứt khoát 5 lần vào giữa hai xương bả vai bằng gốc bàn tay.\n" +
					"• Nếu dị vật chưa ra: thực hiện 5 lần ấn bụng (Heimlich) — vòng tay từ phía sau, đặt nắm tay ngay trên rốn dưới mũi ức, dùng tay kia bọc ngoài kéo mạnh hướng vào trong và lên trên; lặp lại luân phiên 5 lần vỗ lưng và 5 lần ấn bụng.\n" +
					"• Nếu nạn nhân bất tỉnh: đặt nằm ngửa trên nền phẳng, gọi 115 ngay và bắt đầu ép tim ngoài lồng ngực (CPR).",
			},
			{
				headings: ["Sơ cứu người bất tỉnh, ngừng thở và tư thế hồi phục"],
				content:
					"Khi phát hiện người gục ngã hoặc bất tỉnh trên đường đi:\n" +
					"• Kiểm tra an toàn xung quanh trước khi tiếp cận, sau đó vỗ nhẹ vai và gọi lớn để đánh giá phản ứng.\n" +
					"• Nếu không phản ứng: hô hoán người xung quanh hỗ trợ và gọi cấp cứu (115) ngay lập tức, đồng thời mở thông đường thở (ngửa nhẹ đầu, nâng cằm) và quan sát lồng ngực tối đa 10 giây để kiểm tra nhịp thở bình thường.\n" +
					"• Nếu còn thở bình thường: đặt nạn nhân nằm nghiêng ở tư thế hồi phục (đầu hơi ngửa giữ đường thở thông thoáng), giữ ấm và theo dõi liên tục cho đến khi có hỗ trợ y tế.\n" +
					"• Nếu không thở hoặc chỉ thở ngáp cá: đặt hai tay chồng lên giữa xương ức, ép tim sâu 5–6 cm với tốc độ 100–120 lần/phút, duy trì liên tục đến khi có nhân viên y tế hoặc nạn nhân có dấu hiệu sống rõ ràng; sử dụng máy khử rung tim tự động (AED) ngay nếu có.",
			},
			{
				headings: ["Xử trí hạ đường huyết, lên cơn hen, co giật và dị ứng nặng"],
				content:
					"Hướng dẫn xử trí ban đầu các tình huống bệnh lý hay gặp khi đi bộ đường dài:\n" +
					"• Hạ đường huyết (run tay, vã mồ hôi lạnh, đói lả, choáng váng): nếu nạn nhân tỉnh táo hoàn toàn, cho ngồi nghỉ và dùng ngay đồ ngọt hấp thu nhanh (kẹo ngọt, nước đường, nước trái cây), theo dõi 10–15 phút; nếu lơ mơ hoặc ngất, không đổ đồ ăn uống vào miệng và gọi 115 ngay.\n" +
					"• Lên cơn hen suyễn: dừng di chuyển, giữ nạn nhân ngồi thẳng hơi cúi nhẹ, nới lỏng cổ áo và ba lô, hỗ trợ dùng bình xịt cắt cơn cá nhân của chính họ nếu có; gọi 115 nếu khó thở không giảm hoặc nói không trọn câu.\n" +
					"• Co giật: giữ bình tĩnh, dọn vật cứng/sắc xung quanh, kê vật mềm dưới đầu và theo dõi thời gian cơn giật; tuyệt đối không giữ chặt tay chân hay nhét bất cứ vật gì vào miệng. Khi hết co giật, đặt nạn nhân nằm nghiêng an toàn và gọi cấp cứu nếu cơn kéo dài trên 5 phút hoặc tái diễn.\n" +
					"• Sốc phản vệ / dị ứng nặng (khó thở, khò khè, sưng môi lưỡi, nổi mề đay lan nhanh, chóng mặt tụt huyết áp): gọi 115 khẩn cấp, đặt nạn nhân nằm ngửa nâng nhẹ chân (hoặc ngồi nửa nằm nếu khó thở) và hỗ trợ dùng bút tiêm cá nhân nếu họ mang theo.",
			},
			{
				headings: ["Ứng phó khi gặp thú rừng và động vật hoang dã"],
				content:
					"Để giảm rủi ro khi gặp động vật hoang dã (lợn rừng, khỉ, chó hoang, rắn hoặc thú lớn) trong rừng:\n" +
					"• Giữ khoảng cách an toàn, giữ bình tĩnh, không la hét hoảng loạn, không ném đá chọc phá và tuyệt đối không lại gần chụp ảnh hay cho thú ăn.\n" +
					"• Không quay lưng bỏ chạy đột ngột vì dễ kích thích bản năng rượt đuổi; hãy đứng thẳng, giữ nhóm sát nhau và lùi chậm về hướng an toàn trong khi vẫn quan sát con vật.\n" +
					"• Khi di chuyển qua khu vực rậm rạp, đi theo nhóm và tạo tiếng nói chuyện hoặc tiếng gậy đều nhẹ để động vật nhận biết từ xa và chủ động tránh.\n" +
					"• Khi cắm trại qua đêm, bọc kín toàn bộ thức ăn, rác sinh hoạt và đồ có mùi mạnh trong túi kín để xa khu lều ngủ; không dựng lều cắt ngang đường mòn thú đi xuống suối.",
			},
			{
				headings: ["Dựng trú ẩn khẩn cấp và nhóm lửa giữ ấm khi kẹt qua đêm"],
				content:
					"Nếu buộc phải dừng lại qua đêm ngoài kế hoạch do trời tối, thời tiết xấu hoặc chờ cứu hộ:\n" +
					"• Chọn vị trí trú ẩn trước khi trời tối hẳn: nền đất cao ráo, kín gió, cách xa lòng suối ít nhất 50 m và tránh dưới cây mục, vách đá dễ sạt lở.\n" +
					"• Ưu tiên giữ ấm và cách nhiệt mặt đất trước: trải tấm lót cách nhiệt, ba lô rỗng, áo mưa hoặc lớp lá khô dày dưới lưng; dùng áo mưa bộ/tấm bạt căng mái che gió và sương đêm.\n" +
					"• Nếu cần nhóm lửa giữ ấm và điều kiện an toàn cho phép: dọn sạch lá khô, cỏ và rễ cây trong bán kính ít nhất 2 m quanh bếp, xếp vòng đá chắn gió, chỉ giữ lửa nhỏ có người trông coi và tuyệt đối không đốt lửa trong lều kín (nguy cơ ngộ độc khí CO).\n" +
					"• Trước khi ngủ hoặc rời đi, đổ nước và trộn đất ẩm dập tắt hoàn toàn tàn lửa, kiểm tra bằng mu bàn tay không còn hơi nóng để phòng cháy rừng.",
			},
			{
				headings: ["Điều phối đoàn và hỗ trợ nạn nhân khi có sự cố cho Porter"],
				content:
					"Quy trình điều phối an toàn dành cho Porter và trưởng đoàn khi có thành viên gặp chấn thương, kiệt sức hoặc thời tiết chuyển xấu:\n" +
					"• Dừng toàn bộ đoàn tại vị trí an toàn, điểm danh đủ số lượng thành viên và đánh giá nhanh tình trạng nạn nhân cùng điều kiện thời tiết, ánh sáng còn lại.\n" +
					"• Tuyệt đối không để nạn nhân ở lại một mình và không cử một người đi lẻ: phân công ít nhất 1–2 người (có bộ sơ cứu, nước, áo ấm, còi) ở lại chăm sóc nạn nhân, và ít nhất 2 người khỏe mạnh mang theo tọa độ GPS, thời điểm xảy ra, tình trạng thương tích cùng vị trí mốc đường mòn gần nhất đi tìm sóng hoặc liên hệ lực lượng cứu hộ.\n" +
					"• Đánh dấu rõ vị trí dừng bằng áo mưa màu sáng, băng phản quang hoặc gậy xếp chữ X ở lối rẽ gần nhất để đội cứu hộ dễ nhận diện.\n" +
					"• Khi gặp sương mù dày, mưa lớn hoặc trời sắp tối: thu gọn đội hình đi sát nhau trong tầm nhìn, đặt người dẫn đường đi đầu kiểm soát nhịp bước và người chốt đoàn đi cuối bảo đảm không ai bị tụt lại; chủ động quyết định quay đầu sớm khi rủi ro tăng cao.",
			},
		],
	},
];

function survivalConfigHash(configuration: ReturnType<typeof chunkConfiguration>): string {
	const identity = {
		...(configuration.verification_revision !== undefined
			? { verification_revision: configuration.verification_revision }
			: {}),
		pipeline_version: configuration.pipeline_version,
		embedding_model: configuration.embedding_model,
		embedding_revision: configuration.embedding_revision,
		embedding_dimensions: configuration.embedding_dimensions,
		max_tokens: configuration.max_tokens,
	};
	return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

function deterministicSurvivalEmbedding(
	seedText: string,
	dimensions = EMBEDDING_DIMENSIONS
): number[] {
	const raw: number[] = [];
	let counter = 0;
	while (raw.length < dimensions) {
		const digestBytes = createHash("sha256").update(seedText).update(`:${counter++}`).digest();
		for (let i = 0; i + 1 < digestBytes.length && raw.length < dimensions; i += 2) {
			const uint16 = digestBytes.readUInt16BE(i);
			raw.push((uint16 / 65535) * 2 - 1);
		}
	}
	const norm = Math.hypot(...raw) || 1;
	return raw.map((value) => Number((value / norm).toFixed(6)));
}

async function fetchSurvivalPassageEmbeddings(
	passages: string[],
	configuration: ReturnType<typeof chunkConfiguration>
): Promise<number[][] | null> {
	const baseUrl = process.env.KNOWLEDGE_SERVICE_URL || "http://localhost:8001";
	const token = process.env.KNOWLEDGE_SERVICE_TOKEN;
	if (!token) return null;
	try {
		const response = await fetch(`${baseUrl}/passage-embeddings`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-CTMS-Knowledge-Token": token,
			},
			body: JSON.stringify({ configuration, passages }),
			signal: AbortSignal.timeout(30_000),
		});
		if (!response.ok) return null;
		const json = (await response.json()) as { embeddings?: unknown };
		if (
			Array.isArray(json.embeddings) &&
			json.embeddings.length === passages.length &&
			json.embeddings.every(
				(vec) =>
					Array.isArray(vec) &&
					vec.length === EMBEDDING_DIMENSIONS &&
					vec.every((v) => typeof v === "number" && Number.isFinite(v))
			)
		) {
			return json.embeddings as number[][];
		}
	} catch {
		// Fall back to deterministic unit vectors when ingestion service is offline.
	}
	return null;
}

async function buildMinimalSurvivalPdf(title: string, pageCount: number): Promise<Buffer> {
	const pdf = await PDFDocument.create();
	const font = await pdf.embedFont(StandardFonts.Helvetica);
	const safeAsciiTitle = title
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.replace(/đ/g, "d")
		.replace(/Đ/g, "D")
		.replace(/[^\x20-\x7e]/g, " ");
	for (let i = 0; i < pageCount; i++) {
		const page = pdf.addPage([595, 842]);
		page.drawText(`${safeAsciiTitle} - Page ${i + 1}`, {
			x: 50,
			y: 780,
			size: 12,
			font,
		});
	}
	return Buffer.from(await pdf.save());
}

function estimateSurvivalTokenCount(text: string): number {
	const words = text.trim().split(/\s+/).filter(Boolean).length;
	return Math.max(10, Math.min(MAX_TOKENS - 20, Math.ceil(words * 1.4)));
}

export async function seedSurvivalKnowledge(ds: DataSource = dataSource): Promise<void> {
	if (!ds.isInitialized) {
		await ds.initialize();
	}

	const storageRoot = resolve(
		process.env.SURVIVAL_DOCUMENT_STORAGE_ROOT ?? ".private-survival-documents"
	);
	await mkdir(storageRoot, { recursive: true });

	const [admin]: Array<{ id: string }> = await ds.query(
		`SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1`
	);
	if (!admin) {
		throw new Error("Không tìm thấy tài khoản admin trong DB. Hãy chạy seed người dùng trước.");
	}

	const configuration = chunkConfiguration();
	const cfgHash = survivalConfigHash(configuration);
	const now = new Date().toISOString();

	const rights: SourceRights = {
		rightsReviewStatus: RightsStatus.PERMITTED,
		sourceReviewConfirmed: true,
		internalRagUseAllowed: true,
		offlineRedistributionAllowed: true,
		offlineTextRedistributionAllowed: true,
		translationAllowed: true,
		medicalContentReviewStatus: MedicalStatus.APPROVED,
		evidence:
			"Đã rà soát bản quyền mở CC BY-SA 4.0 và xác minh nội dung an toàn sinh tồn cho chế độ trực tuyến và ngoại tuyến.",
	};

	let insertedDocs = 0;
	let insertedChunks = 0;

	for (const doc of SURVIVAL_KNOWLEDGE_SEED_DOCUMENTS) {
		const existing: Array<{ id: string }> = await ds.query(
			`SELECT d.id FROM survival_documents d
			 JOIN survival_document_versions v ON v.id = d.current_published_version_id
			 WHERE v.metadata->>'sourceTitle' = $1 LIMIT 1`,
			[doc.metadata.sourceTitle]
		);

		if (existing.length > 0) {
			console.info(`[seed:survival-knowledge] Đã tồn tại: ${doc.metadata.sourceTitle}`);
			continue;
		}

		const pdfBytes = await buildMinimalSurvivalPdf(doc.metadata.sourceTitle, doc.chunks.length);
		const checksum = createHash("sha256").update(pdfBytes).digest("hex");
		const fileRef = randomUUID();
		await writeFile(resolve(storageRoot, fileRef), pdfBytes);

		const documentId = randomUUID();
		const versionId = randomUUID();
		const chunkSetId = randomUUID();

		const passages = doc.chunks.map(
			(chunk) =>
				`passage: ${doc.metadata.sourceTitle}\n${chunk.headings.join(" > ")}\n${chunk.content}`
		);
		const realEmbeddings = await fetchSurvivalPassageEmbeddings(passages, configuration);
		const embeddings =
			realEmbeddings ?? passages.map((passage) => deterministicSurvivalEmbedding(passage));

		const qualityReport = {
			status: "PASSED",
			issues: [],
			page_count: doc.chunks.length,
			integrity: {
				revision: 0,
				complete: true,
				regions: [],
			},
		};

		await ds.transaction(async (manager) => {
			await manager.query(
				`INSERT INTO survival_document_uploads(file_ref, created_at)
				 VALUES($1, $2)`,
				[fileRef, now]
			);

			await manager.query(
				`INSERT INTO survival_documents(id, revision, version_count, current_published_version_id, created_by, created_at, updated_at)
				 VALUES($1, 1, 1, NULL, $2, $3, $3)`,
				[documentId, admin.id, now]
			);

			await manager.query(
				`INSERT INTO survival_document_versions(
					id, document_id, version_number, revision, status, metadata, rights,
					file_ref, original_filename, checksum, size, content_type,
					created_by, created_at, reviewed_by, reviewed_at,
					published_by, published_at, processing_approved_at,
					knowledge_revision, preparation_confirmed_by, preparation_confirmed_at
				) VALUES (
					$1, $2, 1, 1, $3, $4::jsonb, $5::jsonb,
					$6, $7, $8, $9, 'application/pdf',
					$10, $11, $10, $11,
					$10, $11, $11,
					1, $10, $11
				)`,
				[
					versionId,
					documentId,
					DocumentStatus.PUBLISHED,
					JSON.stringify(doc.metadata),
					JSON.stringify(rights),
					fileRef,
					doc.filename,
					checksum,
					pdfBytes.length,
					admin.id,
					now,
				]
			);

			await manager.query(
				"UPDATE survival_document_uploads SET version_id = $2 WHERE file_ref = $1",
				[fileRef, versionId]
			);

			await manager.query(
				"UPDATE survival_documents SET current_published_version_id = $2, updated_at = $3 WHERE id = $1",
				[documentId, versionId, now]
			);

			await manager.query(
				`INSERT INTO knowledge_chunk_sets(
					id, document_id, document_version_id, source_version, checksum, locale,
					configuration, config_hash, status, attempts, next_attempt_at,
					quality_report, chunk_count, created_at, completed_at,
					retryable_failure, recovery_round, input_revision, source_title
				) VALUES (
					$1, $2, $3, 1, $4, $5,
					$6::jsonb, $7, $8, 1, $9,
					$10::jsonb, $11, $9, $9,
					false, 0, 1, $12
				)`,
				[
					chunkSetId,
					documentId,
					versionId,
					checksum,
					doc.metadata.locale,
					JSON.stringify(configuration),
					cfgHash,
					ChunkSetStatus.READY,
					now,
					JSON.stringify(qualityReport),
					doc.chunks.length,
					doc.metadata.sourceTitle,
				]
			);

			for (let index = 0; index < doc.chunks.length; index++) {
				const chunk = doc.chunks[index];
				const chunkId = randomUUID();
				const metadata = {
					headings: chunk.headings,
					locations: [
						{
							page: index + 1,
							item_ref: `#/texts/${index}`,
							bbox: { l: 50, t: 740, r: 545, b: 120, coord_origin: "BOTTOMLEFT" },
						},
					],
					token_count: estimateSurvivalTokenCount(chunk.content),
					source_title: doc.metadata.sourceTitle,
				};
				await manager.query(
					`INSERT INTO knowledge_chunks(
						id, chunk_set_id, document_version_id, source_version, locale,
						chunk_index, content, embedding_text, metadata, embedding
					) VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8::jsonb, $9::float8[])`,
					[
						chunkId,
						chunkSetId,
						versionId,
						doc.metadata.locale,
						index,
						chunk.content,
						passages[index],
						JSON.stringify(metadata),
						embeddings[index],
					]
				);
			}

			await manager.query(
				`INSERT INTO knowledge_chunk_publications(document_id, chunk_set_id)
				 VALUES($1, $2)
				 ON CONFLICT (document_id) DO UPDATE SET chunk_set_id = excluded.chunk_set_id`,
				[documentId, chunkSetId]
			);
		});

		insertedDocs++;
		insertedChunks += doc.chunks.length;
		console.info(
			`[seed:survival-knowledge] Đã seed "${doc.metadata.sourceTitle}" (${doc.chunks.length} chunks, ${
				realEmbeddings ? "real e5 embeddings" : "deterministic normalized embeddings"
			})`
		);
	}

	console.info(
		`[seed:survival-knowledge] Hoàn tất: +${insertedDocs} tài liệu, +${insertedChunks} chunks.`
	);
}

// ---------------------------------------------------------------------------
// Thresholds compared with the AI opinion (Admin › Quản lý thời tiết)
// ---------------------------------------------------------------------------

type WeatherRuleValues = Omit<
	WeatherRiskRule,
	"id" | "version" | "isActive" | "createdBy" | "creator" | "createdAt"
>;

/**
 * The version the Admin prepares after reading the disagreements below. It is stored inactive, so
 * activating it stays the Admin's own step.
 */
export const WEATHER_AI_REVIEW_PROPOSED_RULE: WeatherRuleValues = {
	rainfallYellowThreshold: 15,
	rainfallRedThreshold: 60,
	windYellowThreshold: 35,
	windRedThreshold: 60,
	tempLowYellow: 10,
	tempLowRed: 0,
	tempHighYellow: 38,
	tempHighRed: 42,
	visibilityYellowThreshold: 5000,
	visibilityRedThreshold: 1500,
	thunderstormYellow: true,
	thunderstormRed: true,
	rainfallWeight: 0.25,
	windWeight: 0.3,
	temperatureWeight: 0.15,
	visibilityWeight: 0.15,
	thunderstormWeight: 0.15,
	greenMaxScore: 0.5,
	yellowMaxScore: 1,
};

/**
 * Readings on which the default thresholds and the AI disagree. The threshold level is never
 * written here: it is scored by the product's own formula when seeding.
 */
export const WEATHER_AI_REVIEW_CASES = [
	{
		key: "summit-wind",
		title: "Núi Chúa – Đón gió mùa trên đỉnh",
		routeName: "Cung đường đỉnh Núi Chúa – Bà Nà",
		startsInDays: 6,
		reading: {
			rainfallMm: 3,
			windKph: 65,
			temperatureC: 9,
			visibilityM: 1500,
			thunderstorm: false,
		},
		aiLevel: RiskLevel.RED,
		aiConfidence: 0.82,
		aiReason:
			"Gió 65 km/h trên đỉnh trống kèm 9°C dễ gây hạ thân nhiệt, tầm nhìn 1,5 km dễ lạc đường. Từng chỉ số chưa quá cao nhưng cộng lại rất nguy hiểm.",
	},
	{
		key: "pass-thunderstorm",
		title: "Hải Vân – Qua sườn đèo ngắm vịnh",
		routeName: "Chinh phục đèo Hải Vân",
		startsInDays: 7,
		reading: {
			rainfallMm: 18,
			windKph: 62,
			temperatureC: 22,
			visibilityM: 6000,
			thunderstorm: true,
		},
		aiLevel: RiskLevel.RED,
		aiConfidence: 0.88,
		aiReason:
			"Có dông cùng gió 62 km/h trên sườn đèo trống, nguy cơ sét đánh và cây gãy đổ cao. Không nên đi trong khung giờ này.",
	},
	{
		key: "short-shower",
		title: "Suối Lương – Men theo dòng nước",
		routeName: "Đường mòn ven suối Lương",
		startsInDays: 8,
		reading: {
			rainfallMm: 52,
			windKph: 12,
			temperatureC: 27,
			visibilityM: 9000,
			thunderstorm: false,
		},
		aiLevel: RiskLevel.GREEN,
		aiConfidence: 0.71,
		aiReason:
			"Chỉ có một giờ mưa rào, gió nhẹ, không dông và tầm nhìn tốt. Đoàn có thể trú mưa rồi đi tiếp, nên mang áo mưa và giày chống trượt.",
	},
	{
		key: "breezy-coast",
		title: "Sơn Trà – Thong dong rừng ven biển",
		routeName: "Khám phá bán đảo Sơn Trà",
		startsInDays: 9,
		reading: {
			rainfallMm: 13,
			windKph: 41,
			temperatureC: 26,
			visibilityM: 12000,
			thunderstorm: false,
		},
		aiLevel: RiskLevel.GREEN,
		aiConfidence: 0.76,
		aiReason:
			"Mưa và gió chỉ vừa chạm mốc cảnh báo, trời ấm, tầm nhìn xa và không dông. Đường rừng có cây chắn gió nên đi bình thường.",
	},
];

/**
 * Upcoming Trips of host@ctms.local whose official level and AI opinion disagree, plus a new
 * threshold version for the Admin to review. Never resets data. A repeated run keeps Trips that
 * are still upcoming and anything the Admin marked as seen, adds a forecast when a live one has
 * replaced it, and adds a new Trip once the previous one has started. The AI opinions are prepared
 * data, not the output of a live scan.
 */
export async function seedWeatherAiReview(ds: DataSource = dataSource): Promise<void> {
	if (process.env.NODE_ENV === "production") {
		throw new Error("[seed:weather-ai-review] Refusing to run in production.");
	}
	if (!ds.isInitialized) await ds.initialize();
	await ds.transaction(async (manager) => {
		const accounts: Array<{ id: string; email: string }> = await manager.query(
			`SELECT "id", "email" FROM "users" WHERE "email" IN ('admin@ctms.local', 'host@ctms.local')`
		);
		const adminId = accounts.find((account) => account.email === "admin@ctms.local")?.id;
		const hostId = accounts.find((account) => account.email === "host@ctms.local")?.id;
		const rules = manager.getRepository(WeatherRiskRule);
		const activeRule = await rules.findOne({
			where: { isActive: true },
			order: { version: "DESC" },
		});
		const routes: Array<{ id: string; name: string }> = await manager.query(
			`SELECT "id", "name" FROM "trekking_routes"
			 WHERE "host_id" = $1 AND "status" = 'active' ORDER BY "created_at", "id"`,
			[hostId ?? null]
		);
		if (!adminId || !hostId || !activeRule || routes.length === 0) {
			throw new Error(
				"[seed:weather-ai-review] Cần tài khoản admin, host, một bộ ngưỡng đang áp dụng và tuyến đường của host."
			);
		}

		if (!(await rules.findOneBy({ ...WEATHER_AI_REVIEW_PROPOSED_RULE }))) {
			const latest = await rules.findOne({ where: {}, order: { version: "DESC" } });
			const saved = await rules.save(
				rules.create({
					...WEATHER_AI_REVIEW_PROPOSED_RULE,
					version: (latest?.version ?? 0) + 1,
					isActive: false,
					createdBy: adminId,
				})
			);
			console.log(`[seed:weather-ai-review] Thêm ngưỡng v${saved.version}, chưa kích hoạt.`);
		}

		for (const item of WEATHER_AI_REVIEW_CASES) {
			const { compositeScore, criteriaScores, riskLevel } = scoreWeatherReading(
				item.reading,
				activeRule
			);
			if (riskLevel === item.aiLevel) {
				console.log(
					`[seed:weather-ai-review] Bỏ qua "${item.title}": ngưỡng v${activeRule.version} đang áp dụng đã cho kết quả giống AI.`
				);
				continue;
			}
			const [existing]: Array<{
				id: string;
				routeId: string;
				startsAt: Date;
				endsAt: Date;
				seeded: boolean | null;
			}> = await manager.query(
				`SELECT t."id", t."route_id" AS "routeId", t."starts_at" AS "startsAt", t."ends_at" AS "endsAt",
				        (SELECT f."ai_reason" = $2 FROM "trip_weather_forecasts" f WHERE f."trip_id" = t."id"
				         ORDER BY f."created_at" DESC, f."id" DESC LIMIT 1) AS "seeded"
				 FROM "trips" t
				 WHERE t."itinerary"->>'seedFixture' = 'weather-ai-review' AND t."itinerary"->>'key' = $1
				   AND t."starts_at" > now()
				 ORDER BY t."starts_at" DESC LIMIT 1`,
				[item.key, item.aiReason]
			);
			if (existing?.seeded) continue;
			const trip =
				existing ??
				(
					await manager.query(
						`INSERT INTO "trips" (
							host_id, route_id, title, description, trip_type, duration_nights, starts_at, ends_at,
							meeting_point, booking_deadline, capacity_min, capacity_max, seats_taken,
							price_per_person, status, itinerary
						)
						SELECT $1, route."id", $3,
							'Đi bộ trong ngày cùng người dẫn đoàn địa phương, phù hợp với nhóm bạn và gia đình.',
							'day_trip', 0, day.start, day.start + interval '9 hours',
							ST_StartPoint(route."route_geom"::geometry)::geography, day.start - interval '1 day',
							1, 12, 0, 450000, 'published',
							jsonb_build_object('seedFixture', 'weather-ai-review', 'key', $5::text)
						FROM "trekking_routes" route,
							(SELECT ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + $4::int + time '06:00')
								AT TIME ZONE 'Asia/Ho_Chi_Minh' AS start) day
						WHERE route."id" = $2
						RETURNING "id", "route_id" AS "routeId", "starts_at" AS "startsAt", "ends_at" AS "endsAt"`,
						[
							hostId,
							(routes.find((route) => route.name === item.routeName) ?? routes[0]).id,
							item.title,
							item.startsInDays,
							item.key,
						]
					)
				)[0];
			// Worst hours fall in the early afternoon of the Trip day.
			const worstAt = new Date(trip.startsAt.getTime() + 7 * 3_600_000).toISOString();
			await manager.query(
				`INSERT INTO "trip_weather_forecasts" (
					trip_id, route_id, status, trip_starts_at, trip_ends_at, forecast_from, forecast_to,
					worst_reading, rule_version_id, risk_level, composite_score, criteria_scores, created_by,
					created_at, checked_at, ai_risk_level, ai_reason, ai_confidence, ai_model,
					ai_reviewed_at, ai_review_attempts
				) VALUES (
					$1, $2, 'available', $3, $4, $3, $4, $5::jsonb, $6, $7, $8, $9::jsonb, $10,
					now(), now(), $11, $12, $13, 'gemini-3.1-flash-lite', now(), 1
				)`,
				[
					trip.id,
					trip.routeId,
					trip.startsAt,
					trip.endsAt,
					JSON.stringify({
						...item.reading,
						hoursCovered: 9,
						rainfallAt: worstAt,
						windAt: worstAt,
						temperatureAt: worstAt,
						visibilityAt: worstAt,
						thunderstormAt: item.reading.thunderstorm ? worstAt : null,
					}),
					activeRule.id,
					riskLevel,
					compositeScore,
					JSON.stringify(criteriaScores),
					hostId,
					item.aiLevel,
					item.aiReason,
					item.aiConfidence,
				]
			);
			console.log(
				`[seed:weather-ai-review] "${item.title}": theo ngưỡng ${riskLevel}, AI ${item.aiLevel}.`
			);
		}
	});
	console.log(
		"[seed:weather-ai-review] Xong. Mở Admin › Quản lý thời tiết › Cần xem lại ngưỡng và Cấu hình ngưỡng."
	);
}

if (require.main === module) {
	runMasterSeed()
		.then(() => {
			process.exit(0);
		})
		.catch((error) => {
			console.error("[master-seed] Failed:", error);
			process.exit(1);
		});
}
