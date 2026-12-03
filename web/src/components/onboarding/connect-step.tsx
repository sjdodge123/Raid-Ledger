import { useDiscordLinkAction } from '../../hooks/use-discord-link';
import { DiscordIcon } from '../icons/DiscordIcon';
import { Button } from '../ui/button';
import { BRAND_CTA_LABEL_CLS } from './brand-label-classes';


/**
 * Step 1: Connect Your Account (ROK-219 redesign).
 * Shows available auth providers. Currently Discord only.
 * Only displayed when user has no linked OAuth account.
 */
const CONNECT_ICON_PATH = 'M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1';

function ConnectHeader() {
    return (
        <div className="text-center">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-emerald-500/20 flex items-center justify-center">
                <svg className="w-8 h-8 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={CONNECT_ICON_PATH} />
                </svg>
            </div>
            <h2 className="text-2xl font-bold text-foreground">Connect Your Account</h2>
            <p className="text-muted mt-2">Link a gaming account to sync your profile, avatar, and friends.</p>
        </div>
    );
}

function DiscordConnectButton({ isRedirecting, onClick }: { isRedirecting: boolean; onClick: () => void }) {
    return (
        <Button variant="discord" size="lg" fullWidth onClick={onClick} loading={isRedirecting}
            disabled={isRedirecting} loadingLabel="Redirecting to Discord...">
            <span className={BRAND_CTA_LABEL_CLS}><DiscordIcon className="w-5 h-5" />Connect Discord</span>
        </Button>
    );
}

export function ConnectStep() {
    // ROK-1630: POST start → nonce hop (was a bare GET with no credential → raw 401 JSON page).
    const { linkDiscord, isPending } = useDiscordLinkAction();
    const handleDiscordConnect = () => { void linkDiscord(); };

    return (
        <div className="space-y-6">
            <ConnectHeader />
            <div className="max-w-sm mx-auto space-y-3">
                <DiscordConnectButton isRedirecting={isPending} onClick={handleDiscordConnect} />
                <p className="text-xs text-dim text-center mt-2">You can always link accounts later from your profile settings.</p>
            </div>
        </div>
    );
}
