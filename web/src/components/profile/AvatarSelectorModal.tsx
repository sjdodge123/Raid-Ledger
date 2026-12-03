import type { JSX } from 'react';
import { AvatarUploadZone } from './AvatarUploadZone';
import { Modal } from '../ui/modal';
import { BottomSheet } from '../ui/bottom-sheet';
import { Button } from '../ui/button';
import { useMediaQuery } from '../../hooks/use-media-query';
import { DESKTOP_MQ } from '../../lib/breakpoints';

interface AvatarOption {
    url: string;
    label: string;
}

interface AvatarSelectorModalProps {
    isOpen: boolean;
    onClose: () => void;
    currentAvatarUrl: string;
    avatarOptions: AvatarOption[];
    onSelect: (url: string) => void;
    /** Full URL for displaying the custom avatar */
    customAvatarDisplayUrl?: string | null;
    onUpload?: (file: File) => void;
    onRemoveCustom?: () => void;
    isUploading?: boolean;
    uploadProgress?: number;
}

function AvatarGrid({ avatarOptions, currentAvatarUrl, onSelect, hasUpload }: {
    avatarOptions: AvatarOption[]; currentAvatarUrl: string; onSelect: (url: string) => void; hasUpload: boolean;
}) {
    if (avatarOptions.length === 0 && !hasUpload) {
        return (
            <div className="text-center py-8 text-dim">
                <p>No avatar options available.</p>
                <p className="text-xs mt-1">Link accounts or add characters to get avatar options.</p>
            </div>
        );
    }
    if (avatarOptions.length === 0) return null;
    return (
        <div className="avatar-selector-grid">
            {avatarOptions.map((option) => (
                <button key={option.url} type="button"
                    className={`avatar-selector-option ${currentAvatarUrl === option.url ? 'avatar-selector-option--selected' : ''}`}
                    onClick={() => onSelect(option.url)} title={option.label} aria-label={`Select avatar: ${option.label}`}>
                    <img src={option.url} alt={option.label} onError={(e) => { e.currentTarget.src = '/default-avatar.svg'; }} />
                    <span className="avatar-selector-option__label">{option.label}</span>
                </button>
            ))}
        </div>
    );
}

type BodyProps = Pick<AvatarSelectorModalProps, 'currentAvatarUrl' | 'avatarOptions' | 'onSelect' | 'customAvatarDisplayUrl' | 'onUpload' | 'onRemoveCustom' | 'isUploading' | 'uploadProgress'>;

/** Upload zone (ROK-220), the "or select existing" divider and the avatar grid. */
function AvatarSelectorBody({
    currentAvatarUrl, avatarOptions, onSelect, customAvatarDisplayUrl, onUpload, onRemoveCustom, isUploading = false, uploadProgress = 0,
}: BodyProps): JSX.Element {
    return (
        <>
            {onUpload && onRemoveCustom && (
                <div className="mb-4">
                    <AvatarUploadZone onFileSelected={onUpload} isUploading={isUploading} uploadProgress={uploadProgress}
                        currentCustomUrl={customAvatarDisplayUrl ?? null} onRemove={onRemoveCustom} />
                </div>
            )}
            {avatarOptions.length > 0 && (
                <div className="flex items-center gap-3 mb-4">
                    <div className="flex-1 h-px bg-edge-subtle" /><span className="text-xs text-dim">or select existing</span><div className="flex-1 h-px bg-edge-subtle" />
                </div>
            )}
            <AvatarGrid avatarOptions={avatarOptions} currentAvatarUrl={currentAvatarUrl} onSelect={onSelect} hasUpload={!!onUpload} />
        </>
    );
}

/**
 * Pick the primary avatar from the available sources. ROK-2344 (UX audit D2):
 * the shared overlays, split by viewport per §4.4 — `Modal` at ≥1024px
 * (`DESKTOP_MQ`), `BottomSheet` below — instead of a hand-rolled overlay.
 * Escape, ×, the backdrop and Done all call `onClose`, as before.
 */
export function AvatarSelectorModal({ isOpen, onClose, ...body }: AvatarSelectorModalProps): JSX.Element {
    const isDesktop = useMediaQuery(DESKTOP_MQ);
    const content = <AvatarSelectorBody {...body} />;
    const footer = <Button variant="ghost" onClick={onClose}>Done</Button>;
    if (isDesktop) {
        return <Modal isOpen={isOpen} onClose={onClose} title="Choose Avatar" footer={footer}>{content}</Modal>;
    }
    return <BottomSheet isOpen={isOpen} onClose={onClose} title="Choose Avatar" footer={footer} maxHeight="85vh">{content}</BottomSheet>;
}
