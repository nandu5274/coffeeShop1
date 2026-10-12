import { trigger, transition, style, animate } from '@angular/animations';

import { Component, ElementRef, HostListener, OnDestroy, OnInit, Renderer2, ViewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Howl } from 'howler';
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
  private sound: Howl;
  isPopupOpen = false;
  selectedFloor = '';
  tableNumber = undefined;
  message = '';
  floors = ['Ground Floor', '1st Floor', 'out door'];
  hideCallWaiter = false;
  /** Hide Cafe Kubera marketing nav/footer on staff pages like delivery-agent */
  hideMarketingShell = false;
  private routerSub?: Subscription;

  public loadScript(url: string) {
    let node = document.createElement('script');
    node.src = url;
    node.type = 'text/javascript';
    document.getElementsByTagName('head')[0].appendChild(node);
  }

  hearts: { left: number, duration: number }[] = [];
  @ViewChild('container') container!: ElementRef;

  constructor(
    private renderer: Renderer2,
    private dataService: HasuraApiService,
    private webSocketService: WebSocketService,
    private sharedService: SharedService,
    private router: Router,
    private swUpdate: SwUpdate
  ) {
    this.sound = new Howl({
      src: ['assets/audio/ipl.mp3'],
    });
  }



  playSound() {
    this.sound.play();
  }



  ngOnInit(): void {
    if (this.swUpdate.isEnabled) {
      this.swUpdate.versionUpdates
        .pipe(filter((evt): evt is VersionReadyEvent => evt.type === 'VERSION_READY'))
        .subscribe(() => {
          this.swUpdate.activateUpdate().then(() => {
            document.location.reload();
          });
        });
    }

    this.loadScript("assets/js/main.js");
    this.generateHearts();
    this.getLatestVersion()
    this.openModal('d')

    //below code is for popups 


    //this.playSound();
    this.updateImageBasedOnScreenSize();
    //above code is for popups
    this.refreshShellVisibility();
    this.routerSub = this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(() => this.refreshShellVisibility());
  }

  ngOnDestroy(): void {
    this.routerSub?.unsubscribe();
  }

  refreshShellVisibility(): void {
    const url = this.router.url || '';
    const deliveryMode = sessionStorage.getItem('order_mode') === 'delivery';
    this.hideMarketingShell = isStaffShellUrl(url);
    this.hideCallWaiter =
      this.hideMarketingShell ||
      isCustomerDeliveryUrl(url) ||
      (deliveryMode && (url.includes('/menu') || url.includes('/items-cart')));
    if (this.hideCallWaiter) {
      this.isPopupOpen = false;
    }
    document.body.classList.toggle('staff-shell', this.hideMarketingShell);
  }

  ngAfterViewInit(): void {
    if (this.container) {
      this.scrollToBottom();
    }

  }

  getLatestVersion() {
    this.dataService.getLatestVersion().subscribe((response) => {
      // Handle the response here
      const versionNumber = response.kubera_Account_ui_version[0].verison;
      const recursiveStatus = response.kubera_Account_ui_version[0].recursive;
      console.log("API version - ", versionNumber);
      console.log("UI version - ", this.version); // Example: log the response
      this.checkVersion(versionNumber, recursiveStatus)
    },
      (error) => {
        // Handle errors here
        console.error(error);
      });
  }

  generateHearts(): void {
    let counter = 0;
    const intervalId = setInterval(() => {
      if (counter >= 50) {
        clearInterval(intervalId);
        return;
      }
      const newHeart = {
        left: this.getRandomNumber(0, window.innerWidth - 20),
        duration: this.getRandomNumber(3, 7) // Duration in seconds
      };
      this.hearts.push(newHeart);
      this.scrollToBottom();
      counter++;
    }, 900);
  }

  scrollToBottom(): void {
    try {
      if (this.container) {
        this.renderer.setProperty(this.container.nativeElement, 'scrollTop', this.container.nativeElement.scrollHeight);
      }
    } catch (err) {
      console.error(err);
    }
  }

  getRandomNumber(min: number, max: number): number {
    return Math.random() * (max - min) + min;
  }

  @HostListener('window:scroll', ['$event'])
  onScroll(event: any): void {
    this.restartAnimation();
  }

  restartAnimation(): void {
    const elements = document.querySelectorAll('.heart');
    elements.forEach((element) => {
      element.classList.remove('animation');

      element.classList.add('animation');
    });
  }


  showModal = false;

  showOrderModal = false;

  openModal(item: any) {

    this.showModal = true;
    this.updateImageBasedOnScreenSize()
    document.body.style.overflow = 'hidden';
  }

  closeModal() {

    this.showModal = false;
    document.body.style.overflow = 'auto';
  }

  @HostListener('window:resize', ['$event'])
  onResize(event: any) {
    this.updateImageBasedOnScreenSize();
  }
  imageUrl: string = '';
  updateImageBasedOnScreenSize() {
    const screenWidth = window.innerWidth;
    if (screenWidth < 768) {
      // Set image for small screens
      this.imageUrl = 'assets/img/event/exp.jpg';
    } else {
      // Set image for larger screens
      this.imageUrl = 'assets/img/event/exp-L.jpg';
    }
    // Instant browser image preloader
    if (typeof window !== 'undefined' && this.imageUrl) {
      const preloadImg = new Image();
      preloadImg.src = this.imageUrl;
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





