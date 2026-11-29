import { DatePipe } from '@angular/common';
import { Component, HostListener, NgZone, ViewChild, OnInit, OnDestroy } from '@angular/core';
import { of } from 'rxjs';
import { catchError, timeout } from 'rxjs/operators';
import { DropboxService } from '../service/dropbox.service';
import { SharedService } from '../service/shared-service';
import { HasuraApiService } from '../service/hasura.api.service';
import { OrderArchiveService } from '../service/order-archive.service';
import { DataService } from '../service/data.service';
import {
  ColDef,
  ColGroupDef,
  GridApi,
  GridOptions,
  GridReadyEvent,
  ModuleRegistry,

} from "ag-grid-community";
import { ValueFormatterParams } from 'ag-grid-community';
import { AgGridAngular } from 'ag-grid-angular'; // Angular Data Grid Component
// Column Definition Type Inter
import { AdminResponseData } from '../interfaces/admin-reponse-data';
import { WebSocketService } from '../service/WebSocket.service';
import { OcrService } from '../service/ocr.service';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { PAYMENT_TRIGGER_YOUR_ADMIN_SECRET } from '../common/constanst';
import {
  KUBERA_HEALTH_MASTER_OTP,
  ORDER_DELETE_PASSWORD,
  VAULT_CREDENTIALS,
  VAULT_OTP_RECIPIENT_EMAIL,
  VaultCategory,
  VaultCredentialEntry
} from '../common/vault';
export interface SystemLinkItem {
  title: string;
  path: string;
  queryParams?: Record<string, string>;
  category: 'staff' | 'store' | 'analytics';
  icon: string;
  description: string;
  badge: string;
  badgeClass?: string;
  isExternal?: boolean;
}

@Component({
  selector: 'app-admin',
  templateUrl: './admin.component.html',
  styleUrls: ['./admin.component.scss']
})
export class AdminComponent implements OnInit, OnDestroy {
  // Authentication  // Security Authentication Gate
  public isAuthenticated: boolean = false;
  public passwordInput: string = '';
  public loginErrorMsg: string | null = null;

  selectedTab: string = 'inventory';
  loggedIn: boolean = false;
  pageType:any="admin";
  currentDateTimeInIST:any
  public gridApi!: GridApi;
  showSpinner: boolean = false;
  showPaidSpinner: boolean = false;
  printValue:any
  TotalPaidAmount:any = 0;
  TotalCashAmount:any = 0;
  TotalOnlineAMpunt:any = 0;
  TotalActualAmount:any = 0;
  phoneNumber: any;
  bankingName: any;
  transactionId: any;
  utr: any;
  debitedAccount: string | undefined;

  public activeLinkCategory: string = 'all';
  public linkSearchQuery: string = '';
  public copiedLinkPath: string | null = null;
  public isDrawerOpen: boolean = false;

  // Vault State (Strict Email-OTP Protected)
  public readonly vaultCredentials: VaultCredentialEntry[] = VAULT_CREDENTIALS;
  public isVaultUnlocked: boolean = false;
  public vaultOtpInput: string = '';
  public vaultOtpSent: boolean = false;
  public isSendingVaultOtp: boolean = false;
  public vaultOtpError: string | null = null;
  public vaultOtpSuccessMsg: string | null = null;
  public vaultResendCooldownSec: number = 0;
  public vaultSearchQuery: string = '';
  public activeVaultCategory: VaultCategory = 'all';
  public revealedVaultKeys = new Set<string>();
  public copiedVaultKey: string | null = null;
  public adminRemainingSec: number = 120;
  public vaultRemainingSec: number = 120;

  private generatedVaultOtp: string | null = null;
  private vaultOtpExpiresAt: number = 0;
  private vaultFailedAttempts: number = 0;
  private vaultResendTimer: any = null;
  private readonly VAULT_OTP_TTL_MS = 5 * 60 * 1000;
  private readonly VAULT_MAX_ATTEMPTS = 5;
  private readonly ADMIN_AUTO_LOGOUT_MS = 2 * 60 * 1000;
  private readonly ADMIN_LAST_ACTIVITY_KEY = 'admin_last_activity_at';
  private lastAdminActivityAt: number = 0;
  private lastActivityPersistAt: number = 0;
  private vaultLastActivityAt: number = 0;
  private sessionTickTimer: any = null;
  private removeMouseMoveListener: (() => void) | null = null;

  public systemLinks: SystemLinkItem[] = [
    {
      title: 'Digital Menu (D-Menu)',
      path: '/dmenu',
      category: 'store',
      icon: 'bi-journal-richtext',
      description: 'Public view-only digital menu with search, Veg/Non-Veg filters, and Barista/Continental/Indo-Chinese accordions (/d-menu alias).',
      badge: 'D-Menu',
      badgeClass: 'badge-info'
    },
    {
      title: 'System Health Monitor',
      path: '/health',
      category: 'analytics',
      icon: 'bi-heart-pulse-fill',
      description: 'Real-time diagnostic monitor for Hasura DBs, Redis, Dropbox, Telegram, & build version mismatch.',
      badge: 'Diagnostics',
      badgeClass: 'badge-danger'
    },
    {
      title: 'Sales & Revenue Dashboard',
      path: '/dashboard',
      category: 'analytics',
      icon: 'bi-graph-up-arrow',
      description: 'Live daily sales reports, payment mode breakdown, and order analytics.',
      badge: 'Analytics',
      badgeClass: 'badge-warning'
    },
    {
      title: 'Kitchen Display System (KDS)',
      path: '/kit',
      category: 'staff',
      icon: 'bi-fire',
      description: 'Kitchen Order Tickets (KOT) live view for chefs to manage order preparation.',
      badge: 'Kitchen',
      badgeClass: 'badge-success'
    },
    {
      title: 'Captain POS Portal',
      path: '/captain',
      category: 'staff',
      icon: 'bi-person-badge-fill',
      description: 'Order taking interface for table waiters and floor captains.',
      badge: 'POS',
      badgeClass: 'badge-info'
    },
    {
      title: 'Counter Billing & Cashier',
      path: '/counter',
      category: 'staff',
      icon: 'bi-calculator-fill',
      description: 'Counter cashier desk for bill generation, cash collection, and quick orders.',
      badge: 'Billing',
      badgeClass: 'badge-primary'
    },
    {
      title: 'Cap Selector (Table Floor)',
      path: '/cap',
      category: 'staff',
      icon: 'bi-grid-3x3-gap-fill',
      description: 'Table floor selection view for assigning orders to specific tables.',
      badge: 'Floor',
      badgeClass: 'badge-secondary'
    },
    {
      title: 'Delivery Agent App',
      path: '/delivery-agent',
      category: 'staff',
      icon: 'bi-bicycle',
      description: 'Driver portal for active delivery orders, navigation, and drop-off confirmation.',
      badge: 'Delivery',
      badgeClass: 'badge-success'
    },
    {
      title: 'Menu Catalog Management',
      path: '/menu-update',
      category: 'staff',
      icon: 'bi-pencil-square',
      description: 'Update item prices, availability toggles, and add new menu categories.',
      badge: 'Catalog',
      badgeClass: 'badge-warning'
    },
    {
      title: 'Stock & Inventory Control',
      path: '/stock',
      category: 'staff',
      icon: 'bi-box-seam-fill',
      description: 'Track ingredient stock levels, stock-ins, and supplier orders.',
      badge: 'Inventory',
      badgeClass: 'badge-info'
    },
    {
      title: 'Admin Dashboard & Payments',
      path: '/admin',
      category: 'analytics',
      icon: 'bi-shield-lock-fill',
      description: 'Kubera payments ledger & administrative control panel.',
      badge: 'Admin',
      badgeClass: 'badge-danger'
    },
    {
      title: 'Installed App Mode (PWA)',
      path: '/',
      queryParams: { pwa: '1' },
      category: 'staff',
      icon: 'bi-phone-fill',
      description: 'Direct PWA app launcher with Customer, Employee (Captain & Payment), and password-protected Owner modes.',
      badge: 'PWA App',
      badgeClass: 'badge-warning'
    },
    {
      title: 'Owner & Staff Portal Hub',
      path: '/owner',
      category: 'staff',
      icon: 'bi-grid-1x2-fill',
      description: 'Password-protected Owner Hub (1-hour auto-logout session) and Staff portal launcher.',
      badge: 'Owner Hub',
      badgeClass: 'badge-warning'
    },
    {
      title: 'Cafe Kubera Homepage',
      path: '/',
      category: 'store',
      icon: 'bi-house-door-fill',
      description: 'Main cafe landing page with hero banner, table booking, and story.',
      badge: 'Storefront',
      badgeClass: 'badge-primary'
    },
    {
      title: 'Interactive Order Menu',
      path: '/menu',
      category: 'store',
      icon: 'bi-cup-hot-fill',
      description: 'Customer menu catalog with categories, cart, and table self-ordering.',
      badge: 'Order Menu',
      badgeClass: 'badge-primary'
    },
    {
      title: 'Captain Direct Table Menu',
      path: '/menu',
      queryParams: { isCap: 'true' },
      category: 'staff',
      icon: 'bi-card-list',
      description: 'Captain POS menu mode with direct table ordering, CAP shortcut, and loyalty point checker.',
      badge: 'CAP Menu',
      badgeClass: 'badge-warning'
    },
    {
      title: '3D Augmented Reality (AR)',
      path: '/ar-view',
      category: 'store',
      icon: 'bi-cube-fill',
      description: 'AR camera view for 3D food item visualization on customer devices.',
      badge: '3D / AR',
      badgeClass: 'badge-purple'
    },
    {
      title: 'AR Quick Short Link',
      path: '/ar',
      category: 'store',
      icon: 'bi-qr-code-scan',
      description: 'Short /ar entrypoint for 3D Augmented Reality dish viewing and table QR links.',
      badge: 'AR Short',
      badgeClass: 'badge-purple'
    },
    {
      title: 'Mini-Games Lounge',
      path: '/games',
      category: 'store',
      icon: 'bi-controller',
      description: 'Mobile-first GTA Street Brawl, Women\'s Glam Makeup Studio & Car Obstacle Dodger waiting games.',
      badge: 'Games',
      badgeClass: 'badge-warning'
    },
    {
      title: 'Online Delivery Storefront',
      path: '/delivery',
      category: 'store',
      icon: 'bi-truck',
      description: 'Customer online delivery portal with location picker and live status.',
      badge: 'Delivery',
      badgeClass: 'badge-success'
    },
    {
      title: 'Delivery Address Book',
      path: '/delivery/addresses',
      category: 'store',
      icon: 'bi-geo-alt-fill',
      description: 'Saved delivery addresses management with map pin selector.',
      badge: 'Addresses',
      badgeClass: 'badge-secondary'
    },
    {
      title: 'Delivery Checkout',
      path: '/delivery/checkout',
      category: 'store',
      icon: 'bi-bag-check-fill',
      description: 'Online delivery checkout page with promo coupons, UPI QR / COD selection, and order placement.',
      badge: 'Checkout',
      badgeClass: 'badge-success'
    },
    {
      title: 'Delivery Order Confirmation',
      path: '/delivery/confirmation',
      category: 'store',
      icon: 'bi-receipt-cutoff',
      description: 'Order confirmation receipt and UPI payment QR view shown after delivery placement.',
      badge: 'Receipt',
      badgeClass: 'badge-info'
    },
    {
      title: 'Active Delivery Tracking',
      path: '/delivery/orders',
      category: 'store',
      icon: 'bi-clock-history',
      description: 'Live order tracking status for pending online delivery orders.',
      badge: 'Tracking',
      badgeClass: 'badge-info'
    },
    {
      title: 'Delivery Unavailable Page',
      path: '/delivery/unavailable',
      category: 'store',
      icon: 'bi-slash-circle',
      description: 'Notice page displayed when online delivery ordering is disabled.',
      badge: 'Fallback',
      badgeClass: 'badge-secondary'
    },
    {
      title: 'Customer Profile & Orders',
      path: '/profile',
      category: 'store',
      icon: 'bi-person-circle',
      description: 'Customer account profile, order history, and saved preferences.',
      badge: 'Account',
      badgeClass: 'badge-primary'
    },
    {
      title: 'Membership Loyalty Card',
      path: '/card',
      category: 'store',
      icon: 'bi-card-heading',
      description: 'Customer VIP membership card, reward points, and discount perks.',
      badge: 'Loyalty',
      badgeClass: 'badge-warning'
    },
    {
      title: 'External Membership Check',
      path: '/external-profile',
      category: 'staff',
      icon: 'bi-shield-check',
      description: 'Password-protected verification tool to search and check customer membership status by mobile number.',
      badge: 'Membership',
      badgeClass: 'badge-info'
    },
    {
      title: 'Payment Gateway Portal',
      path: '/payment',
      category: 'analytics',
      icon: 'bi-credit-card-fill',
      description: 'Direct payment checkout gateway & transaction processing.',
      badge: 'Payments',
      badgeClass: 'badge-danger'
    }
  ];

  public getLinkKey(link: SystemLinkItem): string {
    if (!link.queryParams || Object.keys(link.queryParams).length === 0) {
      return link.path;
    }
    const qs = new URLSearchParams(link.queryParams).toString();
    return `${link.path}?${qs}`;
  }

  get filteredSystemLinks(): SystemLinkItem[] {
    return this.systemLinks.filter((link) => {
      const matchCategory =
        this.activeLinkCategory === 'all' || link.category === this.activeLinkCategory;

      const q = (this.linkSearchQuery || '').toLowerCase().trim();
      const fullPath = this.getLinkKey(link).toLowerCase();
      const matchSearch =
        !q ||
        link.title.toLowerCase().includes(q) ||
        fullPath.includes(q) ||
        link.description.toLowerCase().includes(q) ||
        link.badge.toLowerCase().includes(q);

      return matchCategory && matchSearch;
    });
  }

  public copyLinkUrl(link: SystemLinkItem): void {
    const key = this.getLinkKey(link);
    const fullUrl = window.location.origin + key;
    navigator.clipboard.writeText(fullUrl).then(() => {
      this.copiedLinkPath = key;
      setTimeout(() => {
        if (this.copiedLinkPath === key) {
          this.copiedLinkPath = null;
        }
      }, 2500);
    });
  }
  constructor(
    private datePipe: DatePipe,
    private dropboxService: DropboxService,
    private http: HttpClient,
    private sharedService: SharedService,
    private dataService: HasuraApiService,
    private mailNotifyService: DataService,
    private webSocketService: WebSocketService,
    private ocrService: OcrService,
    private orderArchiveService: OrderArchiveService,
    private ngZone: NgZone
  ) {}

  ngOnInit(): void {
    const sessionAuth = sessionStorage.getItem('admin_authenticated');
    const lastAct = Number(sessionStorage.getItem(this.ADMIN_LAST_ACTIVITY_KEY) || 0);
    if (sessionAuth === 'true' && lastAct > 0 && Date.now() - lastAct < this.ADMIN_AUTO_LOGOUT_MS) {
      this.isAuthenticated = true;
      this.lastAdminActivityAt = lastAct;
      this.adminRemainingSec = Math.max(1, Math.ceil((this.ADMIN_AUTO_LOGOUT_MS - (Date.now() - lastAct)) / 1000));
      this.startSessionWatcher();
    } else if (sessionAuth === 'true') {
      this.lockAdminPage(lastAct > 0 ? 'Session logged out automatically after 2 minutes of inactivity.' : undefined);
    } else {
      this.isAuthenticated = false;
    }
  }

  ngOnDestroy(): void {
    this.clearVaultResendTimer();
    this.stopSessionWatcher();
  }

  public verifyAndLogin(): void {
    const input = (this.passwordInput || '').trim();
    if (!input) {
      this.loginErrorMsg = 'Please enter the admin password.';
      return;
    }

    if (input === KUBERA_HEALTH_MASTER_OTP) {
      const now = Date.now();
      this.isAuthenticated = true;
      this.lastAdminActivityAt = now;
      this.lastActivityPersistAt = now;
      this.adminRemainingSec = Math.ceil(this.ADMIN_AUTO_LOGOUT_MS / 1000);
      sessionStorage.setItem('admin_authenticated', 'true');
      sessionStorage.setItem(this.ADMIN_LAST_ACTIVITY_KEY, String(now));
      this.loginErrorMsg = null;
      this.passwordInput = '';
      this.startSessionWatcher();
    } else {
      this.loginErrorMsg = 'Invalid password. Please try again.';
    }
  }

  public lockAdminPage(reasonMsg?: string): void {
    this.stopSessionWatcher();
    this.isAuthenticated = false;
    sessionStorage.removeItem('admin_authenticated');
    sessionStorage.removeItem(this.ADMIN_LAST_ACTIVITY_KEY);
    this.lastAdminActivityAt = 0;
    this.adminRemainingSec = Math.ceil(this.ADMIN_AUTO_LOGOUT_MS / 1000);
    this.passwordInput = '';
    this.loginErrorMsg = reasonMsg || null;
    this.isDrawerOpen = false;
    this.lockVault();
    if (this.selectedTab === 'vault') {
      this.selectedTab = 'inventory';
    }
  }

  public toggleDrawer(): void {
    this.isDrawerOpen = !this.isDrawerOpen;
  }

  public closeDrawer(): void {
    this.isDrawerOpen = false;
  }

  @HostListener('window:click')
  @HostListener('window:keydown')
  @HostListener('window:touchstart')
  public onUserActivity(): void {
    this.recordAdminActivity();
  }

  private recordAdminActivity(): void {
    if (!this.isAuthenticated) {
      return;
    }
    const now = Date.now();
    this.lastAdminActivityAt = now;
    this.adminRemainingSec = Math.ceil(this.ADMIN_AUTO_LOGOUT_MS / 1000);
    if (now - this.lastActivityPersistAt >= 2000) {
      this.lastActivityPersistAt = now;
      sessionStorage.setItem(this.ADMIN_LAST_ACTIVITY_KEY, String(now));
    }
    if (this.isVaultUnlocked && this.selectedTab === 'vault') {
      this.vaultLastActivityAt = now;
      this.vaultRemainingSec = Math.ceil(this.ADMIN_AUTO_LOGOUT_MS / 1000);
    }
  }

  private startSessionWatcher(): void {
    this.stopSessionWatcher();
    if (!this.lastAdminActivityAt) {
      this.lastAdminActivityAt = Date.now();
    }

    if (typeof window !== 'undefined') {
      this.ngZone.runOutsideAngular(() => {
        let lastMoveHandled = 0;
        const moveHandler = () => {
          const now = Date.now();
          if (now - lastMoveHandled < 1000) return;
          lastMoveHandled = now;
          if (this.isAuthenticated) {
            this.ngZone.run(() => this.recordAdminActivity());
          }
        };
        window.addEventListener('mousemove', moveHandler, { passive: true });
        this.removeMouseMoveListener = () => window.removeEventListener('mousemove', moveHandler);
      });
    }

    this.sessionTickTimer = setInterval(() => {
      if (!this.isAuthenticated) {
        this.stopSessionWatcher();
        return;
      }

      const now = Date.now();
      const elapsedAdmin = now - this.lastAdminActivityAt;
      const remAdmin = Math.max(0, Math.ceil((this.ADMIN_AUTO_LOGOUT_MS - elapsedAdmin) / 1000));
      this.adminRemainingSec = remAdmin;

      if (elapsedAdmin >= this.ADMIN_AUTO_LOGOUT_MS) {
        this.lockAdminPage('Session logged out automatically after 2 minutes of inactivity.');
        return;
      }

      if (this.isVaultUnlocked) {
        const elapsedVault = now - this.vaultLastActivityAt;
        this.vaultRemainingSec = Math.max(0, Math.ceil((this.ADMIN_AUTO_LOGOUT_MS - elapsedVault) / 1000));
        if (elapsedVault >= this.ADMIN_AUTO_LOGOUT_MS) {
          this.lockVault();
          this.vaultOtpError = 'Vault locked automatically after 2 minutes. Verify a new OTP to reopen.';
        }
      }
    }, 1000);
  }

  private stopSessionWatcher(): void {
    if (this.sessionTickTimer) {
      clearInterval(this.sessionTickTimer);
      this.sessionTickTimer = null;
    }
    if (this.removeMouseMoveListener) {
      this.removeMouseMoveListener();
      this.removeMouseMoveListener = null;
    }
  }

  public formatCountdown(totalSec: number): string {
    const clamped = Math.max(0, Math.floor(totalSec || 0));
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  isSticky: boolean = false;
  @HostListener('window:scroll', ['$event'])
  @ViewChild('agGrid') agGrid!: AgGridAngular;
  checkScroll() {
    // Add the 'sticky' class to the tabs when scrolling down, and remove it when scrolling up
    this.isSticky = window.scrollY > 100;
    this.recordAdminActivity();
  }


  handleLoginStatus(status: boolean) {
    this.loggedIn = status;
  }

  selectTab(tabName: string): void {

    this.selectedTab = tabName;
    this.isDrawerOpen = false;

    if (tabName == 'payments') {
      this.getPaymentDetails();
      // this.getUpdatedApprovalWaitingOrders();
    } else if (tabName == 'inventory') {
      //this.getUpdatedPaidOrders();
    } else if (tabName === 'vault') {
      if (this.isVaultUnlocked) {
        this.vaultLastActivityAt = Date.now();
        this.vaultRemainingSec = Math.ceil(this.ADMIN_AUTO_LOGOUT_MS / 1000);
      } else {
        const hasValidOtp = !!this.generatedVaultOtp && Date.now() < this.vaultOtpExpiresAt;
        if (!hasValidOtp && !this.isSendingVaultOtp) {
          this.vaultOtpSent = false;
          this.sendVaultOtp();
        }
      }
    }
  }

  private generateSixDigitOtp(): string {
    if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
      const arr = new Uint32Array(1);
      window.crypto.getRandomValues(arr);
      return String(100000 + (arr[0] % 900000));
    }
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  private clearVaultResendTimer(): void {
    if (this.vaultResendTimer) {
      clearInterval(this.vaultResendTimer);
      this.vaultResendTimer = null;
    }
  }

  private startVaultResendCooldown(seconds: number): void {
    this.clearVaultResendTimer();
    this.vaultResendCooldownSec = seconds;
    this.vaultResendTimer = setInterval(() => {
      this.vaultResendCooldownSec = Math.max(0, this.vaultResendCooldownSec - 1);
      if (this.vaultResendCooldownSec === 0) {
        this.clearVaultResendTimer();
      }
    }, 1000);
  }

  public sendVaultOtp(): void {
    if (this.isSendingVaultOtp || this.vaultResendCooldownSec > 0) {
      return;
    }

    const otp = this.generateSixDigitOtp();
    this.generatedVaultOtp = otp;
    this.vaultOtpExpiresAt = Date.now() + this.VAULT_OTP_TTL_MS;
    this.vaultFailedAttempts = 0;
    this.vaultOtpInput = '';
    this.vaultOtpError = null;
    this.vaultOtpSuccessMsg = null;
    this.isSendingVaultOtp = true;

    const mailPayload = {
      recipient: VAULT_OTP_RECIPIENT_EMAIL,
      msgBody: `Hello,\n\nYour 6-digit verification OTP to open the Cafe Kubera Password Vault is: ${otp}\n\nThis OTP expires in 5 minutes.\n\nIf you did not request this code, please lock the Admin portal immediately.\n\nThanks,\nCafe Kubera Security`,
      subject: `${otp} is your Cafe Kubera Password Vault OTP`
    };

    this.mailNotifyService.SendSimpleMail(mailPayload).pipe(timeout(10000)).subscribe({
      next: () => {
        this.isSendingVaultOtp = false;
        this.vaultOtpSent = true;
        this.vaultOtpSuccessMsg = 'OTP sent to the registered admin email ID. Check your inbox (valid for 5 min).';
        this.startVaultResendCooldown(30);
      },
      error: () => {
        this.isSendingVaultOtp = false;
        this.generatedVaultOtp = null;
        this.vaultOtpExpiresAt = 0;
        this.vaultOtpSent = false;
        this.vaultOtpError = 'Failed to send OTP email. Please verify your connection and try again.';
      }
    });
  }

  public verifyVaultOtp(): void {
    const entered = (this.vaultOtpInput || '').trim();
    if (!entered) {
      this.vaultOtpError = 'Please enter the 6-digit OTP sent to your email.';
      return;
    }

    if (!this.generatedVaultOtp || Date.now() > this.vaultOtpExpiresAt) {
      this.generatedVaultOtp = null;
      this.vaultOtpExpiresAt = 0;
      this.vaultOtpSent = false;
      this.vaultOtpSuccessMsg = null;
      this.vaultOtpError = 'OTP expired or unavailable. Please click Send OTP for a new code.';
      return;
    }

    if (entered === this.generatedVaultOtp) {
      this.isVaultUnlocked = true;
      this.vaultLastActivityAt = Date.now();
      this.vaultRemainingSec = Math.ceil(this.ADMIN_AUTO_LOGOUT_MS / 1000);
      this.generatedVaultOtp = null;
      this.vaultOtpExpiresAt = 0;
      this.vaultOtpSent = false;
      this.vaultOtpInput = '';
      this.vaultOtpError = null;
      this.vaultOtpSuccessMsg = null;
      this.vaultFailedAttempts = 0;
      this.revealedVaultKeys.clear();
      this.clearVaultResendTimer();
      this.vaultResendCooldownSec = 0;
      this.recordAdminActivity();
      return;
    }

    this.vaultFailedAttempts += 1;
    if (this.vaultFailedAttempts >= this.VAULT_MAX_ATTEMPTS) {
      this.generatedVaultOtp = null;
      this.vaultOtpExpiresAt = 0;
      this.vaultOtpSent = false;
      this.vaultOtpSuccessMsg = null;
      this.vaultOtpError = 'Too many incorrect OTP attempts. Please request a fresh OTP.';
    } else {
      this.vaultOtpError = `Invalid OTP (${this.VAULT_MAX_ATTEMPTS - this.vaultFailedAttempts} attempts remaining). Please check your email.`;
    }
  }

  public lockVault(): void {
    this.isVaultUnlocked = false;
    this.vaultLastActivityAt = 0;
    this.vaultRemainingSec = Math.ceil(this.ADMIN_AUTO_LOGOUT_MS / 1000);
    this.generatedVaultOtp = null;
    this.vaultOtpExpiresAt = 0;
    this.vaultOtpSent = false;
    this.vaultOtpInput = '';
    this.vaultOtpError = null;
    this.vaultOtpSuccessMsg = null;
    this.vaultFailedAttempts = 0;
    this.revealedVaultKeys.clear();
    this.copiedVaultKey = null;
    this.clearVaultResendTimer();
    this.vaultResendCooldownSec = 0;
  }

  get filteredVaultCredentials(): VaultCredentialEntry[] {
    const q = (this.vaultSearchQuery || '').toLowerCase().trim();
    return this.vaultCredentials.filter((entry) => {
      const matchCat = this.activeVaultCategory === 'all' || entry.category === this.activeVaultCategory;
      const matchQuery =
        !q ||
        entry.label.toLowerCase().includes(q) ||
        entry.key.toLowerCase().includes(q) ||
        entry.usedIn.toLowerCase().includes(q) ||
        entry.categoryLabel.toLowerCase().includes(q) ||
        entry.description.toLowerCase().includes(q) ||
        (entry.username || '').toLowerCase().includes(q);
      return matchCat && matchQuery;
    });
  }

  public isVaultKeyRevealed(key: string): boolean {
    return this.revealedVaultKeys.has(key);
  }

  public toggleVaultKeyReveal(key: string): void {
    if (this.revealedVaultKeys.has(key)) {
      this.revealedVaultKeys.delete(key);
    } else {
      this.revealedVaultKeys.add(key);
    }
  }

  get areAllFilteredVaultRevealed(): boolean {
    const list = this.filteredVaultCredentials;
    return list.length > 0 && list.every((item) => this.revealedVaultKeys.has(item.key));
  }

  public toggleRevealAllVaultKeys(): void {
    const list = this.filteredVaultCredentials;
    if (this.areAllFilteredVaultRevealed) {
      list.forEach((item) => this.revealedVaultKeys.delete(item.key));
    } else {
      list.forEach((item) => this.revealedVaultKeys.add(item.key));
    }
  }

  public copyVaultValue(value: string, copyKey: string): void {
    if (!navigator?.clipboard) return;
    navigator.clipboard.writeText(value).then(() => {
      this.copiedVaultKey = copyKey;
      setTimeout(() => {
        if (this.copiedVaultKey === copyKey) {
          this.copiedVaultKey = null;
        }
      }, 2200);
    });
  }


  getPaymentDetails()
  {
   
    this.dataService.getKuberaAccountPaymentDetails().subscribe((response) => {
      // Handle the response here
    //  console.log("response", response)
    },
    (error) => {
      // Handle errors here
      console.error(error);
    });
  }
  themeClass =
  "ag-theme-alpine";
  title = 'app';

  public columnDefs: ColDef[] = [
   // { field:"id" , sortable: true},
    { field:"company_name" },
    { field:"invoice_number" },
    { field:"generated_date" ,   valueFormatter: this.dateFormatter.bind(this)},
    { field:"status" , cellRenderer: this.statusCellRenderer },
    { field:"amount", valueFormatter: this.currencyFormatter.bind(this)  },
    { field:"amount_paid" },
    { field:"balance" },
    { field:"payment_date" },
    { field:"payment_type" },
    { field:"use_month" },
    { field:"use_year" },
    { field:"created_at" },
    { field:"paid_by" },
    { field:"updated_at" },
    { field:"attachmnet" },
    
  ];

  public adminPaymentColumnDefs: ColDef[] = [
     { field:"id" , sortable: true, minWidth: 80, flex:1, wrapText: true, autoHeight: true},
     { field:"company_name", minWidth: 150, flex: 1, wrapText: true, autoHeight: true},
     { field:"amount",  valueFormatter: this.currencyFormatter.bind(this), aggFunc: 'sum' },
     { field:"payment_type"},
     { field:"payment_date" ,   valueFormatter: this.dateFormatter.bind(this)},
     { field:"month" },
     { field:"year" },
     { field:"created_at" }
   ];

  rowData :any;

  adminPaymentRowData :any;

  public defaultColDef: ColDef = {
    flex: 1,
    minWidth: 150,
    filter: true,
    floatingFilter: true,
   
  };

  onGridReady() {
    this.showSpinner = true;
    this.dataService.getKuberaAccountPaymentDetails().subscribe((response) => {
      // Handle the response here
      this.rowData = response.data.kubera_Account_kubera_payments
    //  console.log("response", response)
      this.showSpinner = false;
    },
    (error) => {
      this.showSpinner = false;
      // Handle errors here
      console.error(error);
    });
    
  }

  currencyFormatter(params: any) {
    const value = Number(params.value); // Ensure it's a number
    if (isNaN(value)) {
      return "-"; // Return "-" if the value is invalid
    }
    return `₹ ${value.toLocaleString("en-IN")}`; // Format in Indian number system
  }
    totalMonthAmount:any = 0;
  onAdminPaymentGridReady() {
    this.showSpinner = true;
    let month = new Date().toLocaleString('default', { month: 'long' });
    let year = new Date().getFullYear().toString();
    this.dataService.getKuberaAccountAdminPaymentDetails(month, year ).subscribe((response) => {
      // Handle the response here
      this.adminPaymentRowData = response.data.kubera_Account_kubera_admin_payment_aggregate.nodes
      this.totalMonthAmount = response.data.kubera_Account_kubera_admin_payment_aggregate.aggregate.sum.amount
    //  console.log("response", response)
      this.showSpinner = false;
    },
    (error) => {
      this.showSpinner = false;
      // Handle errors here
      console.error(error);
    });
    
  }
  searchSelectedMonth:any = "Month";
  searchSelectedYear:any = "Year";
  onAdminPaymentGridReadyByMonth() {
    let month = this.searchSelectedMonth
    let year = this.searchSelectedYear
    this.showSpinner = true;
    this.dataService.getKuberaAccountAdminPaymentDetails(month, year ).subscribe((response) => {
      // Handle the response here
      this.adminPaymentRowData = response.data.kubera_Account_kubera_admin_payment_aggregate.nodes
      this.totalMonthAmount = response.data.kubera_Account_kubera_admin_payment_aggregate.aggregate.sum.amount
    //  console.log("response", response)
      this.showSpinner = false;
    },
    (error) => {
      this.showSpinner = false;
      // Handle errors here
      console.error(error);
    });
    
  }

  isFormVisible = false;
  isAdminPaymentFormVisible = false
  openForm(): void {
    this.isFormVisible = true;
  }

  openAdminPaymentForm(): void {
    this.isAdminPaymentFormVisible = true;
  }
  closeAdminPaymentForm(): void {
    this.isAdminPaymentFormVisible = false;
  }
  closeForm(): void {
    this.isFormVisible = false;
  }

  createPaymentDetails(data:any)
  {
    this.showSpinner = true;
  //  console.log("data - ", data)
    data.status = "PENDING"
    data.use_year = String( data.use_year );
    this.dataService.setKuberaAccountPaymentDetails(data).subscribe((response) => {
  //    console.log("createPaymentDetails response", response)
      this.showSpinner = false;
      this.onGridReady();
   
    },
    (error) => {
      this.showSpinner = false;
      // Handle errors here
      console.error(error);
    });
    
  }


  createAdminPaymentDetails(data:any){
    this.showSpinner = true;
    //  console.log("data - ", data)
    data.year = String( data.year );
      this.dataService.setKuberaAccountAdminPaymentDetails(data).subscribe((response) => {
    //    console.log("createPaymentDetails response", response)
        this.showSpinner = false;
        this.onAdminPaymentGridReady();
     
      },
      (error) => {
        this.showSpinner = false;
        // Handle errors here
        console.error(error);
      });
  }

  private dateFormatter(params: ValueFormatterParams): string {
    if (params.value) {
      const date = new Date(params.value);
      const year = date.getFullYear();
      const month = (date.getMonth() + 1).toString().padStart(2, '0');
      const day = date.getDate().toString().padStart(2, '0');
      return `${year}-${month}-${day}`;   

    } else {
      return   ''; // Return an empty string for null or undefined values
    }
  }

  statusCellRenderer(params: any) {
    // Custom logic to render the cell based on status
    if (params.value === 'DONE') {
      return `<span   style="     border-radius: 15px; padding: 3px 8px; background: #30d530; color: black;">${params.value}</span>`;
    } else if (params.value === 'PENDING') {
      return `<span   style=" border-radius: 11px; padding: 3px; background: orange; color: black;">${params.value}</span>`;
    } else {
      return `<span ">${params.value}</span>`;
    }
  }

  clearFilters() {
    this.gridApi.setFilterModel(null);
    this.gridApi.onFilterChanged();
  }


  approveLogin()
  {
    this.showSpinner = true;
    this.dataService.updateConfigByType("edit", "true").subscribe((response) => {
      this.showSpinner = false;
      this.sendMessageToWebSocket("editApproved")
    })
  }

  sendMessageToWebSocket(msg: any) {
    this.webSocketService.sendMessage(msg);
  }


  revokeLogin()
  {
    this.showSpinner = true;
    this.dataService.updateConfigByType("edit", "false").subscribe((response) => {
      this.showSpinner = false;
      this.sendMessageToWebSocket("editRevoke")
    })
  }


  extractedText: string = '';
  sender: string = '';
  amount: string = '';
  onFileSelected(event: any) {
    const file = event.target.files[0];
    if (file) {
      this.ocrService.extractTextFromImage(file).then(text => {
        this.extractedText = text;
        this.extractDetails(text);
      }).catch(error => console.error('OCR Error:', error));
    }
  }



  extractDetails(text: string) {
    // Extract "Paid to" Name
    const paidToMatch = text.match(/Paid to\s+([^2]+)/);
    this.sender = paidToMatch ? paidToMatch[1].trim() : 'Not found';
    // Extract Amount
    const amountMatch = text.match(/(?:₹\s*)?([\d,]+)(?:\s*@|\s*\+91|\s*Banking Name)/);
    if (amountMatch) {
      let extractedAmount = amountMatch[1].replace(',', ''); // Remove comma
      this.amount = extractedAmount.replace('2', ''); // Remove first occurrence of '2'
    } else {
      this.amount = 'Not found'
    }
  
    // Extract Phone Number
    const phoneMatch = text.match(/\+91\d{10}/);
    this.phoneNumber = phoneMatch ? phoneMatch[0] : 'Not found';
  
    // Extract Banking Name
    const bankingNameMatch = text.match(/Banking Name\s*:\s*([\w\s]+)/);
    this.bankingName = bankingNameMatch ? bankingNameMatch[1].trim() : 'Not found';
  
    // Extract Transaction ID
    const transactionIdMatch = text.match(/Transaction ID\s*([\w\d]+)/);
    this.transactionId = transactionIdMatch ? transactionIdMatch[1] : 'Not found';
  
    // Extract UTR
    const utrMatch = text.match(/UTR:\s*([\d]+)/);
    this.utr = utrMatch ? utrMatch[1] : 'Not found';
  
    // Extract Debited Account (Last Digits)
    const debitedAccountMatch = text.match(/Debited from\s*@\s*X{8,}\d+/);
    this.debitedAccount = debitedAccountMatch ? debitedAccountMatch[0].split(' ').pop() : 'Not found';
  
    console.log('Paid to:', this.sender);
    console.log('Amount:', this.amount);
    console.log('Phone Number:', this.phoneNumber);
    console.log('Banking Name:', this.bankingName);
    console.log('Transaction ID:', this.transactionId);
    console.log('UTR:', this.utr);
    console.log('Debited Account:', this.debitedAccount);
  }
trigger(key: string) {
  if (key === 'n') {
    this.callTriggerN();
  } else if (key === 'y') {
    this.callTriggerY();
  } else {
    console.warn('Invalid trigger key:', key);
  }
}

private async callTriggerY() {
  this.showPaidSpinner = true;
  const url = 'https://glorious-marten-67.hasura.app/api/rest/trigegrupdatey';

  const headers = new HttpHeaders({
    'Content-Type': 'application/json',
    'x-hasura-admin-secret': PAYMENT_TRIGGER_YOUR_ADMIN_SECRET
  });

  try {
    const res = await this.http.post(url, {}, { headers }).toPromise();
    console.log('trigger_y called successfully', res);
     this.showPaidSpinner = false;
  } catch (error) {
     this.showPaidSpinner = false;
    console.error('trigger_y failed', error);
  }
}

private async callTriggerN() {
  this.showPaidSpinner = true;
  const url = 'https://glorious-marten-67.hasura.app/api/rest/trigegrupdaten';

  const headers = new HttpHeaders({
    'Content-Type': 'application/json',
    'x-hasura-admin-secret': PAYMENT_TRIGGER_YOUR_ADMIN_SECRET
  });

  try {
    const res = await this.http.post(url, {}, { headers }).toPromise();
    this.showPaidSpinner = false;
    console.log('trigger_n called successfully', res);
  } catch (error) {
     this.showPaidSpinner = false;
    console.error('trigger_n failed', error);
  }
}

  /* ================= ORDER ARCHIVE & QSTASH DELETION ================= */
  public isDeleteOrderModalOpen: boolean = false;
  public deleteOrderIdInput: string = '';
  public deleteOrderPasswordInput: string = '';
  public showDeleteOrderPassword: boolean = false;
  public activeModalAction: 'archive' | 'restore' = 'archive';
  public isArchiveProcessing: boolean = false;
  public archiveCurrentStep: string = '';
  public archiveSuccessMsg: string | null = null;
  public archiveErrorMsg: string | null = null;
  public archiveResultData: any = null;
  public qstashPublishInfo: any = null;

  public openDeleteOrderModal(action: 'archive' | 'restore' = 'archive'): void {
    this.activeModalAction = action;
    this.isDeleteOrderModalOpen = true;
    this.deleteOrderIdInput = '';
    this.deleteOrderPasswordInput = '';
    this.showDeleteOrderPassword = false;
    this.archiveSuccessMsg = null;
    this.archiveErrorMsg = null;
    this.archiveResultData = null;
    this.qstashPublishInfo = null;
    this.archiveCurrentStep = '';
    this.isArchiveProcessing = false;
  }

  public closeDeleteOrderModal(): void {
    this.isDeleteOrderModalOpen = false;
    this.deleteOrderIdInput = '';
    this.deleteOrderPasswordInput = '';
    this.showDeleteOrderPassword = false;
    this.archiveSuccessMsg = null;
    this.archiveErrorMsg = null;
    this.archiveResultData = null;
    this.qstashPublishInfo = null;
    this.archiveCurrentStep = '';
    this.isArchiveProcessing = false;
  }

  public switchModalAction(action: 'archive' | 'restore'): void {
    this.activeModalAction = action;
    this.deleteOrderPasswordInput = '';
    this.archiveSuccessMsg = null;
    this.archiveErrorMsg = null;
    this.archiveResultData = null;
    this.qstashPublishInfo = null;
    this.archiveCurrentStep = '';
  }

  public executeOrderAction(): void {
    const rawInput = (this.deleteOrderIdInput || '').toString().trim();
    if (!rawInput) {
      this.archiveErrorMsg = 'Please enter a valid Order ID.';
      return;
    }

    const orderIdNum = Number(rawInput);
    if (isNaN(orderIdNum) || orderIdNum <= 0) {
      this.archiveErrorMsg = 'Order ID must be a positive number.';
      return;
    }

    const enteredPassword = (this.deleteOrderPasswordInput || '').toString().trim();
    if (!enteredPassword) {
      this.archiveErrorMsg = 'Please enter the authorization password.';
      return;
    }

    if (enteredPassword !== ORDER_DELETE_PASSWORD) {
      this.archiveErrorMsg = 'Incorrect authorization password! Access denied.';
      return;
    }

    this.archiveErrorMsg = null;
    this.archiveSuccessMsg = null;
    this.archiveResultData = null;
    this.qstashPublishInfo = null;
    this.isArchiveProcessing = true;

    if (this.activeModalAction === 'archive') {
      this.archiveCurrentStep = 'Archiving order, order items, and payment details from active database...';

      this.orderArchiveService.archiveOrderGroup(orderIdNum, enteredPassword).subscribe({
        next: (archiveRes) => {
          this.archiveResultData = archiveRes;

          if (archiveRes.message && archiveRes.message.toLowerCase().includes('not found')) {
            this.isArchiveProcessing = false;
            this.archiveCurrentStep = '';
            this.archiveErrorMsg = archiveRes.message || `Order ID #${orderIdNum} was not found in active orders.`;
            return;
          }

          // Step 2: Publish to QStash DeleteOrder topic to sync downstream stock & payment databases
          this.archiveCurrentStep = 'Publishing purge message to QStash (syncing Stock & Payment databases)...';

          this.orderArchiveService.publishDeleteToQStash(orderIdNum).subscribe({
            next: (qstashRes) => {
              this.isArchiveProcessing = false;
              this.archiveCurrentStep = '';
              this.qstashPublishInfo = qstashRes;
              this.archiveSuccessMsg = `Order #${orderIdNum} successfully archived! Deletion event published to QStash for Stock & Payment databases.`;
              this.deleteOrderIdInput = '';
              this.deleteOrderPasswordInput = '';
            },
            error: (qstashErr) => {
              this.isArchiveProcessing = false;
              this.archiveCurrentStep = '';
              console.error('QStash publishing failed:', qstashErr);
              this.archiveSuccessMsg = `Order #${orderIdNum} was archived in the main database. Note: QStash notification warning: ${qstashErr?.message || 'Check connection'}`;
              this.deleteOrderIdInput = '';
              this.deleteOrderPasswordInput = '';
            }
          });
        },
        error: (err) => {
          this.isArchiveProcessing = false;
          this.archiveCurrentStep = '';
          console.error('Error archiving order group:', err);
          this.archiveErrorMsg = err?.message || 'Failed to archive order. Please check network connection and try again.';
        }
      });
    } else {
      // Restore flow: restore from archive AND publish to existing create order QStash queue (datadump)
      this.archiveCurrentStep = 'Restoring order from archive & publishing to QStash create order queue...';

      this.orderArchiveService.restoreOrderAndPublishToExistingQStash(orderIdNum, enteredPassword).subscribe({
        next: (compositeRes) => {
          this.isArchiveProcessing = false;
          this.archiveCurrentStep = '';
          this.archiveResultData = compositeRes.archiveData || compositeRes;
          this.qstashPublishInfo = compositeRes.qstashData;

          if (!compositeRes.success) {
            this.archiveErrorMsg = compositeRes.message || `Archived order #${orderIdNum} was not found in the archive table.`;
          } else {
            this.archiveSuccessMsg = `Order #${orderIdNum} successfully restored and re-published to QStash create order queue (Stock & Payment databases)!`;
            this.deleteOrderIdInput = '';
            this.deleteOrderPasswordInput = '';
          }
        },
        error: (err) => {
          this.isArchiveProcessing = false;
          this.archiveCurrentStep = '';
          console.error('Error restoring order group & publishing to QStash:', err);
          this.archiveErrorMsg = err?.message || 'Failed to restore order and publish to QStash. Please check network connection.';
        }
      });
    }
  }
}


