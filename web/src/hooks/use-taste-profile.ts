import { useQuery } from "@tanstack/react-query";
import { getTasteProfile } from "../lib/api-client";
import type { TasteProfileResponseDto } from "@raid-ledger/contract";
import { useIsSignedIn } from "./use-user-profile";

/**
 * ROK-949: Fetch a user's taste profile (radar + intensity + co-play
 * partners). Mirrors the 5-minute staleTime used by `useUserProfile`.
 * ROK-2332: the endpoint is sign-in only, so the query never fires while
 * signed out; for an owner who turned `show_activity` off the api zeroes the
 * intensity metrics and empties the co-play partners (ROK-2377 #35).
 */
export function useTasteProfile(userId: number | undefined) {
    const signedIn = useIsSignedIn();
    return useQuery<TasteProfileResponseDto>({
        queryKey: ["userTasteProfile", userId],
        queryFn: async () => {
            if (!userId) throw new Error("User ID required");
            return getTasteProfile(userId);
        },
        enabled: !!userId && signedIn,
        staleTime: 5 * 60 * 1000,
        retry: false,
    });
}
