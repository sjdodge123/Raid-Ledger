import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { PluginInfoDto } from '@raid-ledger/contract';
import {
    getPlugins,
    installPlugin,
    uninstallPlugin,
    activatePlugin,
    deactivatePlugin,
} from '../lib/api-client';
import { getAuthToken } from './use-auth';
import { GAMES_DISCOVER_QUERY_KEY } from './use-games-discover';

function usePluginMutations() {
    const queryClient = useQueryClient();
    const invalidatePlugins = () => {
        queryClient.invalidateQueries({ queryKey: ['admin', 'plugins'] });
        queryClient.invalidateQueries({ queryKey: ['system', 'status'] });
        // Plugins own discover rows (AI-curated rows, ROK-2426): refetch so a
        // toggle shows or hides them now, not when the 5-min staleTime lapses.
        queryClient.invalidateQueries({ queryKey: GAMES_DISCOVER_QUERY_KEY });
    };

    return {
        install: useMutation<void, Error, string>({ mutationFn: installPlugin, onSuccess: invalidatePlugins }),
        uninstall: useMutation<void, Error, string>({ mutationFn: uninstallPlugin, onSuccess: invalidatePlugins }),
        activate: useMutation<void, Error, string>({ mutationFn: activatePlugin, onSuccess: invalidatePlugins }),
        deactivate: useMutation<void, Error, string>({ mutationFn: deactivatePlugin, onSuccess: invalidatePlugins }),
    };
}

export function usePluginAdmin() {
    const plugins = useQuery<PluginInfoDto[]>({
        queryKey: ['admin', 'plugins'],
        queryFn: getPlugins,
        enabled: !!getAuthToken(),
        staleTime: 30_000,
    });
    return { plugins, ...usePluginMutations() };
}
