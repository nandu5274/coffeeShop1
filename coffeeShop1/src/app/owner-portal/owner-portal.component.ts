import { CommonModule } from '@angular/common';
import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { HasuraApiService } from '../service/hasura.api.service';
import { WebSocketService } from '../service/WebSocket.service';
import { ENABLE_REDIS_CACHE } from '../common/constanst';
import {
  EMPLOYEE_PORTAL_BOXES,
  OWNER_PRIMARY_BOXES,
  OWNER_SECONDARY_BOXES,
  OwnerPortalBox,
  clearOwnerPwaSession,
  formatPwaCountdown,
  getOwnerPwaSessionRemainingSec,
  getPwaAppRole,
  isOwnerPwaSessionValid,
  isPwaAppMode,
  setPwaAppRole,
  startOwnerPwaSession,
  verifyOwnerPwaPassword
} from '../common/pwa-mode.utils';

@Component({
  selector: 'app-owner-portal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './owner-portal.component.html',
  styleUrls: ['./owner-portal.component.scss']
})
export class OwnerPortalComponent implements OnInit, OnDestroy {
  portalMode: 'owner' | 'employee' | 'locked' = 'locked';
  primaryBoxes: OwnerPortalBox[] = [];
  secondaryBoxes: OwnerPortalBox[] = [];
  ownerRemainingSec = 0;
  passwordInput = '';
  passwordError = '';
  showPasswordText = false;
  expiredNotice = '';
  copiedPath: string | null = null;

  // ---- Sales KPI strip (owner only) ----
  kpiLoading = false;
  todaySaleTotal = 0;
  currentMonthTotal = 0;
  currentMonthLabel = '';

  // ---- Edit Access (mirrors "Approve Login" in admin) ----
  editAccessBusy = false;
  editAccessDone = false;

  // ---- Collapsible Operations & Cafe Tools (collapsed by default) ----
  showOperationsTools = false;

  private sessionTimer?: number;
  private copyResetTimer?: number;

  constructor(
    private router: Router,
    private hasuraService: HasuraApiService,
    private webSocketService: WebSocketService
  ) { }

  ngOnInit(): void {
    this.syncPortalState();
  }

  private syncPortalState(): void {
    const role = getPwaAppRole();
    if (role === 'employee') {
      this.portalMode = 'employee';
      this.primaryBoxes = EMPLOYEE_PORTAL_BOXES;
      this.secondaryBoxes = [];
      this.stopSessionTimer();
      return;
    }

    if (role === 'owner' && isOwnerPwaSessionValid()) {
      this.activateOwnerView();
      return;
    }

    if (role === 'owner') {
      clearOwnerPwaSession();
      this.expiredNotice = 'Owner session ended after 1 hour. Please log in again.';
    }

    this.stopSessionTimer();
    this.portalMode = 'locked';
    this.primaryBoxes = [];
    this.secondaryBoxes = [];

    if (isPwaAppMode()) {
      setPwaAppRole(null);
      void this.router.navigate(['/'], { replaceUrl: true });
    }
  }

  private activateOwnerView(): void {
    this.portalMode = 'owner';
    this.primaryBoxes = OWNER_PRIMARY_BOXES;
    this.secondaryBoxes = OWNER_SECONDARY_BOXES;
    this.passwordError = '';
    this.expiredNotice = '';
    this.startSessionTimer();
    this.loadSalesKpis();
  }

  // ---- IST date helpers (5 AM shift cutoff — same as Dashboard) ----
  private getTodayIST(): { yyyymmdd: string; mmddyyyy: string; monthLabel: string } {
    const now = new Date();
    // Use browser locale string to get real IST wall-clock time
    const istTimeStr = now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' });
    const ist = new Date(istTimeStr);
    // Before 5 AM → operational shift belongs to the previous calendar day
    if (ist.getHours() < 5) {
      ist.setDate(ist.getDate() - 1);
    }
    const y = String(ist.getFullYear());
    const m = String(ist.getMonth() + 1).padStart(2, '0');
    const d = String(ist.getDate()).padStart(2, '0');
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'];
    return {
      yyyymmdd: `${y}-${m}-${d}`,
      mmddyyyy: `${m}-${d}-${y}`,
      monthLabel: monthNames[ist.getMonth()]
    };
  }

  private parseDateParts(raw: string | undefined | null): { year: string; month: number; day: number } | null {
    if (!raw) return null;
    let str = raw.trim();
    if (str.includes('T')) str = str.split('T')[0];
    if (str.includes(' ')) str = str.split(' ')[0];
    const parts = str.split(/[-\/]/);
    if (parts.length !== 3) return null;

    if (parts[0].length === 4) {
      return {
        year: parts[0],
        month: parseInt(parts[1], 10) - 1,
        day: parseInt(parts[2], 10)
      };
    }
    if (parts[2].length === 4) {
      return {
        year: parts[2],
        month: parseInt(parts[0], 10) - 1,
        day: parseInt(parts[1], 10)
      };
    }
    return null;
  }

  async loadSalesKpis(): Promise<void> {
    if (this.kpiLoading) return;
    this.kpiLoading = true;
    try {
      const { yyyymmdd, mmddyyyy, monthLabel } = this.getTodayIST();
      this.currentMonthLabel = monthLabel;

      const [curY, curM, curD] = yyyymmdd.split('-');
      const curMonthIdx = parseInt(curM, 10) - 1;
      const curDayNum = parseInt(curD, 10);

      let allPayments: any[] = [];
      let allReports: any[] = [];
      let usedRedis = false;

      if (ENABLE_REDIS_CACHE) {
        const cachedHistorical = await this.hasuraService.fetchRedisDashboardData().catch(() => null);
        if (cachedHistorical && cachedHistorical.cachedDate === mmddyyyy) {
          const [todayPaymentsRes, todayReportsRes] = await Promise.all([
            firstValueFrom(this.hasuraService.getTodayPaymentDetailsFromAlive(yyyymmdd, mmddyyyy)).catch(() => null),
            firstValueFrom(this.hasuraService.getTodayDailySalesReportFromAlive(yyyymmdd, mmddyyyy)).catch(() => null)
          ]);
          const todayPayments = todayPaymentsRes?.data?.payment_details || [];
          const todayReports = todayReportsRes?.data?.daily_sales_reports || todayReportsRes?.data?.daily_sales_report || [];
          allPayments = [...todayPayments, ...(cachedHistorical.payments || [])];
          allReports = [...todayReports, ...(cachedHistorical.dailyReports || [])];
          usedRedis = true;
        }
      }

      if (!usedRedis) {
        const [paymentsRes, reportsRes] = await Promise.all([
          firstValueFrom(this.hasuraService.getPaymentDetailsFromAlive()).catch(() => null),
          firstValueFrom(this.hasuraService.getDailySalesReportFromAlive()).catch(() => null)
        ]);
        allPayments = paymentsRes?.data?.payment_details || [];
        allReports = reportsRes?.data?.daily_sales_reports || reportsRes?.data?.daily_sales_report || [];
      }

      // Compute Today's Sale and Current Month Sale identically to Dashboard (paidAmount + platformAmount)
      let todayPaid = 0;
      let todayActual = 0;
      let monthPaid = 0;

      allPayments.forEach((p: any) => {
        const parsed = this.parseDateParts(p.created_at);
        if (!parsed) return;
        if (parsed.year === curY && parsed.month === curMonthIdx) {
          const paid = Number(p.paid_amount) || 0;
          const actual = Number(p.actual_amount) || 0;
          monthPaid += paid;
          if (parsed.day === curDayNum) {
            todayPaid += paid;
            todayActual += actual;
          }
        }
      });

      let todayPlatform = 0;
      let monthPlatform = 0;

      allReports.forEach((r: any) => {
        const parsed = this.parseDateParts(r.report_date || r.created_at);
        if (!parsed) return;
        if (parsed.year === curY && parsed.month === curMonthIdx) {
          const pTot = r.platform_total != null
            ? Number(r.platform_total)
            : ((Number(r.swiggy_amount) || 0) + (Number(r.zomato_amount) || 0) + (Number(r.swiggy_dine_in_amount) || 0) + (Number(r.dstrict_amount) || 0));
          monthPlatform += pTot;
          if (parsed.day === curDayNum) {
            todayPlatform += pTot;
          }
        }
      });

      const todayGrand = todayPaid + todayPlatform;
      this.todaySaleTotal = todayGrand > 0 ? todayGrand : todayActual;
      this.currentMonthTotal = monthPaid + monthPlatform;
    } catch {
      // Silently fail — KPIs stay as-is
    } finally {
      this.kpiLoading = false;
    }
  }

  formatCurrency(val: number): string {
    // Show full Indian number format — ₹7,34,000 (no K/L abbreviations)
    return '₹' + Math.round(val).toLocaleString('en-IN');
  }

  private startSessionTimer(): void {
    this.stopSessionTimer();
    this.ownerRemainingSec = getOwnerPwaSessionRemainingSec();
    if (this.ownerRemainingSec <= 0) {
      this.handleSessionExpired();
      return;
    }
    this.sessionTimer = window.setInterval(() => {
      if (this.portalMode !== 'owner') {
        this.stopSessionTimer();
        return;
      }
      const rem = getOwnerPwaSessionRemainingSec();
      this.ownerRemainingSec = rem;
      if (rem <= 0) {
        this.handleSessionExpired();
      }
    }, 1000);
  }

  private stopSessionTimer(): void {
    if (this.sessionTimer !== undefined) {
      window.clearInterval(this.sessionTimer);
      this.sessionTimer = undefined;
    }
    this.ownerRemainingSec = 0;
  }

  private handleSessionExpired(): void {
    clearOwnerPwaSession();
    setPwaAppRole(null);
    this.stopSessionTimer();
    this.portalMode = 'locked';
    this.primaryBoxes = [];
    this.secondaryBoxes = [];
    this.passwordInput = '';
    this.expiredNotice = 'Owner session ended after 1 hour. Signed out automatically.';
    if (isPwaAppMode()) {
      void this.router.navigate(['/'], { replaceUrl: true });
    }
  }

  submitUnlock(): void {
    if (!verifyOwnerPwaPassword(this.passwordInput)) {
      this.passwordError = 'Incorrect password. Please try again.';
      return;
    }
    startOwnerPwaSession();
    this.passwordInput = '';
    this.passwordError = '';
    this.showPasswordText = false;
    this.activateOwnerView();
  }

  get ownerCountdownText(): string {
    return formatPwaCountdown(this.ownerRemainingSec);
  }

  openPortal(box: OwnerPortalBox): void {
    if (this.portalMode === 'owner' && !isOwnerPwaSessionValid()) {
      this.handleSessionExpired();
      return;
    }
    void this.router.navigate([box.path], {
      queryParams: box.queryParams
    });
  }

  copyPortalLink(box: OwnerPortalBox, event: Event): void {
    event.stopPropagation();
    const qs = box.queryParams && Object.keys(box.queryParams).length
      ? `?${new URLSearchParams(box.queryParams).toString()}`
      : '';
    const fullUrl = `${window.location.origin}${box.path}${qs}`;
    this.writeClipboard(fullUrl).then(() => {
      this.copiedPath = box.path;
      if (this.copyResetTimer !== undefined) {
        window.clearTimeout(this.copyResetTimer);
      }
      this.copyResetTimer = window.setTimeout(() => {
        if (this.copiedPath === box.path) {
          this.copiedPath = null;
        }
      }, 2200);
    });
  }

  private writeClipboard(text: string): Promise<void> {
    if (navigator.clipboard?.writeText) {
      return navigator.clipboard.writeText(text).catch(() => this.fallbackCopyText(text));
    }
    return this.fallbackCopyText(text);
  }

  private fallbackCopyText(text: string): Promise<void> {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    } catch {
      // Ignore copy fallback failure on locked-down webviews
    }
    return Promise.resolve();
  }

  approveEditAccess(): void {
    if (this.editAccessBusy) return;
    this.editAccessBusy = true;
    this.hasuraService.updateConfigByType('edit', 'true').subscribe({
      next: () => {
        this.webSocketService.sendMessage('editApproved');
        this.editAccessBusy = false;
        this.editAccessDone = true;
        window.setTimeout(() => { this.editAccessDone = false; }, 3000);
      },
      error: () => { this.editAccessBusy = false; }
    });
  }

  switchToRolePrompt(): void {
    clearOwnerPwaSession();
    setPwaAppRole(null);
    this.stopSessionTimer();
    void this.router.navigate(['/'], { replaceUrl: true });
  }

  openCustomerStorefront(): void {
    clearOwnerPwaSession();
    setPwaAppRole('customer');
    this.stopSessionTimer();
    void this.router.navigate(['/'], { replaceUrl: true });
  }

  @HostListener('window:focus')
  @HostListener('document:visibilitychange')
  onResume(): void {
    if (document.visibilityState === 'hidden') {
      return;
    }
    if (this.portalMode === 'owner' && !isOwnerPwaSessionValid()) {
      this.handleSessionExpired();
    }
  }

  ngOnDestroy(): void {
    this.stopSessionTimer();
    if (this.copyResetTimer !== undefined) {
      window.clearTimeout(this.copyResetTimer);
      this.copyResetTimer = undefined;
    }
  }
}
