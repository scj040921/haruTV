import type { DiscoveryPage } from './discovery';
import { request } from './client-api';
export async function loadDiscovery(query: string, signal: AbortSignal): Promise<DiscoveryPage> {
  return request<DiscoveryPage>(`/api/discover?${query}`, { signal });
}
