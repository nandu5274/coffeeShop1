import { AfterViewInit, Component, ElementRef, HostListener, ViewChild, ChangeDetectorRef } from '@angular/core';
import { WebSocketService } from '../service/WebSocket.service';
import { Observable } from 'rxjs/internal/Observable';
import { timer } from 'rxjs';
import { Howl } from 'howler';
import * as Papa from 'papaparse';
import { DatePipe } from '@angular/common';
import { DropboxService } from '../service/dropbox.service';
import { SharedService } from '../service/shared-service';
import { SingleFileOrderDto } from '../dtos/singleFileOrderDto';
import { GraphqlService } from '../service/graphql.service';
import { TimerService } from '../service/timer.service';
import { BELL_MSG_TIME_OUT, USE_DATABASE } from '../common/constanst';
import { isPwaAppMode } from '../common/pwa-mode.utils';
import {
  applyOrderItemStatusUpdate,
  isOrderItemActionPending
} from '../common/order-view.utils';
import { CustomerService } from '../service/customer.service';
import { ActivatedRoute, Router } from '@angular/router';
import { StockService } from '../service/stock.service';



@Component({
  selector: 'app-counter-cap',
  templateUrl: './counter-cap.component.html',
  styleUrls: ['./counter-cap.component.scss']
})
export class CounterCapComponent implements AfterViewInit {
  messages: string[] = [];
  Status: any = ""
  loggedIn: any = false;
  pageType: any = "cap";
  showSpinner: Boolean = false;
  isRefreshingOrderDetails: boolean = false;
  updatingItemActions: Record<string, string> = {};
  showMenuOrderModal: Boolean = false;
  approvedShowSpinner: Boolean = false;
  showCheckOutModal: Boolean = false;
  count: any = 0;
  private sound: Howl;
  private bellSound: Howl;
  employee_name:any='';
  ApprovalOrderList: SingleFileOrderDto[] = [];
  ApprovedOrderList: SingleFileOrderDto[] = [];
  orderItemsStatusList: any = [];
  orderItemsStatusLisRes: any;
  orderItemsStatus: any = {};
  ApprovedOrderListMap!: Map<string, SingleFileOrderDto[]>;
  popmessgae: any = ""
  showBellmsgAlert = false;
  isConnected = false;
  bell_msg = "";
  isTodayStockDone: boolean = true;
  showStockPrompt: boolean = false;
  constructor(private webSocketService: WebSocketService, private datePipe: DatePipe, private timerService: TimerService,
    private dropboxService: DropboxService, private graphqlService: GraphqlService,private customerService: CustomerService, 
    private sharedService: SharedService, private router: Router,  private route: ActivatedRoute, private cdr: ChangeDetectorRef,
    private stockService: StockService) {
    this.initializePushNotifications();
    this.sound = new Howl({
      src: ['assets/audio/order_waiting.mp3'],
    });
    this.bellSound = new Howl({
      src: ['assets/audio/bell.mp3'],
    });
  }
  logs: string[] = [];
  items!: any[];
  timer$!: Observable<number>;
  ngOnInit() {
    
    // this.getApprovedOrders();
    console.log = (message: string) => {
      this.logs.push(message);
      // console.log(message); // Log to the browser console
    };


    this.webSocketService.getMessageSubject().subscribe((event) => {
      // Handle incoming WebSocket messages here
      const message = event.data;
      this.triggerPopupMessage(message)
      console.log("message", message)
      this.messages.push(message);
    });
    

    this.webSocketService.getConnectionStatus().subscribe((status: boolean) => {
      this.isConnected = status;
      console.log('WebSocket connection status:', status ? 'Connected' : 'Disconnected');
    });

    this.getApprovalWaitingOrders();
  this.getUpdatedApprovedOrders();

    this.timer$ = this.timerService.getTimer();



    console.log("caption")
    this.loginCap();
    if (this.loggedIn) {
      this.checkMorningStockStatus();
    }
  }

  sendMessageToWebSocket(msg: any) {
    this.webSocketService.sendMessage(msg);
  }

  ngAfterViewInit() {


  }
  removeSubstring(str: string, substring: string): string {
    return str.replace(substring, '');
  }
  triggerPopupMessage(mesg: any) {
    const trimmedMessage = String(mesg).trim();
    let originalString = this.removeSubstring(trimmedMessage, "broad cast");
 
 if (trimmedMessage.includes("call from")) {
      this.showBellmsgAlert = false;
      this.showBellMessage(originalString);
    }

     else {
      this.schedulePushNotification(mesg)
      this.approveOrderBYpopup(mesg)
      this.popmessgae = mesg;
    }



  }


  showModal = false;

  showOrderModal = false;

  openModal(item: any) {

    this.showModal = true;

    document.body.style.overflow = 'hidden';
  }

  closeModal() {

    this.showModal = false;
    document.body.style.overflow = 'auto';
  }

  initializePushNotifications() {
    if ('Notification' in window) {
      Notification.requestPermission().then(permission => {
        if (permission === 'granted') {
          // Permission granted, you can now schedule a push notification

        }
      });
    }
  }

  schedulePushNotification(message: any) {
    setTimeout(() => {
      const options = {
        body: message,
        icon: 'assets/img/menu/lobster-bisque.jpg',
      };

      const notification = new Notification('Cafe Kubera order', options);
    }, 100); // 5 minutes in milliseconds
  }


  playSound() {
    this.sound.play();
  }

  approveOrderBYpopup(msg: any) {
    if (typeof msg === "string") {
      if (msg.includes("pickup")) {

      }
      if (msg.includes("approval") || msg.includes("kitchen")) {
        this.playSound()
        if (this.showSpinner == false) {
          this.getUpdatedApprovalWaitingOrders();
          this.getUpdatedApprovedOrders();
        } else {
          setTimeout(() => {
            if (this.showSpinner == false) {
              this.getUpdatedApprovalWaitingOrders();
              this.getUpdatedApprovedOrders();
            }
          }, 30000);
        }

      }
      // It's a string
    } else if (typeof msg === "object") {
      // It's an object

      // const order = JSON.parse(msg);
      // if(order.message == "approval")
      // {
      //   let orderItemTableDataList: any = [];
      //   let ConformOrder:any = [];
      //   let csvOrderTableData = {
      //     id:order.data.data.insert_kubera_order_one.order_ref_id,
      //     order_ref_id: order.data.data.insert_kubera_order_one.order_ref_id,
      //     table_no: order.data.data.insert_kubera_order_one.table_no,
      //     order_summary_amount: order.data.data.insert_kubera_order_one.order_summary_amount,
      //     order_additional_service_amount: order.data.data.insert_kubera_order_one.order_additional_service_amount, 
      //     order_total_amount: order.data.data.insert_kubera_order_one.order_total_amount,
      //   }
      //   order.data.data.insert_kubera_order_one.order_items.forEach((item:any) => {
      //     let orderItemTableData = {
      //       order_ref_id: item.order_ref_id,
      //       item_name: item.item_name,
      //       item_description: item.item_description,
      //       item_quantity: item.item_quantity,
      //       item_cost: item.item_cost,
      //     } 
      //     orderItemTableDataList.push(orderItemTableData)
      //   })
      //  // this.generateAndUploadCSV(csvOrderTableData, orderItemTableDataList);
      //  ConformOrder.push(orderItemTableDataList)
      //  ConformOrder.push(csvOrderTableData)

      //  this.generateAndUploadCSVKitchen(csvOrderTableData,orderItemTableDataList, order.data.data.insert_kubera_order_one.order_ref_id,order.data.data.insert_kubera_order_one.order_ref_id)
      // }
    }

  }

  generateAndUploadCSVKitchen(csvOrderTableData: any, orderItemTableDataList: any, order_ref_id: any, id: any) {
    if (USE_DATABASE) {
      return;
    }
    const orderTableFilePath = '/orders/kitchen_orders/orders/' + 'order_' + id + 'order_ref_' + order_ref_id + '.csv';
    const csvOrderTableDataCsv = this.objectsToCsv2([csvOrderTableData]);
    const orderItemTableDataListCsv = this.objectsToCsv2(orderItemTableDataList);
    const orderTableCsvData = csvOrderTableDataCsv + "\n" + orderItemTableDataListCsv


    this.dropboxService.uploadFile(orderTableFilePath, orderTableCsvData).then((response: any) => {
      console.log('File uploaded:', response);
    }).catch((error) => {

      this.dropboxService.updateFile(orderTableFilePath, orderTableCsvData).then((response: any) => {
        console.log('File updated:', response);
      }).catch((error) => {

        console.error('Error uploading file:', error);
      });

      console.error('Error uploading file:', error);
    });

  }

  generateAndUploadCSV(csvOrderTableData: any, csvOrderItemsTableData: any) {
    if (USE_DATABASE) {
      return;
    }
    const currentDate = new Date();
    const formattedDate = this.datePipe.transform(currentDate, 'yyyy_MM_dd_HH_mm_ss');
    const DateFolder = this.datePipe.transform(currentDate, 'yyyy_MM_dd');
    console.log("formattedDate", formattedDate);
    const orderTableCsvData = this.objectsToCsv([csvOrderTableData]);
    const orderTableFilePath = '/orders/current_orders/orders/' + 'order_' + formattedDate + '.csv'; // Replace with your desired Dropbox path


    const orderItemTableCsvData = this.objectsToCsv(csvOrderItemsTableData);
    const orderItemTableFilePath = '/orders/current_orders/order_items/' + 'order_items_' + formattedDate + '.csv'; // Replace with your desired Dropbox path


    this.dropboxService.uploadFile(orderTableFilePath, orderTableCsvData).then((response: any) => {
      console.log('File uploaded:', response);
    }).catch((error) => {
      console.error('Error uploading file:', error);
    });

    this.dropboxService.uploadFile(orderItemTableFilePath, orderItemTableCsvData).then((response: any) => {
      console.log('File uploaded:', response);
    }).catch((error) => {

      console.error('Error uploading file:', error);
    });
  }
  objectsToCsv(objects: any[]): string {
    const csv = Papa.unparse(objects);
    return csv;
  }
  objectsToCsv2(objects: any[]): string {
    const csv = Papa.unparse(objects, {
      header: true
    });
    return csv;
  }


  files: any[] = [];
  async getApprovalWaitingOrders() {
    if (USE_DATABASE) {
      this.ApprovalOrderList = [];
      this.showSpinner = true;
      this.graphqlService.getApprovalWaitingOrders().subscribe(
        (result: any) => {
          const orders = result.data.kubera_order || [];
          this.ApprovalOrderList = orders.map((dbOrder: any) => {
            let order: SingleFileOrderDto = new SingleFileOrderDto();
            order.order = {
              id: dbOrder.id,
              order_ref_id: dbOrder.order_ref_id,
              table_no: dbOrder.table_no,
              table_place: dbOrder.table_place,
              order_summary_amount: dbOrder.order_summary_amount,
              order_additional_service_amount: dbOrder.order_additional_service_amount,
              order_total_amount: dbOrder.order_total_amount,
              order_status: dbOrder.order_status,
              employee: dbOrder.employee,
              comments: dbOrder.comments,
              customer_number: dbOrder.customer_number,
              order_created_time: this.convertToIST(dbOrder.created_at)
            };
            order.orderItems = (dbOrder.order_items || []).map((item: any) => ({
              id: item.id,
              item_name: item.item_name,
              item_quantity: item.item_quantity,
              item_cost: item.item_cost,
              item_description: item.item_description,
              status: item.status,
              order_id: item.order_id
            }));
            return order;
          });
          this.ApprovalOrderList.sort((a, b) => Number(b.order.id) - Number(a.order.id));
          this.showSpinner = false;
        },
        (error) => {
          console.error('Error fetching waiting orders:', error);
          this.showSpinner = false;
        }
      );
    } else {
      this.ApprovalOrderList = []
      this.showSpinner = true;
      const folderPath = '/orders/approval_waiting_orders/'; // Replace with the desired folder path
      this.files = await this.dropboxService.getFilesInFolder(folderPath);
      //this.files.shift()
      for (const file of this.files) {
        file.data = await this.dropboxService.getFileData(file.path_display);
        const respo = this.sharedService.parseNestedCsvToObject(file.data.fileBlob)
        let order: SingleFileOrderDto = new SingleFileOrderDto();
        order.order = (await respo).headers1
        order.orderItems = (await respo).headers2
        this.ApprovalOrderList.push(order);
        console.log("respo - ", (await respo).headers1)
      }
      this.ApprovalOrderList.sort((a, b) => a.order.id - b.order.id);
      this.ApprovalOrderList.reverse()
      this.showSpinner = false;
    }
  }


  updatedFiles: any[] = [];
  async getUpdatedApprovalWaitingOrders() {
    if (USE_DATABASE) {
      await this.getApprovalWaitingOrders();
    } else {
      //this.ApprovalOrderList = []
      this.showSpinner = true;
      const folderPath = '/orders/approval_waiting_orders/'; // Replace with the desired folder path
      this.updatedFiles = await this.dropboxService.getFilesInFolder(folderPath);
     // this.updatedFiles.shift()
      // added only newly added files
      const addedNewFiles = this.updatedFiles.filter(item1 => !this.files.some(item2 => item2["name"] === item1["name"]));
      const removeOldFiles = this.files.filter(item1 => !this.updatedFiles.some(item2 => item2["name"] === item1["name"]));

      for (const file of addedNewFiles) {
        file.data = await this.dropboxService.getFileData(file.path_display);
        const respo = this.sharedService.parseNestedCsvToObject(file.data.fileBlob)
        let order: SingleFileOrderDto = new SingleFileOrderDto();
        order.order = (await respo).headers1
        order.orderItems = (await respo).headers2
        this.ApprovalOrderList.push(order);
        console.log("respo - ", (await respo).headers1)
      }
      addedNewFiles.forEach(value => this.files.push(value))
      removeOldFiles.forEach(value => this.removeItem(value))
      this.ApprovalOrderList.sort((a, b) => a.order.id - b.order.id);
      this.ApprovalOrderList.reverse()
      this.showSpinner = false;
    }
  }

  removeItem(item: any) {
    const index = this.files.indexOf(item);
    if (index !== -1) {
      this.files.splice(index, 1);
    }
    this.removeFromApprovalOrderList(item)
  }

  removeApprovedItem(item: any) {
    const index = this.approvedFiles.indexOf(item);
    if (index !== -1) {
      this.approvedFiles.splice(index, 1);
    }
    this.removeFromApprovedOrderList(item)
  }

  removeFromApprovalOrderList(item: any) {
    const match = item.name.match(/order_(\d+)/);
    let id: string | null; // Variable to store the extracted number

    if (match) {
      id = match[1];
    } else {
      id = null; // Set to null if no match is found
    }
    const index = this.ApprovalOrderList.findIndex(order => order.order.id === id);
    if (index !== -1) {
      this.ApprovalOrderList.splice(index, 1);
    }
  }

  removeFromApprovedOrderList(item: any) {
    const match = item.name.match(/order_(\d+)/);
    let id: string | null; // Variable to store the extracted number

    if (match) {
      id = match[1];
    } else {
      id = null; // Set to null if no match is found
    }
    const index = this.ApprovedOrderList.findIndex(order => order.order.id === id);
    if (index !== -1) {
      this.ApprovedOrderList.splice(index, 1);
    }
  }

  refreshOrder() {
    this.getUpdatedApprovalWaitingOrders();
    this.checkMorningStockStatus();
  }


  async approvedOrder(id: any, order_ref_id: any) {
    this.showSpinner = true;
    const sourcePath = '/orders/approval_waiting_orders/' + 'order_' + id + '_order_ref_' + order_ref_id + '.csv';
    let approvedDestinationPath = '/orders/approved_orders/' + 'order_' + id + '_order_ref_' + order_ref_id + '.csv';
    let res: any = "";

    if (!USE_DATABASE) {
      try {
        res = await this.dropboxService.moveFile(sourcePath, approvedDestinationPath);
        console.log('Move file response:', res);
      } catch (e) {
        console.error('Dropbox move file failed:', e);
      }
    }

    if (USE_DATABASE) {
      const pendingOrder = (this.ApprovalOrderList || []).find(
        (o: any) => Number(o?.order?.id) === Number(id)
      );
      this.graphqlService.updateOrderStatus(Number(id), 'Approved').subscribe(
        (dbRes: any) => {
          console.log('DB updateOrderStatus response:', dbRes);
          if (pendingOrder && pendingOrder.orderItems && pendingOrder.orderItems.length > 0) {
            this.stockService.deductStockForOrderItems(
              id,
              order_ref_id,
              pendingOrder.orderItems,
              'Counter'
            ).subscribe({
              next: (deductRes) => {
                console.log('Stock deduction result for counter order', order_ref_id, deductRes);
              },
              error: (err) => console.warn('Counter stock auto-deduction error (ignored):', err)
            });
          }
          this.sendMessageToWebSocket(`kitchen:${id}`);
          setTimeout(() => {
            this.refreshOrder();
          }, 1000);
        },
        (error: any) => {
          console.error('Error updating status in DB:', error);
          this.sendMessageToWebSocket(`kitchen:${id}`);
          setTimeout(() => {
            this.refreshOrder();
          }, 1000);
        }
      );
    } else {
      this.sendMessageToWebSocket(`kitchen:${id}`);
      setTimeout(() => {
        this.refreshOrder();
      }, 1000);
    }
  }

  selectedTab: string = 'waiting_order';

  selectTab(tabName: string): void {

    this.selectedTab = tabName;

    if (tabName == 'waiting_order') {
      this.getUpdatedApprovalWaitingOrders();
    } else if (tabName == 'Accepted_order') {
      this.getUpdatedApprovedOrders();
    }
  }

  isExpanded: boolean = false;
  expandedStatus: boolean = false;
  currentkey: any;
  currentClosed: boolean = false;
  toggleExpand(map: any, item: any) {
    if (this.expandedStatus) {
      map.forEach((value: any, key: any) => {
        value[0].order.isExpanded = false;
      });
      item.value[0].order.isExpanded = !item.value[0].order.isExpanded;

      if (this.currentkey == item.value[0].order.table_no && !this.currentClosed) {
        item.value[0].order.isExpanded = false
        this.currentClosed = true;
      } else {
        this.currentClosed = false;
      }
      this.currentkey = item.value[0].order.table_no;


    } else {
      item.value[0].order.isExpanded = !item.value[0].order.isExpanded;
      this.expandedStatus = !this.expandedStatus
    }
    if (item.value[0].order.isExpanded && this.expandedDiv) {
      this.expandedDiv.nativeElement.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }

  @ViewChild('expandedDiv') expandedDiv: ElementRef | undefined;

  async declineOrder(id: any, order_ref_id: any) {
    this.showSpinner = true;
    const sourcePath = '/orders/approval_waiting_orders/' + 'order_' + id + '_order_ref_' + order_ref_id + '.csv';
    let kitchenDestinationPath = '/orders/decline_orders/' + 'order_' + id + '_order_ref_' + order_ref_id + '.csv';
    
    if (!USE_DATABASE) {
      try {
        await this.dropboxService.moveFile(sourcePath, kitchenDestinationPath);
      } catch (e) {
        console.error('Dropbox move file failed:', e);
      }
    }

    if (USE_DATABASE) {
      this.graphqlService.updateOrderStatus(Number(id), 'declined').subscribe(
        (dbRes: any) => {
          console.log('DB updateOrderStatus to declined response:', dbRes);
          setTimeout(() => {
            this.refreshOrder();
          }, 1000);
        },
        (error: any) => {
          console.error('Error updating status to declined in DB:', error);
          setTimeout(() => {
            this.refreshOrder();
          }, 1000);
        }
      );
    } else {
      setTimeout(() => {
        this.refreshOrder();
      }, 1000);
    }
  }


  approvedFiles: any[] = [];
  async getApprovedOrders() {
    this.ApprovedOrderList = []
    this.approvedShowSpinner = true;
    const folderPath = '/orders/approved_orders/'; // Replace with the desired folder path
    this.approvedFiles = await this.dropboxService.getFilesInFolder(folderPath);
  //  this.approvedFiles.shift()
    for (const file of this.approvedFiles) {
      file.data = await this.dropboxService.getFileData(file.path_display);
      const respo = this.sharedService.parseNestedCsvToObject(file.data.fileBlob)
      let order: SingleFileOrderDto = new SingleFileOrderDto();
      order.order = (await respo).headers1
      order.orderItems = (await respo).headers2
      order.order.isExpanded = false
      this.ApprovedOrderList.push(order);
      console.log("respo - ", (await respo).headers1)
    }
    this.ApprovedOrderList.sort((a, b) => a.order.id - b.order.id);
    this.ApprovedOrderList.reverse()
    this.converteLIstTomap(this.ApprovedOrderList);
    this.approvedShowSpinner = false;

  }

  updatedApprovedOrderFiles: any[] = [];
  async getUpdatedApprovedOrders() {
    //this.ApprovalOrderList = []
    this.approvedShowSpinner = true;
    const folderPath = '/orders/approved_orders/'; // Replace with the desired folder path
    this.updatedApprovedOrderFiles = await this.dropboxService.getFilesInFolder(folderPath);
   // this.updatedApprovedOrderFiles.shift();
    // added only newly added files
    const addedNewFiles = this.updatedApprovedOrderFiles.filter(item1 => !this.approvedFiles.some(item2 => item2["name"] === item1["name"]));
    const removeOldFiles = this.approvedFiles.filter(item1 => !this.updatedApprovedOrderFiles.some(item2 => item2["name"] === item1["name"]));
    for (const file of addedNewFiles) {
      file.data = await this.dropboxService.getFileData(file.path_display);
      const respo = this.sharedService.parseNestedCsvToObject(file.data.fileBlob)
      let order: SingleFileOrderDto = new SingleFileOrderDto();
      order.order = (await respo).headers1
      order.orderItems = (await respo).headers2
      order.order.isExpanded = false
      this.ApprovedOrderList.push(order);
      console.log("respo - ", (await respo).headers1)
    }
    addedNewFiles.forEach(value => this.approvedFiles.push(value))
    removeOldFiles.forEach(value => this.removeApprovedItem(value))
    this.ApprovedOrderList.sort((a, b) => a.order.id - b.order.id);
    this.ApprovedOrderList.reverse()
    this.converteLIstTomap(this.ApprovedOrderList);
    this.approvedShowSpinner = false;
    this.getOrderItemStatus(this.ApprovedOrderList);
  }
  converteLIstTomap(ApprovedOrderList: any) {
    const yourMap: Map<string, SingleFileOrderDto[]> = ApprovedOrderList.reduce((map: any, obj: SingleFileOrderDto) => {
      let key = '';
      if (obj.order.table_place) {
        key = String(obj.order.table_place) + String(obj.order.table_no);
      } else {
        key = String(obj.order.table_no);
      }

      if (!map.has(key)) {
        map.set(key, []);
      }

      map.get(key)?.push(obj);

      return map;
    }, new Map<string, SingleFileOrderDto[]>());

    this.ApprovedOrderListMap = yourMap;
    console.log(yourMap);
  }
  refreshOrderStatus() {
    if (this.isRefreshingOrderDetails) {
      return;
    }
    const refreshStartedAt = Date.now();
    this.isRefreshingOrderDetails = true;
    this.cdr.detectChanges();

    this.getOrderItemStatus(this.ApprovedOrderList, () => {
      const elapsed = Date.now() - refreshStartedAt;
      const remaining = Math.max(0, 350 - elapsed);
      setTimeout(() => {
        this.isRefreshingOrderDetails = false;
        this.cdr.detectChanges();
      }, remaining);
    }, false);
  }

  refreshApprovedOrder() {
    this.getUpdatedApprovedOrders()

  }
  isSticky: boolean = false;
  @HostListener('window:scroll', ['$event'])
  checkScroll() {
    // Add the 'sticky' class to the tabs when scrolling down, and remove it when scrolling up
    this.isSticky = window.scrollY > 100;
  }

  async moveOrderToCheckOut() {
    let data = this.entry;
    this.approvedShowSpinner = true;
    const currentDate = new Date();
    const formattedDate = this.datePipe.transform(currentDate, 'yyyyMMddHHmm');
    const value = this.objectsToCsv2(data);
    let orderData: any = [];
    let orderItem: any = [];
    let filepaths: any = [];
    let id = "";
    data.forEach((field: any) => {

      let path = '/orders/approved_orders/' + 'order_' + field.order.id + '_order_ref_' + field.order.order_ref_id + '.csv'
      // Check if the path already exists in filepaths array
      if (!filepaths.includes(path)) {
        filepaths.push(path);
        orderData.push(field.order);
        orderData[0].billNo = formattedDate;
        id = id + "_" + field.order.id
        field.orderItems.forEach((item: any) => {
          orderItem.push(item)
        })
      }
    })
    const csvOrderTableDataCsv = this.objectsToCsv2(orderData);
    const orderItemTableDataListCsv = this.objectsToCsv2(orderItem);
    const orderTableCsvData = csvOrderTableDataCsv + "\n" + orderItemTableDataListCsv
    const orderTableFilePath = '/orders/checkout_orders/' + 'order' + id + '.csv';
    await this.dropboxService.uploadFile(orderTableFilePath, orderTableCsvData).then(async (response: any) => {
      console.log('File uploaded:', response);
      let resw = await this.dropboxService.deleteFile(filepaths);
      console.log(resw);
      setTimeout(() => { this.refreshApprovedOrder(); }, 3000);
      this.sendMessageToWebSocket('payment');
      this.showCheckOutModal=false
      //delete the approved orders

    }).catch((error) => {
      this.dropboxService.updateFile(orderTableFilePath, orderTableCsvData).then((response: any) => {
        console.log('File updated:', response);
        this.dropboxService.deleteFile(filepaths);
        setTimeout(() => { this.refreshApprovedOrder(); }, 3000);
        this.sendMessageToWebSocket('payment');
      }).catch((error) => {

        console.error('Error uploading file:', error);
      });

      console.error('Error uploading file:', error);
    });

  }


  isTableNUmberUndefined(): boolean {
    return this.tableNumber == null;
  }
  isTableCustomerNameUndefined(): boolean {
    return this.tableCustomerName == null;
  }
  openOrderMenuModal() {
    sessionStorage.removeItem('table')
    sessionStorage.removeItem('tableSet')
    sessionStorage.removeItem('tablePlace')
    sessionStorage.removeItem('customer_number')
    this.showMenuOrderModal = true
  }
  tableNumber: any
  tableCustomerName:any

  closeOrderMenuModal() {
    this.showMenuOrderModal = false
  }

  openMenuPage() {
    sessionStorage.setItem('table', String(this.tableNumber));
    sessionStorage.setItem('tablePlace', String(this.tablePlace || ''));
    if (this.tableCustomerName) {
      sessionStorage.setItem('tableCustomerName', String(this.tableCustomerName));
    }
    sessionStorage.setItem('tableSet', '1');
    sessionStorage.setItem('isCap', 'true');
    if (sessionStorage.getItem('order_mode') === 'self') {
      sessionStorage.removeItem('order_mode');
    }
    this.sharedService.setShowMenuFlag(1);

    const queryParams: any = {
      table: this.tableNumber,
      tablePlace: this.tablePlace || '',
      isCap: 'true'
    };
    if (this.tableCustomerName) {
      queryParams['tableCustomerName'] = this.tableCustomerName;
    }

    if (isPwaAppMode()) {
      void this.router.navigate(['/menu'], { queryParams, fragment: 'menu' });
    } else {
      const tree = this.router.createUrlTree(['/menu'], { queryParams, fragment: 'menu' });
      let url = this.router.serializeUrl(tree);
      if (window.location.pathname.includes('/coffeeShop1')) {
        url = '/coffeeShop1' + url;
      }

      window.open(url, '_blank');
    }
    this.closeOrderMenuModal();
  }

  openExistingMenuPage(data: any) {
    if (!data || !data[0] || !data[0].order) {
      return;
    }

    const tableNo = data[0].order.table_no;
    const tablePlace = data[0].order.table_place ?? '';
    const latestCustomerNumber = data.find((obj: any) => obj.order && obj.order.customer_number !== "")?.order?.customer_number || "";
    const customerName = data.find((obj: any) => obj.order && obj.order.customer_name)?.order?.customer_name || '';

    sessionStorage.removeItem('table');
    sessionStorage.removeItem('tableSet');
    sessionStorage.removeItem('tablePlace');
    sessionStorage.removeItem('customer_number');
    sessionStorage.removeItem('tableCustomerName');

    sessionStorage.setItem('table', String(tableNo));
    sessionStorage.setItem('tablePlace', String(tablePlace));
    if (latestCustomerNumber) {
      sessionStorage.setItem('customer_number', String(latestCustomerNumber));
    }
    if (customerName) {
      sessionStorage.setItem('tableCustomerName', String(customerName));
    }
    sessionStorage.setItem('tableSet', '1');
    sessionStorage.setItem('isCap', 'true');
    if (sessionStorage.getItem('order_mode') === 'self') {
      sessionStorage.removeItem('order_mode');
    }
    this.sharedService.setShowMenuFlag(1);

    const queryParams: any = {
      table: tableNo,
      tablePlace: tablePlace,
      isCap: 'true'
    };
    if (latestCustomerNumber) {
      queryParams['customer_number'] = latestCustomerNumber;
    }
    if (customerName) {
      queryParams['tableCustomerName'] = customerName;
    }

    if (isPwaAppMode()) {
      void this.router.navigate(['/menu'], { queryParams, fragment: 'menu' });
      return;
    }

    const tree = this.router.createUrlTree(['/menu'], { queryParams, fragment: 'menu' });
    let url = this.router.serializeUrl(tree);
    if (window.location.pathname.includes('/coffeeShop1')) {
      url = '/coffeeShop1' + url;
    }

    window.open(url, '_blank');
  }


  iskotPopupOpen = false;

  selectedOrder: any;
  openPopup(): void {
    this.iskotPopupOpen = true;
  }

  printValue: any
  showInvoice(invoiceData: any) {
    this.openPopup();
    this.printValue = invoiceData

  }

  closePopup(): void {
    this.iskotPopupOpen = false;
  }

  getOrderItemStatus(apporvedList: any, onComplete?: () => void, showGlobalSpinner: boolean = true) {
    if (apporvedList.length > 0) {
      if (showGlobalSpinner) {
        this.showSpinner = true;
      }
      let orderIds = apporvedList.map((item: any) => item.order.id);
      this.graphqlService.getOrderItemsByOrderID(orderIds).subscribe(
        (result) => {
          this.orderItemsStatusList = [];
          this.orderItemsStatusLisRes = result.data.kubera_order

          this.orderItemsStatusLisRes.forEach((item: any) => {
            let value: any = {};
            Object.assign(value, item);
            value.created_at = this.convertToIST(item.created_at)
            this.orderItemsStatusList.push(value);

          });
          console.log(result.data); // This will contain the data you queried
          if (showGlobalSpinner) {
            this.showSpinner = false;
          }
          if (onComplete) {
            onComplete();
          } else {
            this.cdr.detectChanges();
          }
        },
        (error) => {
          console.error('Error fetching data:', error);
          if (showGlobalSpinner) {
            this.showSpinner = false;
          }
          if (onComplete) {
            onComplete();
          } else {
            this.cdr.detectChanges();
          }
        }



      );
    } else {
      this.orderItemsStatusList = [];
      if (showGlobalSpinner) {
        this.showSpinner = false;
      }
      if (onComplete) {
        onComplete();
      } else {
        this.cdr.detectChanges();
      }
    }
  }

  isItemUpdating(orderItem: any, status?: string): boolean {
    return isOrderItemActionPending(this.updatingItemActions, orderItem, status);
  }

  updateOrderItem(orderItem: any, Status: any) {
    const itemKey = String(orderItem?.id ?? '');
    if (!itemKey || this.updatingItemActions[itemKey]) {
      return;
    }

    // Track per-button loading so other items remain interactive concurrently
    this.updatingItemActions[itemKey] = String(Status);
    this.cdr.detectChanges();

    this.graphqlService.updateOrderItem(orderItem.id, Status).subscribe(
      (result: any) => {
        try {
          const orderItemResponse = result?.data?.update_kubera_order_item?.returning?.[0];
          if (orderItemResponse) {
            applyOrderItemStatusUpdate(this.orderItemsStatusList, orderItemResponse);
          }
          console.log(result?.data);
        } finally {
          delete this.updatingItemActions[itemKey];
          this.cdr.detectChanges();
        }
      },
      (error: any) => {
        delete this.updatingItemActions[itemKey];
        this.cdr.detectChanges();
        console.error('Error fetching data:', error);
      }
    );
  }

  updateOrderStatuskot(orderId: any, Status: any) {
    this.showSpinner = true;
    this.graphqlService.updateOrderStatus(orderId, Status).subscribe(
      (result: any) => {
        let orderItemResponse = result.data.update_kubera_order.returning[0];
        this.orderItemsStatusList = this.orderItemsStatusList.map((order: any) => {
          if (order.id === orderItemResponse.id) {
            return { ...order, order_status: orderItemResponse.order_status };
          } else {
            return order;
          }
        });
        this.showSpinner = false;
        console.log(result.data); // This will contain the data you queried
      },
      (error: any) => {
        this.showSpinner = false;
        console.error('Error fetching data:', error);
      }
    );
  }

  pickupOrder(orderId: any, Status: any, table_no: any) {

    this.sendMessageToWebSocket("\n test");
  }


  getStatusClass(status: string): string {
    switch (status) {
      case 'Done':
        return 'status-done';
      case 'progress':
        return 'status-pending';
      case 'Cancel':
        return 'status-cancel';
      // Add more cases if needed
      default:
        return ''; // Default class when status doesn't match any case
    }
  }


  convertToIST(utcDate: string): string {
    const date = new Date(utcDate);
    let istDate = this.datePipe.transform(date, 'yyyy-MM-dd HH:mm:ss', 'IST');
    istDate = this.convertTo12HourFormat(istDate!);
    return istDate || '';
  }

  toggleModal(): void {
    console.log('toggleModal() triggered in counter-cap. Previous state of showOrderModal:', this.showOrderModal);
    this.showOrderModal = !this.showOrderModal;
    console.log('toggleModal() triggered in counter-cap. New state of showOrderModal:', this.showOrderModal);
    this.toggleBodyScroll(this.showOrderModal);
    this.cdr.detectChanges();
  }

  convertTo12HourFormat(time: string): string {
    const timeArray = time.split(' ');
    const [datePart, timePart] = timeArray;
    const [hours, minutes, seconds] = timePart.split(':');

    let period = 'AM';
    let hours12 = parseInt(hours, 10);

    if (hours12 >= 12) {
      period = 'PM';
      if (hours12 > 12) {
        hours12 -= 12;
      }
    }

    const twelveHourFormat = `${datePart} ${hours12}:${minutes}:${seconds} ${period}`;
    return twelveHourFormat;
  }

  @HostListener('window:keyup.esc')
  onEscKeyup() {
    if (this.showOrderModal) {
      this.toggleModal();
    }
  }

  private toggleBodyScroll(shouldEnable: boolean): void {
    const body = document.body;
    if (shouldEnable) {
      body.classList.add('right-modal-open');
    } else {
      body.classList.remove('right-modal-open');
    }
  }

  updateOrderStatus(event: any, object: any) {
    if (event == 'kot') {

      if (object.order_status == 'approval_waiting') {
        this.updateOrderStatuskot(object.id, "Done")
      } else if (object.order_status == 'Approved' || object.order_status == 'print') {
        this.updateOrderStatuskot(object.id, "print")
      }

    }
  }

  tablePlace: string = '';
  showDropdown: boolean = false;
  options: string[] = ['GR','GI', 'GO', 'FO', 'FI', 'PG', 'PF', 'C'];

  toggleDropdown() {
    this.showDropdown = !this.showDropdown;
  }

  selectOption(option: string) {
    this.tablePlace = option;
    this.showDropdown = false;
  }


  handleLoginStatus(status: boolean) {
    this.loggedIn = status;
    if (status) {
      this.loginCap();
      this.checkMorningStockStatus();
    }
  }

  checkMorningStockStatus(): void {
    if (!this.loggedIn) return;
    const today = this.stockService.getTodayDateString();
    const dismissed = sessionStorage.getItem('dismissed_stock_prompt_' + today);
    this.stockService.checkTodayStockStatus().subscribe({
      next: (isDone: boolean) => {
        this.isTodayStockDone = isDone;
        if (!isDone && !dismissed) {
          this.showStockPrompt = true;
        } else {
          this.showStockPrompt = false;
        }
      },
      error: (err: any) => {
        console.error('Error checking morning stock status:', err);
      }
    });
  }

  dismissStockPrompt(): void {
    this.showStockPrompt = false;
    const today = this.stockService.getTodayDateString();
    sessionStorage.setItem('dismissed_stock_prompt_' + today, 'true');
  }

  goToStockPortal(): void {
    if (this.employee_name) {
      localStorage.setItem('kubera_staff_name', this.employee_name);
    }
    sessionStorage.removeItem('stock_user');
    this.router.navigate(['/stock']);
  }
  loginCap() {
    let localStorageData = localStorage.getItem("cap_user");

    if (localStorageData) {
      let user_details = JSON.parse(atob(localStorage.getItem('cap_user')!));
      this.employee_name = user_details.user_name;
      let is_user_Session_Expired: any = this.validateUserSession(user_details);
      if (!is_user_Session_Expired) {
        this.loggedIn = !is_user_Session_Expired;
      } else {
        this.loggedIn = false
        localStorage.removeItem("cap_user");

      }
    } else {
      this.loggedIn = false
    }

  }


  validateUserSession(user_details: any) {

    const givenDateObj = new Date(user_details.renew_date);

    // Adjust for EST to IST time difference (9 hours and 30 minutes)
    givenDateObj.setTime(givenDateObj.getTime() + (9 * 60 + 30) * 60 * 1000);

    const currentDate = new Date();

    const timeDiff = currentDate.getTime() - givenDateObj.getTime();
    const hoursDiff = timeDiff / (1000 * 60 * 60);
    let is_Exceeeded = hoursDiff >= user_details.expire_in;
    return is_Exceeeded;
  }
  alertMessages: string[] = [];
  addNewAlert(newMessage: string) {
    // Add the new message to the beginning of the array
    this.alertMessages.unshift(newMessage);

    // Display the alert
    this.showBellmsgAlert = true;
  }

  entry:any;
  showCheckOutConfirmationModal(entry:any) {
  this.showCheckOutModal = true;
  this.entry = entry;
}
closeCheckOutModal(){
  this.showCheckOutModal = false;

}

  showBellMessage(msg:any) {
    this.showBellmsgAlert = true;
    this.bell_msg = msg;
    this.bellSound.play()
    navigator.vibrate([200, 100, 200]);  
    this.addNewAlert( this.bell_msg )
    // Hide the alert message after 10 minutes (600,000 ms)
    setTimeout(() => {
      if (this.alertMessages.length > 0) {
        // Remove the oldest message (the last in the array)
        this.alertMessages.pop();
        // Hide the alert if there are no more messages
        if (this.alertMessages.length === 0) {
          this.showBellmsgAlert = false;
        }
      }
    }, BELL_MSG_TIME_OUT); // 1 minute = 60000 ms
  }

  isMemberShipModalOpen: boolean = false;
  showUserNotFoundError: boolean = false;
  showUserFoundBanner: boolean = false;
  isProfileModalOpen: boolean = false;
  customerMobileNumber: string = '';
  GenerateMemberShip()
  {
this.isMemberShipModalOpen = true
  }

  closeMemberShipModal() {
    this.isMemberShipModalOpen = false;
  }

  checkProfile(){
    this.showSpinner = true
  
   this.customerService.getCustomerPointAndDetailsByNumber(this.customerMobileNumber).subscribe((response) => {

      if (response.data.kubera_profile_customer_points.length>0) {
        this.showUserNotFoundError = false
        this.showUserFoundBanner = true
    }else{
      this.showUserNotFoundError = true
      this.showUserFoundBanner = false
    }
    this.showSpinner = false
  })
  }


  // Card rotation
  mobile_number:any;
  getProfileDetails(){
    this.isProfileModalOpen = true;
  }

  closeProfileModalClose() { 
    this.isProfileModalOpen = false;
  }

  navigateToProfile(){
    const encodedData = btoa(this.mobile_number);
    let url = this.router.serializeUrl(
      this.router.createUrlTree(['/coffeeShop1/profile'], { queryParams: { data: encodedData } })
    );
    if (window.location.hostname === 'localhost') {
       url = this.router.serializeUrl(
        this.router.createUrlTree(['/profile'], { queryParams: { data: encodedData } })
      );
    }
    window.open(url, '_blank');
    this.closeProfileModalClose()
    }
  
}
