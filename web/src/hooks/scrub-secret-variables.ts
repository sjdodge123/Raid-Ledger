/**
 * Backlog 3380: `gcTime: 0` drops a settled mutation from the MutationCache only
 * once its last observer unmounts. While the form stays mounted, the observer's
 * result and `mutation.state.variables` still point at the variables object, so
 * the plaintext would sit in memory until the user navigates away.
 *
 * Pass the result as the mutation's `onSettled`: it blanks the named fields of
 * that same variables object in place on success AND on error. The mutation's
 * status, data and error are untouched, so callers reading `isSuccess`,
 * `isError` or a `mutateAsync` result see exactly what they saw before.
 */
export function scrubSecrets<K extends string>(...keys: readonly K[]) {
    return (_data: unknown, _error: unknown, variables: Record<K, string>): void => {
        for (const key of keys) variables[key] = '';
    };
}
