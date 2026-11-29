import { trigger, transition, style, animate } from '@angular/animations';

import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Subscription, filter } from 'rxjs';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { VERSION } from './common/constanst';
import { isCustomerDeliveryUrl, isStaffShellUrl } from './common/delivery.utils';
import {
  PwaAppRole,
  clearOwnerPwaSession,
  formatPwaCountdown,
  getOwnerPwaSessionRemainingSec,
  getPwaAppRole,
  isOwnerPwaSessionValid,
  isPwaAppMode,
  isStaffPwaRole,
  resolveOwnerPortalTitle,
  setPwaAppRole,
  startOwnerPwaSession,
  verifyOwnerPwaPassword,
  watchPwaAppActivation
} from './common/pwa-mode.utils';
import { HasuraApiService } from './service/hasura.api.service';
import { WebSocketService } from './service/WebSocket.service';
import { SharedService } from './service/shared-service';
@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
  animations: [
    trigger('slideInOut', [
      transition(':enter', [
        style({ transform: 'translateX(100%)' }),
        animate('300ms ease-in', style({ transform: 'translateX(0%)' }))
      ]),

    ])
  ]
})
export class AppComponent implements OnInit, OnDestroy {
  @ViewChild('ownerPwdInput') ownerPwdInput?: ElementRef<HTMLInputElement>;
  title = 'cofeeshop1';
  version: any = VERSION;
  isPopupOpen = false;
  selectedFloor = '';
  tableNumber = undefined;
  message = '';
  floors = ['Ground Floor', '1st Floor', 'out door'];
  hideCallWaiter = false;
  /** Hide Cafe Kubera marketing nav/footer on staff pages like delivery-agent */
  hideMarketingShell = false;
  /** Render the app header + cart drawer even during PWA staff menu ordering */
  showAppHeader = true;
  isPwaApp = false;
  pwaRole: PwaAppRole | null = null;
  showPwaRoleGate = false;
  showOwnerPasswordModal = false;
  ownerPasswordInput = '';
  ownerPasswordError = '';
  showOwnerPasswordText = false;
  pwaRoleNotice = '';
  ownerSessionRemainingSec = 0;
  showPwaOwnerBar = false;
  pwaOwnerPageTitle = 'Owner Workspace';
  private routerSub?: Subscription;
  private swSub?: Subscription;
  private ownerSessionTimer?: number;
  private cleanupPwaActivation?: () => void;

  public loadScript(url: string) {
    if (document.querySelector(`script[src="${url}"]`)) {
      return;
    }
    const node = document.createElement('script');
    node.src = url;
    node.type = 'text/javascript';
    node.defer = true;
    document.body.appendChild(node);
  }

  constructor(
    private dataService: HasuraApiService,
    private webSocketService: WebSocketService,
    private sharedService: SharedService,
    private router: Router,
    private swUpdate: SwUpdate
  ) {}

  ngOnInit(): void {
    if (this.swUpdate.isEnabled) {
      this.swSub = this.swUpdate.versionUpdates
        .pipe(filter((evt): evt is VersionReadyEvent => evt.type === 'VERSION_READY'))
        .subscribe(() => {
          this.swUpdate.activateUpdate().then(() => {
            document.location.reload();
          });
        });
    }

    this.loadScript('assets/js/main.js');
    this.getLatestVersion();

    this.cleanupPwaActivation = watchPwaAppActivation(() => {
      if (!this.isPwaApp) {
        this.isPwaApp = true;
        this.refreshShellVisibility();
      }
    });

    this.isPwaApp = isPwaAppMode();
    this.pwaRole = getPwaAppRole();
    if (this.pwaRole === 'owner' && !isOwnerPwaSessionValid()) {
      clearOwnerPwaSession();
      this.pwaRole = null;
    }

    const currentPath = (window.location.pathname || '/').split('?')[0];
    const searchParams = new URLSearchParams(window.location.search || '');
    const isHomePath = currentPath === '/' || currentPath === '' || currentPath === '/index.html';
    const hasDirectTableParam = searchParams.has('table') || searchParams.has('table_no');

    if (this.isPwaApp && isStaffPwaRole(this.pwaRole) && isHomePath) {
      void this.router.navigate(['/owner'], { replaceUrl: true });
    } else if (this.isPwaApp && !this.pwaRole && isHomePath && !hasDirectTableParam) {
      this.showPwaRoleGate = true;
    } else if (isHomePath && !sessionStorage.getItem('hasSeenAdModal')) {
      this.openModal('d');
    }

    if (this.pwaRole === 'owner') {
      this.startOwnerSessionWatcher();
    }

    this.refreshShellVisibility();
    this.routerSub = this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(() => this.refreshShellVisibility());
  }

  choosePwaRole(role: PwaAppRole): void {
    this.pwaRoleNotice = '';

    if (role === 'owner') {
      if (isOwnerPwaSessionValid()) {
        this.completeOwnerUnlock();
        return;
      }
      this.openOwnerPasswordPrompt();
      return;
    }

    clearOwnerPwaSession();
    this.stopOwnerSessionWatcher();
    setPwaAppRole(role);
    this.pwaRole = role;
    this.showPwaRoleGate = false;
    this.showOwnerPasswordModal = false;
    this.ownerPasswordInput = '';
    this.ownerPasswordError = '';

    if (role === 'employee') {
      this.closeModal();
      this.isPopupOpen = false;
      void this.router.navigate(['/owner'], { replaceUrl: true });
    } else {
      const url = (this.router.url || '').split('?')[0].split('#')[0];
      const onHome = url === '/' || url === '' || url === '/index.html';
      if (onHome && !sessionStorage.getItem('hasSeenAdModal')) {
        this.openModal('d');
      }
    }
    this.refreshShellVisibility();
  }

  openOwnerPasswordPrompt(): void {
    this.showPwaRoleGate = true;
    this.showOwnerPasswordModal = true;
    this.ownerPasswordInput = '';
    this.ownerPasswordError = '';
    this.showOwnerPasswordText = false;
    setTimeout(() => {
      this.ownerPwdInput?.nativeElement?.focus();
    }, 40);
  }

  cancelOwnerPasswordPrompt(): void {
    this.showOwnerPasswordModal = false;
    this.ownerPasswordInput = '';
    this.ownerPasswordError = '';
    this.showOwnerPasswordText = false;
  }

  submitOwnerPassword(): void {
    if (!verifyOwnerPwaPassword(this.ownerPasswordInput)) {
      this.ownerPasswordError = 'Incorrect password. Please try again.';
      setTimeout(() => {
        this.ownerPwdInput?.nativeElement?.focus();
        this.ownerPwdInput?.nativeElement?.select();
      }, 20);
      return;
    }
    this.completeOwnerUnlock();
  }

  private completeOwnerUnlock(): void {
    startOwnerPwaSession();
    this.pwaRole = 'owner';
    this.showOwnerPasswordModal = false;
    this.showPwaRoleGate = false;
    this.ownerPasswordInput = '';
    this.ownerPasswordError = '';
    this.showOwnerPasswordText = false;
    this.pwaRoleNotice = '';
    this.closeModal();
    this.isPopupOpen = false;
    this.startOwnerSessionWatcher();
    void this.router.navigate(['/owner'], { replaceUrl: true });
    this.refreshShellVisibility();
  }

  formatOwnerSessionCountdown(): string {
    return formatPwaCountdown(this.ownerSessionRemainingSec);
  }

  goToOwnerHome(): void {
    if (this.pwaRole === 'owner' && !isOwnerPwaSessionValid()) {
      this.handleOwnerSessionExpired();
      return;
    }
    void this.router.navigate(['/owner']);
  }

  switchPwaRole(): void {
    clearOwnerPwaSession();
    this.stopOwnerSessionWatcher();
    setPwaAppRole(null);
    this.pwaRole = null;
    this.showPwaOwnerBar = false;
    this.showOwnerPasswordModal = false;
    this.ownerPasswordInput = '';
    this.ownerPasswordError = '';
    this.pwaRoleNotice = '';
    this.closeModal();
    this.showAppHeader = false;
    document.body.classList.remove('has-pwa-owner-bar', 'has-pwa-order-header');
    void this.router.navigate(['/'], { replaceUrl: true });
  }

  private startOwnerSessionWatcher(): void {
    this.stopOwnerSessionWatcher();
    this.ownerSessionRemainingSec = getOwnerPwaSessionRemainingSec();
    if (this.ownerSessionRemainingSec <= 0) {
      this.handleOwnerSessionExpired();
      return;
    }
    this.ownerSessionTimer = window.setInterval(() => {
      this.checkOwnerSessionExpiry();
    }, 1000);
  }

  private stopOwnerSessionWatcher(): void {
    if (this.ownerSessionTimer !== undefined) {
      window.clearInterval(this.ownerSessionTimer);
      this.ownerSessionTimer = undefined;
    }
    this.ownerSessionRemainingSec = 0;
  }

  private checkOwnerSessionExpiry(): void {
    if (this.pwaRole !== 'owner') {
      this.stopOwnerSessionWatcher();
      return;
    }
    const remaining = getOwnerPwaSessionRemainingSec();
    this.ownerSessionRemainingSec = remaining;
    if (remaining <= 0) {
      this.handleOwnerSessionExpired();
    }
  }

  private handleOwnerSessionExpired(): void {
    clearOwnerPwaSession();
    this.stopOwnerSessionWatcher();
    setPwaAppRole(null);
    this.pwaRole = null;
    this.showPwaOwnerBar = false;
    this.showOwnerPasswordModal = false;
    this.ownerPasswordInput = '';
    this.ownerPasswordError = '';
    this.pwaRoleNotice = 'Owner session ended after 1 hour. Signed out automatically.';
    document.body.classList.remove('has-pwa-owner-bar', 'has-pwa-order-header');

    if (this.isPwaApp) {
      this.showPwaRoleGate = true;
      this.hideMarketingShell = true;
      this.showAppHeader = false;
      this.hideCallWaiter = true;
      this.isPopupOpen = false;
      document.body.classList.add('staff-shell');
      void this.router.navigate(['/'], { replaceUrl: true });
    } else if ((this.router.url || '').split('?')[0].startsWith('/owner')) {
      void this.router.navigate(['/owner'], { replaceUrl: true });
    }
  }

  @HostListener('window:focus')
  @HostListener('window:pageshow')
  @HostListener('document:visibilitychange')
  onWindowResume(): void {
    if (document.visibilityState === 'hidden') {
      return;
    }
    if (this.pwaRole === 'owner') {
      this.checkOwnerSessionExpiry();
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.showOwnerPasswordModal) {
      this.cancelOwnerPasswordPrompt();
    }
  }

  ngOnDestroy(): void {
    document.body.classList.remove('has-pwa-owner-bar', 'has-pwa-order-header');
    this.stopOwnerSessionWatcher();
    this.cleanupPwaActivation?.();
    this.routerSub?.unsubscribe();
    this.swSub?.unsubscribe();
  }

  private isNonTablePublicOrStaffPath(path: string): boolean {
    const prefixes = [
      '/dmenu',
      '/d-menu',
      '/games',
      '/ar',
      '/health',
      '/status',
      '/captain',
      '/counter',
      '/payment',
      '/kit',
      '/stock',
      '/dashboard',
      '/menu-update',
      '/cap',
      '/admin',
      '/external-profile',
      '/profile',
      '/card'
    ];
    return prefixes.some((p) => path === p || path.startsWith(`${p}/`));
  }

  private isNotFoundRouteActive(): boolean {
    let route = this.router.routerState.root;
    while (route.firstChild) {
      route = route.firstChild;
    }
    return Boolean(route.snapshot.data?.['isNotFound']);
  }

  refreshShellVisibility(): void {
    const url = this.router.url || '';
    const path = url.split('?')[0].split('#')[0];
    this.isPwaApp = isPwaAppMode();
    this.pwaRole = getPwaAppRole();

    if (this.pwaRole === 'owner' && !isOwnerPwaSessionValid()) {
      clearOwnerPwaSession();
      this.stopOwnerSessionWatcher();
      setPwaAppRole(null);
      this.pwaRole = null;
      this.pwaRoleNotice = 'Owner session ended after 1 hour. Signed out automatically.';
    } else if (this.pwaRole === 'owner' && this.ownerSessionTimer === undefined) {
      this.startOwnerSessionWatcher();
    } else if (this.pwaRole !== 'owner' && this.ownerSessionTimer !== undefined) {
      this.stopOwnerSessionWatcher();
    }

    const isOwnerHubPath = path === '/owner' || path.startsWith('/owner/');
    const isHomePath = path === '/' || path === '' || path === '/index.html';

    if (isOwnerHubPath) {
      if (this.pwaRole === 'employee') {
        this.showPwaRoleGate = false;
        this.showOwnerPasswordModal = false;
      } else if (isOwnerPwaSessionValid()) {
        this.pwaRole = 'owner';
        this.showPwaRoleGate = false;
        this.showOwnerPasswordModal = false;
      } else if (this.isPwaApp) {
        clearOwnerPwaSession();
        setPwaAppRole(null);
        this.pwaRole = null;
        this.openOwnerPasswordPrompt();
        void this.router.navigate(['/'], { replaceUrl: true });
      } else {
        this.showPwaRoleGate = false;
      }
    } else if (this.isPwaApp && !this.pwaRole && isHomePath) {
      const searchParams = new URLSearchParams(
        (url.includes('?') ? url.split('?')[1] : window.location.search || '').split('#')[0]
      );
      const hasDirectTableParam = searchParams.has('table') || searchParams.has('table_no');
      this.showPwaRoleGate = !hasDirectTableParam;
    } else if (this.isPwaApp && isStaffPwaRole(this.pwaRole) && isHomePath) {
      this.showPwaRoleGate = false;
      this.showOwnerPasswordModal = false;
      void this.router.navigate(['/owner'], { replaceUrl: true });
    } else {
      this.showPwaRoleGate = false;
      this.showOwnerPasswordModal = false;
    }

    const isMenuOrderPath =
      path === '/menu' || path === '/order-menu' || path.startsWith('/items-cart');
    const isPwaStaffSession = this.isPwaApp && isStaffPwaRole(this.pwaRole);
    const isPwaStaffMenuOrder = isPwaStaffSession && isMenuOrderPath;
    this.showPwaOwnerBar = isPwaStaffSession && !isOwnerHubPath;
    this.pwaOwnerPageTitle = resolveOwnerPortalTitle(path, this.pwaRole);

    const deliveryMode = sessionStorage.getItem('order_mode') === 'delivery';
    this.hideMarketingShell = isStaffShellUrl(url) || isPwaStaffSession || isOwnerHubPath || this.showPwaRoleGate;
    this.showAppHeader = !this.hideMarketingShell || isPwaStaffMenuOrder;
    this.hideCallWaiter =
      this.hideMarketingShell ||
      isCustomerDeliveryUrl(url) ||
      this.isNonTablePublicOrStaffPath(path) ||
      this.isNotFoundRouteActive() ||
      (deliveryMode && (path === '/menu' || path === '/order-menu' || path.startsWith('/items-cart')));
    if (this.hideCallWaiter) {
      this.isPopupOpen = false;
    }
    if (this.showPwaRoleGate || isPwaStaffSession || isOwnerHubPath || (!this.isNonTablePublicOrStaffPath(path) && !isHomePath)) {
      this.closeModal();
    }
    const isGamesRoute = path === '/games' || path.startsWith('/games/');
    document.body.classList.toggle('staff-shell', !this.showAppHeader);
    document.body.classList.toggle('games-fullscreen', isGamesRoute);
    document.body.classList.toggle('has-pwa-owner-bar', this.showPwaOwnerBar);
    document.body.classList.toggle('has-pwa-order-header', isPwaStaffMenuOrder);
  }

  getLatestVersion() {
    this.dataService.getLatestVersion().subscribe({
      next: (response) => {
        const versionRow = response?.kubera_Account_ui_version?.[0];
        if (!versionRow) return;
        const versionNumber = versionRow.verison;
        const recursiveStatus = versionRow.recursive;
        this.checkVersion(versionNumber, recursiveStatus);
      },
      error: (error) => {
        console.error(error);
      }
    });
  }

  showModal = false;

  showOrderModal = false;

  openModal(_item: any) {
    this.showModal = true;
    this.updateImageBasedOnScreenSize();
    document.body.style.overflow = 'hidden';
  }

  closeModal() {
    if (!this.showModal) {
      return;
    }
    this.showModal = false;
    sessionStorage.setItem('hasSeenAdModal', '1');
    document.body.style.overflow = 'auto';
  }

  @HostListener('window:resize')
  onResize() {
    if (this.showModal) {
      this.updateImageBasedOnScreenSize();
    }
  }
  imageUrl: string = '';
  updateImageBasedOnScreenSize() {
    const screenWidth = window.innerWidth;
    if (screenWidth < 768) {
      this.imageUrl = 'assets/img/event/exp.jpg';
    } else {
      this.imageUrl = 'assets/img/event/exp-L.jpg';
    }
  }
  showPopup: boolean = false;
  step: number = 0; // Introduce a new step
  name: string = '';
  mobile: string = '';
  selectedOption: string = '';
  wheelResult: number | null = null;

  openPopup() {
    this.showPopup = true;
  }

  continue() {
    if (this.step === 0) {
      // Move to the next step after accepting the disclaimer
      this.step = 1;
    } else if (this.name !== '' && this.mobile !== '') {
      // Proceed to the next step after entering name and mobile
      this.step = 2;
    } else {
      alert('Please enter name and mobile.');
    }
  }

  next() {
    if (this.selectedOption !== '') {
      if (this.selectedOption === 'Option 1') {
        this.step = 3;
      } else {
        // Handle other options if needed
      }
    } else {
      alert('Please select an option.');
    }
  }

  spinWheel() {
    this.wheelResult = Math.floor(Math.random() * 5) + 1;
  }

  reset() {
    this.name = '';
    this.mobile = '';
    this.selectedOption = '';
    this.wheelResult = null;
    this.step = 0; // Reset to the disclaimer step
    this.showPopup = false;
  }
  showVersionModal: any = false
  reloadCount = 0;
  maxReloads = 10;

  checkVersion(api_version: any, recursiveStatus: any) {
    const isHealthRoute = window.location.pathname.includes('/health') || window.location.pathname.includes('/status');
    if (this.version === api_version || isHealthRoute) {
      sessionStorage.setItem("reloadCount", "0");
      sessionStorage.setItem("recursive", recursiveStatus);
      this.showVersionModal = false;
    } else {
      this.showVersionModal = true;
      const count = parseInt(sessionStorage.getItem("reloadCount") || "0", 10);
      this.reloadCount = count;
      if (count < this.maxReloads) {
        setTimeout(() => {
          this.reloadMultipleTimes();
        }, 1200);
      }
    }
  }



  reloadMultipleTimes() {
    const currentCount = parseInt(sessionStorage.getItem("reloadCount") || "0", 10);
    if (currentCount >= this.maxReloads) {
      this.reloadCount = currentCount;
      return;
    }
    sessionStorage.setItem("reloadCount", (currentCount + 1).toString());
    if (this.swUpdate.isEnabled) {
      this.swUpdate.checkForUpdate().then((hasUpdate) => {
        if (hasUpdate) {
          this.swUpdate.activateUpdate().then(() => {
            window.location.reload();
          });
        } else {
          window.location.reload();
        }
      }).catch(() => {
        window.location.reload();
      });
    } else {
      window.location.reload();
    }
  }

  resetAndRetryReload() {
    sessionStorage.setItem("reloadCount", "0");
    this.reloadCount = 0;
    this.reloadMultipleTimes();
  }



  openFloatingBellPopup() {
    this.selectedFloor = '';
    this.message = '';
    this.tableNumber = undefined;
    this.isPopupOpen = true;
  }

  closePopup() {
    this.isPopupOpen = false;
  }

  submitDetails() {
    console.log('Selected Floor:', this.selectedFloor);
    console.log('Table Number:', this.tableNumber);
    this.closePopup(); // Close popup after submission
    let msg_text = "call from " + this.selectedFloor + " table - " + this.tableNumber + " on " + this.sharedService.updateCurrentDateTimeInIST();
    if (this.message != '') {
      msg_text = msg_text + " msg - " + this.message;
    }
    this.sendMessageToWebSocket(msg_text);
  }

  sendMessageToWebSocket(msg: any) {
    this.webSocketService.sendMessage(msg);
  }

}





