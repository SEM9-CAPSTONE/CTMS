import {
	BadRequestException,
	ConflictException,
	Injectable,
	Logger,
	NotFoundException,
} from "@nestjs/common";
// biome-ignore lint/style/useImportType: NestJS constructor injection requires runtime metadata
import { DataSource, type EntityManager } from "typeorm";
import { AuditLog } from "../auth/entities/audit-log.entity";
import { ContentReport } from "../content-reports/entities/content-report.entity";
import { Booking } from "../profiles/entities/booking.entity";
import { validateAccountHolderNameMatch } from "../profiles/utils/vietnamese-name.util";
import { Trip, TripStatus } from "../trips/entities/trip.entity";
import { deductOutstandingWeatherPenalties } from "../trips/weather-decisions/host-weather-penalty.ledger";
import { User } from "../users/entities/user.entity";
import { minorToMoney, moneyToMinor } from "./cancellation-policy";
import type { AdminSettlementQueryDto } from "./dto/admin-settlement-query.dto";
import type {
	AdjustmentQueryDto,
	FinancialAdjustmentResponseDto,
	ReconciliationBookingsQueryDto,
	ResolveAdjustmentDto,
} from "./dto/financial-adjustment.dto";
import type {
	ConfirmHostPayoutDto,
	HostWalletResponseDto,
	RejectHostPayoutDto,
	RequestHostPayoutDto,
} from "./dto/host-payout.dto";
import type { ReconcileFinancialExceptionDto } from "./dto/reconcile-financial-exception.dto";
import type {
	SettlementResponseDto,
	TripSettlementEvaluationDto,
} from "./dto/trip-settlement-evaluation.dto";
import {
	FinancialAdjustment,
	FinancialAdjustmentStatus,
} from "./entities/financial-adjustment.entity";
import { HostWallet } from "./entities/host-wallet.entity";
import { Payment, PaymentStatus, PaymentType, RefundReviewStatus } from "./entities/payment.entity";
import { Payout, PayoutStatus } from "./entities/payout.entity";
import { Settlement } from "./entities/settlement.entity";
import { WalletTransaction, WalletTransactionType } from "./entities/wallet-transaction.entity";
// biome-ignore lint/style/useImportType: NestJS constructor injection requires runtime metadata
import { PaymentsRepository } from "./payments.repository";
import { evaluateSettlementBlockers } from "./refund-policy";

import { recordApprovedRefundAdjustment } from "./approved-refund.ledger";
import { PLATFORM_COMMISSION_RATE, splitPlatformCommission } from "./platform-commission";

const HOLD_PERIOD_HOURS = 72;
const COMPLAINT_WINDOW_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;
const SETTLEMENT_BATCH_SIZE = 50;
const ENSURE_HOST_WALLET_SQL =
	'INSERT INTO "host_wallets" ("host_id", "balance") VALUES ($1, 0) ON CONFLICT ("host_id") DO NOTHING';

function settlementCompletedAt(trip: Trip): Date {
	return trip.actualEndedAt ?? trip.endsAt ?? trip.updatedAt;
}

@Injectable()
export class SettlementsService {
	private readonly logger = new Logger(SettlementsService.name);

	constructor(
		private readonly dataSource: DataSource,
		private readonly paymentsRepository: PaymentsRepository
	) {}

	/**
	 * Evaluates settlement eligibility, 72h hold condition, 24h complaint window,
	 * blocking refund claims, and calculates Platform Fee snapshot (PB AC-1 to PB AC-7).
	 */
	async evaluateTripSettlement(tripId: string): Promise<TripSettlementEvaluationDto> {
		const trip = await this.dataSource.getRepository(Trip).findOne({
			where: { id: tripId },
			relations: { host: true },
		});
		if (!trip) {
			throw new NotFoundException("Trip not found");
		}

		const settlement = await this.dataSource.getRepository(Settlement).findOne({
			where: { tripId },
		});
		const isSettled = Boolean(settlement);

		const completedAt = settlementCompletedAt(trip);
		const now = new Date();
		const isCompleted = trip.status === TripStatus.COMPLETED;

		const hoursSinceCompleted = completedAt
			? Number(((now.getTime() - new Date(completedAt).getTime()) / HOUR_MS).toFixed(1))
			: null;

		const isHoldPeriodSatisfied = Boolean(
			isCompleted &&
				completedAt &&
				now.getTime() >= new Date(completedAt).getTime() + HOLD_PERIOD_HOURS * HOUR_MS
		);

		const isComplaintWindowSatisfied = Boolean(
			isCompleted &&
				completedAt &&
				now.getTime() >= new Date(completedAt).getTime() + COMPLAINT_WINDOW_HOURS * HOUR_MS
		);

		const payments = await this.paymentsRepository.findPaymentsByTripId(tripId);

		const contentReports = await this.dataSource.getRepository(ContentReport).find({
			where: { targetId: tripId },
		});
		const externalClaims = contentReports.map((c) => ({ id: c.id, status: c.status }));

		const blockerResult = evaluateSettlementBlockers(payments, externalClaims);

		const blockingReasons: string[] = [...blockerResult.blockingReasons];
		if (!isCompleted) {
			blockingReasons.push("Trip is not completed (PB AC-1)");
		}
		if (isCompleted && !isHoldPeriodSatisfied) {
			blockingReasons.push(
				`72-hour hold period has not elapsed yet (completed ${hoursSinceCompleted ?? 0}h ago) (PB AC-2)`
			);
		}
		if (isCompleted && !isComplaintWindowSatisfied) {
			blockingReasons.push("24-hour camper complaint window has not ended yet (PB AC-3)");
		}

		const isBlocked = blockerResult.isBlocked;
		const isEligible =
			isCompleted &&
			isHoldPeriodSatisfied &&
			isComplaintWindowSatisfied &&
			!isBlocked &&
			!isSettled;

		const settlementBase = blockerResult.settlementBase;
		const { feeMinor, netMinor } = splitPlatformCommission(moneyToMinor(settlementBase));

		return {
			tripId: trip.id,
			tripTitle: trip.title,
			hostId: trip.hostId,
			hostName: trip.host?.fullName || "Host",
			tripStatus: trip.status,
			completedAt: completedAt ? new Date(completedAt) : null,
			hoursSinceCompleted,
			isCompleted,
			isHoldPeriodSatisfied,
			isComplaintWindowSatisfied,
			isBlocked,
			blockingReasons,
			isEligible,
			isSettled,
			settledAt: settlement?.settledAt ?? null,
			totalCharges: blockerResult.totalCharges,
			totalSucceededRefunds: blockerResult.totalSucceededRefunds,
			settlementBase,
			commissionRate: settlement?.commissionRate ?? PLATFORM_COMMISSION_RATE,
			platformFee: settlement?.platformFee ?? minorToMoney(feeMinor),
			hostNetAmount: settlement?.netAmount ?? minorToMoney(netMinor),
		};
	}

	async settleDueTrips(): Promise<void> {
		const completedBy = new Date(Date.now() - HOLD_PERIOD_HOURS * HOUR_MS);
		let afterId: string | null = null;
		for (;;) {
			const candidates: { id: string }[] = await this.dataSource.query(
				`SELECT trip."id" FROM "trips" trip
				 WHERE trip."status" = $1
				   AND COALESCE(trip."actual_ended_at", trip."ends_at", trip."updated_at") <= $2
				   AND ($3::uuid IS NULL OR trip."id" > $3)
				   AND NOT EXISTS (SELECT 1 FROM "settlements" s WHERE s."trip_id" = trip."id")
				 ORDER BY trip."id" LIMIT $4`,
				[TripStatus.COMPLETED, completedBy, afterId, SETTLEMENT_BATCH_SIZE]
			);
			for (const trip of candidates) {
				try {
					await this.settleTrip(trip.id, null);
				} catch (error) {
					// Eligibility can change before the transaction acquires the Trip lock.
					if (error instanceof ConflictException || error instanceof NotFoundException) continue;
					this.logger.error(
						`Automatic settlement failed for Trip ${trip.id}`,
						error instanceof Error ? error.stack : undefined
					);
				}
			}
			if (candidates.length < SETTLEMENT_BATCH_SIZE) return;
			afterId = candidates[candidates.length - 1].id;
		}
	}

	/**
	 * Settles eligible Trip revenue, snapshots 5% Platform Fee, and credits 95% Host Net
	 * to the Host Wallet atomically and idempotently (BR-332, BR-333, BR-334, BR-335, BR-338, BR-339).
	 */
	async settleTrip(tripId: string, actorId: string | null): Promise<SettlementResponseDto> {
		return this.dataSource.transaction(async (manager: EntityManager) => {
			// Serialize with refund requests and other settlement attempts for the same Trip.
			const trip = await manager.getRepository(Trip).findOne({
				where: { id: tripId },
				lock: { mode: "pessimistic_write" },
			});
			if (!trip) {
				throw new NotFoundException("Trip not found");
			}

			const existingSettlement = await manager.getRepository(Settlement).findOne({
				where: { tripId },
			});
			if (existingSettlement) {
				const existingWallet = await manager.getRepository(HostWallet).findOne({
					where: { hostId: existingSettlement.hostId },
				});
				return {
					id: existingSettlement.id,
					tripId: existingSettlement.tripId,
					hostId: existingSettlement.hostId,
					settlementBase: existingSettlement.settlementBase,
					commissionRate: existingSettlement.commissionRate,
					platformFee: existingSettlement.platformFee,
					netAmount: existingSettlement.netAmount,
					settledAt: existingSettlement.settledAt,
					walletBalanceAfter: existingWallet?.balance ?? existingSettlement.netAmount,
				};
			}

			if (trip.status !== TripStatus.COMPLETED) {
				throw new ConflictException("Settlement requires Trip status to be completed (PB AC-1)");
			}

			const now = new Date();
			const completedTime = new Date(settlementCompletedAt(trip)).getTime();

			if (now.getTime() < completedTime + HOLD_PERIOD_HOURS * HOUR_MS) {
				throw new ConflictException("Settlement requires 72-hour hold period to elapse (PB AC-2)");
			}

			if (now.getTime() < completedTime + COMPLAINT_WINDOW_HOURS * HOUR_MS) {
				throw new ConflictException(
					"Settlement requires 24-hour camper complaint window to end (PB AC-3)"
				);
			}

			// Revalidate payments & blockers with fresh transaction query
			const paymentsRepo = manager.withRepository(this.paymentsRepository);
			const payments = await paymentsRepo.findPaymentsByTripId(tripId);

			const contentReports = await manager.getRepository(ContentReport).find({
				where: { targetId: tripId },
			});
			const externalClaims = contentReports.map((c) => ({ id: c.id, status: c.status }));

			const blockerResult = evaluateSettlementBlockers(payments, externalClaims);
			if (blockerResult.isBlocked) {
				throw new ConflictException(
					`Settlement is blocked by active claims or pending refunds: ${blockerResult.blockingReasons.join("; ")}`
				);
			}

			// 3. Compute 5% platform commission and 95% net amount (BR-333, BR-337, BR-338)
			const settlementBase = blockerResult.settlementBase;
			const { feeMinor, netMinor } = splitPlatformCommission(moneyToMinor(settlementBase));

			const platformFee = minorToMoney(feeMinor);
			const netAmount = minorToMoney(netMinor);

			// 4. Save Settlement snapshot record (BR-334, PB AC-7)
			const settlement = await manager.getRepository(Settlement).save(
				manager.getRepository(Settlement).create({
					tripId,
					hostId: trip.hostId,
					settlementBase,
					commissionRate: PLATFORM_COMMISSION_RATE,
					platformFee,
					netAmount,
					settledAt: now,
				})
			);

			// 5. Lock the wallet, creating it safely when two Trips settle for the same Host.
			const walletRepo = manager.getRepository(HostWallet);
			const walletOptions = {
				where: { hostId: trip.hostId },
				lock: { mode: "pessimistic_write" as const },
			};
			let wallet = await walletRepo.findOne(walletOptions);
			if (!wallet) {
				await manager.query(ENSURE_HOST_WALLET_SQL, [trip.hostId]);
				wallet = await walletRepo.findOneOrFail(walletOptions);
			}

			const currentBalanceMinor = moneyToMinor(wallet.balance);
			const newBalanceMinor = currentBalanceMinor + netMinor;
			const walletBalanceAfter = minorToMoney(newBalanceMinor);

			wallet.balance = walletBalanceAfter;
			await walletRepo.save(wallet);

			// 6. Record immutable ledger transaction (BR-334)
			await manager.getRepository(WalletTransaction).save(
				manager.getRepository(WalletTransaction).create({
					walletId: wallet.id,
					settlementId: settlement.id,
					tripId: trip.id,
					type: WalletTransactionType.SETTLEMENT_CREDIT,
					baseAmount: settlementBase,
					feeAmount: platformFee,
					netAmount,
					balanceAfter: walletBalanceAfter,
					description: `Quyết toán doanh thu chuyến đi: ${trip.title}`,
				})
			);

			// 6b. Weather penalties (policy §6) are taken from the credited balance, oldest first;
			// what does not fit stays as the Host's debt for the next settlement.
			const penaltyDeduction = await deductOutstandingWeatherPenalties(manager, {
				hostId: trip.hostId,
				walletId: wallet.id,
				balance: walletBalanceAfter,
				tripId: trip.id,
			});
			const finalBalance = penaltyDeduction.balanceAfter;
			wallet.balance = finalBalance;

			// 7. Record Audit Log (BR-347)
			await manager.getRepository(AuditLog).save({
				actorId,
				action: "settlement.created",
				targetType: "settlement",
				targetId: settlement.id,
				before: null,
				after: {
					settlementId: settlement.id,
					tripId: trip.id,
					settlementBase,
					platformFee,
					netAmount,
					commissionRate: PLATFORM_COMMISSION_RATE,
					hostId: trip.hostId,
					walletBalanceAfter: finalBalance,
					weatherPenaltyDeducted: penaltyDeduction.deductedTotal,
					source: actorId === null ? "automatic" : "admin",
				},
				reason: "Trip revenue settled and 95% net credited to Host Wallet",
			});

			this.logger.log(
				`Trip ${tripId} successfully settled. Base: ${settlementBase}, Fee: ${platformFee}, Net: ${netAmount}`
			);

			return {
				id: settlement.id,
				tripId: settlement.tripId,
				hostId: settlement.hostId,
				settlementBase: settlement.settlementBase,
				commissionRate: settlement.commissionRate,
				platformFee: settlement.platformFee,
				netAmount: settlement.netAmount,
				settledAt: settlement.settledAt,
				walletBalanceAfter: finalBalance,
			};
		});
	}

	/**
	 * Returns the Host's wallet balance, pending payout request (if any),
	 * and transaction history ledger.
	 */
	async getHostWallet(hostId: string): Promise<HostWalletResponseDto> {
		const walletRepo = this.dataSource.getRepository(HostWallet);
		let wallet = await walletRepo.findOne({ where: { hostId } });
		if (!wallet) {
			await this.dataSource.query(ENSURE_HOST_WALLET_SQL, [hostId]);
			wallet = await walletRepo.findOneOrFail({ where: { hostId } });
		}

		const pendingPayout = await this.dataSource.getRepository(Payout).findOne({
			where: { hostId, status: PayoutStatus.PENDING },
			order: { createdAt: "DESC" },
		});

		const transactions = await this.dataSource.getRepository(WalletTransaction).find({
			where: { walletId: wallet.id },
			relations: { trip: true, settlement: { trip: true } },
			order: { createdAt: "DESC" },
		});

		return {
			id: wallet.id,
			hostId,
			balance: wallet.balance,
			pendingPayout: pendingPayout
				? {
						id: pendingPayout.id,
						amount: pendingPayout.amount,
						bankName: pendingPayout.bankName,
						accountNumber: pendingPayout.accountNumber,
						accountHolderName: pendingPayout.accountHolderName,
						createdAt: pendingPayout.createdAt,
					}
				: null,
			transactions: transactions.map((t) => ({
				id: t.id,
				type: t.type,
				baseAmount: t.baseAmount,
				feeAmount: t.feeAmount,
				netAmount: t.netAmount,
				balanceAfter: t.balanceAfter,
				tripTitle: t.trip?.title?.trim() || t.settlement?.trip?.title?.trim() || null,
				description: t.description,
				createdAt: t.createdAt,
			})),
		};
	}

	/**
	 * Full-amount Host Payout ("Rút hết, không cho tự nhập số tiền").
	 * Host requests withdrawal of 100% of available wallet balance.
	 */
	async requestHostPayout(hostId: string, dto: RequestHostPayoutDto): Promise<Payout> {
		return this.dataSource.transaction(async (manager: EntityManager) => {
			const wallet = await manager.getRepository(HostWallet).findOne({
				where: { hostId },
				lock: { mode: "pessimistic_write" },
			});
			if (!wallet || moneyToMinor(wallet.balance) <= 0n) {
				throw new ConflictException("Số dư ví không đủ để rút tiền (số dư phải lớn hơn 0 VNĐ)");
			}

			const existingPending = await manager.getRepository(Payout).findOne({
				where: { hostId, status: PayoutStatus.PENDING },
			});
			if (existingPending) {
				throw new ConflictException("Bạn đang có một yêu cầu rút tiền đang chờ xử lý");
			}

			// BR-351: Beneficiary account holder name MUST match Host registered fullName
			const hostUser = await manager.getRepository(User).findOne({ where: { id: hostId } });
			if (!hostUser || !hostUser.fullName || !hostUser.fullName.trim()) {
				throw new BadRequestException(
					"Vui lòng cập nhật họ và tên trong hồ sơ trước khi yêu cầu rút tiền"
				);
			}

			const isNameMatch = validateAccountHolderNameMatch(hostUser.fullName, dto.accountHolderName);
			if (!isNameMatch) {
				throw new BadRequestException(
					`Tên chủ tài khoản không khớp với họ tên đăng ký (${hostUser.fullName}). Vui lòng kiểm tra lại.`
				);
			}

			const withdrawAmount = wallet.balance;

			const payout = await manager.getRepository(Payout).save(
				manager.getRepository(Payout).create({
					hostId,
					walletId: wallet.id,
					amount: withdrawAmount,
					status: PayoutStatus.PENDING,
					bankName: dto.bankName.trim(),
					accountNumber: dto.accountNumber.trim(),
					accountHolderName: dto.accountHolderName.trim().toUpperCase(),
					adminNotes: dto.notes?.trim() || null,
				})
			);

			// Lock wallet balance to 0.00
			wallet.balance = "0.00";
			await manager.getRepository(HostWallet).save(wallet);

			// Immutable ledger entry
			await manager.getRepository(WalletTransaction).save(
				manager.getRepository(WalletTransaction).create({
					walletId: wallet.id,
					payoutId: payout.id,
					type: WalletTransactionType.PAYOUT_DEBIT,
					baseAmount: "0.00",
					feeAmount: "0.00",
					netAmount: `-${withdrawAmount}`,
					balanceAfter: "0.00",
					description: `Yêu cầu rút toàn bộ số dư về ${dto.bankName} - ${dto.accountNumber}`,
				})
			);

			// Audit log
			await manager.getRepository(AuditLog).save({
				actorId: hostId,
				action: "host.payout_requested",
				targetType: "payout",
				targetId: payout.id,
				before: { balance: withdrawAmount },
				after: {
					payoutId: payout.id,
					amount: withdrawAmount,
					bankName: dto.bankName,
					balanceAfter: "0.00",
				},
				reason: "Host requested full wallet withdrawal",
			});

			return payout;
		});
	}

	/**
	 * Admin confirms manual bank transfer for a Host Payout request.
	 */
	async confirmHostPayout(
		payoutId: string,
		adminId: string,
		dto: ConfirmHostPayoutDto
	): Promise<Payout> {
		return this.dataSource.transaction(async (manager: EntityManager) => {
			const payout = await manager.getRepository(Payout).findOne({
				where: { id: payoutId },
				lock: { mode: "pessimistic_write" },
			});
			if (!payout) {
				throw new NotFoundException("Yêu cầu rút tiền không tồn tại");
			}
			if (payout.status !== PayoutStatus.PENDING) {
				throw new ConflictException("Yêu cầu rút tiền không ở trạng thái chờ xử lý");
			}

			payout.status = PayoutStatus.SUCCEEDED;
			payout.transactionRef = dto.transactionRef.trim();
			if (dto.adminNotes) {
				payout.adminNotes = dto.adminNotes.trim();
			}
			await manager.getRepository(Payout).save(payout);

			await manager.getRepository(AuditLog).save({
				actorId: adminId || null,
				action: "host.payout_confirmed",
				targetType: "payout",
				targetId: payout.id,
				before: { status: PayoutStatus.PENDING },
				after: {
					status: PayoutStatus.SUCCEEDED,
					transactionRef: dto.transactionRef,
					adminNotes: dto.adminNotes,
				},
				reason: dto.adminNotes ?? "Admin confirmed manual bank transfer for host payout",
			});

			return payout;
		});
	}

	/**
	 * Admin rejects a Host Payout request and restores the balance back to the Host Wallet.
	 */
	async rejectHostPayout(
		payoutId: string,
		adminId: string,
		dto: RejectHostPayoutDto
	): Promise<Payout> {
		return this.dataSource.transaction(async (manager: EntityManager) => {
			const payout = await manager.getRepository(Payout).findOne({
				where: { id: payoutId },
				lock: { mode: "pessimistic_write" },
			});
			if (!payout) {
				throw new NotFoundException("Yêu cầu rút tiền không tồn tại");
			}
			if (payout.status !== PayoutStatus.PENDING) {
				throw new ConflictException("Yêu cầu rút tiền không ở trạng thái chờ xử lý");
			}

			payout.status = PayoutStatus.FAILED;
			payout.rejectionReason = dto.rejectionReason.trim();
			await manager.getRepository(Payout).save(payout);

			// Restore balance to wallet
			let wallet = await manager.getRepository(HostWallet).findOne({
				where: { id: payout.walletId },
				lock: { mode: "pessimistic_write" },
			});
			if (!wallet) {
				wallet = manager.getRepository(HostWallet).create({
					hostId: payout.hostId,
					balance: payout.amount,
				});
			} else {
				const restoredMinor = moneyToMinor(wallet.balance) + moneyToMinor(payout.amount);
				wallet.balance = minorToMoney(restoredMinor);
			}
			await manager.getRepository(HostWallet).save(wallet);

			// Record refund ledger entry
			await manager.getRepository(WalletTransaction).save(
				manager.getRepository(WalletTransaction).create({
					walletId: wallet.id,
					payoutId: payout.id,
					type: WalletTransactionType.PAYOUT_REFUND,
					baseAmount: "0.00",
					feeAmount: "0.00",
					netAmount: payout.amount,
					balanceAfter: wallet.balance,
					description: `Hoàn trả số dư yêu cầu rút tiền bị từ chối: ${dto.rejectionReason}`,
				})
			);

			await manager.getRepository(AuditLog).save({
				actorId: adminId || null,
				action: "host.payout_rejected",
				targetType: "payout",
				targetId: payout.id,
				before: { status: PayoutStatus.PENDING },
				after: {
					status: PayoutStatus.FAILED,
					rejectionReason: dto.rejectionReason,
					restoredBalance: wallet.balance,
				},
				reason: dto.rejectionReason,
			});

			return payout;
		});
	}

	/**
	 * Lists trips for Admin settlement overview with filtering.
	 */
	async listAdminSettlements(query: AdminSettlementQueryDto) {
		const qb = this.dataSource
			.getRepository(Trip)
			.createQueryBuilder("trip")
			.leftJoinAndSelect("trip.host", "host")
			.where("trip.status = :status", { status: TripStatus.COMPLETED })
			.orderBy("trip.updatedAt", "DESC");

		if (query.search?.trim()) {
			const term = `%${query.search.trim().toLowerCase()}%`;
			qb.andWhere("(LOWER(trip.title) LIKE :term OR LOWER(host.full_name) LIKE :term)", { term });
		}

		const trips = await qb.getMany();
		const evaluations = await Promise.all(trips.map((t) => this.evaluateTripSettlement(t.id)));

		let filtered = evaluations;
		if (query.status === "eligible") {
			filtered = evaluations.filter((e) => e.isEligible);
		} else if (query.status === "held") {
			filtered = evaluations.filter(
				(e) => !e.isSettled && (!e.isHoldPeriodSatisfied || !e.isComplaintWindowSatisfied)
			);
		} else if (query.status === "blocked") {
			filtered = evaluations.filter((e) => !e.isSettled && e.isBlocked);
		} else if (query.status === "settled") {
			filtered = evaluations.filter((e) => e.isSettled);
		}

		const page = query.page ?? 1;
		const limit = query.limit ?? 15;
		const total = filtered.length;
		const items = filtered.slice((page - 1) * limit, page * limit);

		return {
			items,
			total,
			page,
			limit,
			totalPages: Math.ceil(total / limit) || 1,
		};
	}

	/**
	 * Lists Host Payouts for Admin reconciliation.
	 */
	async listAdminPayouts(query: {
		status?: string;
		search?: string;
		page?: number;
		limit?: number;
	}) {
		const page = query.page ?? 1;
		const limit = query.limit ?? 15;
		const skip = (page - 1) * limit;

		const qb = this.dataSource
			.getRepository(Payout)
			.createQueryBuilder("payout")
			.innerJoinAndSelect("payout.host", "host")
			.innerJoinAndSelect("payout.wallet", "wallet")
			.orderBy("payout.createdAt", "DESC");

		if (query.status) {
			qb.andWhere("payout.status = :status", { status: query.status });
		}

		if (query.search?.trim()) {
			const term = `%${query.search.trim().toLowerCase()}%`;
			qb.andWhere(
				"(LOWER(host.full_name) LIKE :term OR LOWER(host.email) LIKE :term OR LOWER(payout.account_holder_name) LIKE :term OR LOWER(payout.account_number) LIKE :term)",
				{ term }
			);
		}

		const [items, total] = await qb.skip(skip).take(limit).getManyAndCount();

		return {
			items: items.map((p) => ({
				id: p.id,
				hostId: p.hostId,
				hostName: p.host?.fullName || "Host",
				hostEmail: p.host?.email || null,
				hostPhone: p.host?.phone || null,
				walletId: p.walletId,
				amount: p.amount,
				status: p.status,
				bankName: p.bankName,
				accountNumber: p.accountNumber,
				accountHolderName: p.accountHolderName,
				transactionRef: p.transactionRef,
				rejectionReason: p.rejectionReason,
				adminNotes: p.adminNotes,
				createdAt: p.createdAt,
				updatedAt: p.updatedAt,
			})),
			total,
			page,
			limit,
			totalPages: Math.ceil(total / limit) || 1,
		};
	}

	/**
	 * CTMS-114 (CTMS-302 / BR-345).
	 * Reconcile financial exception after Settlement or Payout.
	 *
	 * - If Settlement does not exist: throws ConflictException (use standard refund flow).
	 * - If Payout has succeeded post-settlement: creates POST_PAYOUT_RECOVERY adjustment and debt ledger entry.
	 * - If Payout has not succeeded: creates POST_SETTLEMENT_REFUND adjustment and debits host wallet if balance allows.
	 * - Fully idempotent based on SHA-256(114:bookingId:reason:amount).
	 */
	async reconcileFinancialException(
		bookingId: string,
		adminId: string,
		_dto: ReconcileFinancialExceptionDto
	): Promise<FinancialAdjustmentResponseDto> {
		return this.dataSource.transaction(async (manager: EntityManager) => {
			const booking = await manager
				.getRepository(Booking)
				.findOne({ where: { id: bookingId }, relations: { trip: { host: true }, user: true } });
			if (!booking) throw new NotFoundException("Không tìm thấy đơn đặt chỗ.");
			await manager
				.getRepository(Trip)
				.findOneOrFail({ where: { id: booking.tripId }, lock: { mode: "pessimistic_write" } });
			const refund = await manager.getRepository(Payment).findOne({
				where: { bookingId, type: PaymentType.REFUND, reviewStatus: RefundReviewStatus.APPROVED },
				order: { createdAt: "DESC" },
			});
			if (!refund)
				throw new ConflictException(
					"Cần có yêu cầu hoàn tiền đã được Admin duyệt. Hãy xử lý tại tab Hoàn tiền Camper."
				);
			const adjustment = await recordApprovedRefundAdjustment(
				manager,
				refund,
				booking,
				adminId,
				"Khoản hoàn cho khách đã được chấp thuận."
			);
			if (!adjustment)
				throw new ConflictException(
					"Chuyến đi chưa quyết toán. Hãy xử lý tại tab Hoàn tiền Camper."
				);
			const result = await manager.getRepository(FinancialAdjustment).findOneOrFail({
				where: { id: adjustment.id },
				relations: {
					trip: true,
					host: true,
					booking: { user: true },
					settlement: true,
					payout: true,
				},
			});
			return this.mapAdjustmentToResponse(result);
		});
	}

	/**
	 * Lists financial adjustments with filtering and pagination.
	 */
	async listReconciliationBookings(query: ReconciliationBookingsQueryDto) {
		const page = query.page ?? 1;
		const limit = query.limit ?? 50;
		const qb = this.dataSource
			.getRepository(Booking)
			.createQueryBuilder("booking")
			.innerJoinAndSelect("booking.trip", "trip")
			.innerJoin(Settlement, "settlement", "settlement.tripId = booking.tripId")
			.leftJoinAndSelect("booking.user", "camper")
			.where(
				`EXISTS (SELECT 1 FROM payments charge WHERE charge.booking_id = booking.id
				AND charge.type = :chargeType AND charge.status = :chargeStatus)`,
				{
					chargeType: PaymentType.CHARGE,
					chargeStatus: PaymentStatus.SUCCEEDED,
				}
			)
			.andWhere(
				"NOT EXISTS (SELECT 1 FROM financial_adjustments adj WHERE adj.booking_id = booking.id)"
			)
			.orderBy("booking.createdAt", "DESC");
		if (query.search?.trim()) {
			qb.andWhere(
				"(trip.title ILIKE :term OR camper.full_name ILIKE :term OR camper.email ILIKE :term)",
				{
					term: `%${query.search.trim()}%`,
				}
			);
		}
		const [bookings, total] = await qb
			.skip((page - 1) * limit)
			.take(limit)
			.getManyAndCount();
		return {
			items: bookings.map((booking) => ({
				id: booking.id,
				tripTitle: booking.trip.title,
				camperName: booking.user?.fullName || "Chưa cập nhật tên khách",
				createdAt: booking.createdAt,
				amount: booking.totalAmount ?? booking.basePrice ?? "0.00",
			})),
			total,
			page,
			limit,
			totalPages: Math.ceil(total / limit) || 1,
		};
	}

	async listFinancialAdjustments(query: AdjustmentQueryDto) {
		const page = query.page ?? 1;
		const limit = query.limit ?? 15;
		const skip = (page - 1) * limit;

		const qb = this.dataSource
			.getRepository(FinancialAdjustment)
			.createQueryBuilder("adj")
			.leftJoinAndSelect("adj.trip", "trip")
			.leftJoinAndSelect("adj.host", "host")
			.leftJoinAndSelect("adj.booking", "booking")
			.leftJoinAndSelect("booking.user", "camper")
			.leftJoinAndSelect("adj.settlement", "settlement")
			.leftJoinAndSelect("adj.payout", "payout")
			.leftJoinAndSelect("adj.refundPayment", "refundPayment")
			.orderBy("adj.createdAt", "DESC");

		if (query.type && query.type !== "all") {
			qb.andWhere("adj.type = :type", { type: query.type });
		}

		if (query.status && query.status !== "all") {
			qb.andWhere("adj.status = :status", { status: query.status });
		}

		if (query.tripId) {
			qb.andWhere("adj.trip_id = :tripId", { tripId: query.tripId });
		}

		if (query.bookingId) {
			qb.andWhere("adj.booking_id = :bookingId", { bookingId: query.bookingId });
		}

		if (query.search?.trim()) {
			const term = `%${query.search.trim().toLowerCase()}%`;
			qb.andWhere(
				"(LOWER(adj.reason) LIKE :term OR LOWER(trip.title) LIKE :term OR LOWER(host.full_name) LIKE :term)",
				{ term }
			);
		}

		const [items, total] = await qb.skip(skip).take(limit).getManyAndCount();

		return {
			items: items.map((item) => this.mapAdjustmentToResponse(item)),
			total,
			page,
			limit,
			totalPages: Math.ceil(total / limit) || 1,
		};
	}

	/**
	 * Admin resolves a pending financial adjustment.
	 */
	async resolveFinancialAdjustment(
		id: string,
		adminId: string,
		dto: ResolveAdjustmentDto
	): Promise<FinancialAdjustmentResponseDto> {
		return this.dataSource.transaction(async (manager: EntityManager) => {
			const adjustment = await manager.getRepository(FinancialAdjustment).findOne({
				where: { id },
				relations: {
					trip: true,
					host: true,
					booking: { user: true },
					settlement: true,
					payout: true,
					refundPayment: true,
				},
				lock: { mode: "pessimistic_write", tables: ["financial_adjustments"] },
			});
			if (!adjustment) {
				throw new NotFoundException("Bản ghi điều chỉnh tài chính không tồn tại");
			}
			if (adjustment.status === FinancialAdjustmentStatus.RESOLVED) {
				throw new ConflictException("Bản ghi điều chỉnh đã được giải quyết");
			}

			const beforeStatus = adjustment.status;
			adjustment.status = FinancialAdjustmentStatus.RESOLVED;
			if (dto.notes?.trim()) {
				adjustment.notes = adjustment.notes
					? `${adjustment.notes}\n[Giải quyết]: ${dto.notes.trim()}`
					: dto.notes.trim();
			}
			await manager.getRepository(FinancialAdjustment).save(adjustment);

			await manager.getRepository(AuditLog).save({
				actorId: adminId || null,
				action: "financial.reconciliation_resolved",
				targetType: "financial_adjustment",
				targetId: adjustment.id,
				before: { status: beforeStatus },
				after: { status: FinancialAdjustmentStatus.RESOLVED, notes: adjustment.notes },
				reason: dto.notes?.trim() || "Admin giải quyết điều chỉnh tài chính",
			});

			return this.mapAdjustmentToResponse(adjustment);
		});
	}

	private mapAdjustmentToResponse(
		adj: FinancialAdjustment,
		trip?: Trip | null,
		host?: User | null,
		sources?: { booking?: Booking; settlement?: Settlement; payout?: Payout | null }
	): FinancialAdjustmentResponseDto {
		const resolvedTrip = trip ?? adj.trip;
		const resolvedHost = host ?? adj.host;
		const booking = sources?.booking ?? adj.booking;
		const settlement = sources?.settlement ?? adj.settlement;
		const payout = sources?.payout ?? adj.payout;

		return {
			id: adj.id,
			refundPaymentId: adj.refundPaymentId ?? null,
			refundStatus: adj.refundPayment?.status ?? null,
			settlementId: adj.settlementId,
			payoutId: adj.payoutId,
			bookingId: adj.bookingId,
			camperName: booking?.user?.fullName || "Chưa có thông tin",
			bookingCreatedAt: booking?.createdAt ?? null,
			settledAt: settlement?.settledAt ?? null,
			payoutRequestedAt: payout?.createdAt ?? null,
			tripId: adj.tripId,
			tripTitle: resolvedTrip?.title || "Chuyến đi",
			hostId: adj.hostId,
			hostName: resolvedHost?.fullName || "Host",
			type: adj.type,
			amount: adj.amount,
			reason: adj.reason,
			status: adj.status,
			actorId: adj.actorId,
			notes: adj.notes,
			createdAt: adj.createdAt,
			updatedAt: adj.updatedAt,
		};
	}
}
