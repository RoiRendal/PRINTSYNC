import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../../../app/providers/ThemeProvider';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';
import { useNotifications } from '../../../app/providers/NotificationProvider';
import { businessInitials, BUSINESS_LOGO_CONTENT_TYPES, DEFAULT_BUSINESS_DISPLAY_NAME } from '../../../shared/constants/branding';
import { Button, Checkbox, DropdownMenu, Input, Label, NumberField, Select, Textarea } from '../../../shared/components/ui';
import type { DropdownOption } from '../../../shared/components/ui';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { EmptyState } from '../../../shared/components/feedback/EmptyState';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import { useAuthStore } from '../../../app/stores/useAuthStore';
import { inventoryApi, type InventoryCategory, type UnitOfMeasure } from '../../inventory/api/inventoryApi';
import { showSuccessToast } from '../../../shared/lib/toast';
import { exportApi, type ExportPeriod, type ExportSummary } from '../api/exportApi';
import { useAuth } from '../../../app/stores/useAuthStore';
import { useBranches } from '../../../shared/hooks/useBranches';
import { useUrlFilter } from '../../../shared/hooks/useUrlFilter';
import { BranchScopeBar } from '../../../shared/components/BranchScopeBar';
import type { QuantityDiscountTier } from '@printsync/shared-types';

const SETTINGS_TABS = [
  { id: 'business', label: 'Business' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'exports', label: 'Data Export' },
  { id: 'inventory', label: 'Inventory' },
] as const;

type SettingsTab = (typeof SETTINGS_TABS)[number]['id'];

function SettingsSection({ title, description, children }: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-4 px-4 py-5 sm:px-6">
      <div className="space-y-1">
        <h2 className="text-md font-semibold text-ink-gray-8">{title}</h2>
        {description && <p className="text-xs text-ink-gray-6">{description}</p>}
      </div>
      {children}
    </section>
  );
}

const PERIOD_OPTIONS: readonly DropdownOption<ExportPeriod>[] = [
  { value: 'all', label: 'All time' },
  { value: 'today', label: 'Today' },
];

/**
 * One row of the export list: what it downloads, what is inside it, and the
 * format.
 *
 * The detail line is where the totals appear, so the figure sits with the button
 * that produces it rather than in a separate block that has to be matched up by
 * eye.
 */
function ExportButton({ label, detail, onClick }: { label: string; detail: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-card)] border p-3 text-left hover:border-[var(--color-outline-gray-5)] hover:bg-[var(--color-surface-gray-2)] dark:hover:bg-[var(--app-tint-neutral)]"
    >
      <span className="min-w-0">
        <span className="block text-xs font-semibold text-ink-gray-8">{label}</span>
        {detail && (
          <span className="block text-2xs text-ink-gray-6">{detail}</span>
        )}
      </span>
      <span className="shrink-0 text-2xs text-ink-gray-6">XLSX</span>
    </button>
  );
}

export default function Settings() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const { branches } = useBranches();
  const [branchParam, setBranchParam] = useUrlFilter('branch', '');
  const branchScope = branchParam || undefined;
  const canReadInventory = useAuthStore((state) => state.permissions.includes('inventory.read'));
  const { theme, setTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<SettingsTab>('business');
  const tabRefs = useRef<Partial<Record<SettingsTab, HTMLButtonElement>>>({});

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const lastIndex = SETTINGS_TABS.length - 1;
    const nextIndex = {
      ArrowLeft: index === 0 ? lastIndex : index - 1,
      ArrowRight: index === lastIndex ? 0 : index + 1,
      Home: 0,
      End: lastIndex,
    }[event.key];
    if (typeof nextIndex !== 'number') return;

    event.preventDefault();
    const nextTab = SETTINGS_TABS[nextIndex].id;
    setActiveTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };
  const {
    businessDisplayName,
    setBusinessDisplayName,
    businessAddress,
    setBusinessAddress,
    businessLogoUrl,
    uploadBusinessLogo,
    vatRate,
    setVatRate,
    currencySymbol,
    setCurrencySymbol,
    quantityDiscountTiers,
    buyXGetOneThreshold,
    setDiscountSettings,
    maxBusinessLogoBytes,
    brandingError,
    loadBranchSettings,
  } = useBusinessBranding();
  const { settings, toggleStockAlerts, toggleExportAlerts } = useNotifications();
  const [companyDraft, setCompanyDraft] = useState(businessDisplayName);
  const [addressDraft, setAddressDraft] = useState(businessAddress);
  const [vatDraft, setVatDraft] = useState(String(vatRate));
  const [currencyDraft, setCurrencyDraft] = useState(currencySymbol);
  const [discountTiersDraft, setDiscountTiersDraft] = useState<QuantityDiscountTier[]>(quantityDiscountTiers);
  const [buyXThresholdDraft, setBuyXThresholdDraft] = useState(String(buyXGetOneThreshold));
  const [logoUploadError, setLogoUploadError] = useState('');
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [identityError, setIdentityError] = useState('');
  const [defaultsError, setDefaultsError] = useState('');
  const [exportError, setExportError] = useState('');
  /**
   * How much history the downloads cover.
   *
   * Defaults to the whole history on purpose: a backup tool that quietly handed
   * over one day of data and called it a success would be worse than useless.
   * Narrowing the download is something you ask for.
   */
  const [exportPeriod, setExportPeriod] = useState<ExportPeriod>('all');
  /** The totals the files themselves carry. `null` while loading, or not permitted. */
  const [exportSummary, setExportSummary] = useState<ExportSummary | null>(null);
  const [uoms, setUoms] = useState<UnitOfMeasure[]>([]);
  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  useEffect(() => {
    let active = true;
    void loadBranchSettings().then((branchSettings) => {
      if (!active) return;
      setCompanyDraft(branchSettings.businessName);
      setAddressDraft(branchSettings.address);
      setVatDraft(String(branchSettings.vatRate));
      setCurrencyDraft(branchSettings.currencySymbol);
      setDiscountTiersDraft(branchSettings.quantityDiscountTiers);
      setBuyXThresholdDraft(String(branchSettings.buyXGetOneThreshold));
    }).catch(() => {
      // `brandingError` carries the provider's user-facing load failure.
    });
    return () => { active = false; };
  }, [branchScope, loadBranchSettings]);
  const logoFileInputRef = useRef<HTMLInputElement>(null);
  /**
   * The logo row can fail from either side — the upload, or the branding
   * provider behind it — and the banner shows whichever spoke. Hoisted out of
   * the JSX so the guard and the message read the same value; `brandingError` is
   * `string | null`, which the inline `||` could not narrow for the prop.
   */
  const logoError = logoUploadError || brandingError;

  const loadInventoryCatalogs = async () => {
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const [loadedUoms, loadedCategories] = await Promise.all([
        inventoryApi.listUoms(),
        inventoryApi.listCategories(),
      ]);
      setUoms(loadedUoms);
      setCategories(loadedCategories);
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : 'Inventory catalogs could not be loaded.');
    } finally {
      setCatalogLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'inventory' && canReadInventory) void loadInventoryCatalogs();
  }, [activeTab, canReadInventory]);

  useEffect(() => {
    setCompanyDraft(businessDisplayName);
  }, [businessDisplayName]);

  useEffect(() => {
    setAddressDraft(businessAddress);
  }, [businessAddress]);

  useEffect(() => {
    setVatDraft(String(vatRate));
  }, [vatRate]);

  useEffect(() => {
    setCurrencyDraft(currencySymbol);
  }, [currencySymbol]);

  const handleSaveCompanyName = async () => {
    setIdentityError('');
    try {
      // Address is saved alongside the name because they are one record on screen
      // and one heading on a receipt. Two buttons would let a manager update the
      // shop's name and leave a stale address printed under it.
      await setBusinessDisplayName(companyDraft);
      await setBusinessAddress(addressDraft);
      showSuccessToast('Business identity saved');
    } catch (error) {
      setIdentityError(error instanceof Error ? error.message : 'Business identity could not be saved.');
    }
  };

  const handleSaveDefaults = async () => {
    setDefaultsError('');
    try {
      const rate = parseFloat(vatDraft);
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
        setDefaultsError('VAT rate must be between 0 and 100.');
        return;
      }
      const symbol = currencyDraft.trim();
      if (!symbol) {
        setDefaultsError('Currency symbol is required.');
        return;
      }
      await Promise.all([setVatRate(rate), setCurrencySymbol(symbol)]);
      showSuccessToast('Business defaults saved');
    } catch (error) {
      setDefaultsError(error instanceof Error ? error.message : 'Defaults could not be saved.');
    }
  };

  const handleSaveDiscounts = async () => {
    setDefaultsError('');
    const threshold = Number(buyXThresholdDraft);
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100000) {
      setDefaultsError('The Buy X, Get 1 threshold must be a whole number from 1 to 100,000.');
      return;
    }
    if (discountTiersDraft.some((tier) => !Number.isInteger(tier.minQuantity) || !Number.isInteger(tier.maxQuantity) || tier.minQuantity < 1 || tier.maxQuantity < tier.minQuantity || tier.maxQuantity > 100000 || !Number.isFinite(tier.percent) || tier.percent < 0 || tier.percent > 100)) {
      setDefaultsError('Each quantity tier needs a valid whole-number range and a percentage from 0 to 100.');
      return;
    }
    const sorted = [...discountTiersDraft].sort((a, b) => a.minQuantity - b.minQuantity);
    if (sorted.some((tier, index) => index > 0 && sorted[index - 1].maxQuantity >= tier.minQuantity)) {
      setDefaultsError('Quantity discount ranges cannot overlap.');
      return;
    }
    try {
      await setDiscountSettings(sorted, threshold);
      setDiscountTiersDraft(sorted);
      showSuccessToast('Discount offers saved');
    } catch (error) {
      setDefaultsError(error instanceof Error ? error.message : 'Discount offers could not be saved.');
    }
  };

  const handleBusinessLogoFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    setLogoUploadError('');
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!BUSINESS_LOGO_CONTENT_TYPES.includes(file.type as (typeof BUSINESS_LOGO_CONTENT_TYPES)[number])) {
      setLogoUploadError('Choose a PNG, JPG, WebP, or SVG image.');
      return;
    }
    if (file.size > maxBusinessLogoBytes) {
      setLogoUploadError(`Keep the logo under ${Math.round(maxBusinessLogoBytes / (1024 * 1024))} MB.`);
      return;
    }
    setIsUploadingLogo(true);
    try {
      await uploadBusinessLogo(file);
      showSuccessToast('Business logo updated');
    } catch (error) {
      setLogoUploadError(error instanceof Error ? error.message : 'The business logo could not be uploaded.');
    } finally {
      setIsUploadingLogo(false);
    }
  };

  /**
   * The totals shown beside the buttons, refreshed when the period changes.
   *
   * A failure is swallowed rather than shown as an error: the totals are a
   * convenience, and a banner saying "totals unavailable" over three buttons
   * that still work perfectly would read as a broken page.
   */
  useEffect(() => {
    let cancelled = false;
    exportApi
      .fetchSummary(exportPeriod)
      .then((summary) => {
        if (!cancelled) setExportSummary(summary);
      })
      .catch(() => {
        if (!cancelled) setExportSummary(null);
      });
    return () => {
      cancelled = true;
    };
  }, [exportPeriod]);

  /** `₱173,126.00` — the shop's own symbol, from branding. */
  const formatMoney = (value: number) =>
    `${currencySymbol}${value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  /** `25 orders · ₱173,126.00`, or `3 sales · ₱4,500.00`. */
  const describeTotal = (total: { count: number; total: number } | null, noun: string) => {
    if (!total) return '';
    const label = total.count === 1 ? noun : `${noun}s`;
    return `${total.count} ${label} · ${formatMoney(total.total)}`;
  };

  const handleExportOrders = async () => {
    setExportError('');
    try {
      await exportApi.downloadOrders(exportPeriod);
    } catch (error) {
      setExportError(
        error instanceof Error ? error.message : "We couldn't prepare the orders download. Please try again.",
      );
    }
  };

  const handleExportInventory = async () => {
    setExportError('');
    try {
      await exportApi.downloadInventory(exportPeriod);
    } catch (error) {
      setExportError(
        error instanceof Error ? error.message : "We couldn't prepare the inventory download. Please try again.",
      );
    }
  };

  const handleExportTransactions = async () => {
    setExportError('');
    try {
      await exportApi.downloadTransactions(exportPeriod);
    } catch (error) {
      setExportError(
        error instanceof Error ? error.message : "We couldn't prepare the sales download. Please try again.",
      );
    }
  };

  return (
    <div className="mx-auto min-w-0 max-w-7xl space-y-5">
    {currentUser?.canViewAllBranches && <BranchScopeBar value={branchScope} onChange={(next) => setBranchParam(next ?? '')} branches={branches} ownBranchId={currentUser.branchId ?? null} includeAllBranches={false} />}
    <div className="surface-panel rounded-[var(--radius-card)]">
      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex flex-wrap gap-x-4 border-b px-4 sm:gap-x-6 sm:px-6"
      >
        {SETTINGS_TABS.map(({ id, label }, index) => (
          <button
            key={id}
            ref={(node) => { if (node) tabRefs.current[id] = node; }}
            id={'settings-tab-' + id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            aria-controls={'settings-panel-' + id}
            tabIndex={activeTab === id ? 0 : -1}
            onClick={() => setActiveTab(id)}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
            className="min-h-11 cursor-pointer whitespace-nowrap border-b-2 border-transparent text-sm font-medium text-ink-gray-6 hover:text-ink-gray-8 aria-selected:border-current aria-selected:text-ink-gray-8"
          >
            {label}
          </button>
        ))}
      </div>

      <div
        id="settings-panel-business"
        role="tabpanel"
        aria-labelledby="settings-tab-business"
        hidden={activeTab !== 'business'}
        tabIndex={0}
        className="divide-y"
      >
        <SettingsSection title="Business identity" description="Company details used across PRINTSYNC and on receipts.">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block space-y-1.5" htmlFor="company-display-name">
              <Label as="span">Company name</Label>
              <Input
                id="company-display-name"
                type="text"
                value={companyDraft}
                onChange={(e) => setCompanyDraft(e.target.value)}
                autoComplete="organization"
              />
            </label>
            <label className="block space-y-1.5" htmlFor="company-display-address">
              <Label as="span">
                Address <span className="font-normal">— printed on receipts</span>
              </Label>
              <Textarea
                id="company-display-address"
                value={addressDraft}
                onChange={(e) => setAddressDraft(e.target.value)}
                rows={2}
                autoComplete="street-address"
                placeholder="Leave blank to print no address"
              />
            </label>
          </div>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={handleSaveCompanyName}>Save identity</Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setIdentityError('');
                  setCompanyDraft(DEFAULT_BUSINESS_DISPLAY_NAME);
                  setAddressDraft('');
                  void setBusinessDisplayName(DEFAULT_BUSINESS_DISPLAY_NAME)
                    .then(() => setBusinessAddress(''))
                    .catch((error: unknown) => {
                      setIdentityError(error instanceof Error ? error.message : 'Business identity could not be reset.');
                    });
                }}
              >
                Reset default
              </Button>
            </div>
            {identityError && <InlineAlert variant="inline" message={identityError} />}
          </div>
        </SettingsSection>
        <SettingsSection title="Business logo">
          <div className="flex items-center gap-4">
            {businessLogoUrl === '' ? (
              <div className="flex h-14 w-14 shrink-0 items-center justify-center text-2xl font-bold text-surface-gray-10 dark:text-app-accent-soft">
                {businessInitials(businessDisplayName)}
              </div>
            ) : (
              <img src={businessLogoUrl} alt="" className="h-14 w-14 shrink-0 object-contain" />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs leading-relaxed text-ink-gray-6">
                Maximum file size is{' '}
                <span className="font-mono text-2xs">{Math.round(maxBusinessLogoBytes / (1024 * 1024))} MB</span>. Upload a new
                image to replace the current logo.
              </p>
              <input ref={logoFileInputRef} type="file" accept={BUSINESS_LOGO_CONTENT_TYPES.join(',')} hidden onChange={handleBusinessLogoFile} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={isUploadingLogo} onClick={() => logoFileInputRef.current?.click()}>
                  {isUploadingLogo ? 'Uploading…' : 'Upload image'}
                </Button>
              </div>
              {logoError && <InlineAlert variant="inline" message={logoError} />}
            </div>
          </div>
        </SettingsSection>
        <SettingsSection title="Business Defaults" description="System-wide values applied to POS transactions and reports.">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label as="span">Default VAT Rate (%)</Label>
              <NumberField
                id="vat-rate"
                aria-label="Default VAT Rate (%)"
                min={0}
                max={100}
                value={vatDraft}
                onChange={(raw) => setVatDraft(raw)}
              />
              <p className="text-xs leading-relaxed text-ink-gray-6">
                New POS carts start with this rate. Staff can adjust the rate for an individual cart.
              </p>
            </div>
            <label className="block space-y-1.5" htmlFor="currency-symbol">
              <Label as="span">Currency Symbol</Label>
              <Select
                id="currency-symbol"
                value={currencyDraft}
                onChange={(e) => setCurrencyDraft(e.target.value)}
              >
                <option value="₱">₱ (Philippine Peso)</option>
                <option value="$">$ (US Dollar)</option>
                <option value="€">€ (Euro)</option>
                <option value="£">£ (British Pound)</option>
                <option value="¥">¥ (Japanese Yen)</option>
                <option value="₹">₹ (Indian Rupee)</option>
                <option value="A$">A$ (Australian Dollar)</option>
                <option value="C$">C$ (Canadian Dollar)</option>
              </Select>
              <span className="block text-xs leading-relaxed text-ink-gray-6">
                Shown beside prices and totals across the app; it does not convert amounts.
              </span>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={handleSaveDefaults}>Save defaults</Button>
          </div>
          {defaultsError && <InlineAlert variant="inline" message={defaultsError} />}
        </SettingsSection>
        <SettingsSection title="POS discount offers" description="Changes apply to new POS calculations for this branch. Cashiers can still turn each offer off per item.">
          <div className="space-y-4">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-ink-gray-8">Quantity discounts</h3>
              {discountTiersDraft.map((tier, index) => (
                <div key={index} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_1fr]">
                  <div className="space-y-1.5"><Label as="label" htmlFor={`discount-tier-${index}-min`}>Minimum quantity</Label><NumberField id={`discount-tier-${index}-min`} aria-label={`Discount tier ${index + 1} minimum quantity`} min={1} max={100000} value={String(tier.minQuantity)} onChange={(raw) => setDiscountTiersDraft((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, minQuantity: raw === '' ? 0 : Number(raw) } : row))} /></div>
                  <div className="space-y-1.5"><Label as="label" htmlFor={`discount-tier-${index}-max`}>Maximum quantity</Label><NumberField id={`discount-tier-${index}-max`} aria-label={`Discount tier ${index + 1} maximum quantity`} min={1} max={100000} value={String(tier.maxQuantity)} onChange={(raw) => setDiscountTiersDraft((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, maxQuantity: raw === '' ? 0 : Number(raw) } : row))} /></div>
                  <div className="space-y-1.5"><Label as="label" htmlFor={`discount-tier-${index}-percent`}>Discount (%)</Label><NumberField id={`discount-tier-${index}-percent`} aria-label={`Discount tier ${index + 1} percentage`} min={0} max={100} value={String(tier.percent)} onChange={(raw) => setDiscountTiersDraft((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, percent: raw === '' ? 0 : Number(raw) } : row))} /></div>
                </div>
              ))}
              {discountTiersDraft.length === 0 && <p className="text-xs text-ink-gray-6">No automatic quantity discounts. Cashiers can still enter a custom discount.</p>}
            </div>
            <div className="max-w-xs space-y-1.5">
              <Label as="label" htmlFor="buy-x-threshold">Buy X, get 1 free — qualifying quantity</Label>
              <NumberField id="buy-x-threshold" aria-label="Buy X, get 1 free qualifying quantity" min={1} max={100000} value={buyXThresholdDraft} onChange={setBuyXThresholdDraft} />
              <p className="text-xs text-ink-gray-6">One free item is added for each complete set of X paid items.</p>
            </div>
            <div className="flex flex-wrap gap-2"><Button type="button" onClick={handleSaveDiscounts}>Save discount offers</Button></div>
            {defaultsError && <InlineAlert variant="inline" message={defaultsError} />}
          </div>
        </SettingsSection>
      </div>

      <div
        id="settings-panel-appearance"
        role="tabpanel"
        aria-labelledby="settings-tab-appearance"
        hidden={activeTab !== 'appearance'}
        tabIndex={0}
      >
        <SettingsSection title="Appearance" description="Apply a persistent app color scheme.">
          <div className="grid gap-3 sm:grid-cols-3">
            {([
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
              { value: 'system', label: 'Use system setting' },
            ] as const).map(({ value, label }) => (
              <label key={value} className="flex min-h-10 cursor-pointer items-center gap-2 text-md font-medium text-ink-gray-8">
                <Checkbox checked={theme === value} onChange={() => setTheme(value)} />
                {label}
              </label>
            ))}
          </div>
        </SettingsSection>
      </div>

      <div
        id="settings-panel-notifications"
        role="tabpanel"
        aria-labelledby="settings-tab-notifications"
        hidden={activeTab !== 'notifications'}
        tabIndex={0}
      >
        <SettingsSection title="Notifications" description="Control operational alerts across exports and stock.">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-md font-medium text-ink-gray-8">
              <Checkbox checked={settings.exportAlertsEnabled} onChange={toggleExportAlerts} />
              Export Completion Alerts
            </label>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-md font-medium text-ink-gray-8">
              <Checkbox checked={settings.stockAlertsEnabled} onChange={toggleStockAlerts} />
              Stock Level Critical Warnings
            </label>
          </div>
        </SettingsSection>
      </div>

      <div
        id="settings-panel-exports"
        role="tabpanel"
        aria-labelledby="settings-tab-exports"
        hidden={activeTab !== 'exports'}
        tabIndex={0}
      >
        <SettingsSection title="Data Export" description="Download your business data as an Excel workbook for backup or analysis.">
          <div className="w-full space-y-3">
            {exportError && <InlineAlert variant="inline" message={exportError} />}
            <div className="flex items-center justify-between gap-3">
              <Label as="span">Download period</Label>
              <DropdownMenu
                value={exportPeriod}
                options={PERIOD_OPTIONS}
                onChange={setExportPeriod}
                ariaLabel="Download period"
              />
            </div>
            <ExportButton
              label="Export Orders"
              detail={describeTotal(exportSummary?.orders ?? null, 'order')}
              onClick={handleExportOrders}
            />
            <ExportButton
              label="Export Inventory"
              detail={exportPeriod === 'today' ? "Today's stock changes" : 'Current stock list'}
              onClick={handleExportInventory}
            />
            <ExportButton
              label="Export Transactions"
              detail={describeTotal(exportSummary?.transactions ?? null, 'sale')}
              onClick={handleExportTransactions}
            />
          </div>
        </SettingsSection>
      </div>

      <div
        id="settings-panel-inventory"
        role="tabpanel"
        aria-labelledby="settings-tab-inventory"
        hidden={activeTab !== 'inventory'}
        tabIndex={0}
      >
        <SettingsSection title="Inventory catalogs" description="Preview the units and categories available when managing inventory.">
          {!canReadInventory ? (
            <EmptyState title="Inventory access required" message="Your account does not have permission to view inventory catalogs." className="min-h-24" />
          ) : catalogLoading ? (
            <div className="space-y-6" aria-label="Loading inventory catalogs">
              <TableSkeleton columns={1} rows={4} />
              <TableSkeleton columns={1} rows={4} />
            </div>
          ) : catalogError ? (
            <ErrorState message={catalogError} onRetry={() => void loadInventoryCatalogs()} />
          ) : (
            <div className="space-y-6">
              <div className="space-y-3">
                <div className="flex min-h-8 items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-ink-gray-8">Units of measure</h3>
                  <Button type="button" variant="secondary" onClick={() => navigate('/uoms')}>Manage UOMs</Button>
                </div>
                {uoms.length > 0 ? (
                  <ul className="divide-y border-y">
                    {uoms.slice(0, 6).map((unit) => <li key={unit.id} className="py-2 text-sm text-ink-gray-7">{unit.name}</li>)}
                  </ul>
                ) : <EmptyState title="No units of measure" message="Add a UOM to make it available when setting up inventory items." className="min-h-24" />}
                {uoms.length > 6 && <p className="text-xs text-ink-gray-6">{uoms.length - 6} more available</p>}
              </div>
              <div className="space-y-3">
                <div className="flex min-h-8 items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-ink-gray-8">Inventory categories</h3>
                  <Button type="button" variant="secondary" onClick={() => navigate('/inventory/categories')}>Manage categories</Button>
                </div>
                {categories.length > 0 ? (
                  <ul className="divide-y border-y">
                    {categories.slice(0, 6).map((category) => <li key={category.id} className="py-2 text-sm text-ink-gray-7">{category.name}</li>)}
                  </ul>
                ) : <EmptyState title="No inventory categories" message="Add a category to make it available when setting up inventory items." className="min-h-24" />}
                {categories.length > 6 && <p className="text-xs text-ink-gray-6">{categories.length - 6} more available</p>}
              </div>
            </div>
          )}
        </SettingsSection>
      </div>
    </div>
    </div>
  );
}
