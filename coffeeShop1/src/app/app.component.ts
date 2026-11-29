import { trigger, transition, style, animate } from '@angular/animations';

import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Subscription, filter } from 'rxjs';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { VERSION } from './common/constanst';
import { isCustomerDeliveryUrl, isStaffShellUrl } from './common/delivery.utils';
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
  private routerSub?: Subscription;
  private swSub?: Subscription;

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

    const currentPath = (window.location.pathname || '/').split('?')[0];
    const isHomePath = currentPath === '/' || currentPath === '' || currentPath === '/index.html';
    if (isHomePath && !sessionStorage.getItem('hasSeenAdModal')) {
      this.openModal('d');
    }

    this.refreshShellVisibility();
    this.routerSub = this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(() => this.refreshShellVisibility());
  }

  ngOnDestroy(): void {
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
    const deliveryMode = sessionStorage.getItem('order_mode') === 'delivery';
    this.hideMarketingShell = isStaffShellUrl(url);
    this.hideCallWaiter =
      this.hideMarketingShell ||
      isCustomerDeliveryUrl(url) ||
      this.isNonTablePublicOrStaffPath(path) ||
      this.isNotFoundRouteActive() ||
      (deliveryMode && (path === '/menu' || path === '/order-menu' || path.startsWith('/items-cart')));
    if (this.hideCallWaiter) {
      this.isPopupOpen = false;
    }
    if (!this.isNonTablePublicOrStaffPath(path) && path !== '/' && path !== '') {
      this.closeModal();
    }
    const isGamesRoute = path === '/games' || path.startsWith('/games/');
    document.body.classList.toggle('staff-shell', this.hideMarketingShell);
    document.body.classList.toggle('games-fullscreen', isGamesRoute);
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





