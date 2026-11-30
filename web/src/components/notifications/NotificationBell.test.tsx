/**
 * ROK-2384: the bell mounts only the unread-count query; the notification list
 * is fetched once the dropdown opens.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';

const mockFetchNotifications = vi.fn();
const mockFetchUnreadCount = vi.fn();

vi.mock('../../hooks/notifications-api', () => ({
    fetchNotifications: (...args: unknown[]) => mockFetchNotifications(...args),
    fetchUnreadCount: (...args: unknown[]) => mockFetchUnreadCount(...args),
    markNotificationRead: vi.fn(),
    markAllNotificationsRead: vi.fn(),
    fetchPreferences: vi.fn(),
    patchPreferences: vi.fn(),
    fetchChannelAvailability: vi.fn(),
}));

// The real dropdown needs a router; this stub mounts the list hook the way it does.
vi.mock('./NotificationDropdown', async () => {
    const { useNotifications } = await import('../../hooks/use-notifications');
    function NotificationDropdown(): ReactNode {
        const { notifications } = useNotifications();
        return createElement('div', { 'data-testid': 'dropdown' }, `${notifications.length} items`);
    }
    return { NotificationDropdown };
});

import { NotificationBell } from './NotificationBell';

function renderBell() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(createElement(QueryClientProvider, { client }, createElement(NotificationBell)));
}

describe('NotificationBell (ROK-2384)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockFetchUnreadCount.mockResolvedValue(3);
        mockFetchNotifications.mockResolvedValue([]);
    });

    it('shows the unread badge without fetching the notification list', async () => {
        renderBell();
        expect(await screen.findByText('3')).toBeInTheDocument();
        expect(mockFetchUnreadCount).toHaveBeenCalledTimes(1);
        expect(mockFetchNotifications).not.toHaveBeenCalled();
    });

    it('fetches the notification list once the dropdown opens', async () => {
        renderBell();
        await screen.findByText('3');
        fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
        await waitFor(() => expect(mockFetchNotifications).toHaveBeenCalledTimes(1));
        expect(await screen.findByTestId('dropdown')).toHaveTextContent('0 items');
    });
});
