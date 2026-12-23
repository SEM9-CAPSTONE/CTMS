import { type ArgumentsHost, Catch, ConflictException, Inject } from "@nestjs/common";
import { BaseExceptionFilter, HttpAdapterHost } from "@nestjs/core";
import { QueryFailedError } from "typeorm";
@Catch(QueryFailedError)
export class RouteAccessFilter extends BaseExceptionFilter {
	constructor(@Inject(HttpAdapterHost) adapter: HttpAdapterHost) {
		super(adapter.httpAdapter);
	}
	catch(error: QueryFailedError, host: ArgumentsHost) {
		const driver = error.driverError as { code?: string; message?: string; detail?: string };
		if (driver.code !== "PT401") return super.catch(error, host);
		const state =
			driver.message === "BLOCKED"
				? "BLOCKED"
				: driver.message === "RESTRICTED"
					? "RESTRICTED"
					: "HOLD";
		return super.catch(
			new ConflictException({
				statusCode: 409,
				code: `ROUTE_ACCESS_${state}`,
				message:
					driver.message === "REVIEW_HOLD"
						? "Cần xác minh vị trí áp dụng của cảnh báo trước khi gửi duyệt, phê duyệt hoặc tạo chuyến."
						: state === "BLOCKED"
							? "Tuyến đi qua khu vực đang bị cấm. Vui lòng đổi tuyến."
							: state === "RESTRICTED"
								? "Tuyến yêu cầu giấy phép hoặc điều kiện tiếp cận."
								: "Chưa xác minh được quyền đi qua khu vực này.",
				reason: driver.detail,
			}),
			host
		);
	}
}
