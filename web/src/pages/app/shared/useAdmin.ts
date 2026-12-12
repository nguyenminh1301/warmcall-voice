import { useApi } from '../../../api/client';
import type { AdminSessionResponse } from '@shared/api-types';

/** Whether the visitor holds an admin session. `ready` is false until the session check has answered. */
export function useAdmin(): { admin: boolean; ready: boolean } {
  const { data, loading } = useApi<AdminSessionResponse>('/api/admin/session');
  return { admin: data?.admin === true, ready: !loading };
}
