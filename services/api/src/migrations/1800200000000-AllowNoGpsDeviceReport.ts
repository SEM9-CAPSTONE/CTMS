import type { MigrationInterface, QueryRunner } from "typeorm";

const REASONS = "'lost', 'damaged', 'out_of_battery'";

/** BR-498: the phone is present but cannot obtain a position, e.g. under dense canopy. */
export class AllowNoGpsDeviceReport1800200000000 implements MigrationInterface {
	name = "AllowNoGpsDeviceReport1800200000000";

	async up(runner: QueryRunner): Promise<void> {
		await this.allow(runner, `${REASONS}, 'no_gps'`);
	}

	async down(runner: QueryRunner): Promise<void> {
		const [row]: Array<{ count: number }> = await runner.query(
			"SELECT count(*)::int AS count FROM trip_member_device_losses WHERE reason = 'no_gps'"
		);
		if (row.count > 0) {
			throw new Error("Cannot remove the no_gps reason: preserve the reports that use it.");
		}
		await this.allow(runner, REASONS);
	}

	private async allow(runner: QueryRunner, reasons: string): Promise<void> {
		await runner.query(`
			ALTER TABLE trip_member_device_losses
				DROP CONSTRAINT trip_member_device_losses_reason_check,
				ADD CONSTRAINT trip_member_device_losses_reason_check CHECK (reason IN (${reasons}))
		`);
	}
}
