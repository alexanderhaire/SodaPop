import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_TIME_ZONE, type LoginInput, type PlatformInfoDto, type RegisterInput, type SessionDto, type UserDto } from "@sodapop/shared";
import { api } from "./api.ts";
import { setCalendarZone } from "./format.ts";

const SESSION_KEY = ["session"] as const;

const FALLBACK_PLATFORM: PlatformInfoDto = {
  demoMode: false,
  demoLogins: [],
  demoPassword: null,
  placementFeeBps: 0,
  servicingFeeMonthlyCents: 0,
  requireKycToFund: true,
  timeZone: DEFAULT_TIME_ZONE,
  practiceMarket: false,
};

/** Who is signed in. `ready` is false until the first answer arrives. */
export function useSession(): {
  ready: boolean;
  user: UserDto | null;
  managesStable: boolean;
  platform: PlatformInfoDto;
} {
  const query = useQuery({
    queryKey: SESSION_KEY,
    queryFn: () => api.get<SessionDto>("/session"),
    staleTime: 60_000,
  });
  const platform = query.data?.platform ?? FALLBACK_PLATFORM;
  // Every date on the page counts days the way the server does.
  setCalendarZone(platform.timeZone);
  return {
    ready: query.data !== undefined || query.isError,
    user: query.data?.user ?? null,
    managesStable: query.data?.managesStable ?? false,
    platform,
  };
}

/**
 * Signing in or out changes what every query is allowed to return, so the
 * whole cache is thrown away and the new session put in its place.
 */
function useSessionMutation<Input>(send: (input: Input) => Promise<SessionDto>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess(session) {
      queryClient.clear();
      queryClient.setQueryData(SESSION_KEY, session);
    },
  });
}

export const useSignIn = () => useSessionMutation((input: LoginInput) => api.post<SessionDto>("/auth/login", input));
export const useRegister = () =>
  useSessionMutation((input: RegisterInput) => api.post<SessionDto>("/auth/register", input));
export const useSignOut = () => useSessionMutation((_: void) => api.post<SessionDto>("/auth/logout"));

/** Run a change, then refetch everything on screen. Simple and always correct at this scale. */
export function useSave<Input, Output>(send: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    async onSuccess() {
      await queryClient.invalidateQueries();
    },
  });
}
