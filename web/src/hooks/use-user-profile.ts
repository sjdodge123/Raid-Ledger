import { useQuery } from "@tanstack/react-query";
import {
  getUserProfile,
  getUserHeartedGames,
  getUserSteamLibrary,
  getUserSteamWishlist,
  getUserEventSignups,
  getUserActivity,
} from "../lib/api-client";
import { useInfiniteList } from "./use-infinite-list";
import { useAuth, useViewerCacheScope } from "./use-auth";
import type {
  UserProfileDto,
  UserHeartedGamesResponseDto,
  UserEventSignupsResponseDto,
  ActivityPeriod,
  UserActivityResponseDto,
  SteamLibraryResponseDto,
  SteamWishlistResponseDto,
} from "@raid-ledger/contract";

const PREVIEW_LIMIT = 10;

/**
 * ROK-2332: hearted games, Steam library and Steam wishlist are sign-in only
 * (the api answers 401 to anonymous viewers), so their queries never fire
 * while signed out. When the owner turned `show_activity` off the api keeps
 * the shape and empties the data, so the sections fall back to their
 * existing empty rendering.
 */
export function useIsSignedIn(): boolean {
  return !!useAuth().user;
}

/**
 * Fetch a user's public profile by ID (ROK-181).
 */
export function useUserProfile(userId: number | undefined) {
  // ROK-1734: viewer-scoped — members get raw discordId, anonymous a projection.
  const viewer = useViewerCacheScope();
  return useQuery<UserProfileDto>({
    queryKey: ["userProfile", userId, viewer],
    queryFn: async () => {
      if (!userId) throw new Error("User ID required");
      return getUserProfile(userId);
    },
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * ROK-745: Fetch first 10 hearted games for inline preview.
 */
export function useUserHeartedGames(userId: number | undefined) {
  const signedIn = useIsSignedIn();
  return useQuery<UserHeartedGamesResponseDto>({
    queryKey: ["userHeartedGames", userId, "preview"],
    queryFn: async () => {
      if (!userId) throw new Error("User ID required");
      return getUserHeartedGames(userId, 1, PREVIEW_LIMIT);
    },
    enabled: !!userId && signedIn,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * ROK-745: Fetch full hearted games list (infinite scroll inside modal).
 */
export function useUserHeartedGamesModal(userId: number | undefined, enabled: boolean) {
  const signedIn = useIsSignedIn();
  return useInfiniteList({
    queryKey: ["userHeartedGames", userId, "modal"],
    queryFn: async (page: number) => {
      if (!userId) throw new Error("User ID required");
      return getUserHeartedGames(userId, page, 20);
    },
    enabled: !!userId && enabled && signedIn,
  });
}

/**
 * ROK-745: Fetch first 10 Steam library entries for inline preview.
 */
export function useUserSteamLibrary(userId: number | undefined) {
  const signedIn = useIsSignedIn();
  return useQuery<SteamLibraryResponseDto>({
    queryKey: ["userSteamLibrary", userId, "preview"],
    queryFn: async () => {
      if (!userId) throw new Error("User ID required");
      return getUserSteamLibrary(userId, 1, PREVIEW_LIMIT);
    },
    enabled: !!userId && signedIn,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * ROK-745: Fetch full Steam library (infinite scroll inside modal).
 */
export function useUserSteamLibraryModal(userId: number | undefined, enabled: boolean) {
  const signedIn = useIsSignedIn();
  return useInfiniteList({
    queryKey: ["userSteamLibrary", userId, "modal"],
    queryFn: async (page: number) => {
      if (!userId) throw new Error("User ID required");
      return getUserSteamLibrary(userId, page, 20);
    },
    enabled: !!userId && enabled && signedIn,
  });
}

/**
 * ROK-418: Fetch first 10 Steam wishlist entries for inline preview.
 */
export function useUserSteamWishlist(userId: number | undefined) {
  const signedIn = useIsSignedIn();
  return useQuery<SteamWishlistResponseDto>({
    queryKey: ["userSteamWishlist", userId, "preview"],
    queryFn: async () => {
      if (!userId) throw new Error("User ID required");
      return getUserSteamWishlist(userId, 1, PREVIEW_LIMIT);
    },
    enabled: !!userId && signedIn,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * ROK-418: Fetch full Steam wishlist (infinite scroll inside modal).
 */
export function useUserSteamWishlistModal(userId: number | undefined, enabled: boolean) {
  const signedIn = useIsSignedIn();
  return useInfiniteList({
    queryKey: ["userSteamWishlist", userId, "modal"],
    queryFn: async (page: number) => {
      if (!userId) throw new Error("User ID required");
      return getUserSteamWishlist(userId, page, 20);
    },
    enabled: !!userId && enabled && signedIn,
  });
}

/**
 * ROK-299: Fetch upcoming events a user has signed up for.
 */
export function useUserEventSignups(userId: number | undefined) {
  return useQuery<UserEventSignupsResponseDto>({
    queryKey: ["userEventSignups", userId],
    queryFn: async () => {
      if (!userId) throw new Error("User ID required");
      return getUserEventSignups(userId);
    },
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * ROK-443: Fetch a user's game activity (recently played games).
 */
export function useUserActivity(
  userId: number | undefined,
  period: ActivityPeriod,
) {
  return useQuery<UserActivityResponseDto>({
    queryKey: ["userActivity", userId, period],
    queryFn: async () => {
      if (!userId) throw new Error("User ID required");
      return getUserActivity(userId, period);
    },
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
  });
}
