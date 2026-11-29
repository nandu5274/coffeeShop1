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
import {
  BELL_MSG_TIME_OUT,
  DELIVERY_TABLE_PLACE,
  USE_DATABASE
} from '../common/constanst';
import { deliveryDisplayTableNo } from '../common/delivery.utils';
import { isPwaAppMode } from '../common/pwa-mode.utils';
import {
  applyOrderItemStatusUpdate,
  isOrderItemActionPending
} from '../common/order-view.utils';
import { CustomerService } from '../service/customer.service';
import { ActivatedRoute, Router } from '@angular/router';
import { DeliveryHistoryService } from '../service/delivery-history.service';
import { WhatsappNotifyService } from '../service/whatsapp-notify.service';
import { StockService } from '../service/stock.service';
import { firstValueFrom } from 'rxjs';



@Component({
  selector: 'app-captain-page',
  templateUrl: './captain-page.component.html',
  styleUrls: ['./captain-page.component.scss']
})
export class CaptainPageComponent implements AfterViewInit {
  USE_DATABASE = USE_DATABASE;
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
  orderDetailsSearchQuery: string = '';
  orderDetailsStatusFilter: 'ALL' | 'progress' | 'Done' | 'delivery' = 'ALL';
  ApprovedOrderListMap!: Map<string, SingleFileOrderDto[]>;
  popmessgae: any = ""
  showBellmsgAlert = false;
  isConnected = false;
  bell_msg = "";
  isTodayStockDone: boolean = true;
  showStockPrompt: boolean = false;
  orderSideNotifications: Array<{
    uid: string;
    orderId: string;
    type: 'waiting' | 'approved';
    title: string;
    tableLabel: string;
    time: string;
    items: Array<{ name: string; qty: any }>;
  }> = [];
  private notifiedWaitingIds = new Set<string>();
  private notifiedApprovedIds = new Set<string>();
  private orderNotifyUid = 0;
  constructor(private webSocketService: WebSocketService, private datePipe: DatePipe, private timerService: TimerService,
    private dropboxService: DropboxService, private graphqlService: GraphqlService,private customerService: CustomerService, 
    private sharedService: SharedService, private router: Router,  private route: ActivatedRoute, private cdr: ChangeDetectorRef,
    private deliveryHistory: DeliveryHistoryService, private whatsappNotify: WhatsappNotifyService,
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

  dismissOrderSideNotification(uid: string) {
    this.orderSideNotifications = this.orderSideNotifications.filter(n => n.uid !== uid);
  }

  private buildOrderNotifyPayload(orderDto: any, type: 'waiting' | 'approved') {
    const order = orderDto?.order || {};
    const items = (orderDto?.orderItems || []).map((item: any) => ({
      name: item.item_name,
      qty: item.item_quantity
    }));
    return {
      uid: `${type}-${order.id}-${++this.orderNotifyUid}`,
      orderId: String(order.id ?? ''),
      type,
      title: type === 'waiting' ? 'Order is waiting for approval' : 'New order approved',
      tableLabel: this.orderTableLabel(order) || `${order.table_place || ''} ${order.table_no || ''}`.trim(),
      time: order.order_created_time || order.created_at || '',
      items
    };
  }

  pushWaitingOrderNotification(orderDto: any) {
    const orderId = String(orderDto?.order?.id ?? '');
    if (!orderId || this.notifiedWaitingIds.has(orderId)) {
      return;
    }
    this.notifiedWaitingIds.add(orderId);
    this.orderSideNotifications.unshift(this.buildOrderNotifyPayload(orderDto, 'waiting'));
    this.playSound();
    try {
      navigator.vibrate([200, 100, 200]);
    } catch (_) {}
  }

  pushApprovedOrderNotification(orderDto: any) {
    const orderId = String(orderDto?.order?.id ?? '');
    if (!orderId || this.notifiedApprovedIds.has(orderId)) {
      return;
    }
    this.notifiedApprovedIds.add(orderId);
    this.orderSideNotifications.unshift(this.buildOrderNotifyPayload(orderDto, 'approved'));
    this.playSound();
    try {
      navigator.vibrate([200, 100, 200]);
    } catch (_) {}
  }

  private seedWaitingNotificationIds() {
    (this.ApprovalOrderList || []).forEach((orderDto: any) => {
      const id = String(orderDto?.order?.id ?? '');
      if (id) {
        this.notifiedWaitingIds.add(id);
      }
    });
  }

  private notifyNewWaitingOrdersFromList() {
    (this.ApprovalOrderList || []).forEach((orderDto: any) => {
      this.pushWaitingOrderNotification(orderDto);
    });
  }

  private parseWsOrderId(msg: string, prefix: string): number | null {
    const m = String(msg).match(new RegExp(`${prefix}\\s*:\\s*(\\d+)`, 'i'));
    return m ? Number(m[1]) : null;
  }

  private notifyApprovedFromWs(msg: string) {
    const orderId = this.parseWsOrderId(msg, 'kitchen');
    if (orderId != null) {
      if (this.notifiedApprovedIds.has(String(orderId))) {
        return;
      }
      const local = (this.ApprovalOrderList || []).find(o => Number(o?.order?.id) === orderId)
        || (this.ApprovedOrderList || []).find(o => Number(o?.order?.id) === orderId);
      if (local) {
        this.pushApprovedOrderNotification(local);
        return;
      }
      if (USE_DATABASE) {
        this.graphqlService.getPaidOrdersByIds([orderId]).subscribe((result: any) => {
          const dbOrder = (result?.data?.kubera_order || [])[0];
          if (!dbOrder) {
            return;
          }
          const orderDto = {
            order: {
              id: dbOrder.id,
              order_ref_id: dbOrder.order_ref_id,
              table_no: dbOrder.table_no,
              table_place: dbOrder.table_place,
              order_created_time: this.convertToIST(dbOrder.created_at)
            },
            orderItems: dbOrder.order_items || []
          };
          this.pushApprovedOrderNotification(orderDto);
        });
      }
      return;
    }
    this.playSound();
  }

  private waitingIdsSeeded = false;

  private refreshListsForWs(msg: string) {
    const isApproval = msg.includes("approval");
    if (isApproval) {
      this.selectedTab = 'waiting_order';
    }
    if (USE_DATABASE) {
      this.showSpinner = true;
      this.syncActiveOrdersDb(() => {
        this.showSpinner = false;
        if (isApproval) {
          this.notifyNewWaitingOrdersFromList();
        }
      });
      if (!isApproval) {
        this.getUpdatedApprovedOrdersDb();
      }
    } else {
      this.getUpdatedApprovalWaitingOrders().then(() => {
        if (isApproval) {
          this.notifyNewWaitingOrdersFromList();
        }
      });
      this.getUpdatedApprovedOrders();
    }
  }

  approveOrderBYpopup(msg: any) {
    if (typeof msg === "string") {
      if (msg.includes("pickup")) {

      }
      if (msg.includes("approval") || msg.includes("kitchen")) {
        if (msg.includes("kitchen")) {
          this.notifyApprovedFromWs(msg);
        }
        if (this.showSpinner == false) {
          this.refreshListsForWs(msg);
        } else {
          setTimeout(() => {
            if (this.showSpinner == false) {
              this.refreshListsForWs(msg);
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


  isSyncingActiveOrders = false;
  syncActiveOrdersDb(callback?: () => void, forceRefreshItems: boolean = false) {
    if (this.isSyncingActiveOrders) {
      if (callback) callback();
      return;
    }
    this.isSyncingActiveOrders = true;

    // Calculate operational shift start date:
    // Restaurant is open till 1:00 AM (shift extends past midnight until 05:00 AM).
    // If the current time is past midnight (hour < 5), include active orders starting from yesterday 00:00:00.
    const now = new Date();
    const shiftStart = new Date(now);
    if (now.getHours() < 5) {
      shiftStart.setDate(shiftStart.getDate() - 1);
    }
    shiftStart.setHours(0, 0, 0, 0);
    const startDate = shiftStart.toISOString();

    const currentTab = this.selectedTab;
    const targetStatuses = currentTab === 'waiting_order'
      ? ['approval_waiting']
      : ['Approved', 'print', 'out_for_delivery'];

    this.graphqlService.getActiveOrdersBasic(targetStatuses, startDate).subscribe(
      (result: any) => {
        try {
          const activeOrders = result.data?.kubera_order || [];
          
          // 1. Gather status map from DB
          const dbStatusMap = new Map<number, string>();
          activeOrders.forEach((o: any) => dbStatusMap.set(Number(o.id), o.order_status));

          // 2. Identify missing/status-changed IDs we need to fetch
          const idsToFetch: number[] = [];

          activeOrders.forEach((o: any) => {
            const id = Number(o.id);
            const status = o.order_status;
            
            if (currentTab === 'waiting_order') {
              const existing = this.ApprovalOrderList.find(item => item?.order && Number(item.order.id) === id);
              if (!existing || !existing.order || existing.order.order_status !== status) {
                idsToFetch.push(id);
              }
            } else {
              const existing = this.ApprovedOrderList.find(item => item?.order && Number(item.order.id) === id);
              if (forceRefreshItems || !existing || !existing.order || existing.order.order_status !== status) {
                idsToFetch.push(id);
              }
            }
          });

          // 3. Remove locally loaded orders that are no longer in DB or have changed status
          if (currentTab === 'waiting_order') {
            this.ApprovalOrderList = this.ApprovalOrderList.filter(item => {
              if (!item || !item.order) return false;
              const id = Number(item.order.id);
              return dbStatusMap.get(id) === 'approval_waiting';
            });
          } else {
            this.ApprovedOrderList = this.ApprovedOrderList.filter(item => {
              if (!item || !item.order) return false;
              const id = Number(item.order.id);
              const dbStatus = dbStatusMap.get(id);
              return dbStatus === 'Approved' || dbStatus === 'print' || dbStatus === 'out_for_delivery';
            });
          }

          // 4. Fetch details for missing/changed orders
          if (idsToFetch.length > 0) {
            this.graphqlService.getPaidOrdersByIds(idsToFetch).subscribe(
              (detailsResult: any) => {
                try {
                  const detailedOrders = detailsResult.data?.kubera_order || [];
                  detailedOrders.forEach((dbOrder: any) => {
                    const prevOrder = this.ApprovedOrderList.find(o => o?.order && Number(o.order.id) === Number(dbOrder.id));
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
                      order_created_time: this.convertToIST(dbOrder.created_at),
                      isExpanded: Boolean(prevOrder?.order?.isExpanded)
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

                    if (dbOrder.order_status === 'approval_waiting') {
                      this.ApprovalOrderList = this.ApprovalOrderList.filter(o => o?.order && Number(o.order.id) !== dbOrder.id);
                      this.ApprovalOrderList.push(order);
                    } else if (
                      dbOrder.order_status === 'Approved' ||
                      dbOrder.order_status === 'print' ||
                      dbOrder.order_status === 'out_for_delivery'
                    ) {
                      this.ApprovedOrderList = this.ApprovedOrderList.filter(o => o?.order && Number(o.order.id) !== dbOrder.id);
                      this.ApprovedOrderList.push(order);
                    }
                  });

                  // Finalize sorting and conversions
                  this.finalizeActiveOrdersLists();
                  this.isSyncingActiveOrders = false;
                  if (callback) callback();
                } catch (e) {
                  console.error('Exception in getPaidOrdersByIds details handler:', e);
                  this.isSyncingActiveOrders = false;
                  if (callback) callback();
                }
              },
              (err: any) => {
                console.error('Error fetching delta active orders details:', err);
                this.isSyncingActiveOrders = false;
                if (callback) callback();
              }
            );
          } else {
            // No details to fetch, just clean up and render
            this.finalizeActiveOrdersLists();
            this.isSyncingActiveOrders = false;
            if (callback) callback();
          }
        } catch (e) {
          console.error('Exception in getActiveOrdersBasic next handler:', e);
          this.isSyncingActiveOrders = false;
          if (callback) callback();
        }
      },
      (err: any) => {
        console.error('Error fetching basic orders for statuses ' + targetStatuses.join(','), err);
        this.isSyncingActiveOrders = false;
        if (callback) callback();
      }
    );
  }

  finalizeActiveOrdersLists() {
    this.ApprovalOrderList.sort((a, b) => Number(b.order.id) - Number(a.order.id));
    this.ApprovedOrderList.sort((a, b) => Number(b.order.id) - Number(a.order.id));
    this.converteLIstTomap(this.ApprovedOrderList);
    this.getOrderItemStatus(this.ApprovedOrderList);
    if (!this.waitingIdsSeeded) {
      this.seedWaitingNotificationIds();
      this.waitingIdsSeeded = true;
    }
  }

  files: any[] = [];
  async getApprovalWaitingOrders() {
    if (USE_DATABASE) {
      this.showSpinner = true;
      this.syncActiveOrdersDb(() => {
        this.showSpinner = false;
      });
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
      if (!this.waitingIdsSeeded) {
        this.seedWaitingNotificationIds();
        this.waitingIdsSeeded = true;
      }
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
    const index = this.ApprovalOrderList.findIndex(order => order?.order?.id === id);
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


  loadingOrderId: any = null;

  async approvedOrder(id: any, order_ref_id: any) {
    this.loadingOrderId = id;
    const pendingOrder = (this.ApprovalOrderList || []).find(
      (o: any) => Number(o?.order?.id) === Number(id)
    );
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
      this.graphqlService.updateOrderStatus(Number(id), 'Approved').subscribe(
        async (dbRes: any) => {
          console.log('DB updateOrderStatus response:', dbRes);
          await this.syncDeliverySideEffects(Number(id), 'Approved', 'Café confirmed — preparing your order');
          if (pendingOrder) {
            this.pushApprovedOrderNotification(pendingOrder);
            if (pendingOrder.orderItems && pendingOrder.orderItems.length > 0) {
              this.stockService.deductStockForOrderItems(
                id,
                order_ref_id,
                pendingOrder.orderItems,
                this.employee_name || 'Captain'
              ).subscribe({
                next: (deductRes) => {
                  console.log('Stock deduction result for order', order_ref_id, deductRes);
                },
                error: (err) => console.warn('Stock auto-deduction error (ignored):', err)
              });
            }
          }
          this.sendMessageToWebSocket(`kitchen:${id}`);
          setTimeout(() => {
            this.loadingOrderId = null;
            this.refreshOrder();
          }, 1000);
        },
        (error: any) => {
          console.error('Error updating status in DB:', error);
          if (pendingOrder) {
            this.pushApprovedOrderNotification(pendingOrder);
          }
          this.sendMessageToWebSocket(`kitchen:${id}`);
          setTimeout(() => {
            this.loadingOrderId = null;
            this.refreshOrder();
          }, 1000);
        }
      );
    } else {
      if (pendingOrder) {
        this.pushApprovedOrderNotification(pendingOrder);
      }
      this.sendMessageToWebSocket(`kitchen:${id}`);
      setTimeout(() => {
        this.loadingOrderId = null;
        this.refreshOrder();
      }, 1000);
    }
  }

  selectedTab: any = 'waiting_order';

  selectTab(tabName: string): void {

    this.selectedTab = tabName;

    if (tabName == 'waiting_order') {
      this.getUpdatedApprovalWaitingOrders();
    } else if (tabName == 'Accepted_order') {
      this.getUpdatedApprovedOrders();
    } else if (tabName == 'Accepted_order_db') {
      this.getUpdatedApprovedOrdersDb();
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
    this.loadingOrderId = id;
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
            this.loadingOrderId = null;
            this.refreshOrder();
          }, 1000);
        },
        (error: any) => {
          console.error('Error updating status to declined in DB:', error);
          setTimeout(() => {
            this.loadingOrderId = null;
            this.refreshOrder();
          }, 1000);
        }
      );
    } else {
      setTimeout(() => {
        this.loadingOrderId = null;
        this.refreshOrder();
      }, 1000);
    }
  }


  approvedFiles: any[] = [];
  async getApprovedOrders() {
    if (USE_DATABASE) {
      this.getApprovedOrdersDb();
      return;
    }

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
    if (USE_DATABASE) {
      this.getApprovedOrdersDb();
      return;
    }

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

  async getApprovedOrdersDb() {
    this.approvedShowSpinner = true;
    this.syncActiveOrdersDb(() => {
      this.approvedShowSpinner = false;
    }, true);
  }

  async getUpdatedApprovedOrdersDb() {
    await this.getApprovedOrdersDb();
  }
  CombinedApprovedOrders: any[] = [];
  converteLIstTomap(ApprovedOrderList: any) {
    const yourMap: Map<string, SingleFileOrderDto[]> = (ApprovedOrderList || []).reduce((map: any, obj: SingleFileOrderDto) => {
      if (!obj || !obj.order) return map;
      const key = this.orderGroupKey(obj.order);

      if (!map.has(key)) {
        map.set(key, []);
      }

      map.get(key)?.push(obj);

      return map;
    }, new Map<string, SingleFileOrderDto[]>());

    this.ApprovedOrderListMap = yourMap;
    console.log(yourMap);

    // Build the combined orders array
    const combined: any[] = [];
    yourMap.forEach((orders, tableKey) => {
      if (!orders || orders.length === 0 || !orders[0].order) return;
      const firstOrder = orders[0].order;
      
      // Combine order IDs
      const rawOrderIds = orders.map(o => o?.order?.id ? '#' + o.order.id : '').filter(id => id !== '').reverse();
      const orderIds = rawOrderIds.join(', ');
      
      let displayedOrderIds = '';
      let hasMoreOrderIds = false;
      let remainingCount = 0;
      if (rawOrderIds.length > 2) {
        displayedOrderIds = rawOrderIds.slice(0, 2).join(', ');
        hasMoreOrderIds = true;
        remainingCount = rawOrderIds.length - 2;
      } else {
        displayedOrderIds = orderIds;
      }

      // Combine customer numbers (unique, non-empty)
      const customerNumbers = Array.from(new Set(
        orders.map(o => o?.order?.customer_number).filter(n => n && n.trim() !== '')
      )).join(', ');

      // Combine comments (non-empty)
      const commentsList = orders.map(o => o?.order?.comments).filter(c => c && c.trim() !== '');
      const combinedComments = commentsList.length > 0 ? commentsList.join('; ') : '';

      // Combine employees
      const employees = Array.from(new Set(
        orders.map(o => o?.order?.employee).filter(e => e && e.trim() !== '')
      )).join(', ');

      // Combine items (sum quantities for same item name)
      const itemMap = new Map<string, any>();
      orders.forEach(o => {
        if (o.orderItems) {
          o.orderItems.forEach((item: any) => {
            const name = item.item_name;
            if (itemMap.has(name)) {
              const existing = itemMap.get(name);
              existing.item_quantity += item.item_quantity;
            } else {
              itemMap.set(name, {
                item_name: name,
                item_cost: item.item_cost,
                item_quantity: item.item_quantity
              });
            }
          });
        }
      });
      const combinedItems = Array.from(itemMap.values());

      // Sum amounts
      const subtotal = orders.reduce((sum, o) => sum + (o.order?.order_summary_amount || 0), 0);
      const service_charge = orders.reduce((sum, o) => sum + (o.order?.order_additional_service_amount || 0), 0);
      const total_amount = orders.reduce((sum, o) => sum + (o.order?.order_total_amount || 0), 0);

      const statuses = orders.map((o) => o?.order?.order_status).filter(Boolean);
      const order_status = statuses.includes('out_for_delivery')
        ? 'out_for_delivery'
        : firstOrder.order_status || '';

      combined.push({
        tableKey: tableKey,
        table_place: firstOrder.table_place || '',
        table_no: firstOrder.table_no || '',
        tableLabel: this.orderTableLabel(firstOrder),
        isDelivery: this.isOnlineDeliveryOrder(firstOrder),
        order_status: order_status,
        orderIds: orderIds,
        displayedOrderIds: displayedOrderIds,
        hasMoreOrderIds: hasMoreOrderIds,
        remainingCount: remainingCount,
        latest_time: firstOrder.order_created_time || '',
        customer_number: customerNumbers,
        comments: combinedComments,
        employee: employees,
        combinedItems: combinedItems,
        subtotal: subtotal,
        service_charge: service_charge,
        total_amount: total_amount,
        rawOrders: orders
      });
    });

    this.CombinedApprovedOrders = combined;
    void this.refreshDeliveryPaymentStatuses(combined);
  }
  refreshOrderStatus() {
    if (this.isRefreshingOrderDetails) {
      return;
    }
    const refreshStartedAt = Date.now();
    this.showSpinner = true;
    this.isRefreshingOrderDetails = true;
    this.cdr.detectChanges();

    const finishRefresh = () => {
      const elapsed = Date.now() - refreshStartedAt;
      const remaining = Math.max(0, 350 - elapsed);
      setTimeout(() => {
        this.showSpinner = false;
        this.isRefreshingOrderDetails = false;
        this.cdr.detectChanges();
      }, remaining);
    };

    if (USE_DATABASE) {
      this.syncActiveOrdersDb(() => {
        finishRefresh();
      }, true);
    } else {
      this.getUpdatedApprovedOrders()
        .then(() => {
          this.getOrderItemStatus(this.ApprovedOrderList);
        })
        .catch((err) => {
          console.error('Error refreshing order details:', err);
        })
        .finally(() => {
          finishRefresh();
        });
    }
  }

  refreshApprovedOrder() {
    this.checkMorningStockStatus();
    if (USE_DATABASE) {
      this.getUpdatedApprovedOrdersDb();
    } else {
      this.getUpdatedApprovedOrders();
    }
  }
  isSticky: boolean = false;
  @HostListener('window:scroll', ['$event'])
  checkScroll() {
    // Add the 'sticky' class to the tabs when scrolling down, and remove it when scrolling up
    this.isSticky = window.scrollY > 100;
  }

  loadingCheckoutTable: string = '';

  async moveOrderToCheckOut() {
    let data = this.entry;
    if (data && data.length > 0 && data[0] && data[0].order) {
      this.loadingCheckoutTable = this.orderGroupKey(data[0].order);
    }
    // Close the checkout modal popup immediately
    this.showCheckOutModal = false;

    const clearSpinnerAndClose = () => {
      this.loadingCheckoutTable = '';
      this.showCheckOutModal = false;
      this.refreshApprovedOrder();
    };

    if (this.USE_DATABASE) {
      try {
        if (!data || data.length === 0) {
          clearSpinnerAndClose();
          return;
        }

        const checkoutId = 'CHK_' + new Date().getTime().toString() + '_' + Math.floor(Math.random() * 1000).toString();
        let completed = 0;
        let hasError = false;

        data.forEach((field: any) => {
          if (field && field.order && field.order.id) {
            let id = field.order.id;
            this.graphqlService.updateOrderStatusWithCheckoutId(Number(id), 'checkout', checkoutId).subscribe(
              (dbRes: any) => {
                completed++;
                if (completed === data.length) {
                  clearSpinnerAndClose();
                  this.sendMessageToWebSocket('payment');
                }
              },
              (err: any) => {
                console.error('DB updateOrderStatus checkout error:', err);
                completed++;
                if (!hasError) {
                  hasError = true;
                  clearSpinnerAndClose();
                }
              }
            );
          } else {
            completed++;
            if (completed === data.length) {
              clearSpinnerAndClose();
            }
          }
        });
      } catch (e) {
        console.error("Exception in moveOrderToCheckOut DB path:", e);
        clearSpinnerAndClose();
      }
      return;
    }

    // Dropbox flow
    try {
      if (!data || data.length === 0) {
        clearSpinnerAndClose();
        return;
      }

      const currentDate = new Date();
      const formattedDate = this.datePipe.transform(currentDate, 'yyyyMMddHHmm');
      let orderData: any = [];
      let orderItem: any = [];
      let filepaths: any = [];
      let id = "";

      data.forEach((field: any) => {
        if (field && field.order) {
          let path = '/orders/approved_orders/' + 'order_' + field.order.id + '_order_ref_' + field.order.order_ref_id + '.csv';
          // Check if the path already exists in filepaths array
          if (!filepaths.includes(path)) {
            filepaths.push(path);
            orderData.push(field.order);
            if (orderData[0]) {
              orderData[0].billNo = formattedDate;
            }
            id = id + "_" + field.order.id;
            if (field.orderItems) {
              field.orderItems.forEach((item: any) => {
                orderItem.push(item);
              });
            }
          }
        }
      });

      const csvOrderTableDataCsv = this.objectsToCsv2(orderData);
      const orderItemTableDataListCsv = this.objectsToCsv2(orderItem);
      const orderTableCsvData = csvOrderTableDataCsv + "\n" + orderItemTableDataListCsv;
      const orderTableFilePath = '/orders/checkout_orders/' + 'order' + id + '.csv';

      try {
        await this.dropboxService.uploadFile(orderTableFilePath, orderTableCsvData);
        console.log('File uploaded successfully');
        try {
          await this.dropboxService.deleteFile(filepaths);
        } catch (delErr) {
          console.error('Error deleting approved order files:', delErr);
        }
        clearSpinnerAndClose();
        this.sendMessageToWebSocket('payment');
      } catch (uploadErr) {
        console.warn('Upload failed, trying updateFile:', uploadErr);
        try {
          await this.dropboxService.updateFile(orderTableFilePath, orderTableCsvData);
          console.log('File updated successfully');
          try {
            await this.dropboxService.deleteFile(filepaths);
          } catch (delErr) {
            console.error('Error deleting approved order files on update:', delErr);
          }
          clearSpinnerAndClose();
          this.sendMessageToWebSocket('payment');
        } catch (updateErr) {
          console.error('Error updating file on Dropbox:', updateErr);
          clearSpinnerAndClose();
        }
      }
    } catch (e) {
      console.error("Exception in moveOrderToCheckOut Dropbox path:", e);
      clearSpinnerAndClose();
    }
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

  showMenuPopup: boolean = false;
  menuPopupTableInfo: string = '';
  orderProcessingStatus: string = '';
  response: any;
  isMenuPopupHidden: boolean = false;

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

  closeMenuPopup() {
    this.showMenuPopup = false;
    this.isMenuPopupHidden = false;
    this.menuPopupOrderStatus = '';
    document.body.style.overflow = 'auto';
  }

  menuPopupOrderStatus: string = '';

  onMenuPopupOrderStatus(status: string) {
    this.menuPopupOrderStatus = status;
    this.orderProcessingStatus = status;
    if (status === 'processing') {
      this.isMenuPopupHidden = true;
    }
    if (status === 'success') {
      // Send websocket message for approval
      this.sendMessageToWebSocket('approval');
      this.closeMenuPopup();
    }
  }

  onMenuPopupOrderResponse(response: any) {
    console.log('Menu popup order response:', response);
    this.response = response;
  }


  iskotPopupOpen = false;

  selectedOrder: any;
  openPopup(): void {
    this.iskotPopupOpen = true;
  }

  printValue: any
  deliveryKotPrintValue: any
  isDeliveryKotPopupOpen = false

  showInvoice(invoiceData: any) {
    this.openPopup();
    this.printValue = invoiceData

  }

  closePopup(): void {
    this.iskotPopupOpen = false;
  }

  closeDeliveryKotPopup(): void {
    this.isDeliveryKotPopupOpen = false;
  }

  /** Delivery approved card: open delivery KOT (exact order totals, no GST recalc) */
  printDeliveryInvoice(tableOrder: any): void {
    const rawOrders: SingleFileOrderDto[] = tableOrder?.rawOrders || [];
    const first = rawOrders[0]?.order;
    if (!first?.id) {
      return;
    }

    const orderItems = rawOrders.flatMap((o) =>
      (o.orderItems || []).map((item: any) => ({
        item_name: item.item_name,
        item_description: item.item_description,
        item_quantity: Number(item.item_quantity) || 0,
        item_cost: Number(item.item_cost) || 0,
        status: item.status
      }))
    );

    const itemTotal = Number(first.order_summary_amount) || 0;
    const deliveryFee = Number(first.order_additional_service_amount) || 0;
    const totalAmount = Number(first.order_total_amount) || 0;
    const discountAmount = Math.max(
      0,
      Math.round((itemTotal + deliveryFee - totalAmount) * 100) / 100
    );

    const comments = String(first.comments || '');
    const couponMatch = comments.match(/Coupon:\s*([A-Za-z0-9_-]+)/i);
    const payMatch = comments.match(/Pay:\s*(Cash on delivery|UPI QR)/i);
    const paymentMethod =
      payMatch?.[1]?.toLowerCase().includes('cash') ? 'cod' : payMatch ? 'upi_qr' : '';

    const tableLabel = tableOrder.tableLabel || this.orderTableLabel(first);
    this.deliveryKotPrintValue = {
      id: first.id,
      table_no: tableLabel,
      created_at: first.order_created_time,
      customer_number: first.customer_number || '',
      comments,
      order_status: first.order_status,
      order_items: orderItems,
      order_summary_amount: itemTotal,
      order_additional_service_amount: deliveryFee,
      order_total_amount: totalAmount,
      discount_amount: discountAmount,
      coupon_code: couponMatch?.[1] || '',
      payment_method: paymentMethod
    };

    this.isDeliveryKotPopupOpen = true;
  }

  onDeliveryKotPrinted(event: any): void {
    if (event !== 'kot' || !this.deliveryKotPrintValue?.id) {
      return;
    }
    const id = Number(this.deliveryKotPrintValue.id);
    const status = String(this.deliveryKotPrintValue.order_status || '');
    if (status === 'Approved' || status === 'print') {
      this.updateOrderStatuskot(id, 'print');
      void this.syncDeliverySideEffects(id, 'print', 'Delivery KOT printed — preparing for dispatch');
      this.deliveryKotPrintValue.order_status = 'print';
      // Refresh accepted list so card reflects print status
      this.refreshApprovedOrder();
    }
  }

  getOrderItemStatus(apporvedList: any) {
    if (apporvedList && apporvedList.length > 0) {
      this.orderItemsStatusList = apporvedList.map((item: any) => {
        if (!item || !item.order) return null;
        return {
          id: item.order.id,
          order_ref_id: item.order.order_ref_id,
          table_no: item.order.table_no,
          table_place: item.order.table_place,
          created_at: item.order.order_created_time,
          order_status: item.order.order_status,
          employee: item.order.employee,
          comments: item.order.comments,
          customer_name: item.order.customer_name || '',
          customer_number: item.order.customer_number || '',
          is_delivery: this.isOnlineDeliveryOrder(item.order),
          table_label: this.orderTableLabel(item.order),
          order_items: (item.orderItems || []).map((oi: any) => ({
            id: oi.id,
            item_name: oi.item_name,
            item_quantity: oi.item_quantity,
            status: oi.status,
            order_id: oi.order_id
          }))
        };
      }).filter((item: any) => item !== null);
    } else {
      this.orderItemsStatusList = [];
    }
  }

  setOrderDetailsStatusFilter(filter: 'ALL' | 'progress' | 'Done' | 'delivery'): void {
    this.orderDetailsStatusFilter = filter;
  }

  clearOrderDetailsSearch(): void {
    this.orderDetailsSearchQuery = '';
  }

  clearAllOrderDetailsFilters(): void {
    this.orderDetailsSearchQuery = '';
    this.orderDetailsStatusFilter = 'ALL';
  }

  get totalOrderDetailsCount(): number {
    return this.orderItemsStatusList?.length || 0;
  }

  get progressOrderDetailsCount(): number {
    if (!this.orderItemsStatusList) return 0;
    return this.orderItemsStatusList.filter((order: any) =>
      (order?.order_items || []).some((item: any) => item.status === 'progress')
    ).length;
  }

  get doneOrderDetailsCount(): number {
    if (!this.orderItemsStatusList) return 0;
    return this.orderItemsStatusList.filter((order: any) =>
      (order?.order_items || []).length > 0 &&
      (order?.order_items || []).every((item: any) => item.status === 'Done')
    ).length;
  }

  get deliveryOrderDetailsCount(): number {
    if (!this.orderItemsStatusList) return 0;
    return this.orderItemsStatusList.filter((order: any) =>
      this.isOnlineDeliveryOrder(order) || order?.is_delivery
    ).length;
  }

  get filteredOrderItemsStatusList(): any[] {
    if (!this.orderItemsStatusList || this.orderItemsStatusList.length === 0) {
      return [];
    }

    let list = this.orderItemsStatusList;

    // Filter by quick status chip
    if (this.orderDetailsStatusFilter === 'progress') {
      list = list.filter((order: any) =>
        (order?.order_items || []).some((item: any) => item.status === 'progress')
      );
    } else if (this.orderDetailsStatusFilter === 'Done') {
      list = list.filter((order: any) =>
        (order?.order_items || []).length > 0 &&
        (order?.order_items || []).every((item: any) => item.status === 'Done')
      );
    } else if (this.orderDetailsStatusFilter === 'delivery') {
      list = list.filter((order: any) =>
        this.isOnlineDeliveryOrder(order) || order?.is_delivery
      );
    }

    const rawQuery = (this.orderDetailsSearchQuery || '').trim().toLowerCase();
    if (!rawQuery) {
      return list;
    }

    const queryTokens = rawQuery.split(/\s+/).filter(t => t.length > 0);

    return list.filter((order: any) => {
      if (!order) return false;

      const orderId = String(order.id || '');
      const orderRef = String(order.order_ref_id || '');
      const tableNo = String(order.table_no ?? '');
      const tablePlace = String(order.table_place || '');
      const tableLabel = String(order.table_label || '');
      const employee = String(order.employee || '');
      const customerName = String(order.customer_name || '');
      const customerNum = String(order.customer_number || '');
      const comments = String(order.comments || '');
      const orderStatus = String(order.order_status || '');

      const itemsText = (order.order_items || [])
        .map((item: any) => `${item?.item_name || ''} ${item?.status || ''}`)
        .join(' ');

      const combinedSearchableText = [
        orderId,
        `#${orderId}`,
        orderRef,
        tableNo,
        tablePlace,
        tableLabel,
        `table ${tableNo}`,
        `table: ${tableNo}`,
        employee,
        customerName,
        customerNum,
        comments,
        orderStatus,
        itemsText
      ].join(' ').toLowerCase();

      return queryTokens.every(token => combinedSearchableText.includes(token));
    });
  }

  isItemSearchMatch(itemName: string): boolean {
    const rawQuery = (this.orderDetailsSearchQuery || '').trim().toLowerCase();
    if (!rawQuery || !itemName) return false;
    const name = String(itemName).toLowerCase();
    const queryTokens = rawQuery.split(/\s+/).filter(t => t.length > 0);
    return queryTokens.some(token => name.includes(token));
  }

  trackByOrderId(index: number, order: any): any {
    return order?.id || index;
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
            this.ApprovedOrderList.forEach((approvedOrder: any) => {
              if (approvedOrder?.order?.id == orderItemResponse.order_id && Array.isArray(approvedOrder.orderItems)) {
                approvedOrder.orderItems = approvedOrder.orderItems.map((item: any) =>
                  item.id == orderItemResponse.id
                    ? { ...item, status: orderItemResponse.status }
                    : item
                );
              }
            });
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
    console.log('toggleModal() triggered. Previous state of showOrderModal:', this.showOrderModal);
    this.showOrderModal = !this.showOrderModal;
    console.log('toggleModal() triggered. New state of showOrderModal:', this.showOrderModal);
    if (this.showOrderModal && this.ApprovedOrderList && this.ApprovedOrderList.length > 0) {
      this.getOrderItemStatus(this.ApprovedOrderList);
    }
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
      // Refresh waiter name after successful login so new orders store employee
      this.loginCap();
      this.checkMorningStockStatus();
    } else {
      this.employee_name = '';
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
      try {
        let user_details = JSON.parse(atob(localStorageData));
        this.employee_name = user_details.user_name || '';
        let is_user_Session_Expired: any = this.validateUserSession(user_details);
        if (!is_user_Session_Expired) {
          this.loggedIn = true;
        } else {
          this.loggedIn = false;
          this.employee_name = '';
          localStorage.removeItem("cap_user");
        }
      } catch {
        this.loggedIn = false;
        this.employee_name = '';
        localStorage.removeItem("cap_user");
      }
    } else {
      this.loggedIn = false;
      this.employee_name = '';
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
  checkoutModalMode: 'checkout' | 'out_for_delivery' | 'delivery_completed' = 'checkout';

  isOnlineDeliveryOrder(tableOrder: any): boolean {
    return String(tableOrder?.table_place || '') === DELIVERY_TABLE_PLACE;
  }

  /** Compact label for waiting / accepted cards (never concat ONLINE_DELIVERY + int). */
  orderTableLabel(order: any): string {
    if (!order) {
      return '';
    }
    if (this.isOnlineDeliveryOrder(order)) {
      return deliveryDisplayTableNo(order.order_ref_id || order.id);
    }
    const place = order.table_place ? `${order.table_place} ` : '';
    return `${place}${order.table_no ?? ''}`.trim();
  }

  orderGroupKey(order: any): string {
    if (!order) {
      return '';
    }
    // Each delivery order is its own card (numeric table_no is not a physical table)
    if (this.isOnlineDeliveryOrder(order)) {
      return `${DELIVERY_TABLE_PLACE}#${order.id}`;
    }
    if (order.table_place) {
      return `${order.table_place}${order.table_no}`;
    }
    return String(order.table_no ?? '');
  }

  isOutForDeliveryStatus(tableOrder: any): boolean {
    return String(tableOrder?.order_status || '') === 'out_for_delivery';
  }

  /** order_id → delivery payment row (status / method) for approved delivery cards */
  deliveryPayByOrderId: Record<number, { status: string; payment_method: string }> = {};
  deliveryPayBusyId: number | null = null;

  primaryDeliveryOrderId(tableOrder: any): number {
    const fromRaw = Number(tableOrder?.rawOrders?.[0]?.order?.id);
    if (fromRaw > 0) return fromRaw;
    const fromCsv = Number(String(tableOrder?.orderIds || '').split(',')[0]);
    return fromCsv > 0 ? fromCsv : 0;
  }

  deliveryPaymentStatus(tableOrder: any): string {
    const id = this.primaryDeliveryOrderId(tableOrder);
    return String(this.deliveryPayByOrderId[id]?.status || '');
  }

  isDeliveryPaymentPaid(tableOrder: any): boolean {
    const s = this.deliveryPaymentStatus(tableOrder).toLowerCase();
    return s === 'paid' || s === 'confirmed';
  }

  deliveryPaymentBadge(tableOrder: any): string {
    if (!this.isOnlineDeliveryOrder(tableOrder)) return '';
    if (this.isDeliveryPaymentPaid(tableOrder)) return 'Paid';
    const method = String(this.deliveryPayByOrderId[this.primaryDeliveryOrderId(tableOrder)]?.payment_method || '');
    if (method === 'cod') return 'Collect COD';
    if (method === 'upi_qr') return 'UPI pending';
    const s = this.deliveryPaymentStatus(tableOrder);
    if (s === 'cod_pending') return 'Collect COD';
    if (s === 'awaiting_payment') return 'UPI pending';
    return s ? s : 'Payment ?';
  }

  private async refreshDeliveryPaymentStatuses(combined: any[]): Promise<void> {
    const ids = (combined || [])
      .filter((t) => this.isOnlineDeliveryOrder(t))
      .map((t) => this.primaryDeliveryOrderId(t))
      .filter((id) => id > 0);
    if (!ids.length) {
      this.deliveryPayByOrderId = {};
      return;
    }
    try {
      const rows = await firstValueFrom(this.deliveryHistory.getDeliveryPaymentsByOrderIds(ids));
      const next: Record<number, { status: string; payment_method: string }> = {};
      for (const p of rows || []) {
        const oid = Number(p?.order_id);
        if (!oid || next[oid]) continue;
        next[oid] = {
          status: String(p?.status || ''),
          payment_method: String(p?.payment_method || '')
        };
      }
      this.deliveryPayByOrderId = next;
    } catch (e) {
      console.warn('refreshDeliveryPaymentStatuses failed', e);
    }
  }

  async markDeliveryPaymentPaid(tableOrder: any): Promise<void> {
    const id = this.primaryDeliveryOrderId(tableOrder);
    if (!id || this.deliveryPayBusyId != null) return;
    this.deliveryPayBusyId = id;
    try {
      await firstValueFrom(this.deliveryHistory.updateDeliveryPaymentStatusByOrderId(id, 'paid'));
      const prev = this.deliveryPayByOrderId[id] || { status: '', payment_method: '' };
      this.deliveryPayByOrderId = {
        ...this.deliveryPayByOrderId,
        [id]: { ...prev, status: 'paid' }
      };
      this.showBellMessage(`Payment marked PAID for order ${id}`);
    } catch (e) {
      console.error('markDeliveryPaymentPaid failed', e);
      this.showBellMessage('Failed to mark payment paid');
    } finally {
      this.deliveryPayBusyId = null;
    }
  }

  async markDeliveryPaymentUnpaid(tableOrder: any): Promise<void> {
    const id = this.primaryDeliveryOrderId(tableOrder);
    if (!id || this.deliveryPayBusyId != null) return;
    this.deliveryPayBusyId = id;
    try {
      const method = String(
        this.deliveryPayByOrderId[id]?.payment_method ||
          (String(tableOrder?.comments || '').match(/Pay:\s*Cash on delivery/i) ? 'cod' : 'upi_qr')
      );
      const unpaidStatus = method === 'cod' ? 'cod_pending' : 'awaiting_payment';
      await firstValueFrom(this.deliveryHistory.updateDeliveryPaymentStatusByOrderId(id, unpaidStatus));
      const prev = this.deliveryPayByOrderId[id] || { status: '', payment_method: method };
      this.deliveryPayByOrderId = {
        ...this.deliveryPayByOrderId,
        [id]: { ...prev, payment_method: prev.payment_method || method, status: unpaidStatus }
      };
      this.showBellMessage(`Payment marked NOT PAID for order ${id}`);
    } catch (e) {
      console.error('markDeliveryPaymentUnpaid failed', e);
      this.showBellMessage('Failed to update payment status');
    } finally {
      this.deliveryPayBusyId = null;
    }
  }

  showCheckOutConfirmationModal(entry:any) {
    this.checkoutModalMode = 'checkout';
    this.showCheckOutModal = true;
    this.entry = entry;
  }

  showOutForDeliveryModal(entry: any) {
    this.checkoutModalMode = 'out_for_delivery';
    this.showCheckOutModal = true;
    this.entry = entry;
  }

  showDeliveryCompletedModal(entry: any) {
    this.checkoutModalMode = 'delivery_completed';
    this.showCheckOutModal = true;
    this.entry = entry;
  }

  confirmCheckoutModalAction() {
    if (this.checkoutModalMode === 'out_for_delivery') {
      this.markOrdersOutForDelivery();
      return;
    }
    if (this.checkoutModalMode === 'delivery_completed') {
      this.completeDeliveryOrders();
      return;
    }
    this.moveOrderToCheckOut();
  }

  private setLoadingFromEntry(data: any[]) {
    if (data && data.length > 0 && data[0] && data[0].order) {
      this.loadingCheckoutTable = this.orderGroupKey(data[0].order);
    }
  }

  private async syncDeliverySideEffects(
    orderId: number,
    status: string,
    message: string,
    extra: Record<string, unknown> = {}
  ): Promise<void> {
    try {
      const mapRes = await firstValueFrom(
        this.deliveryHistory.updateOrderMapStatusByOrderId(orderId, status, extra)
      );
      const mapRow = mapRes?.data?.update_kubera_delivery_kubera_customer_order_map?.returning?.[0];
      if (mapRow?.id) {
        await firstValueFrom(
          this.deliveryHistory.insertStatusEvent({
            order_map_id: mapRow.id,
            order_id: orderId,
            order_ref_id: String(mapRow.order_ref_id || ''),
            status,
            message
          })
        );
      }
      if (status === 'delivered' || status === 'paid') {
        await firstValueFrom(this.deliveryHistory.updateDeliveryPaymentStatusByOrderId(orderId, 'paid'));
      }
    } catch (e) {
      console.warn('delivery side-effect sync failed', e);
    }
  }

  private notifyDeliveryStatus(data: any[], statusLabel: string) {
    try {
      const first = data?.[0]?.order;
      if (!first) return;
      const items = (data || [])
        .flatMap((o) => o?.orderItems || [])
        .map((i: any) => `- ${i.item_name} x${i.item_quantity}`)
        .join('\n');
      const text = [
        `Cafe Kubera — DELIVERY ${statusLabel}`,
        `Order: ${first.table_no}`,
        `Customer: ${first.customer_number || ''}`,
        items ? `Items:\n${items}` : '',
        `Total: ₹${Number(first.order_total_amount || 0).toFixed(2)}`
      ]
        .filter(Boolean)
        .join('\n');
      this.whatsappNotify.sendPlainAlert(text).subscribe();
    } catch (e) {
      console.warn('delivery status notify failed', e);
    }
  }

  async markOrdersOutForDelivery() {
    const data = this.entry;
    this.setLoadingFromEntry(data);
    this.showCheckOutModal = false;

    const clearSpinnerAndClose = () => {
      this.loadingCheckoutTable = '';
      this.showCheckOutModal = false;
      this.refreshApprovedOrder();
    };

    if (!this.USE_DATABASE || !data?.length) {
      clearSpinnerAndClose();
      return;
    }

    try {
      let completed = 0;
      const total = data.filter((f: any) => f?.order?.id).length || data.length;
      data.forEach((field: any) => {
        if (!field?.order?.id) {
          completed++;
          if (completed >= total) clearSpinnerAndClose();
          return;
        }
        const id = Number(field.order.id);
        this.graphqlService.updateOrderStatus(id, 'out_for_delivery').subscribe(
          async () => {
            await this.syncDeliverySideEffects(id, 'out_for_delivery', 'Rider left — out for delivery');
            completed++;
            if (completed >= total) {
              this.notifyDeliveryStatus(data, 'OUT FOR DELIVERY');
              this.sendMessageToWebSocket('approval');
              clearSpinnerAndClose();
            }
          },
          (err: any) => {
            console.error('out_for_delivery update failed', err);
            completed++;
            if (completed >= total) clearSpinnerAndClose();
          }
        );
      });
    } catch (e) {
      console.error(e);
      clearSpinnerAndClose();
    }
  }

  async completeDeliveryOrders() {
    const data = this.entry;
    this.setLoadingFromEntry(data);
    this.showCheckOutModal = false;

    const clearSpinnerAndClose = () => {
      this.loadingCheckoutTable = '';
      this.showCheckOutModal = false;
      this.refreshApprovedOrder();
    };

    if (!this.USE_DATABASE || !data?.length) {
      clearSpinnerAndClose();
      return;
    }

    try {
      const orderIds = data
        .map((f: any) => Number(f?.order?.id))
        .filter((id: number) => !isNaN(id) && id > 0);
      if (!orderIds.length) {
        clearSpinnerAndClose();
        return;
      }

      const idsStr = orderIds.join(',');
      const totalAmount = data.reduce(
        (sum: number, f: any) => sum + (Number(f?.order?.order_total_amount) || 0),
        0
      );
      let paidAmount = totalAmount;
      try {
        const mapRow = await firstValueFrom(this.deliveryHistory.getOrderMapByOrderId(orderIds[0]));
        if (mapRow?.amount_to_pay != null) {
          paidAmount = Number(mapRow.amount_to_pay);
        }
      } catch {
        /* keep totalAmount */
      }

      const billNo =
        'DEL_' + new Date().getTime().toString() + '_' + Math.floor(Math.random() * 1000).toString();
      const paymentPayload = {
        actual_amount: totalAmount,
        paid_amount: paidAmount,
        order_id: idsStr,
        payment_mode: 'delivery',
        bill_no: billNo,
        created_time: this.sharedService.updateCurrentDateTimeInIST(),
        created_at: this.sharedService.updateCurrentDateInIST()
      };

      await firstValueFrom(this.graphqlService.insertPaymentDetails(paymentPayload));

      let completed = 0;
      orderIds.forEach((id: number) => {
        this.graphqlService.updateOrderStatus(id, 'paid').subscribe(
          async () => {
            await this.syncDeliverySideEffects(id, 'delivered', 'Delivery completed', {
              delivered_at: new Date().toISOString()
            });
            completed++;
            if (completed >= orderIds.length) {
              this.notifyDeliveryStatus(data, 'COMPLETED');
              this.sendMessageToWebSocket('payment');
              clearSpinnerAndClose();
            }
          },
          (err: any) => {
            console.error('delivery completed paid update failed', err);
            completed++;
            if (completed >= orderIds.length) clearSpinnerAndClose();
          }
        );
      });
    } catch (e) {
      console.error('completeDeliveryOrders failed', e);
      clearSpinnerAndClose();
    }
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
