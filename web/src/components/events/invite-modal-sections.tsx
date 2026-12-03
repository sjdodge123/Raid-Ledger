import { useMemo } from 'react';
import type { DiscordMemberSearchResult } from '../../lib/api-client';
import { useEvent } from '../../hooks/use-events';
import { copyWithToast } from '../../lib/clipboard';
import { AvatarWithFallback } from '../shared/AvatarWithFallback';
import { Button } from '../ui/button';

interface MemberListProps {
    members: DiscordMemberSearchResult[];
    isLoadingMembers: boolean;
    isSearching: boolean;
    searchQuery: string;
    isSubmitting: boolean;
    getMemberStatus: (member: DiscordMemberSearchResult) => 'invited' | 'signed_up' | 'member' | null;
    onMemberClick: (member: DiscordMemberSearchResult) => void;
}

function MemberAvatar({ member }: { member: DiscordMemberSearchResult }) {
    const url = member.avatar ? `https://cdn.discordapp.com/avatars/${member.discordId}/${member.avatar}.png?size=32` : null;
    // ROK-1714: a stale hash falls back to neutral-token initials instead of a broken glyph.
    return <AvatarWithFallback avatarUrl={url} username={member.username} alt="" sizeClassName="w-7 h-7" />;
}

function statusColor(status: string | null): string {
    if (status === 'invited') return 'text-warning';
    if (status === 'signed_up') return 'text-success';
    return 'text-indigo-400';
}

function statusLabel(status: string | null): string {
    if (status === 'invited') return 'Already invited';
    if (status === 'signed_up') return 'Signed up';
    return 'Invite';
}

function MemberRow({ member, status, isSubmitting, onClick }: {
    member: DiscordMemberSearchResult; status: 'invited' | 'signed_up' | 'member' | null;
    isSubmitting: boolean; onClick: () => void;
}) {
    const isNonClickable = status === 'invited' || status === 'signed_up';
    return (
        <button key={member.discordId} type="button" onClick={onClick}
            disabled={isSubmitting || isNonClickable}
            className={`w-full flex items-center gap-3 px-3 py-2.5 transition-colors text-left ${isNonClickable ? 'opacity-50 cursor-default' : 'hover:bg-panel disabled:opacity-50'}`}>
            <MemberAvatar member={member} />
            <span className="text-sm text-foreground font-medium truncate">{member.username}</span>
            <span className={`ml-auto text-xs shrink-0 ${statusColor(status)}`}>{statusLabel(status)}</span>
        </button>
    );
}

export function MemberList({ members, isLoadingMembers, isSearching, searchQuery, isSubmitting, getMemberStatus, onMemberClick }: MemberListProps) {
    return (
        <div className="max-h-56 overflow-y-auto rounded-lg border border-edge bg-surface">
            {isLoadingMembers && members.length === 0 && <div className="px-3 py-4 text-center text-sm text-muted">Loading members...</div>}
            {isSearching && <div className="px-3 py-2 text-center text-xs text-muted">Searching...</div>}
            {members.map((member) => (
                <MemberRow key={member.discordId} member={member} status={getMemberStatus(member)}
                    isSubmitting={isSubmitting} onClick={() => onMemberClick(member)} />
            ))}
            {!isLoadingMembers && !isSearching && members.length === 0 && (
                <p className="px-3 py-4 text-center text-xs text-muted">
                    {searchQuery.trim() ? `No members matching "${searchQuery}"` : 'No members found'}
                </p>
            )}
        </div>
    );
}

function useCopypastaText(eventId: number) {
    const { data: event } = useEvent(eventId);

    return useMemo(() => {
        if (!event) return '';
        const d = new Date(event.startTime);
        const day = d.toLocaleDateString('en-US', { weekday: 'short' });
        const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':00', '');
        const lines = [`${event.title} — ${day} ${time}`];
        if (event.description) lines.push(event.description);
        const siteHost = window.location.host;
        lines.push(`${siteHost}/events/${event.id}`);
        return lines.join('\n');
    }, [event]);
}

export function CopypastaSection({ eventId }: { eventId: number }) {
    const copypastaText = useCopypastaText(eventId);

    const handleCopy = () => {
        void copyWithToast(copypastaText, {
            success: 'Copied to clipboard!',
            error: 'Failed to copy',
        });
    };

    return (
        <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-secondary mb-2">Copypasta</label>
            <div className="relative rounded-lg border border-edge bg-surface">
                <pre className="p-3 pr-16 text-xs text-foreground whitespace-pre-wrap font-mono leading-relaxed">{copypastaText}</pre>
                <div className="absolute top-2 right-2"><Button variant="secondary" size="sm" onClick={handleCopy}>Copy</Button></div>
            </div>
        </div>
    );
}
