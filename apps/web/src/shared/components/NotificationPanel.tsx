import { Bell, CheckCheck } from "lucide-react";
import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "./Button";
import { NotificationList } from "./NotificationList";
import { NotificationPanelControls } from "./NotificationPanelControls";
import { toast } from "./Toast";
import type { NotificationItem, NotificationPanelProps } from "./notification-panel.types";
import { useNotificationPopover } from "./useNotificationPopover";
export type { NotificationItem } from "./notification-panel.types";

export function NotificationPanel({
	items,
	loading,
	error,
	onRefresh,
	onRead,
	label = "Thông báo",
	unreadCount,
	unreadCountStale = false,
	onOpenChange,
	onMarkAllRead,
	hasMore,
	loadingMore,
	onLoadMore,
	refreshing,
}: NotificationPanelProps) {
	const id = useId();
	const [open, setOpen] = useState(false);
	const [reading, setReading] = useState(false);
	const toggle = (next: boolean) => {
		setOpen(next);
		onOpenChange?.(next);
	};
	const { trigger, panel } = useNotificationPopover(open, () => toggle(false));
	const loadedUnread = items.filter((item) => item.unread).length;
	const count = unreadCount === undefined ? loadedUnread : unreadCount;
	const badge = count !== null && count > 99 ? "99+" : count;
	const visible = [...items].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
	const read = (item: NotificationItem) => {
		void onRead(item).catch(() =>
			toast.error("Chưa đánh dấu đã đọc. Thông báo vẫn được giữ là chưa đọc.")
		);
	};
	const markAll = async () => {
		setReading(true);
		try {
			await onMarkAllRead();
			toast.success("Đã đánh dấu tất cả thông báo là đã đọc.");
		} catch {
			toast.error("Chưa đánh dấu được tất cả thông báo. Vui lòng thử lại.");
		} finally {
			setReading(false);
		}
	};
	return (
		<>
			<button
				ref={trigger}
				type="button"
				aria-label={
					count === null
						? `${label} (chưa tải được số chưa đọc)`
						: `${label} (${count} chưa đọc)${unreadCountStale ? " · số gần nhất, chưa cập nhật được" : ""}`
				}
				title="Thông báo"
				aria-haspopup="dialog"
				aria-expanded={open}
				aria-controls={open ? id : undefined}
				className="relative shrink-0 rounded-full p-2 text-brand-primary hover:bg-brand-light focus-visible:ring-2 focus-visible:ring-brand-primary"
				onClick={() => {
					if (!open) onRefresh();
					toggle(!open);
				}}
			>
				<Bell aria-hidden="true" className="size-5" />
				{unreadCountStale && (
					<span
						aria-hidden="true"
						className="absolute -bottom-1 right-0 rounded-full bg-amber-100 px-1 text-xs font-bold text-amber-900"
					>
						!
					</span>
				)}
				{count !== null && count > 0 && (
					<span
						aria-hidden="true"
						className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-600 px-1 text-[10px] font-bold text-white"
					>
						{badge}
					</span>
				)}
			</button>
			{open &&
				createPortal(
					<dialog
						ref={panel}
						id={id}
						open
						aria-label="Thông báo"
						className="fixed z-[100] m-0 flex flex-col overflow-hidden rounded-2xl border border-[#dfe8df] bg-white text-brand-dark shadow-xl"
					>
						<NotificationPanelControls
							onRefresh={onRefresh}
							refreshing={refreshing}
							onClose={() => {
								toggle(false);
								trigger.current?.focus();
							}}
						/>
						<NotificationList
							items={visible}
							loading={loading}
							error={error}
							onRefresh={onRefresh}
							onRead={read}
							onNavigate={() => toggle(false)}
							hasMore={hasMore}
							loadingMore={loadingMore}
							onLoadMore={onLoadMore}
						/>
						<div className="flex shrink-0 justify-end border-t border-[#dfe8df] px-3 py-2">
							<Button
								size="sm"
								variant="ghost"
								disabled={reading || (count === 0 && items.length === 0)}
								onClick={() => void markAll()}
							>
								<CheckCheck aria-hidden="true" className="mr-1 size-4" />
								{reading ? "Đang đánh dấu…" : "Đánh dấu đã đọc tất cả"}
							</Button>
						</div>
					</dialog>,
					trigger.current?.closest("[data-sidebar-drawer]") ?? document.body
				)}
		</>
	);
}
