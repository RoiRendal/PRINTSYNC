import { apiClient, type ApiClient } from '../../../shared/api/client';
import type { BranchBranding, BusinessSettings, BusinessSettingsInput, PublicBranding } from '@printsync/shared-types';

export type { BranchBranding, BusinessSettings, PublicBranding };

export function createSettingsApi(client: ApiClient = apiClient) {
  return {
    /**
     * Unauthenticated fixed company identity. The logo is bundled with the
     * frontend, and operational settings remain behind authenticated endpoints.
     */
    getPublicBranding: () => client.get<PublicBranding>('/branding'),
    /**
     * The signed-in caller's branch address and POS defaults, plus fixed brand and
     * currency values.
     *
     * This is what the app header and every printed receipt use. The branch comes
     * from the session on the server, never from a parameter, so a client cannot ask
     * for another shop's identity — and cannot accidentally print one.
     */
    getBranchBranding: () => client.get<BranchBranding>('/branding/current'),
    getBusiness: () => client.get<BusinessSettings>('/settings'),
    /** Update only editable branch settings. */
    updateBusiness: (payload: BusinessSettingsInput) =>
      client.patch<BusinessSettings, typeof payload>('/settings', payload),
  };
}

export const settingsApi = createSettingsApi();
