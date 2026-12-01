import { useNavigate } from 'react-router-dom';
import { useNotifications, type Notification } from '../../hooks/use-notifications';
import { EventInviteActions } from '../events/event-invite-actions';
import { renderDiscordTimestamps } from '../../utils/discord-timestamps';

interface NotificationItemProps {
    notification: Notification;
    onClose: () => void;
}

/**
 * Individual notification row.
 * Shows icon, title, time ago, and read/unread state.
 * Clicking navigates to relevant page and marks as read.
 *
 * Invite notifications (new_event with invitedBy) render inline
 * Accept/Decline buttons instead of navigating on click.
 */
const ICON_PATHS: Record<string, string> = {
    slot_vacated: 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z',
    // ROK-2311 — split out of slot_vacated; same icon as its old row.
    voice_access_lost: 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z',
    member_returned: 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z',
    event_reminder: 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z',
    // ROK-2390 — megaphone outline.
    event_roster_ping: 'M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z',
    new_event: 'M12 9v3m0 0v3m0-3h3m-3 0H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z',
    hub_leader_post: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z',
    hub_event_tagged: 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z',
    hub_proposal_submitted: 'M9 12h6m-3-3v6m-7 4h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
    hub_proposal_reviewed: 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z',
    subscribed_game: 'M11 4a2 2 0 114 0v1a1 1 0 001 1h3a1 1 0 011 1v3a1 1 0 01-1 1h-1a2 2 0 100 4h1a1 1 0 011 1v3a1 1 0 01-1 1h-3a1 1 0 01-1-1v-1a2 2 0 10-4 0v1a1 1 0 01-1 1H7a1 1 0 01-1-1v-3a1 1 0 00-1-1H4a2 2 0 110-4h1a1 1 0 001-1V7a1 1 0 011-1h3a1 1 0 001-1V4z',
};

const DEFAULT_ICON_PATH = 'M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z';

function NotificationIcon({ type }: { type: string }) {
    const path = ICON_PATHS[type];
    return (
        <svg data-icon={path ? type : 'default'} className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={path ?? DEFAULT_ICON_PATH} />
        </svg>
    );
}

/** A same-origin route (`/x`, never `//host`) — hub notifications carry one in `payload.url`. */
function isInAppPath(url: unknown): url is string {
    return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//');
}

function formatTimeAgo(createdAt: string) {
    const diffMs = Date.now() - new Date(createdAt).getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return new Date(createdAt).toLocaleDateString();
}

function NotificationContent({ notification, isUnread }: { notification: Notification; isUnread: boolean }) {
    return (
        <div className="flex items-start gap-3">
            <div className={`flex-shrink-0 p-2 rounded-full ${isUnread ? 'bg-emerald-500/20 text-emerald-400' : 'bg-overlay/50 text-muted'}`}>
                <NotificationIcon type={notification.type} />
            </div>
            <div className="flex-1 min-w-0">
                <p className={`text-sm font-medium ${isUnread ? 'text-foreground' : 'text-secondary'}`}>{renderDiscordTimestamps(notification.title)}</p>
                <p className="text-sm text-muted mt-0.5 line-clamp-2">{renderDiscordTimestamps(notification.message)}</p>
                <p className="text-xs text-dim mt-1">{formatTimeAgo(notification.createdAt)}</p>
            </div>
            {isUnread && <div className="flex-shrink-0 w-2 h-2 bg-emerald-400 rounded-full mt-2" />}
        </div>
    );
}

export function NotificationItem({ notification, onClose }: NotificationItemProps) {
    const navigate = useNavigate();
    const { markRead } = useNotifications();
    const isUnread = !notification.readAt;
    const isInvite = notification.type === 'new_event' && !!notification.payload?.invitedBy && isUnread;

    const handleClick = () => {
        if (isInvite) return;
        if (isUnread) markRead(notification.id);
        if (notification.payload?.eventId) { navigate(`/events/${notification.payload.eventId}`); onClose(); }
        else if (notification.payload?.matchId && notification.payload?.lineupId) { navigate(`/community-lineup/${notification.payload.lineupId}/schedule/${notification.payload.matchId}`); onClose(); }
        else if (notification.payload?.lineupId) { navigate(`/community-lineup/${notification.payload.lineupId}`); onClose(); }
        else if (notification.payload?.link) { navigate(notification.payload.link); onClose(); }
        else if (isInAppPath(notification.payload?.url)) { navigate(notification.payload.url); onClose(); }
    };

    if (isInvite) {
        return (
            <div className={`w-full px-4 py-3 text-left ${isUnread ? 'bg-panel/30' : ''}`}>
                <NotificationContent notification={notification} isUnread={isUnread} />
                <div className="pl-11">
                    <EventInviteActions eventId={notification.payload!.eventId as number} notificationId={notification.id} onComplete={onClose} />
                </div>
            </div>
        );
    }

    return (
        <button onClick={handleClick} className={`w-full px-4 py-3 text-left hover:bg-panel/50 transition-colors ${isUnread ? 'bg-panel/30' : ''}`}>
            <NotificationContent notification={notification} isUnread={isUnread} />
        </button>
    );
}
