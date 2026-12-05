import { RefreshCw, X } from "lucide-react";
import type { NotificationPanelProps } from "./notification-panel.types";

interface Props extends Pick<NotificationPanelProps, "onRefresh" | "refreshing"> {
	onClose: () => void;
}

export function NotificationPanelControls({ onClose, onRefresh, refreshing }: Props) {
	return (
		<>
			<div className="flex items-center justify-between gap-2 px-4 pt-4">
				<h2 className="text-base font-bold">Thông báo</h2>
				<div className="flex items-center gap-1">
					<button
						type="button"
						aria-label="Làm mới thông báo"
						disabled={refreshing}
						onClick={onRefresh}
						className="rounded-lg p-2 hover:bg-brand-light"
					>
						<RefreshCw
							aria-hidden="true"
							className={`size-4 ${refreshing ? "animate-spin" : ""}`}
						/>
					</button>
					<button
						type="button"
						aria-label="Đóng thông báo"
						className="rounded-lg p-2 hover:bg-brand-light"
						onClick={onClose}
					>
						<X aria-hidden="true" className="size-4" />
					</button>
				</div>
			</div>
		</>
	);
}
