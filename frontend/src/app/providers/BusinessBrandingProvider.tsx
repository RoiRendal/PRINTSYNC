import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import bundledBrandLogo from '../../assets/brand-logo.png';
import { DEFAULT_BUSINESS_DISPLAY_NAME, DEFAULT_CURRENCY_SYMBOL } from '../../shared/constants/branding';
import { settingsApi } from '../../features/settings/api/settingsApi';
import type { BusinessSettings } from '../../features/settings/api/settingsApi';
import type { QuantityDiscountTier } from '@printsync/shared-types';
import { DEFAULT_BUY_X_GET_ONE_THRESHOLD, DEFAULT_QUANTITY_DISCOUNT_TIERS } from '../../shared/constants/posDiscounts';
import { ApiError } from '../../shared/api/errors';
import { useAuth } from '../../app/stores/useAuthStore';

type BusinessBrandingContextValue = {
  businessDisplayName: typeof DEFAULT_BUSINESS_DISPLAY_NAME;
  businessAddress: string;
  /** Saves only the editable, branch-specific receipt address. */
  setBusinessAddress: (address: string) => Promise<void>;
  /** The project-bundled brand logo is shared by both branches. */
  businessLogoUrl: string;
  vatRate: number;
  setVatRate: (rate: number) => Promise<void>;
  /** Philippine peso is the only supported currency. */
  currencySymbol: typeof DEFAULT_CURRENCY_SYMBOL;
  quantityDiscountTiers: QuantityDiscountTier[];
  buyXGetOneThreshold: number;
  setDiscountSettings: (tiers: QuantityDiscountTier[], threshold: number) => Promise<void>;
  brandingError: string | null;
  /** Reloads the explicit branch selected on the Settings page. */
  loadBranchSettings: () => Promise<BusinessSettings>;
};

const BusinessBrandingContext = createContext<BusinessBrandingContextValue | null>(null);

export function BusinessBrandingProvider({ children }: { children: React.ReactNode }) {
  const [businessAddress, setBusinessAddress] = useState('');
  const [vatRate, setVatRate] = useState(12);
  const [quantityDiscountTiers, setQuantityDiscountTiers] = useState(DEFAULT_QUANTITY_DISCOUNT_TIERS);
  const [buyXGetOneThreshold, setBuyXGetOneThreshold] = useState(DEFAULT_BUY_X_GET_ONE_THRESHOLD);
  const [brandingError, setBrandingError] = useState<string | null>(null);
  const { currentUser } = useAuth();

  const applyBranchSettings = useCallback((settings: Pick<BusinessSettings, 'address' | 'vatRate' | 'quantityDiscountTiers' | 'buyXGetOneThreshold'>) => {
    setBusinessAddress(settings.address);
    setVatRate(settings.vatRate);
    setQuantityDiscountTiers(settings.quantityDiscountTiers);
    setBuyXGetOneThreshold(settings.buyXGetOneThreshold);
    setBrandingError(null);
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    let mounted = true;
    void settingsApi.getBranchBranding()
      .then((branding) => {
        if (!mounted) return;
        applyBranchSettings(branding);
      })
      .catch((error: unknown) => {
        if (mounted) setBrandingError(error instanceof ApiError ? error.message : 'Business defaults could not be loaded.');
      });
    return () => { mounted = false; };
  }, [currentUser?.branchId, applyBranchSettings]);

  const loadBranchSettings = useCallback(async () => {
    try {
      const settings = await settingsApi.getBusiness();
      applyBranchSettings(settings);
      return settings;
    } catch (error) {
      setBrandingError(error instanceof ApiError ? error.message : 'Business settings could not be loaded.');
      throw error;
    }
  }, [applyBranchSettings]);

  const setBusinessAddressCallback = useCallback(async (address: string) => {
    const settings = await settingsApi.updateBusiness({ address });
    setBusinessAddress(settings.address);
    setBrandingError(null);
  }, []);

  const setVatRateCallback = useCallback(async (rate: number) => {
    const settings = await settingsApi.updateBusiness({ vatRate: rate });
    setVatRate(settings.vatRate);
    setBrandingError(null);
  }, []);

  const setDiscountSettings = useCallback(async (tiers: QuantityDiscountTier[], threshold: number) => {
    const settings = await settingsApi.updateBusiness({ quantityDiscountTiers: tiers, buyXGetOneThreshold: threshold });
    setQuantityDiscountTiers(settings.quantityDiscountTiers);
    setBuyXGetOneThreshold(settings.buyXGetOneThreshold);
    setBrandingError(null);
  }, []);

  const value = useMemo<BusinessBrandingContextValue>(
    () => ({
      businessDisplayName: DEFAULT_BUSINESS_DISPLAY_NAME,
      businessAddress,
      setBusinessAddress: setBusinessAddressCallback,
      businessLogoUrl: bundledBrandLogo,
      vatRate,
      setVatRate: setVatRateCallback,
      currencySymbol: DEFAULT_CURRENCY_SYMBOL,
      quantityDiscountTiers,
      buyXGetOneThreshold,
      setDiscountSettings,
      brandingError,
      loadBranchSettings,
    }),
    [businessAddress, setBusinessAddressCallback, vatRate, setVatRateCallback, quantityDiscountTiers, buyXGetOneThreshold, setDiscountSettings, brandingError, loadBranchSettings],
  );

  return (
    <BusinessBrandingContext.Provider value={value}>
      {children}
    </BusinessBrandingContext.Provider>
  );
}

export function useBusinessBranding(): BusinessBrandingContextValue {
  const ctx = useContext(BusinessBrandingContext);
  if (!ctx) throw new Error('useBusinessBranding must be used within BusinessBrandingProvider');
  return ctx;
}
