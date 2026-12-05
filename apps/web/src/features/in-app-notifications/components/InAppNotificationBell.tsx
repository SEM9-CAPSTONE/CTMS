import { useState } from "react";
import { HttpError } from "../../../core/api";
import {
	type NotificationItem,
	NotificationPanel,
} from "../../../shared/components/NotificationPanel";
import { useInAppNotifications } from "../hooks/useInAppNotifications";
import { notificationError, notificationItem } from "../utils/notification-view";

interface Props {
	legacyItems: NotificationItem[];
	legacyLoading: boolean;
	legacyError?: string;
	onLegacyRefresh: () => Promise<unknown>;
	onLegacyRead: (item: NotificationItem) => Promise<unknown>;
}

export function InAppNotificationBell({
	legacyItems,
	legacyLoading,
	legacyError,
	onLegacyRefresh,
	onLegacyRead,
}: Props) {
	const [open, setOpen] = useState(false);
	const inbox = useInAppNotifications(open);
	const restricted =
		inbox.list.error instanceof HttpError && [401, 403].includes(inbox.list.error.status);
	const notices = restricted ? [] : inbox.items.map(notificationItem);
	const legacyUnread = legacyItems.filter((item) => item.unread).length;
	const count = inbox.count.data === undefined ? null : inbox.count.data.unreadCount + legacyUnread;
	const error = inbox.list.error ?? inbox.count.error;
	return (
		<NotificationPanel
			items={[...notices, ...legacyItems]}
			loading={(inbox.list.isPending || legacyLoading) && notices.length + legacyItems.length === 0}
			error={error ? notificationError(error) : legacyError}
			unreadCount={count}
			unreadCountStale={inbox.count.isError && inbox.count.data !== undefined}
			onMarkAllRead={async () => {
				await inbox.markAllRead();
				await onLegacyRefresh();
			}}
			onOpenChange={setOpen}
			onRefresh={() => {
				inbox.refresh();
				onLegacyRefresh();
			}}
			onRead={(item) =>
				item.kind === "review"
					? inbox.markRead(item.id.slice("in-app:".length))
					: onLegacyRead(item)
			}
			hasMore={inbox.list.hasNextPage}
			loadingMore={inbox.list.isFetchingNextPage}
			refreshing={inbox.list.isRefetching && !inbox.list.isFetchingNextPage}
			onLoadMore={() => {
				void inbox.list.fetchNextPage();
			}}
		/>
	);
}
