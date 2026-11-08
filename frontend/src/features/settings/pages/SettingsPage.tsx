import React, { useEffect, useRef, useState } from 'react';
import { useTheme } from '../../../app/providers/ThemeProvider';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';
import { useNotifications } from '../../../app/providers/NotificationProvider';
import { businessInitials, BUSINESS_LOGO_CONTENT_TYPES, DEFAULT_BUSINESS_DISPLAY_NAME } from '../../../shared/constants/branding';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, SurfaceCard, Checkbox, DropdownMenu, Input, Label, NumberField, Select, SegmentedControl, Textarea } from '../../../shared/components/ui';
import type { DropdownOption } from '../../../shared/components/ui';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { showSuccessToast } from '../../../shared/lib/toast';
import { exportApi, type ExportPeriod, type ExportSummary } from '../api/exportApi';

/** A dropdown, not a switcher — the Boss's standing call for every new picker. */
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
  const { theme, setTheme } = useTheme();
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
    maxBusinessLogoBytes,
    brandingError,
  } = useBusinessBranding();
  const { settings, toggleStockAlerts, toggleExportAlerts } = useNotifications();
  const [companyDraft, setCompanyDraft] = useState(businessDisplayName);
  const [addressDraft, setAddressDraft] = useState(businessAddress);
  const [vatDraft, setVatDraft] = useState(String(vatRate));
  const [currencyDraft, setCurrencyDraft] = useState(currencySymbol);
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
  const logoFileInputRef = useRef<HTMLInputElement>(null);
  /**
   * The logo row can fail from either side — the upload, or the branding
   * provider behind it — and the banner shows whichever spoke. Hoisted out of
   * the JSX so the guard and the message read the same value; `brandingError` is
   * `string | null`, which the inline `||` could not narrow for the prop.
   */
  const logoError = logoUploadError || brandingError;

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
    <div className="mx-auto max-w-7xl space-y-5">
      <Card padding="lg" className="overflow-hidden">
        <CardHeader className="border-b pb-4">
          <CardTitle>Business identity</CardTitle>
          <CardDescription>Company name and logo shown in the header, login screen, and reports.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 pt-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.45fr)]">
          {/* space-y-4, not the page rhythm's space-y-5: inside a form the gap between field
              groups is ERPNext's 16px (Bootstrap's `.form-group { margin-bottom: 1rem }`). */}
          <div className="space-y-4">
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
              {/*
                A textarea, not an input: a Philippine street address with a
                barangay and a landmark naturally wraps, and a single-line box
                would hide the second line rather than let it be reviewed.

                It used to be a RAW `<textarea>` carrying a hand-written class string
                from before the ERPNext pass — `bg-app-surface` and
                `rounded-[var(--radius-control)]`, neither of which is a token that
                exists. It measured as a transparent box with a 0px radius and a stray
                1px grey border, i.e. a white field with grey edges on a white card,
                while every other field in the app is the filled, frameless control.
                It was the only field in the app that bypassed the primitive.
              */}
              <Textarea
                id="company-display-address"
                value={addressDraft}
                onChange={(e) => setAddressDraft(e.target.value)}
                rows={2}
                autoComplete="street-address"
                placeholder="Leave blank to print no address"
              />
            </label>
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

          <SurfaceCard className="p-4">
            <div className="flex items-center gap-4">
              {/* The logo stands on its own — no 80px rounded bordered tile. It
                  is the preview of what the sidebar and login screen print, not a
                  badge, and it now matches how those two render it.

                  When nothing is stored it shows the business initials, the same
                  mark the sidebar and login screen fall back to. There is no
                  bundled logo file to fall back on, and no "reset" — the only way
                  to change the logo is to upload one, which is why there is a
                  single button here. */}
              {businessLogoUrl === '' ? (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center text-2xl font-bold text-surface-gray-10 dark:text-app-accent-soft">
                  {businessInitials(businessDisplayName)}
                </div>
              ) : (
                <img src={businessLogoUrl} alt="" className="h-14 w-14 shrink-0 object-contain" />
              )}
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-xs font-semibold text-ink-gray-8">Business logo</p>
                <p className="text-xs leading-relaxed text-ink-gray-6">
                  Stored in Supabase Storage, up to{' '}
                  <span className="font-mono text-2xs">{Math.round(maxBusinessLogoBytes / (1024 * 1024))} MB</span>. Upload a new
                  image to replace the current logo.
                </p>
                <input ref={logoFileInputRef} type="file" accept={BUSINESS_LOGO_CONTENT_TYPES.join(',')} className="sr-only" onChange={handleBusinessLogoFile} />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" disabled={isUploadingLogo} onClick={() => logoFileInputRef.current?.click()}>
                    {isUploadingLogo ? 'Uploading…' : 'Upload image'}
                  </Button>
                </div>
                {logoError && <InlineAlert variant="inline" message={logoError} />}
              </div>
            </div>
          </SurfaceCard>
        </CardContent>
      </Card>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)]">
        <Card padding="lg" className="overflow-hidden">
          <CardHeader className="border-b pb-4">
          <CardTitle>Business Defaults</CardTitle>
          <CardDescription>System-wide values applied to POS transactions and reports.</CardDescription>
          </CardHeader>
          <CardContent className="grid min-w-0 gap-5 pt-5 lg:grid-cols-2">
            <div className="space-y-4">
              {/*
                ⚠ A `<div>`, not a `<label htmlFor>`: `NumberField` contains
                BUTTONS, and a label forwards a click anywhere inside it to its
                first one. The field is named by `aria-label` instead, and the
                `id` is kept for anything else that points at it.
              */}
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
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={handleSaveDefaults}>Save defaults</Button>
              </div>
              {defaultsError && <InlineAlert variant="inline" message={defaultsError} />}
            </div>

            <SurfaceCard className="space-y-4 p-4">
              <h3 className="label-caps text-ink-gray-6">Current Defaults</h3>
              <div className="space-y-3 text-2xs">
                <div className="flex justify-between gap-3"><span className="font-regular text-ink-gray-6">VAT Rate</span><span className="tabular-nums font-medium text-ink-gray-8">{vatRate}%</span></div>
                <div className="flex justify-between gap-3"><span className="font-regular text-ink-gray-6">Currency</span><span className="tabular-nums font-medium text-ink-gray-8">{currencySymbol}</span></div>
              </div>
            </SurfaceCard>
          </CardContent>
        </Card>

        <Card variant="raised" padding="lg">
          <CardHeader>
            <CardTitle>Appearance</CardTitle>
            <CardDescription>Apply a persistent app color scheme.</CardDescription>
          </CardHeader>
          <SegmentedControl
            aria-label="Color scheme"
            fill
            value={theme}
            onChange={setTheme}
            options={([
              { value: 'light', label: 'light' },
              { value: 'dark', label: 'dark' },
              { value: 'system', label: 'system' },
            ])}
          />
        </Card>
      </div>

      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <Card padding="lg" className="overflow-hidden">
          <CardHeader className="border-b pb-4">
          <CardTitle>Data Export</CardTitle>
          <CardDescription>Download your business data as an Excel workbook for backup or analysis.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-5">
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
            {/*
              The period means something different here, and the detail line says
              so: inventory has no history to trim, so "Today" answers what
              happened to the stock rather than what is on the shelf.
            */}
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
          </CardContent>
        </Card>

        <Card variant="raised" padding="lg">
          <CardHeader>
            <CardTitle>Notifications</CardTitle>
            <CardDescription>Control operational alerts across exports and stock.</CardDescription>
          </CardHeader>
          {/*
            Checkboxes, not switches. ERPNext ships no switch in any of its 900+
            doctypes — `fieldtype: "Switch"` appears zero times across the whole
            framework, while `Check` appears 926 times, and its own settings
            screens are columns of plain checkboxes. The two toggles that used to
            be here were the last ones in the app; `ToggleSwitch` was a local
            function whose twelve lines had been copy-pasted into InsightPanel.
            Both copies are gone, and this is the shared Checkbox.
          */}
          <div className="space-y-3">
            <label className="flex cursor-pointer items-center gap-2 text-md font-medium text-ink-gray-8">
              <Checkbox checked={settings.exportAlertsEnabled} onChange={toggleExportAlerts} />
              Export Completion Alerts
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-md font-medium text-ink-gray-8">
              <Checkbox checked={settings.stockAlertsEnabled} onChange={toggleStockAlerts} />
              Stock Level Critical Warnings
            </label>
          </div>
        </Card>
      </div>
    </div>
  );
}
