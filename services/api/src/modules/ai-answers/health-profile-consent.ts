import { ConflictException, Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { DataSource } from "typeorm";

// Changing purpose, fields or recipients requires a new version and fresh consent.
export const HEALTH_CONSENT_VERSION = "health-preparation-local-v1";
export const HEALTH_CONSENT_NOTICE =
	"DiTrek chỉ đọc mức đi bộ, thông tin có lưu ý về bệnh nền, dị ứng và ăn uống khi câu hỏi chuẩn bị chuyến đi có liên quan. " +
	"Hồ sơ được xử lý trong DiTrek để bổ sung lưu ý; không gửi hồ sơ hoặc phần lưu ý này tới Gemini. " +
	"Gemini của Google vẫn xử lý nội dung tin nhắn và tài liệu tham khảo để tạo câu trả lời. " +
	"Google có thể lưu prompt và phản hồi 55 ngày để giám sát lạm dụng; dịch vụ miễn phí có thể dùng nội dung để cải thiện mô hình và có người xem xét. " +
	"Không nhập dữ liệu sức khỏe nhạy cảm vào tin nhắn. " +
	"Lựa chọn được lưu theo tài khoản cho các cuộc trò chuyện sau. Bạn có thể tắt bất cứ lúc nào; tắt không xóa hồ sơ hay các câu trả lời đã hiển thị. " +
	"DiTrek lưu phiên bản và thời điểm đồng ý/thu hồi để ghi nhận lựa chọn của bạn.";

type ConsentRow = {
	version: string;
	granted: boolean;
	revision: number;
	granted_at: Date | null;
	revoked_at: Date | null;
};

@Injectable()
export class HealthProfileConsent {
	constructor(private readonly db: DataSource) {}

	async read(userId: string) {
		const [row]: ConsentRow[] = await this.db.query(
			"SELECT version, granted, revision, granted_at, revoked_at FROM ai_health_consents WHERE user_id=$1",
			[userId]
		);
		return {
			version: HEALTH_CONSENT_VERSION,
			notice: HEALTH_CONSENT_NOTICE,
			granted: row?.version === HEALTH_CONSENT_VERSION && row.granted === true,
			revision: row?.revision ?? 0,
			grantedAt: row?.granted_at ?? null,
			revokedAt: row?.revoked_at ?? null,
			externalHealthContextEnabled: false,
		};
	}

	async update(userId: string, granted: boolean, version: string) {
		// Revocation is always accepted, including from an outdated client.
		if (granted && version !== HEALTH_CONSENT_VERSION) {
			throw new ConflictException({ code: "AI_HEALTH_CONSENT_VERSION_CHANGED" });
		}
		await this.db.transaction(async (manager) => {
			const [row]: ConsentRow[] = await manager.query(
				`INSERT INTO ai_health_consents (user_id, version, granted, granted_at, revoked_at)
				 VALUES ($1,$2,$3,CASE WHEN $3 THEN now() END,CASE WHEN NOT $3 THEN now() END)
				 ON CONFLICT (user_id) DO UPDATE SET version=$2, granted=$3,
				 revision=ai_health_consents.revision+1, updated_at=now(),
				 granted_at=CASE WHEN $3 THEN now() ELSE ai_health_consents.granted_at END,
				 revoked_at=CASE WHEN NOT $3 THEN now() ELSE ai_health_consents.revoked_at END
				 RETURNING revision`,
				[userId, HEALTH_CONSENT_VERSION, granted]
			);
			await manager.query(
				"INSERT INTO ai_health_consent_events (user_id,version,granted,revision) VALUES ($1,$2,$3,$4)",
				[userId, HEALTH_CONSENT_VERSION, granted, row.revision]
			);
		});
		return this.read(userId);
	}
}
