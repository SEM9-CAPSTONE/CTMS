import {
	Injectable,
	Logger,
	type OnApplicationBootstrap,
	type OnModuleDestroy,
} from "@nestjs/common";
// biome-ignore lint/style/useImportType: NestJS constructor injection requires runtime metadata
import { SettlementsService } from "./settlements.service";

const SETTLEMENT_INTERVAL_MS = 60_000;

@Injectable()
export class SettlementsWorker implements OnApplicationBootstrap, OnModuleDestroy {
	private readonly logger = new Logger(SettlementsWorker.name);
	private timer?: NodeJS.Timeout;
	private activeRun?: Promise<void>;

	constructor(private readonly settlementsService: SettlementsService) {}

	onApplicationBootstrap(): void {
		if (process.env.NODE_ENV === "test") return;
		this.timer = setInterval(() => this.run(), SETTLEMENT_INTERVAL_MS);
		this.timer.unref();
		this.run();
	}

	async onModuleDestroy(): Promise<void> {
		clearInterval(this.timer);
		await this.activeRun;
	}

	private run(): void {
		if (this.activeRun) return;
		this.activeRun = this.settlementsService
			.settleDueTrips()
			.catch((error: unknown) => {
				this.logger.error(
					"Could not scan Trips due for settlement",
					error instanceof Error ? error.stack : undefined
				);
			})
			.finally(() => {
				this.activeRun = undefined;
			});
	}
}
